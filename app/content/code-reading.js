"use strict";

/**
 * Открытый учебный трек «Чтение кода». Он не заменяет основной курс:
 * короткие задания учат сначала понять смысл фрагмента, затем проследить
 * данные, проверить контракт и говорить о коде на языке команды.
 */

const readingMethod = [
  {
    title: "Назови назначение",
    text: "Одной фразой: что функция получает на вход и что обещает вернуть?"
  },
  {
    title: "Раздели поток",
    text: "Вход → преобразования → результат. Не пытайся удержать в голове весь файл."
  },
  {
    title: "Подставь пример",
    text: "Пройди по строкам с маленьким конкретным значением и выпиши промежуточные результаты."
  },
  {
    title: "Проверь края",
    text: "Пустой ввод, null, граница, ошибка сети, таймаут — где код перестаёт выполнять обещание?"
  },
  {
    title: "Сверь с требованием",
    text: "Тесты и постановка — источник ожиданий. Неясное поведение превращай в точный вопрос автору."
  }
];

const levels = [
  {
    id: "meaning",
    number: 1,
    title: "Сначала смысл",
    subtitle: "Что получает функция и что возвращает",
    goal: "Читать короткий фрагмент сверху вниз и понимать его назначение без догадок.",
    skills: ["Вход и выход функции", "HTTP-вызов по шагам", "Граница и значение по умолчанию"]
  },
  {
    id: "flow",
    number: 2,
    title: "Проследи выполнение",
    subtitle: "Значения переменных, ветки и цепочки вызовов",
    goal: "Проводить конкретный пример через код и объяснять каждый промежуточный результат.",
    skills: ["Цикл и continue", "Optional chaining и ??", "reduce и тернарный оператор"]
  },
  {
    id: "contract",
    number: 3,
    title: "Контракт и ошибки",
    subtitle: "Что функция обещает и где обещание нарушается",
    goal: "Видеть не только счастливый путь: проверки, исключения, пустой ввод и тесты как спецификацию.",
    skills: ["Валидация входа", "Пустой массив и NaN", "Тест как документация"]
  },
  {
    id: "team",
    number: 4,
    title: "Читай как команда",
    subtitle: "Diff, вопросы к автору и сверка с требованием",
    goal: "Понимать изменение, его последствия для вызывающего кода и формулировать вопрос до ревью.",
    skills: ["Читать diff", "Вопросы о контракте", "Сверять код с требованием"]
  }
];

const exercises = [
  {
    id: "cr-1-1",
    levelId: "meaning",
    order: 1,
    title: "Имя и инициалы",
    language: "JavaScript",
    code: `function initials(name) {
  const parts = name.trim().split(/\\s+/);
  return parts.map((part) => part[0].toUpperCase()).join("");
}

console.log(initials("  анна петрова "));`,
    prompt: "Что выведет консоль?",
    steps: [
      "Вход — строка с лишними пробелами по краям.",
      "trim() убирает пробелы по краям, split(/\\s+/) делит строку на слова.",
      "map берёт первую букву каждого слова, toUpperCase поднимает регистр, join склеивает буквы."
    ],
    terms: [
      { term: "trim()", meaning: "убирает пробелы в начале и конце строки" },
      { term: "split()", meaning: "делит строку на массив частей" },
      { term: "map()", meaning: "создаёт новый массив, преобразуя каждый элемент" },
      { term: "join()", meaning: "склеивает массив строк в одну строку" }
    ],
    options: ["АП", "ап", "А П", "Анна Петрова"],
    correct: 0,
    hint: "Сначала мысленно выполни trim и split, затем map и join.",
    why: "trim → «анна петрова», split → [«анна», «петрова»], map → [«А», «П»], join → «АП». Функция возвращает строку, а console.log печатает её."
  },
  {
    id: "cr-1-2",
    levelId: "meaning",
    order: 2,
    title: "Запрос заказа",
    language: "JavaScript",
    code: `const response = await fetch("https://api.example.com/v1/orders/42", {
  headers: { Authorization: "Bearer " + token }
});
if (!response.ok) throw new Error("HTTP " + response.status);
const order = await response.json();
console.log(order.id, order.status);`,
    prompt: "Что делает этот код и как он поведёт себя при ответе 404?",
    steps: [
      "fetch без параметра method отправляет GET-запрос.",
      "response.ok истинно только для успешных статусов 200–299.",
      "При 404 условие !response.ok истинно, поэтому throw выполняется до чтения JSON."
    ],
    terms: [
      { term: "fetch", meaning: "встроенная функция для HTTP-запроса" },
      { term: "response.ok", meaning: "true для успешных HTTP-статусов" },
      { term: "await", meaning: "ждёт результат Promise и возвращает значение" },
      { term: "throw", meaning: "прерывает выполнение и выбрасывает исключение" }
    ],
    options: [
      "Отправляет GET-запрос за заказом 42; при 404 выбрасывает Error до чтения JSON.",
      "Отправляет POST-запрос и создаёт заказ; при 404 возвращает пустой объект.",
      "При любом ответе читает JSON и печатает id и status; при 404 печатает undefined.",
      "Проверяет ключ только локально и вообще не обращается к сети."
    ],
    correct: 0,
    hint: "Посмотри, какой метод используется по умолчанию и что именно проверяет if (!response.ok).",
    why: "Без method fetch делает GET. 404 — это response.ok === false, поэтому throw выполняется раньше response.json(). Внешний запрос уходит с заголовком Authorization; сам токен в этом примере — переменная, а не литерал."
  },
  {
    id: "cr-1-3",
    levelId: "meaning",
    order: 3,
    title: "Граница заказа",
    language: "Python",
    code: `def is_small_order(total, limit=1000):
    return total <= limit

print(is_small_order(1000))`,
    prompt: "Что выведет программа и почему?",
    steps: [
      "limit — необязательный параметр; если второй аргумент не передан, берётся 1000.",
      "Функция возвращает результат сравнения total <= limit.",
      "Оператор <= истинен и при равенстве, поэтому 1000 <= 1000 даёт True."
    ],
    terms: [
      { term: "параметр по умолчанию", meaning: "значение, которое используется, если аргумент не передан" },
      { term: "return", meaning: "возвращает результат и завершает функцию" },
      { term: "<= ", meaning: "сравнение «меньше или равно», включает равенство" }
    ],
    options: [
      "True: 1000 <= 1000, граница включена; limit получает значение по умолчанию 1000.",
      "False: 1000 больше лимита 1000.",
      "Ошибка: функция всегда требует второй аргумент limit.",
      "False: оператор <= не включает равенство."
    ],
    correct: 0,
    hint: "Обрати внимание на «=1000» в параметре limit и на знак <=.",
    why: "limit — необязательный параметр со значением 1000. Сравнение total <= limit истинно при равенстве границе, поэтому print выведет True."
  },
  {
    id: "cr-2-1",
    levelId: "flow",
    order: 1,
    title: "Скип в цикле",
    language: "JavaScript",
    code: `const prices = [120, 80, 200];
let total = 0;

for (const price of prices) {
  if (price < 100) continue;
  total += price;
}

console.log(total);`,
    prompt: "Что выведет консоль?",
    steps: [
      "total начинается с нуля.",
      "Для 120 условие 120 < 100 ложно → total = 120.",
      "Для 80 условие истинно → continue переходит к следующей итерации, total не меняется.",
      "Для 200 условие ложно → total = 120 + 200."
    ],
    terms: [
      { term: "for...of", meaning: "перебирает элементы массива по порядку" },
      { term: "continue", meaning: "пропускает остаток текущей итерации" },
      { term: "аккумулятор", meaning: "переменная, в которой накапливается итог" }
    ],
    options: ["320", "400", "200", "280"],
    correct: 0,
    hint: "continue пропускает только оставшиеся строки тела цикла, а не весь цикл.",
    why: "120 → total 120; 80 пропускается из-за continue; 200 → total 320. Значение накопительной переменной меняется по шагам, поэтому его полезно выписывать."
  },
  {
    id: "cr-2-2",
    levelId: "flow",
    order: 2,
    title: "Город пользователя",
    language: "JavaScript",
    code: `const user = {
  profile: { name: "Ира" }
};

const city = user.profile?.address?.city ?? "не указан";
console.log(city);`,
    prompt: "Что выведет консоль?",
    steps: [
      "user.profile существует, а свойство address внутри него — нет.",
      "optional chaining ?. на отсутствующем address возвращает undefined без TypeError.",
      "Продолжение ?.city тоже даёт undefined.",
      "?? подставляет запасное значение только для null или undefined."
    ],
    terms: [
      { term: "optional chaining ?.", meaning: "безопасное обращение к свойству, если объект может отсутствовать" },
      { term: "??", meaning: "значение справа используется только при null или undefined слева" },
      { term: "undefined", meaning: "значение отсутствует" }
    ],
    options: ["не указан", "undefined", "ошибка TypeError", "пустая строка"],
    correct: 0,
    hint: "Иди слева направо: profile есть, address — нет. Какую роль играют ?. и ??",
    why: "user.profile?.address возвращает undefined, потому что address отсутствует. Продолжение ?.city тоже даёт undefined без исключения. Оператор ?? подставляет «не указан» только для null или undefined, поэтому печатается именно эта строка."
  },
  {
    id: "cr-2-3",
    levelId: "flow",
    order: 3,
    title: "Корзина со скидкой",
    language: "JavaScript",
    code: `function discount(total) {
  return total > 5000 ? total * 0.9 : total;
}

function checkout(cart) {
  const subtotal = cart.reduce((sum, item) => sum + item.price, 0);
  const withDiscount = discount(subtotal);
  return Math.round(withDiscount);
}

console.log(checkout([{ price: 3000 }, { price: 2500 }]));`,
    prompt: "Что выведет консоль?",
    steps: [
      "reduce складывает price: 3000 + 2500 = 5500.",
      "5500 > 5000 истинно → тернарный оператор выбирает 5500 * 0.9.",
      "5500 * 0.9 = 4950; Math.round(4950) не меняет целое число."
    ],
    terms: [
      { term: "reduce()", meaning: "сворачивает массив в одно значение" },
      { term: "тернарный оператор", meaning: "условие ? если_истинно : если_ложно" },
      { term: "Math.round()", meaning: "округляет число до ближайшего целого" }
    ],
    options: ["4950", "5500", "495", "5000"],
    correct: 0,
    hint: "Сначала посчитай сумму в reduce, затем проверь условие > 5000 и не забудь про Math.round.",
    why: "reduce суммирует 3000 + 2500 = 5500. Условие 5500 > 5000 истинно, поэтому discount возвращает 5500 * 0.9 = 4950. Math.round(4950) оставляет 4950."
  },
  {
    id: "cr-3-1",
    levelId: "contract",
    order: 1,
    title: "Контракт parsePort",
    language: "JavaScript",
    code: `function parsePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError("port must be 1..65535");
  }
  return port;
}`,
    prompt: "Какой контракт — обещание функции — описан точнее всего?",
    steps: [
      "Сначала Number(value) пытается получить число.",
      "Number.isInteger отсекает дроби, NaN и бесконечность; затем проверяются границы 1 и 65535 включительно.",
      "При нарушении условия выбрасывается RangeError; при успехе возвращается число."
    ],
    terms: [
      { term: "контракт", meaning: "договор о допустимых входах, результате и ошибках" },
      { term: "RangeError", meaning: "встроенный тип ошибки для значения вне допустимого диапазона" },
      { term: "Number.isInteger", meaning: "проверяет, что значение — целое число" },
      { term: "граница", meaning: "крайнее допустимое значение; здесь 1 и 65535 входят в диапазон" }
    ],
    options: [
      "Принимает значение, приводит его к числу и возвращает целое 1..65535; иначе выбрасывает RangeError.",
      "Всегда возвращает строку с номером порта или null при ошибке.",
      "Принимает только число 80 и никогда не выбрасывает исключений.",
      "Проверяет, что порт занят, и открывает сетевое соединение."
    ],
    correct: 0,
    hint: "Смотри на return, условие в if и что происходит, когда условие истинно.",
    why: "Number(value) пытается получить число; Number.isInteger отсекает дроби, NaN и бесконечность, затем проверяются границы включительно. При нарушении бросается RangeError, успешный результат — число. Сетевых действий и возврата null здесь нет."
  },
  {
    id: "cr-3-2",
    levelId: "contract",
    order: 2,
    title: "Среднее без защиты",
    language: "JavaScript",
    code: `function average(values) {
  const sum = values.reduce((total, value) => total + value, 0);
  return sum / values.length;
}`,
    prompt: "Какой вход, скорее всего, сломает смысл функции, хотя код не упадёт с исключением?",
    steps: [
      "Для пустого массива reduce вернёт начальное значение 0.",
      "values.length равно 0, затем 0 / 0 в JavaScript даёт NaN.",
      "Исключения нет, но результат нельзя использовать как среднее."
    ],
    terms: [
      { term: "крайний случай", meaning: "необычный, но допустимый вход, например пустой массив" },
      { term: "NaN", meaning: "особое числовое значение «не число»" },
      { term: "guard clause", meaning: "ранняя проверка, которая возвращает результат или ошибку до основной логики" }
    ],
    options: [
      "Пустой массив: reduce вернёт 0, деление 0 / 0 даст NaN.",
      "Массив из одного числа: среднее нельзя посчитать.",
      "Массив отрицательных чисел: reduce не умеет с ними работать.",
      "Массив из ста чисел: reduce обязательно переполнится."
    ],
    correct: 0,
    hint: "Проверь, что произойдёт при values.length === 0.",
    why: "Для пустого массива reduce вернёт 0, затем 0 / 0 даст NaN. Исключения не будет, но результат бессмысленный. Для одного числа и отрицательных значений математика корректна. Хороший контракт должен сказать, что делать с пустым входом: вернуть null, ошибку или другое значение."
  },
  {
    id: "cr-3-3",
    levelId: "contract",
    order: 3,
    title: "Тест как документация",
    language: "JavaScript",
    code: `test("normalizeEmail", () => {
  expect(normalizeEmail("  Anna@Example.COM ")).toBe("anna@example.com");
  expect(normalizeEmail("")).toBe("");
  expect(() => normalizeEmail(null)).toThrow("email must be a string");
});`,
    prompt: "Чему учит этот тест как документация функции normalizeEmail?",
    steps: [
      "Первый expect фиксирует обрезку пробелов и нижний регистр.",
      "Второй expect говорит, что пустая строка остаётся пустой строкой.",
      "Третий expect проверяет, что для null выбрасывается ошибка с конкретным текстом."
    ],
    terms: [
      { term: "тест", meaning: "исполняемая проверка ожидаемого поведения" },
      { term: "assertion / expect", meaning: "утверждение, которое должно быть истинным" },
      { term: "исключение", meaning: "сигнал об ошибке, который можно поймать" },
      { term: "спецификация", meaning: "описание требуемого поведения" }
    ],
    options: [
      "Обрезает пробелы и приводит к нижнему регистру; пустую строку возвращает без изменений; для null бросает ошибку с указанным текстом.",
      "Только проверяет, что email содержит символ @.",
      "Преобразует пустую строку в null и возвращает undefined при ошибке.",
      "Проверяет реальную отправку письма и работу почтового сервера."
    ],
    correct: 0,
    hint: "Посмотри на три разных входа: строка с пробелами и регистром, пустая строка и null.",
    why: "Ожидания теста — исполняемая спецификация. Первый вызов показывает нормализацию регистра и пробелов, второй — поведение для пустой строки, третий — тип и текст исключения для null. Это контракт, который нельзя менять случайно."
  },
  {
    id: "cr-4-1",
    levelId: "team",
    order: 1,
    title: "Прочитай diff",
    language: "Diff",
    code: `- if (!user) return null;
- return user.email;
+ if (!user) throw new Error("user not found");
+ return user.email.trim().toLowerCase();`,
    prompt: "Что изменилось в поведении кода и что полезнее всего уточнить у автора?",
    steps: [
      "Строки с минусом — старое поведение, с плюсом — новое.",
      "Раньше при отсутствии пользователя возвращался null; теперь выбрасывается Error.",
      "Email теперь всегда приводится к нижнему регистру и обрезается; это меняет контракт для вызывающих и тестов."
    ],
    terms: [
      { term: "diff", meaning: "изменение между старой и новой версией кода" },
      { term: "обратная совместимость", meaning: "старые вызовы продолжают работать без изменений" },
      { term: "нормализация", meaning: "приведение данных к единому виду" },
      { term: "вызывающий код", meaning: "код, который вызывает эту функцию" }
    ],
    options: [
      "Отсутствие пользователя теперь ошибка вместо null, email нормализуется; надо уточнить готовность вызывающих и старых данных к такому контракту.",
      "Изменился только стиль форматирования; поведение осталось прежним.",
      "Теперь при отсутствии пользователя всегда возвращается пустая строка.",
      "Код стал безопаснее, потому что throw заменил проверку email."
    ],
    correct: 0,
    hint: "Строки с минусом — старое поведение, с плюсом — новое. Подумай, кто вызывает функцию.",
    why: "Diff меняет контракт: раньше при отсутствии пользователя возвращался null, теперь выбрасывается Error. Email теперь всегда нормализуется. Вызывающий код и тесты могут ожидать null; также важно понять, готовы ли старые данные к trim и toLowerCase."
  },
  {
    id: "cr-4-2",
    levelId: "team",
    order: 2,
    title: "Вопрос на ревью",
    language: "JavaScript",
    code: `export async function loadUser(id, api) {
  const response = await api.get("/users/" + id);
  return response.data;
}`,
    prompt: "Какой вопрос о контракте полезнее всего задать автору до ревью?",
    steps: [
      "Функция вызывает внешний API и сразу возвращает response.data.",
      "Нет проверки response.ok, обработки 404, сетевых ошибок и таймаута.",
      "Главный вопрос — что должна вернуть функция в этих случаях и кто отвечает за проверку."
    ],
    terms: [
      { term: "контракт функции", meaning: "входы, результат и ошибки, на которые может рассчитывать вызывающий" },
      { term: "error handling", meaning: "обработка ошибок, а не только успешного пути" },
      { term: "таймаут", meaning: "максимальное время ожидания операции" },
      { term: "ревью", meaning: "совместная проверка изменений до принятия в основную ветку" }
    ],
    options: [
      "Что функция вернёт при 404 и ошибке сети — исключение, null или повтор? Кто отвечает за проверку response.ok и лимит времени?",
      "Почему переменная называется response, а не r?",
      "Можно ли заменить async/await на колбэки, чтобы код был короче?",
      "Какой цвет использовать для подсветки этой функции в документации?"
    ],
    correct: 0,
    hint: "Функция вызывает внешний API и сразу возвращает response.data, никак не проверяя ответ.",
    why: "Здесь нет проверки response.ok, обработки 404/сетевых ошибок и таймаута. Главный вопрос — ожидаемый контракт и ответственность вызывающего кода. Имя переменной, колбэки и цвет подсветки не меняют надёжность; вопрос об обработке ошибок нужно обсудить до ревью."
  },
  {
    id: "cr-4-3",
    levelId: "team",
    order: 3,
    title: "Требование о таймауте",
    language: "JavaScript",
    code: `const DEFAULT_TIMEOUT_MS = 10_000;

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}`,
    prompt: "Требование: «Запрос к серверу не должен висеть дольше 10 секунд». Какой вопрос к постановщику или автору важнее всего задать до ревью?",
    steps: [
      "AbortController и setTimeout прерывают fetch через 10 секунд.",
      "finally очищает таймер, если ответ пришёл раньше — это защита от лишнего abort позже.",
      "Код не выбирает политику после таймаута: ошибка, повтор или резервный ответ — это надо согласовать."
    ],
    terms: [
      { term: "AbortController", meaning: "объект для отмены асинхронной операции" },
      { term: "finally", meaning: "блок, который выполняется всегда после try/catch" },
      { term: "таймаут", meaning: "предельное время ожидания" },
      { term: "требование", meaning: "ожидаемое поведение, заданное задачей" }
    ],
    options: [
      "Что должно произойти после 10 секунд: ошибка таймаута, повтор, резервный ответ? И считается ли лимит с учётом повторов?",
      "Почему константа называется DEFAULT_TIMEOUT_MS, а не TIMEOUT?",
      "Можно ли убрать finally, чтобы код стал короче?",
      "Почему используется 10 000, а не 10?"
    ],
    correct: 0,
    hint: "Код умеет прервать запрос, но не задаёт, что бизнес-логика должна делать после этого.",
    why: "AbortController прерывает fetch через 10 секунд, а finally очищает таймер, если ответ пришёл раньше. Но код не выбирает политику после таймаута: ошибка, повтор или резервный ответ. Именно это надо согласовать с постановщиком и учесть в вызывающем коде. finally здесь обязателен, иначе таймер мог бы сработать уже после успешного ответа."
  }
];

function findExercise(exerciseId) {
  return exercises.find((exercise) => exercise.id === exerciseId) || null;
}

function getLevel(levelId) {
  return levels.find((level) => level.id === levelId) || null;
}

function getExercisesByLevel(levelId) {
  return exercises.filter((exercise) => exercise.levelId === levelId).sort((a, b) => a.order - b.order);
}

function getPublicReading() {
  return {
    method: readingMethod,
    levels: levels.map((level) => ({ ...level })),
    exercises: exercises.map((exercise) => ({
      id: exercise.id,
      levelId: exercise.levelId,
      order: exercise.order,
      title: exercise.title,
      language: exercise.language,
      code: exercise.code,
      prompt: exercise.prompt,
      steps: [...exercise.steps],
      terms: exercise.terms.map((item) => ({ ...item })),
      options: [...exercise.options]
    }))
  };
}

function getStats() {
  return {
    levels: levels.length,
    exercises: exercises.length,
    byLevel: Object.fromEntries(levels.map((level) => [level.id, getExercisesByLevel(level.id).length]))
  };
}

module.exports = {
  readingMethod,
  levels,
  exercises,
  findExercise,
  getLevel,
  getExercisesByLevel,
  getPublicReading,
  getStats
};
