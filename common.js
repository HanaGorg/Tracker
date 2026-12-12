// common.js: small helpers used by several parts of the app.

// ---------- Error bar ----------
// Phones have no developer tools, so if something in the code fails,
// show what failed in a red bar at the bottom (tap it to close).
// This file loads first, so it also catches problems in the files after it.
function showErrorBar(text) {
  let bar = document.getElementById("error-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "error-bar";
    bar.addEventListener("click", () => bar.remove());
    document.body.append(bar);
  }
  bar.textContent = `Something went wrong: ${text} (tap to close)`;
}
window.addEventListener("error", (e) => {
  const file = (e.filename || "").split("/").pop();
  showErrorBar(`${e.message}${file ? ` [${file}:${e.lineno}]` : ""}`);
});
window.addEventListener("unhandledrejection", (e) => {
  showErrorBar(String((e.reason && e.reason.message) || e.reason));
});

// ---------- "×" in text boxes ----------
// Every text box gets a small × on the right while it has text; tapping it empties the box.
// Boxes added later (pop-ups, editing a task) get one automatically.

const CLEARABLE = 'input[type="text"], input[type="search"]';

function addClearButton(input) {
  if (input.dataset.clearable) return;
  input.dataset.clearable = "1";
  if (!input.placeholder) input.placeholder = " "; // lets the CSS hide the × while the box is empty
  const hadFocus = document.activeElement === input;
  const wrap = document.createElement("span");
  wrap.className = "clear-wrap";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "clear-x";
  button.tabIndex = -1;
  button.setAttribute("aria-label", "Clear");
  button.textContent = "×";
  button.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the keyboard open
  button.addEventListener("click", () => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true })); // e.g. the search updates the list
    input.focus();
  });
  input.parentNode.insertBefore(wrap, input);
  wrap.append(input, button);
  if (hadFocus) input.focus();
}

function addClearButtons(root) {
  if (root.matches && root.matches(CLEARABLE)) addClearButton(root);
  if (root.querySelectorAll) root.querySelectorAll(CLEARABLE).forEach(addClearButton);
}

addClearButtons(document);
new MutationObserver((changes) => {
  for (const change of changes) {
    for (const node of change.addedNodes) if (node.nodeType === 1) addClearButtons(node);
  }
}).observe(document.body, { childList: true, subtree: true });

// ---------- Dates and ids ----------

// Today's date as text, like "2026-12-03".
// We use text because it is easy to save and easy to compare.
function todayString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0"); // months start at 0 in JS, so +1
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// "2026-12-06" -> "06.12.2026" (dates are saved as "YYYY-MM-DD" and only shown this way)
function formatDate(s) {
  if (!s) return "";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

// "2026-12-06" plus 3 days -> "2026-12-09"
function addDays(s, n) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// Day of the week: 0 = Sunday, 1 = Monday, … 6 = Saturday.
function weekdayOf(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// How many days a month has (month 1-12).
function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Make an element in one line: el("button", { class: "x", onclick: f }, "Text")
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "class") e.className = value;
    else if (name.startsWith("on")) e.addEventListener(name.slice(2), value);
    else if (name in e) e[name] = value;
    else e.setAttribute(name, value);
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) e.append(child);
  }
  return e;
}

// How many days from date A to date B (both "YYYY-MM-DD").
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / msPerDay);
}

// A unique id, so we can tell items with the same name apart.
function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- Swipe left to reveal buttons ----------

let openRow = null; // the row that is currently slid open (only one at a time)

function closeOpenRow() {
  if (openRow) openRow.style.transform = "";
  openRow = null;
}

// Touching anywhere outside the open row slides it back closed.
document.addEventListener("pointerdown", (e) => {
  if (openRow && !openRow.parentElement.contains(e.target)) closeOpenRow();
});

// Put buttons behind `row` and let the row be dragged left to show them.
// `actions` is a list like: [{ label: "Edit", className: "swipe-edit", onClick: ... }, ...]
// Step 1: slide the row left. Step 2: tap a button. No pop-up needed.
// `onTap` (optional): what a plain tap on the row does (e.g. open a film's details).
function makeSwipeable(li, row, actions, onTap) {
  const width = 80 * actions.length; // each button is 80px wide

  const box = document.createElement("div");
  box.className = "swipe-actions";
  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = action.className;
    button.textContent = action.label;
    button.addEventListener("click", () => {
      closeOpenRow();
      action.onClick();
    });
    box.append(button);
  }
  li.append(box, row); // the row comes second, so it is drawn on top of the buttons

  let startX, startY, startOffset, offset = 0;
  let tracking = false; // finger is down on this row
  let dragging = false; // finger is moving sideways
  let moved = false;    // a drag happened, so the click that follows should be ignored

  row.addEventListener("pointerdown", (e) => {
    if (row.classList.contains("editing")) return; // no sliding while typing
    tracking = true;
    dragging = false;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startOffset = openRow === row ? -width : 0;
  });

  row.addEventListener("pointermove", (e) => {
    if (!tracking) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8) return;                                  // too small to tell yet
      if (Math.abs(dy) > Math.abs(dx)) { tracking = false; return; } // it's a scroll, not a swipe
      dragging = true;
      moved = true;
      row.classList.add("dragging");
      row.setPointerCapture(e.pointerId); // keep getting moves even if the finger leaves the row
      if (openRow && openRow !== row) closeOpenRow();
    }
    offset = Math.min(0, Math.max(-width, startOffset + dx));
    row.style.transform = `translateX(${offset}px)`;
  });

  function endDrag() {
    if (!tracking) return;
    tracking = false;
    if (!dragging) return;
    dragging = false;
    row.classList.remove("dragging");
    // Let go past halfway: snap open. Otherwise: snap closed.
    if (offset < -width / 2) {
      row.style.transform = `translateX(${-width}px)`;
      openRow = row;
    } else {
      row.style.transform = "";
      if (openRow === row) openRow = null;
    }
  }
  row.addEventListener("pointerup", endDrag);
  row.addEventListener("pointercancel", endDrag);

  // A swipe must not also tick a checkbox. And tapping an open row just closes it.
  row.addEventListener("click", (e) => {
    if (moved || openRow === row) {
      e.preventDefault();
      e.stopPropagation();
      if (!moved) closeOpenRow();
      moved = false;
    } else if (onTap) {
      onTap();
    }
  }, true); // "true" = catch the click before the checkbox gets it
}

// ---------- API keys ----------
// Saved only on this device, under their own name (not part of backups).

const KEYS_STORAGE = "myTrackerApiKeys";

function loadApiKeys() {
  try {
    return JSON.parse(localStorage.getItem(KEYS_STORAGE)) || {};
  } catch (e) {
    return {};
  }
}

function saveApiKeys(keys) {
  localStorage.setItem(KEYS_STORAGE, JSON.stringify(keys));
}

// Ask TMDB for something, e.g. tmdbFetch("/search/movie", { query: "Avengers" }).
// TMDB offers two kinds of key; this works with either:
//  - the short "API Key"                -> sent in the address
//  - the long "API Read Access Token"   -> sent in a header (it starts with "eyJ")
function tmdbFetch(path, params = {}) {
  const key = (loadApiKeys().tmdb || "").trim();
  const url = new URL("https://api.themoviedb.org/3" + path);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers = {};
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  else url.searchParams.set("api_key", key);
  return fetch(url, { headers });
}
