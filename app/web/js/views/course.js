import { api } from "../api.js";
import { icon, escapeHtml, renderInline, renderBlock, toast } from "../dom.js";
import {
  lessonById,
  neighbors,
  isCompleted,
  progressSummary,
  moduleSummary,
  lessonNumber,
  plural
} from "../course.js";

function renderCourse(ctx) {
  const summary = progressSummary(ctx.curriculum, ctx.state);
  const totalMinutes = summary.all.reduce((sum, { lesson }) => sum + lesson.minutes, 0);
  const readingAll = ctx.reading?.exercises || [];
  const readingDone = readingAll.filter((exercise) => Boolean(ctx.state.codeReading?.completed?.[exercise.id])).length;
  const readingPercent = readingAll.length ? Math.round((readingDone / readingAll.length) * 100) : 0;
  const modulesHtml = ctx.curriculum.modules
    .map((module) => {
      const info = moduleSummary(ctx.curriculum, ctx.state, module);
      return `
        <article class="module-card panel" id="module-${module.id}">
          <div class="module-card-head">
            <span class="module-number">${String(module.number).padStart(2, "0")}</span>
            <div class="module-card-title">
              <h2>${escapeHtml(module.title)}</h2>
              <p>${escapeHtml(module.short)}</p>
            </div>
            ${info.done ? `<span class="module-done" title="Модуль пройден">${icon("check-circle")}</span>` : ""}
          </div>
          <p class="module-goal"><strong>Цель модуля.</strong> ${escapeHtml(module.goal)}</p>
          <div class="module-progress-row">
            <div class="progress-track"><span style="width:${info.percent}%"></span></div>
            <span>${info.completed}/${info.total}</span>
          </div>
          <ul class="module-lesson-list">
            ${module.lessons
              .map((lesson, index) => {
                const done = isCompleted(ctx.state, lesson.id);
                const current = ctx.state.progress.lastLessonId === lesson.id;
                return `
                  <li>
                    <a class="module-lesson ${done ? "is-done" : ""} ${current ? "is-current" : ""}" href="#/learn/${encodeURIComponent(lesson.id)}">
                      <span class="lesson-check">${done ? icon("check") : String(index + 1).padStart(2, "0")}</span>
                      <span class="module-lesson-copy">
                        <strong>${escapeHtml(lesson.title)}</strong>
                        <small>${lesson.minutes} мин · ${escapeHtml(lesson.summary)}</small>
                      </span>
                      ${icon("caret-right", "module-lesson-arrow")}
                    </a>
                  </li>`;
              })
              .join("")}
          </ul>
        </article>`;
    })
    .join("");

  return `
    <div class="page page-course">
      <header class="page-heading course-heading">
        <div>
          <span class="hero-kicker">${icon("book-open-text")} программа практикума</span>
          <h1>От первого запроса до работающей программы</h1>
          <p class="page-sub">Семь модулей и ${summary.total} коротких уроков. Каждый заканчивается проверкой, а знания сразу можно применить в песочнице и наставнике.</p>
        </div>
        <div class="course-summary panel">
          <div class="course-ring" style="--ring:${summary.percent * 3.6}deg" role="img" aria-label="Пройдено ${summary.percent}%">
            <span><strong>${summary.percent}%</strong><small>пройдено</small></span>
          </div>
          <div class="course-summary-copy">
            <strong>${summary.completedCount} из ${summary.total} уроков</strong>
            <span>${plural(summary.total, "модуль", "модуля", "модулей")}: ${ctx.curriculum.modules.length} · ${totalMinutes} минут материала</span>
            ${summary.allDone ? `<a class="text-link" href="#/learn/${encodeURIComponent(summary.all[0].lesson.id)}">Повторить с начала ${icon("arrow-right")}</a>` : ""}
          </div>
        </div>
      </header>
      ${summary.allDone ? `<div class="all-done-strip">${icon("seal-check")} Все уроки пройдены. Самое время собрать свой мини-проект из модуля 7.</div>` : ""}
      <a class="reading-course-banner" href="#/reading">
        <span class="reading-course-icon">${icon("book-open-text")}</span>
        <span class="reading-course-copy">
          <strong>Тренажёр чтения кода: от смысла функции к разговору с командой</strong>
          <span>4 уровня · ${readingAll.length} фрагментов · шаги разбора, словарь терминов и объяснение каждого ответа</span>
        </span>
        <span class="reading-course-progress"><strong>${readingDone} из ${readingAll.length}</strong><span class="progress-track"><span style="width:${readingPercent}%"></span></span></span>
        ${icon("arrow-right")}
      </a>
      <div class="module-grid">${modulesHtml}</div>
    </div>`;
}

function renderQuiz(ctx, lesson, draft) {
  const doneBefore = isCompleted(ctx.state, lesson.id);
  const locked = Boolean(draft.allCorrect);
  const questions = lesson.quiz
    .map((question, index) => {
      const selected = draft.selected[question.id];
      const result = draft.results?.find((item) => item.id === question.id) || null;
      const options = question.options
        .map((option, optionIndex) => {
          let modifier = "";
          if (result) {
            if (optionIndex === result.correctIndex) modifier = "is-answer-correct";
            if (selected === optionIndex && !result.correct) modifier = "is-answer-wrong";
          }
          return `
            <label class="quiz-option ${modifier}">
              <input type="radio" name="quiz-${lesson.id}-${question.id}" value="${optionIndex}" data-quiz-option="${escapeHtml(question.id)}" ${selected === optionIndex ? "checked" : ""} ${locked || draft.checking ? "disabled" : ""}>
              <span class="radio-mark" aria-hidden="true"></span>
              <span class="quiz-option-text">${renderInline(option)}</span>
            </label>`;
        })
        .join("");
      const feedback = result
        ? `<div class="quiz-result ${result.correct ? "is-correct" : "is-wrong"}" tabindex="-1">
             <span class="quiz-result-icon">${icon(result.correct ? "check-circle" : "info")}</span>
             <div>
               <strong>${result.correct ? "Верно." : "Пока неверно."}</strong>
               ${result.correct ? "" : `<span> ${escapeHtml(result.hint || "Перечитайте ключевую мысль урока и попробуйте снова.")}</span>`}
               <p>${renderInline(result.why || "")}</p>
             </div>
           </div>`
        : "";
      return `
        <fieldset class="quiz-question ${result ? (result.correct ? "is-correct" : "is-wrong") : ""}">
          <legend><span class="quiz-num" aria-hidden="true">${index + 1}</span><span>${renderInline(question.prompt)}</span></legend>
          <div class="quiz-options">${options}</div>
          ${feedback}
        </fieldset>`;
    })
    .join("");

  let actions;
  if (locked) {
    const next = neighbors(ctx.curriculum, lesson.id).next;
    const nextHref = next ? `#/learn/${encodeURIComponent(next.id)}` : "#/learn";
    actions = `
      <div class="quiz-actions">
        <a class="btn btn-primary" href="${nextHref}">${next ? "Следующий урок" : "К списку модулей"} ${icon("arrow-right")}</a>
        <button class="btn btn-ghost" type="button" data-quiz-retry>${icon("arrow-counter-clockwise")} Пройти ещё раз</button>
      </div>`;
  } else {
    actions = `
      ${draft.feedback ? `<div class="quiz-feedback is-${draft.feedback.tone}" role="alert" tabindex="-1">${escapeHtml(draft.feedback.text)}</div>` : ""}
      <div class="quiz-actions">
        <button class="btn btn-primary" type="button" data-quiz-submit ${draft.checking ? "disabled" : ""}>
          ${draft.checking ? `${icon("dots-three")} Проверяем…` : draft.results ? `${icon("arrow-counter-clockwise")} Проверить ещё раз` : `${icon("check-circle")} Проверить ответ`}
        </button>
        <span class="quiz-note">${doneBefore ? "Урок уже пройден. Повторная проверка не изменит результат." : "Можно пробовать сколько угодно раз: ошибка здесь ничего не портит."}</span>
      </div>`;
  }

  return `
    <section class="quiz-card" id="quiz" aria-labelledby="quizTitle">
      <div class="quiz-head">
        <span class="quiz-eyebrow">${icon("target")} мини-проверка</span>
        <h2 id="quizTitle">Проверьте понимание</h2>
        <p>${doneBefore && !draft.results ? "Этот урок уже пройден. Можно вернуться к вопросам и закрепить материал." : "Ответьте на вопросы ниже. Правильный ответ откроет следующий шаг маршрута."}</p>
      </div>
      ${questions}
      ${actions}
    </section>`;
}

function renderLesson(ctx) {
  const found = lessonById(ctx.curriculum, ctx.route.lessonId);
  if (!found) {
    return `
      <section class="fatal-card">
        <div class="fatal-mark">${icon("warning-circle")}</div>
        <h1>Урок не найден</h1>
        <p>Возможно, ссылка устарела или в адресе опечатка.</p>
        <a class="btn btn-primary" href="#/learn">${icon("arrow-left")} К программе</a>
      </section>`;
  }
  const { module, lesson } = found;
  const links = neighbors(ctx.curriculum, lesson.id);
  const done = isCompleted(ctx.state, lesson.id);
  const draft = ctx.ui.quizDrafts[lesson.id] || { selected: {}, results: null, allCorrect: false, checking: false, feedback: null };
  const lessonPosition = lessonNumber(lesson.id);
  const moduleInfo = moduleSummary(ctx.curriculum, ctx.state, module);

  return `
    <div class="page page-lesson">
      <nav class="breadcrumbs" aria-label="Навигация по курсу">
        <a href="#/learn">Обучение</a>
        ${icon("caret-right")}
        <span>Модуль ${module.number}</span>
        ${icon("caret-right")}
        <span aria-current="page">Урок ${lessonPosition}</span>
      </nav>
      <div class="lesson-layout">
        <article class="lesson-article">
          <header class="lesson-header">
            <div class="lesson-meta-row">
              <span class="lesson-module-chip">Модуль ${module.number} · ${escapeHtml(module.title)}</span>
              ${done ? `<span class="lesson-done-chip">${icon("check-circle")} пройден</span>` : ""}
            </div>
            <h1>${escapeHtml(lesson.title)}</h1>
            <p class="lesson-summary">${escapeHtml(lesson.summary)}</p>
            <div class="lesson-meta">
              <span>${icon("clock")} ${lesson.minutes} мин чтения</span>
              <span>${icon("target")} ${lesson.quiz.length} ${plural(lesson.quiz.length, "вопрос", "вопроса", "вопросов")} на проверку</span>
            </div>
          </header>

          <div class="lesson-blocks">
            ${lesson.blocks.map(renderBlock).join("")}
          </div>

          ${renderQuiz(ctx, lesson, draft)}

          <footer class="lesson-footer">
            <a class="btn btn-ghost" href="#/learn">${icon("arrow-left")} Вся программа</a>
            <div class="lesson-footer-right">
              ${links.previous ? `<a class="lesson-neighbor" href="#/learn/${encodeURIComponent(links.previous.id)}">${icon("arrow-left")}<span><small>Предыдущий урок</small><strong>${escapeHtml(links.previous.title)}</strong></span></a>` : ""}
              ${links.next && (done || draft.allCorrect) ? `<a class="lesson-neighbor is-next" href="#/learn/${encodeURIComponent(links.next.id)}"><span><small>Следующий урок</small><strong>${escapeHtml(links.next.title)}</strong></span>${icon("arrow-right")}</a>` : ""}
            </div>
          </footer>
        </article>

        <aside class="lesson-aside" aria-label="Материалы модуля">
          <section class="aside-card panel">
            <div class="aside-module-label">Модуль ${module.number}</div>
            <h2>${escapeHtml(module.title)}</h2>
            <p>${escapeHtml(module.goal)}</p>
            <div class="module-progress-row">
              <div class="progress-track"><span style="width:${moduleInfo.percent}%"></span></div>
              <span>${moduleInfo.completed}/${moduleInfo.total}</span>
            </div>
            <ol class="aside-lesson-list">
              ${module.lessons
                .map((item) => {
                  const itemDone = isCompleted(ctx.state, item.id);
                  const active = item.id === lesson.id;
                  return `
                    <li>
                      <a class="aside-lesson ${active ? "is-active" : ""} ${itemDone ? "is-done" : ""}" href="#/learn/${encodeURIComponent(item.id)}" ${active ? 'aria-current="page"' : ""}>
                        <span class="aside-lesson-mark">${itemDone ? icon("check") : lessonNumber(item.id)}</span>
                        <span>${escapeHtml(item.title)}</span>
                      </a>
                    </li>`;
                })
                .join("")}
            </ol>
          </section>
          <section class="mentor-callout">
            <span class="mentor-callout-icon">${icon("chat-circle-dots")}</span>
            <div>
              <strong>Непонятно с уроком?</strong>
              <p>Наставник увидит контекст этого занятия и поможет разобраться по шагам.</p>
              <button class="btn btn-dark btn-block" type="button" data-ask-mentor>${icon("paper-plane-tilt")} Спросить об уроке</button>
            </div>
          </section>
        </aside>
      </div>
    </div>`;
}

export function render(ctx) {
  if (ctx.route.view === "lesson") return renderLesson(ctx);
  return renderCourse(ctx);
}

export function bind(root, ctx) {
  if (ctx.route.view !== "lesson") return;
  const lessonId = ctx.route.lessonId;
  const found = lessonById(ctx.curriculum, lessonId);
  if (!found) return;
  const { lesson } = found;
  const draft = (ctx.ui.quizDrafts[lessonId] ||= {
    selected: {},
    results: null,
    allCorrect: false,
    checking: false,
    feedback: null
  });

  // Тихий учёт последнего открытого урока для обзора и продолжения обучения.
  if (ctx.state.progress.lastLessonId !== lessonId && ctx.ui.touchingLesson !== lessonId) {
    ctx.ui.touchingLesson = lessonId;
    api("/api/progress/touch", { method: "POST", body: { lessonId } })
      .then((snapshot) => {
        ctx.applySnapshot(snapshot);
        ctx.ui.touchingLesson = null;
      })
      .catch(() => {
        ctx.ui.touchingLesson = null;
      });
  }

  root.addEventListener("change", (event) => {
    const input = event.target.closest("[data-quiz-option]");
    if (!input) return;
    draft.selected[input.dataset.quizOption] = Number(input.value);
    const hadStaleFeedback = draft.feedback !== null;
    draft.feedback = null;
    // После неверной попытки старая разметка «верно/неверно» относится к прошлому выбору.
    // Снимаем её сразу, чтобы новая попытка начиналась с чистого состояния.
    if (!draft.allCorrect && (draft.results || hadStaleFeedback)) {
      draft.results = null;
      ctx.render({ preserveScroll: true });
    }
  });

  root.addEventListener("click", async (event) => {
    const retry = event.target.closest("[data-quiz-retry]");
    if (retry) {
      draft.results = null;
      draft.allCorrect = false;
      draft.selected = {};
      draft.feedback = null;
      draft.checking = false;
      ctx.render();
      return;
    }
    const submit = event.target.closest("[data-quiz-submit]");
    if (submit) {
      if (draft.checking) return;
      const answers = lesson.quiz.map((question) => draft.selected[question.id]);
      if (answers.some((answer) => !Number.isInteger(answer))) {
        draft.feedback = { tone: "error", text: "Ответьте на все вопросы, прежде чем проверять." };
        ctx.render();
        document.querySelector("#quiz .quiz-feedback.is-error")?.focus({ preventScroll: true });
        return;
      }
      const startRoute = ctx.routeKey();
      draft.checking = true;
      draft.feedback = null;
      ctx.render();
      try {
        const data = await api("/api/progress/check", { method: "POST", body: { lessonId, answers } });
        draft.results = data.results;
        draft.allCorrect = Boolean(data.allCorrect);
        draft.checking = false;
        draft.feedback = null;
        ctx.applySnapshot(data.snapshot);
        if (ctx.routeKey() === startRoute) {
          if (data.allCorrect) {
            toast(`Урок пройден: ${data.score} из 100. ${neighbors(ctx.curriculum, lessonId).next ? "Можно открывать следующий." : "Это был последний урок модуля."}`, "success");
          } else {
            toast("Проверка показала, где ошиблись. Прочитайте пояснение и попробуйте ещё раз.", "info");
          }
          ctx.render({ preserveScroll: true });
          setTimeout(() => {
            const target = document.querySelector("#quiz .quiz-result.is-wrong, #quiz .quiz-result.is-correct, #quiz .quiz-actions");
            target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            // Фокус на разборе делает результат доступным с клавиатуры и скринридеру.
            document.querySelector("#quiz .quiz-result")?.focus({ preventScroll: true });
          }, 40);
        }
      } catch (error) {
        draft.checking = false;
        draft.feedback = {
          tone: "error",
          text: `${error.message || "Не удалось проверить ответы."}${error.hint ? " " + error.hint : ""}`
        };
        if (ctx.routeKey() === startRoute) ctx.render();
      }
      return;
    }
    const ask = event.target.closest("[data-ask-mentor]");
    if (ask) {
      if (ask.disabled) return;
      ask.disabled = true;
      try {
        const snapshot = await api("/api/mentor/context", { method: "POST", body: { lessonId } });
        ctx.applySnapshot(snapshot);
        ctx.navigate("#/mentor");
      } catch (error) {
        toast(error.message || "Не удалось привязать урок к наставнику.", "error");
        ask.disabled = false;
      }
    }
  });
}
