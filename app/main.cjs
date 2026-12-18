"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, Menu, dialog, safeStorage, shell } = require("electron");
const { createApp } = require("./server/server.cjs");
const { rotateLogIfNeeded } = require("./server/util.cjs");

const APP_NAME = "VibeLab";
const WINDOW_TITLE = "VibeLab — практикум вайбкодинга";

let startupLogFile = null;
try {
  const startupDir = path.join(app.getPath("appData"), APP_NAME);
  fs.mkdirSync(startupDir, { recursive: true });
  startupLogFile = path.join(startupDir, "startup.log");
} catch {
  startupLogFile = null;
}
function trace(message) {
  if (!startupLogFile) return;
  try {
    fs.appendFileSync(startupLogFile, `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch {
    // Диагностический лог не должен мешать запуску.
  }
}
rotateLogIfNeeded(startupLogFile);
process.on("uncaughtException", (error) => {
  trace(`uncaughtException: ${error?.stack || error}`);
});
process.on("unhandledRejection", (error) => {
  trace(`unhandledRejection: ${error?.stack || error}`);
});
trace("main.cjs loaded");

app.setName(APP_NAME);
app.setAppUserModelId("ru.vibelab.desktop");
try {
  const appDataDir = path.join(app.getPath("appData"), APP_NAME);
  fs.mkdirSync(appDataDir, { recursive: true });
  app.setPath("userData", appDataDir);
} catch {
  // Путь по умолчанию останется, даже если папку не удалось переопределить.
}

const gotLock = app.requestSingleInstanceLock();
trace(`singleInstanceLock=${gotLock}`);
if (!gotLock) {
  app.quit();
} else {
  let win = null;
  let appServer = null;
  let closing = false;
  let serverClosed = false;

  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", (event) => {
    if (!appServer || serverClosed || closing) return;
    event.preventDefault();
    closing = true;
    Promise.resolve()
      .then(() => appServer.close())
      .catch(() => {})
      .finally(() => {
        serverClosed = true;
        app.quit();
      });
  });

  app.whenReady().then(async () => {
    trace("app ready");
    try {
      Menu.setApplicationMenu(null);
      const dataDir = app.getPath("userData");
      const encryptionAvailable = (() => {
        try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
      })();
      const cipher = {
        available: encryptionAvailable,
        encrypt(plain) {
          if (!encryptionAvailable) throw new Error("safeStorage unavailable");
          return safeStorage.encryptString(plain).toString("base64");
        },
        decrypt(blob) {
          if (!encryptionAvailable) throw new Error("safeStorage unavailable");
          return safeStorage.decryptString(Buffer.from(blob, "base64"));
        }
      };

      appServer = createApp({ dataDir, cipher });
      trace("server created");
      const info = await appServer.listen(0, "127.0.0.1");
      trace(`server listening on ${info.port}`);

      win = new BrowserWindow({
        width: 1320,
        height: 860,
        minWidth: 1000,
        minHeight: 680,
        show: false,
        title: WINDOW_TITLE,
        backgroundColor: "#f3f5f0",
        icon: path.join(__dirname, "assets", "icon.ico"),
        autoHideMenuBar: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          spellcheck: false,
          devTools: process.env.VIBELAB_DEVTOOLS === "1" || !app.isPackaged
        }
      });
      trace("window created");

      const allowedOrigin = `http://127.0.0.1:${info.port}`;
      win.webContents.setWindowOpenHandler(({ url }) => {
        try {
          const parsed = new URL(url);
          if (parsed.protocol === "https:") shell.openExternal(url).catch(() => {});
        } catch {
          // Некорректные ссылки не открываем.
        }
        return { action: "deny" };
      });
      win.webContents.on("will-navigate", (event, url) => {
        if (url !== allowedOrigin + "/" && !url.startsWith(allowedOrigin + "/?")) {
          event.preventDefault();
        }
      });
      win.webContents.on("will-attach-webview", (event) => event.preventDefault());

      win.once("ready-to-show", () => {
        if (!win) return;
        win.show();
      });
      win.on("closed", () => {
        win = null;
      });
      await win.loadURL(info.url);
      trace("window loaded");
      if (process.env.VIBELAB_DEVTOOLS === "1" && !app.isPackaged) {
        win.webContents.openDevTools({ mode: "detach" });
      }
    } catch (error) {
      trace(`startup failed: ${error?.stack || error}`);
      try {
        dialog.showErrorBox(
          "VibeLab не удалось запустить",
          `Локальное ядро приложения не стартовало.\n\n${error?.message || "Неизвестная ошибка"}\n\nПопробуйте перезапустить VibeLab.`
        );
      } catch {
        // Если диалог недоступен, завершаем процесс без показа окна.
      }
      app.quit();
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && appServer) {
      app.quit();
      app.relaunch();
    }
  });
}
