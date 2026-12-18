import { api } from "./api.js";
import { icon, toast, copyText, escapeHtml } from "./dom.js";
import { progressSummary, plural } from "./course.js";
import * as dashboardView from "./views/dashboard.js";
import * as courseView from "./views/course.js";
import * as mentorView from "./views/mentor.js";
import * as sandboxView from "./views/sandbox.js";
import * as settingsView from "./views/settings.js";
import * as readingView from "./views/reading.js";

const VIEWS = {
  dashboard: dashboardView,
  course: courseView,
  lesson: courseView,
  mentor: mentorView,
  sandbox: sandboxView,
  settings: settingsView,
  reading: readingView
};

const CAPTIONS = {
  dashboard: "Обзор",
  course: "Программа",
  lesson: "Урок",
  mentor: "Наставник",
  sandbox: "API-песочница",
  settings: "Настройки",
  reading: "Чтение кода"
};

const NAV_BY_VIEW = {
  dashboard: "dashboard",
  course: "course",
  lesson: "course",
  mentor: "mentor",
  sandbox: "sandbox",
  settings: "settings",
  reading: "reading"
};

const main = document.getElementById("main");

function routeKey() {
  return `${ctx.route.view}/${ctx.route.lessonId || ""}`;
}

function parseRoute() {
  const raw = (window.location.hash || "#/dashboard").replace(/^#\/?/, "");
  const [name, param] = raw.split("/");
  if (name === "learn" && param) return { view: "lesson", lessonId: decodeURIComponent(param), nav: "course" };
  if (name === "learn") return { view: "course" };
  if (["dashboard", "mentor", "sandbox", "settings", "reading"].includes(name)) return { view: name };
  return { view: "dashboard" };
}

const ctx = {
  curriculum: { modules: [] },
  reading: null,
  state: null,
  secrets: {},
  storage: null,
  recoveryNotice: null,
  meta: null,
  route: parseRoute(),
  ui: {
    quizDrafts: {},
    readingDrafts: {},
    readingLevelId: null,
    readingExerciseIndex: 0,
    mentorInput: "",
    mentorPending: null,
    mentorError: null,
    mentorSending: false,
    mentorContextSaving: false,
    playgroundDraft: null,
    playgroundPending: false,
    playgroundResult: null,
    playgroundModels: null,
    playgroundModelsError: "",
    settingsTest: null,
    settingsBusy: false,
    offlineMode: false
  },
  navigate,
  render,
  applySnapshot,
  routeKey
};

function captureDrafts() {
  const mentorInput = document.querySelector("#mentorInput");
  if (mentorInput) ctx.ui.mentorInput = mentorInput.value;
  const draft = ctx.ui.playgroundDraft;
  if (draft && document.body.dataset.view === "sandbox") {
    const field = (name) => document.querySelector(`[data-pg="${name}"]`);
    for (const name of ["model", "systemPrompt", "userPrompt", "temperature", "maxTokens"]) {
      const element = field(name);
      if (element) draft[name] = name === "temperature" ? Number(element.value) : name === "maxTokens" ? Number(element.value) : element.value;
    }
  }
}

function updateChrome() {
  if (!ctx.state) return;
  const summary = progressSummary(ctx.curriculum, ctx.state);
  const progressHost = document.getElementById("sideProgress");
  if (progressHost) {
    progressHost.innerHTML = `
      <div class="side-progress-head">
        <span>Ваш маршрут</span>
        <strong>${summary.percent}%</strong>
      </div>
      <div class="progress-track progress-track-dark" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.percent}" aria-label="Пройдено уроков: ${summary.completedCount} из ${summary.total}">
        <span style="width:${summary.percent}%"></span>
      </div>
      <div class="side-progress-caption">${
        summary.allDone
          ? "Все уроки пройдены. Отличная работа."
          : `${summary.completedCount} из ${summary.total} ${plural(summary.total, "урока", "уроков", "уроков")} пройдено`
      }</div>`;
  }
  const readingHost = document.getElementById("sideReading");
  if (readingHost) {
    const allReading = ctx.reading?.exercises || [];
    const completedReading = allReading.filter((exercise) => Boolean(ctx.state.codeReading?.completed?.[exercise.id])).length;
    const readingPercent = allReading.length ? Math.round((completedReading / allReading.length) * 100) : 0;
    readingHost.innerHTML = allReading.length
      ? `
        <a class="side-reading-link" href="#/reading" aria-label="Чтение кода: пройдено ${completedReading} из ${allReading.length} заданий. Открыть тренажёр">
          <div class="side-progress-head"><span>Чтение кода</span><strong>${readingPercent}%</strong></div>
          <div class="progress-track progress-track-dark" aria-hidden="true"><span style="width:${readingPercent}%"></span></div>
          <div class="side-progress-caption">${completedReading === 0 ? "Начните понимать чужой код" : completedReading === allReading.length ? "Все задания пройдены" : `${completedReading} из ${allReading.length} заданий пройдено`}</div>
        </a>`
      : "";
  }
  const version = document.getElementById("sideVersion");
  if (version && ctx.meta?.version) version.textContent = `VibeLab ${ctx.meta.version}`;

  const badge = document.getElementById("providerBadge");
  const badgeText = document.getElementById("providerBadgeText");
  if (badge && badgeText) {
    const ai = ctx.state.settings.ai;
    let text;
    let tone = "ok";
    if (ctx.ui.offlineMode) {
      text = "Офлайн-наставник";
      tone = "warn";
    } else if (ai.provider === "tokenrouter") {
      if (ctx.secrets?.tokenrouter?.saved) text = "TokenRouter подключён";
      else {
        text = "TokenRouter: нужен ключ";
        tone = "warn";
      }
    } else {
      text = "Бесплатная ИИ встроена";
    }
    badge.dataset.tone = tone;
    badgeText.textContent = text;
    badge.setAttribute("aria-label", `Источник ИИ: ${text}. Открыть настройки`);
  }

  const caption = document.getElementById("topbarCaption");
  if (caption) caption.textContent = CAPTIONS[ctx.route.view] || "VibeLab";
  const activeNav = NAV_BY_VIEW[ctx.route.view];
  for (const item of document.querySelectorAll("[data-nav]")) {
    if (item.dataset.nav === activeNav) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
}

function applySnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return;
  if (snapshot.state) ctx.state = snapshot.state;
  if (snapshot.secrets) ctx.secrets = snapshot.secrets;
  if (snapshot.storage) ctx.storage = snapshot.storage;
  if (snapshot.recoveryNotice !== undefined) ctx.recoveryNotice = snapshot.recoveryNotice;
  updateChrome();
}

function navigate(target) {
  const hash = target.startsWith("#") ? target : `#/${target.replace(/^\/+/, "")}`;
  if (window.location.hash === hash) render({ preserveScroll: false, focusMain: true });
  else window.location.hash = hash;
}

function render({ preserveScroll = true, focusMain = false } = {}) {
  const previousRouteKey = routeKey();
  captureDrafts();
  ctx.route = parseRoute();
  const viewModule = VIEWS[ctx.route.view] || dashboardView;
  document.body.dataset.view = ctx.route.view;
  try {
    main.innerHTML = viewModule.render(ctx);
  } catch (error) {
    main.innerHTML = errorMarkup(error);
  }
  updateChrome();
  try {
    if (main.firstElementChild) viewModule.bind?.(main.firstElementChild, ctx);
  } catch (error) {
    toast(error?.message || "Не удалось обновить экран.", "error");
  }
  if (!preserveScroll || routeKey() !== previousRouteKey) window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  if (focusMain) main.focus({ preventScroll: true });
}

function errorMarkup(error) {
  return `
    <section class="fatal-card">
      <div class="fatal-mark">${icon("warning-circle")}</div>
      <h1>Экран не удалось показать</h1>
      <p>${escapeHtml(error?.message || "Неизвестная ошибка интерфейса.")}</p>
      <p class="muted">${escapeHtml(error?.hint || "Обновите экран или перезапустите VibeLab.")}</p>
      <button type="button" class="btn btn-primary" data-go="dashboard">${icon("arrow-counter-clockwise")}На обзор</button>
    </section>`;
}

function renderFatal(error) {
  document.getElementById("appLoading")?.classList.add("is-hidden");
  const message = error?.message || "Не удалось загрузить приложение.";
  const hint = error?.hint || "Закройте окно и запустите VibeLab снова.";
  main.innerHTML = `
    <section class="fatal-card">
      <div class="fatal-mark">${icon("warning-circle")}</div>
      <h1>VibeLab не загрузился</h1>
      <p>${escapeHtml(message)}</p>
      <p class="muted">${escapeHtml(hint)}</p>
      <button type="button" class="btn btn-primary" id="retryBootstrap">${icon("arrow-counter-clockwise")}Попробовать снова</button>
    </section>`;
  document.getElementById("retryBootstrap")?.addEventListener("click", bootstrap);
}

async function bootstrap() {
  const loading = document.getElementById("appLoading");
  loading?.classList.remove("is-hidden");
  try {
    const data = await api("/api/bootstrap");
    ctx.curriculum = data.curriculum;
    ctx.reading = data.reading || null;
    ctx.meta = data.meta;
    applySnapshot(data);
    ctx.ui.playgroundDraft = { ...data.state.settings.playground };
    ctx.ui.offlineMode = false;
    render({ preserveScroll: false });
    loading?.classList.add("is-hidden");
    if (data.recoveryNotice) toast(data.recoveryNotice, "info");
    if (data.storage && !data.storage.secureStorageAvailable) {
      toast("Системное шифрование недоступно: ключ TokenRouter будет храниться только до закрытия окна.", "info");
    }
  } catch (error) {
    renderFatal(error);
  }
}

document.addEventListener("click", async (event) => {
  const skip = event.target.closest(".skip-link");
  if (skip) {
    // Ссылка «Перейти к содержимому» не должна менять hash-маршрут приложения.
    event.preventDefault();
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: "start" });
    return;
  }
  const go = event.target.closest("[data-go]");
  if (go) {
    event.preventDefault();
    navigate(go.dataset.go);
    return;
  }
  const copyButton = event.target.closest("[data-copy-code]");
  if (copyButton) {
    event.preventDefault();
    const pre = copyButton.closest(".code-block")?.querySelector("pre");
    if (!pre) return;
    const ok = await copyText(pre.textContent || "");
    if (ok) {
      toast("Код скопирован.", "success");
      const label = copyButton.querySelector("span");
      if (label) {
        const original = label.textContent;
        label.textContent = "Скопировано";
        setTimeout(() => { if (label.isConnected) label.textContent = original; }, 1600);
      }
    } else {
      toast("Не удалось скопировать. Выделите код и нажмите Ctrl+C.", "error");
    }
  }
});

window.addEventListener("hashchange", () => render({ preserveScroll: false, focusMain: true }));
window.addEventListener("beforeunload", captureDrafts);

if (!window.location.hash) {
  history.replaceState(null, "", "#/dashboard");
}
ctx.route = parseRoute();
bootstrap();

export { ctx };
