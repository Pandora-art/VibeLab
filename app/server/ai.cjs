"use strict";

const { AppError, isPlainObject, cleanText, redactSecrets } = require("./util.cjs");
const { answerOffline } = require("./offline-mentor.cjs");

const BUILTIN_URL = "https://text.pollinations.ai/openai";
const BUILTIN_MODEL = "openai";
const HORDE_URL = "https://oai.aihorde.net/v1/chat/completions";
const HORDE_ANON_KEY = "0000000000";
const HORDE_PRIMARY_MODEL = "koboldcpp/Apertus-v1.5-8B";
const HORDE_FALLBACK_MODEL = "koboldcpp/gemma-4-E4B-it";
const HORDE_MAX_TOKENS = 512;
const TOKENROUTER_BASE = "https://api.tokenrouter.com/v1";
const TOKENROUTER_DEFAULT_MODEL = "MiniMax-M3";
const VALID_PROVIDERS = new Set(["builtin", "tokenrouter"]);

const NON_RETRYABLE_CONFIG_CODES = new Set([
  "BAD_MESSAGES",
  "TOO_LONG",
  "BAD_TEMPERATURE",
  "BAD_MAX_TOKENS",
  "BAD_MODEL",
  "BAD_PROVIDER"
]);

function providerLabel(provider) {
  return provider === "builtin" ? "Встроенная бесплатная ИИ" : "TokenRouter";
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 30) {
    throw new AppError("BAD_MESSAGES", "Передайте от 1 до 30 сообщений.", "История должна содержать вопросы и ответы.");
  }
  let total = 0;
  const result = [];
  for (const message of messages) {
    if (!isPlainObject(message) || !["system", "user", "assistant"].includes(message.role)) {
      throw new AppError("BAD_MESSAGES", "Сообщение имеет недопустимую роль.");
    }
    if (typeof message.content !== "string" || !message.content.trim()) {
      throw new AppError("BAD_MESSAGES", "Сообщение не должно быть пустым.");
    }
    if (message.content.length > 12000) {
      throw new AppError("TOO_LONG", "Одно сообщение слишком длинное.", "Сократите текст до 12 000 символов.");
    }
    const content = cleanText(message.content, 12000);
    total += content.length;
    result.push({ role: message.role, content });
  }
  if (total > 45000) {
    throw new AppError("TOO_LONG", "Слишком большой объём переписки для одного запроса.", "Начните новый диалог или сократите сообщения.");
  }
  return result;
}

function normalizeOptions({ temperature, maxTokens } = {}) {
  let temp = 0.4;
  if (temperature !== undefined) {
    temp = Number(temperature);
    if (!Number.isFinite(temp) || temp < 0 || temp > 2) {
      throw new AppError("BAD_TEMPERATURE", "Температура должна быть числом от 0 до 2.");
    }
  }
  let tokens = 800;
  if (maxTokens !== undefined) {
    tokens = Number(maxTokens);
    if (!Number.isFinite(tokens)) {
      throw new AppError("BAD_MAX_TOKENS", "max_tokens должен быть числом.");
    }
    tokens = Math.round(tokens);
    if (tokens < 16 || tokens > 4096) {
      throw new AppError("BAD_MAX_TOKENS", "max_tokens должен быть от 16 до 4096.");
    }
  }
  return { temperature: Math.round(temp * 100) / 100, maxTokens: tokens };
}

/**
 * Бесплатный Classic API Pollinations принимает до 16 000 символов во всех
 * сообщениях вместе. Старые реплики можно отбросить, но системную инструкцию
 * и последний вопрос пользователя нужно сохранить.
 */
function fitBuiltinMessages(messages) {
  const result = messages.slice();
  const totalChars = () => result.reduce((sum, item) => sum + item.content.length, 0);
  while (totalChars() > 15000) {
    const removable = result.findIndex((item, index) => index > 0 && index < result.length - 1 && item.role !== "system");
    if (removable < 0) break;
    result.splice(removable, 1);
  }
  if (totalChars() > 15000) {
    throw new AppError(
      "TOO_LONG",
      "Сообщение слишком длинное для бесплатной ИИ.",
      "Сократите текст до 12 000 символов или начните новый диалог. Для длинных материалов используйте TokenRouter."
    );
  }
  return result;
}

function extractAssistantText(payload) {
  if (!isPlainObject(payload)) return null;
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
  if (!isPlainObject(choice) || !isPlainObject(choice.message)) return null;
  const content = choice.message.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (typeof part === "string") return part;
        if (isPlainObject(part) && typeof part.text === "string") return part.text;
        return "";
      })
      .join("")
      .trim();
    return text || null;
  }
  return null;
}

function normalizeUsage(usage) {
  if (!isPlainObject(usage)) return null;
  const input = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens);
  const output = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens);
  const total = Number(usage.total_tokens ?? usage.totalTokens);
  if (![input, output, total].some(Number.isFinite)) return null;
  return {
    inputTokens: Number.isFinite(input) ? input : null,
    outputTokens: Number.isFinite(output) ? output : null,
    totalTokens: Number.isFinite(total) ? total : (Number.isFinite(input) && Number.isFinite(output) ? input + output : null)
  };
}

function providerErrorMessage(payload, fallbackText) {
  if (isPlainObject(payload)) {
    const candidates = [
      payload.error?.message,
      payload.error?.error?.message,
      payload.error,
      payload.message
    ];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  }
  return String(fallbackText || "").replace(/\s+/g, " ").trim().slice(0, 360);
}

function statusError(status, providerMessage, provider, attempts = 1, latencyMs = null) {
  let code;
  let message;
  let hint;
  let retryable = false;
  if (provider === "builtin") {
    if (status === 400) {
      code = "BAD_REQUEST";
      message = "Бесплатный сервис не принял запрос (400).";
      hint = "Упростите сообщение или начните новый диалог. Если ошибка повторяется, переключитесь на TokenRouter или офлайн-режим.";
    } else if (status === 401 || status === 403) {
      code = "BUILTIN_REJECTED";
      message = "Бесплатный сервис отклонил анонимный запрос.";
      hint = "Попробуйте позже или используйте TokenRouter со своим ключом.";
    } else if (status === 402) {
      code = "FREE_LIMIT";
      message = "Бесплатный анонимный лимит исчерпан (402).";
      hint = "Анонимный тариф разрешает примерно один запрос раз в 45 секунд. Подождите или используйте TokenRouter / офлайн-режим.";
    } else if (status === 404) {
      code = "NOT_FOUND";
      message = "Бесплатный endpoint временно недоступен (404).";
      hint = "Попробуйте позже или переключитесь на TokenRouter.";
    } else if (status === 413) {
      code = "TOO_LONG";
      message = "Слишком длинный запрос для бесплатной ИИ (413).";
      hint = "Сократите сообщение или начните новый диалог.";
    } else if (status === 422) {
      code = "UNPROCESSABLE";
      message = "Бесплатный сервис не смог обработать ответ (422).";
      hint = "Попробуйте переформулировать запрос или переключитесь на TokenRouter.";
    } else if (status === 429) {
      code = "FREE_RATE_LIMITED";
      message = "Бесплатный сервис ограничил частоту запросов (429).";
      hint = "Подождите около минуты и повторите. Не отправляйте запросы в цикле.";
      retryable = true;
    } else if (status >= 500) {
      code = "UPSTREAM_ERROR";
      message = `Бесплатный сервис временно недоступен (${status}).`;
      hint = "Это сбой на стороне сервиса. Повторите позже или используйте офлайн-режим.";
      retryable = true;
    } else {
      code = "HTTP_ERROR";
      message = `Бесплатный сервис вернул ошибку ${status}.`;
      hint = "Попробуйте позже или переключитесь на TokenRouter.";
    }
  } else if (status === 400) {
    code = "BAD_REQUEST";
    message = "Сервис не принял запрос (400).";
    hint = "Проверьте JSON, модель и параметры temperature / max_tokens. Повтор с тем же телом не поможет.";
  } else if (status === 401) {
    code = "UNAUTHORIZED";
    message = "Ключ API не принят (401).";
    hint = "Проверьте ключ TokenRouter в настройках: он не должен содержать пробелов и должен быть активен.";
  } else if (status === 402) {
    code = "INSUFFICIENT_BALANCE";
    message = "Недостаточно средств на счёте TokenRouter (402).";
    hint = "Проверьте баланс в консоли TokenRouter или переключитесь на встроенную бесплатную ИИ.";
  } else if (status === 403) {
    code = "FORBIDDEN";
    message = "Доступ к модели или действию запрещён (403).";
    hint = "Проверьте права ключа и доступность выбранной модели для вашего аккаунта.";
  } else if (status === 404) {
    code = "NOT_FOUND";
    message = "Адрес API или модель не найдены (404).";
    hint = "Base URL TokenRouter: https://api.tokenrouter.com/v1. Идентификатор модели должен точно совпадать с каталогом.";
  } else if (status === 429) {
    code = "RATE_LIMITED";
    message = "Превышен лимит запросов (429).";
    hint = "Подождите и повторите позже. Не отправляйте запросы в цикле.";
    retryable = true;
  } else if (status >= 500) {
    code = "UPSTREAM_ERROR";
    message = `Сервис временно недоступен (${status}).`;
    hint = "Это сбой на стороне сервиса. Можно повторить запрос позже или включить офлайн-режим.";
    retryable = true;
  } else {
    code = "HTTP_ERROR";
    message = `Сервис вернул ошибку ${status}.`;
    hint = "Проверьте запрос и повторите позже.";
  }
  return new AppError(code, message, hint, {
    httpStatus: status,
    provider,
    providerMessage: providerMessage ? redactSecrets(providerMessage).slice(0, 360) : "",
    retryable,
    attempts,
    latencyMs
  });
}

function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAiService({
  store,
  fetchImpl = globalThis.fetch,
  sleep = sleepDefault,
  random = Math.random,
  now = () => Date.now(),
  builtinUrl = BUILTIN_URL,
  hordeUrl = HORDE_URL,
  tokenRouterBase = TOKENROUTER_BASE,
  chatTimeoutMs = 60000
} = {}) {
  if (!store) throw new Error("createAiService: store is required");
  if (typeof fetchImpl !== "function") throw new Error("createAiService: fetch is unavailable");

  async function requestJson({
    url,
    init,
    provider,
    retries = 2,
    timeoutMs = 60000,
    maxRetryDelayMs = 6000,
    retryOnNetwork = true,
    retryStatuses = null
  }) {
    let lastError = null;
    const started = now();
    for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      let response;
      let text = "";
      try {
        response = await fetchImpl(url, { ...init, signal: controller.signal });
        text = await response.text();
      } catch (error) {
        clearTimeout(timer);
        const latencyMs = Math.max(0, now() - started);
        if (timedOut) {
          lastError = new AppError(
            "TIMEOUT",
            "Сервис ИИ не ответил вовремя.",
            "Попробуйте ещё раз позже или переключитесь на встроенную ИИ / офлайн-режим.",
            { retryable: true, provider, attempts: attempt, latencyMs }
          );
        } else {
          lastError = new AppError(
            "NETWORK",
            "Не удалось связаться с сервисом ИИ.",
            "Проверьте подключение к интернету. Если сеть недоступна, используйте офлайн-наставника.",
            { retryable: true, provider, attempts: attempt, latencyMs }
          );
        }
        if (retryOnNetwork && attempt <= retries) {
          const delay = Math.min(maxRetryDelayMs, 500 * 2 ** (attempt - 1) + Math.floor(random() * 250));
          await sleep(delay);
          continue;
        }
        throw lastError;
      }
      clearTimeout(timer);
      const latencyMs = Math.max(0, now() - started);
      let payload = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = null;
        }
      }

      if (response.ok) {
        if (!payload) {
          throw new AppError(
            "INVALID_RESPONSE",
            "Сервис ИИ вернул ответ в неожиданном формате.",
            "Попробуйте ещё раз или переключитесь на другой источник ответа.",
            { httpStatus: response.status, provider, attempts: attempt, latencyMs, retryable: false }
          );
        }
        return { response, payload, attempts: attempt, latencyMs };
      }

      lastError = statusError(response.status, providerErrorMessage(payload, text), provider, attempt, latencyMs);
      const retryAfter = response.headers?.get?.("retry-after");
      if (retryAfter) {
        const seconds = Number(retryAfter);
        if (Number.isFinite(seconds) && seconds > 0) lastError.extra.retryAfterSeconds = Math.ceil(seconds);
      }
      const retryable = lastError.extra.retryable && (!retryStatuses || retryStatuses.has(response.status));
      if (retryable && attempt <= retries) {
        let delay = 500 * 2 ** (attempt - 1) + Math.floor(random() * 250);
        if (retryAfter) {
          const seconds = Number(retryAfter);
          if (Number.isFinite(seconds) && seconds > 0) delay = Math.max(delay, seconds * 1000);
        }
        await sleep(Math.min(maxRetryDelayMs, delay));
        continue;
      }
      throw lastError;
    }
    throw lastError || new AppError("INTERNAL", "Не удалось выполнить запрос.");
  }

  function offlineReply({ provider, error, offlineContext }) {
    const { mode = "explain", lessonId = null, messages = [] } = offlineContext || {};
    const offline = answerOffline({ messages, mode, lessonId });
    let reason = error instanceof AppError ? `${error.message} ${error.hint || ""}`.replace(/\s+/g, " ").trim() : "Внешний сервис недоступен.";
    if (reason.length > 340) reason = reason.slice(0, 337).trimEnd() + "…";
    return {
      text: offline.text,
      source: "offline",
      model: offline.model,
      usage: null,
      httpStatus: error?.extra?.httpStatus ?? null,
      latencyMs: error?.extra?.latencyMs ?? null,
      attempts: error?.extra?.attempts ?? 0,
      providerLabel: "Офлайн-наставник",
      attemptedProvider: provider,
      notice: `${reason} Ответил офлайн-наставник.`.replace(/\s+/g, " ").trim(),
      fallbackUsed: true
    };
  }

  async function chat({
    provider = "builtin",
    messages,
    temperature,
    maxTokens,
    model,
    allowOfflineFallback = false,
    offlineContext = null,
    includeRaw = false
  } = {}) {
    if (!VALID_PROVIDERS.has(provider)) {
      throw new AppError("BAD_PROVIDER", "Неизвестный провайдер ИИ.");
    }
    try {
      const safeMessages = normalizeMessages(messages);
      const options = normalizeOptions({ temperature, maxTokens });
      if (provider === "builtin") {
        // Бесплатная цепочка: AI Horde (Apertus → Gemma) → Pollinations Classic.
        // Если все внешние источники недоступны, вызывающий код может получить офлайн-ответ.
        const trimmed = fitBuiltinMessages(safeMessages);
        const commonHeaders = { "content-type": "application/json", "user-agent": "VibeLab:1.0:local" };
        const hordeBody = (requestModel) =>
          JSON.stringify({
            model: requestModel,
            messages: trimmed,
            temperature: options.temperature,
            max_tokens: Math.min(options.maxTokens, HORDE_MAX_TOKENS),
            stream: false
          });
        const plan = [
          {
            label: "AI Horde · Apertus",
            url: hordeUrl,
            model: HORDE_PRIMARY_MODEL,
            resultModel: HORDE_PRIMARY_MODEL,
            init: {
              method: "POST",
              headers: { ...commonHeaders, Authorization: `Bearer ${HORDE_ANON_KEY}` },
              body: hordeBody(HORDE_PRIMARY_MODEL)
            },
            retries: 0,
            timeoutMs: Math.min(chatTimeoutMs, 30000)
          },
          {
            label: "AI Horde · Gemma",
            url: hordeUrl,
            model: HORDE_FALLBACK_MODEL,
            resultModel: HORDE_FALLBACK_MODEL,
            init: {
              method: "POST",
              headers: { ...commonHeaders, Authorization: `Bearer ${HORDE_ANON_KEY}` },
              body: hordeBody(HORDE_FALLBACK_MODEL)
            },
            retries: 0,
            timeoutMs: Math.min(chatTimeoutMs, 20000)
          },
          {
            label: "Pollinations Classic",
            url: builtinUrl,
            model: BUILTIN_MODEL,
            resultModel: `pollinations/${BUILTIN_MODEL}`,
            init: {
              method: "POST",
              headers: { ...commonHeaders, referer: "https://vibelab.local" },
              // Classic API принимает только этот набор; temperature он игнорирует.
              body: JSON.stringify({ model: BUILTIN_MODEL, messages: trimmed, referrer: "vibelab" })
            },
            retries: 0,
            timeoutMs: Math.min(chatTimeoutMs, 15000)
          }
        ];

        const errors = [];
        let totalAttempts = 0;
        let totalLatency = 0;
        for (const item of plan) {
          try {
            const responseData = await requestJson({
              url: item.url,
              init: item.init,
              provider: "builtin",
              retries: item.retries,
              timeoutMs: item.timeoutMs
            });
            const text = extractAssistantText(responseData.payload);
            totalAttempts += responseData.attempts;
            totalLatency += responseData.latencyMs;
            if (!text) {
              throw new AppError(
                "EMPTY_RESPONSE",
                "Сервис ИИ вернул пустой ответ.",
                "Попробуйте переформулировать вопрос или повторить запрос позже.",
                {
                  httpStatus: responseData.response.status,
                  provider: "builtin",
                  attempts: responseData.attempts,
                  latencyMs: responseData.latencyMs,
                  retryable: false
                }
              );
            }
            const result = {
              text: redactSecrets(text).slice(0, 16000),
              source: "builtin",
              model: item.resultModel,
              usage: normalizeUsage(responseData.payload.usage),
              httpStatus: responseData.response.status,
              latencyMs: responseData.latencyMs,
              attempts: responseData.attempts,
              providerLabel: providerLabel("builtin"),
              notice: null,
              fallbackUsed: false
            };
            if (includeRaw) result.raw = responseData.payload;
            return result;
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            totalAttempts += error.extra?.attempts || 0;
            totalLatency += error.extra?.latencyMs || 0;
            errors.push({ label: item.label, error });
          }
        }

        const summary = errors
          .map(({ label, error }) => `${label}: ${error.message.replace(/\s+/g, " ").trim()}${error.extra?.providerMessage ? " [" + error.extra.providerMessage.slice(0, 90) + "]" : ""}`)
          .join("; ");
        throw new AppError(
          "BUILTIN_UNAVAILABLE",
          "Встроенная бесплатная ИИ сейчас не ответила.",
          `Попробуйте позже, переключитесь на TokenRouter или используйте офлайн-режим. Подробности: ${summary}`,
          {
            httpStatus: errors[0]?.error?.extra?.httpStatus ?? null,
            retryable: true,
            attempts: totalAttempts,
            latencyMs: totalLatency,
            providerMessage: summary.slice(0, 800),
            provider: "builtin"
          }
        );
      }

      const endpoint = `${tokenRouterBase}/chat/completions`;
      const requestModel = cleanText(model || store.getState().settings.ai.tokenRouterModel || TOKENROUTER_DEFAULT_MODEL, 120).trim();
      if (!requestModel) throw new AppError("BAD_MODEL", "Укажите идентификатор модели TokenRouter.");
      const headers = { "content-type": "application/json" };
      const key = store.getKey("tokenrouter");
      if (!key) {
        throw new AppError(
          "NO_KEY",
          "Ключ TokenRouter не сохранён.",
          "Откройте настройки и сохраните ключ или переключитесь на встроенную бесплатную ИИ."
        );
      }
      headers.Authorization = `Bearer ${key}`;
      const body = {
        model: requestModel,
        messages: safeMessages,
        temperature: options.temperature,
        max_tokens: options.maxTokens,
        stream: false
      };
      // POST /chat/completions — платная и неидемпотентная операция. После
      // таймаута, обрыва сети или 5xx запрос мог уже выполниться и списаться,
      // поэтому автоматически повторяется только явный 429 (запрос не принят).
      const retries = 1;
      const { response, payload, attempts, latencyMs } = await requestJson({
        url: endpoint,
        init: { method: "POST", headers, body: JSON.stringify(body) },
        provider,
        retries,
        timeoutMs: chatTimeoutMs,
        retryOnNetwork: false,
        retryStatuses: new Set([429])
      });

      const text = extractAssistantText(payload);
      if (!text) {
        throw new AppError(
          "EMPTY_RESPONSE",
          "Сервис ИИ вернул пустой ответ.",
          "Попробуйте переформулировать вопрос или повторить запрос позже.",
          { httpStatus: response.status, provider, attempts, latencyMs, retryable: false }
        );
      }
      const result = {
        text: redactSecrets(text, key ? [key] : []).slice(0, 16000),
        source: "tokenrouter",
        model: requestModel,
        usage: normalizeUsage(payload.usage),
        httpStatus: response.status,
        latencyMs,
        attempts,
        providerLabel: providerLabel("tokenrouter"),
        notice: null,
        fallbackUsed: false
      };
      if (includeRaw) result.raw = payload;
      return result;
    } catch (error) {
      if (allowOfflineFallback && !NON_RETRYABLE_CONFIG_CODES.has(error?.code)) {
        return offlineReply({ provider, error, offlineContext });
      }
      throw error;
    }
  }

  async function listModels(provider = "builtin") {
    if (!VALID_PROVIDERS.has(provider)) throw new AppError("BAD_PROVIDER", "Неизвестный провайдер ИИ.");
    if (provider === "builtin") {
      return {
        provider,
        models: [
          { id: HORDE_PRIMARY_MODEL, name: "AI Horde · Apertus-v1.5-8B (анонимный бесплатный тариф)", contextLength: 8192 },
          { id: HORDE_FALLBACK_MODEL, name: "AI Horde · Gemma-4-E4B-it (резервный бесплатный работник)", contextLength: null },
          { id: `pollinations/${BUILTIN_MODEL}`, name: "Pollinations Classic · GPT-6 Luna (резервный анонимный тариф)", contextLength: 16000 }
        ],
        total: 3
      };
    }
    const key = store.getKey("tokenrouter");
    if (!key) {
      throw new AppError("NO_KEY", "Ключ TokenRouter не сохранён.", "Сохраните ключ в настройках.");
    }
    const { payload, response, latencyMs, attempts } = await requestJson({
      url: `${tokenRouterBase}/models`,
      init: { method: "GET", headers: { Authorization: `Bearer ${key}` } },
      provider,
      retries: 1,
      timeoutMs: 20000
    });
    const data = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : null;
    if (!data) {
      throw new AppError(
        "INVALID_RESPONSE",
        "TokenRouter вернул каталог моделей в неожиданном формате.",
        { httpStatus: response.status, provider, attempts, latencyMs }
      );
    }
    return {
      provider,
      models: data
        .filter((item) => isPlainObject(item) && typeof item.id === "string")
        .map((item) => ({
          id: item.id,
          name: typeof item.name === "string" ? item.name : item.id,
          contextLength: Number.isFinite(item.context_length) ? item.context_length : null
        })),
      total: data.length,
      latencyMs,
      attempts,
      httpStatus: response.status
    };
  }

  async function testConnection(provider = "builtin", model = null) {
    if (!VALID_PROVIDERS.has(provider)) throw new AppError("BAD_PROVIDER", "Неизвестный провайдер ИИ.");
    if (provider === "builtin") {
      try {
        const result = await chat({
          provider: "builtin",
          messages: [
            { role: "system", content: "Отвечай предельно кратко." },
            { role: "user", content: "Проверка связи. Ответь одним словом: работает." }
          ],
          temperature: 0,
          maxTokens: 16,
          allowOfflineFallback: false
        });
        return {
          ok: true,
          provider,
          latencyMs: result.latencyMs,
          attempts: result.attempts,
          httpStatus: result.httpStatus,
          message: "Встроенная бесплатная ИИ ответила.",
          sample: result.text.slice(0, 140),
          model: result.model
        };
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError("CONNECTION_FAILED", "Не удалось проверить подключение.");
      }
    }
    const catalog = await listModels("tokenrouter");
    const configuredModel = cleanText(model || store.getState().settings.ai.tokenRouterModel, 120).trim() || TOKENROUTER_DEFAULT_MODEL;
    const modelFound = catalog.models.some((item) => item.id === configuredModel);
    return {
      ok: true,
      provider,
      latencyMs: catalog.latencyMs,
      attempts: catalog.attempts,
      httpStatus: catalog.httpStatus,
      modelCount: catalog.models.length,
      modelFound,
      configuredModel,
      sampleModels: catalog.models.slice(0, 6).map((item) => item.id),
      message: modelFound
        ? "TokenRouter ответил: ключ принят, модель есть в каталоге."
        : "TokenRouter ответил: ключ принят. Выбранной модели нет в текущем каталоге — проверьте её идентификатор."
    };
  }

  return {
    chat,
    listModels,
    testConnection
  };
}

module.exports = {
  createAiService,
  normalizeMessages,
  normalizeOptions,
  fitBuiltinMessages,
  extractAssistantText,
  normalizeUsage,
  BUILTIN_URL,
  BUILTIN_MODEL,
  HORDE_URL,
  HORDE_ANON_KEY,
  HORDE_PRIMARY_MODEL,
  HORDE_FALLBACK_MODEL,
  HORDE_MAX_TOKENS,
  TOKENROUTER_BASE,
  TOKENROUTER_DEFAULT_MODEL
};
