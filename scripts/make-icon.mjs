import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const root = process.cwd();
const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const htmlPath = path.join(root, "branding", "icon.html");
const iconDir = path.join(root, "branding", "png");
fs.mkdirSync(iconDir, { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = [];
for (const size of sizes) {
  const out = path.join(iconDir, `icon-${size}.png`);
  if (fs.existsSync(out)) fs.rmSync(out);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vibelab-icon-"));
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    "--default-background-color=00000000",
    "--force-device-scale-factor=1",
    `--window-size=${size},${size}`,
    `--screenshot=${out}`,
    "file:///" + htmlPath.replace(/\\/g, "/")
  ];
  const run = spawnSync(chrome, args, { encoding: "utf8", windowsHide: true, timeout: 30000 });
  if (!fs.existsSync(out)) {
    console.error("Не удалось создать PNG", size, run.stderr || run.stdout || run.error?.message || "");
    process.exit(1);
  }
  pngs.push({ size, buffer: fs.readFileSync(out) });
  fs.rmSync(profile, { recursive: true, force: true });
}

// ICO с PNG-кадрами: современные Windows и NSIS поддерживают PNG внутри ICO.
const count = pngs.length;
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(count, 4);
const entries = [];
let offset = 6 + count * 16;
for (const { size, buffer } of pngs) {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(buffer.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += buffer.length;
}
const ico = Buffer.concat([header, ...entries, ...pngs.map((p) => p.buffer)]);
fs.writeFileSync(path.join(root, "branding", "icon.ico"), ico);
fs.copyFileSync(path.join(root, "branding", "icon.ico"), path.join(root, "app", "assets", "icon.ico"));
fs.copyFileSync(path.join(iconDir, "icon-256.png"), path.join(root, "app", "assets", "icon-256.png"));
console.log("icon.ico создан:", ico.length, "байт; PNG-кадров:", count);
