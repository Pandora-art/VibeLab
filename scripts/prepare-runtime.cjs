"use strict";

/**
 * Скачивает официальный Electron runtime для Windows x64 в .runtime/electron-win-x64.
 * Нужен только для локальной сборки установщика; запуск из исходников через Node
 * (npm run start:web) и тесты его не требуют.
 */

const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const electronVersion = process.env.ELECTRON_VERSION || "45.5.0";
const dest = path.join(root, ".runtime", "electron-win-x64");
const marker = path.join(dest, "electron.exe");
const force = process.argv.includes("--force");

async function main() {
  if (!force && fs.existsSync(marker) && fs.existsSync(path.join(dest, "version"))) {
    const current = fs.readFileSync(path.join(dest, "version"), "utf8").trim();
    if (current === electronVersion) {
      console.log("Electron runtime уже подготовлен:", dest);
      return;
    }
  }
  const downloadDir = path.join(root, ".runtime", "download");
  fs.mkdirSync(downloadDir, { recursive: true });
  const archive = path.join(downloadDir, `electron-v${electronVersion}-win32-x64.zip`);
  const url = `https://github.com/electron/electron/releases/download/v${electronVersion}/electron-v${electronVersion}-win32-x64.zip`;
  if (force || !fs.existsSync(archive) || fs.statSync(archive).size < 10 * 1024 * 1024) {
    console.log("Скачиваю официальный Electron", electronVersion, "…");
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body) throw new Error(`Не удалось скачать Electron: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(archive));
  }
  console.log("Распаковываю runtime…");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  const extracted = spawnSync(tar, ["-xf", archive, "-C", dest], { stdio: "inherit", windowsHide: true });
  if (extracted.error) throw extracted.error;
  if (extracted.status !== 0) throw new Error(`tar.exe завершился с кодом ${extracted.status}. Распакуйте ${archive} вручную в ${dest}.`);
  if (!fs.existsSync(marker)) throw new Error(`В ${dest} не найден electron.exe.`);
  console.log("Electron runtime готов:", dest);
}

main().catch((error) => {
  console.error("PREPARE_RUNTIME FAILED:", error.message || error);
  process.exit(1);
});
