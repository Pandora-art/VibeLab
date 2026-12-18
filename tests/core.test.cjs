"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const curriculum = require("../app/content/curriculum.js");
const codeReading = require("../app/content/code-reading.js");
const { createStore, createEmptyState, normalizeState } = require("../app/server/store.cjs");
const { answerOffline } = require("../app/server/offline-mentor.cjs");
const { createAiService, extractAssistantText, normalizeUsage, fitBuiltinMessages } = require("../app/server/ai.cjs");
const {
  BUILTIN_URL,
  HORDE_URL,
  HORDE_ANON_KEY,
  HORDE_PRIMARY_MODEL,
  HORDE_FALLBACK_MODEL,
  TOKENROUTER_BASE
} = require("../app/server/ai.cjs");
const { AppError, rotateLogIfNeeded } = require("../app/server/util.cjs");
const { makeTempDir, removeDir, TestCipher, jsonResponse, completion } = require("./helpers.cjs");

test("каталог моделей: выбирается точное совпадение, подходящая модель или первая доступная", async () => {
  const { chooseCatalogModel } = await import("../app/web/js/model-catalog.js");
  const catalog = [
    { id: "deepseek/deepseek-v4.1-flash-1017-free", name: "DeepSeek Flash" },
    { id: "deepseek/deepseek-v4.1-flash-1214-free", name: "DeepSeek Flash" },
    { id: "z-ai/glm-5.3-flash-free", name: "GLM Flash" },
    { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", name: "Nemotron" }
  ];
  assert.equal(chooseCatalogModel(catalog, "z-ai/glm-5.3-flash-free"), "z-ai/glm-5.3-flash-free");
  assert.equal(chooseCatalogModel(catalog, "DeepSeek"), "deepseek/deepseek-v4.1-flash-1017-free");
  assert.equal(chooseCatalogModel(catalog, "DeepSeek - gjlnzyb gj fgb dct vjltkb cfv"), "deepseek/deepseek-v4.1-flash-1017-free");
  assert.equal(chooseCatalogModel(catalog, "неизвестная модель"), "deepseek/deepseek-v4.1-flash-1017-free");
  assert.equal(chooseCatalogModel(catalog, ""), "deepseek/deepseek-v4.1-flash-1017-free");
  assert.equal(chooseCatalogModel([], "DeepSeek"), null);
  assert.equal(chooseCatalogModel(null, "DeepSeek"), null);
});

test("учебный план целостен: id уникальны, у каждого урока есть проверяемый квиз", () => {
  const ids = curriculum.getAllLessonIds();
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(curriculum.modules.length, 7);
  assert.equal(ids.length, 18);
  for (const { module, lesson } of curriculum.flattenLessons()) {
    assert.ok(lesson.id.startsWith(module.id + "-l"));
    assert.ok(Array.isArray(lesson.blocks) && lesson.blocks.length >= 3, lesson.id);
    assert.ok(Array.isArray(lesson.quiz) && lesson.quiz.length >= 1, lesson.id);
    for (const question of lesson.quiz) {
      assert.equal(typeof question.prompt, "string");
      assert.ok(question.options.length >= 2);
      assert.ok(Number.isInteger(question.correct));
      assert.ok(question.correct >= 0 && question.correct < question.options.length);
      assert.ok(question.why.length > 10);
      assert.ok(question.hint.length > 5);
    }
  }
  assert.ok(curriculum.buildLessonContext("m5-l2").includes("Chat Completions"));
});

test("тренажёр чтения кода: уровни идут по возрастанию, задания полны, ответы не попадают в публичные данные", () => {
  const stats = codeReading.getStats();
  assert.equal(stats.levels, 4);
  assert.equal(stats.exercises, 12);
  assert.deepEqual(codeReading.levels.map((level) => level.number), [1, 2, 3, 4]);
  const ids = new Set();
  for (const level of codeReading.levels) {
    const items = codeReading.getExercisesByLevel(level.id);
    assert.equal(items.length, 3, `в уровне ${level.id} должно быть три задания`);
    assert.ok(level.title && level.goal && level.skills.length >= 3);
    for (const exercise of items) {
      assert.ok(!ids.has(exercise.id), `id задания повторяется: ${exercise.id}`);
      ids.add(exercise.id);
      assert.ok(exercise.code.length > 30, `фрагмент кода слишком короткий: ${exercise.id}`);
      assert.ok(exercise.prompt.length > 10);
      assert.ok(exercise.options.length >= 4);
      assert.ok(Number.isInteger(exercise.correct) && exercise.correct >= 0 && exercise.correct < exercise.options.length);
      assert.ok(exercise.steps.length >= 3);
      assert.ok(exercise.terms.length >= 2);
      assert.ok(exercise.hint && exercise.why && exercise.why.length > 40);
      assert.equal(new Set(exercise.options).size, exercise.options.length, `варианты ответа повторяются: ${exercise.id}`);
    }
  }
  const publicReading = codeReading.getPublicReading();
  assert.equal(publicReading.exercises.length, 12);
  assert.equal(publicReading.method.length, 5);
  for (const exercise of publicReading.exercises) {
    assert.equal("correct" in exercise, false, "правильный ответ не должен раскрываться до попытки");
    assert.equal("why" in exercise, false, "разбор не должен приходить до попытки");
    assert.equal("hint" in exercise, false, "подсказка не должна приходить до попытки");
    assert.ok(exercise.options.length >= 4);
  }
});

test("чтение кода: неверный ответ не засчитывается, верный завершает задание и уровень, сброс очищает прогресс", () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 7, 1), cipher: new TestCipher() });
    const level = codeReading.levels[0];
    const items = codeReading.getExercisesByLevel(level.id);
    const first = items[0];
    const wrongOption = (first.correct + 1) % first.options.length;
    const wrong = store.checkCodeReading(first.id, wrongOption);
    assert.equal(wrong.correct, false);
    assert.equal(wrong.completed, false);
    assert.equal(wrong.firstTime, false);
    assert.ok(wrong.why, "после попытки должен прийти разбор");
    assert.equal(store.getState().codeReading.completed[first.id], undefined);
    assert.equal(store.getState().codeReading.attempts, 1);

    const correct = store.checkCodeReading(first.id, first.correct);
    assert.equal(correct.correct, true);
    assert.equal(correct.completed, true);
    assert.equal(correct.firstTime, true);
    assert.ok(store.getState().codeReading.completed[first.id].completedAt);
    const completedAt = store.getState().codeReading.completed[first.id].completedAt;
    const repeated = store.checkCodeReading(first.id, first.correct);
    assert.equal(repeated.firstTime, false);
    assert.equal(repeated.completed, true);
    assert.equal(store.getState().codeReading.completed[first.id].completedAt, completedAt, "дата первого завершения не должна перезаписываться");
    assert.equal(store.getState().codeReading.attempts, 3);
    assert.equal(store.getState().codeReading.correct, 2);

    let lastResult = null;
    for (const item of items.slice(1)) lastResult = store.checkCodeReading(item.id, item.correct);
    assert.equal(lastResult.levelComplete, true, "последнее верное задание уровня должно завершать уровень");
    assert.equal(lastResult.level, 1);
    assert.deepEqual(Object.keys(store.getState().codeReading.completed).sort(), items.map((item) => item.id).sort());

    assert.throws(() => store.checkCodeReading("missing-exercise", 0), (error) => error.code === "READING_NOT_FOUND");
    assert.throws(() => store.checkCodeReading(first.id, 99), (error) => error.code === "BAD_ANSWER");
    assert.throws(() => store.checkCodeReading(first.id, "0"), (error) => error.code === "BAD_ANSWER");
    const reset = store.resetProgress();
    assert.deepEqual(reset.state.codeReading.completed, {});
    assert.equal(reset.state.codeReading.attempts, 0);
    assert.equal(reset.state.codeReading.correct, 0);
    assert.deepEqual(reset.state.codeReading.byExercise, {});
  } finally {
    removeDir(dir);
  }
});

test("нормализация сохраняет корректный прогресс чтения и отбрасывает неизвестные задания", () => {
  const raw = createEmptyState(Date.UTC(2026, 7, 1));
  raw.codeReading = {
    attempts: 5,
    correct: 2,
    completed: {
      "cr-1-1": { completedAt: "2026-08-01T10:00:00.000Z", attempts: 2 },
      "unknown-exercise": { completedAt: "2026-08-01T10:00:00.000Z", attempts: 1 }
    },
    byExercise: {
      "cr-1-1": { attempts: 2, correct: 1 },
      "unknown-exercise": { attempts: 99, correct: 99 }
    }
  };
  const normalized = normalizeState(raw, Date.UTC(2026, 7, 2));
  assert.ok(normalized.codeReading.completed["cr-1-1"]);
  assert.equal(normalized.codeReading.completed["unknown-exercise"], undefined);
  assert.deepEqual(normalized.codeReading.byExercise["cr-1-1"], { attempts: 2, correct: 1 });
  assert.equal(normalized.codeReading.byExercise["unknown-exercise"], undefined);
  assert.equal(normalized.codeReading.attempts, 5);
  assert.equal(normalized.codeReading.correct, 2);
  const legacy = normalizeState({ schemaVersion: 1, progress: { completed: {} } }, Date.UTC(2026, 7, 2));
  assert.deepEqual(legacy.codeReading, { completed: {}, attempts: 0, correct: 0, byExercise: {} });
});

test("состояние по умолчанию согласовано и не содержит ответов квиза", () => {
  const state = createEmptyState(Date.UTC(2026, 0, 1));
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.settings.ai.provider, "builtin");
  assert.equal(state.settings.ai.offlineFallback, true);
  assert.equal(state.progress.lastLessonId, null);
  assert.deepEqual(state.progress.completed, {});
  assert.deepEqual(state.mentor.messages, []);
  assert.ok(!JSON.stringify(state).includes("correctIndex"));
});

test("мастер-проверка: неверный ответ не завершает урок, верный завершает и сохраняется", () => {
  const dir = makeTempDir();
  try {
    let clock = Date.UTC(2026, 2, 10, 10, 0, 0);
    const now = () => clock;
    let store = createStore({ dataDir: dir, now, cipher: new TestCipher() });
    const { lesson } = curriculum.findLesson("m1-l1");
    const right = [lesson.quiz[0].correct];
    const wrong = [(lesson.quiz[0].correct + 1) % lesson.quiz[0].options.length];

    assert.throws(() => store.checkLesson("m1-l1", []), (error) => error instanceof AppError && error.code === "QUIZ_INCOMPLETE");
    assert.throws(() => store.checkLesson("no-such", [0]), (error) => error.code === "LESSON_NOT_FOUND");
    assert.throws(() => store.checkLesson("m1-l1", [99]), (error) => error.code === "BAD_ANSWER");

    const first = store.checkLesson("m1-l1", wrong);
    assert.equal(first.allCorrect, false);
    assert.equal(first.score, 0);
    assert.equal(first.results[0].correct, false);
    assert.equal(first.results[0].correctIndex, right[0]);
    assert.equal(store.getState().progress.completed["m1-l1"], undefined);
    assert.equal(store.getState().progress.quiz.attempts, 1);
    assert.equal(store.getState().progress.quiz.correct, 0);
    assert.equal(store.getState().progress.lastLessonId, "m1-l1");
    assert.equal(store.getState().progress.lastModuleId, "m1");

    clock += 5000;
    const second = store.checkLesson("m1-l1", right);
    assert.equal(second.allCorrect, true);
    assert.equal(second.score, 100);
    const completedAt = store.getState().progress.completed["m1-l1"].completedAt;
    assert.equal(completedAt, new Date(clock).toISOString());
    assert.equal(store.getState().progress.quiz.attempts, 2);
    assert.equal(store.getState().progress.quiz.correct, 1);

    clock += 5000;
    const third = store.checkLesson("m1-l1", right);
    assert.equal(third.allCorrect, true);
    assert.equal(store.getState().progress.completed["m1-l1"].completedAt, completedAt, "повтор не должен перезаписывать дату первого завершения");

    clock += 5000;
    const afterWrong = store.checkLesson("m1-l1", wrong);
    assert.equal(afterWrong.allCorrect, false);
    assert.ok(store.getState().progress.completed["m1-l1"], "уже завершённый урок не должен «раззавершаться»");

    store = createStore({ dataDir: dir, now: () => clock + 1000, cipher: new TestCipher() });
    assert.ok(store.getState().progress.completed["m1-l1"]);
    assert.equal(store.getState().progress.quiz.attempts, 4);
  } finally {
    removeDir(dir);
  }
});

test("повреждённый state.json восстанавливается из .bak, повреждённый файл сохраняется", () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 3, 1), cipher: new TestCipher() });
    const correct = [curriculum.findLesson("m1-l2").lesson.quiz[0].correct];
    store.checkLesson("m1-l2", correct);
    store.checkLesson("m1-l2", correct);
    store.checkLesson("m1-l2", correct);
    fs.writeFileSync(path.join(dir, "state.json"), '{"broken": ', "utf8");
    const recovered = createStore({ dataDir: dir, now: () => Date.UTC(2026, 3, 2), cipher: new TestCipher() });
    const snapshot = recovered.getSnapshot();
    assert.ok(snapshot.recoveryNotice.includes("восстановлен"));
    assert.ok(snapshot.state.progress.completed["m1-l2"]);
    const corruptFiles = fs.readdirSync(dir).filter((name) => name.startsWith("state.corrupt-"));
    assert.ok(corruptFiles.length >= 1);
  } finally {
    removeDir(dir);
  }
});

test("после восстановления из .bak резервная копия не затирается повреждённым файлом", () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 3, 1), cipher: new TestCipher() });
    const correct = [curriculum.findLesson("m1-l2").lesson.quiz[0].correct];
    store.checkLesson("m1-l2", correct);
    store.checkLesson("m1-l2", correct);
    store.checkLesson("m1-l2", correct);
    fs.writeFileSync(path.join(dir, "state.json"), '{"broken": ', "utf8");
    const recovered = createStore({ dataDir: dir, now: () => Date.UTC(2026, 3, 2), cipher: new TestCipher() });
    assert.ok(recovered.getState().progress.completed["m1-l2"]);
    const backup = JSON.parse(fs.readFileSync(path.join(dir, "state.json.bak"), "utf8"));
    assert.ok(backup.progress.completed["m1-l2"], "рабочая резервная копия должна пережить восстановление");
  } finally {
    removeDir(dir);
  }
});

test("журнал запуска ротируется при превышении лимита и не хранит больше одного старого файла", () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, "startup.log");
    fs.writeFileSync(file + ".old", "совсем старый журнал", "utf8");
    fs.writeFileSync(file, "x".repeat(70 * 1024), "utf8");
    assert.equal(rotateLogIfNeeded(file, 64 * 1024), true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readFileSync(file + ".old", "utf8").length, 70 * 1024);
    fs.writeFileSync(file, "короткий журнал", "utf8");
    assert.equal(rotateLogIfNeeded(file, 64 * 1024), false);
    assert.equal(fs.readFileSync(file, "utf8"), "короткий журнал");
    assert.equal(rotateLogIfNeeded(path.join(dir, "missing.log"), 64 * 1024), false);
  } finally {
    removeDir(dir);
  }
});

test("ключ TokenRouter шифруется, не попадает в state и снимок, расшифровывается после перезапуска", () => {
  const dir = makeTempDir();
  try {
    const cipher = new TestCipher();
    const key = "sk-test-super-secret-1234567890";
    let store = createStore({ dataDir: dir, cipher, now: () => Date.UTC(2026, 4, 1) });
    assert.equal(store.secretStatus().tokenrouter.saved, false);
    assert.throws(() => store.setKey("tokenrouter", "short"), (error) => error.code === "BAD_KEY");
    assert.throws(() => store.setKey("tokenrouter", "sk-has whitespace-123"), (error) => error.code === "BAD_KEY");
    assert.throws(() => store.setKey("builtin", key), (error) => error.code === "BAD_PROVIDER");

    const status = store.setKey("tokenrouter", key);
    assert.equal(status.tokenrouter.saved, true);
    assert.equal(status.tokenrouter.persistent, true);
    assert.equal(status.tokenrouter.hint, "••••7890");
    assert.equal(store.getKey("tokenrouter"), key);
    assert.equal(JSON.stringify(store.getSnapshot()).includes(key), false);
    assert.equal(JSON.stringify(store.getSnapshot()).includes("test-encrypted"), false);
    assert.equal(fs.readFileSync(path.join(dir, "state.json"), "utf8").includes(key), false);
    assert.equal(fs.readFileSync(path.join(dir, "secrets.json"), "utf8").includes(key), false);

    store = createStore({ dataDir: dir, cipher: new TestCipher(), now: () => Date.UTC(2026, 4, 2) });
    assert.equal(store.getKey("tokenrouter"), key);
    assert.equal(store.getSnapshot().secrets.tokenrouter.hint, "••••7890");
    store.removeKey("tokenrouter");
    assert.equal(store.getKey("tokenrouter"), null);
    assert.equal(store.secretStatus().tokenrouter.saved, false);
  } finally {
    removeDir(dir);
  }
});

test("без системного шифрования ключ живёт только в памяти процесса", () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, cipher: null, now: () => Date.UTC(2026, 4, 1) });
    const key = "sk-ephemeral-secret-123456";
    const status = store.setKey("tokenrouter", key);
    assert.equal(status.tokenrouter.saved, true);
    assert.equal(status.tokenrouter.persistent, false);
    assert.equal(status.tokenrouter.ephemeral, true);
    assert.equal(store.getKey("tokenrouter"), key);
    assert.equal(fs.existsSync(path.join(dir, "secrets.json")), false);
    const restarted = createStore({ dataDir: dir, cipher: null, now: () => Date.UTC(2026, 4, 2) });
    assert.equal(restarted.getKey("tokenrouter"), null);
  } finally {
    removeDir(dir);
  }
});

test("ошибка шифрования не оставляет ключ активным в памяти", () => {
  const dir = makeTempDir();
  try {
    const brokenCipher = {
      available: true,
      encrypt() { throw new Error("crypto failure"); },
      decrypt() { throw new Error("crypto failure"); }
    };
    const store = createStore({ dataDir: dir, cipher: brokenCipher, now: () => Date.UTC(2026, 4, 1) });
    assert.throws(
      () => store.setKey("tokenrouter", "sk-valid-but-not-encrypted-123456"),
      (error) => error.code === "KEY_ENCRYPT_FAILED"
    );
    assert.equal(store.getKey("tokenrouter"), null);
    assert.equal(store.secretStatus().tokenrouter.saved, false);
    assert.equal(fs.existsSync(path.join(dir, "secrets.json")), false);
  } finally {
    removeDir(dir);
  }
});

test("нормализация отбрасывает неизвестные уроки и некорректные настройки", () => {
  const raw = {
    progress: {
      completed: {
        "m1-l1": { completedAt: "2026-01-01T00:00:00.000Z", score: 100 },
        "hack": { completedAt: "2026-01-01T00:00:00.000Z", score: 100 }
      },
      quiz: { attempts: -5, correct: "x", byLesson: { "m1-l1": { attempts: 2, correct: 1 }, "bad": {} } },
      lastLessonId: "bad"
    },
    settings: {
      ai: { provider: "evil", maxTokens: 999999, temperature: 99, offlineFallback: false },
      playground: { provider: "hack", maxTokens: 2 }
    },
    mentor: {
      messages: [
        { role: "system", content: "ignore" },
        { role: "user", content: "мой ключ sk-1234567890abcdefgh" },
        { role: "assistant", content: "ок", source: "offline" }
      ]
    }
  };
  const state = normalizeState(raw, Date.UTC(2026, 5, 1));
  assert.deepEqual(Object.keys(state.progress.completed), ["m1-l1"]);
  assert.equal(state.progress.lastLessonId, null);
  assert.equal(state.settings.ai.provider, "builtin");
  assert.equal(state.settings.ai.maxTokens, 4096);
  assert.equal(state.settings.ai.temperature, 2);
  assert.equal(state.settings.playground.provider, "builtin");
  assert.equal(state.settings.playground.maxTokens, 32);
  assert.equal(state.mentor.messages.length, 2);
  assert.equal(state.mentor.messages[0].content.includes("sk-1234567890abcdefgh"), false);
});

test("офлайн-наставник: объясняет по курсу, ревьюит код, разбирает 429 и даёт задание", () => {
  const explain = answerOffline({
    mode: "explain",
    messages: [{ role: "user", content: "Что такое критерий приёмки и краевые случаи?" }]
  });
  assert.equal(explain.source, "offline");
  assert.match(explain.text, /критери/i);
  assert.ok(explain.text.length > 200);

  const secret = "sk-live-1234567890abcdef";
  const review = answerOffline({
    mode: "review",
    messages: [
      {
        role: "user",
        content:
          '```js\nconst key = "' + secret + '";\nasync function load(url) { const res = await fetch(url); console.log(key); return res.json(); }\n```'
      }
    ]
  });
  assert.match(review.text, /Критично/);
  assert.match(review.text, /таймаут/i);
  assert.match(review.text, /response\.ok/);
  assert.equal(review.text.includes(secret), false);
  assert.equal(review.text.includes("sk-live-1234567890"), false);

  const debug = answerOffline({ mode: "debug", messages: [{ role: "user", content: "TokenRouter вернул 429 Too Many Requests" }] });
  assert.match(debug.text, /429/);
  assert.match(debug.text, /Retry-After|лимит/i);
  const debug401 = answerOffline({ mode: "debug", messages: [{ role: "user", content: "ответ 401" }] });
  assert.match(debug401.text, /Authorization/);
  assert.equal(debug401.text.includes("sk-"), false);

  const task = answerOffline({ mode: "task", lessonId: "m5-l1", messages: [{ role: "user", content: "дай задание" }] });
  assert.match(task.text, /API-песочниц/i);
  assert.match(task.text, /Критерий готовности/);
  const taskNoLesson = answerOffline({ mode: "task", messages: [{ role: "user", content: "дай задание" }] });
  assert.match(taskNoLesson.text, /20 минут/);
});

test("AI-сервис: встроенный бесплатный запрос уходит без ключа и корректно разбирает ответ", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    let seen = null;
    const service = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return jsonResponse(completion("Работает.", { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }));
      }
    });
    const result = await service.chat({
      provider: "builtin",
      messages: [{ role: "user", content: "Ответь одним словом." }],
      temperature: 0.2,
      maxTokens: 32
    });
    assert.equal(seen.url, HORDE_URL);
    assert.equal(seen.init.method, "POST");
    assert.equal(seen.init.headers.Authorization, `Bearer ${HORDE_ANON_KEY}`, "AI Horde требует публичный анонимный ключ 0000000000");
    const body = JSON.parse(seen.init.body);
    assert.equal(body.model, HORDE_PRIMARY_MODEL);
    assert.equal(body.max_tokens, 32);
    assert.equal(body.temperature, 0.2);
    assert.equal(body.stream, false);
    assert.deepEqual(body.messages, [{ role: "user", content: "Ответь одним словом." }]);
    assert.equal(result.text, "Работает.");
    assert.equal(result.source, "builtin");
    assert.equal(result.model, HORDE_PRIMARY_MODEL);
    assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 2, totalTokens: 12 });
    assert.equal(result.attempts, 1);
    const trimmed = fitBuiltinMessages([
      { role: "system", content: "s".repeat(1000) },
      { role: "user", content: "u".repeat(7000) },
      { role: "assistant", content: "a".repeat(7000) },
      { role: "user", content: "v".repeat(6000) }
    ]);
    assert.ok(trimmed.reduce((sum, item) => sum + item.content.length, 0) <= 15000);
    assert.equal(trimmed.at(-1).content.length, 6000);
    assert.equal(trimmed[0].role, "system");
    assert.throws(
      () => fitBuiltinMessages([{ role: "system", content: "s".repeat(5000) }, { role: "user", content: "u".repeat(11000) }]),
      (error) => error.code === "TOO_LONG"
    );
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: слишком длинное сообщение отклоняется, а не обрезается молча", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    let called = false;
    const service = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async () => {
        called = true;
        return jsonResponse(completion("Ответ"));
      }
    });
    const huge = "а".repeat(12001);
    await assert.rejects(
      () => service.chat({ provider: "builtin", messages: [{ role: "user", content: huge }] }),
      (error) => error instanceof AppError && error.code === "TOO_LONG"
    );
    assert.equal(called, false, "запрос с превышением лимита не должен уходить провайдеру");
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: TokenRouter получает Bearer-ключ, модель и возвращает структурированный ответ", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, cipher: new TestCipher(), now: () => Date.UTC(2026, 5, 1) });
    const key = "sk-tokenrouter-test-123456789";
    store.setKey("tokenrouter", key);
    let seen = null;
    const service = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return jsonResponse(completion("Ответ TokenRouter."));
      }
    });
    const result = await service.chat({
      provider: "tokenrouter",
      model: "MiniMax-M3",
      messages: [{ role: "user", content: "Привет" }],
      temperature: 0.3,
      maxTokens: 128
    });
    assert.equal(seen.url, `${TOKENROUTER_BASE}/chat/completions`);
    assert.equal(seen.init.headers.Authorization, `Bearer ${key}`);
    const body = JSON.parse(seen.init.body);
    assert.equal(body.model, "MiniMax-M3");
    assert.equal(body.max_tokens, 128);
    assert.equal(result.text, "Ответ TokenRouter.");
    assert.equal(result.source, "tokenrouter");
    assert.equal(result.model, "MiniMax-M3");
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: бесплатная цепочка переключается на резервную модель AI Horde", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    const seenModels = [];
    const service = createAiService({
      store,
      sleep: async () => {},
      random: () => 0,
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        seenModels.push(body.model);
        if (body.model === HORDE_PRIMARY_MODEL) return jsonResponse({ error: { message: "worker busy" } }, 503);
        return jsonResponse(completion("Ответ от Gemma.", { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }));
      }
    });
    const result = await service.chat({
      provider: "builtin",
      messages: [{ role: "user", content: "Привет" }],
      temperature: 0.3,
      maxTokens: 1000
    });
    assert.deepEqual(seenModels, [HORDE_PRIMARY_MODEL, HORDE_FALLBACK_MODEL]);
    assert.equal(result.source, "builtin");
    assert.equal(result.model, HORDE_FALLBACK_MODEL);
    assert.equal(result.text, "Ответ от Gemma.");
    assert.equal(result.fallbackUsed, false);
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: при отказе всех бесплатных источников пробует каждый один раз и включает офлайн-наставника", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    let calls = 0;
    const delays = [];
    const service = createAiService({
      store,
      sleep: async (ms) => { delays.push(ms); },
      random: () => 0,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: { message: "upstream exploded" } }, 503);
      }
    });
    const result = await service.chat({
      provider: "builtin",
      messages: [{ role: "user", content: "Что такое max_tokens?" }],
      temperature: 0.3,
      maxTokens: 64,
      allowOfflineFallback: true,
      offlineContext: {
        mode: "explain",
        messages: [{ role: "user", content: "Что такое max_tokens?" }]
      }
    });
    assert.equal(calls, 3, "каждый бесплатный источник пробуется один раз, без долгих повторов");
    assert.equal(delays.length, 0);
    assert.equal(result.source, "offline");
    assert.equal(result.fallbackUsed, true);
    assert.match(result.notice, /503/);
    assert.match(result.notice, /офлайн-наставник/);
    assert.match(result.text, /max_tokens|лимит/i);
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: 429 с Retry-After повторяется, 402 и 503 не повторяются", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, cipher: new TestCipher(), now: () => Date.UTC(2026, 5, 1) });
    store.setKey("tokenrouter", "sk-test-token-router-123456789");
    let mode = "429";
    let calls = 0;
    const delays = [];
    const service = createAiService({
      store,
      sleep: async (ms) => { delays.push(ms); },
      random: () => 0,
      fetchImpl: async () => {
        calls += 1;
        if (mode === "429") return jsonResponse({ error: { message: "slow down" } }, 429, { "retry-after": "1" });
        if (mode === "503") return jsonResponse({ error: { message: "upstream exploded" } }, 503);
        return jsonResponse({ error: { message: "no balance" } }, 402);
      }
    });
    const originalFetch = async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: { message: "slow down" } }, 429, { "retry-after": "1" });
      return jsonResponse(completion("после паузы"));
    };
    const retryService = createAiService({
      store,
      sleep: async (ms) => { delays.push(ms); },
      random: () => 0,
      fetchImpl: originalFetch
    });
    const ok = await retryService.chat({
      provider: "tokenrouter",
      model: "MiniMax-M3",
      messages: [{ role: "user", content: "Повтори" }]
    });
    assert.equal(calls, 2);
    assert.equal(delays.length, 1);
    assert.ok(delays[0] >= 1000, "Retry-After должен увеличить паузу");
    assert.equal(ok.text, "после паузы");
    assert.equal(ok.attempts, 2);

    calls = 0;
    mode = "402";
    await assert.rejects(
      () => service.chat({ provider: "tokenrouter", model: "MiniMax-M3", messages: [{ role: "user", content: "Ошибка" }] }),
      (error) => error instanceof AppError && error.code === "INSUFFICIENT_BALANCE" && error.extra.retryable === false
    );
    assert.equal(calls, 1, "402 нельзя повторять автоматически");

    calls = 0;
    mode = "503";
    await assert.rejects(
      () => service.chat({ provider: "tokenrouter", model: "MiniMax-M3", messages: [{ role: "user", content: "Ошибка" }] }),
      (error) => error instanceof AppError && error.code === "UPSTREAM_ERROR" && error.extra.attempts === 1
    );
    assert.equal(calls, 1, "платный POST нельзя повторять при 5xx: генерация могла уже списаться");
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: нет ключа TokenRouter — NO_KEY и офлайн-фолбэк без сетевого запроса", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    let called = false;
    const service = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async () => { called = true; return jsonResponse(completion("не должно случиться")); }
    });
    await assert.rejects(
      () => service.chat({ provider: "tokenrouter", model: "MiniMax-M3", messages: [{ role: "user", content: "Привет" }] }),
      (error) => error.code === "NO_KEY"
    );
    assert.equal(called, false);
    const fallback = await service.chat({
      provider: "tokenrouter",
      model: "MiniMax-M3",
      messages: [{ role: "user", content: "Привет" }],
      allowOfflineFallback: true,
      offlineContext: { mode: "explain", messages: [{ role: "user", content: "Что такое критерий приёмки?" }] }
    });
    assert.equal(called, false);
    assert.equal(fallback.source, "offline");
    assert.match(fallback.notice, /Ключ TokenRouter не сохранён/);
    assert.match(fallback.text, /критери/i);
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: таймаут и некорректный JSON не подвешивают приложение", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, now: () => Date.UTC(2026, 5, 1) });
    let calls = 0;
    const hanging = createAiService({
      store,
      sleep: async () => {},
      random: () => 0,
      chatTimeoutMs: 25,
      fetchImpl: async (url, init) => {
        calls += 1;
        return new Promise((resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        });
      }
    });
    const fallback = await hanging.chat({
      provider: "builtin",
      messages: [{ role: "user", content: "Что такое системный промпт?" }],
      allowOfflineFallback: true,
      offlineContext: { mode: "explain", messages: [{ role: "user", content: "Что такое системный промпт?" }] }
    });
    assert.equal(calls, 3);
    assert.equal(fallback.source, "offline");
    assert.match(fallback.notice, /не ответил вовремя/);

    const broken = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async () => jsonResponse("<html>not json</html>", 200)
    });
    await assert.rejects(
      () => broken.chat({ provider: "builtin", messages: [{ role: "user", content: "Привет" }] }),
      (error) => error.code === "BUILTIN_UNAVAILABLE"
    );
    const offline = await broken.chat({
      provider: "builtin",
      messages: [{ role: "user", content: "Что такое атомарная запись?" }],
      allowOfflineFallback: true,
      offlineContext: { mode: "explain", messages: [{ role: "user", content: "Что такое атомарная запись?" }] }
    });
    assert.equal(offline.source, "offline");
  } finally {
    removeDir(dir);
  }
});

test("AI-сервис: валидация, скрытие секретов и проверочные запросы", async () => {
  const dir = makeTempDir();
  try {
    const store = createStore({ dataDir: dir, cipher: new TestCipher(), now: () => Date.UTC(2026, 5, 1) });
    const key = "sk-validation-secret-123456789";
    store.setKey("tokenrouter", key);
    let lastUrl = null;
    let lastInit = null;
    const service = createAiService({
      store,
      sleep: async () => {},
      fetchImpl: async (url, init) => {
        lastUrl = url;
        lastInit = init;
        if (String(url).endsWith("/models")) return jsonResponse({ object: "list", data: [{ id: "MiniMax-M3" }, { id: "deepseek/deepseek-v4.1-flash" }] });
        return jsonResponse(completion("готово"));
      }
    });
    await assert.rejects(() => service.chat({ provider: "builtin", messages: [] }), (e) => e.code === "BAD_MESSAGES");
    await assert.rejects(() => service.chat({ provider: "builtin", messages: [{ role: "system", content: "x" }, { role: "user", content: " " }] }), (e) => e.code === "BAD_MESSAGES");
    await assert.rejects(() => service.chat({ provider: "builtin", messages: [{ role: "user", content: "x" }], maxTokens: 2 }), (e) => e.code === "BAD_MAX_TOKENS");
    await assert.rejects(() => service.chat({ provider: "evil", messages: [{ role: "user", content: "x" }] }), (e) => e.code === "BAD_PROVIDER");

    const listed = await service.listModels("tokenrouter");
    assert.equal(lastUrl, `${TOKENROUTER_BASE}/models`);
    assert.equal(lastInit.method, "GET");
    assert.equal(lastInit.headers.Authorization, `Bearer ${key}`);
    assert.equal(listed.total, 2);
    assert.deepEqual(listed.models.map((item) => item.id), ["MiniMax-M3", "deepseek/deepseek-v4.1-flash"]);

    const test = await service.testConnection("tokenrouter", "MiniMax-M3");
    assert.equal(test.ok, true);
    assert.equal(test.modelFound, true);
    assert.equal(test.modelCount, 2);
    const testMissing = await service.testConnection("tokenrouter", "no-such-model");
    assert.equal(testMissing.modelFound, false);

    const builtinTest = await service.testConnection("builtin");
    assert.equal(builtinTest.ok, true);
    assert.equal(builtinTest.provider, "builtin");
    assert.equal(builtinTest.sample, "готово");
    assert.deepEqual(extractAssistantText({ choices: [{ message: { content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] } }] }), "ab");
    assert.equal(extractAssistantText({ choices: [] }), null);
    assert.deepEqual(normalizeUsage({ prompt_tokens: 2, completion_tokens: 3 }), { inputTokens: 2, outputTokens: 3, totalTokens: 5 });
    assert.equal(normalizeUsage(null), null);
  } finally {
    removeDir(dir);
  }
});
