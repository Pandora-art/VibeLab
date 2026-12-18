"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function makeTempDir(prefix = "vibelab-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows иногда держит файл ещё несколько миллисекунд после закрытия.
  }
}

class TestCipher {
  constructor() {
    this.available = true;
  }
  encrypt(plain) {
    return Buffer.from("test-encrypted:" + plain, "utf8").toString("base64");
  }
  decrypt(blob) {
    const text = Buffer.from(blob, "base64").toString("utf8");
    if (!text.startsWith("test-encrypted:")) throw new Error("bad blob");
    return text.slice("test-encrypted:".length);
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function completion(text, usage = null) {
  return {
    id: "test-completion",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    ...(usage ? { usage } : {})
  };
}

module.exports = {
  makeTempDir,
  removeDir,
  TestCipher,
  jsonResponse,
  completion
};
