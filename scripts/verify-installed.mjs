/*
 * Приёмочная проверка установленного/портативного VibeLab через CDP.
 * Запуск: node scripts/verify-installed.mjs "<path-to-VibeLab.exe>" [--reset-data]
 * Проверяет реальный Electron: окно, бесплатную ИИ, квиз, сохранение ключа
 * через DPAPI, расшифровку после перезапуска и сохранность прогресса.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const exePath = process.argv[2];
if (!exePath || !fs.existsSync(exePath)) {
  console.error("Usage: node scripts/verify-installed.mjs <path-to-VibeLab.exe> [--reset-data]");
  process.exit(2);
}
const resetData = process.argv.includes("--reset-data");
const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const dataDir = path.join(appData, "VibeLab");
const outDir = path.resolve("output");
fs.mkdirSync(outDir, { recursive: true });
let port = 9545;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;
const report = { exePath, startedAt: new Date().toISOString(), checks: [], details: {} };

function check(name, condition, details = "") {
  report.checks.push({ name, ok: Boolean(condition), details: String(details).slice(0, 500) });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${details ? " — " + String(details).slice(0, 260) : ""}`);
}

function stopApp() {
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${exePath.replace(/'/g, "''")}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true });
}

async function launch() {
  const child = spawn(exePath, [`--remote-debugging-port=${port}`], {
    detached: true,
    stdio: "ignore",
    cwd: path.dirname(exePath),
    env: cleanEnv,
    windowsHide: false
  });
  child.unref();
  let target = null;
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((item) => item.type === "page" && !item.url.startsWith("devtools:"));
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      // Приложение ещё запускается.
    }
  }
  if (!target) throw new Error("Electron CDP target did not appear; startup.log: " + readStartupLog());
  return target;
}

function readStartupLog() {
  try { return fs.readFileSync(path.join(dataDir, "startup.log"), "utf8").slice(-900); } catch { return "no startup.log"; }
}

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const errors = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || "exception");
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") errors.push(message.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
    return result.result?.value;
  };
  return { ws, send, evaluate, errors };
}

async function waitFor(evaluate, expression, timeoutMs = 8000, step = 200) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (await evaluate(expression)) return true; } catch {}
    await sleep(step);
  }
  return false;
}

async function main() {
  stopApp();
  await sleep(700);
  if (resetData) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    console.log("DATA_RESET", dataDir);
  }
  let session = await (async () => {
    const target = await launch();
    return connect(target);
  })();
  let { evaluate } = session;
  check("Electron: окно VibeLab открылось", await waitFor(evaluate, `Boolean(document.querySelector(".page-dashboard"))`, 12000));
  report.details.title = await evaluate("document.title");
  check("Electron: заголовок окна — VibeLab", /VibeLab/.test(report.details.title || ""), report.details.title);
  check("Electron: интерфейс загружен локальным сервером", await evaluate(`location.origin.startsWith("http://127.0.0.1:")`));
  check("Electron: в шапке встроенная бесплатная ИИ", await evaluate(`document.querySelector("#providerBadgeText")?.textContent?.includes("Бесплатная ИИ встроена") === true`));

  // 1. Живой ответ бесплатной ИИ
  await evaluate(`location.hash = "#/mentor"`);
  await waitFor(evaluate, `Boolean(document.querySelector(".page-mentor"))`, 5000);
  await evaluate(`(() => { const i = document.querySelector("#mentorInput"); i.value = "Что такое HTTP 429? Ответь одним коротким предложением."; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-composer]").requestSubmit(); return true; })()`);
  const aiDone = await waitFor(evaluate, `Boolean((document.querySelector(".msg-assistant-body") || document.querySelector(".chat-error")) && !document.querySelector(".typing-bubble"))`, 75000, 400);
  check("Electron: наставник получил ответ бесплатной ИИ", aiDone);
  report.details.ai = await evaluate(`(() => { const m = [...document.querySelectorAll(".msg-assistant")].filter((x) => x.querySelector(".msg-assistant-body")).at(-1); return { source: m?.querySelector(".source-tag")?.textContent?.trim() || null, answer: m?.querySelector(".msg-assistant-body")?.textContent?.trim()?.slice(0, 200) || null, error: document.querySelector(".chat-error")?.textContent?.trim()?.slice(0, 200) || null }; })()`);
  check("Electron: бесплатная ИИ вернула содержательный ответ", Boolean(report.details.ai.answer && report.details.ai.answer.length > 20), JSON.stringify(report.details.ai));

  // 2. Квиз и сохранение прогресса
  await evaluate(`location.hash = "#/learn/m1-l1"`);
  await waitFor(evaluate, `Boolean(document.querySelector(".page-lesson")) && Boolean(document.querySelector("[data-quiz-submit]"))`, 5000);
  await evaluate(`(() => { const i = document.querySelector('[data-quiz-option][value="2"]'); i.click(); document.querySelector("[data-quiz-submit]").click(); return true; })()`);
  const lessonDone = await waitFor(evaluate, `Boolean(document.querySelector(".lesson-done-chip")) && Boolean(document.querySelector(".quiz-result.is-correct"))`, 8000);
  check("Electron: верный ответ завершает урок", lessonDone);
  const progressText = await evaluate(`document.querySelector("#sideProgress")?.textContent?.replace(/\\s+/g, " ").trim()`);
  check("Electron: прогресс отображается в сайдбаре", /1 из 18/.test(progressText || ""), progressText);

  // 3. Ключ: сохранение через DPAPI, отсутствие открытого ключа в файлах и DOM
  const dummyKey = "sk-installed-test-not-real-1234567890abcd";
  await evaluate(`location.hash = "#/settings"`);
  await waitFor(evaluate, `Boolean(document.querySelector(".page-settings")) && Boolean(document.querySelector("#settingsKey"))`, 5000);
  await evaluate(`(() => { const i = document.querySelector("#settingsKey"); i.value = ${JSON.stringify(dummyKey)}; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  const keySaved = await waitFor(evaluate, `Boolean(document.querySelector(".key-state.is-saved")) && document.querySelector("#settingsKey").value === ""`, 8000);
  check("Electron: ключ сохранён средствами Windows и поле очищено", keySaved);
  check("Electron: ключ не выводится в DOM", await evaluate(`!document.body.innerHTML.includes(${JSON.stringify(dummyKey)}) && !document.body.textContent.includes(${JSON.stringify(dummyKey)})`));
  const stateFile = path.join(dataDir, "state.json");
  const secretsFile = path.join(dataDir, "secrets.json");
  const stateRaw = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, "utf8") : "";
  const secretsRaw = fs.existsSync(secretsFile) ? fs.readFileSync(secretsFile, "utf8") : "";
  report.details.files = { stateFile, secretsFile, secretsPresent: fs.existsSync(secretsFile), secretsHasBlob: false };
  check("Electron: state.json создан и не содержит ключа", stateRaw.length > 20 && !stateRaw.includes(dummyKey));
  check("Electron: secrets.json создан и не содержит открытого ключа", secretsRaw.length > 20 && !secretsRaw.includes(dummyKey));
  try {
    const parsed = JSON.parse(secretsRaw);
    report.details.files.secretsHasBlob = Boolean(parsed?.keys?.tokenrouter?.blob);
    report.details.files.hint = parsed?.keys?.tokenrouter?.hint || "";
  } catch {}
  check("Electron: в secrets.json лежит зашифрованный blob и маска", report.details.files.secretsHasBlob && report.details.files.hint === "abcd", JSON.stringify({ hasBlob: report.details.files.secretsHasBlob, hint: report.details.files.hint }));
  check("Electron: DPAPI доступен (secureStorageAvailable)", await evaluate(`(async () => { const r = await fetch("/api/bootstrap"); const j = await r.json(); return j.data.storage.secureStorageAvailable === true; })()`));
  try {
    const shot = await session.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(outDir, "installed-settings.png"), Buffer.from(shot.data, "base64"));
  } catch {}
  session.ws.close();

  // 4. Перезапуск процесса: прогресс и ключ должны сохраниться
  stopApp();
  await sleep(1300);
  // После остановки Chromium тот же debug-порт может быть ещё занят: берём следующий.
  port += 1;
  session = await (async () => { const target = await launch(); return connect(target); })();
  evaluate = session.evaluate;
  check("Электрон: окно открылось после перезапуска", await waitFor(evaluate, `Boolean(document.querySelector(".page-dashboard"))`, 12000));
  const progressAfterRestart = await evaluate(`document.querySelector("#sideProgress")?.textContent?.replace(/\\s+/g, " ").trim()`);
  check("Electron: прогресс сохранился после перезапуска", /1 из 18/.test(progressAfterRestart || ""), progressAfterRestart);
  await evaluate(`location.hash = "#/settings"`);
  await waitFor(evaluate, `Boolean(document.querySelector(".page-settings")) && Boolean(document.querySelector(".key-state"))`, 6000);
  check("Electron: ключ виден после перезапуска только как сохранённая маска", await evaluate(`document.querySelector(".key-state.is-saved")?.textContent?.includes("••••abcd") === true && document.querySelector("#settingsKey").value === ""`));
  // Проверка расшифровки: тестовый запрос с заведомо неверным ключом должен получить 401 от TokenRouter,
  // а не KEY_DECRYPT_FAILED. Это доказывает, что DPAPI успешно расшифровал blob после перезапуска.
  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="tokenrouter"]'); r.click(); document.querySelector("[data-test-ai]").click(); return true; })()`);
  const tokenRouterTested = await waitFor(evaluate, `Boolean(document.querySelector(".settings-test.is-error")) && /401|не принят/i.test(document.querySelector(".settings-test")?.textContent || "")`, 45000, 400);
  const testText = await evaluate(`document.querySelector(".settings-test")?.textContent?.replace(/\\s+/g, " ").trim()?.slice(0, 320) || ""`);
  check("Electron: после перезапуска DPAPI расшифровал ключ (TokenRouter ответил 401 на тестовый ключ)", tokenRouterTested, testText);

  // 5. Убираем тестовый ключ и возвращаем бесплатный источник
  await evaluate(`(() => { const r = document.querySelector('input[name="aiProvider"][value="builtin"]'); r.click(); document.querySelector("[data-settings-form]").requestSubmit(); return true; })()`);
  await waitFor(evaluate, `document.querySelector("#providerBadgeText")?.textContent?.includes("Бесплатная ИИ встроена") === true`, 6000);
  await evaluate(`document.querySelector("[data-remove-key]").click()`);
  await waitFor(evaluate, `Boolean(document.querySelector("dialog.dialog[open]"))`, 3000);
  await evaluate(`document.querySelector("[data-dialog-ok]").click()`);
  const keyRemoved = await waitFor(evaluate, `!document.querySelector(".key-state.is-saved") && document.querySelector(".key-state")?.textContent?.includes("не сохранён") === true`, 6000);
  check("Electron: тестовый ключ удалён через подтверждение", keyRemoved);
  const secretsAfter = fs.existsSync(secretsFile) ? fs.readFileSync(secretsFile, "utf8") : "";
  check("Electron: после удаления в secrets.json нет blob ключа", !/"blob"/.test(secretsAfter));

  check("Electron: в консоли страницы нет JS-ошибок", session.errors.length === 0, JSON.stringify(session.errors.slice(0, 3)));
  report.finishedAt = new Date().toISOString();
  report.ok = report.checks.every((item) => item.ok);
  report.startupLogTail = readStartupLog();
  fs.writeFileSync(path.join(outDir, "installed-verification.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  session.ws.close();
  console.log(`\nINSTALLED_VERIFY: ${report.checks.filter((c) => c.ok).length}/${report.checks.length} passed`);
  if (!report.ok) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error("INSTALLED_VERIFY_FAILED", error?.stack || error);
  report.error = String(error?.stack || error);
  report.ok = false;
  fs.writeFileSync(path.join(outDir, "installed-verification.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  process.exitCode = 1;
} finally {
  try { stopApp(); } catch {}
}
