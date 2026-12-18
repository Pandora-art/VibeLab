import { api } from "../api.js";
import {
  icon,
  escapeHtml,
  renderRichText,
  formatTime,
  sourceLabel,
  sourceIcon,
  toast,
  confirmDialog
} from "../dom.js";
import { flattenLessons } from "../course.js";

const MODE_COPY = {
  explain: "Объяснить",
  review: "Проверить код",
  debug: "Разобрать ошибку",
  task: "Дай задание"
};

const SUGGESTIONS = [
  { mode: "explain", label: "Объясни HTTP 429 простыми словами", text: "Объясни HTTP 429 простыми словами и что делать в коде." },
  { mode: "task", label: "Дай задание на сегодня", text: "Дай мне небольшое практическое задание на сегодня по текущему уроку." },
  { mode: "explain", label: "С чего начать вайбкодинг?", text: "С чего начать вайбкодинг, если я новичок? Дай короткий план из трёх шагов." }
];

function providerCard(ctx) {
  const ai = ctx.state.settings.ai;
  if (ai.provider === "tokenrouter" && ctx.secrets?.tokenrouter?.saved) {
    return {
      iconName: "globe-hemisphere-east",
      title: `TokenRouter · ${ai.tokenRouterModel}`,
      text: "Ключ сохранён в защищённом хранилище Windows. Запросы идут через TokenRouter; стоимость зависит от тарифа модели."
    };
  }
  if (ai.provider === "tokenrouter") {
    return {
      iconName: "key",
      title: "TokenRouter не настроен",
      text: "Нужен API-ключ. Пока его нет, наставник сможет отвечать только офлайн-режимом, если включён фолбэк."
    };
  }
  return {
    iconName: "sparkle",
    title: "Встроенная бесплатная ИИ",
    text: "Без вашего ключа: AI Horde, сеть добровольных вычислителей (Apertus-v1.5-8B; резерв Gemma), затем Pollinations Classic. Скорость и лимиты зависят от сообщества; при сбое ответит офлайн-наставник."
  };
}

function renderMessage(message) {
  if (message.role === "user") {
    return `
      <div class="msg msg-user">
        <div class="msg-user-body">
          ${renderRichText(message.content)}
          <div class="msg-time">${formatTime(message.at)}</div>
        </div>
      </div>`;
  }
  return `
    <div class="msg msg-assistant">
      <div class="msg-avatar">${icon(sourceIcon(message.source))}</div>
      <div class="msg-main">
        <div class="msg-source">
          <span class="source-tag source-${escapeHtml(message.source || "offline")}">${sourceLabel(message.source)}</span>
          ${message.model ? `<span class="msg-model">${escapeHtml(message.model)}</span>` : ""}
          <span class="msg-time">${formatTime(message.at)}</span>
        </div>
        ${message.notice ? `<div class="msg-notice">${icon("info")}<span>${escapeHtml(message.notice)}</span></div>` : ""}
        <div class="msg-assistant-body">${renderRichText(message.content)}</div>
      </div>
    </div>`;
}

function renderEmpty() {
  return `
    <div class="chat-empty">
      <div class="chat-empty-mark">${icon("chat-circle-dots")}</div>
      <h2>С чего начнём?</h2>
      <p>Спросите про тему урока, пришлите код для разбора или попросите задание. Наставник отвечает по-русски и не просит ключи.</p>
      <div class="suggestion-list">
        ${SUGGESTIONS.map(
          (item) => `<button type="button" class="suggestion-chip" data-suggestion data-suggestion-mode="${item.mode}" data-suggestion-text="${escapeHtml(item.text)}">${escapeHtml(item.label)}${icon("arrow-up-right")}</button>`
        ).join("")}
      </div>
    </div>`;
}

function renderPending(pending, ctx) {
  if (!ctx.ui.mentorSending || !pending) return "";
  return `
    <div class="msg msg-user">
      <div class="msg-user-body">
        ${renderRichText(pending.content)}
        <div class="msg-time">сейчас</div>
      </div>
    </div>
    <div class="msg msg-assistant">
      <div class="msg-avatar">${icon(providerCardIcon(ctx))}</div>
      <div class="msg-main">
        <div class="msg-source">
          <span class="source-tag">${escapeHtml(ctx.state.settings.ai.provider === "tokenrouter" ? "TokenRouter" : "Бесплатная ИИ")}</span>
        </div>
        <div class="typing-bubble" role="status" aria-label="Наставник готовит ответ">
          <span></span><span></span><span></span>
          <small>${escapeHtml(MODE_COPY[pending.mode] || "Отвечаю")}…</small>
        </div>
      </div>
    </div>`;
}

function providerCardIcon(ctx) {
  return providerCard(ctx).iconName;
}

function renderError(error, ctx) {
  if (!error) return "";
  return `
    <div class="chat-error" role="alert">
      <span class="chat-error-icon">${icon("warning-circle")}</span>
      <div>
        <strong>${escapeHtml(error.message || "Не удалось получить ответ.")}</strong>
        ${error.hint ? `<p>${escapeHtml(error.hint)}</p>` : ""}
        ${ctx.ui.mentorPending ? `<button type="button" class="btn btn-ghost btn-sm" data-retry-mentor>${icon("arrow-counter-clockwise")} Повторить запрос</button>` : ""}
      </div>
    </div>`;
}

export function render(ctx) {
  const state = ctx.state;
  const messages = state.mentor.messages || [];
  const ai = state.settings.ai;
  const mode = state.mentor.mode || "explain";
  const contextLessonId = state.mentor.contextLessonId || "";
  const includeLesson = Boolean(ai.includeLesson);
  const provider = providerCard(ctx);
  const isOffline = ctx.ui.offlineMode;
  const sourceText = isOffline ? "Офлайн-наставник" : ai.provider === "tokenrouter" ? (ctx.secrets?.tokenrouter?.saved ? "TokenRouter" : "TokenRouter не настроен") : "Бесплатная ИИ";
  const sourceTone = isOffline ? "warn" : ai.provider === "tokenrouter" && !ctx.secrets?.tokenrouter?.saved ? "warn" : "ok";
  const allLessons = flattenLessons(ctx.curriculum);

  return `
    <div class="page page-mentor">
      <header class="mentor-header">
        <div>
          <span class="hero-kicker">${icon("brain")} учебный диалог</span>
          <h1>Наставник</h1>
          <p class="page-sub">Разберёт тему урока, проверит код на риски и поможет сформулировать следующий шаг.</p>
        </div>
        <div class="mentor-header-actions">
          <span class="chat-source-pill is-${sourceTone}"><i class="status-dot" aria-hidden="true"></i>${escapeHtml(sourceText)}</span>
          <button class="btn btn-ghost btn-sm" type="button" data-clear-chat ${messages.length === 0 || ctx.ui.mentorSending ? "disabled" : ""}>${icon("trash")} Новый диалог</button>
        </div>
      </header>

      <div class="mentor-layout">
        <section class="chat-panel panel" aria-label="Диалог с наставником">
          <div class="chat-scroll" data-chat-scroll>
            ${messages.length === 0 && !ctx.ui.mentorSending ? renderEmpty() : messages.map(renderMessage).join("")}
            ${renderPending(ctx.ui.mentorPending, ctx)}
            ${renderError(ctx.ui.mentorError, ctx)}
          </div>
          <form class="composer" data-composer novalidate>
            <div class="composer-modes" role="group" aria-label="Режим ответа наставника">
              ${Object.entries(MODE_COPY)
                .map(
                  ([id, label]) => `<button type="button" class="mode-chip ${mode === id ? "is-active" : ""}" data-mentor-mode="${id}" aria-pressed="${mode === id}" ${ctx.ui.mentorSending ? "disabled" : ""}>${label}</button>`
                )
                .join("")}
            </div>
            <div class="composer-box">
              <label for="mentorInput" class="sr-only">Ваш вопрос наставнику</label>
              <textarea id="mentorInput" name="message" rows="3" maxlength="6000" placeholder="Напишите вопрос или вставьте фрагмент кода…" data-mentor-input ${ctx.ui.mentorSending ? "disabled" : ""}>${escapeHtml(ctx.ui.mentorInput)}</textarea>
              <button type="submit" class="btn btn-primary composer-send" data-send-mentor aria-label="Отправить сообщение наставнику" ${ctx.ui.mentorSending || !ctx.ui.mentorInput.trim() ? "disabled" : ""}>
                ${ctx.ui.mentorSending ? icon("dots-three") : icon("paper-plane-tilt")} <span>${ctx.ui.mentorSending ? "Отправляем…" : "Отправить"}</span>
              </button>
            </div>
            <div class="composer-foot">
              <span>Ctrl+Enter — отправить · Enter — новая строка</span>
              <span class="char-counter" data-char-counter>${ctx.ui.mentorInput.length} / 6000</span>
            </div>
          </form>
        </section>

        <aside class="mentor-aside" aria-label="Контекст и подсказки">
          <section class="panel context-card">
            <div class="aside-module-label">Контекст ответа</div>
            <h2>Текущий урок</h2>
            <label for="mentorContext" class="field-label">Материал, на который опираться</label>
            <select id="mentorContext" class="select" data-mentor-context ${ctx.ui.mentorSending ? "disabled" : ""}>
              <option value="">Без привязки к уроку</option>
              ${allLessons
                .map(({ module, lesson }) => `<option value="${lesson.id}" ${contextLessonId === lesson.id ? "selected" : ""}>Модуль ${module.number}. ${escapeHtml(lesson.title)}</option>`)
                .join("")}
            </select>
            <label class="switch-row">
              <input type="checkbox" data-include-lesson ${includeLesson ? "checked" : ""} ${ctx.ui.mentorSending ? "disabled" : ""}>
              <span class="switch" aria-hidden="true"></span>
              <span>Учитывать контекст урока в запросе</span>
            </label>
            <p class="hint">Наставник не получает доступ к файлам и ключам. Во внешний сервис уходят только ваши сообщения и краткий конспект выбранного урока.</p>
          </section>

          <section class="panel provider-card">
            <div class="aside-module-label">Отвечает</div>
            <div class="provider-info">
              <span class="provider-info-icon">${icon(provider.iconName)}</span>
              <div><strong>${escapeHtml(provider.title)}</strong><p>${escapeHtml(provider.text)}</p></div>
            </div>
            <a class="text-link" href="#/settings">Настроить источник ${icon("arrow-right")}</a>
          </section>

          <section class="tip-card">
            <span class="tip-card-icon">${icon("lightbulb")}</span>
            <div>
              <strong>Как получить полезный ответ</strong>
              <ol>
                <li>Скажите, что уже пробовали и что получилось.</li>
                <li>Пришлите точный текст ошибки без ключей и личных данных.</li>
                <li>Опишите, что должно происходить в итоге.</li>
              </ol>
            </div>
          </section>
        </aside>
      </div>
    </div>`;
}

async function sendMentorMessage(ctx, rawText, mode) {
  const text = String(rawText ?? "").trim();
  if (!text || ctx.ui.mentorSending) return;
  if (text.length > 6000) {
    toast("Сообщение длиннее 6000 символов. Сократите его.", "error");
    return;
  }
  const input = document.getElementById("mentorInput");
  if (input) input.value = "";
  ctx.ui.mentorInput = "";
  ctx.ui.mentorError = null;
  ctx.ui.mentorPending = { content: text, mode };
  ctx.ui.mentorSending = true;
  const previousMode = ctx.state.mentor.mode;
  ctx.state.mentor.mode = mode;
  const startRoute = ctx.routeKey();
  ctx.render();

  const history = (ctx.state.mentor.messages || []).map((message) => ({ role: message.role, content: message.content }));
  const messages = [...history.slice(-11), { role: "user", content: text }];
  try {
    const data = await api("/api/ai/chat", { method: "POST", body: { messages, mode } });
    const reply = data.reply;
    ctx.applySnapshot(data.snapshot);
    ctx.ui.mentorSending = false;
    ctx.ui.mentorPending = null;
    ctx.ui.offlineMode = reply.source === "offline";
    ctx.ui.mentorError = null;
    ctx.ui.mentorInput = "";
    if (ctx.routeKey() === startRoute) ctx.render();
    if (reply.fallbackUsed) {
      if (ctx.routeKey() === startRoute) toast("Внешняя ИИ не ответила, поэтому ответил офлайн-наставник. Подробности в сообщении.", "info");
    }
  } catch (error) {
    ctx.state.mentor.mode = previousMode;
    ctx.ui.mentorSending = false;
    ctx.ui.mentorError = {
      message: error.message || "Не удалось получить ответ.",
      hint: error.hint || ""
    };
    if (input) input.value = "";
    if (ctx.routeKey() === startRoute) ctx.render();
  }
}

export function bind(root, ctx) {
  const scroll = root.querySelector("[data-chat-scroll]");
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
  const textarea = root.querySelector("[data-mentor-input]");
  const sendButton = root.querySelector("[data-send-mentor]");
  const counter = root.querySelector("[data-char-counter]");
  const composer = root.querySelector("[data-composer]");

  function resizeTextarea() {
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(180, Math.max(92, textarea.scrollHeight)) + "px";
  }
  if (textarea) {
    resizeTextarea();
    textarea.addEventListener("input", () => {
      ctx.ui.mentorInput = textarea.value;
      if (counter) counter.textContent = `${textarea.value.length} / 6000`;
      if (sendButton) sendButton.disabled = ctx.ui.mentorSending || !textarea.value.trim();
      resizeTextarea();
    });
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        composer?.requestSubmit();
      }
    });
    if (!ctx.ui.mentorSending && !ctx.ui.offlineMode) textarea.focus({ preventScroll: true });
  }
  composer?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (ctx.ui.mentorSending) return;
    sendMentorMessage(ctx, textarea?.value || "", ctx.state.mentor.mode || "explain");
  });

  root.addEventListener("click", async (event) => {
    const modeButton = event.target.closest("[data-mentor-mode]");
    if (modeButton) {
      if (ctx.ui.mentorSending) return;
      ctx.state.mentor.mode = modeButton.dataset.mentorMode;
      ctx.render();
      return;
    }
    const suggestion = event.target.closest("[data-suggestion]");
    if (suggestion) {
      if (ctx.ui.mentorSending) return;
      const mode = suggestion.dataset.suggestionMode || "explain";
      ctx.state.mentor.mode = mode;
      sendMentorMessage(ctx, suggestion.dataset.suggestionText || "", mode);
      return;
    }
    const retry = event.target.closest("[data-retry-mentor]");
    if (retry) {
      if (!ctx.ui.mentorPending || ctx.ui.mentorSending) return;
      sendMentorMessage(ctx, ctx.ui.mentorPending.content, ctx.ui.mentorPending.mode);
      return;
    }
    const clear = event.target.closest("[data-clear-chat]");
    if (clear) {
      if (ctx.ui.mentorSending) return;
      const ok = await confirmDialog({
        title: "Начать новый диалог?",
        body: "История переписки с наставником будет удалена с этого компьютера. Прогресс уроков и настройки останутся на месте.",
        confirmLabel: "Очистить диалог",
        cancelLabel: "Оставить",
        danger: true
      });
      if (!ok) return;
      const startRoute = ctx.routeKey();
      try {
        const snapshot = await api("/api/mentor/clear", { method: "POST", body: {} });
        ctx.applySnapshot(snapshot);
        ctx.ui.mentorError = null;
        ctx.ui.mentorPending = null;
        ctx.ui.mentorInput = "";
        ctx.ui.offlineMode = false;
        if (ctx.routeKey() === startRoute) ctx.render();
        toast("Начат новый диалог.", "success");
      } catch (error) {
        toast(error.message || "Не удалось очистить диалог.", "error");
      }
    }
  });

  root.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-mentor-context]");
    if (select) {
      if (ctx.ui.mentorSending) {
        select.value = ctx.state.mentor.contextLessonId || "";
        return;
      }
      const previous = ctx.state.mentor.contextLessonId || "";
      select.disabled = true;
      try {
        const snapshot = await api("/api/mentor/context", { method: "POST", body: { lessonId: select.value || null } });
        ctx.applySnapshot(snapshot);
      } catch (error) {
        select.value = previous;
        toast(error.message || "Не удалось изменить контекст урока.", "error");
      } finally {
        if (select.isConnected) select.disabled = false;
      }
      return;
    }
    const checkbox = event.target.closest("[data-include-lesson]");
    if (checkbox) {
      if (ctx.ui.mentorSending) {
        checkbox.checked = Boolean(ctx.state.settings.ai.includeLesson);
        return;
      }
      const wanted = checkbox.checked;
      checkbox.disabled = true;
      try {
        const snapshot = await api("/api/settings/ai", { method: "POST", body: { includeLesson: wanted } });
        ctx.applySnapshot(snapshot);
      } catch (error) {
        checkbox.checked = !wanted;
        toast(error.message || "Не удалось изменить настройку.", "error");
      } finally {
        if (checkbox.isConnected) checkbox.disabled = false;
      }
    }
  });
}
