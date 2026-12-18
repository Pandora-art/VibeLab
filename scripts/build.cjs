"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
const unpacked = path.join(dist, "win-unpacked");
const version = "1.3.0";
const runtime = process.env.VIBELAB_ELECTRON_RUNTIME || path.join(root, ".runtime", "electron-win-x64");
const runtimeExeName = ["electron.exe", "MigraFort.exe", "VibeLab.exe"].find((name) => fs.existsSync(path.join(runtime, name)));
const runtimeExe = runtimeExeName ? path.join(runtime, runtimeExeName) : path.join(runtime, "electron.exe");
const rcedit = path.join(root, "scripts", "tools", "rcedit-x64.exe");
const ico = path.join(root, "branding", "icon.ico");
const nsis = "C:\\Program Files (x86)\\NSIS\\makensis.exe";
const sevenZip = "C:\\Program Files\\7-Zip\\7z.exe";
const installer = path.join(dist, `VibeLab-Setup-${version}.exe`);
const zip = path.join(dist, `VibeLab-Portable-${version}.zip`);
const asarModule = path.join(root, ".buildtools", "node_modules", "@electron", "asar");

// Явный allowlist Electron runtime. Всё остальное (старые exe, README МиграФорт,
// тестовые файлы, чужие скрипты) в сборку не попадает.
const RUNTIME_FILES = new Set([
  "LICENSE",
  "LICENSES.chromium.html",
  "icudtl.dat",
  "version",
  "vk_swiftshader_icd.json"
]);
const RUNTIME_EXTENSIONS = new Set([".dll", ".pak", ".bin", ".dat"]);

function isRuntimeFile(name) {
  return RUNTIME_FILES.has(name) || RUNTIME_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
    throw new Error(`${path.basename(command)} завершился с кодом ${result.status}\n${details.slice(0, 4000)}`);
  }
  return result;
}

function copyRuntime() {
  if (!fs.existsSync(runtimeExe)) {
    throw new Error(`Electron runtime не найден: ${runtimeExe}. Укажите VIBELAB_ELECTRON_RUNTIME.`);
  }
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(unpacked, { recursive: true });
  for (const entry of fs.readdirSync(runtime)) {
    if (entry.startsWith("._") || entry === "resources") continue;
    if (["electron.exe", "MigraFort.exe", "VibeLab.exe"].includes(entry)) continue;
    const source = path.join(runtime, entry);
    if (entry === "locales" && fs.statSync(source).isDirectory()) {
      fs.cpSync(source, path.join(unpacked, entry), { recursive: true });
      continue;
    }
    if (!fs.statSync(source).isFile() || !isRuntimeFile(entry)) {
      console.warn("Пропущен посторонний файл runtime:", entry);
      continue;
    }
    fs.copyFileSync(source, path.join(unpacked, entry));
  }
  fs.copyFileSync(runtimeExe, path.join(unpacked, "VibeLab.exe"));
  const extraExes = fs.readdirSync(unpacked).filter((name) => name.toLowerCase().endsWith(".exe") && name !== "VibeLab.exe");
  if (extraExes.length > 0) throw new Error("В сборку попали посторонние exe: " + extraExes.join(", "));
  console.log("Runtime скопирован:", unpacked);
}

async function copyApplication() {
  const resources = path.join(unpacked, "resources");
  const staging = path.join(root, ".buildtools", "app-stage");
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  const runtimePackage = {
    name: "vibelab",
    productName: "VibeLab",
    version,
    private: true,
    description: "VibeLab — локальный практикум вайбкодинга и API TokenRouter",
    main: "app/main.cjs",
    author: "VibeLab"
  };
  fs.writeFileSync(path.join(staging, "package.json"), JSON.stringify(runtimePackage, null, 2) + "\n", "utf8");
  fs.cpSync(path.join(root, "app"), path.join(staging, "app"), { recursive: true });
  fs.cpSync(path.join(root, "licenses"), path.join(staging, "licenses"), { recursive: true });
  for (const file of ["README.md", "ARCHITECTURE.md", "THIRD-PARTY-NOTICES.md"]) {
    fs.copyFileSync(path.join(root, file), path.join(unpacked, file));
    fs.copyFileSync(path.join(root, file), path.join(staging, file));
  }
  if (!fs.existsSync(asarModule)) {
    throw new Error("Не найден @electron/asar в .buildtools. Установите инструменты сборки: cd .buildtools и pnpm install --ignore-scripts");
  }
  // Сборка может запускаться через Node внутри Electron (ELECTRON_RUN_AS_NODE=1),
  // поэтому отключаем перехват .asar в fs на время упаковки.
  process.noAsar = true;
  const asar = require(asarModule);
  fs.mkdirSync(resources, { recursive: true });
  await asar.createPackage(staging, path.join(resources, "app.asar"));
  fs.rmSync(staging, { recursive: true, force: true });
  console.log("Приложение и лицензии упакованы в resources/app.asar");
}

function brandExecutable() {
  const exe = path.join(unpacked, "VibeLab.exe");
  if (!fs.existsSync(rcedit)) {
    console.warn("rcedit не найден, метаданные EXE не изменены");
    return;
  }
  run(rcedit, [
    exe,
    "--set-icon", ico,
    "--set-file-version", version,
    "--set-product-version", version,
    "--set-version-string", "ProductName", "VibeLab",
    "--set-version-string", "FileDescription", "VibeLab — практикум вайбкодинга и API TokenRouter",
    "--set-version-string", "CompanyName", "VibeLab",
    "--set-version-string", "LegalCopyright", "(c) 2026 VibeLab",
    "--set-version-string", "OriginalFilename", "VibeLab.exe",
    "--set-version-string", "InternalName", "VibeLab"
  ]);
  console.log("Иконка и версия VibeLab.exe обновлены через rcedit");
}

async function buildInstaller() {
  if (!fs.existsSync(nsis)) {
    console.warn("makensis не найден, установщик не собран");
    return;
  }
  const source = fs.readFileSync(path.join(root, "packaging", "installer.nsi"), "utf8");
  const tempNsi = path.join(root, "packaging", ".build-installer.nsi");
  fs.writeFileSync(tempNsi, "\uFEFF" + source, "utf8");
  try {
    // Windows Defender может сканировать свежесозданный app.asar и на секунды
    // блокировать его чтение. Даём сканеру паузу и повторяем компиляцию при гонке.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    let lastResult = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      lastResult = spawnSync(nsis, ["/V2", tempNsi], {
        cwd: path.join(root, "packaging"),
        encoding: "utf8",
        windowsHide: true,
        timeout: 300000
      });
      if (lastResult.status === 0) break;
      const details = [lastResult.stdout, lastResult.stderr].filter(Boolean).join("\n").trim();
      console.warn(`makensis: попытка ${attempt} не удалась (код ${lastResult.status}). ${details.slice(0, 600)}`);
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    if (!lastResult || lastResult.status !== 0) {
      const details = [lastResult?.stdout, lastResult?.stderr].filter(Boolean).join("\n").trim();
      throw new Error(`makensis не смог собрать установщик после 3 попыток\n${details.slice(0, 2000)}`);
    }
  } finally {
    try { fs.unlinkSync(tempNsi); } catch { /* антивирус может держать файл ещё секунду */ }
  }
  if (!fs.existsSync(installer)) throw new Error("NSIS завершился без создания установщика");
  console.log("Установщик собран:", installer);
}

function buildPortableZip() {
  if (!fs.existsSync(sevenZip)) {
    console.warn("7z не найден, портативный ZIP не собран");
    return;
  }
  run(sevenZip, ["a", "-tzip", "-mx=3", "-mmt=on", zip, "."], { cwd: unpacked, timeout: 300000 });
  if (!fs.existsSync(zip)) throw new Error("ZIP не создан");
  console.log("Портативный архив собран:", zip);
}

async function main() {
  const started = Date.now();
  copyRuntime();
  await copyApplication();
  brandExecutable();
  await buildInstaller();
  buildPortableZip();
  const report = {
    version,
    builtAt: new Date().toISOString(),
    runtimeSource: runtime,
    artifacts: {}
  };
  for (const file of [installer, zip]) {
    if (fs.existsSync(file)) report.artifacts[path.basename(file)] = { bytes: fs.statSync(file).size };
  }
  fs.writeFileSync(path.join(dist, "build-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log("\nСборка завершена за " + seconds + " с");
  console.log("Артефакты:");
  for (const file of [installer, zip]) {
    if (fs.existsSync(file)) console.log(" -", file, "(" + (fs.statSync(file).size / 1024 / 1024).toFixed(1) + " МБ)");
  }
}

main().catch((error) => {
  console.error("BUILD FAILED:", error?.stack || error);
  process.exit(1);
});
