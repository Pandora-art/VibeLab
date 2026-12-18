import { api } from "../api.js";
import { icon, escapeHtml, renderRichText, toast, sourceLabel } from "../dom.js";

const BUILTIN_ENDPOINT = "https://oai.aihorde.net/v1/chat/completions";
const TOKENROUTER_ENDPOINT = "https://api.tokenrouter.com/v1/chat/completions";
const BUILTIN_DISPLAY_MODEL = "koboldcpp/Apertus-v1.5-8B";
const BUILTIN_MAX_TOKENS = 512;

function endpointFor(provider) {
  return provider === "tokenrouter" ? TOKENROUTER_ENDPOINT : BUILTIN_ENDPOINT;
}

function draftModel(provider, draft) {
  return provider === "builtin" ? BUILTIN_DISPLAY_MODEL : String(draft.model || "").trim();
}

function buildRequestBody(draft) {
  const messages = [];
  if (String(draft.systemPrompt || "").trim()) messages.push({ role: "system", content: draft.systemPrompt });
  messages.push({ role: "user", content: draft.userPrompt });
  if (draft.provider === "builtin") {
    return {
      model: BUILTIN_DISPLAY_MODEL,
      messages,
      temperature: Number(draft.temperature),
      max_tokens: Math.min(Number(draft.maxTokens) || 400, BUILTIN_MAX_TOKENS),
      stream: false
    };
  }
  return {
    model: draftModel(draft.provider, draft),
    messages,
    temperature: Number(draft.temperature),
    max_tokens: Number(draft.maxTokens),
    stream: false
  };
}

function buildPreview(draft) {
  const body = buildRequestBody(draft);
  const headers =
    draft.provider === "tokenrouter"
      ? "Authorization: Bearer ••••••\nContent-Type: application/json"
      : "Authorization: Bearer 0000000000  (публичный анонимный ключ AI Horde)\nContent-Type: application/json";
  return `POST ${endpointFor(draft.provider)}\n${headers}\n\n${JSON.stringify(body, null, 2)}`;
}

function capturePlayground(root, draft) {
  if (!draft) return;
  for (const name of ["model", "systemPrompt", "userPrompt", "temperature", "maxTokens"]) {
    const element = root.querySelector(`[data-pg="${name}"]`);
    if (!element) continue;
    if (name === "temperature" || name === "maxTokens") draft[name] = Number(element.value);
    else draft[name] = element.value;
  }
}

function renderKeyBlock(ctx) {
  const saved = Boolean(ctx.secrets?.tokenrouter?.saved);
  if (saved) {
    return `
      <div class="key-status is-ok">
        <span class="key-status-icon">${icon("shield-check")}</span>
        <div>
          <strong>Ключ сохранён ${escapeHtml(ctx.secrets.tokenrouter.hint || "")}</strong>
          <p>Запрос уйдёт из локального ядра. Ключ не попадает в тело запроса, логи и этот экран.</p>
        </div>
        <a class="text-link" href="#/settings">Заменить</a>
      </div>`;
  }
  return `
    <div class="key-entry">
      <label class="field-label" for="sandboxKey">API-ключ TokenRouter</label>
      <div class="key-input-row">
        <input id="sandboxKey" class="input" type="password" autocomplete="off" spellcheck="false" placeholder="sk-…" data-sandbox-key>
        <button class="btn btn-dark btn-sm" type="button" data-save-sandbox-key>${icon("key")} Сохранить ключ</button>
      </div>
      <p class="hint">${
        ctx.storage?.secureStorageAvailable
          ? "Ключ шифруется средствами Windows и хранится отдельно от прогресса. После сохранения он больше не показывается."
          : "В этом режиме ключ хранится только до закрытия окна. Установленная VibeLab шифрует его средствами Windows."
      }</p>
    </div>`;
}

function renderResponse(ctx) {
  if (ctx.ui.playgroundPending) {
    return `
      <div class="response-panel-head">
        <span class="mini-label">Ответ</span>
        <span class="response-state is-pending">${icon("dots-three")} запрос в пути</span>
      </div>
      <div class="response-loading" role="status">
        <div class="response-loading-steps">
          <span class="is-done">${icon("check")} Запрос собран</span>
          <span class="is-active"><i></i> Ждём сервис</span>
          <span>Разбираем ответ</span>
        </div>
        <div class="skeleton skeleton-line skeleton-on-dark"></div>
        <div class="skeleton skeleton-line skeleton-on-dark"></div>
        <div class="skeleton skeleton-line skeleton-line-short skeleton-on-dark"></div>
        <p>Обычно это занимает несколько секунд. Если сервис молчит, сработает таймаут и появится понятная ошибка.</p>
      </div>`;
  }
  const result = ctx.ui.playgroundResult;
  if (!result) {
    return `
      <div class="response-panel-head">
        <span class="mini-label">Ответ</span>
        <span class="response-state">ожидает запрос</span>
      </div>
      <div class="response-empty">
        <div class="response-empty-mark">${icon("terminal-window")}</div>
        <h2>Здесь появится ответ</h2>
        <p>Выберите источник слева и отправьте запрос. VibeLab покажет статус, время, модель, расход токенов и сырой JSON.</p>
        <div class="response-empty-steps">
          <span><b>1</b> Соберите сообщение</span>
          <span><b>2</b> Нажмите «Отправить запрос»</span>
          <span><b>3</b> Сравните ответ с телом запроса</span>
        </div>
      </div>`;
  }
  if (result.kind === "error") {
    const error = result.error || {};
    const status = error.httpStatus ? `${error.httpStatus}` : "ошибка";
    const meta = [];
    if (error.latencyMs !== undefined && error.latencyMs !== null) meta.push(`${error.latencyMs} мс`);
    if (error.attempts) meta.push(`${error.attempts} ${error.attempts === 1 ? "попытка" : "попытки"}`);
    return `
      <div class="response-panel-head">
        <span class="mini-label">Ответ</span>
        <span class="response-state is-error">${escapeHtml(status)}</span>
      </div>
      <div class="response-meta">${meta.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>
      <div class="response-error" role="alert">
        <div class="response-error-mark">${icon("warning-circle")}</div>
        <div>
          <span class="response-error-code">${escapeHtml(error.code || "ERROR")}</span>
          <h2>${escapeHtml(error.message || "Запрос не выполнен.")}</h2>
          ${error.hint ? `<p>${escapeHtml(error.hint)}</p>` : ""}
          ${error.providerMessage ? `<div class="provider-message"><span>Сообщение сервиса</span><code>${escapeHtml(error.providerMessage)}</code></div>` : ""}
          ${error.code === "FREE_LIMIT" && error.retryAfterSeconds ? `<p class="response-error-note">${icon("clock")} Следующий бесплатный слот откроется примерно через ${escapeHtml(error.retryAfterSeconds)} с.</p>` : ""}
          ${error.retryable ? `<p class="response-error-note">${icon("info")} Ошибка временная: можно повторить запрос чуть позже. VibeLab уже сделал ограниченное число автоматических повторов.</p>` : `<p class="response-error-note">${icon("info")} Автоматический повтор здесь не поможет: сначала измените запрос, ключ или модель.</p>`}
        </div>
      </div>`;
  }
  const reply = result.reply;
  const usage = reply.usage;
  const usageChips = usage
    ? [
        usage.inputTokens !== null && usage.inputTokens !== undefined ? `вход: ${usage.inputTokens}` : "",
        usage.outputTokens !== null && usage.outputTokens !== undefined ? `ответ: ${usage.outputTokens}` : "",
        usage.totalTokens !== null && usage.totalTokens !== undefined ? `всего: ${usage.totalTokens}` : ""
      ].filter(Boolean)
    : [];
  return `
    <div class="response-panel-head">
      <span class="mini-label">Ответ</span>
      <span class="response-state is-ok">${escapeHtml(reply.httpStatus)} OK</span>
    </div>
    <div class="response-meta">
      <span>${icon("clock")} ${escapeHtml(reply.latencyMs)} мс</span>
      <span>${escapeHtml(reply.model)}</span>
      ${reply.attempts > 1 ? `<span>${reply.attempts} попытки</span>` : ""}
    </div>
    <div class="response-answer">
      <div class="response-answer-label">
        <span class="source-tag source-${escapeHtml(reply.source)}">${icon("sparkle")} ${escapeHtml(reply.providerLabel || sourceLabel(reply.source))}</span>
      </div>
      ${renderRichText(reply.text)}
    </div>
    ${usageChips.length ? `<div class="usage-strip"><span>Токены</span>${usageChips.map((item) => `<b>${escapeHtml(item)}</b>`).join("")}</div>` : ""}
    ${result.raw ? `
      <details class="raw-details">
        <summary>${icon("code")} Сырой JSON-ответ <span>открыть</span></summary>
        <div class="code-block code-block-dark">
          <div class="code-block-head">
            <span class="code-lang">application/json</span>
            <button type="button" class="copy-btn" data-copy-code aria-label="Скопировать JSON">${icon("copy")}<span>Копировать</span></button>
          </div>
          <pre><code>${escapeHtml(JSON.stringify(result.raw, null, 2))}</code></pre>
        </div>
      </details>` : ""}`;
}

export function render(ctx) {
  const draft = ctx.ui.playgroundDraft;
  const provider = draft.provider === "tokenrouter" ? "tokenrouter" : "builtin";
  const isTokenRouter = provider === "tokenrouter";
  const preview = buildPreview({ ...draft, provider });
  return `
    <div class="page page-sandbox">
      <header class="page-heading sandbox-heading">
        <div>
          <span class="hero-kicker">${icon("terminal-window")} практика API</span>
          <h1>API-песочница</h1>
          <p class="page-sub">Соберите запрос, отправьте его и разберите ответ. Ошибки здесь — часть обучения, а не поломка.</p>
        </div>
        <div class="sandbox-legend">
          <span>${icon("shield-check")} запрос уходит из локального ядра</span>
          <span>${icon("eye-slash")} ключ не показывается в теле запроса</span>
        </div>
      </header>

      <div class="sandbox-layout">
        <form class="panel sandbox-form" data-sandbox-form novalidate>
          <div class="form-section">
            <span class="field-label">Источник</span>
            <div class="segment-control" role="group" aria-label="Источник ИИ">
              <button type="button" class="segment-btn ${!isTokenRouter ? "is-active" : ""}" data-pg-provider="builtin" aria-pressed="${!isTokenRouter}">${icon("sparkle")} Бесплатная ИИ</button>
              <button type="button" class="segment-btn ${isTokenRouter ? "is-active" : ""}" data-pg-provider="tokenrouter" aria-pressed="${isTokenRouter}">${icon("globe-hemisphere-east")} TokenRouter</button>
            </div>
            <p class="hint">${
              !isTokenRouter
                ? "Встроенный бесплатный источник: AI Horde, сеть добровольных вычислителей (Apertus-v1.5-8B; резерв — Gemma и Pollinations Classic). Без регистрации и вашего ключа; ответ до 512 токенов. Сообщения уходят сторонним сервисам."
                : "TokenRouter — OpenAI-совместимый шлюз. Нужен API-ключ и баланс аккаунта; цена зависит от выбранной модели."
            }</p>
          </div>

          ${isTokenRouter ? renderKeyBlock(ctx) : ""}

          <div class="form-row form-row-2">
            <div class="field-group">
              <label class="field-label" for="pgEndpoint">Endpoint</label>
              <input id="pgEndpoint" class="input input-readonly" type="text" value="${escapeHtml(endpointFor(provider))}" readonly tabindex="-1">
            </div>
            <div class="field-group">
              <label class="field-label" for="pgModel">Модель</label>
              ${
                isTokenRouter
                  ? `<input id="pgModel" class="input input-mono" type="text" value="${escapeHtml(draft.model || "")}" spellcheck="false" autocomplete="off" data-pg="model" maxlength="120">`
                  : `<input id="pgModel" class="input input-mono input-readonly" type="text" value="${BUILTIN_DISPLAY_MODEL}" readonly tabindex="-1"><span class="field-hint">бесплатная модель AI Horde; резерв — Gemma и Pollinations</span>`
              }
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="pgSystem">Системное сообщение <span>необязательно</span></label>
            <textarea id="pgSystem" class="textarea textarea-mono" rows="3" maxlength="8000" data-pg="systemPrompt" spellcheck="false">${escapeHtml(draft.systemPrompt)}</textarea>
          </div>
          <div class="field-group">
            <label class="field-label" for="pgUser">Сообщение пользователя</label>
            <textarea id="pgUser" class="textarea" rows="4" maxlength="12000" data-pg="userPrompt" placeholder="Например: объясни, что делает HTTP 429">${escapeHtml(draft.userPrompt)}</textarea>
          </div>

          <div class="form-row form-row-2">
            <div class="field-group">
              <label class="field-label" for="pgTemp">Температура <output data-temp-display>${Number(draft.temperature).toFixed(1).replace(".", ",")}</output></label>
              <input id="pgTemp" class="range" type="range" min="0" max="1.5" step="0.1" value="${Number(draft.temperature)}" data-pg="temperature">
              <div class="range-scale"><span>0 · стабильнее</span><span>1,5 · разнообразнее</span></div>
            </div>
            <div class="field-group">
              <label class="field-label" for="pgTokens">max_tokens <span>лимит ответа</span></label>
              <input id="pgTokens" class="input" type="number" min="32" max="${isTokenRouter ? 4096 : BUILTIN_MAX_TOKENS}" step="16" value="${isTokenRouter ? Number(draft.maxTokens) : Math.min(Number(draft.maxTokens) || 400, BUILTIN_MAX_TOKENS)}" data-pg="maxTokens">
              <div class="range-scale"><span>32</span><span>${isTokenRouter ? 4096 : BUILTIN_MAX_TOKENS}</span></div>
            </div>
          </div>
          ${!isTokenRouter ? `<p class="hint sandbox-options-note">${icon("info")} Бесплатный AI Horde отвечает до 512 токенов. Резервные источники могут игнорировать temperature; полный контроль параметров даёт TokenRouter.</p>` : ""}

          <div class="request-preview">
            <div class="request-preview-head">
              <span>${icon("code")} Запрос, который уйдёт в сеть</span>
              <button type="button" class="copy-btn" data-copy-preview>${icon("copy")}<span>Скопировать</span></button>
            </div>
            <pre data-request-preview>${escapeHtml(preview)}</pre>
          </div>

          ${ctx.ui.playgroundFormError ? `<div class="form-error" role="alert">${icon("warning-circle")} ${escapeHtml(ctx.ui.playgroundFormError)}</div>` : ""}
          <div class="sandbox-submit-row">
            <button class="btn btn-primary btn-lg" type="submit" data-send-playground ${ctx.ui.playgroundPending ? "disabled" : ""}>
              ${ctx.ui.playgroundPending ? `${icon("dots-three")} Отправляем…` : `${icon("paper-plane-tilt")} Отправить запрос`}
            </button>
            <p class="hint">${isTokenRouter ? "Запрос к TokenRouter может расходовать баланс вашего аккаунта." : "Бесплатно и без регистрации. Запрос обрабатывают AI Horde (сообщество добровольцев) и резервные сервисы; при сбое песочница покажет ошибку, а не подменит ответ."}</p>
          </div>
        </form>

        <section class="response-panel" aria-label="Ответ API" aria-live="polite">
          ${renderResponse(ctx)}
        </section>
      </div>
    </div>`;
}

async function saveInlineKey(ctx, root) {
  const keyInput = root.querySelector("[data-sandbox-key]");
  const raw = keyInput?.value || "";
  if (!raw.trim()) {
    toast("Вставьте ключ TokenRouter, прежде чем сохранять.", "error");
    if (keyInput) keyInput.focus();
    return false;
  }
  capturePlayground(root, ctx.ui.playgroundDraft);
  const startRoute = ctx.routeKey();
  try {
    const snapshot = await api("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: raw.trim() } });
    ctx.applySnapshot(snapshot);
    toast("Ключ TokenRouter сохранён в защищённом хранилище.", "success");
    if (ctx.routeKey() === startRoute) ctx.render();
    return true;
  } catch (error) {
    toast(`${error.message || "Не удалось сохранить ключ."}${error.hint ? " " + error.hint : ""}`, "error");
    return false;
  }
}

async function submitPlayground(ctx, root) {
  if (ctx.ui.playgroundPending) return;
  const startRoute = ctx.routeKey();
  const draft = ctx.ui.playgroundDraft;
  capturePlayground(root, draft);
  ctx.ui.playgroundFormError = "";
  if (!String(draft.userPrompt || "").trim()) {
    ctx.ui.playgroundFormError = "Введите сообщение пользователя: без него запрос не имеет смысла.";
    ctx.render({ preserveScroll: true });
    return;
  }
  if (draft.provider === "tokenrouter" && !ctx.secrets?.tokenrouter?.saved) {
    const keyInput = root.querySelector("[data-sandbox-key]");
    const typedKey = keyInput?.value.trim() || "";
    if (!typedKey) {
      ctx.ui.playgroundFormError = "Ключ TokenRouter ещё не сохранён. Вставьте его в поле выше и нажмите «Сохранить ключ».";
      if (ctx.routeKey() === startRoute) ctx.render({ preserveScroll: true });
      return;
    }
    // Ключ уже введён в поле — сохраняем его перед отправкой, а не теряем введённый текст.
    try {
      const keySnapshot = await api("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: typedKey } });
      ctx.applySnapshot(keySnapshot);
      if (keyInput) keyInput.value = "";
      toast("Ключ TokenRouter сохранён в защищённом хранилище.", "success");
    } catch (error) {
      ctx.ui.playgroundFormError = `${error.message || "Не удалось сохранить ключ."}${error.hint ? " " + error.hint : ""}`;
      if (ctx.routeKey() === startRoute) ctx.render({ preserveScroll: true });
      return;
    }
  }
  ctx.ui.playgroundPending = true;
  ctx.ui.playgroundResult = null;
  if (ctx.routeKey() === startRoute) ctx.render({ preserveScroll: true });
  try {
    const snapshot = await api("/api/settings/playground", {
      method: "POST",
      body: {
        provider: draft.provider,
        model: draft.provider === "tokenrouter" ? draft.model : "MiniMax-M3",
        systemPrompt: draft.systemPrompt,
        userPrompt: draft.userPrompt,
        temperature: Number(draft.temperature),
        maxTokens: Number(draft.maxTokens)
      }
    });
    ctx.applySnapshot(snapshot);
    const data = await api("/api/playground/chat", {
      method: "POST",
      body: {
        provider: draft.provider,
        model: draft.provider === "tokenrouter" ? draft.model : BUILTIN_DISPLAY_MODEL,
        systemPrompt: draft.systemPrompt,
        userPrompt: draft.userPrompt,
        temperature: Number(draft.temperature),
        maxTokens: Number(draft.maxTokens)
      }
    });
    ctx.ui.playgroundPending = false;
    ctx.ui.playgroundResult = { kind: "success", reply: data.reply, raw: data.raw };
    if (ctx.routeKey() === startRoute) ctx.render({ preserveScroll: true });
  } catch (error) {
    ctx.ui.playgroundPending = false;
    ctx.ui.playgroundResult = {
      kind: "error",
      error: {
        code: error.code,
        message: error.message,
        hint: error.hint,
        httpStatus: error.details?.httpStatus,
        providerMessage: error.details?.providerMessage,
        retryable: error.details?.retryable,
        attempts: error.details?.attempts,
        latencyMs: error.details?.latencyMs,
        retryAfterSeconds: error.details?.retryAfterSeconds
      }
    };
    if (ctx.routeKey() === startRoute) ctx.render({ preserveScroll: true });
  }
}

export function bind(root, ctx) {
  const form = root.querySelector("[data-sandbox-form]");
  const preview = root.querySelector("[data-request-preview]");
  const tempDisplay = root.querySelector("[data-temp-display]");
  const tempInput = root.querySelector('[data-pg="temperature"]');
  const draft = ctx.ui.playgroundDraft;
  // Старый учебный пример модели мог исчезнуть из каталога TokenRouter.
  // Если в песочнице остался шаблонный ID, берём актуальную модель из настроек.
  if (draft.provider === "tokenrouter" && (!draft.model || draft.model === "MiniMax-M3") && ctx.state.settings.ai.tokenRouterModel) {
    draft.model = ctx.state.settings.ai.tokenRouterModel;
  }

  function updatePreview() {
    if (preview) preview.textContent = buildPreview(draft);
  }

  root.addEventListener("input", (event) => {
    const field = event.target.closest("[data-pg]");
    if (!field) return;
    const name = field.dataset.pg;
    if (name === "temperature") {
      draft.temperature = Number(field.value);
      if (tempDisplay) tempDisplay.textContent = Number(field.value).toFixed(1).replace(".", ",");
    } else if (name === "maxTokens") {
      draft.maxTokens = Number(field.value);
    } else {
      draft[name] = field.value;
    }
    if (name !== "systemPrompt" && name !== "userPrompt") updatePreview();
    else updatePreview();
  });
  root.addEventListener("change", (event) => {
    if (event.target.matches("[data-pg]")) updatePreview();
  });
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitPlayground(ctx, root);
  });

  root.addEventListener("click", async (event) => {
    const providerButton = event.target.closest("[data-pg-provider]");
    if (providerButton) {
      if (ctx.ui.playgroundPending) return;
      capturePlayground(root, draft);
      const wanted = providerButton.dataset.pgProvider === "tokenrouter" ? "tokenrouter" : "builtin";
      if (wanted !== draft.provider) {
        draft.provider = wanted;
        if (wanted === "tokenrouter" && (!draft.model || draft.model === "MiniMax-M3") && ctx.state.settings.ai.tokenRouterModel) {
          draft.model = ctx.state.settings.ai.tokenRouterModel;
        }
        if (wanted === "builtin") draft.maxTokens = Math.min(Math.max(Number(draft.maxTokens) || 400, 32), BUILTIN_MAX_TOKENS);
        ctx.ui.playgroundResult = null;
        ctx.ui.playgroundFormError = "";
        ctx.render({ preserveScroll: true });
      }
      return;
    }
    const saveKey = event.target.closest("[data-save-sandbox-key]");
    if (saveKey) {
      if (saveKey.disabled) return;
      saveKey.disabled = true;
      const ok = await saveInlineKey(ctx, root);
      if (!ok && saveKey.isConnected) saveKey.disabled = false;
      return;
    }
    const copyPreview = event.target.closest("[data-copy-preview]");
    if (copyPreview) {
      if (preview) {
        const text = preview.textContent || "";
        try {
          await navigator.clipboard.writeText(text);
          toast("Текст запроса скопирован.", "success");
        } catch {
          toast("Не удалось скопировать. Выделите текст запроса вручную.", "error");
        }
      }
    }
  });

  if (tempInput && tempDisplay) {
    tempDisplay.textContent = Number(tempInput.value).toFixed(1).replace(".", ",");
  }
  if (ctx.ui.playgroundPending && form) {
    form.querySelectorAll("input, textarea, button").forEach((control) => {
      if (!control.matches("[data-copy-preview]")) control.disabled = true;
    });
  }
}
