const ICONS = new Set([
  "house", "path", "chat-circle-dots", "terminal-window", "sliders-horizontal", "gear-six",
  "arrow-right", "arrow-left", "check", "lock-key", "play", "paper-plane-tilt", "key",
  "globe-hemisphere-east", "code", "bug", "flask", "sparkle", "copy", "trash", "plus", "x",
  "info", "warning-circle", "lightbulb", "caret-right", "caret-down", "caret-left", "circle",
  "check-circle", "arrow-counter-clockwise", "arrow-square-out", "eye", "eye-slash",
  "book-open-text", "brain", "shield-check", "rocket-launch", "cursor-click", "clipboard-text",
  "arrow-up-right", "dots-three", "stop-circle", "clock", "target", "seal-check", "plugs-connected"
]);

export function icon(name, className = "") {
  const safe = ICONS.has(name) ? name : "circle";
  return `<svg class="icon ${className}" aria-hidden="true"><use href="icons/sprite.svg#${safe}"></use></svg>`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderInline(value) {
  const raw = escapeHtml(value);
  const codes = [];
  let html = raw.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `@@VIBELAB_CODE_${codes.length - 1}@@`;
  });
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/@@VIBELAB_CODE_(\d+)@@/g, (_, index) => `<code>${codes[Number(index)]}</code>`);
  return html;
}

export function renderCodeBlock(code, lang = "", caption = "") {
  const label = lang ? escapeHtml(lang) : "код";
  return `
    <div class="code-block">
      ${caption ? `<div class="code-caption">${escapeHtml(caption)}</div>` : ""}
      <div class="code-block-head">
        <span class="code-lang">${label}</span>
        <button type="button" class="copy-btn" data-copy-code aria-label="Скопировать код">
          ${icon("copy")}<span>Копировать</span>
        </button>
      </div>
      <pre><code>${escapeHtml(code)}</code></pre>
    </div>`;
}

function renderParagraphs(text) {
  const lines = text.split("\n");
  const out = [];
  let paragraph = [];
  let listType = null;
  let listItems = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    out.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
    paragraph = [];
  }
  function flushList() {
    if (!listType || !listItems.length) return;
    out.push(`<${listType}>${listItems.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${listType}>`);
    listType = null;
    listItems = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      out.push(`<h4 class="rich-heading">${renderInline(heading[1])}</h4>`);
      continue;
    }
    const bullet = trimmed.match(/^[-*•]\s+(.+)$/);
    const numbered = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (bullet || numbered) {
      flushParagraph();
      const wanted = bullet ? "ul" : "ol";
      if (listType && listType !== wanted) flushList();
      listType = wanted;
      listItems.push((bullet || numbered)[1]);
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return out.join("");
}

export function renderRichText(text) {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  const parts = [];
  const fence = /```([a-zA-Z0-9_+#.-]*)[ \t]*\n?([\s\S]*?)```/g;
  let cursor = 0;
  let match;
  while ((match = fence.exec(source))) {
    const before = source.slice(cursor, match.index);
    if (before.trim()) parts.push(renderParagraphs(before.trim()));
    const lang = match[1] || "";
    const code = match[2].replace(/\n$/, "");
    parts.push(renderCodeBlock(code, lang));
    cursor = match.index + match[0].length;
  }
  const tail = source.slice(cursor);
  if (tail.trim()) {
    // Незакрытый блок кода не ломает экран: показываем его как обычный текст.
    parts.push(renderParagraphs(tail.trim()));
  }
  return `<div class="rich-text">${parts.join("")}</div>`;
}

export function renderBlock(block) {
  if (!block || typeof block !== "object") return "";
  if (block.type === "lead") return `<p class="lesson-lead">${renderInline(block.text)}</p>`;
  if (block.type === "p") return `<p>${renderInline(block.text)}</p>`;
  if (block.type === "list") {
    return `<ul class="content-list">${block.items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`;
  }
  if (block.type === "steps") {
    return `<ol class="step-list">${block.items
      .map(
        (item, index) => `
          <li>
            <span class="step-num" aria-hidden="true">${index + 1}</span>
            <div class="step-copy"><strong>${renderInline(item.title)}</strong><p>${renderInline(item.text)}</p></div>
          </li>`
      )
      .join("")}</ol>`;
  }
  if (block.type === "callout") {
    const tone = ["warning", "tip", "insight"].includes(block.tone) ? block.tone : "tip";
    const iconName = tone === "warning" ? "warning-circle" : tone === "insight" ? "sparkle" : "lightbulb";
    return `
      <aside class="callout callout-${tone}">
        <span class="callout-icon">${icon(iconName)}</span>
        <div>
          <strong class="callout-title">${renderInline(block.title)}</strong>
          <p>${renderInline(block.text)}</p>
        </div>
      </aside>`;
  }
  if (block.type === "code") return renderCodeBlock(block.code, block.lang || "", block.caption || "");
  if (block.type === "compare") {
    const renderSide = (side, tone) => `
      <div class="compare-side compare-${tone}">
        <div class="compare-title">${renderInline(side.title)}</div>
        <ul>${side.items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>
      </div>`;
    return `<div class="compare-grid">${renderSide(block.left, "bad")}${renderSide(block.right, "good")}</div>`;
  }
  return "";
}

export function formatTime(iso) {
  try {
    return new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function sourceLabel(source) {
  if (source === "builtin") return "Бесплатная ИИ";
  if (source === "tokenrouter") return "TokenRouter";
  if (source === "offline") return "Офлайн-наставник";
  return "ИИ";
}

export function sourceIcon(source) {
  if (source === "tokenrouter") return "globe-hemisphere-east";
  if (source === "offline") return "book-open-text";
  return "sparkle";
}

export function toast(message, tone = "info") {
  const root = document.getElementById("toastRoot");
  if (!root) return;
  const item = document.createElement("div");
  item.className = `toast toast-${tone}`;
  const iconName = tone === "error" ? "warning-circle" : tone === "success" ? "check-circle" : "info";
  item.innerHTML = `${icon(iconName)}<span></span>`;
  item.querySelector("span").textContent = message;
  root.appendChild(item);
  setTimeout(() => item.classList.add("toast-leave"), 3800);
  setTimeout(() => item.remove(), 4200);
}

export function confirmDialog({
  title = "Подтвердите действие",
  body = "",
  confirmLabel = "Подтвердить",
  cancelLabel = "Отмена",
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const root = document.getElementById("modalRoot");
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <dialog class="dialog" aria-labelledby="dialogTitle">
        <div class="dialog-mark ${danger ? "dialog-mark-danger" : ""}">${icon(danger ? "warning-circle" : "info")}</div>
        <h2 id="dialogTitle">${escapeHtml(title)}</h2>
        <p>${escapeHtml(body)}</p>
        <div class="dialog-actions">
          <button type="button" class="btn btn-ghost" data-dialog-cancel>${escapeHtml(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? "btn-danger-solid" : "btn-primary"}" data-dialog-ok>${escapeHtml(confirmLabel)}</button>
        </div>
      </dialog>`;
    const dialog = wrapper.firstElementChild;
    root.appendChild(dialog);
    let settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    }
    dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => finish(false));
    dialog.querySelector("[data-dialog-ok]").addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) finish(false);
    });
    dialog.showModal();
    dialog.querySelector("[data-dialog-cancel]").focus();
  });
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Ниже — запасной способ для окружений без Clipboard API.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
