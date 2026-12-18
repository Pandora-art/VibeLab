"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const curriculum = require("../app/content/curriculum.js");
const codeReading = require("../app/content/code-reading.js");
const { createApp } = require("../app/server/server.cjs");
const { makeTempDir, removeDir, TestCipher, jsonResponse, completion } = require("./helpers.cjs");

async function setup(t, options = {}) {
  const dir = makeTempDir();
  let clock = Date.UTC(2026, 6, 1, 9, 0, 0);
  const cipher = options.cipher === null ? null : new TestCipher();
  const calls = [];
  const fetchImpl =
    options.fetchImpl ||
    (async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(completion("Тестовый ответ наставника.", { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }));
    });
  const app = createApp({
    dataDir: dir,
    cipher,
    fetchImpl,
    sleep: async () => {},
    random: () => 0.5,
    now: () => (clock += 1000),
    chatTimeoutMs: 200,
    logger: () => {}
  });
  const info = await app.listen(0, "127.0.0.1");
  const origin = `http://127.0.0.1:${info.port}`;
  const bootResponse = await fetch(info.url, { redirect: "manual" });
  assert.equal(bootResponse.status, 302);
  const setCookie = bootResponse.headers.get("set-cookie");
  const cookie = setCookie.split(";")[0];
  t.after(async () => {
    await app.close();
    removeDir(dir);
  });

  async function call(pathname, { method = "GET", body, extraHeaders = {} } = {}) {
    const response = await fetch(origin + pathname, {
      method,
      headers: {
        cookie,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...extraHeaders
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const json = await response.json();
    return { response, json };
  }
  async function bootstrap() {
    const { response, json } = await call("/api/bootstrap");
    assert.equal(response.status, 200);
    assert.equal(json.ok, true);
    return json.data;
  }
  return { app, info, origin, cookie, call, bootstrap, calls, dir, get clock() { return clock; } };
}

test("HTTP: без сессии API закрыт, bootstrap меняет токен на HttpOnly-cookie", async (t) => {
  const s = await setup(t);
  const unauthApi = await fetch(s.origin + "/api/bootstrap");
  assert.equal(unauthApi.status, 401);
  const unauthPage = await fetch(s.origin + "/");
  assert.equal(unauthPage.status, 401);
  assert.match(await unauthPage.text(), /VibeLab запущен/);
  const wrongToken = await fetch(s.origin + "/?token=wrong", { redirect: "manual" });
  assert.equal(wrongToken.status, 401);

  const boot = await fetch(s.info.url, { redirect: "manual" });
  assert.equal(boot.status, 302);
  assert.equal(boot.headers.get("location"), "/");
  assert.match(boot.headers.get("set-cookie"), /HttpOnly/);
  assert.match(boot.headers.get("set-cookie"), /SameSite=Strict/);

  const data = await s.bootstrap();
  assert.equal(data.curriculum.modules.length, 7);
  assert.equal(data.state.settings.ai.provider, "builtin");
  assert.ok(data.meta.providers.some((provider) => provider.id === "builtin"));
  assert.ok(data.meta.providers.some((provider) => provider.id === "tokenrouter"));
  const quiz = data.curriculum.modules[0].lessons[0].quiz[0];
  assert.ok(Array.isArray(quiz.options));
  assert.equal("correct" in quiz, false, "правильный ответ не должен быть виден в начальном ответе");
  assert.equal("why" in quiz, false);
  assert.equal("hint" in quiz, false);
  assert.equal(data.storage.secureStorageAvailable, true);

  const page = await fetch(s.origin + "/", { headers: { cookie: s.cookie } });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await page.text(), /VibeLab/);

  const css = await fetch(s.origin + "/fonts.css", { headers: { cookie: s.cookie } });
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /text\/css/);
  const health = await fetch(s.origin + "/api/health");
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.data.status, "ok");
});

test("HTTP: квиз проверяется на сервере и завершает урок только при верных ответах", async (t) => {
  const s = await setup(t);
  const { lesson } = curriculum.findLesson("m2-l2");
  const correct = lesson.quiz.map((q) => q.correct);
  const wrong = lesson.quiz.map((q) => (q.correct + 1) % q.options.length);

  const missing = await s.call("/api/progress/check", { method: "POST", body: { lessonId: "m2-l2", answers: [] } });
  assert.equal(missing.response.status, 200);
  assert.equal(missing.json.ok, false);
  assert.equal(missing.json.error.code, "QUIZ_INCOMPLETE");

  const bad = await s.call("/api/progress/check", { method: "POST", body: { lessonId: "m2-l2", answers: wrong } });
  assert.equal(bad.json.ok, true);
  assert.equal(bad.json.data.allCorrect, false);
  assert.equal(bad.json.data.results[0].correct, false);
  assert.equal(typeof bad.json.data.results[0].why, "string");
  assert.equal(typeof bad.json.data.results[0].correctIndex, "number");
  assert.equal(bad.json.data.snapshot.state.progress.completed["m2-l2"], undefined);

  const good = await s.call("/api/progress/check", { method: "POST", body: { lessonId: "m2-l2", answers: correct } });
  assert.equal(good.json.ok, true);
  assert.equal(good.json.data.allCorrect, true);
  assert.equal(good.json.data.score, 100);
  assert.ok(good.json.data.snapshot.state.progress.completed["m2-l2"]);
  assert.equal(good.json.data.snapshot.state.progress.lastModuleId, "m2");

  const boot = await s.bootstrap();
  assert.ok(boot.state.progress.completed["m2-l2"]);
  const invalid = await s.call("/api/progress/check", { method: "POST", body: { lessonId: "nope", answers: [0] } });
  assert.equal(invalid.json.ok, false);
  assert.equal(invalid.json.error.code, "LESSON_NOT_FOUND");
  const notFound = await s.call("/api/does-not-exist");
  assert.equal(notFound.response.status, 200);
  assert.equal(notFound.json.ok, false);
  assert.equal(notFound.json.error.code, "NOT_FOUND");
});

test("HTTP: ключ TokenRouter сохраняется зашифрованным и не возвращается в ответах", async (t) => {
  const s = await setup(t);
  const key = "sk-http-secret-1234567890abcdef";
  const saved = await s.call("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: key } });
  assert.equal(saved.json.ok, true);
  assert.equal(saved.json.data.secrets.tokenrouter.saved, true);
  assert.equal(saved.json.data.secrets.tokenrouter.hint, "••••cdef");
  assert.equal(JSON.stringify(saved.json).includes(key), false);
  assert.equal(fs.readFileSync(path.join(s.dir, "state.json"), "utf8").includes(key), false);
  assert.equal(fs.readFileSync(path.join(s.dir, "secrets.json"), "utf8").includes(key), false);
  const boot = await s.bootstrap();
  assert.equal(JSON.stringify(boot).includes(key), false);
  assert.equal(boot.secrets.tokenrouter.saved, true);

  const bad = await s.call("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: "tiny" } });
  assert.equal(bad.json.ok, false);
  assert.equal(bad.json.error.code, "BAD_KEY");
  const removed = await s.call("/api/settings/key/remove", { method: "POST", body: { provider: "tokenrouter" } });
  assert.equal(removed.json.data.secrets.tokenrouter.saved, false);
  const bootAfter = await s.bootstrap();
  assert.equal(bootAfter.secrets.tokenrouter.saved, false);
});

test("HTTP: наставник по умолчанию использует встроенную ИИ, сохраняет пару сообщений и контекст урока", async (t) => {
  const s = await setup(t, {
    fetchImpl: async (url, init) => {
      s.calls.push({ url, init });
      return jsonResponse(completion("HTTP 429 означает превышение лимита.", { prompt_tokens: 30, completion_tokens: 8, total_tokens: 38 }));
    }
  });
  await s.call("/api/mentor/context", { method: "POST", body: { lessonId: "m5-l3" } });
  const { json } = await s.call("/api/ai/chat", {
    method: "POST",
    body: {
      mode: "explain",
      messages: [{ role: "user", content: "Что значит 429?" }]
    }
  });
  assert.equal(json.ok, true);
  assert.equal(json.data.reply.source, "builtin");
  assert.equal(json.data.reply.text, "HTTP 429 означает превышение лимита.");
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, "https://oai.aihorde.net/v1/chat/completions");
  assert.equal(s.calls[0].init.headers.Authorization, "Bearer 0000000000");
  const body = JSON.parse(s.calls[0].init.body);
  assert.equal(body.model, "koboldcpp/Apertus-v1.5-8B");
  assert.equal(body.max_tokens, 512, "бесплатная модель ограничена 512 токенами ответа");
  assert.equal(body.messages[0].role, "system");
  assert.match(body.messages[0].content, /наставник VibeLab/);
  assert.match(body.messages[0].content, /HTTP 429|Превышен лимит|лимит/i);
  assert.equal(body.messages[1].role, "user");
  assert.equal(json.data.snapshot.state.mentor.messages.length, 2);
  assert.equal(json.data.snapshot.state.mentor.messages[1].source, "builtin");
  assert.equal(json.data.snapshot.state.mentor.contextLessonId, "m5-l3");

  const boot = await s.bootstrap();
  assert.equal(boot.state.mentor.messages.length, 2);
  assert.equal(boot.state.mentor.messages[0].role, "user");
  assert.equal(boot.state.mentor.messages[1].role, "assistant");
});

test("HTTP: наставник с TokenRouter передаёт сохранённый ключ только в заголовок, не в тело и не в state", async (t) => {
  const s = await setup(t, {
    fetchImpl: async (url, init) => {
      s.calls.push({ url, init });
      assert.match(url, /\/chat\/completions$/);
      return jsonResponse(completion("Ответ через TokenRouter.", { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 }));
    }
  });
  const key = "sk-router-only-in-header-123456789";
  await s.call("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: key } });
  const saved = await s.call("/api/settings/ai", {
    method: "POST",
    body: { provider: "tokenrouter", tokenRouterModel: "MiniMax-M3", offlineFallback: true, temperature: 0.2, maxTokens: 256 }
  });
  assert.equal(saved.json.ok, true);
  assert.equal(saved.json.data.state.settings.ai.provider, "tokenrouter");

  const chat = await s.call("/api/ai/chat", {
    method: "POST",
    body: { mode: "explain", messages: [{ role: "user", content: "Привет" }] }
  });
  assert.equal(chat.json.ok, true);
  assert.equal(chat.json.data.reply.source, "tokenrouter");
  assert.equal(s.calls[0].url, "https://api.tokenrouter.com/v1/chat/completions");
  assert.equal(s.calls[0].init.headers.Authorization, `Bearer ${key}`);
  assert.equal(s.calls[0].init.body.includes(key), false);
  assert.equal(JSON.stringify(chat.json).includes(key), false);
  assert.equal(fs.readFileSync(path.join(s.dir, "state.json"), "utf8").includes(key), false);
  assert.equal(fs.readFileSync(path.join(s.dir, "secrets.json"), "utf8").includes(key), false);
  const body = JSON.parse(s.calls[0].init.body);
  assert.equal(body.model, "MiniMax-M3");
  assert.equal(body.max_tokens, 256);
});

test("HTTP: сбой бесплатной ИИ приводит к офлайн-ответу с честной пометкой и сохранением диалога", async (t) => {
  const s = await setup(t, {
    fetchImpl: async () => jsonResponse({ error: { message: "anon limit reached" } }, 429),
    offlineFetch: true
  });
  const { json } = await s.call("/api/ai/chat", {
    method: "POST",
    body: { mode: "explain", messages: [{ role: "user", content: "Объясни, что такое системный промпт." }] }
  });
  assert.equal(json.ok, true);
  assert.equal(json.data.reply.source, "offline");
  assert.equal(json.data.reply.fallbackUsed, true);
  assert.match(json.data.reply.notice, /429|лимит/i);
  assert.match(json.data.reply.text, /системн|промпт/i);
  assert.equal(json.data.snapshot.state.mentor.messages.length, 2);
  assert.equal(json.data.snapshot.state.mentor.messages[1].source, "offline");
  assert.equal(typeof json.data.snapshot.state.mentor.messages[1].notice, "string");
});

test("HTTP: ключ не утекает через ошибки, а сообщение пользователя с секретом редактируется до сохранения", async (t) => {
  const s = await setup(t, {
    fetchImpl: async (url, init) => {
      s.calls.push({ url, init });
      if (s.calls.length > 1) return jsonResponse(completion("Ключ принят."));
      return jsonResponse({ error: { message: "Bad key sk-http-secret-1234567890abcdef, check Authorization: Bearer sk-http-secret-1234567890abcdef" } }, 401);
    }
  });
  const key = "sk-http-secret-1234567890abcdef";
  await s.call("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: key } });
  await s.call("/api/settings/ai", { method: "POST", body: { provider: "tokenrouter", tokenRouterModel: "MiniMax-M3", offlineFallback: false } });
  const leakedInput = "Мой ключ: " + key + ". Что делать с ошибкой 401?";
  const { json } = await s.call("/api/ai/chat", {
    method: "POST",
    body: { mode: "debug", messages: [{ role: "user", content: leakedInput }] }
  });
  assert.equal(json.ok, false);
  assert.equal(json.error.code, "UNAUTHORIZED");
  assert.equal(JSON.stringify(json).includes(key), false);
  assert.equal(JSON.stringify(json).includes("sk-http-secret"), false);
  assert.match(json.error.providerMessage, /sk-••••/);
  assert.equal(s.calls[0].init.body.includes(key), false, "секрет не должен уходить провайдеру в тексте");
  const boot = await s.bootstrap();
  assert.equal(boot.state.mentor.messages.length, 0, "неудачная пара не сохраняется как диалог");
  assert.equal(boot.state.mentor.mode, "explain", "неудачный запрос не должен менять выбранный режим");
  assert.equal(boot.state.mentor.messages.some((m) => m.content.includes(key)), false);

  const okAfter = await s.call("/api/ai/chat", {
    method: "POST",
    body: { mode: "explain", messages: [{ role: "user", content: "Привет, мой ключ " + key + " не сохраняется." }] }
  });
  assert.equal(okAfter.json.ok, true);
  const stored = okAfter.json.data.snapshot.state.mentor.messages[0].content;
  assert.equal(stored.includes(key), false);
  assert.match(stored, /sk-••••/);
});

test("HTTP: песочница возвращает raw-ответ, не делает офлайн-подмену и объясняет отсутствие ключа", async (t) => {
  const s = await setup(t, {
    fetchImpl: async (url, init) => {
      s.calls.push({ url, init });
      return jsonResponse(completion("Песочница работает.", { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 }));
    }
  });
  const saved = await s.call("/api/settings/playground", {
    method: "POST",
    body: {
      provider: "builtin",
      model: "openai",
      systemPrompt: "Отвечай кратко.",
      userPrompt: "Что такое API?",
      temperature: 0.1,
      maxTokens: 64
    }
  });
  assert.equal(saved.json.ok, true);
  const pg = await s.call("/api/playground/chat", {
    method: "POST",
    body: {
      provider: "builtin",
      model: "openai",
      systemPrompt: "Отвечай кратко.",
      userPrompt: "Что такое API?",
      temperature: 0.1,
      maxTokens: 64
    }
  });
  assert.equal(pg.json.ok, true);
  assert.equal(pg.json.data.reply.text, "Песочница работает.");
  assert.equal(pg.json.data.reply.providerLabel, "Встроенная бесплатная ИИ");
  assert.deepEqual(pg.json.data.reply.usage, { inputTokens: 9, outputTokens: 3, totalTokens: 12 });
  assert.equal(pg.json.data.raw.choices[0].message.content, "Песочница работает.");
  const sent = JSON.parse(s.calls[0].init.body);
  assert.equal(sent.messages[0].role, "system");
  assert.equal(sent.messages[1].content, "Что такое API?");
  assert.equal(sent.model, "koboldcpp/Apertus-v1.5-8B");

  const noKey = await s.call("/api/playground/chat", {
    method: "POST",
    body: { provider: "tokenrouter", model: "MiniMax-M3", systemPrompt: "", userPrompt: "Привет", temperature: 0.2, maxTokens: 64 }
  });
  assert.equal(noKey.json.ok, false);
  assert.equal(noKey.json.error.code, "NO_KEY");
  assert.equal(s.calls.length, 1, "без ключа сетевой запрос не выполняется");

  const validation = await s.call("/api/playground/chat", { method: "POST", body: { provider: "builtin", userPrompt: " " } });
  assert.equal(validation.json.ok, false);
  assert.equal(validation.json.error.code, "BAD_PROMPT");
  const tooLong = "я".repeat(12001);
  const callsBefore = s.calls.length;
  const overLimit = await s.call("/api/playground/chat", {
    method: "POST",
    body: { provider: "builtin", userPrompt: tooLong, systemPrompt: "", temperature: 0.2, maxTokens: 64 }
  });
  assert.equal(overLimit.json.ok, false);
  assert.equal(overLimit.json.error.code, "TOO_LONG");
  assert.equal(s.calls.length, callsBefore, "слишком длинный запрос не должен уходить провайдеру");
  const saveOverLimit = await s.call("/api/settings/playground", {
    method: "POST",
    body: { provider: "builtin", systemPrompt: "с".repeat(8001), userPrompt: "Привет" }
  });
  assert.equal(saveOverLimit.json.ok, false);
  assert.equal(saveOverLimit.json.error.code, "TOO_LONG");
  const badBody = await fetch(s.origin + "/api/settings/ai", {
    method: "POST",
    headers: { cookie: s.cookie, "content-type": "application/json" },
    body: "{not json"
  });
  const badJson = await badBody.json();
  assert.equal(badJson.ok, false);
  assert.equal(badJson.error.code, "BAD_JSON");
});

test("HTTP: подключение и каталог моделей TokenRouter проверяются через сохранённый ключ", async (t) => {
  const s = await setup(t, {
    fetchImpl: async (url, init) => {
      s.calls.push({ url, init });
      if (String(url).endsWith("/models")) {
        assert.equal(init.method, "GET");
        return jsonResponse({ object: "list", data: [{ id: "MiniMax-M3" }, { id: "deepseek/deepseek-v4.1-flash" }] });
      }
      return jsonResponse(completion("работает"));
    }
  });
  const noKey = await s.call("/api/ai/test", { method: "POST", body: { provider: "tokenrouter" } });
  assert.equal(noKey.json.ok, false);
  assert.equal(noKey.json.error.code, "NO_KEY");
  assert.equal(s.calls.length, 0);

  const key = "sk-router-test-connection-123456";
  await s.call("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: key } });
  const tested = await s.call("/api/ai/test", { method: "POST", body: { provider: "tokenrouter", model: "MiniMax-M3" } });
  assert.equal(tested.json.ok, true);
  assert.equal(tested.json.data.ok, true);
  assert.equal(tested.json.data.modelFound, true);
  assert.equal(tested.json.data.modelCount, 2);
  assert.equal(JSON.stringify(tested.json).includes(key), false);
  assert.equal(s.calls.at(-1).url, "https://api.tokenrouter.com/v1/models");

  const models = await s.call("/api/ai/models", { method: "POST", body: { provider: "tokenrouter" } });
  assert.equal(models.json.ok, true);
  assert.equal(models.json.data.total, 2);

  const builtin = await s.call("/api/ai/test", { method: "POST", body: { provider: "builtin" } });
  assert.equal(builtin.json.ok, true);
  assert.equal(builtin.json.data.ok, true);
  assert.equal(builtin.json.data.sample, "работает");
});

test("HTTP: сброс прогресса, очистка истории и настройки контекста работают предсказуемо", async (t) => {
  const s = await setup(t);
  const found = curriculum.findLesson("m7-l2");
  const answers = found.lesson.quiz.map((q) => q.correct);
  await s.call("/api/progress/check", { method: "POST", body: { lessonId: "m7-l2", answers } });
  await s.call("/api/ai/chat", { method: "POST", body: { mode: "explain", messages: [{ role: "user", content: "Привет" }] } });
  const before = await s.bootstrap();
  assert.ok(before.state.progress.completed["m7-l2"]);
  assert.equal(before.state.mentor.messages.length, 2);
  const reset = await s.call("/api/progress/reset", { method: "POST", body: {} });
  assert.equal(reset.json.ok, true);
  assert.deepEqual(reset.json.data.state.progress.completed, {});
  assert.equal(reset.json.data.state.mentor.messages.length, 2, "сброс прогресса не стирает диалог");
  const cleared = await s.call("/api/mentor/clear", { method: "POST", body: {} });
  assert.equal(cleared.json.ok, true);
  assert.deepEqual(cleared.json.data.state.mentor.messages, []);
  const context = await s.call("/api/mentor/context", { method: "POST", body: { lessonId: "m3-l1" } });
  assert.equal(context.json.data.state.mentor.contextLessonId, "m3-l1");
  const noContext = await s.call("/api/mentor/context", { method: "POST", body: { lessonId: null } });
  assert.equal(noContext.json.data.state.mentor.contextLessonId, null);
  const badContext = await s.call("/api/mentor/context", { method: "POST", body: { lessonId: "bad" } });
  assert.equal(badContext.json.ok, false);
  assert.equal(badContext.json.error.code, "LESSON_NOT_FOUND");
  const badMethod = await s.call("/api/mentor/clear");
  assert.equal(badMethod.json.ok, false);
  assert.equal(badMethod.json.error.code, "METHOD_NOT_ALLOWED");
});

test("HTTP: закрытие ядра не зависает из-за незавершённого локального соединения", async (t) => {
  const s = await setup(t);
  const socket = net.connect(s.info.port, "127.0.0.1");
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  // Отправляем только заголовки запроса с большим Content-Length и не завершаем тело:
  // соединение остаётся активным, но при закрытии приложения не должно задерживать выход.
  socket.write("POST /api/ai/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n");
  await new Promise((resolve) => setTimeout(resolve, 120));
  const started = Date.now();
  const closing = s.app.close();
  const finishedFast = await Promise.race([
    closing.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 800))
  ]);
  if (!finishedFast) {
    socket.destroy();
    await closing;
  }
  socket.destroy();
  assert.equal(finishedFast, true, "закрытие сервера должно принудительно освобождать соединения");
  assert.ok(Date.now() - started < 800);
});

test("HTTP: слишком большое тело запроса даёт структурированную ошибку, а не обрыв", async (t) => {
  const s = await setup(t);
  const huge = "а".repeat(1024 * 1024 + 1000);
  const result = await s.call("/api/ai/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: huge }] }
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.json.ok, false);
  assert.equal(result.json.error.code, "PAYLOAD_TOO_LARGE");
  // Соединение должно остаться пригодным для следующего запроса.
  const after = await s.bootstrap();
  assert.equal(after.state.settings.ai.provider, "builtin");
});

test("HTTP: тренажёр чтения кода не раскрывает ответы заранее, проверяет и сохраняет прогресс", async (t) => {
  const s = await setup(t);
  const boot = await s.bootstrap();
  assert.equal(boot.reading.levels.length, 4);
  assert.equal(boot.reading.exercises.length, 12);
  assert.equal(boot.reading.method.length, 5);
  assert.deepEqual(boot.state.codeReading, { completed: {}, attempts: 0, correct: 0, byExercise: {} });
  for (const exercise of boot.reading.exercises) {
    assert.equal("correct" in exercise, false, "правильный ответ не должен раскрываться до попытки");
    assert.equal("why" in exercise, false, "разбор не должен раскрываться до попытки");
    assert.equal("hint" in exercise, false, "подсказка не должна раскрываться до попытки");
  }

  const exercise = codeReading.findExercise("cr-1-1");
  const wrongOption = (exercise.correct + 1) % exercise.options.length;
  const wrong = await s.call("/api/reading/check", { method: "POST", body: { exerciseId: exercise.id, optionIndex: wrongOption } });
  assert.equal(wrong.json.ok, true);
  assert.equal(wrong.json.data.correct, false);
  assert.equal(wrong.json.data.completed, false);
  assert.equal(wrong.json.data.correctIndex, exercise.correct);
  assert.ok(wrong.json.data.why);
  assert.equal(wrong.json.data.snapshot.state.codeReading.completed[exercise.id], undefined);

  const correct = await s.call("/api/reading/check", { method: "POST", body: { exerciseId: exercise.id, optionIndex: exercise.correct } });
  assert.equal(correct.json.ok, true);
  assert.equal(correct.json.data.correct, true);
  assert.equal(correct.json.data.firstTime, true);
  assert.equal(correct.json.data.completed, true);
  assert.equal(correct.json.data.levelComplete, false);
  assert.ok(correct.json.data.snapshot.state.codeReading.completed[exercise.id]);
  assert.equal(correct.json.data.snapshot.state.codeReading.attempts, 2);
  assert.equal(correct.json.data.snapshot.state.codeReading.correct, 1);

  let last = null;
  for (const item of codeReading.getExercisesByLevel("meaning").slice(1)) {
    last = await s.call("/api/reading/check", { method: "POST", body: { exerciseId: item.id, optionIndex: item.correct } });
    assert.equal(last.json.ok, true);
  }
  assert.equal(last.json.data.levelComplete, true);
  assert.equal(last.json.data.level, 1);

  const missing = await s.call("/api/reading/check", { method: "POST", body: { exerciseId: "missing-exercise", optionIndex: 0 } });
  assert.equal(missing.json.ok, false);
  assert.equal(missing.json.error.code, "READING_NOT_FOUND");
  const badAnswer = await s.call("/api/reading/check", { method: "POST", body: { exerciseId: exercise.id, optionIndex: 99 } });
  assert.equal(badAnswer.json.ok, false);
  assert.equal(badAnswer.json.error.code, "BAD_ANSWER");
  const badMethod = await s.call("/api/reading/check", { method: "GET" });
  assert.equal(badMethod.json.ok, false);
  assert.equal(badMethod.json.error.code, "METHOD_NOT_ALLOWED");
});
