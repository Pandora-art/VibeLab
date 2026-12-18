import { icon, escapeHtml } from "../dom.js";
import { progressSummary, moduleSummary, isCompleted, plural } from "../course.js";

function stageStates(curriculum, state, summary) {
  const all = summary.all;
  const ranges = [
    { label: "Замысел", modules: ["m1", "m2"] },
    { label: "Ядро", modules: ["m3"] },
    { label: "ИИ", modules: ["m4"] },
    { label: "API", modules: ["m5"] },
    { label: "Выпуск", modules: ["m6", "m7"] }
  ];
  return ranges.map((stage) => {
    const lessons = all.filter(({ module }) => stage.modules.includes(module.id)).map(({ lesson }) => lesson.id);
    const done = lessons.length > 0 && lessons.every((lessonId) => isCompleted(state, lessonId));
    const current = !done && stage.modules.includes(summary.currentModuleId);
    return { ...stage, status: done ? "done" : current ? "current" : "todo", done };
  });
}

function patternSheet(stages, summary) {
  const positions = [
    { points: "38,58 176,42 206,92 178,144 46,150 22,104", x: 112, y: 88, rotate: -3 },
    { points: "286,48 448,56 470,112 434,166 296,148 266,100", x: 372, y: 98, rotate: 2 },
    { points: "36,204 180,188 206,246 174,300 48,314 22,264", x: 112, y: 246, rotate: -2 },
    { points: "286,188 446,178 478,240 442,302 310,312 268,252", x: 376, y: 244, rotate: 2 },
    { points: "126,332 398,326 432,364 402,408 142,412 98,376", x: 270, y: 366, rotate: -1 }
  ];
  const pieces = stages
    .map((stage, index) => {
      const pos = positions[index];
      const statusLabel = stage.status === "done" ? "готово" : stage.status === "current" ? "сейчас" : "далее";
      return `
        <g class="pattern-piece is-${stage.status}" transform="rotate(${pos.rotate} ${pos.x} ${pos.y})">
          <polygon points="${pos.points}"></polygon>
          <text class="piece-index" x="${pos.x}" y="${pos.y - 10}" text-anchor="middle">0${index + 1}</text>
          <text class="piece-label" x="${pos.x}" y="${pos.y + 13}" text-anchor="middle">${escapeHtml(stage.label)}</text>
          <text class="piece-status" x="${pos.x}" y="${pos.y + 31}" text-anchor="middle">${statusLabel}</text>
        </g>`;
    })
    .join("");

  return `
    <div class="blueprint" role="img" aria-label="Чертёж маршрута: этапы Замысел, Ядро, ИИ, API и Выпуск. Пройдено ${summary.completedCount} из ${summary.total} уроков.">
      <div class="blueprint-top">
        <span>маршрут / лист 01</span>
        <span>${summary.percent}% пройдено</span>
      </div>
      <svg class="blueprint-svg" viewBox="0 0 520 440" aria-hidden="true">
        <defs>
          <pattern id="bpGrid" width="26" height="26" patternUnits="userSpaceOnUse">
            <path d="M 26 0 L 0 0 0 26" fill="none" stroke="rgba(243,245,240,0.075)" stroke-width="1"></path>
          </pattern>
        </defs>
        <rect x="0" y="0" width="520" height="440" fill="url(#bpGrid)"></rect>
        <path class="seam-line" d="M190 96 C224 110 240 126 280 102"></path>
        <path class="seam-line" d="M116 164 C130 178 150 190 168 202"></path>
        <path class="seam-line" d="M208 260 C234 254 250 250 272 246"></path>
        <path class="seam-line" d="M382 170 C382 186 382 196 384 214"></path>
        <path class="seam-line" d="M330 310 C310 320 296 330 284 338"></path>
        <path class="seam-line" d="M134 318 C140 322 144 326 150 334"></path>
        <circle class="seam-node" cx="190" cy="96" r="3"></circle>
        <circle class="seam-node" cx="280" cy="102" r="3"></circle>
        <circle class="seam-node" cx="272" cy="246" r="3"></circle>
        <circle class="seam-node" cx="284" cy="338" r="3"></circle>
        ${pieces}
        <g class="pattern-sign">
          <path d="M22 20 l0 12 M16 26 l12 0"></path>
          <text x="42" y="31">vibelab / карта сборки</text>
        </g>
      </svg>
      <div class="blueprint-foot">
        <span><i class="legend-dot legend-done"></i>этап пройден</span>
        <span><i class="legend-dot legend-current"></i>вы здесь</span>
        <span><i class="legend-dot legend-todo"></i>впереди</span>
      </div>
    </div>`;
}

function roadmapRow(curriculum, state, module) {
  const info = moduleSummary(curriculum, state, module);
  const status = info.done ? "done" : info.completed > 0 ? "active" : "todo";
  return `
    <a class="roadmap-row is-${status}" href="#/learn/${encodeURIComponent(info.nextLesson.id)}">
      <span class="roadmap-index">0${module.number}</span>
      <span class="roadmap-copy">
        <strong>${escapeHtml(module.title)}</strong>
        <span class="roadmap-sub">${info.completed} из ${info.total} ${plural(info.total, "урока", "уроков", "уроков")}</span>
      </span>
      <span class="roadmap-meter" aria-hidden="true"><span style="width:${info.percent}%"></span></span>
      <span class="roadmap-state">${info.done ? icon("check-circle") : icon("caret-right")}</span>
    </a>`;
}

export function render(ctx) {
  const summary = progressSummary(ctx.curriculum, ctx.state);
  const stages = stageStates(ctx.curriculum, ctx.state, summary);
  const current = summary.nextEntry;
  const currentInfo = current ? moduleSummary(ctx.curriculum, ctx.state, current.module) : null;
  const lessonHref = current ? `#/learn/${encodeURIComponent(current.lesson.id)}` : "#/learn";
  const firstTime = summary.completedCount === 0;
  const readingAll = ctx.reading?.exercises || [];
  const readingDone = readingAll.filter((exercise) => Boolean(ctx.state.codeReading?.completed?.[exercise.id])).length;
  const readingPercent = readingAll.length ? Math.round((readingDone / readingAll.length) * 100) : 0;

  const continueCard = current
    ? `
      <article class="continue-card panel">
        <div class="continue-top">
          <span class="mini-label">${summary.allDone ? "Маршрут пройден" : "Следующий шаг"}</span>
          <span class="continue-minutes">${icon("clock")} ${current.lesson.minutes} мин</span>
        </div>
        <div class="continue-module">Модуль ${current.module.number} · ${escapeHtml(current.module.title)}</div>
        <h3>${escapeHtml(current.lesson.title)}</h3>
        <p>${escapeHtml(current.lesson.summary)}</p>
        <div class="continue-progress">
          <div class="progress-track"><span style="width:${currentInfo?.percent || 0}%"></span></div>
          <span>${currentInfo?.completed || 0}/${currentInfo?.total || 0} в модуле</span>
        </div>
        <a class="btn btn-dark btn-block" href="${lessonHref}">
          ${summary.allDone ? "Повторить первую тему" : firstTime ? "Открыть первый урок" : "Открыть урок"}
          ${icon("arrow-right")}
        </a>
      </article>`
    : "";

  return `
    <div class="page page-dashboard">
      <section class="hero">
        <div class="hero-copy">
          <span class="hero-kicker">${icon("sparkle")} практикум · 7 модулей · 18 уроков</span>
          <h1>Чертёж вашей первой программы</h1>
          <p class="hero-sub">Короткие уроки, практика с ИИ и настоящий API. Вы пишете, проверяете, запускаете.</p>
          <div class="hero-actions">
            <a class="btn btn-primary btn-lg" href="${lessonHref}">
              ${firstTime ? "Начать первый урок" : summary.allDone ? "Пройти маршрут ещё раз" : "Продолжить обучение"}
              ${icon("arrow-right")}
            </a>
            <a class="btn btn-ghost btn-lg" href="#/mentor">${icon("chat-circle-dots")} Спросить наставника</a>
          </div>
          <div class="hero-note">
            ${icon("shield-check")}
            <span>Бесплатная ИИ уже встроена. Регистрация и ключ не нужны, чтобы начать.</span>
          </div>
        </div>
        ${patternSheet(stages, summary)}
      </section>

      <section class="dashboard-section" aria-labelledby="roadmapTitle">
        <div class="section-heading">
          <div>
            <h2 id="roadmapTitle">Маршрут из семи модулей</h2>
            <p>От первого запроса к ИИ до собственной программы с API и тестами.</p>
          </div>
          <a class="text-link" href="#/learn">Вся программа ${icon("arrow-right")}</a>
        </div>
        <div class="dashboard-columns">
          <div class="roadmap-panel panel" role="list">
            ${ctx.curriculum.modules.map((module) => `<div role="listitem">${roadmapRow(ctx.curriculum, ctx.state, module)}</div>`).join("")}
          </div>
          <aside class="dash-aside">
            ${continueCard}
            <a class="reading-promo" href="#/reading">
              <span class="sandbox-promo-kicker">${icon("book-open-text")} тренажёр чтения кода</span>
              <strong>${readingDone === 0 ? "Научитесь понимать чужой код" : readingDone === readingAll.length ? "Все фрагменты разобраны" : "Продолжите читать код"}</strong>
              <p>От смысла короткой функции к diff, тестам и точным вопросам на ревью. Четыре уровня, 12 разборов с объяснением каждого шага.</p>
              <div class="reading-promo-track" aria-hidden="true"><span>01 · смысл</span><span>02 · поток</span><span>03 · контракт</span><span>04 · команда</span></div>
              <div class="reading-promo-progress" aria-hidden="true"><span style="width:${readingPercent}%"></span></div>
              <span class="promo-link">${readingDone} из ${readingAll.length} заданий ${icon("arrow-up-right")}</span>
            </a>
            <a class="sandbox-promo" href="#/sandbox">
              <span class="sandbox-promo-kicker">${icon("terminal-window")} API-песочница</span>
              <strong>Посмотрите, как отвечает API</strong>
              <p>Соберите запрос, отправьте его встроенной ИИ или TokenRouter и разберите ответ без магии.</p>
              <div class="promo-terminal" aria-hidden="true">
                <div><span class="http-method">POST</span> <span>/v1/chat/completions</span></div>
                <div class="promo-response"><span class="status-code">200 OK</span><span>готовый ответ</span></div>
              </div>
              <span class="promo-link">Открыть песочницу ${icon("arrow-up-right")}</span>
            </a>
          </aside>
        </div>
      </section>
    </div>`;
}

export function bind() {
  // Обзор не хранит локального состояния: переходы работают через hash-маршруты.
}
