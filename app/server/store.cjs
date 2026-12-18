"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const curriculum = require("../content/curriculum.js");
const codeReading = require("../content/code-reading.js");
const { AppError, isPlainObject, clampNumber, cleanText, redactSecrets } = require("./util.cjs");

const SCHEMA_VERSION = 1;
const MAX_MENTOR_MESSAGES = 40;
const VALID_PROVIDERS = new Set(["builtin", "tokenrouter"]);
const VALID_MODES = new Set(["explain", "review", "debug", "task"]);

const DEFAULT_SYSTEM_PROMPT =
  "Ты полезный ассистент. Отвечай кратко и по делу. Если не хватает данных, задай один уточняющий вопрос.";

function defaultPlayground() {
  return {
    provider: "builtin",
    model: "MiniMax-M3",
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    userPrompt: "Объясни в двух предложениях, что делает HTTP-заголовок Authorization.",
    temperature: 0.3,
    maxTokens: 400
  };
}

function createEmptyState(nowMs) {
  const iso = new Date(nowMs).toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: iso,
    updatedAt: iso,
    progress: {
      completed: {},
      quiz: { attempts: 0, correct: 0, byLesson: {} },
      lastLessonId: null,
      lastModuleId: null
    },
    codeReading: {
      completed: {},
      attempts: 0,
      correct: 0,
      byExercise: {}
    },
    settings: {
      ai: {
        provider: "builtin",
        tokenRouterModel: "MiniMax-M3",
        temperature: 0.4,
        maxTokens: 900,
        offlineFallback: true,
        includeLesson: true
      },
      playground: defaultPlayground()
    },
    mentor: {
      messages: [],
      mode: "explain",
      contextLessonId: null
    }
  };
}

function normalizeState(raw, nowMs) {
  const base = createEmptyState(nowMs);
  if (!isPlainObject(raw)) return base;
  const lessonIds = new Set(curriculum.getAllLessonIds());
  const iso = new Date(nowMs).toISOString();

  base.createdAt = typeof raw.createdAt === "string" && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : iso;
  base.updatedAt = typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : iso;

  const progress = isPlainObject(raw.progress) ? raw.progress : {};
  if (isPlainObject(progress.completed)) {
    for (const [lessonId, entry] of Object.entries(progress.completed)) {
      if (!lessonIds.has(lessonId) || !isPlainObject(entry)) continue;
      const completedAt = typeof entry.completedAt === "string" && !Number.isNaN(Date.parse(entry.completedAt)) ? entry.completedAt : iso;
      base.progress.completed[lessonId] = {
        completedAt,
        score: Math.round(clampNumber(entry.score, 0, 100, 100))
      };
    }
  }
  if (isPlainObject(progress.quiz)) {
    base.progress.quiz.attempts = Math.max(0, Math.floor(clampNumber(progress.quiz.attempts, 0, 1e9, 0)));
    base.progress.quiz.correct = Math.max(0, Math.floor(clampNumber(progress.quiz.correct, 0, 1e9, 0)));
    if (isPlainObject(progress.quiz.byLesson)) {
      for (const [lessonId, entry] of Object.entries(progress.quiz.byLesson)) {
        if (!lessonIds.has(lessonId) || !isPlainObject(entry)) continue;
        base.progress.quiz.byLesson[lessonId] = {
          attempts: Math.max(0, Math.floor(clampNumber(entry.attempts, 0, 1e9, 0))),
          correct: Math.max(0, Math.floor(clampNumber(entry.correct, 0, 1e9, 0)))
        };
      }
    }
  }
  if (typeof progress.lastLessonId === "string" && lessonIds.has(progress.lastLessonId)) {
    base.progress.lastLessonId = progress.lastLessonId;
    const found = curriculum.findLesson(progress.lastLessonId);
    base.progress.lastModuleId = found ? found.module.id : null;
  }

  const readingIds = new Set(codeReading.exercises.map((exercise) => exercise.id));
  const rawReading = isPlainObject(raw.codeReading) ? raw.codeReading : {};
  base.codeReading.attempts = Math.max(0, Math.floor(clampNumber(rawReading.attempts, 0, 1e9, 0)));
  base.codeReading.correct = Math.max(0, Math.floor(clampNumber(rawReading.correct, 0, 1e9, 0)));
  if (isPlainObject(rawReading.completed)) {
    for (const [exerciseId, entry] of Object.entries(rawReading.completed)) {
      if (!readingIds.has(exerciseId) || !isPlainObject(entry)) continue;
      const completedAt = typeof entry.completedAt === "string" && !Number.isNaN(Date.parse(entry.completedAt)) ? entry.completedAt : iso;
      base.codeReading.completed[exerciseId] = {
        completedAt,
        attempts: Math.max(1, Math.floor(clampNumber(entry.attempts, 0, 1e9, 1)))
      };
    }
  }
  if (isPlainObject(rawReading.byExercise)) {
    for (const [exerciseId, entry] of Object.entries(rawReading.byExercise)) {
      if (!readingIds.has(exerciseId) || !isPlainObject(entry)) continue;
      base.codeReading.byExercise[exerciseId] = {
        attempts: Math.max(0, Math.floor(clampNumber(entry.attempts, 0, 1e9, 0))),
        correct: Math.max(0, Math.floor(clampNumber(entry.correct, 0, 1e9, 0)))
      };
    }
  }

  const rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
  const ai = isPlainObject(rawSettings.ai) ? rawSettings.ai : {};
  if (VALID_PROVIDERS.has(ai.provider)) base.settings.ai.provider = ai.provider;
  if (typeof ai.tokenRouterModel === "string" && ai.tokenRouterModel.trim()) {
    base.settings.ai.tokenRouterModel = cleanText(ai.tokenRouterModel.trim(), 120);
  }
  base.settings.ai.temperature = clampNumber(ai.temperature, 0, 2, base.settings.ai.temperature);
  base.settings.ai.maxTokens = Math.round(clampNumber(ai.maxTokens, 64, 4096, base.settings.ai.maxTokens));
  if (typeof ai.offlineFallback === "boolean") base.settings.ai.offlineFallback = ai.offlineFallback;
  if (typeof ai.includeLesson === "boolean") base.settings.ai.includeLesson = ai.includeLesson;

  const pg = isPlainObject(rawSettings.playground) ? rawSettings.playground : {};
  if (VALID_PROVIDERS.has(pg.provider)) base.settings.playground.provider = pg.provider;
  if (typeof pg.model === "string" && pg.model.trim()) base.settings.playground.model = cleanText(pg.model.trim(), 120);
  if (typeof pg.systemPrompt === "string") base.settings.playground.systemPrompt = cleanText(pg.systemPrompt, 8000);
  if (typeof pg.userPrompt === "string") base.settings.playground.userPrompt = cleanText(pg.userPrompt, 12000);
  base.settings.playground.temperature = clampNumber(pg.temperature, 0, 2, base.settings.playground.temperature);
  base.settings.playground.maxTokens = Math.round(clampNumber(pg.maxTokens, 32, 4096, base.settings.playground.maxTokens));

  const mentor = isPlainObject(raw.mentor) ? raw.mentor : {};
  if (Array.isArray(mentor.messages)) {
    const messages = [];
    for (const item of mentor.messages.slice(-MAX_MENTOR_MESSAGES)) {
      if (!isPlainObject(item)) continue;
      if (item.role !== "user" && item.role !== "assistant") continue;
      const content = cleanText(item.content, 12000).trim();
      if (!content) continue;
      const message = {
        id: typeof item.id === "string" ? item.id : randomUUID(),
        role: item.role,
        content: redactSecrets(content),
        at: typeof item.at === "string" && !Number.isNaN(Date.parse(item.at)) ? item.at : iso
      };
      if (item.role === "assistant") {
        message.source = typeof item.source === "string" ? item.source.slice(0, 24) : "offline";
        message.model = typeof item.model === "string" ? item.model.slice(0, 120) : "";
        if (typeof item.notice === "string" && item.notice) message.notice = cleanText(item.notice, 500);
      }
      messages.push(message);
    }
    base.mentor.messages = messages.slice(-MAX_MENTOR_MESSAGES);
  }
  if (VALID_MODES.has(mentor.mode)) base.mentor.mode = mentor.mode;
  if (typeof mentor.contextLessonId === "string" && lessonIds.has(mentor.contextLessonId)) {
    base.mentor.contextLessonId = mentor.contextLessonId;
  }
  return base;
}

function atomicWriteJson(file, value, { backup = true } = {}) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const data = JSON.stringify(value, null, 2);
  fs.writeFileSync(tmp, data, "utf8");
  try {
    if (backup && fs.existsSync(file)) {
      try {
        fs.copyFileSync(file, `${file}.bak`);
      } catch {
        // Резервная копия не должна мешать основной записи.
      }
    }
    fs.renameSync(tmp, file);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // Временный файл уберёт следующая загрузка.
    }
  }
}

function readJsonFile(file) {
  const text = fs.readFileSync(file, "utf8");
  return JSON.parse(text);
}

function createStore({ dataDir, cipher = null, now = () => Date.now() }) {
  if (!dataDir) throw new Error("createStore: dataDir is required");
  const stateFile = path.join(dataDir, "state.json");
  const secretsFile = path.join(dataDir, "secrets.json");
  const runtimeKeys = new Map();
  const keyMemo = new Map();
  let recoveryNotice = null;
  let secretsState = { schemaVersion: 1, keys: {} };
  let state;

  fs.mkdirSync(dataDir, { recursive: true });

  function loadSecrets() {
    try {
      if (!fs.existsSync(secretsFile)) return;
      const raw = readJsonFile(secretsFile);
      if (!isPlainObject(raw) || !isPlainObject(raw.keys)) return;
      const clean = {};
      for (const [provider, entry] of Object.entries(raw.keys)) {
        if (!VALID_PROVIDERS.has(provider) || !isPlainObject(entry)) continue;
        if (typeof entry.blob === "string" && entry.blob.length > 0) {
          clean[provider] = {
            blob: entry.blob,
            hint: typeof entry.hint === "string" ? entry.hint.slice(-4) : "",
            savedAt: typeof entry.savedAt === "string" ? entry.savedAt : new Date(now()).toISOString()
          };
        }
      }
      secretsState = { schemaVersion: 1, keys: clean };
    } catch {
      secretsState = { schemaVersion: 1, keys: {} };
      recoveryNotice = "Файл ключей повреждён и не был загружен. Сохраните ключ TokenRouter заново.";
    }
  }

  function loadState() {
    let parseError = null;
    let shouldPersist = false;
    for (const candidate of [stateFile, `${stateFile}.bak`]) {
      if (!fs.existsSync(candidate)) continue;
      try {
        const raw = readJsonFile(candidate);
        if (!isPlainObject(raw)) throw new Error("state is not an object");
        state = normalizeState(raw, now());
        if (candidate !== stateFile) {
          recoveryNotice = "Основной файл прогресса был повреждён. Данные восстановлены из резервной копии.";
          shouldPersist = true;
        }
        if (shouldPersist) persistState({ backup: false });
        return;
      } catch (error) {
        parseError = error;
        if (candidate === stateFile) {
          try {
            const crashCopy = path.join(dataDir, `state.corrupt-${Date.now()}.json`);
            fs.copyFileSync(candidate, crashCopy);
          } catch {
            // Сохраняем хотя бы исходный файл на месте, если копирование не удалось.
          }
        }
      }
    }
    state = createEmptyState(now());
    if (parseError) {
      recoveryNotice = "Файл прогресса повреждён. Начато с чистого состояния, повреждённый файл сохранён рядом.";
      shouldPersist = true;
    } else {
      shouldPersist = true;
    }
    if (shouldPersist) persistState({ backup: false });
  }

  function persistState({ backup = true } = {}) {
    state.updatedAt = new Date(now()).toISOString();
    atomicWriteJson(stateFile, state, { backup });
  }

  function persistSecrets() {
    atomicWriteJson(secretsFile, secretsState);
  }

  loadSecrets();
  loadState();

  function getState() {
    return structuredClone(state);
  }

  function secretStatus() {
    const result = {};
    for (const provider of VALID_PROVIDERS) {
      if (provider === "builtin") continue;
      const entry = secretsState.keys[provider];
      const runtimeKey = runtimeKeys.get(provider);
      const hasRuntime = Boolean(runtimeKey);
      const saved = Boolean(entry?.blob) || hasRuntime;
      const persistent = Boolean(entry?.blob) && Boolean(cipher?.available);
      result[provider] = {
        saved,
        persistent,
        ephemeral: hasRuntime && !entry?.blob,
        hint: entry?.hint ? `••••${entry.hint}` : runtimeKey ? `••••${runtimeKey.slice(-4)}` : ""
      };
    }
    return result;
  }

  function getSnapshot() {
    return {
      state: getState(),
      secrets: secretStatus(),
      recoveryNotice,
      storage: {
        dataDir,
        secureStorageAvailable: Boolean(cipher?.available),
        persistentSecrets: Boolean(cipher?.available)
      }
    };
  }

  function setKey(provider, rawKey) {
    if (provider !== "tokenrouter") {
      throw new AppError("BAD_PROVIDER", "Ключ можно сохранить только для TokenRouter.", "Выберите TokenRouter в настройках.");
    }
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (key.length < 12 || key.length > 512 || !/^[A-Za-z0-9._~-]+$/.test(key)) {
      throw new AppError(
        "BAD_KEY",
        "Ключ должен быть одной строкой от 12 до 512 символов без пробелов.",
        "Скопируйте ключ из консоли TokenRouter целиком и вставьте в поле."
      );
    }
    if (cipher?.available) {
      let blob;
      try {
        blob = cipher.encrypt(key);
      } catch {
        throw new AppError("KEY_ENCRYPT_FAILED", "Не удалось зашифровать ключ средствами системы.", "Попробуйте ещё раз или перезапустите VibeLab.");
      }
      if (typeof blob !== "string" || !blob) {
        throw new AppError("KEY_ENCRYPT_FAILED", "Системное шифрование вернуло пустой результат.", "Ключ не сохранён.");
      }
      const previousEntry = secretsState.keys[provider];
      secretsState.keys[provider] = { blob, hint: key.slice(-4), savedAt: new Date(now()).toISOString() };
      try {
        persistSecrets();
      } catch {
        if (previousEntry) secretsState.keys[provider] = previousEntry;
        else delete secretsState.keys[provider];
        throw new AppError("KEY_SAVE_FAILED", "Не удалось сохранить зашифрованный ключ на диск.", "Проверьте свободное место и права на папку данных, затем повторите.");
      }
      runtimeKeys.delete(provider);
      keyMemo.set(provider, key);
    } else {
      runtimeKeys.set(provider, key);
    }
    return secretStatus();
  }

  function removeKey(provider = "tokenrouter") {
    keyMemo.delete(provider);
    runtimeKeys.delete(provider);
    if (secretsState.keys[provider]) {
      delete secretsState.keys[provider];
      persistSecrets();
    }
    return secretStatus();
  }

  function getKey(provider = "tokenrouter") {
    if (keyMemo.has(provider)) return keyMemo.get(provider);
    if (runtimeKeys.has(provider)) return runtimeKeys.get(provider);
    const entry = secretsState.keys[provider];
    if (!entry?.blob) return null;
    if (!cipher?.available) {
      throw new AppError("SECURE_STORAGE_UNAVAILABLE", "Сохранённый ключ нельзя расшифровать в этом режиме.", "Перезапустите установленное приложение VibeLab.");
    }
    try {
      const key = cipher.decrypt(entry.blob);
      if (typeof key !== "string" || !key) throw new Error("empty decrypt");
      keyMemo.set(provider, key);
      return key;
    } catch {
      throw new AppError(
        "KEY_DECRYPT_FAILED",
        "Не удалось расшифровать сохранённый ключ TokenRouter.",
        "Удалите ключ и сохраните его заново в настройках."
      );
    }
  }

  function updateAiSettings(patch) {
    if (!isPlainObject(patch)) throw new AppError("BAD_SETTINGS", "Не переданы настройки.");
    const next = { ...state.settings.ai };
    if (patch.provider !== undefined) {
      if (!VALID_PROVIDERS.has(patch.provider)) throw new AppError("BAD_PROVIDER", "Неизвестный провайдер ИИ.");
      next.provider = patch.provider;
    }
    if (patch.tokenRouterModel !== undefined) {
      const model = cleanText(patch.tokenRouterModel, 120).trim();
      if (model.length < 1 || model.length > 120 || /[\r\n\t]/.test(model)) {
        throw new AppError("BAD_MODEL", "Укажите идентификатор модели TokenRouter, например MiniMax-M3.");
      }
      next.tokenRouterModel = model;
    }
    if (patch.temperature !== undefined) {
      next.temperature = clampNumber(patch.temperature, 0, 2, next.temperature);
    }
    if (patch.maxTokens !== undefined) {
      next.maxTokens = Math.round(clampNumber(patch.maxTokens, 64, 4096, next.maxTokens));
    }
    if (patch.offlineFallback !== undefined) next.offlineFallback = Boolean(patch.offlineFallback);
    if (patch.includeLesson !== undefined) next.includeLesson = Boolean(patch.includeLesson);
    state.settings.ai = next;
    persistState();
    return getSnapshot();
  }

  function updatePlaygroundSettings(patch) {
    if (!isPlainObject(patch)) throw new AppError("BAD_SETTINGS", "Не переданы настройки песочницы.");
    const next = { ...state.settings.playground };
    if (patch.provider !== undefined) {
      if (!VALID_PROVIDERS.has(patch.provider)) throw new AppError("BAD_PROVIDER", "Неизвестный провайдер.");
      next.provider = patch.provider;
    }
    if (patch.model !== undefined) {
      const model = cleanText(patch.model, 120).trim();
      if (!model) throw new AppError("BAD_MODEL", "Укажите идентификатор модели.");
      next.model = model;
    }
    if (patch.systemPrompt !== undefined) {
      if (typeof patch.systemPrompt !== "string") throw new AppError("BAD_SETTINGS", "Системный промпт должен быть строкой.");
      if (patch.systemPrompt.length > 8000) throw new AppError("TOO_LONG", "Системное сообщение длиннее 8 000 символов.");
      next.systemPrompt = cleanText(patch.systemPrompt, 8000);
    }
    if (patch.userPrompt !== undefined) {
      if (typeof patch.userPrompt !== "string") throw new AppError("BAD_SETTINGS", "Пользовательский запрос должен быть строкой.");
      if (patch.userPrompt.length > 12000) throw new AppError("TOO_LONG", "Пользовательский запрос длиннее 12 000 символов.");
      next.userPrompt = cleanText(patch.userPrompt, 12000);
    }
    if (patch.temperature !== undefined) next.temperature = clampNumber(patch.temperature, 0, 2, next.temperature);
    if (patch.maxTokens !== undefined) next.maxTokens = Math.round(clampNumber(patch.maxTokens, 32, 4096, next.maxTokens));
    state.settings.playground = next;
    persistState();
    return getSnapshot();
  }

  function setMentorPreferences({ mode, contextLessonId } = {}) {
    let changed = false;
    if (mode !== undefined && VALID_MODES.has(mode) && state.mentor.mode !== mode) {
      state.mentor.mode = mode;
      changed = true;
    }
    if (contextLessonId !== undefined) {
      if (contextLessonId === null || contextLessonId === "") {
        if (state.mentor.contextLessonId !== null) {
          state.mentor.contextLessonId = null;
          changed = true;
        }
      } else if (curriculum.findLesson(contextLessonId)) {
        if (state.mentor.contextLessonId !== contextLessonId) {
          state.mentor.contextLessonId = contextLessonId;
          changed = true;
        }
      } else {
        throw new AppError("LESSON_NOT_FOUND", "Урок для контекста не найден.");
      }
    }
    if (changed) persistState();
    return getSnapshot();
  }

  function appendMentorExchange(userContent, assistant, mode = "explain") {
    const at = new Date(now()).toISOString();
    const userMessage = {
      id: randomUUID(),
      role: "user",
      content: redactSecrets(cleanText(userContent, 6000)),
      at
    };
    const assistantMessage = {
      id: randomUUID(),
      role: "assistant",
      content: redactSecrets(cleanText(assistant.text, 12000)),
      at,
      source: assistant.source || "offline",
      model: cleanText(assistant.model || "", 120)
    };
    if (assistant.notice) assistantMessage.notice = cleanText(assistant.notice, 500);
    if (VALID_MODES.has(mode)) state.mentor.mode = mode;
    state.mentor.messages = [...state.mentor.messages, userMessage, assistantMessage].slice(-MAX_MENTOR_MESSAGES);
    persistState();
    return getSnapshot();
  }

  function clearMentor() {
    state.mentor.messages = [];
    persistState();
    return getSnapshot();
  }

  function resetProgress() {
    const fresh = createEmptyState(now());
    state.progress = fresh.progress;
    state.codeReading = fresh.codeReading;
    persistState();
    return getSnapshot();
  }

  function checkCodeReading(exerciseId, optionIndex) {
    const exercise = codeReading.findExercise(exerciseId);
    if (!exercise) throw new AppError("READING_NOT_FOUND", "Задание по чтению кода не найдено.");
    if (!Number.isInteger(optionIndex)) throw new AppError("BAD_ANSWER", "Ответ должен быть выбран из вариантов.");
    if (optionIndex < 0 || optionIndex >= exercise.options.length) {
      throw new AppError("BAD_ANSWER", "Выбран несуществующий вариант ответа.");
    }
    const isCorrect = optionIndex === exercise.correct;
    const iso = new Date(now()).toISOString();
    const chapter = state.codeReading;
    chapter.attempts += 1;
    const stats = chapter.byExercise[exerciseId] || { attempts: 0, correct: 0 };
    stats.attempts += 1;
    if (isCorrect) {
      chapter.correct += 1;
      stats.correct += 1;
    }
    chapter.byExercise[exerciseId] = stats;
    const firstTime = isCorrect && !chapter.completed[exerciseId];
    if (firstTime) {
      chapter.completed[exerciseId] = { completedAt: iso, attempts: stats.attempts };
    }
    const level = codeReading.getLevel(exercise.levelId);
    const levelItems = codeReading.getExercisesByLevel(exercise.levelId);
    const levelComplete = levelItems.length > 0 && levelItems.every((item) => Boolean(chapter.completed[item.id]));
    persistState();
    return {
      correct: isCorrect,
      correctIndex: exercise.correct,
      why: exercise.why,
      hint: isCorrect ? "" : exercise.hint,
      firstTime,
      completed: Boolean(chapter.completed[exerciseId]),
      levelComplete,
      level: level ? level.number : null,
      state: getState(),
      snapshot: getSnapshot()
    };
  }

  function checkLesson(lessonId, answers) {
    const found = curriculum.findLesson(lessonId);
    if (!found) throw new AppError("LESSON_NOT_FOUND", "Урок не найден.");
    if (!Array.isArray(answers)) throw new AppError("QUIZ_INCOMPLETE", "Ответы не переданы.");
    const { lesson, module } = found;
    if (answers.length !== lesson.quiz.length) {
      throw new AppError("QUIZ_INCOMPLETE", "Ответьте на все вопросы, прежде чем завершать урок.");
    }
    for (const index of answers) {
      if (!Number.isInteger(index)) throw new AppError("BAD_ANSWER", "Ответ должен быть выбран из вариантов.");
    }

    const results = [];
    let correctCount = 0;
    lesson.quiz.forEach((question, index) => {
      if (answers[index] < 0 || answers[index] >= question.options.length) {
        throw new AppError("BAD_ANSWER", "Выбран несуществующий вариант ответа.");
      }
      const isCorrect = answers[index] === question.correct;
      if (isCorrect) correctCount += 1;
      results.push({
        id: question.id,
        correct: isCorrect,
        selected: answers[index],
        correctIndex: question.correct,
        why: question.why,
        hint: isCorrect ? "" : question.hint
      });
    });

    const allCorrect = correctCount === lesson.quiz.length;
    const score = Math.round((correctCount / lesson.quiz.length) * 100);
    const iso = new Date(now()).toISOString();
    state.progress.quiz.attempts += 1;
    state.progress.quiz.correct += correctCount;
    const byLesson = state.progress.quiz.byLesson[lessonId] || { attempts: 0, correct: 0 };
    byLesson.attempts += 1;
    byLesson.correct += correctCount;
    state.progress.quiz.byLesson[lessonId] = byLesson;
    state.progress.lastLessonId = lessonId;
    state.progress.lastModuleId = module.id;

    if (allCorrect) {
      const previous = state.progress.completed[lessonId];
      state.progress.completed[lessonId] = {
        completedAt: previous?.completedAt || iso,
        score: Math.max(previous?.score || 0, score)
      };
    }
    persistState();
    return {
      results,
      allCorrect,
      score,
      state: getState(),
      snapshot: getSnapshot()
    };
  }

  function touchLastLesson(lessonId) {
    const found = curriculum.findLesson(lessonId);
    if (!found) throw new AppError("LESSON_NOT_FOUND", "Урок не найден.");
    if (state.progress.lastLessonId !== lessonId) {
      state.progress.lastLessonId = lessonId;
      state.progress.lastModuleId = found.module.id;
      persistState();
    }
    return getSnapshot();
  }

  return {
    dataDir,
    stateFile,
    secretsFile,
    getSnapshot,
    getState,
    getKey,
    setKey,
    removeKey,
    secretStatus,
    updateAiSettings,
    updatePlaygroundSettings,
    setMentorPreferences,
    appendMentorExchange,
    clearMentor,
    resetProgress,
    checkLesson,
    checkCodeReading,
    touchLastLesson
  };
}

module.exports = {
  createStore,
  createEmptyState,
  normalizeState,
  defaultPlayground,
  SCHEMA_VERSION,
  MAX_MENTOR_MESSAGES
};
