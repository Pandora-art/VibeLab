export function flattenLessons(curriculum) {
  const result = [];
  for (const module of curriculum.modules) {
    for (const lesson of module.lessons) {
      result.push({ module, lesson });
    }
  }
  return result;
}

export function lessonById(curriculum, lessonId) {
  return flattenLessons(curriculum).find(({ lesson }) => lesson.id === lessonId) || null;
}

export function moduleById(curriculum, moduleId) {
  return curriculum.modules.find((module) => module.id === moduleId) || null;
}

export function lessonIndex(curriculum, lessonId) {
  return flattenLessons(curriculum).findIndex(({ lesson }) => lesson.id === lessonId);
}

export function neighbors(curriculum, lessonId) {
  const all = flattenLessons(curriculum);
  const index = all.findIndex(({ lesson }) => lesson.id === lessonId);
  if (index < 0) return { previous: null, next: null };
  return {
    previous: index > 0 ? all[index - 1].lesson : null,
    next: index < all.length - 1 ? all[index + 1].lesson : null
  };
}

export function isCompleted(state, lessonId) {
  return Boolean(state.progress.completed[lessonId]);
}

export function progressSummary(curriculum, state) {
  const all = flattenLessons(curriculum);
  const completedCount = all.filter(({ lesson }) => isCompleted(state, lesson.id)).length;
  const total = all.length;
  const percent = total ? Math.round((completedCount / total) * 100) : 0;
  const nextEntry = all.find(({ lesson }) => !isCompleted(state, lesson.id)) || all[0] || null;
  return {
    all,
    completedCount,
    total,
    percent,
    nextEntry,
    nextLesson: nextEntry?.lesson || null,
    nextModule: nextEntry?.module || null,
    currentModuleId: nextEntry?.module?.id || null,
    allDone: total > 0 && completedCount === total
  };
}

export function moduleSummary(curriculum, state, module) {
  const total = module.lessons.length;
  const completed = module.lessons.filter((lesson) => isCompleted(state, lesson.id)).length;
  const nextLesson = module.lessons.find((lesson) => !isCompleted(state, lesson.id)) || module.lessons[0];
  return { total, completed, percent: total ? Math.round((completed / total) * 100) : 0, nextLesson, done: completed === total };
}

export function lessonNumber(lessonId) {
  return lessonId.replace(/^m\d+-l/, "");
}

export function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
