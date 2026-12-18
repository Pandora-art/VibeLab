/*
 * UI-аудит через Chrome DevTools Protocol.
 * Запуск: node scripts/ui-audit.mjs <url> [outputDir]
 * Не требует Playwright/Puppeteer: используется установленный Chrome и встроенный WebSocket Node 24.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const baseUrl = process.argv[2];
if (!baseUrl) {
  console.error("Usage: node scripts/ui-audit.mjs <bootstrap-url> [outputDir]");
  process.exit(2);
}
const outDir = path.resolve(process.argv[3] || "output/playwright");
fs.mkdirSync(outDir, { recursive: true });
const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const port = 9333;
const appPort = new URL(baseUrl).port || "80";
const profileDir = path.join(os.tmpdir(), "vibelab-ui-audit-" + process.pid);
fs.mkdirSync(profileDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--hide-scrollbars",
    "--window-size=1366,900",
    baseUrl
  ],
  { stdio: "ignore", windowsHide: true }
);

let ws = null;
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const results = [];

function check(name, condition, details = "") {
  results.push({ name, ok: Boolean(condition), details });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${details ? " — " + details : ""}`);
}

async function connect() {
  let target = null;
  for (let i = 0; i < 160; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((item) => item.type === "page" && item.url.includes(`127.0.0.1:${appPort}`));
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      // Chrome ещё запускается.
    }
    await sleep(250);
  }
  if (!target) throw new Error("Chrome target did not appear");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      pageErrors.push(details.exception?.description || details.text || "unknown exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      consoleErrors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
    }
    if (message.method === "Network.loadingFailed" && !message.params.canceled) {
      failedRequests.push(message.params.errorText || "request failed");
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Network.enable");
  return send;
}

function makeEval(send) {
  return async function evaluate(expression) {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluation failed");
    }
    return result.result?.value;
  };
}

async function main() {
  const send = await connect();
  const evaluate = makeEval(send);
  async function waitFor(fn, timeoutMs = 8000, step = 150) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      try {
        if (await fn()) return true;
      } catch {
        // Страница могла перерисовываться.
      }
      await sleep(step);
    }
    return false;
  }
  async function screenshot(name) {
    const data = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(data.data, "base64"));
  }
  async function setSize(width, height) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await sleep(180);
  }
  async function gotoHash(hash) {
    await evaluate(`location.hash = ${JSON.stringify(hash)}`);
    await waitFor(() => evaluate(`Boolean(document.querySelector("#main .page, #main .fatal-card"))`), 6000);
    await sleep(300);
  }
  async function layoutReport(label) {
    const report = await evaluate(`(() => {
      const overflowX = document.documentElement.scrollWidth - window.innerWidth;
      const visible = [...document.querySelectorAll("main *")].filter((el) => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none";
      });
      const outside = visible.filter((el) => {
        const r = el.getBoundingClientRect();
        if (!(r.right > window.innerWidth + 2 || r.left < -2)) return false;
        // Содержимое горизонтально прокручиваемых блоков (код, JSON) не считается выходом за экран.
        for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(parent).overflowX)) return false;
        }
        return true;
      }).slice(0, 6).map((el) => el.tagName + "." + String(el.className).split(" ").slice(0,2).join("."));
      const h1 = document.querySelector("main h1");
      const h1Rect = h1 ? h1.getBoundingClientRect() : null;
      const clippedButtons = [...document.querySelectorAll("main button, main a.btn")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim().slice(0, 36));
      return { overflowX, outside, h1Width: h1Rect ? Math.round(h1Rect.width) : null, h1Font: h1 ? getComputedStyle(h1).fontSize : null, clippedButtons, viewport: window.innerWidth + "x" + window.innerHeight };
    })()`);
    check(`layout ${label}: нет горизонтального переполнения`, report.overflowX <= 1, JSON.stringify(report));
    check(`layout ${label}: контент не выходит за пределы экрана`, report.outside.length === 0, JSON.stringify(report.outside));
    check(`layout ${label}: кнопки не обрезаны`, report.clippedButtons.length === 0, JSON.stringify(report.clippedButtons));
    check(`layout ${label}: заголовок не сжат в узкую колонку`, report.h1Width === null || report.h1Width >= 180, JSON.stringify({ h1Width: report.h1Width, h1Font: report.h1Font }));
  }

  // 1. Загрузка
  check("интерфейс загрузился", await waitFor(() => evaluate(`Boolean(document.querySelector("#main .page"))`), 10000));
  await gotoHash("#/dashboard");
  await setSize(1366, 900);
  check("обзор: 7 модулей на маршруте", (await evaluate(`document.querySelectorAll(".roadmap-row").length`)) === 7);
  check("обзор: 5 этапов на чертеже", (await evaluate(`document.querySelectorAll(".pattern-piece").length`)) === 5);
  await layoutReport("обзор 1366x900");
  await screenshot("audit-dashboard-1366");
  await setSize(1024, 768);
  await layoutReport("обзор 1024x768");
  await setSize(390, 844);
  await layoutReport("обзор 390x844");
  await screenshot("audit-dashboard-390");
  await setSize(1366, 900);

  // 2. Программа
  await gotoHash("#/learn");
  check("программа: 7 карточек модулей", (await evaluate(`document.querySelectorAll(".module-card").length`)) === 7);
  check("программа: 18 уроков в списках", (await evaluate(`document.querySelectorAll(".module-lesson").length`)) === 18);
  await layoutReport("программа 1366x900");
  await screenshot("audit-course-1366");

  // 3. Урок и квиз: сначала неверный ответ, затем верный
  await gotoHash("#/learn/m1-l1");
  const lessonHash = await evaluate("location.hash");
  await evaluate(`document.querySelector(".skip-link").click()`);
  const skipLinkOk = await waitFor(() => evaluate(`location.hash === ${JSON.stringify(lessonHash)} && document.activeElement?.id === "main"`), 2000);
  check("доступность: skip-link переводит фокус в main и не меняет маршрут", skipLinkOk);
  check("урок: заголовок и теория отрисованы", await evaluate(`Boolean(document.querySelector(".lesson-article h1") && document.querySelector(".lesson-blocks .callout"))`));
  const beforeDone = await evaluate(`Boolean(document.querySelector(".lesson-done-chip"))`);
  await evaluate(`(() => { const input = document.querySelector('[data-quiz-option][value="0"]'); input.click(); return true; })()`);
  await evaluate(`document.querySelector("[data-quiz-submit]").click()`);
  const wrongSeen = await waitFor(() => evaluate(`Boolean(document.querySelector(".quiz-result.is-wrong"))`), 6000);
  check("квиз: неверный ответ показывает разбор", wrongSeen);
  await sleep(160);
  check("квиз: фокус переносится на результат проверки", await evaluate(`document.activeElement?.classList?.contains("quiz-result") === true`));
  const doneAfterWrong = await evaluate(`Boolean(document.querySelector(".lesson-done-chip"))`);
  if (!beforeDone) check("квиз: неверный ответ не завершает урок", !doneAfterWrong);
  await evaluate(`(() => { const input = document.querySelector('[data-quiz-option][value="2"]'); input.click(); return true; })()`);
  const staleCleared = await waitFor(() => evaluate(`!document.querySelector(".quiz-result.is-wrong")`), 2500);
  check("квиз: смена варианта убирает устаревший разбор", staleCleared);
  await evaluate(`document.querySelector("[data-quiz-submit]").click()`);
  const correctSeen = await waitFor(() => evaluate(`Boolean(document.querySelector(".quiz-result.is-correct")) && Boolean(document.querySelector(".lesson-done-chip"))`), 6000);
  check("квиз: верный ответ завершает урок", correctSeen);
  check("квиз: появилась ссылка на следующий урок", await evaluate(`Boolean(document.querySelector(".quiz-actions a.btn-primary"))`));
  check("прогресс в сайдбаре обновился", (await evaluate(`document.querySelector("#sideProgress strong")?.textContent?.trim()`)) !== "0%");
  await screenshot("audit-lesson-1366");
  await setSize(1024, 768);
  await layoutReport("урок 1024x768");
  await setSize(390, 844);
  await layoutReport("урок 390x844");
  await setSize(1366, 900);

  // 3b. Тренажёр чтения кода: смысл, разбор, проверка и плавное открытие уровней
  await gotoHash("#/reading");
  check("чтение кода: четыре уровня, сначала открыт только первый", await evaluate(`document.querySelectorAll(".reading-level").length === 4 && !document.querySelector('[data-reading-level="meaning"]')?.disabled && document.querySelectorAll(".reading-level:not(:disabled)").length === 1`));
  check("чтение кода: есть код, шаги разбора, словарь терминов и четыре варианта", await evaluate(`Boolean(document.querySelector(".reading-exercise .code-block code") && document.querySelectorAll(".reading-how-list li").length >= 3 && document.querySelectorAll(".reading-terms dl div").length >= 2 && document.querySelectorAll("[data-reading-option]").length >= 4)`));
  check("чтение кода: метод из пяти шагов виден", await evaluate(`document.querySelectorAll(".reading-method-list li").length === 5`));
  await layoutReport("чтение кода 1366x900");
  await screenshot("audit-reading-1366");
  await setSize(390, 844);
  await layoutReport("чтение кода 390x844");
  await screenshot("audit-reading-390");
  await setSize(1366, 900);
  await evaluate(`document.querySelector("[data-reading-submit]").click()`);
  const readingNeedAnswer = await waitFor(() => evaluate(`Boolean(document.querySelector(".reading-answer-error"))`), 2500);
  check("чтение кода: без варианта ответа показывается подсказка, а не зачёт", readingNeedAnswer);
  await evaluate(`document.querySelector('[data-reading-option][value="1"]').click()`);
  await waitFor(() => evaluate(`document.querySelector('[data-reading-option][value="1"]')?.checked === true && !document.querySelector(".reading-answer-error")`), 2500);
  await evaluate(`document.querySelector("[data-reading-submit]").click()`);
  const readingWrong = await waitFor(() => evaluate(`Boolean(document.querySelector(".reading-exercise .quiz-result.is-wrong"))`), 6000);
  check("чтение кода: неверный ответ показывает разбор и не засчитывается", readingWrong && await evaluate(`document.querySelector("#sideReading .side-progress-head strong")?.textContent?.trim() === "0%"`));
  await evaluate(`document.querySelector('[data-reading-option][value="0"]').click()`);
  const readingStaleCleared = await waitFor(() => evaluate(`!document.querySelector(".reading-exercise .quiz-result.is-wrong") && document.querySelector('[data-reading-option][value="0"]')?.checked === true`), 2500);
  check("чтение кода: смена варианта убирает устаревший разбор", readingStaleCleared);
  await evaluate(`document.querySelector("[data-reading-submit]").click()`);
  const readingCorrect = await waitFor(() => evaluate(`Boolean(document.querySelector(".reading-exercise .quiz-result.is-correct")) && Boolean(document.querySelector(".reading-done-chip"))`), 6000);
  check("чтение кода: верный ответ засчитывает задание", readingCorrect);
  check("чтение кода: прогресс в сайдбаре обновился", await evaluate(`document.querySelector("#sideReading")?.textContent?.includes("1 из 12 заданий пройдено") === true`));
  await waitFor(() => evaluate(`Boolean(document.querySelector("[data-reading-next]"))`), 2500);
  await evaluate(`document.querySelector("[data-reading-next]").click()`);
  const secondReading = await waitFor(() => evaluate(`document.querySelector("#readingExerciseTitle")?.textContent?.trim() === "Запрос заказа"`), 3000);
  check("чтение кода: переход к следующему заданию работает", secondReading);

  const answerCurrentReading = async (optionIndex) => {
    await evaluate(`document.querySelector('[data-reading-option][value="${optionIndex}"]').click()`);
    await evaluate(`document.querySelector("[data-reading-submit]").click()`);
    return waitFor(() => evaluate(`Boolean(document.querySelector(".reading-exercise .quiz-result.is-correct"))`), 6000);
  };
  check("чтение кода: второе задание уровня решается верно", await answerCurrentReading(0));
  await evaluate(`document.querySelector("[data-reading-next]").click()`);
  await waitFor(() => evaluate(`document.querySelector("#readingExerciseTitle")?.textContent?.trim() === "Граница заказа"`), 3000);
  check("чтение кода: третье задание уровня решается верно", await answerCurrentReading(0));
  const levelTwoOpened = await waitFor(() => evaluate(`!document.querySelector('[data-reading-level="flow"]')?.disabled && document.querySelector('[data-reading-level="meaning"]')?.classList.contains("is-done")`), 3000);
  check("чтение кода: три верных задания открывают следующий уровень", levelTwoOpened);
  check("чтение кода: после уровня предлагается следующий", await evaluate(`document.querySelector("[data-reading-next]")?.textContent?.includes("Уровень 2") === true`));
  await evaluate(`document.querySelector("[data-reading-next]").click()`);
  const secondLevelOpened = await waitFor(() => evaluate(`document.querySelector("#readingLevelTitle")?.textContent?.trim() === "Проследи выполнение" && document.querySelector("#readingExerciseTitle")?.textContent?.trim() === "Скип в цикле"`), 3000);
  check("чтение кода: второй уровень открылся с первого задания", secondLevelOpened);
  await send("Page.reload", { ignoreCache: true });
  await waitFor(() => evaluate(`Boolean(document.querySelector(".page-reading .reading-level"))`), 10000);
  check("чтение кода: прогресс сохраняется после перезагрузки", await evaluate(`document.querySelector("#sideReading")?.textContent?.includes("3 из 12 заданий пройдено") === true && document.querySelector('[data-reading-level="meaning"]')?.classList.contains("is-done") && !document.querySelector('[data-reading-level="flow"]')?.disabled`));

  // 4. Наставник: живой запрос к встроенной бесплатной ИИ (или честный офлайн-фолбэк)
  await gotoHash("#/mentor");
  check("наставник: пустое состояние или история видны", await evaluate(`Boolean(document.querySelector(".chat-panel"))`));
  await evaluate(`(() => {
    const input = document.querySelector("#mentorInput");
    input.value = "Объясни HTTP 429 простыми словами и что делать в коде. Ответь кратко.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("[data-composer]").requestSubmit();
    return true;
  })()`);
  const chatDone = await waitFor(() => evaluate(`Boolean((document.querySelector(".msg-assistant-body") || document.querySelector(".chat-error")) && !document.querySelector(".typing-bubble"))`), 75000, 400);
  check("наставник: получил ответ или показал понятную ошибку", chatDone);
  const chatInfo = await evaluate(`(() => {
    const last = [...document.querySelectorAll(".msg-assistant")].filter((m) => m.querySelector(".msg-assistant-body")).at(-1);
    return {
      source: last?.querySelector(".source-tag")?.textContent?.trim() || null,
      notice: last?.querySelector(".msg-notice")?.textContent?.trim() || null,
      error: document.querySelector(".chat-error")?.textContent?.trim()?.slice(0, 240) || null,
      answer: last?.querySelector(".msg-assistant-body")?.textContent?.trim()?.slice(0, 180) || null,
      userMessages: document.querySelectorAll(".msg-user").length,
      badge: document.querySelector("#providerBadgeText")?.textContent?.trim() || null
    };
  })()`);
  console.log("CHAT_RESULT", JSON.stringify(chatInfo));
  check("наставник: есть содержательный ответ", Boolean(chatInfo.answer && chatInfo.answer.length > 20) || Boolean(chatInfo.error), JSON.stringify(chatInfo));

  // Ответ ИИ не должен перерисовывать чужой экран и стирать несохранённые правки.
  const assistantCount = await evaluate(`(async () => { const j = await (await fetch("/api/bootstrap")).json(); return j.data.state.mentor.messages.filter((m) => m.role === "assistant").length; })()`);
  await evaluate(`(() => {
    const input = document.querySelector("#mentorInput");
    input.value = "Назови один главный критерий готовности программы. Ответь одной фразой.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("[data-composer]").requestSubmit();
    return true;
  })()`);
  await evaluate(`location.hash = "#/settings"`);
  await waitFor(() => evaluate(`Boolean(document.querySelector(".page-settings"))`), 5000);
  await evaluate(`(() => { const i = document.querySelector('[data-setting="tokenRouterModel"]'); i.value = "MiniMax-Несохранённое"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  const lateReply = await waitFor(() => evaluate(`(async () => { const j = await (await fetch("/api/bootstrap")).json(); return j.data.state.mentor.messages.filter((m) => m.role === "assistant").length > ${assistantCount}; })()`), 75000, 500);
  await sleep(250);
  check("наставник: ответ получен после ухода на другой экран", lateReply);
  check("навигация во время ответа ИИ не сбрасывает несохранённые настройки", await evaluate(`location.hash === "#/settings" && document.querySelector('[data-setting="tokenRouterModel"]')?.value === "MiniMax-Несохранённое"`));

  await layoutReport("наставник 1366x900");
  await gotoHash("#/mentor");
  await screenshot("audit-mentor-1366");
  await setSize(390, 844);
  await layoutReport("наставник 390x844");
  check("наставник: у кнопки отправки есть доступное имя на мобильной ширине", await evaluate(`Boolean(document.querySelector("[data-send-mentor]")?.getAttribute("aria-label")?.trim())`));
  await setSize(1366, 900);

  // 5. Песочница: живой запрос к встроенной бесплатной ИИ
  await gotoHash("#/sandbox");
  check("песочница: форма и панель ответа на месте", await evaluate(`Boolean(document.querySelector("[data-sandbox-form]") && document.querySelector(".response-panel"))`));
  check("песочница: preview содержит POST и модель", await evaluate(`document.querySelector("[data-request-preview]").textContent.includes("POST https://oai.aihorde.net/v1/chat/completions") && document.querySelector("[data-request-preview]").textContent.includes("Apertus-v1.5-8B")`));
  await screenshot("audit-sandbox-empty-1366");
  await evaluate(`document.querySelector("[data-sandbox-form]").requestSubmit()`);
  const sandboxDone = await waitFor(() => evaluate(`Boolean(document.querySelector(".response-state.is-ok, .response-state.is-error"))`), 75000, 400);
  check("песочница: получила ответ или ошибку", sandboxDone);
  const pgInfo = await evaluate(`(() => {
    const state = document.querySelector(".response-state")?.textContent?.trim() || null;
    const answer = document.querySelector(".response-answer .rich-text")?.textContent?.trim()?.slice(0, 180) || null;
    const error = document.querySelector(".response-error")?.textContent?.trim()?.slice(0, 240) || null;
    return { state, answer, error };
  })()`);
  console.log("SANDBOX_RESULT", JSON.stringify(pgInfo));
  check("песочница: живой запрос к бесплатной ИИ вернул 200 OK", pgInfo.state === "200 OK", JSON.stringify(pgInfo));
  await layoutReport("песочница 1366x900");
  await screenshot("audit-sandbox-1366");
  await setSize(1024, 768);
  await layoutReport("песочница 1024x768");
  await setSize(390, 844);
  await layoutReport("песочница 390x844");
  await setSize(1366, 900);

  // 6. Настройки
  await gotoHash("#/settings");
  check("настройки: два источника ИИ", (await evaluate(`document.querySelectorAll(".provider-option").length`)) === 2);
  check("настройки: ключ не выводится в DOM", (await evaluate(`document.querySelector("#settingsKey").value`)) === "");
  check("настройки: есть предупреждение о хранении ключа", await evaluate(`document.body.textContent.includes("шифруется средствами Windows") || document.body.textContent.includes("только в памяти")`));
  await layoutReport("настройки 1366x900");
  await screenshot("audit-settings-1366");

  // 7. Настройки: проверка бесплатной ИИ, TokenRouter без ключа, сохранение и удаление ключа
  await evaluate(`(() => { const i = document.querySelector('[data-setting="tokenRouterModel"]'); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  const emptyModelOk = await waitFor(() => evaluate(`document.querySelector('[data-setting="tokenRouterModel"]')?.value?.length > 0 && !document.querySelector(".settings-test.is-error") && document.querySelector("#providerBadgeText")?.textContent?.includes("Бесплатная ИИ встроена")`), 6000);
  check("настройки: пустое поле модели не мешает сохранить бесплатную ИИ", emptyModelOk, await evaluate(`document.querySelector(".settings-test")?.textContent?.trim()?.slice(0, 180) || ""`));
  await evaluate(`document.querySelector("[data-test-ai]").click()`);
  const builtinTestOk = await waitFor(() => evaluate(`Boolean(document.querySelector(".settings-test.is-ok"))`), 60000, 400);
  check("настройки: проверка встроенной бесплатной ИИ проходит", builtinTestOk, await evaluate(`document.querySelector(".settings-test")?.textContent?.trim()?.slice(0, 220) || ""`));
  await screenshot("audit-settings-test-ok-1366");

  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="tokenrouter"]'); r.click(); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  const trNeedsKey = await waitFor(() => evaluate(`document.querySelector("#providerBadgeText")?.textContent?.includes("нужен ключ") === true`), 6000);
  check("настройки: TokenRouter без ключа честно помечен в шапке", trNeedsKey, await evaluate(`document.querySelector("#providerBadgeText")?.textContent?.trim() || ""`));
  await evaluate(`document.querySelector("[data-test-ai]").click()`);
  const trNoKeyError = await waitFor(() => evaluate(`Boolean(document.querySelector(".settings-test.is-error")) && /Ключ TokenRouter не сохранён/.test(document.querySelector(".settings-test")?.textContent || "")`), 8000);
  check("настройки: проверка TokenRouter без ключа даёт понятную ошибку", trNoKeyError, await evaluate(`document.querySelector(".settings-test")?.textContent?.trim()?.slice(0, 220) || ""`));
  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="builtin"]'); r.click(); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  const backToBuiltin = await waitFor(() => evaluate(`document.querySelector("#providerBadgeText")?.textContent?.includes("Бесплатная ИИ встроена") === true`), 6000);
  check("настройки: можно вернуться к бесплатной ИИ", backToBuiltin);

  const dummyKey = "sk-test-dummy-not-real-1234567890abcd";
  await evaluate(`(() => {
    const input = document.querySelector("#settingsKey");
    input.value = ${JSON.stringify(dummyKey)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("[data-settings-form]").requestSubmit();
    return true;
  })()`);
  const keySaved = await waitFor(() => evaluate(`Boolean(document.querySelector(".key-state.is-saved")) && document.querySelector("#settingsKey").value === ""`), 6000);
  check("настройки: ключ сохраняется и очищает поле ввода", keySaved);
  check("настройки: ключ не выводится в DOM после сохранения", await evaluate(`!document.body.innerHTML.includes(${JSON.stringify(dummyKey)}) && !document.body.textContent.includes(${JSON.stringify(dummyKey)})`));
  check("настройки: показывается только маска ключа", await evaluate(`document.querySelector(".key-state")?.textContent?.includes("••••abcd") === true`));

  await send("Page.reload", { ignoreCache: true });
  await waitFor(() => evaluate(`Boolean(document.querySelector(".page-settings"))`), 10000);
  await sleep(350);
  check("настройки: после перезагрузки ключ остаётся сохранённым, но скрытым", await evaluate(`Boolean(document.querySelector(".key-state.is-saved")) && document.querySelector("#settingsKey").value === "" && !document.body.innerHTML.includes(${JSON.stringify(dummyKey)})`));

  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="tokenrouter"]'); r.click(); return true; })()`);
  await evaluate(`document.querySelector("[data-test-ai]").click()`);
  const dummy401 = await waitFor(() => evaluate(`Boolean(document.querySelector(".settings-test.is-error")) && /401|не принят/i.test(document.querySelector(".settings-test")?.textContent || "")`), 45000, 400);
  check("настройки: неверный ключ TokenRouter даёт понятную ошибку 401", dummy401, await evaluate(`document.querySelector(".settings-test")?.textContent?.trim()?.slice(0, 240) || ""`));
  check("настройки: фиктивный ключ не попал в DOM", await evaluate(`!document.body.innerHTML.includes(${JSON.stringify(dummyKey)})`));

  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="builtin"]'); r.click(); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  await waitFor(() => evaluate(`document.querySelector("#providerBadgeText")?.textContent?.includes("Бесплатная ИИ встроена") === true`), 6000);
  await evaluate(`document.querySelector("[data-remove-key]").click()`);
  const dialogOpen = await waitFor(() => evaluate(`Boolean(document.querySelector("dialog.dialog[open]"))`), 3000);
  check("настройки: удаление ключа требует подтверждения", dialogOpen);
  await evaluate(`document.querySelector("[data-dialog-ok]").click()`);
  const keyRemoved = await waitFor(() => evaluate(`!document.querySelector(".key-state.is-saved") && document.querySelector(".key-state")?.textContent?.includes("не сохранён") === true`), 6000);
  check("настройки: подтверждённое удаление ключа работает", keyRemoved);
  await screenshot("audit-settings-final-1366");

  // Несохранённый ключ не должен «переезжать» в память интерфейса и возвращаться в поле после навигации.
  const unsavedKey = "sk-unsaved-should-not-persist-123456789";
  await evaluate(`(() => { const i = document.querySelector("#settingsKey"); i.value = ${JSON.stringify(unsavedKey)}; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await gotoHash("#/dashboard");
  await gotoHash("#/settings");
  check("настройки: несохранённый ключ не возвращается в поле после ухода с экрана", await evaluate(`document.querySelector("#settingsKey")?.value === "" && !document.body.innerHTML.includes(${JSON.stringify(unsavedKey)}) && !document.body.textContent.includes(${JSON.stringify(unsavedKey)})`));

  // 8. Песочница: TokenRouter без ключа не отправляет запрос и объясняет, что делать
  await gotoHash("#/sandbox");
  await evaluate(`document.querySelector('[data-pg-provider="tokenrouter"]').click()`);
  await waitFor(() => evaluate(`Boolean(document.querySelector("[data-sandbox-key]"))`), 3000);
  check("песочница: TokenRouter показывает поле ключа", await evaluate(`Boolean(document.querySelector("[data-sandbox-key]") && document.querySelector("#pgModel").value.length > 0)`));
  await evaluate(`document.querySelector("[data-sandbox-form]").requestSubmit()`);
  const sandboxNoKey = await waitFor(() => evaluate(`Boolean(document.querySelector(".form-error")) && /Ключ TokenRouter ещё не сохранён/.test(document.querySelector(".form-error")?.textContent || "")`), 4000);
  check("песочница: без ключа TokenRouter запрос не уходит и показана подсказка", sandboxNoKey);
  check("песочница: при отсутствии ключа ответ не подменяется", await evaluate(`Boolean(document.querySelector(".response-empty"))`));
  await evaluate(`document.querySelector('[data-pg-provider="builtin"]').click()`);
  await waitFor(() => evaluate(`Boolean(document.querySelector("[data-request-preview]")?.textContent.includes("oai.aihorde.net"))`), 3000);

  // 9. Переход из урока к наставнику привязывает контекст
  await gotoHash("#/learn/m5-l1");
  await evaluate(`document.querySelector("[data-ask-mentor]").click()`);
  const mentorFromLesson = await waitFor(() => evaluate(`location.hash === "#/mentor" && document.querySelector("#mentorContext")?.value === "m5-l1"`), 6000);
  check("урок → наставник: контекст урока привязан", mentorFromLesson);
  check("наставник: выбранный урок виден в списке контекста", await evaluate(`document.querySelector("#mentorContext")?.selectedOptions?.[0]?.textContent?.includes("Первый запрос к TokenRouter") === true`));

  // 10. Сброс прогресса и очистка истории через диалоги подтверждения
  await gotoHash("#/settings");
  await evaluate(`document.querySelector("[data-reset-settings-progress]").click()`);
  await waitFor(() => evaluate(`Boolean(document.querySelector("dialog.dialog[open]"))`), 3000);
  check("сброс прогресса: диалог предупреждает о необратимости", await evaluate(`document.querySelector("dialog.dialog")?.textContent?.includes("Отменить сброс нельзя") === true`));
  await evaluate(`document.querySelector("[data-dialog-cancel]").click()`);
  await sleep(250);
  check("сброс прогресса: отмена не меняет результат", await evaluate(`document.querySelector("#sideProgress strong")?.textContent?.trim() !== "0%"`));
  await evaluate(`document.querySelector("[data-reset-settings-progress]").click()`);
  await waitFor(() => evaluate(`Boolean(document.querySelector("dialog.dialog[open]"))`), 3000);
  await evaluate(`document.querySelector("[data-dialog-ok]").click()`);
  const resetDone = await waitFor(() => evaluate(`document.querySelector("#sideProgress strong")?.textContent?.trim() === "0%"`), 6000);
  check("сброс прогресса: подтверждение обнуляет маршрут", resetDone);
  await evaluate(`document.querySelector("[data-clear-settings-history]").click()`);
  await waitFor(() => evaluate(`Boolean(document.querySelector("dialog.dialog[open]"))`), 3000);
  await evaluate(`document.querySelector("[data-dialog-ok]").click()`);
  const historyCleared = await waitFor(() => evaluate(`document.querySelector("[data-clear-settings-history]")?.disabled === true`), 6000);
  check("очистка истории: подтверждение удаляет переписку", historyCleared);

  // 11. Итоговые проверки ошибок
  check("в консоли нет JS-ошибок", consoleErrors.length === 0 && pageErrors.length === 0, JSON.stringify({ consoleErrors, pageErrors }));
  check("нет неожиданных сетевых сбоев", failedRequests.length === 0, JSON.stringify(failedRequests.slice(0, 5)));

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(outDir, "ui-audit-report.json"), JSON.stringify({ when: new Date().toISOString(), results, chatInfo, pgInfo, consoleErrors, pageErrors, failedRequests }, null, 2));
  console.log(`\nUI_AUDIT: ${results.length - failed.length}/${results.length} passed`);
  process.exitCode = failed.length ? 1 : 0;
}

try {
  await main();
} catch (error) {
  console.error("UI_AUDIT_FAILED", error?.stack || error);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  if (process.platform === "win32") {
    try { spawnSync("taskkill", ["/PID", String(chrome.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
