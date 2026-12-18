"use strict";

const path = require("node:path");
const os = require("node:os");
const { createApp } = require("./server.cjs");

function readArg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

async function main() {
  const port = Number(readArg("--port", "0"));
  const dataDir = path.resolve(readArg("--data-dir", process.env.VIBELAB_DATA_DIR || path.join(os.tmpdir(), "vibelab-dev-data")));
  const app = createApp({ dataDir, cipher: null });
  const info = await app.listen(Number.isFinite(port) ? port : 0, "127.0.0.1");
  process.stdout.write(`VibeLab dev server: ${info.url}\n`);
  process.stdout.write(`Data directory: ${dataDir}\n`);
  process.stdout.write("Режим предпросмотра: ключ TokenRouter хранится только в памяти до закрытия процесса.\n");
  const shutdown = async () => {
    try { await app.close(); } finally { process.exit(0); }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  process.stderr.write(`VibeLab dev server failed: ${error?.message || error}\n`);
  process.exit(1);
});
