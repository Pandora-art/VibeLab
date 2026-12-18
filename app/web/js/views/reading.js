import { api } from "../api.js";
import { icon, escapeHtml, renderInline, renderCodeBlock, toast } from "../dom.js";
import { plural } from "../course.js";

function getDraft(ctx, exerciseId) {
  if (!ctx.ui.readingDrafts) ctx.ui.readingDrafts = {};
  if (!ctx.ui.readingDrafts[exerciseId]) {
    ctx.ui.readingDrafts[exerciseId] = { selected: null, result: null, answerError: "", checking: false };
  }
  return ctx.ui.readingDrafts[exerciseId];
}

function exercisesForLevel(ctx, levelId) {
  return (ctx.reading?.exercises || [])
    .filter((exercise) => exercise.levelId === levelId)
    .sort((a, b) => a.order - b.order);
}

function levelComplete(ctx, levelId) {
  const items = exercisesForLevel(ctx, levelId);
  const completed = ctx.state?.codeReading?.completed || {};
  return items.length > 0 && items.every((exercise) => Boolean(completed[exercise.id]));
}

function levelUnlocked(ctx, levelIndex) {
  if (levelIndex <= 0) return true;
  const levels = ctx.reading?.levels || [];
  if (!levels[levelIndex]) return false;
  for (let index = 0; index < levelIndex; index += 1) {
    if (!levelComplete(ctx, levels[index].id)) return false;
  }
  return true;
}

function readingSummary(ctx) {
  const all = ctx.reading?.exercises || [];
  const completed = ctx.state?.codeReading?.completed || {};
  const done = all.filter((exercise) => Boolean(completed[exercise.id])).length;
  const levels = ctx.reading?.levels || [];
  return {
    done,
    total: all.length,
    percent: all.length ? Math.round((done / all.length) * 100) : 0,
    allDone: all.length > 0 && done === all.length,
    completed,
    levelsDone: levels.filter((level) => levelComplete(ctx, level.id)).length,
    levelCount: levels.length
  };
}

export function resolveReadingSelection(ctx) {
  const levels = ctx.reading?.levels || [];
  if (levels.length === 0) return null;
  let levelIndex = levels.findIndex((level) => level.id === ctx.ui.readingLevelId);
  if (levelIndex < 0 || !levelUnlocked(ctx, levelIndex)) {
    levelIndex = levels.findIndex((level, index) => !levelComplete(ctx, level.id) && levelUnlocked(ctx, index));
    if (levelIndex < 0) levelIndex = levels.length - 1;
  }
  const level = levels[levelIndex];
  const items = exercisesForLevel(ctx, level.id);
  let index = Number.isInteger(ctx.ui.readingExerciseIndex) ? ctx.ui.readingExerciseIndex : 0;
  if (index < 0 || index >= items.length) index = 0;
  return { level, levelIndex, items, index, exercise: items[index] || null };
}

function getNextReadingTarget(ctx, levelId, exerciseId) {
  const levels = ctx.reading?.levels || [];
  const completed = ctx.state?.codeReading?.completed || {};
  const currentLevel = levels.find((level) => level.id === levelId);
  if (!currentLevel) return null;
  const items = exercisesForLevel(ctx, currentLevel.id);
  const sameLevel = items.find((exercise) => exercise.id !== exerciseId && !completed[exercise.id]);
  if (sameLevel) return { levelId: currentLevel.id, exerciseId: sameLevel.id, label: "Следующее задание" };
  const currentIndex = levels.findIndex((level) => level.id === currentLevel.id);
  const nextLevel = levels[currentIndex + 1];
  if (nextLevel && levelUnlocked(ctx, currentIndex + 1)) {
    const nextExercise = exercisesForLevel(ctx, nextLevel.id).find((exercise) => !completed[exercise.id]);
    if (nextExercise) return { levelId: nextLevel.id, exerciseId: nextExercise.id, label: `Уровень ${nextLevel.number}: ${nextLevel.title}` };
  }
  return null;
}

function setSelection(ctx, levelId, exerciseId) {
  const level = ctx.reading?.levels.find((item) => item.id === levelId);
  if (!level) return false;
  const levelIndex = ctx.reading.levels.findIndex((item) => item.id === levelId);
  if (!levelUnlocked(ctx, levelIndex)) return false;
  const items = exercisesForLevel(ctx, levelId);
  const index = items.findIndex((exercise) => exercise.id === exerciseId);
  ctx.ui.readingLevelId = levelId;
  ctx.ui.readingExerciseIndex = index >= 0 ? index : 0;
  return index >= 0;
}

function renderResult(draft) {
  const result = draft.result;
  if (!result) return "";
  return `
    <div class="quiz-result ${result.correct ? "is-correct" : "is-wrong"}" tabindex="-1" role="status">
      <span class="quiz-result-icon">${icon(result.correct ? "check-circle" : "info")}</span>
      <div>
        <strong>${result.correct ? "Верно." : "Пока неверно."}</strong>
        ${result.correct ? "" : `<span> ${escapeHtml(result.hint || "Перечитайте шаги разбора и попробуйте снова.")}</span>`}
        <p>${renderInline(result.why || "")}</p>
      </div>
    </div>`;
}

function renderExercise(ctx, selection, summary) {
  const { level, items, index, exercise } = selection;
  if (!exercise) return "";
  const draft = getDraft(ctx, exercise.id);
  const completedBefore = Boolean(summary.completed[exercise.id]);
  const locked = Boolean(draft.result?.correct);
  const options = exercise.options
    .map((option, optionIndex) => {
      let modifier = "";
      if (draft.result) {
        if (optionIndex === draft.result.correctIndex) modifier = "is-answer-correct";
        if (draft.selected === optionIndex && !draft.result.correct) modifier = "is-answer-wrong";
      }
      return `
        <label class="quiz-option reading-option ${modifier}">
          <input type="radio" name="reading-${escapeHtml(exercise.id)}" value="${optionIndex}" id="reading-${escapeHtml(exercise.id)}-${optionIndex}" data-reading-option="${escapeHtml(exercise.id)}" ${draft.selected === optionIndex ? "checked" : ""} ${locked || draft.checking ? "disabled" : ""}>
          <span class="radio-mark" aria-hidden="true"></span>
          <span class="quiz-option-text">${renderInline(option)}</span>
        </label>`;
    })
    .join("");
  const steps = exercise.steps.map((step, stepIndex) => `<li><span class="reading-step-num">${stepIndex + 1}</span><span>${renderInline(step)}</span></li>`).join("");
  const terms = exercise.terms
    .map((item) => `<div><dt>${escapeHtml(item.term)}</dt><dd>${escapeHtml(item.meaning)}</dd></div>`)
    .join("");
  const nextTarget = locked ? getNextReadingTarget(ctx, level.id, exercise.id) : null;
  let actions;
  if (locked) {
    actions = nextTarget
      ? `<button type="button" class="btn btn-primary" data-reading-next data-reading-next-level="${escapeHtml(nextTarget.levelId)}" data-reading-next-exercise="${escapeHtml(nextTarget.exerciseId)}">${escapeHtml(nextTarget.label)} ${icon("arrow-right")}</button>`
      : `<span class="reading-all-done">${icon("seal-check")} Все задания пройдены. Теперь читайте чужой код смелее и задавайте точные вопросы.</span>`;
  } else {
    actions = `
      <button type="submit" class="btn btn-primary" data-reading-submit ${draft.checking ? "disabled" : ""}>
        ${draft.checking ? `${icon("dots-three")} Проверяем…` : draft.result ? `${icon("arrow-counter-clockwise")} Проверить ещё раз` : `${icon("check-circle")} Проверить ответ`}
      </button>
      <span class="quiz-note">Сначала сформулируйте ответ своим словами, затем проверьте. Ошибка здесь — часть тренировки.</span>`;
  }
  return `
    <article class="panel reading-exercise" aria-labelledby="readingExerciseTitle">
      <div class="reading-exercise-top">
        <span class="mini-label">Уровень ${level.number} · задание ${index + 1} из ${items.length}</span>
        ${completedBefore ? `<span class="reading-done-chip">${icon("check-circle")} ${locked ? "Верно" : "Уже пройдено"}</span>` : ""}
      </div>
      <h2 id="readingExerciseTitle" tabindex="-1">${escapeHtml(exercise.title)}</h2>
      <p class="reading-prompt">${renderInline(exercise.prompt)}</p>
      ${renderCodeBlock(exercise.code, exercise.language)}
      <section class="reading-how" aria-label="Как читать этот фрагмент">
        <h3>${icon("brain")} Как читать этот фрагмент</h3>
        <ol class="reading-how-list">${steps}</ol>
      </section>
      <section class="reading-terms" aria-label="Словарь терминов">
        <h3>${icon("book-open-text")} Слова, которые стоит знать</h3>
        <dl>${terms}</dl>
      </section>
      <form class="reading-answer-form" data-reading-form data-reading-exercise="${escapeHtml(exercise.id)}" novalidate>
        <fieldset class="quiz-question reading-question ${draft.result ? (draft.result.correct ? "is-correct" : "is-wrong") : ""}">
          <legend><span class="quiz-num" aria-hidden="true">${icon("cursor-click")}</span><span>Ваш вывод</span></legend>
          <div class="quiz-options">${options}</div>
          ${draft.answerError ? `<div class="reading-answer-error" role="alert" tabindex="-1">${icon("warning-circle")} ${escapeHtml(draft.answerError)}</div>` : ""}
          ${renderResult(draft)}
        </fieldset>
        <div class="quiz-actions reading-actions">${actions}</div>
      </form>
    </article>`;
}

export function render(ctx) {
  const reading = ctx.reading;
  if (!reading || !Array.isArray(reading.levels) || !reading.exercises?.length) {
    return `<div class="page page-reading"><section class="fatal-card"><h1>Тренажёр чтения кода недоступен</h1><p>Перезапустите VibeLab, чтобы загрузить материалы тренажёра.</p></section></div>`;
  }
  const summary = readingSummary(ctx);
  const selection = resolveReadingSelection(ctx);
  const { level, levelIndex, items, exercise } = selection;
  const levelsHtml = reading.levels
    .map((item, index) => {
      const unlocked = levelUnlocked(ctx, index);
      const complete = levelComplete(ctx, item.id);
      const current = item.id === level.id;
      return `
        <button type="button" class="reading-level ${current ? "is-current" : ""} ${complete ? "is-done" : ""}" data-reading-level="${item.id}" ${unlocked ? "" : "disabled"} ${current ? 'aria-current="step"' : ""}>
          <span class="reading-level-num">0${item.number}</span>
          <span class="reading-level-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.subtitle)}</small></span>
          <span class="reading-level-status" aria-hidden="true">${complete ? icon("check-circle") : unlocked ? icon("caret-right") : icon("lock-key")}</span>
        </button>`;
    })
    .join("");
  const skills = level.skills.map((skill) => `<span class="reading-skill">${icon("check")} ${escapeHtml(skill)}</span>`).join("");
  const method = reading.method
    .map((step, index) => `<li><span class="reading-method-num">${String(index + 1).padStart(2, "0")}</span><div><strong>${escapeHtml(step.title)}</strong><p>${escapeHtml(step.text)}</p></div></li>`)
    .join("");
  const exerciseStepper = items
    .map((item, index) => {
      const done = Boolean(summary.completed[item.id]);
      const current = index === selection.index;
      return `<button type="button" class="reading-step-pill ${current ? "is-current" : ""} ${done ? "is-done" : ""}" data-reading-step="${index}" ${current ? 'aria-current="step"' : ""} aria-label="Задание ${index + 1}: ${escapeHtml(item.title)}${done ? ", пройдено" : ""}"><span>${index + 1}</span>${escapeHtml(item.title)}${done ? icon("check") : ""}</button>`;
    })
    .join("");
  return `
    <div class="page page-reading">
      <section class="reading-hero">
        <div class="reading-hero-copy">
          <span class="hero-kicker">${icon("book-open-text")} тренажёр чтения кода</span>
          <h1>Понимать код, а не угадывать</h1>
          <p class="page-sub">Небольшие фрагменты на пути от «что здесь происходит?» до разговора с командой на одном языке. Читайте, объясняйте своими словами и только потом проверяйте себя.</p>
          <div class="reading-hero-actions">
            <button type="button" class="btn btn-primary" data-reading-resume>${summary.allDone ? "Повторить тренажёр" : "Продолжить чтение"} ${icon("arrow-right")}</button>
            <a class="btn btn-ghost" href="#/mentor">${icon("chat-circle-dots")} Разобрать код с наставником</a>
          </div>
        </div>
        <div class="reading-progress-card">
          <div class="reading-progress-top"><span class="mini-label">Ваш прогресс</span><strong>${summary.percent}%</strong></div>
          <div class="reading-progress-value">${summary.done} из ${summary.total} ${plural(summary.total, "задание", "задания", "заданий")}</div>
          <div class="progress-track progress-track-dark" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.percent}" aria-label="Пройдено заданий чтения кода: ${summary.done} из ${summary.total}"><span style="width:${summary.percent}%"></span></div>
          <div class="reading-progress-levels">${summary.levelsDone} из ${summary.levelCount} ${plural(summary.levelCount, "уровень", "уровня", "уровней")} пройдено</div>
        </div>
      </section>

      <section class="panel reading-method" aria-labelledby="readingMethodTitle">
        <div class="section-heading section-heading-tight">
          <div><h2 id="readingMethodTitle">Как читать незнакомый код</h2><p>Пять вопросов, которые задают опытные инженеры, прежде чем менять чужой файл.</p></div>
        </div>
        <ol class="reading-method-list">${method}</ol>
      </section>

      <section class="reading-levels-section" aria-labelledby="readingLevelsTitle">
        <div class="section-heading section-heading-tight">
          <div><h2 id="readingLevelsTitle">Четыре уровня</h2><p>${summary.levelCount > 0 ? "Следующий уровень открывается, когда вы уверенно разобрали предыдущий." : ""}</p></div>
        </div>
        <div class="reading-level-grid">${levelsHtml}</div>
      </section>

      <section class="reading-level-heading" aria-labelledby="readingLevelTitle">
        <div>
          <span class="mini-label">Уровень ${level.number} из ${reading.levels.length}</span>
          <h2 id="readingLevelTitle">${escapeHtml(level.title)}</h2>
          <p>${escapeHtml(level.goal)}</p>
        </div>
        <div class="reading-skills">${skills}</div>
      </section>
      <div class="reading-stepper" aria-label="Задания уровня">${exerciseStepper}</div>
      ${renderExercise(ctx, selection, summary)}
      <p class="reading-footnote">${icon("lightbulb")} Совет: если фрагмент кажется слишком быстрым, остановитесь на строке, где теряете смысл, и выпишите значения переменных. Это и есть чтение кода — не скорость, а понимание.</p>
    </div>`;
}

async function submitReading(ctx, root, exerciseId) {
  const draft = getDraft(ctx, exerciseId);
  if (draft.checking || draft.result?.correct) return;
  if (!Number.isInteger(draft.selected)) {
    draft.answerError = "Выберите один из вариантов, затем проверьте ответ.";
    ctx.render({ preserveScroll: true });
    document.querySelector(".reading-answer-error")?.focus({ preventScroll: true });
    return;
  }
  draft.answerError = "";
  draft.checking = true;
  ctx.render({ preserveScroll: true });
  const startRoute = ctx.routeKey();
  try {
    const data = await api("/api/reading/check", { method: "POST", body: { exerciseId, optionIndex: draft.selected } });
    draft.checking = false;
    draft.result = {
      correct: Boolean(data.correct),
      correctIndex: data.correctIndex,
      why: data.why || "",
      hint: data.hint || "",
      firstTime: Boolean(data.firstTime),
      completed: Boolean(data.completed),
      levelComplete: Boolean(data.levelComplete),
      level: data.level
    };
    ctx.applySnapshot(data.snapshot);
    if (ctx.routeKey() !== startRoute) return;
    if (draft.result.correct) {
      if (draft.result.firstTime && draft.result.levelComplete) toast(`Уровень ${data.level} пройден. Следующий уровень открыт.`, "success");
      else toast(draft.result.firstTime ? "Верно. Задание зачтено." : "Верно. Это задание уже было зачтено ранее.", "success");
    } else {
      toast("Пока неверно. Посмотрите разбор и попробуйте снова.", "info");
    }
    ctx.render({ preserveScroll: true });
    setTimeout(() => {
      const result = document.querySelector(".reading-exercise .quiz-result");
      result?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      result?.focus({ preventScroll: true });
    }, 40);
  } catch (error) {
    draft.checking = false;
    draft.answerError = `${error.message || "Не удалось проверить ответ."}${error.hint ? " " + error.hint : ""}`;
    if (ctx.routeKey() === startRoute) {
      ctx.render({ preserveScroll: true });
      document.querySelector(".reading-answer-error")?.focus({ preventScroll: true });
    }
  }
}

export function bind(root, ctx) {
  const selection = resolveReadingSelection(ctx);
  if (!selection) return;
  const exerciseId = selection.exercise?.id;

  root.addEventListener("change", (event) => {
    const input = event.target.closest("[data-reading-option]");
    if (!input) return;
    const draft = getDraft(ctx, input.dataset.readingOption);
    if (draft.checking || draft.result?.correct) return;
    draft.selected = Number(input.value);
    const hadStale = Boolean(draft.result) || Boolean(draft.answerError);
    draft.answerError = "";
    if (hadStale) {
      draft.result = null;
      ctx.render({ preserveScroll: true });
    }
  });

  root.addEventListener("click", (event) => {
    const resumeButton = event.target.closest("[data-reading-resume]");
    if (resumeButton) {
      const all = ctx.reading.exercises;
      const completed = ctx.state.codeReading?.completed || {};
      const target = all.find((exercise) => !completed[exercise.id]) || all[0];
      if (target && setSelection(ctx, target.levelId, target.id)) {
        ctx.render({ preserveScroll: true });
        document.querySelector("#readingExerciseTitle")?.focus({ preventScroll: true });
      }
      return;
    }
    const levelButton = event.target.closest("[data-reading-level]");
    if (levelButton) {
      if (levelButton.disabled) return;
      const levelId = levelButton.dataset.readingLevel;
      const levelIndex = ctx.reading.levels.findIndex((level) => level.id === levelId);
      if (!levelUnlocked(ctx, levelIndex)) return;
      ctx.ui.readingLevelId = levelId;
      const items = exercisesForLevel(ctx, levelId);
      const firstIncomplete = items.findIndex((exercise) => !ctx.state.codeReading.completed[exercise.id]);
      ctx.ui.readingExerciseIndex = firstIncomplete >= 0 ? firstIncomplete : 0;
      ctx.render({ preserveScroll: true });
      document.querySelector(".reading-level.is-current")?.focus({ preventScroll: true });
      return;
    }
    const stepButton = event.target.closest("[data-reading-step]");
    if (stepButton) {
      ctx.ui.readingLevelId = selection.level.id;
      ctx.ui.readingExerciseIndex = Number(stepButton.dataset.readingStep);
      ctx.render({ preserveScroll: true });
      document.querySelector(".reading-step-pill.is-current")?.focus({ preventScroll: true });
      return;
    }
    const nextButton = event.target.closest("[data-reading-next]");
    if (nextButton) {
      const nextLevel = nextButton.dataset.readingNextLevel;
      const nextExercise = nextButton.dataset.readingNextExercise;
      if (nextLevel && nextExercise && setSelection(ctx, nextLevel, nextExercise)) {
        ctx.render({ preserveScroll: true });
        document.querySelector("#readingExerciseTitle")?.focus({ preventScroll: true });
      }
      return;
    }
  });

  root.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-reading-form]");
    if (!form) return;
    event.preventDefault();
    submitReading(ctx, root, form.dataset.readingExercise || exerciseId);
  });
}
