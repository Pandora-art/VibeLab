"use strict";

const curriculum = require("../content/curriculum.js");

const STOP_WORDS = new Set(
  (
    "что как это для или если мне мой моя мои моего моей объясни пожалуйста почему можно нужно надо про при над под без есть был была были будет чтобы такой такая такие такого также его ее их они она оно они я ты вы мы а и в на с по из к у о об от до не ни но да же ли бы то так вот уже еще ещё только очень просто давай сделай проверь код программы программа работе работает"
  ).split(/\s+/)
);

const MODULE_TASKS = {
  m1: [
    "Возьмите любую свою просьбу к ИИ за последнюю неделю и перепишите её по шести частям: роль, задача, контекст, ограничения, формат ответа, критерий готовности.",
    "Критерий готовности: в новом запросе есть наблюдаемая проверка, а не фраза «сделай хорошо»."
  ],
  m2: [
    "Опишите один главный сценарий вашего мини-приложения и три критерия приёмки в формате «Дано / Когда / Тогда». Добавьте два краевых случая.",
    "Критерий готовности: каждый критерий можно проверить вручную без знания внутреннего кода."
  ],
  m3: [
    "Нарисуйте или перечислите пять частей вашего приложения: интерфейс, локальный API, правила, хранилище, адаптер ИИ. Для каждой запишите одну обязанность и то, чего она делать не должна.",
    "Критерий готовности: вы можете объяснить, где проверяется дубликат привычки и почему эта проверка не живёт только в кнопке."
  ],
  m4: [
    "Опишите контракт вашего AI-адаптера: какие поля он возвращает при успехе и при ошибке, и что произойдёт, если бесплатный сервис недоступен.",
    "Критерий готовности: экран не знает, какой провайдер используется, и умеет показать ответ офлайн-наставника с пометкой источника."
  ],
  m5: [
    "Откройте API-песочницу VibeLab. Отправьте запрос к встроенной бесплатной ИИ, затем, если у вас есть ключ, сохраните его и повторите запрос к TokenRouter.",
    "Критерий готовности: вы можете назвать Base URL, endpoint, заголовок авторизации и объяснить, чем 401 отличается от 429."
  ],
  m6: [
    "Напишите один тест на доменное правило вашего мини-приложения. Убедитесь, что до реализации он падает, а после минимальной реализации проходит.",
    "Критерий готовности: тест не обращается к настоящему ИИ, не зависит от сети и проверяет именно требование, а не детали реализации."
  ],
  m7: [
    "Выполните первую итерацию финального задания: добавьте привычку, покажите её в списке и сохраните после перезапуска. Запишите критерий приёмки и результат проверки.",
    "Критерий готовности: программу можно запустить по короткой инструкции, а скриншот или текст демонстрирует список после повторного открытия."
  ]
};

const STATUS_HELP = {
  "400": {
    title: "400 Bad Request",
    text: "Сервер не понял запрос. Проверьте JSON, обязательные поля model и messages, допустимые значения temperature и max_tokens. Повторять тот же запрос бессмысленно."
  },
  "401": {
    title: "401 Unauthorized",
    text: "Ключ отсутствует или не принят. Проверьте, что в заголовке Authorization: Bearer ВАШ_КЛЮЧ нет лишних пробелов и кавычек, что ключ не отозван и что он относится именно к TokenRouter."
  },
  "402": {
    title: "402 Payment Required",
    text: "У аккаунта недостаточно баланса или средств на выбранную модель. Остановитесь, проверьте баланс и цену модели в консоли TokenRouter. Повтор запроса проблему не решит."
  },
  "403": {
    title: "403 Forbidden",
    text: "Доступ запрещён. Проверьте права ключа, доступность модели для вашего аккаунта и ограничения тарифа."
  },
  "404": {
    title: "404 Not Found",
    text: "Неверный адрес или идентификатор модели. Base URL должен оканчиваться на /v1, а запрос идти на /chat/completions. Модель указывайте точно как в каталоге TokenRouter."
  },
  "429": {
    title: "429 Too Many Requests",
    text: "Превышен лимит запросов. Не отправляйте запросы в цикле. Сделайте паузу, при наличии заголовка Retry-After учтите его и повторите не более одного-двух раз с задержкой."
  },
  "500": {
    title: "5xx: ошибка на стороне сервиса",
    text: "Это временный или внутренний сбой. Сделайте не более двух повторов с увеличивающейся паузой. Если не помогло, покажите пользователю понятное сообщение и, где предусмотрено, включите офлайн-режим."
  }
};

function normalize(text) {
  return String(text || "").toLowerCase().replace(/ё/g, "е");
}

function tokenize(text) {
  const tokens = normalize(text).match(/[a-zа-я0-9_]+/g) || [];
  const result = new Set();
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      result.add(token);
      continue;
    }
    if (token.length < 4 || STOP_WORDS.has(token)) continue;
    result.add(token.slice(0, 6));
  }
  return [...result];
}

function blockText(block) {
  if (!block) return "";
  if (block.type === "compare") {
    return `${block.left.title}: ${block.left.items.join("; ")}. ${block.right.title}: ${block.right.items.join("; ")}`;
  }
  if (block.type === "steps") {
    return block.items.map((item) => `${item.title}: ${item.text}`).join(" ");
  }
  if (block.type === "list") {
    return block.items.join(" ");
  }
  if (block.type === "code") {
    return `${block.caption || ""} ${block.code}`;
  }
  return block.text || "";
}

function searchLessons(query, limit = 2) {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];
  const scored = [];
  for (const { module, lesson } of curriculum.flattenLessons()) {
    const title = normalize(lesson.title);
    const summary = normalize(lesson.summary);
    const body = normalize(
      lesson.blocks.map(blockText).join(" ") + " " + lesson.quiz.map((q) => q.prompt + " " + q.options.join(" ") + " " + q.why).join(" ")
    );
    let score = 0;
    for (const token of queryTokens) {
      if (title.includes(token)) score += 8;
      if (summary.includes(token)) score += 4;
      if (body.includes(token)) score += 1.5;
    }
    if (score > 0) scored.push({ module, lesson, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function findRelevantBlock(lesson, query) {
  const tokens = tokenize(query);
  let best = null;
  let bestScore = 0;
  for (const block of lesson.blocks) {
    if (block.type === "quiz") continue;
    const text = normalize(blockText(block));
    const score = tokens.reduce((sum, token) => sum + (text.includes(token) ? 1 : 0), 0);
    if (score > bestScore && text.length > 30) {
      best = block;
      bestScore = score;
    }
  }
  return best;
}

function shorten(text, max = 520) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trimEnd() + "…";
}

function buildExplainAnswer(query, lessonId) {
  const contextLesson = lessonId ? curriculum.findLesson(lessonId) : null;
  const matches = searchLessons(query, 2);
  const chosen = contextLesson || (matches[0] ? matches[0] : null);
  if (!chosen) {
    return [
      "**Офлайн-наставник** работает по материалам курса и не обращается к сети.",
      "",
      "Не нашёл близкой темы по этому запросу. Попробуйте назвать понятие из курса: «системный промпт», «вертикальный срез», «HTTP 429», «max_tokens», «атомарная запись», «критерий приёмки».",
      "",
      "Также можно открыть любой урок и нажать «Спросить наставника об этом уроке»: тогда ответ будет опираться на материал занятия."
    ].join("\n");
  }

  const { module, lesson } = chosen;
  const block = findRelevantBlock(lesson, query) || lesson.blocks.find((item) => item.type === "p") || lesson.blocks[0];
  const heading = `**${lesson.title}** · модуль ${module.number} · урок ${lesson.id.replace("m", "").replace("-l", ".")}`;
  const answer = [
    heading,
    "",
    shorten(lesson.summary, 260),
    "",
    block ? shorten(blockText(block), 620) : "",
    "",
    `Коротко: ${shorten(module.goal, 220)}`,
    "",
    "**Что сделать дальше:** откройте этот урок, найдите в нём критерий готовности и попробуйте применить его к своему мини-проекту. Если хотите, пришлите код или текст ошибки: разберу по шагам."
  ];
  return answer.filter((line) => line !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function reviewCode(text) {
  const codeFence = String(text).match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  const code = codeFence ? codeFence[1] : text;
  const looksLikeCode = /[{};]|=>|\bfunction\b|\b(const|let|var|def|class|import|SELECT|curl)\b/i.test(code);
  if (!looksLikeCode || code.trim().length < 20) {
    return [
      "Пришлите фрагмент кода в тройных обратных кавычках и напишите, что он должен делать. Без кода офлайн-наставник может дать только общий чек-лист.",
      "",
      "**Мини-чек-лист проверки кода**",
      "- Нет ли в коде API-ключей, паролей и токенов?",
      "- Есть ли таймаут и обработка ошибок у сетевого вызова?",
      "- Проверяется ли `response.ok` до разбора тела ответа?",
      "- Валидируются ли входные данные на границе?",
      "- Есть ли тест на главное правило и на один краевой случай?"
    ].join("\n");
  }

  const findings = [];
  if (/sk-[A-Za-z0-9_-]{8,}/.test(code)) {
    findings.push("**Критично:** в коде похожий на настоящий API-ключ. Удалите его из кода и истории, отзовите в консоли TokenRouter и создайте новый. Ключ должен храниться в защищённом хранилище или переменной окружения.");
  }
  if (/console\.(log|info|debug|error)\s*\([^\n)]*(key|token|authorization|password|secret)/i.test(code)) {
    findings.push("**Критично:** лог может вывести секрет. Не логируйте ключи, заголовок Authorization и пароли.");
  }
  if (/(localStorage|sessionStorage)\s*\.\s*(setItem|getItem)\s*\([^\n)]*(key|token|secret)/i.test(code)) {
    findings.push("**Риск:** API-ключ в localStorage доступен любому скрипту на странице. Для Electron-приложения храните секрет в главном процессе через safeStorage, а для сайта — на сервере.");
  }
  if (/\bfetch\s*\(/.test(code) && !/(AbortController|AbortSignal|timeout|signal)/i.test(code)) {
    findings.push("**Надёжность:** у сетевого вызова не видно таймаута. Без него интерфейс может ждать бесконечно.");
  }
  if (/\bfetch\s*\(/.test(code) && !/response\.ok|res\.ok|response\.ok|\bstatus\b/.test(code)) {
    findings.push("**Надёжность:** проверьте `response.ok` или статус до разбора JSON. Иначе тело ошибки попытаются прочитать как обычный ответ.");
  }
  if (/\bfetch\s*\(/.test(code) && !/try\s*\{|\}\s*catch|\.catch\s*\(/.test(code)) {
    findings.push("**Надёжность:** сетевой вызов не обёрнут в try/catch или .catch. При обрыве сети пользователь увидит необработанное исключение.");
  }
  if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(code)) {
    findings.push("**Ошибки:** пустой catch скрывает причину. Верните понятное сообщение с кодом и подсказкой.");
  }
  if (/\beval\s*\(|new\s+Function\s*\(|\.innerHTML\s*=/.test(code)) {
    findings.push("**Безопасность:** eval, new Function и небезопасный innerHTML повышают риск внедрения кода. Для текста используйте textContent, для разметки — проверенный санитайзер.");
  }
  if (/for\s*\([^)]*\)\s*\{[\s\S]*?await\s+fetch\s*\(/.test(code)) {
    findings.push("**Лимиты и деньги:** сетевые запросы в цикле легко превышают лимит. Добавьте ограничение и паузу либо батчинг.");
  }

  if (findings.length === 0) {
    findings.push("Явных типовых проблем по офлайн-правилам не нашёл. Это не доказательство корректности: проверьте сценарий запуском и тестами.");
  }

  return [
    "**Офлайн-разбор кода**",
    "",
    ...findings.map((item) => "- " + item),
    "",
    "**Проверьте вручную**",
    "1. Запустите код на одном обычном и одном краевом входе.",
    "2. Посмотрите, что произойдёт при ошибке сети или ответе 401/429.",
    "3. Убедитесь, что в логах и на экране нет ключей.",
    "",
    "Офлайн-режим использует простые правила и не заменяет полноценное ревью или запуск тестов."
  ].join("\n");
}

function debugError(text) {
  const raw = String(text || "");
  const digits = raw.match(/\b([45]\d\d)\b/);
  const status = digits ? digits[1] : null;
  const lines = [];
  lines.push("**Офлайн-разбор ошибки**");
  lines.push("");
  if (status && STATUS_HELP[status]) {
    lines.push(`Похоже на ${STATUS_HELP[status].title}.`, "", STATUS_HELP[status].text, "");
  } else if (/cors/i.test(raw)) {
    lines.push(
      "Похоже на CORS. Браузер не разрешил странице обратиться к API другого домена. Лучший путь: отправлять запрос из локального ядра или сервера. Для собственного API можно явно разрешить источник, но не включайте для этого ключи в клиентский код.",
      ""
    );
  } else if (/ENOENT|no such file|не удается найти путь/i.test(raw)) {
    lines.push("Ошибка пути: файл не найден. Проверьте рабочую директорию, имя файла и что вы не запускаете программу из архива.", "");
  } else if (/ECONNREFUSED|fetch failed|network|сет(ь|и) недоступ/i.test(raw)) {
    lines.push("Сетевой сбой или сервис недоступен. Проверьте подключение, затем убедитесь, что в программе предусмотрен таймаут и офлайн-фолбэк. Для локального API проверьте, что сервер запущен.", "");
  } else if (/AbortError|timeout|таймаут/i.test(raw)) {
    lines.push("Запрос прерван по таймауту. Ограничьте ожидание, покажите понятное сообщение и предложите повторить позже. Не запускайте бесконечный повтор.", "");
  } else {
    lines.push("В сообщении недостаточно фактов для точной диагностики. Пришлите текст ошибки, шаги воспроизведения и ожидаемое поведение.", "");
  }
  lines.push("**Как сузить проблему**");
  lines.push("1. Воспроизведите баг минимальной последовательностью шагов.");
  lines.push("2. Проверьте по очереди: интерфейс отправил запрос → локальный API ответил → адаптер разобрал ответ → состояние сохранилось.");
  lines.push("3. Меняйте одну переменную за раз и уберите из логов ключи и личные данные.");
  lines.push("4. После исправления добавьте тест, который падал бы до него.");
  if (status === "401") lines.push("", "Для TokenRouter: сохраните ключ в настройках VibeLab заново, не присылая его в чат. В запросе должен быть заголовок `Authorization: Bearer ВАШ_КЛЮЧ`.");
  return lines.join("\n");
}

function buildTask(lessonId) {
  const found = lessonId ? curriculum.findLesson(lessonId) : null;
  if (found) {
    const { module, lesson } = found;
    const task = MODULE_TASKS[module.id] || [
      `Примените идею урока «${lesson.title}» к своему мини-проекту.`,
      "Опишите результат словами и покажите, как вы его проверите."
    ];
    return [
      `**Практика к уроку «${lesson.title}»**`,
      "",
      `Модуль ${module.number}. ${module.title}`,
      "",
      task[0],
      "",
      `**Критерий готовности:** ${task[1]}`,
      "",
      "Когда выполните, пришлите короткий отчёт: что сделали, что получилось и каким способом проверили. Если застряли, опишите факты и сообщение об ошибке."
    ].join("\n");
  }
  return [
    "**Задание на 20 минут**",
    "",
    "Откройте свой мини-проект и выберите один пользовательский сценарий. Опишите его так: кто пользователь, что он делает, что видит, и какой результат считается успешным.",
    "",
    "Затем добавьте один краевой случай, например пустой ввод или недоступность ИИ, и сформулируйте для него ожидаемое поведение.",
    "",
    "**Критерий готовности:** два проверяемых критерия приёмки, один обычный и один краевой сценарий. Пришлите их сюда, и я помогу найти пробелы."
  ].join("\n");
}

function answerOffline({ messages = [], mode = "explain", lessonId = null } = {}) {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  const text = lastUser ? String(lastUser.content || "") : "";
  const normalizedMode = ["explain", "review", "debug", "task"].includes(mode) ? mode : "explain";
  let answer;
  if (normalizedMode === "review") answer = reviewCode(text);
  else if (normalizedMode === "debug") answer = debugError(text);
  else if (normalizedMode === "task") answer = buildTask(lessonId);
  else answer = buildExplainAnswer(text, lessonId);
  return {
    text: answer,
    source: "offline",
    model: "vibelab-offline",
    usage: null
  };
}

module.exports = {
  answerOffline,
  searchLessons,
  reviewCode,
  debugError,
  buildTask,
  tokenize
};
