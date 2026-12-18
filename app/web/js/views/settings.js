import { api } from "../api.js";
import { icon, escapeHtml, toast, confirmDialog } from "../dom.js";
import { progressSummary, plural } from "../course.js";
import { chooseCatalogModel } from "../model-catalog.js";

function renderTestResult(test) {
  if (!test) return "";
  if (test.type === "error") {
    return `
      <div class="settings-test is-error" role="status">
        <span class="settings-test-icon">${icon("warning-circle")}</span>
        <div>
          <strong>${escapeHtml(test.title || "Проверка не прошла")}</strong>
          <p>${escapeHtml(test.message || "")}</p>
          ${test.hint ? `<p class="settings-test-hint">${escapeHtml(test.hint)}</p>` : ""}
        </div>
      </div>`;
  }
  return `
    <div class="settings-test is-ok" role="status">
      <span class="settings-test-icon">${icon("check-circle")}</span>
      <div>
        <strong>${escapeHtml(test.title || "Подключение работает")}</strong>
        <p>${escapeHtml(test.message || "")}</p>
        ${test.meta?.length ? `<div class="settings-test-meta">${test.meta.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>` : ""}
        ${test.sample ? `<code class="settings-test-sample">${escapeHtml(test.sample)}</code>` : ""}
      </div>
    </div>`;
}

function reconcileModelInput(root, ctx) {
  const state = ctx.ui.settingsModels;
  if (state?.status !== "ready" || !state.models?.length) return;
  const input = root.querySelector("#settingsModel");
  if (!input) return;
  const current = input.value.trim();
  if (state.models.some((item) => item.id === current)) return;
  const picked = chooseCatalogModel(state.models, current);
  if (!picked) return;
  input.value = picked;
  state.autoSelectedFrom = current;
  state.autoSelectedTo = picked;
}

function refreshCatalogDom(root, ctx) {
  if (!root || !root.isConnected) return;
  const host = root.querySelector("[data-model-catalog]");
  if (!host) return;
  const state = ctx.ui.settingsModels;
  if (state?.status === "ready") {
    if (!state.models?.length) {
      host.innerHTML = `
        <p class="hint">TokenRouter вернул пустой каталог моделей. Проверьте ключ и баланс или повторите загрузку позже.</p>
        <button type="button" class="btn btn-text" data-reload-models>Повторить загрузку</button>`;
      return;
    }
    reconcileModelInput(root, ctx);
    const current = root.querySelector("#settingsModel")?.value.trim() || "";
    const options = state.models
      .map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === current ? "selected" : ""}>${escapeHtml(item.name && item.name !== item.id ? `${item.name} — ${item.id}` : item.id)}</option>`)
      .join("");
    const total = Number.isFinite(state.total) ? state.total : state.models.length;
    let note = "";
    if (state.autoSelectedTo) {
      note = state.autoSelectedFrom
        ? `<p class="hint catalog-note">Модель «${escapeHtml(state.autoSelectedFrom)}» не найдена в каталоге — автоматически выбрана «${escapeHtml(state.autoSelectedTo)}». Можно выбрать другую из списка.</p>`
        : `<p class="hint catalog-note">Модель не была выбрана — автоматически выбрана «${escapeHtml(state.autoSelectedTo)}». Можно выбрать другую из списка.</p>`;
    }
    host.innerHTML = `
      <div class="settings-subhead catalog-head">
        <label class="field-label" for="settingsModelPicker">Доступные модели TokenRouter</label>
        <button type="button" class="btn btn-text" data-reload-models>Обновить список</button>
      </div>
      <select id="settingsModelPicker" class="select" data-model-picker>${options}</select>
      <p class="hint">Каталог получен по API: ${total} ${plural(total, "модель", "модели", "моделей")}. Выберите нужную — её идентификатор подставится в поле выше; можно также ввести точный ID вручную.</p>
      ${note}`;
    return;
  }
  if (state?.status === "loading") {
    host.innerHTML = `<p class="hint catalog-message">${icon("plugs-connected")} Загружаем каталог моделей TokenRouter по API…</p>`;
    return;
  }
  if (state?.status === "error") {
    host.innerHTML = `
      <p class="hint">Не удалось загрузить каталог моделей. ${escapeHtml(state.message || "")}${state.hint ? ` ${escapeHtml(state.hint)}` : ""}</p>
      <button type="button" class="btn btn-text" data-reload-models>Повторить загрузку</button>`;
    return;
  }
  host.innerHTML = `<p class="hint catalog-message">${ctx.secrets?.tokenrouter?.saved ? "Каталог моделей загрузится автоматически." : "Сохраните API-ключ — каталог доступных моделей TokenRouter загрузится автоматически."}</p>`;
}

async function loadModelCatalog(ctx, root, { force = false } = {}) {
  if (!ctx.secrets?.tokenrouter?.saved) {
    ctx.ui.settingsModels = { status: "no_key", models: [] };
    refreshCatalogDom(root, ctx);
    return [];
  }
  if (!force && ctx.ui.settingsModels?.status === "ready") {
    refreshCatalogDom(root, ctx);
    return ctx.ui.settingsModels.models;
  }
  if (!force && ctx.ui.settingsModelsPromise) {
    const models = await ctx.ui.settingsModelsPromise;
    refreshCatalogDom(root, ctx);
    return models;
  }
  const requestId = (ctx.ui.settingsModelsRequestId || 0) + 1;
  ctx.ui.settingsModelsRequestId = requestId;
  const previous = ctx.ui.settingsModels;
  ctx.ui.settingsModels = { status: "loading", models: previous?.status === "ready" ? previous.models : [] };
  refreshCatalogDom(root, ctx);
  const promise = (async () => {
    try {
      const data = await api("/api/ai/models", { method: "POST", body: { provider: "tokenrouter" } });
      if (ctx.ui.settingsModelsRequestId !== requestId) return [];
      const models = Array.isArray(data.models)
        ? data.models.filter((item) => item && typeof item.id === "string" && item.id.trim())
        : [];
      ctx.ui.settingsModels = {
        status: "ready",
        models,
        total: Number.isFinite(data.total) ? data.total : models.length,
        latencyMs: data.latencyMs
      };
      refreshCatalogDom(root, ctx);
      return models;
    } catch (error) {
      if (ctx.ui.settingsModelsRequestId === requestId) {
        ctx.ui.settingsModels = {
          status: "error",
          models: [],
          message: error.message || "Не удалось получить каталог моделей TokenRouter.",
          hint: error.hint || ""
        };
        refreshCatalogDom(root, ctx);
      }
      return [];
    } finally {
      if (ctx.ui.settingsModelsRequestId === requestId) ctx.ui.settingsModelsPromise = null;
    }
  })();
  ctx.ui.settingsModelsPromise = promise;
  return await promise;
}

export function render(ctx) {
  const ai = ctx.state.settings.ai;
  const secrets = ctx.secrets || {};
  const storage = ctx.storage || {};
  const summary = progressSummary(ctx.curriculum, ctx.state);
  const keySaved = Boolean(secrets.tokenrouter?.saved);
  const secure = Boolean(storage.secureStorageAvailable);

  return `
    <div class="page page-settings">
      <header class="page-heading">
        <div>
          <span class="hero-kicker">${icon("gear-six")} устройство приложения</span>
          <h1>Настройки</h1>
          <p class="page-sub">Выберите, кто отвечает на вопросы, и проверьте, что программа не хранит лишнего.</p>
        </div>
      </header>

      <div class="settings-stack">
        <section class="panel settings-section" aria-labelledby="aiSettingsTitle">
          <div class="section-heading section-heading-tight">
            <div>
              <h2 id="aiSettingsTitle">Наставник и источник ИИ</h2>
              <p>Один источник используется для чата с наставником. В песочнице источник выбирается отдельно.</p>
            </div>
            <span class="soft-badge">${icon("shield-check")} ключи не показываются</span>
          </div>

          <form data-settings-form novalidate>
            <div class="provider-options" role="radiogroup" aria-label="Источник ответов наставника">
              <label class="provider-option">
                <input type="radio" name="aiProvider" value="builtin" ${ai.provider === "builtin" ? "checked" : ""}>
                <span class="provider-option-radio" aria-hidden="true"></span>
                <span class="provider-option-icon">${icon("sparkle")}</span>
                <span class="provider-option-copy">
                  <span class="provider-option-title"><strong>Встроенная бесплатная ИИ</strong><span class="soft-badge soft-badge-accent">без ключа</span></span>
                  <span class="provider-option-text">Работает сразу: без регистрации и вашего API-ключа. Основной источник — AI Horde, сеть добровольных вычислителей (модель Apertus-v1.5-8B, резерв Gemma); запасной канал — Pollinations Classic. Скорость и лимиты зависят от сообщества и могут меняться. При сбое сработает офлайн-наставник.</span>
                  <span class="provider-option-meta">AI Horde · koboldcpp/Apertus-v1.5-8B → koboldcpp/gemma-4-E4B-it → Pollinations Classic</span>
                </span>
              </label>
              <label class="provider-option">
                <input type="radio" name="aiProvider" value="tokenrouter" ${ai.provider === "tokenrouter" ? "checked" : ""}>
                <span class="provider-option-radio" aria-hidden="true"></span>
                <span class="provider-option-icon">${icon("globe-hemisphere-east")}</span>
                <span class="provider-option-copy">
                  <span class="provider-option-title"><strong>TokenRouter API</strong><span class="soft-badge">нужен ключ</span></span>
                  <span class="provider-option-text">OpenAI-совместимый шлюз к моделям разных поставщиков. Нужен API-ключ и баланс аккаунта TokenRouter; стоимость зависит от выбранной модели и тарифа.</span>
                  <span class="provider-option-meta">https://api.tokenrouter.com/v1/chat/completions</span>
                </span>
              </label>
            </div>

            <div class="tokenrouter-fields">
              <div class="settings-subhead">
                <h3>Параметры TokenRouter</h3>
                <span class="hint">Можно заполнить заранее, даже если сейчас выбрана бесплатная ИИ.</span>
              </div>
              <div class="form-row form-row-2">
                <div class="field-group">
                  <label class="field-label" for="settingsModel">Модель</label>
                  <input id="settingsModel" class="input input-mono" type="text" value="${escapeHtml(ai.tokenRouterModel)}" data-setting="tokenRouterModel" maxlength="120" spellcheck="false" autocomplete="off">
                  <p class="hint">Выберите модель из каталога ниже или введите точный идентификатор вручную. Значения и цены могут меняться.</p>
                </div>
                <div class="field-group">
                  <span class="field-label">Состояние ключа</span>
                  <div class="key-state ${keySaved ? "is-saved" : ""}">
                    ${icon(keySaved ? "shield-check" : "key")}
                    <span>${keySaved ? `Ключ сохранён ${escapeHtml(secrets.tokenrouter?.hint || "")}` : "Ключ ещё не сохранён"}</span>
                    ${keySaved ? `<button type="button" class="btn btn-text btn-text-danger" data-remove-key>Удалить</button>` : ""}
                  </div>
                </div>
              </div>
              <div class="field-group model-catalog" data-model-catalog aria-live="polite"></div>
              <div class="field-group">
                <label class="field-label" for="settingsKey">${keySaved ? "Заменить API-ключ" : "API-ключ TokenRouter"}</label>
                <input id="settingsKey" class="input input-mono" type="password" data-settings-key autocomplete="off" spellcheck="false" placeholder="${keySaved ? "Оставьте пустым, чтобы не менять ключ" : "sk-…"}">
                <p class="hint">${
                  secure
                    ? "Ключ шифруется средствами Windows (DPAPI через Electron safeStorage) и хранится отдельно от прогресса. После сохранения он больше не показывается."
                    : "Системное шифрование сейчас недоступно, поэтому ключ будет храниться только в памяти до закрытия окна."
                }</p>
              </div>
            </div>

            <div class="settings-params">
              <div class="settings-subhead">
                <h3>Поведение наставника</h3>
              </div>
              <div class="form-row form-row-2">
                <div class="field-group">
                  <label class="field-label" for="settingsTemp">Температура <output data-settings-temp>${Number(ai.temperature).toFixed(1).replace(".", ",")}</output></label>
                  <input id="settingsTemp" class="range" type="range" min="0" max="2" step="0.1" value="${Number(ai.temperature)}" data-setting="temperature">
                  <div class="range-scale"><span>0 · стабильнее</span><span>2 · разнообразнее</span></div>
                </div>
                <div class="field-group">
                  <label class="field-label" for="settingsTokens">max_tokens <span>лимит ответа</span></label>
                  <input id="settingsTokens" class="input" type="number" min="64" max="4096" step="32" value="${Number(ai.maxTokens)}" data-setting="maxTokens">
                </div>
              </div>
              <label class="switch-row switch-row-top">
                <input type="checkbox" data-setting="offlineFallback" ${ai.offlineFallback ? "checked" : ""}>
                <span class="switch" aria-hidden="true"></span>
                <span><strong>Отвечать офлайн-наставником при сбое</strong><small>Если выбранный источник недоступен, чат не останется пустым. Ответ всегда будет явно помечен как офлайн.</small></span>
              </label>
              <p class="hint">Для встроенной бесплатной ИИ max_tokens ограничен 512 токенами, даже если выбрано больше. Запросы бесплатной ИИ обрабатываются сторонними сервисами: AI Horde (сообщество добровольцев) и Pollinations. Не отправляйте им пароли, ключи и личные данные.</p>
            </div>

            ${renderTestResult(ctx.ui.settingsTest)}

            <div class="settings-actions">
              <button class="btn btn-primary" type="submit" data-save-ai-settings ${ctx.ui.settingsBusy ? "disabled" : ""}>${icon("check")} Сохранить настройки</button>
              <button class="btn btn-ghost" type="button" data-test-ai ${ctx.ui.settingsBusy ? "disabled" : ""}>${icon("plugs-connected")} Проверить подключение</button>
              <span class="hint">Проверка сохранит введённые параметры и сделает короткий тестовый запрос.</span>
            </div>
          </form>
        </section>

        <section class="panel settings-section" aria-labelledby="privacyTitle">
          <div class="section-heading section-heading-tight">
            <div>
              <h2 id="privacyTitle">Данные и приватность</h2>
              <p>VibeLab работает локально. В интернет уходят только те запросы, которые вы отправляете явно.</p>
            </div>
          </div>
          <dl class="data-list">
            <div>
              <dt>Папка данных</dt>
              <dd><code>${escapeHtml(storage.dataDir || "не определена")}</code></dd>
            </div>
            <div>
              <dt>Файлы состояния</dt>
              <dd><code>state.json</code> и резервная копия <code>state.json.bak</code>. При повреждении основного файла VibeLab попробует восстановиться из копии.</dd>
            </div>
            <div>
              <dt>Ключ TokenRouter</dt>
              <dd><code>secrets.json</code>, зашифрованный blob. Открытого ключа нет ни в файле состояния, ни в интерфейсе, ни в истории чата.${secure ? "" : " Сейчас системное шифрование недоступно."}</dd>
            </div>
            <div>
              <dt>Что уходит в сеть</dt>
              <dd>Сообщения наставника, краткий конспект выбранного урока (если включён контекст) и запросы из песочницы. При бесплатном источнике они идут в AI Horde (участникам сети) и резервный Pollinations; при TokenRouter — в TokenRouter. Ваш API-ключ передаётся только в заголовке Authorization к TokenRouter.</dd>
            </div>
            <div>
              <dt>Ваш прогресс</dt>
              <dd>${summary.completedCount} из ${summary.total} ${plural(summary.total, "урока", "уроков", "уроков")} пройдено. Сброс прогресса не удаляет настройки и ключи.</dd>
            </div>
          </dl>
          <div class="danger-zone">
            <div class="danger-zone-title">${icon("shield-check")} Управление локальными данными</div>
            <div class="danger-actions">
              <button type="button" class="btn btn-ghost" data-clear-settings-history ${ctx.state.mentor.messages.length === 0 ? "disabled" : ""}>${icon("trash")} Очистить историю диалога</button>
              <button type="button" class="btn btn-ghost-danger" data-reset-settings-progress ${summary.completedCount === 0 ? "disabled" : ""}>${icon("arrow-counter-clockwise")} Сбросить прогресс</button>
            </div>
          </div>
        </section>

        <section class="panel settings-section about-section" aria-labelledby="aboutTitle">
          <div class="about-mark"><img src="assets/logo-mark.svg" width="44" height="44" alt=""></div>
          <div>
            <h2 id="aboutTitle">О VibeLab</h2>
            <p>Локальный практикум вайбкодинга и API TokenRouter. ${ctx.curriculum.modules.length} модулей, ${summary.total} уроков с проверкой, наставник и песочница запросов. Версия ${escapeHtml(ctx.meta?.version || "1.3.0")}.</p>
            <p class="about-note">Ядро следует проверенному подходу МиграФорт: локальный HTTP-сервер, данные в файле с резервными копиями, установка без прав администратора. VibeLab не связан с TokenRouter, AI Horde и Pollinations; бесплатные тарифы и условия сторонних сервисов могут меняться.</p>
            <div class="about-tags">
              <span>Electron</span><span>Node.js</span><span>локальный JSON</span><span>Windows DPAPI</span><span>без телеметрии</span>
            </div>
          </div>
        </section>
      </div>
    </div>`;
}

function readSettingsForm(root) {
  const provider = root.querySelector('input[name="aiProvider"]:checked')?.value || "builtin";
  return {
    provider,
    tokenRouterModel: root.querySelector('[data-setting="tokenRouterModel"]')?.value.trim() || "",
    temperature: Number(root.querySelector('[data-setting="temperature"]')?.value),
    maxTokens: Number(root.querySelector('[data-setting="maxTokens"]')?.value),
    offlineFallback: Boolean(root.querySelector('[data-setting="offlineFallback"]')?.checked)
  };
}

async function persistSettingsForm(root, ctx) {
  let body = readSettingsForm(root);
  if (body.provider === "tokenrouter" && !body.tokenRouterModel) {
    throw new Error("Укажите идентификатор модели TokenRouter.");
  }
  if (body.tokenRouterModel.length > 120) {
    throw new Error("Идентификатор модели длиннее 120 символов.");
  }
  const keyInput = root.querySelector("[data-settings-key]");
  const rawKey = keyInput?.value.trim() || "";
  if (rawKey) {
    if (rawKey.length < 12 || rawKey.length > 512 || !/^[A-Za-z0-9._~-]+$/.test(rawKey)) {
      const error = new Error("Ключ должен быть одной строкой от 12 до 512 символов без пробелов.");
      error.hint = "Скопируйте ключ из консоли TokenRouter целиком и вставьте в поле.";
      throw error;
    }
    const snapshot = await api("/api/settings/key", { method: "POST", body: { provider: "tokenrouter", apiKey: rawKey } });
    ctx.applySnapshot(snapshot);
    if (keyInput) keyInput.value = "";
  }
  if (ctx.secrets?.tokenrouter?.saved && (body.provider === "tokenrouter" || rawKey)) {
    // Получаем актуальный каталог до сохранения настроек и тестового запроса.
    // Если в поле остался несуществующий ID, он заменяется доступной моделью.
    await loadModelCatalog(ctx, root, { force: Boolean(rawKey) });
  }
  body = readSettingsForm(root);
  if (body.provider === "tokenrouter" && !body.tokenRouterModel) {
    throw new Error("Укажите идентификатор модели TokenRouter.");
  }
  if (body.tokenRouterModel.length > 120) {
    throw new Error("Идентификатор модели длиннее 120 символов.");
  }
  if (body.provider === "builtin" && !body.tokenRouterModel) {
    // Пустое поле модели при выбранной бесплатной ИИ не должно блокировать сохранение:
    // сервер оставит последний сохранённый идентификатор для TokenRouter.
    delete body.tokenRouterModel;
  }
  const snapshot = await api("/api/settings/ai", { method: "POST", body });
  ctx.applySnapshot(snapshot);
  ctx.ui.offlineMode = false;
  return snapshot;
}

export function bind(root, ctx) {
  const form = root.querySelector("[data-settings-form]");
  const keyInput = root.querySelector("[data-settings-key]");
  const tempInput = root.querySelector('[data-setting="temperature"]');
  const tempOutput = root.querySelector("[data-settings-temp]");
  tempInput?.addEventListener("input", () => {
    if (tempOutput) tempOutput.textContent = Number(tempInput.value).toFixed(1).replace(".", ",");
  });
  root.addEventListener("input", (event) => {
    if (event.target.matches("[data-setting], input[name='aiProvider'], [data-settings-key]")) {
      if (!ctx.ui.settingsTest) return;
      const hint = root.querySelector(".settings-test");
      if (hint) hint.remove();
      ctx.ui.settingsTest = null;
    }
  });
  root.addEventListener("change", (event) => {
    const picker = event.target.closest("[data-model-picker]");
    if (!picker) return;
    const input = root.querySelector("#settingsModel");
    if (!input) return;
    input.value = picker.value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (ctx.ui.settingsModels) {
      delete ctx.ui.settingsModels.autoSelectedFrom;
      delete ctx.ui.settingsModels.autoSelectedTo;
    }
    refreshCatalogDom(root, ctx);
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (ctx.ui.settingsBusy) return;
    ctx.ui.settingsBusy = true;
    ctx.ui.settingsTest = null;
    // Не перерисовываем форму до завершения: так введённый ключ не попадёт в шаблон.
    const buttons = root.querySelectorAll("[data-save-ai-settings], [data-test-ai]");
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const snapshot = await persistSettingsForm(root, ctx);
      const ai = snapshot.state.settings.ai;
      toast(
        ai.provider === "tokenrouter" && !snapshot.secrets?.tokenrouter?.saved
          ? "Настройки сохранены. Для TokenRouter осталось добавить API-ключ."
          : "Настройки сохранены.",
        "success"
      );
      ctx.ui.settingsBusy = false;
      ctx.render({ preserveScroll: true });
    } catch (error) {
      ctx.ui.settingsBusy = false;
      ctx.ui.settingsTest = {
        type: "error",
        title: "Настройки не сохранены",
        message: error.message || "Не удалось сохранить настройки.",
        hint: error.hint || ""
      };
      ctx.render({ preserveScroll: true });
    }
  });

  root.addEventListener("click", async (event) => {
    const reloadModels = event.target.closest("[data-reload-models]");
    if (reloadModels) {
      if (ctx.ui.settingsBusy) return;
      reloadModels.disabled = true;
      await loadModelCatalog(ctx, root, { force: true });
      return;
    }
    const testButton = event.target.closest("[data-test-ai]");
    if (testButton) {
      if (ctx.ui.settingsBusy) return;
      ctx.ui.settingsBusy = true;
      ctx.ui.settingsTest = null;
      root.querySelectorAll("[data-save-ai-settings], [data-test-ai]").forEach((button) => { button.disabled = true; });
      try {
        const snapshot = await persistSettingsForm(root, ctx);
        const ai = snapshot.state.settings.ai;
        const data = await api("/api/ai/test", { method: "POST", body: { provider: ai.provider, model: ai.tokenRouterModel } });
        const meta = [];
        if (data.latencyMs !== undefined) meta.push(`${data.latencyMs} мс`);
        if (data.model) meta.push(data.model);
        if (data.modelCount !== undefined) meta.push(`моделей в каталоге: ${data.modelCount}`);
        if (data.attempts) meta.push(`попыток: ${data.attempts}`);
        if (data.configuredModel) meta.push(`модель: ${data.configuredModel}`);
        ctx.ui.settingsTest = {
          type: "ok",
          title: ai.provider === "tokenrouter" ? (data.modelFound ? "TokenRouter доступен" : "Ключ принят, но модели нет в каталоге") : "Бесплатная ИИ отвечает",
          message: data.message || "Подключение работает.",
          meta,
          sample: data.sample || ""
        };
        ctx.ui.settingsBusy = false;
        ctx.render({ preserveScroll: true });
      } catch (error) {
        ctx.ui.settingsBusy = false;
        ctx.ui.settingsTest = {
          type: "error",
          title: "Проверка не прошла",
          message: error.message || "Не удалось подключиться к выбранному источнику.",
          hint: error.hint || ""
        };
        ctx.render({ preserveScroll: true });
      }
      return;
    }

    const removeKey = event.target.closest("[data-remove-key]");
    if (removeKey) {
      const ok = await confirmDialog({
        title: "Удалить ключ TokenRouter?",
        body: "Сохранённый ключ будет стёрт с этого компьютера. Настройки и прогресс останутся, но запросы к TokenRouter перестанут работать до ввода нового ключа.",
        confirmLabel: "Удалить ключ",
        cancelLabel: "Оставить",
        danger: true
      });
      if (!ok) return;
      try {
        const snapshot = await api("/api/settings/key/remove", { method: "POST", body: { provider: "tokenrouter" } });
        ctx.applySnapshot(snapshot);
        ctx.ui.settingsTest = null;
        ctx.ui.settingsModels = null;
        ctx.ui.settingsModelsRequestId = (ctx.ui.settingsModelsRequestId || 0) + 1;
        ctx.ui.settingsModelsPromise = null;
        ctx.render({ preserveScroll: true });
        toast("Ключ TokenRouter удалён.", "success");
      } catch (error) {
        toast(error.message || "Не удалось удалить ключ.", "error");
      }
      return;
    }

    const clearHistory = event.target.closest("[data-clear-settings-history]");
    if (clearHistory) {
      const ok = await confirmDialog({
        title: "Очистить историю диалога?",
        body: "Сообщения наставника будут удалены с этого компьютера. Прогресс уроков, настройки и выбранный ключ останутся.",
        confirmLabel: "Очистить историю",
        cancelLabel: "Оставить",
        danger: true
      });
      if (!ok) return;
      try {
        const snapshot = await api("/api/mentor/clear", { method: "POST", body: {} });
        ctx.applySnapshot(snapshot);
        ctx.ui.mentorPending = null;
        ctx.ui.mentorError = null;
        ctx.ui.mentorInput = "";
        ctx.ui.offlineMode = false;
        ctx.render({ preserveScroll: true });
        toast("История диалога очищена.", "success");
      } catch (error) {
        toast(error.message || "Не удалось очистить историю.", "error");
      }
      return;
    }

    const resetProgress = event.target.closest("[data-reset-settings-progress]");
    if (resetProgress) {
      const ok = await confirmDialog({
        title: "Сбросить прогресс обучения?",
        body: "Отметки о пройденных уроках, статистика квизов и прогресс тренажёра чтения кода будут удалены. История диалога, настройки и API-ключ останутся. Отменить сброс нельзя.",
        confirmLabel: "Сбросить прогресс",
        cancelLabel: "Оставить как есть",
        danger: true
      });
      if (!ok) return;
      try {
        const snapshot = await api("/api/progress/reset", { method: "POST", body: {} });
        ctx.applySnapshot(snapshot);
        ctx.ui.quizDrafts = {};
        ctx.ui.readingDrafts = {};
        ctx.ui.readingLevelId = null;
        ctx.ui.readingExerciseIndex = 0;
        ctx.ui.touchingLesson = null;
        ctx.render({ preserveScroll: true });
        toast("Прогресс обучения сброшен. Можно начать маршрут заново.", "success");
      } catch (error) {
        toast(error.message || "Не удалось сбросить прогресс.", "error");
      }
    }
  });

  refreshCatalogDom(root, ctx);
  const modelsState = ctx.ui.settingsModels;
  if (ctx.secrets?.tokenrouter?.saved && (!modelsState || modelsState.status === "loading" || modelsState.status === "no_key")) {
    loadModelCatalog(ctx, root);
  }
}
