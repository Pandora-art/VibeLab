"use strict";

const fs = require("node:fs");

class AppError extends Error {
  constructor(code, message, hint = "", extra = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.hint = hint;
    this.extra = extra;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function cleanText(value, maxLength) {
  return String(value ?? "").replace(/\u0000/g, "").slice(0, maxLength);
}

/**
 * Убирает из текста то, что похоже на секреты, до логирования, сохранения
 * в историю чата или отправки во внешний сервис.
 */
function redactSecrets(input, secrets = []) {
  let text = String(input ?? "");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 8) {
      text = text.split(secret).join("[секрет удалён]");
    }
  }
  text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-••••");
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, "$1••••");
  text = text.replace(
    /((?:api[_-]?key|apikey|access[_-]?token|secret|password)\s*[:=]\s*["']?)[A-Za-z0-9._~+\/=-]{8,}/gi,
    "$1••••"
  );
  return text;
}

function containsSecretLike(input, secrets = []) {
  const original = String(input ?? "");
  return redactSecrets(original, secrets) !== original;
}

/**
 * Оставляет один предыдущий журнал запуска и не даёт startup.log расти без
 * ограничения. Ошибки ротации не должны мешать запуску приложения.
 */
function rotateLogIfNeeded(file, maxBytes = 64 * 1024) {
  if (!file) return false;
  try {
    if (fs.statSync(file).size <= maxBytes) return false;
    const previous = `${file}.old`;
    try { fs.rmSync(previous, { force: true }); } catch {}
    fs.renameSync(file, previous);
    return true;
  } catch {
    return false;
  }
}

function publicError(error, secrets = []) {
  if (error instanceof AppError) {
    const result = {
      code: error.code,
      message: redactSecrets(error.message, secrets),
      hint: redactSecrets(error.hint || "", secrets)
    };
    for (const [key, value] of Object.entries(error.extra || {})) {
      if (value === undefined) continue;
      if (typeof value === "string") result[key] = redactSecrets(value, secrets).slice(0, 1500);
      else if (typeof value === "number" || typeof value === "boolean" || value === null) result[key] = value;
    }
    return result;
  }
  return {
    code: "INTERNAL",
    message: "Внутренняя ошибка приложения.",
    hint: "Перезапустите VibeLab. Если ошибка повторится, опишите шаги воспроизведения."
  };
}

module.exports = {
  AppError,
  isPlainObject,
  clampNumber,
  cleanText,
  redactSecrets,
  containsSecretLike,
  rotateLogIfNeeded,
  publicError
};
