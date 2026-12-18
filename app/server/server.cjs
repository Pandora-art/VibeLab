"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const curriculum = require("../content/curriculum.js");
const codeReading = require("../content/code-reading.js");
const { createStore } = require("./store.cjs");
const {
  createAiService,
  HORDE_PRIMARY_MODEL,
  TOKENROUTER_BASE,
  TOKENROUTER_DEFAULT_MODEL
} = require("./ai.cjs");
const { AppError, isPlainObject, cleanText, redactSecrets, publicError } = require("./util.cjs");

const APP_VERSION = "1.3.0";
const COOKIE_NAME = "vibelab_session";
const MAX_BODY_BYTES = 1024 * 1024;
const ALLOWED_STATIC_EXTENSIONS = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".png", "image/png"],
  [".ico", "image/x-icon"]
]);
const VALID_MODES = new Set(["explain", "review", "debug", "task"]);

function sanitizedCurriculum() {
  return {
    modules: curriculum.modules.map((module) => ({
      ...module,
      lessons: module.lessons.map((lesson) => ({
        ...lesson,
        quiz: lesson.quiz.map((question) => ({
          id: question.id,
          prompt: question.prompt,
          options: question.options
        }))
      }))
    }))
  };
}

function securityHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    ...extra
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, securityHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders
  }));
  res.end(body);
}

function sendOk(res, data) {
  sendJson(res, 200, { ok: true, data });
}

function sendError(res, error, secrets = []) {
  sendJson(res, 200, { ok: false, error: publicError(error, secrets) });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // Не уничтожаем сокет до ответа: дочитываем тело вхолостую, чтобы
        // клиент получил структурированную ошибку, а не обрыв соединения.
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new AppError("PAYLOAD_TOO_LARGE", "Слишком большой запрос.", "Сократите сообщение или код до 12 000 символов."));
        return;
      }
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!isPlainObject(parsed)) throw new Error("not an object");
        resolve(parsed);
      } catch {
        reject(new AppError("BAD_JSON", "Тело запроса должно быть корректным JSON-объектом."));
      }
    });
    req.on("error", () => {
      reject(new AppError("BAD_REQUEST", "Не удалось прочитать тело запроса."));
    });
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function parseCookies(header) {
  const result = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

function createApp({
  dataDir,
  cipher = null,
  fetchImpl = globalThis.fetch,
  sleep,
  now = () => Date.now(),
  random = Math.random,
  builtinUrl,
  tokenRouterBase,
  chatTimeoutMs,
  webRoot = path.join(__dirname, "..", "web"),
  logger = null
} = {}) {
  if (!dataDir) throw new Error("createApp: dataDir is required");
  const snapshot = createStore({ dataDir, cipher, now });
  const ai = createAiService({
    store: snapshot,
    fetchImpl,
    ...(sleep ? { sleep } : {}),
    random,
    now,
    ...(builtinUrl ? { builtinUrl } : {}),
    ...(tokenRouterBase ? { tokenRouterBase } : {}),
    ...(chatTimeoutMs ? { chatTimeoutMs } : {})
  });
  const sessionToken = randomBytes(32).toString("hex");
  const sessionValue = createHash("sha256").update(sessionToken).digest("hex");
  const resolvedWebRoot = path.resolve(webRoot);
  let port = null;
  let startedAt = null;

  function getSecretsForRedaction() {
    try {
      const key = snapshot.getKey("tokenrouter");
      return key ? [key] : [];
    } catch {
      return [];
    }
  }

  function isAuthenticated(req) {
    const cookies = parseCookies(req.headers.cookie);
    return safeEqual(cookies[COOKIE_NAME] || "", sessionValue);
  }

  function bootstrapUrl() {
    if (!port) throw new Error("bootstrapUrl() доступен только после запуска сервера");
    return `http://127.0.0.1:${port}/?token=${sessionToken}`;
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: publicError(new AppError("METHOD_NOT_ALLOWED", "Метод не поддерживается.")) });
      return;
    }
    let relative;
    try {
      relative = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
    } catch {
      sendJson(res, 400, { ok: false, error: publicError(new AppError("BAD_PATH", "Некорректный путь.")) });
      return;
    }
    const target = path.resolve(resolvedWebRoot, "." + relative);
    if (target !== resolvedWebRoot && !target.startsWith(resolvedWebRoot + path.sep)) {
      sendJson(res, 404, { ok: false, error: publicError(new AppError("NOT_FOUND", "Файл не найден.")) });
      return;
    }
    const extension = path.extname(target).toLowerCase();
    const contentType = ALLOWED_STATIC_EXTENSIONS.get(extension);
    if (!contentType || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      sendJson(res, 404, { ok: false, error: publicError(new AppError("NOT_FOUND", "Файл не найден.")) });
      return;
    }
    let body;
    try {
      body = fs.readFileSync(target);
    } catch {
      sendJson(res, 500, { ok: false, error: publicError(new AppError("STATIC_READ", "Не удалось прочитать файл интерфейса.")) });
      return;
    }
    res.writeHead(200, securityHeaders({
      "Content-Type": contentType,
      "Content-Length": body.length,
      "Cache-Control": "no-store"
    }));
    res.end(req.method === "HEAD" ? undefined : body);
  }

  function authDenied(res) {
    const html =
      "<!doctype html><html lang=\"ru\"><meta charset=\"utf-8\"><title>VibeLab</title>" +
      "<body style=\"font-family:Segoe UI,sans-serif;background:#f3f5f0;color:#102c29;padding:48px\">" +
      "<h1>VibeLab запущен</h1><p>Откройте приложение через ярлык VibeLab на рабочем столе или в меню «Пуск».</p>" +
      "<p>Прямой адрес локального сервера без сессионного ключа не открывается.</p></body></html>";
    res.writeHead(401, securityHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(html)
    }));
    res.end(html);
  }

  function buildSystemPrompt(mode, contextLessonId, includeLesson) {
    const base = [
      "Ты — наставник VibeLab по вайбкодингу и API TokenRouter.",
      "Ты помогаешь новичку учиться: объясняешь простыми словами, показываешь короткие примеры и предлагаешь проверяемые следующие шаги.",
      "Отвечай по-русски. Будь конкретным, не раздувай ответ без необходимости.",
      "Не выдумывай цены, лимиты, версии и поведение сервисов. Если не уверен или данные могли устареть, так и скажи и предложи проверить.",
      "Никогда не запрашивай и не повторяй API-ключи, пароли и другие секреты. Не проси пользователя вставлять ключ в чат.",
      "Ты не запускаешь код и не имеешь доступа к файлам пользователя. Не утверждай, что код был выполнен или протестирован.",
      "Не проси пользователя отключать проверки безопасности. Действия с реальными последствиями должны подтверждаться человеком."
    ];
    const modeInstructions = {
      explain: "Режим «Объяснить»: объясни мысль, затем дай один короткий пример или аналогию и заверши вопросом для самопроверки.",
      review: "Режим «Проверить код»: перечисли риски по важности, дай минимальные исправления. Не придумывай проблем, которых нет в присланном фрагменте.",
      debug: "Режим «Разобрать ошибку»: опирайся только на факты из сообщения. Если данных не хватает, задай один уточняющий вопрос. Предложи шаги проверки по порядку.",
      task: "Режим «Дай задание»: предложи одно небольшое практическое задание на 15–30 минут с измеримым критерием готовности."
    };
    const lines = [...base, "", modeInstructions[mode] || modeInstructions.explain];
    if (includeLesson && contextLessonId) {
      const found = curriculum.findLesson(contextLessonId);
      if (found) {
        lines.push(
          "",
          "Контекст текущего урока. Используй его, если вопрос связан с занятием; не пересказывай его целиком без необходимости:",
          curriculum.buildLessonContext(contextLessonId)
        );
      }
    }
    return lines.join("\n");
  }

  async function handleAiChat(body) {
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      throw new AppError("BAD_MESSAGES", "Передайте сообщение для наставника.");
    }
    const mode = VALID_MODES.has(body.mode) ? body.mode : snapshot.getState().mentor.mode;
    const cleanMessages = [];
    for (const item of body.messages.slice(-12)) {
      if (!isPlainObject(item) || (item.role !== "user" && item.role !== "assistant")) {
        throw new AppError("BAD_MESSAGES", "В чат можно передавать только сообщения пользователя и наставника.");
      }
      if (typeof item.content !== "string" || !item.content.trim()) continue;
      if (item.content.length > 6000) {
        throw new AppError("TOO_LONG", "Одно сообщение длиннее 6000 символов.", "Сократите вопрос или пришлите только нужный фрагмент кода.");
      }
      cleanMessages.push({ role: item.role, content: redactSecrets(cleanText(item.content, 6000)) });
    }
    if (cleanMessages.length === 0 || cleanMessages[cleanMessages.length - 1].role !== "user") {
      throw new AppError("BAD_MESSAGES", "Последнее сообщение должно быть вопросом пользователя.");
    }
    const totalLength = cleanMessages.reduce((sum, item) => sum + item.content.length, 0);
    if (totalLength > 26000) {
      throw new AppError("TOO_LONG", "Переписка слишком длинная для одного запроса.", "Начните новый диалог.");
    }

    const current = snapshot.getState();
    const includeLesson = Boolean(current.settings.ai.includeLesson);
    const contextLessonId = current.mentor.contextLessonId;
    const system = buildSystemPrompt(mode, contextLessonId, includeLesson);
    const messages = [{ role: "system", content: system }, ...cleanMessages];
    const settings = current.settings.ai;
    const reply = await ai.chat({
      provider: settings.provider,
      messages,
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      model: settings.tokenRouterModel,
      allowOfflineFallback: Boolean(settings.offlineFallback),
      offlineContext: { messages: cleanMessages, mode, lessonId: includeLesson ? contextLessonId : null }
    });
    const lastUser = cleanMessages[cleanMessages.length - 1];
    const updated = snapshot.appendMentorExchange(lastUser.content, reply, mode);
    return { reply, snapshot: updated };
  }

  async function handlePlaygroundChat(body) {
    const provider = body.provider;
    if (provider !== "builtin" && provider !== "tokenrouter") {
      throw new AppError("BAD_PROVIDER", "Выберите встроенную ИИ или TokenRouter.");
    }
    const rawSystemPrompt = body.systemPrompt ?? "";
    const rawUserPrompt = body.userPrompt ?? "";
    if (typeof rawSystemPrompt !== "string" || typeof rawUserPrompt !== "string") {
      throw new AppError("BAD_PROMPT", "Системное и пользовательское сообщения должны быть строками.");
    }
    if (rawSystemPrompt.length > 8000) {
      throw new AppError("TOO_LONG", "Системное сообщение длиннее 8 000 символов.");
    }
    if (rawUserPrompt.length > 12000) {
      throw new AppError("TOO_LONG", "Пользовательский запрос длиннее 12 000 символов.");
    }
    const systemPrompt = cleanText(rawSystemPrompt, 8000);
    const userPrompt = cleanText(rawUserPrompt, 12000);
    if (!userPrompt.trim()) {
      throw new AppError("BAD_PROMPT", "Введите пользовательский запрос.", "Например: объясни, что делает HTTP 429.");
    }
    const model = provider === "builtin" ? HORDE_PRIMARY_MODEL : cleanText(body.model || "", 120).trim();
    if (provider === "tokenrouter" && !model) {
      throw new AppError("BAD_MODEL", "Укажите идентификатор модели TokenRouter.");
    }
    const messages = [];
    if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt });
    messages.push({ role: "user", content: userPrompt });
    const result = await ai.chat({
      provider,
      messages,
      temperature: body.temperature,
      maxTokens: body.maxTokens,
      model,
      allowOfflineFallback: false,
      includeRaw: true
    });
    return {
      reply: {
        text: result.text,
        source: result.source,
        providerLabel: result.providerLabel,
        model: result.model,
        usage: result.usage,
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
        attempts: result.attempts
      },
      raw: result.raw
    };
  }

  async function handleApi(req, res, url) {
    const pathname = url.pathname;
    const method = req.method || "GET";
    if (pathname === "/api/health" && method === "GET") {
      sendOk(res, { status: "ok", version: APP_VERSION });
      return;
    }
    if (!isAuthenticated(req)) {
      if (pathname.startsWith("/api/")) {
        sendJson(res, 401, { ok: false, error: { code: "UNAUTHENTICATED", message: "Сессия приложения не подтверждена.", hint: "Откройте VibeLab через ярлык приложения." } });
      } else {
        authDenied(res);
      }
      return;
    }
    const secrets = getSecretsForRedaction();
    try {
      let body = {};
      if (method === "POST") body = await readJsonBody(req);

      if (pathname === "/api/bootstrap" && method === "GET") {
        sendOk(res, {
          curriculum: sanitizedCurriculum(),
          reading: codeReading.getPublicReading(),
          ...snapshot.getSnapshot(),
          meta: {
            version: APP_VERSION,
            builtinModel: HORDE_PRIMARY_MODEL,
            tokenRouterBase: TOKENROUTER_BASE,
            tokenRouterDefaultModel: TOKENROUTER_DEFAULT_MODEL,
            providers: [
              { id: "builtin", label: "Встроенная бесплатная ИИ", needsKey: false },
              { id: "tokenrouter", label: "TokenRouter API", needsKey: true }
            ],
            modes: [
              { id: "explain", label: "Объяснить" },
              { id: "review", label: "Проверить код" },
              { id: "debug", label: "Разобрать ошибку" },
              { id: "task", label: "Дай задание" }
            ]
          }
        });
        return;
      }

      if (pathname === "/api/mentor/context" && method === "POST") {
        const contextLessonId = body.lessonId === null || body.lessonId === undefined ? null : body.lessonId;
        sendOk(res, snapshot.setMentorPreferences({ contextLessonId }));
        return;
      }
      if (pathname === "/api/mentor/clear" && method === "POST") {
        sendOk(res, snapshot.clearMentor());
        return;
      }
      if (pathname === "/api/progress/check" && method === "POST") {
        const checked = snapshot.checkLesson(body.lessonId, body.answers);
        sendOk(res, { results: checked.results, allCorrect: checked.allCorrect, score: checked.score, snapshot: checked.snapshot });
        return;
      }
      if (pathname === "/api/progress/touch" && method === "POST") {
        sendOk(res, snapshot.touchLastLesson(body.lessonId));
        return;
      }
      if (pathname === "/api/progress/reset" && method === "POST") {
        sendOk(res, snapshot.resetProgress());
        return;
      }
      if (pathname === "/api/reading/check" && method === "POST") {
        const checked = snapshot.checkCodeReading(body.exerciseId, body.optionIndex);
        sendOk(res, {
          correct: checked.correct,
          correctIndex: checked.correctIndex,
          why: checked.why,
          hint: checked.hint,
          firstTime: checked.firstTime,
          completed: checked.completed,
          levelComplete: checked.levelComplete,
          level: checked.level,
          snapshot: checked.snapshot
        });
        return;
      }
      if (pathname === "/api/settings/ai" && method === "POST") {
        sendOk(res, snapshot.updateAiSettings(body));
        return;
      }
      if (pathname === "/api/settings/playground" && method === "POST") {
        sendOk(res, snapshot.updatePlaygroundSettings(body));
        return;
      }
      if (pathname === "/api/settings/key" && method === "POST") {
        const secretsStatus = snapshot.setKey(body.provider || "tokenrouter", body.apiKey);
        const current = snapshot.getSnapshot();
        sendOk(res, { ...current, secrets: secretsStatus });
        return;
      }
      if (pathname === "/api/settings/key/remove" && method === "POST") {
        const secretsStatus = snapshot.removeKey(body.provider || "tokenrouter");
        const current = snapshot.getSnapshot();
        sendOk(res, { ...current, secrets: secretsStatus });
        return;
      }
      if (pathname === "/api/ai/test" && method === "POST") {
        const test = await ai.testConnection(body.provider || "builtin", body.model);
        sendOk(res, test);
        return;
      }
      if (pathname === "/api/ai/models" && method === "POST") {
        sendOk(res, await ai.listModels(body.provider || "builtin"));
        return;
      }
      if (pathname === "/api/ai/chat" && method === "POST") {
        sendOk(res, await handleAiChat(body));
        return;
      }
      if (pathname === "/api/playground/chat" && method === "POST") {
        sendOk(res, await handlePlaygroundChat(body));
        return;
      }

      if (pathname.startsWith("/api/")) {
        const knownPath = new Set([
          "/api/bootstrap", "/api/mentor/context", "/api/mentor/clear", "/api/progress/check",
          "/api/progress/touch", "/api/progress/reset", "/api/settings/ai", "/api/settings/playground",
          "/api/settings/key", "/api/settings/key/remove", "/api/ai/test", "/api/ai/models",
          "/api/ai/chat", "/api/playground/chat", "/api/reading/check"
        ]).has(pathname);
        throw new AppError(knownPath ? "METHOD_NOT_ALLOWED" : "NOT_FOUND", knownPath ? "Метод API не поддерживается." : "Метод API не найден.");
      }
    } catch (error) {
      if (error instanceof AppError) {
        sendError(res, error, secrets);
      } else {
        if (typeof logger === "function") {
          try {
            logger("internal", error?.name || "Error", error?.message || "");
          } catch {
            // Логирование не должно ломать ответ.
          }
        }
        sendError(res, new AppError("INTERNAL", "Внутренняя ошибка приложения.", "Повторите действие. Если ошибка останется, перезапустите VibeLab."), secrets);
      }
    }
  }

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      sendJson(res, 400, { ok: false, error: { code: "BAD_URL", message: "Некорректный адрес." } });
      return;
    }
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      handleApi(req, res, url).catch(() => {
        if (!res.headersSent) {
          sendError(res, new AppError("INTERNAL", "Внутренняя ошибка приложения."));
        } else {
          try { res.end(); } catch { /* соединение уже закрыто */ }
        }
      });
      return;
    }

    // Одноразовый bootstrap: токен из ярлыка меняется на HttpOnly-cookie и исчезает из адреса.
    if (url.pathname === "/" && url.searchParams.has("token")) {
      const incoming = url.searchParams.get("token") || "";
      if (!safeEqual(incoming, sessionToken)) {
        res.writeHead(401, securityHeaders({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }));
        res.end("Неверный ключ запуска VibeLab. Откройте приложение через ярлык.");
        return;
      }
      res.writeHead(302, securityHeaders({
        "Set-Cookie": `${COOKIE_NAME}=${sessionValue}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`,
        "Location": "/",
        "Cache-Control": "no-store"
      }));
      res.end();
      return;
    }
    if (!isAuthenticated(req)) {
      authDenied(res);
      return;
    }
    serveStatic(req, res, url.pathname);
  });

  server.requestTimeout = 120000;
  server.headersTimeout = 130000;
  server.keepAliveTimeout = 5000;

  async function listen(requestedPort = 0, host = "127.0.0.1") {
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        const address = server.address();
        port = address.port;
        startedAt = now();
        const url = bootstrapUrl();
        resolve({ host, port, url });
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(requestedPort, host);
    });
  }

  async function close() {
    if (!server.listening) return;
    const closed = new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    // Не даём закрытию окна ждать многоминутный ответ внешней ИИ:
    // активные локальные соединения больше не нужны, процесс завершается.
    server.closeAllConnections?.();
    await closed;
  }

  return {
    server,
    store: snapshot,
    ai,
    listen,
    close,
    bootstrapUrl,
    sessionToken,
    get startedAt() { return startedAt; }
  };
}

module.exports = {
  createApp,
  sanitizedCurriculum,
  APP_VERSION
};
