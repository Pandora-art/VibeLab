export class ApiError extends Error {
  constructor(details) {
    super(details?.message || "Не удалось выполнить действие.");
    this.name = "ApiError";
    this.code = details?.code || "UNKNOWN";
    this.hint = details?.hint || "";
    this.details = details || {};
  }
}

export async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError({
      code: "LOCAL_UNAVAILABLE",
      message: "Локальное ядро VibeLab не отвечает.",
      hint: "Перезапустите приложение через ярлык VibeLab. Если окно закрылось, запустите его снова."
    });
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!payload || typeof payload !== "object") {
    throw new ApiError({
      code: "BAD_LOCAL_RESPONSE",
      message: "Локальное ядро вернуло неожиданный ответ.",
      hint: "Перезапустите VibeLab."
    });
  }
  if (!response.ok) {
    const details = payload.error || {};
    if (response.status === 401) {
      details.code = details.code || "UNAUTHENTICATED";
      details.message = details.message || "Сессия приложения не подтверждена.";
      details.hint = details.hint || "Закройте окно и откройте VibeLab через ярлык.";
    }
    throw new ApiError(details);
  }
  if (payload.ok !== true) {
    throw new ApiError(payload.error || {});
  }
  return payload.data;
}
