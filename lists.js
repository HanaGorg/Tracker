// lists.js: the list pages (Films, Series; Anime and Games later).
//
// Everything here works for ANY list. What is special about one list
// (where to search, which details to show, which filters, extra fields)
// lives in its own small file (films.js, series.js, …), which adds itself to LIST_CONFIGS.
//
// Optional extras a list's config can provide (Series uses them):
//   defaultSort      default sort per tab: { later: {key, dir}, mine: {key, dir} }
//   sortValue        compute a sort value that isn't simply item[key]
//   rowTags          small tags on a row, e.g. "New"
//   afterAddLater    something to ask after adding to Watch/Play later (Games: do you own it?)
//   rowRight         something at the right end of a row (Games: the price)
//   initMine         set up an entry that is added straight to My list
//   mergeFresh       how newly downloaded info is merged in (e.g. to notice status changes)
//   modalExtras      extra fields in the rating pop-up (e.g. My status, Progress, season ratings)
//   detailExtras     extra parts at the end of the details (e.g. Seasons)
//   needsRefresh     which entries the daily update should refresh
//   checkButton      a "check for updates" button in My list: { label, which }
//   fetchMany        update many entries in one request (Anime): ids -> Map(id -> fresh info)
//
// `doneAction` and `dateFields` can also be functions of the entry,
// when entries of one list behave differently (Anime: films vs. series).

const LIST_CONFIGS = {};
const QUICK_ANSWERS = ["Fantastic", "Good", "Okay", "So-so", "Atrocious", "Boring"];
const PREFS_KEY = "myTrackerListPrefs";

// What is on screen right now.
const current = {
  key: null,        // "films", "series", …
  config: null,     // that list's settings (from films.js, …)
  items: [],        // all entries of this list (both tabs)
  tab: "later",     // "later" (Watch later) or "mine" (My list)
  search: "",       // text in the search bar
  expandedId: null, // the entry whose details are open
  ui: null,         // buttons we update when the list changes
  loadToken: 0      // protects against switching lists while one is still loading
};
const filtersByList = {}; // chosen filters, kept per list while the app is open

// ---------- Small helpers ----------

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

// 8 -> "8", 7.5 -> "7.5", 7.83 -> "7.8"
function formatRating(r) {
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

// "2026-12-06" -> "6 Dec 2026"
function formatDate(s) {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// "2018-04-25" -> "April 2018"
function formatMonthYear(s) {
  if (!s) return "";
  const [y, m] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US",
    { month: "long", year: "numeric", timeZone: "UTC" });
}

// 149 -> "2h 29m"
function formatRuntime(minutes) {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

// "2018-04-25" -> 2018
function yearOf(s) {
  return s ? parseInt(s.slice(0, 4), 10) || null : null;
}

// A time (Date.now() number) -> that day as "YYYY-MM-DD" (local time)
function dayOf(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// A field's values as a list, whether it holds a list ("genres") or one value ("showStatus").
function valuesOf(item, key) {
  const v = item[key];
  if (Array.isArray(v)) return v;
  return v === null || v === undefined || v === "" ? [] : [v];
}

// Long lists show the first 2, then "+N more" (tap to see all, "Show less" to fold back).
function collapsibleList(values) {
  const span = el("span");
  function show(all) {
    const visible = all || values.length <= 2 ? values : values.slice(0, 2);
    span.replaceChildren(visible.join(", "));
    if (values.length > 2) {
      span.append(" ", el("button", {
        type: "button", class: "link-btn",
        onclick: () => show(!all)
      }, all ? "Show less" : `+${values.length - 2} more`));
    }
  }
  show(false);
  return span;
}

// ---------- Pieces used in pop-ups ----------

// 10 stars: tap the left half of a star for x.5, the right half for a whole number,
// or slide your finger. Returns { node, get(), set(value) }.
function makeStarPicker(initial, size = "") {
  let value = initial || 0;
  const fill = el("div", { class: "stars-fill" }, "★★★★★★★★★★");
  const stars = el("div", { class: "stars " + size }, el("div", { class: "stars-base" }, "★★★★★★★★★★"), fill);
  const text = el("span", { class: "rating-text" });
  const listeners = [];
  function show() {
    fill.style.width = value * 10 + "%";
    text.textContent = `${formatRating(value)} / 10`;
    listeners.forEach((f) => f(value));
  }
  function setFromPointer(e) {
    const rect = stars.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    value = Math.max(0.5, Math.ceil((x / rect.width) * 20) / 2);
    show();
  }
  let pressing = false;
  stars.addEventListener("pointerdown", (e) => {
    pressing = true;
    stars.setPointerCapture(e.pointerId);
    setFromPointer(e);
  });
  stars.addEventListener("pointermove", (e) => { if (pressing) setFromPointer(e); });
  stars.addEventListener("pointerup", () => { pressing = false; });
  stars.addEventListener("pointercancel", () => { pressing = false; });
  const clear = el("button", { type: "button", class: "link-btn", onclick: () => { value = 0; show(); } }, "Clear");
  show();
  return {
    node: el("div", { class: "stars-row" }, stars, text, clear),
    get: () => value,
    set: (v) => { value = v; show(); },
    onChange: (f) => listeners.push(f)
  };
}

// Review box with quick answers. The quick answers are visible only while the box is empty
// or holds just a quick answer; tapping one puts that word in (replacing the previous one).
// As soon as you write your own text they disappear, so a long review can't be erased by accident.
// Returns { nodes, get() }.
function makeReviewInput(initial, placeholder = "My review…") {
  const review = el("textarea", { rows: 4, placeholder });
  review.value = initial || "";
  const chipButtons = QUICK_ANSWERS.map((word) =>
    el("button", {
      type: "button", class: "chip",
      onclick: () => { review.value = word; update(); }
    }, word));
  const chips = el("div", { class: "chips" }, ...chipButtons);
  function update() {
    const text = review.value.trim();
    chips.hidden = text !== "" && !QUICK_ANSWERS.includes(text);
    for (const b of chipButtons) b.classList.toggle("active", b.textContent === text);
  }
  review.addEventListener("input", update);
  update();
  return { nodes: [chips, review], get: () => review.value.trim() };
}

// A row of buttons where exactly one is chosen (e.g. Watch later | My list).
// If `onChange` returns false, the choice is cancelled and the previous one stays.
function segmented(options, chosen, onChange) {
  const box = el("div", { class: "segmented" });
  let selected = chosen;
  const buttons = options.map((option) => el("button", {
    type: "button", class: "seg",
    onclick: () => {
      if (option.value === selected) return;
      if (onChange(option.value) === false) return;
      selected = option.value;
      paint();
    }
  }, option.label));
  function paint() {
    buttons.forEach((b, i) => b.classList.toggle("active", options[i].value === selected));
  }
  box.append(...buttons);
  paint();
  return box;
}

// ---------- Remembered choices per list (tab, and a sort for each tab) ----------

function readAllPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) { return {}; }
}

function getPrefs(key) {
  const saved = readAllPrefs()[key] || {};
  const defaults = (LIST_CONFIGS[key] && LIST_CONFIGS[key].defaultSort) || {};
  const fallback = { key: "listedAt", dir: "desc" };
  const savedSort = saved.sort || {};
  return {
    tab: saved.tab || "later",
    sort: {
      later: Object.assign({}, fallback, defaults.later, savedSort.later),
      mine: Object.assign({}, fallback, defaults.mine, savedSort.mine)
    }
  };
}

function savePrefs(key, changes) {
  const all = readAllPrefs();
  all[key] = Object.assign(getPrefs(key), changes);
  localStorage.setItem(PREFS_KEY, JSON.stringify(all));
}

function currentSort() {
  return getPrefs(current.key).sort[current.tab];
}

function setSort(changes) {
  const prefs = getPrefs(current.key);
  Object.assign(prefs.sort[current.tab], changes);
  savePrefs(current.key, { sort: prefs.sort });
  refreshItems();
}

function getFilters() {
  if (!filtersByList[current.key]) filtersByList[current.key] = {};
  return filtersByList[current.key];
}

// ---------- Getting newer info from the internet ----------

// Merge downloaded info into an entry. Returns true if anything changed.
function applyFresh(c, item, fresh) {
  const before = JSON.stringify(item);
  if (c.mergeFresh) c.mergeFresh(item, fresh);
  else Object.assign(item, fresh);
  return JSON.stringify(item) !== before;
}

// Refresh several entries. `onProgress(done, total)` is optional.
// Returns how many changed, or null if the internet was lost on the way.
async function refreshMany(c, items, onProgress) {
  let changed = 0;

  // Lists that can update many entries in one request (Anime): 25 at a time.
  if (c.fetchMany) {
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      if (onProgress) onProgress(Math.min(i + 25, items.length), items.length);
      let freshById;
      try {
        freshById = await c.fetchMany(chunk.map((item) => item.id));
      } catch (e) {
        // Lost internet, or the daily update failed: stop, and try again next time.
        if (!navigator.onLine || !onProgress) return null;
        continue;
      }
      for (const item of chunk) {
        const fresh = freshById.get(item.id);
        if (fresh && applyFresh(c, item, fresh)) {
          await dbPut(c.store, item);
          changed++;
        }
      }
    }
    return changed;
  }

  // Otherwise: one entry at a time.
  for (let i = 0; i < items.length; i++) {
    if (onProgress) onProgress(i + 1, items.length);
    let fresh;
    try {
      fresh = await c.fetchDetails(items[i].id);
    } catch (e) {
      if (!navigator.onLine) return null; // lost internet
      continue;                           // a problem with this one entry: skip it
    }
    if (applyFresh(c, items[i], fresh)) {
      await dbPut(c.store, items[i]);
      changed++;
    }
  }
  return changed;
}

// Once a day per list: refresh entries that can still change (e.g. series still airing),
// so sorting, tags and filters use current info. Runs in the background.
async function dailyRefresh(c, items) {
  if (!c.needsRefresh || c.needsKey() || !navigator.onLine) return;
  const stampKey = "myTrackerRefreshed-" + c.store;
  if (localStorage.getItem(stampKey) === todayString()) return;
  const changed = await refreshMany(c, items.filter(c.needsRefresh));
  if (changed === null) return; // try again next time
  localStorage.setItem(stampKey, todayString());
  if (changed && current.config === c) refreshItems();
}

// The "check for updates" button in My list (e.g. ended & canceled shows).
async function runCheckButton() {
  const c = current.config;
  const button = current.ui.checkBtn;
  if (c.needsKey()) { alert(c.needsKey()); return; }
  if (!navigator.onLine) { alert("No internet connection."); return; }
  const targets = current.items.filter((i) => i.list === "mine" && c.checkButton.which(i));
  if (!targets.length) { button.textContent = "Nothing to check"; return; }
  button.disabled = true;
  const changed = await refreshMany(c, targets, (done, total) => {
    button.textContent = `Checking ${done} of ${total}…`;
  });
  button.disabled = false;
  button.textContent = changed === null ? "Lost internet. Try again"
    : changed ? `${changed} updated` : "All up to date";
  if (changed && current.config === c) refreshItems();
}

// ---------- Opening a list ----------

async function openList(key) {
  const body = document.getElementById("list-body");
  current.key = key;
  current.config = LIST_CONFIGS[key] || null;
  current.items = [];
  current.search = "";
  current.expandedId = null;

  if (!current.config) {
    current.ui = null;
    body.replaceChildren(el("p", { class: "hint" }, "This list is coming in the next stages."));
    return;
  }

  const token = ++current.loadToken;
  current.tab = getPrefs(key).tab;
  buildListPage(body);

  const items = await dbGetAll(current.config.store);
  if (token !== current.loadToken) return; // you switched to another list meanwhile
  current.items = items;
  refreshItems();
  dailyRefresh(current.config, items); // quietly bring entries up to date (at most once a day)
}

// Reload the open list (e.g. after importing a backup).
function reloadCurrentList() {
  if (current.key) openList(current.key);
}

// The parts of the page that stay put: tabs, search bar, sort, filter.
// (Built once, so the search bar keeps its text and the keyboard while you type.)
function buildListPage(body) {
  const c = current.config;

  const laterTab = el("button", { type: "button", class: "sub-tab", onclick: () => switchTab("later") });
  const mineTab = el("button", { type: "button", class: "sub-tab", onclick: () => switchTab("mine") });

  const search = el("input", {
    type: "search", placeholder: `Search my ${c.plural}…`, autocomplete: "off",
    oninput: (e) => { current.search = e.target.value; refreshItems(); }
  });
  const addBtn = el("button", { type: "button", onclick: openAddModal }, "+ Add");

  const sortSelect = el("select", {
    class: "sort-select",
    onchange: (e) => setSort({ key: e.target.value })
  }, ...c.sorts.map((s) => el("option", { value: s.key }, "Sort: " + s.label)));

  const dirBtn = el("button", {
    type: "button", class: "secondary sort-dir", "aria-label": "Sort direction",
    onclick: () => setSort({ dir: currentSort().dir === "desc" ? "asc" : "desc" })
  });
  const filterBtn = el("button", { type: "button", class: "secondary", onclick: openFilterModal });

  // Optional "check for updates" button (My list only).
  const checkBtn = c.checkButton
    ? el("button", { type: "button", class: "secondary check-btn", onclick: runCheckButton }, c.checkButton.label)
    : null;

  body.replaceChildren(...[
    el("div", { class: "sub-tabs" }, laterTab, mineTab),
    el("div", { class: "toolbar" }, search, addBtn),
    el("div", { class: "toolbar" }, sortSelect, dirBtn, filterBtn),
    checkBtn,
    el("ul", { id: "items" })
  ].filter(Boolean)); // leave out the check button if this list has none (otherwise "null" shows up)
  current.ui = { laterTab, mineTab, sortSelect, dirBtn, filterBtn, checkBtn };
}

function switchTab(tab) {
  current.tab = tab;
  current.expandedId = null;
  savePrefs(current.key, { tab });
  refreshItems();
}

// ---------- Search, filter, sort ----------

function matchesSearch(item) {
  const q = current.search.trim().toLowerCase();
  if (!q) return true;
  return (item.title || "").toLowerCase().includes(q) ||
         (item.originalTitle || "").toLowerCase().includes(q);
}

// A filter's values for one entry: worked out by the list (e.g. Games: Owned) or simply saved.
function filterValues(item, f) {
  return f.values ? f.values(item) : valuesOf(item, f.key);
}

// Different filters must ALL match; choices inside one filter match ANY.
function matchesFilters(item) {
  const filters = getFilters();
  for (const f of current.config.filters) {
    const chosen = filters[f.key];
    if (f.type === "min") {
      if (chosen > 0 && !(item[f.key] > chosen)) return false;
    } else if (chosen && chosen.size) {
      if (!filterValues(item, f).some((v) => chosen.has(v))) return false;
    }
  }
  return true;
}

function activeFilterCount() {
  const filters = getFilters();
  let n = 0;
  for (const f of current.config.filters) {
    const chosen = filters[f.key];
    if (f.type === "min" ? chosen > 0 : chosen && chosen.size) n++;
  }
  return n;
}

// Entries without a value (e.g. no year) always go to the end.
function sortItems(items, sort, c) {
  const valueOf = (item) => (c.sortValue ? c.sortValue(item, sort.key) : item[sort.key]);
  const dir = sort.dir === "desc" ? -1 : 1;
  const isEmpty = (v) => v === null || v === undefined || v === "";
  items.sort((a, b) => {
    const x = valueOf(a), y = valueOf(b);
    if (isEmpty(x) || isEmpty(y)) return isEmpty(x) === isEmpty(y) ? 0 : isEmpty(x) ? 1 : -1;
    if (typeof x === "string") return x.localeCompare(y) * dir;
    return (x - y) * dir;
  });
}

// ---------- Drawing the entries ----------

function refreshItems() {
  const c = current.config;
  const ui = current.ui;
  if (!c || !ui) return;
  const sort = currentSort();

  const later = current.items.filter((i) => i.list === "later");
  const mine = current.items.filter((i) => i.list === "mine");
  ui.laterTab.textContent = `${c.laterLabel} (${later.length})`;
  ui.mineTab.textContent = `My list (${mine.length})`;
  ui.laterTab.classList.toggle("active", current.tab === "later");
  ui.mineTab.classList.toggle("active", current.tab === "mine");
  ui.sortSelect.value = sort.key;
  ui.dirBtn.textContent = sort.dir === "desc" ? "↓" : "↑";
  const n = activeFilterCount();
  ui.filterBtn.textContent = n ? `Filter (${n})` : "Filter";
  if (ui.checkBtn) ui.checkBtn.hidden = current.tab !== "mine";

  const inTab = current.tab === "later" ? later : mine;
  const shown = inTab.filter(matchesSearch).filter(matchesFilters);
  sortItems(shown, sort, c);

  const ul = document.getElementById("items");
  ul.replaceChildren();
  openRow = null;
  if (shown.length === 0) {
    ul.append(el("li", { class: "empty" },
      inTab.length ? `No ${c.plural} match.` : "Nothing here yet. Tap + Add."));
    return;
  }
  for (const item of shown) {
    ul.append(buildItemRow(item));
    if (item.id === current.expandedId) ul.append(buildDetails(item));
  }
}

// One entry: "Title (Year)", any tags ("New"), and my rating on the right (My list only).
function buildItemRow(item) {
  const c = current.config;
  const li = el("li");
  const row = el("div", { class: "row item-row" },
    el("span", { class: "title" }, item.title + (item.year ? ` (${item.year})` : "")));
  for (const tag of c.rowTags ? c.rowTags(item) : []) {
    row.append(el("span", { class: "tag " + (tag.className || "") }, tag.text));
  }
  const right = c.rowRight ? c.rowRight(item) : null;
  if (right) row.append(right);
  if (item.list === "mine") {
    row.append(el("span", { class: "my-rating" }, "★ " + formatRating(item.myRating || 0)));
  }

  const doneLabel = typeof c.doneAction === "function" ? c.doneAction(item) : c.doneAction;
  const actions = item.list === "later"
    ? [
        { label: doneLabel, className: "swipe-done", onClick: () => openRatingModal(item, { mode: "done" }) },
        { label: "Delete", className: "swipe-delete", onClick: () => deleteItem(item) }
      ]
    : [
        { label: "Edit", className: "swipe-edit", onClick: () => openRatingModal(item, { mode: "edit" }) },
        { label: "Delete", className: "swipe-delete", onClick: () => deleteItem(item) }
      ];

  // Tap: open this entry's details (and close any other).
  // Opening also counts as "seen", so tags like "New" disappear.
  makeSwipeable(li, row, actions, async () => {
    const opening = current.expandedId !== item.id;
    current.expandedId = opening ? item.id : null;
    if (opening) {
      item.seenAt = Date.now();
      await saveItem(c, item);
    }
    refreshItems();
    if (opening) refreshDetails(item);
  });
  return li;
}

// The opened details of one entry.
function buildDetails(item) {
  const c = current.config;
  const li = el("li", { class: "details" });
  if (item.poster) {
    li.append(el("img", { class: "poster", src: c.posterUrl(item.poster), alt: "", loading: "lazy" }));
  }

  // What the list's own buttons inside the details (like +1) use to save a change.
  const ctx = {
    save: async () => {
      item.updatedAt = Date.now();
      await saveItem(c, item);
      refreshItems();
    }
  };

  const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

  // Info from the internet: small grey label, value below.
  const dl = el("dl");
  for (const [label, value, ddClass] of c.detailRows(item)) {
    if (isEmpty(value)) continue;
    dl.append(el("dt", {}, label), el("dd", { class: ddClass || "" }, Array.isArray(value) ? collapsibleList(value) : value));
  }
  dl.append(el("dt", {}, "Added"), el("dd", {}, formatDate(item.addedDate)));
  li.append(dl);

  // Your own part (My list only): "**My status:** Ongoing" on one line.
  if (item.list === "mine") {
    const mineBox = el("div", { class: "my-rows" });
    for (const [label, value, rowClass] of c.myRows(item, ctx)) {
      if (isEmpty(value)) continue;
      mineBox.append(el("div", { class: "my-row " + (rowClass || "") }, el("strong", {}, label + ": "), value));
    }
    li.append(mineBox);
  }

  if (item.synopsis) li.append(el("p", { class: "synopsis" }, item.synopsis));
  if (c.detailExtras) li.append(...c.detailExtras(item));

  const links = el("div", { class: "details-links" });
  for (const [label, href] of c.links(item)) {
    links.append(el("a", { href, target: "_blank", rel: "noopener" }, label));
  }
  li.append(links);
  return li;
}

// When details are opened: quietly get the newest info and save it if anything changed.
// Offline (or no key): the saved info is shown, nothing else happens.
async function refreshDetails(item) {
  const c = current.config;
  if (c.needsKey() || !navigator.onLine) return;
  let fresh;
  try {
    fresh = await c.fetchDetails(item.id);
  } catch (e) {
    return;
  }
  if (!applyFresh(c, item, fresh)) return; // nothing new
  await dbPut(c.store, item);
  if (current.config === c) refreshItems();
}

// ---------- Saving and deleting ----------

async function saveItem(c, item) {
  await dbPut(c.store, item);
  if (current.config !== c) return; // you switched lists meanwhile
  const i = current.items.findIndex((x) => x.id === item.id);
  if (i >= 0) current.items[i] = item;
  else current.items.push(item);
}

async function deleteItem(item) {
  const c = current.config;
  await dbDelete(c.store, item.id);
  current.items = current.items.filter((x) => x.id !== item.id);
  if (current.expandedId === item.id) current.expandedId = null;
  refreshItems();
}

// ---------- Pop-ups ----------

// A pop-up sheet. Tapping the dark area outside it closes it (same as Cancel).
function openModal(...children) {
  const box = el("div", { class: "modal" }, ...children);
  const backdrop = el("div", { class: "modal-backdrop" }, box);
  document.body.append(backdrop);
  document.body.classList.add("modal-open");
  function close() {
    backdrop.remove();
    if (!document.querySelector(".modal-backdrop")) document.body.classList.remove("modal-open");
  }
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  return { box, close };
}

// "+ Add": search online, pick one, choose Watch later / My list.
function openAddModal() {
  const c = current.config;
  let selected = null;
  let target = "later";

  const input = el("input", { type: "search", placeholder: `${c.singular[0].toUpperCase() + c.singular.slice(1)} name…`, autocomplete: "off" });
  const form = el("form", { class: "search-form" }, input, el("button", { type: "submit" }, "Search"));
  const message = el("p", { class: "hint" }, c.needsKey() || "");
  const results = el("ul", { class: "results" });
  const targetSwitch = segmented(
    [{ value: "later", label: c.laterLabel }, { value: "mine", label: "My list" }],
    "later", (v) => { target = v; });

  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const addBtn = el("button", { type: "button", disabled: true }, "Add");

  const modal = openModal(
    el("h2", {}, `Add ${c.singular}`),
    form, message, results,
    el("div", { class: "modal-footer" }, targetSwitch, el("div", { class: "buttons" }, cancelBtn, addBtn))
  );
  cancelBtn.addEventListener("click", modal.close);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    if (c.needsKey()) { message.textContent = c.needsKey(); return; }
    input.blur(); // hide the keyboard so the results are visible
    message.textContent = "Searching…";
    results.replaceChildren();
    selected = null;
    addBtn.disabled = true;

    let found;
    try {
      found = await c.search(query);
    } catch (err) {
      message.textContent = err.message;
      return;
    }
    message.textContent = found.length ? "Tap the right one:" : "Nothing found. Try another spelling.";

    for (const r of found) {
      const existing = current.items.find((i) => i.id === r.id);
      const li = el("li", { class: "result" + (existing ? " taken" : "") },
        r.thumb ? el("img", { src: r.thumb, alt: "", loading: "lazy" }) : el("div", { class: "no-thumb" }));
      const text = el("div", { class: "result-text" },
        el("strong", {}, r.title + (r.year ? ` (${r.year})` : "")));
      if (r.subtitle) text.append(el("div", { class: "hint" }, r.subtitle));
      if (existing) {
        text.append(el("div", { class: "taken-note" },
          `Already in ${existing.list === "later" ? c.laterLabel : "My list"}`));
      } else {
        if (r.overview) text.append(el("div", { class: "overview" }, r.overview));
        li.addEventListener("click", () => {
          for (const other of results.children) other.classList.remove("selected");
          li.classList.add("selected");
          selected = r;
          addBtn.disabled = false;
        });
      }
      li.append(text);
      results.append(li);
    }
  });

  addBtn.addEventListener("click", async () => {
    if (!selected) return;
    addBtn.disabled = true;
    addBtn.textContent = "Adding…";
    let item;
    try {
      item = await addEntry(c, selected.id, target);
    } catch (err) {
      message.textContent = err.message;
      addBtn.disabled = false;
      addBtn.textContent = "Add";
      return;
    }
    modal.close();
    if (current.config === c) {
      current.tab = target; // show the tab it was added to
      savePrefs(current.key, { tab: target });
      refreshItems();
    }
    if (target === "mine") openRatingModal(item, { mode: "new", config: c });
    else if (c.afterAddLater) c.afterAddLater(item);
  });

  input.focus();
}

// Download an entry's details and save it to Watch later ("later") or My list ("mine").
async function addEntry(c, id, target) {
  const details = await c.fetchDetails(id);
  const now = Date.now();
  const item = Object.assign({}, details, {
    id,
    list: target,
    listedAt: now,             // when it entered its current list (for "Date added" sorting)
    updatedAt: now,            // when you last changed it (for "Last updated" sorting)
    addedDate: todayString(),  // when it was first added to the app
    myRating: 0,
    review: ""
  });
  if (target === "mine" && c.initMine) c.initMine(item);
  await saveItem(c, item);
  return item;
}

// Small "Add to…" pop-up for something you already see (e.g. in an anime's Franchise section).
// Watch later: added, and you stay where you are. My list: the rating pop-up opens.
function openQuickAddModal(c, id, title) {
  let target = "later";
  const message = el("p", { class: "hint" });
  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const addBtn = el("button", { type: "button" }, "Add");
  const modal = openModal(
    el("h2", {}, `Add “${title}”`),
    message,
    segmented([{ value: "later", label: c.laterLabel }, { value: "mine", label: "My list" }], "later", (v) => { target = v; }),
    el("div", { class: "buttons" }, cancelBtn, addBtn)
  );
  cancelBtn.addEventListener("click", modal.close);
  addBtn.addEventListener("click", async () => {
    addBtn.disabled = true;
    addBtn.textContent = "Adding…";
    let item;
    try {
      item = await addEntry(c, id, target);
    } catch (err) {
      message.textContent = err.message;
      addBtn.disabled = false;
      addBtn.textContent = "Add";
      return;
    }
    modal.close();
    refreshItems(); // the details stay open; the button now says "In My list" / "In Watch later"
    if (target === "mine") openRatingModal(item, { mode: "new", config: c });
    else if (c.afterAddLater) c.afterAddLater(item);
  });
}

// Rating pop-up. `mode`:
//   "done" = Watched/Start from Watch later (moves it to My list)
//   "new"  = right after adding straight to My list
//   "edit" = Edit in My list
function openRatingModal(item, { mode = "edit", config = current.config } = {}) {
  const c = config;
  const stars = makeStarPicker(item.myRating);
  const review = makeReviewInput(item.review);

  // Dates (e.g. "Watched on", or "Started on" + "Finished on"), each with an on/off switch.
  // `max`: the picker doesn't offer days after today.
  const fields = typeof c.dateFields === "function" ? c.dateFields(item) : c.dateFields;
  const dates = fields.map((field) => {
    const on = el("input", { type: "checkbox" });
    on.checked = field.defaultOn(mode, item);
    const input = el("input", { type: "date", value: item[field.key] || todayString(), max: todayString() });
    const labelText = el("span", {}, " " + field.label);
    const sync = () => { input.disabled = !on.checked; };
    on.addEventListener("change", sync);
    sync();
    return { field, on, input, labelText, row: el("div", { class: "date-row" }, el("label", {}, on, labelText), input) };
  });

  // The list's own extra fields (e.g. My status, Progress and season ratings for Series).
  const extras = c.modalExtras ? c.modalExtras(item, mode, { stars, dates }) : null;

  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const saveBtn = el("button", { type: "button" }, "Save");

  const modal = openModal(
    el("h2", {}, item.title),
    ...(extras && extras.top ? extras.top : []),
    stars.node,
    ...(extras && extras.afterStars ? extras.afterStars : []),
    ...review.nodes,
    ...(extras && extras.nodes ? extras.nodes : []),
    ...dates.map((d) => d.row),
    el("div", { class: "buttons" }, cancelBtn, saveBtn)
  );
  cancelBtn.addEventListener("click", modal.close);

  saveBtn.addEventListener("click", async () => {
    // Some pickers (and typing on a PC) can still give a future date: refuse it here too.
    // ("YYYY-MM-DD" text compares correctly as text.)
    for (const d of dates) {
      if (d.on.checked && d.input.value > todayString()) {
        alert(`"${d.labelText.textContent.trim()}" can't be in the future.`);
        return;
      }
    }
    const problem = extras && extras.validate ? extras.validate() : null;
    if (problem) { alert(problem); return; }

    item.myRating = stars.get();
    item.review = review.get();
    for (const d of dates) {
      item[d.field.key] = d.on.checked && d.input.value ? d.input.value : null;
    }
    if (extras) extras.apply(item); // may also set myRating (e.g. the average of season ratings)
    if (mode === "done") {
      item.list = "mine";
      item.listedAt = Date.now();
    }
    item.updatedAt = Date.now();
    await saveItem(c, item);
    modal.close();
    refreshItems();
  });
}

// Filter pop-up: chips built from your own saved entries, most common first.
function openFilterModal() {
  const c = current.config;
  const filters = getFilters();
  const inTab = current.items.filter((i) => i.list === current.tab);

  // Work on a copy; it is applied only when you press "Show results".
  const draft = {};
  for (const f of c.filters) {
    draft[f.key] = f.type === "min" ? filters[f.key] || null : new Set(filters[f.key] || []);
  }

  const sections = [];
  for (const f of c.filters) {
    const section = el("div", { class: "filter-section" }, el("h3", {}, f.label));

    if (f.type === "min") {
      const input = el("input", { type: "number", min: "0", placeholder: "0" });
      input.value = draft[f.key] || "";
      input.addEventListener("input", () => {
        const v = parseInt(input.value, 10);
        draft[f.key] = v > 0 ? v : null;
      });
      section.append(el("div", { class: "min-row" }, input, " " + f.unit));
    } else {
      const counts = new Map();
      for (const item of inTab) {
        for (const v of new Set(filterValues(item, f))) counts.set(v, (counts.get(v) || 0) + 1);
      }
      const values = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
      if (!values.length) section.append(el("p", { class: "hint" }, "Nothing to filter yet."));

      const box = el("div", { class: "chips" });
      const showChips = (all) => {
        box.replaceChildren();
        for (const [value, count] of all ? values : values.slice(0, 15)) {
          const chip = el("button", {
            type: "button", class: "chip" + (draft[f.key].has(value) ? " active" : "")
          }, `${value} (${count})`);
          chip.addEventListener("click", () => {
            if (draft[f.key].has(value)) draft[f.key].delete(value);
            else draft[f.key].add(value);
            chip.classList.toggle("active");
          });
          box.append(chip);
        }
        if (values.length > 15) {
          box.append(el("button", { type: "button", class: "link-btn", onclick: () => showChips(!all) },
            all ? "Show less" : `Show all (${values.length})`));
        }
      };
      showChips(false);
      section.append(box);
    }
    sections.push(section);
  }

  const clearBtn = el("button", { type: "button", class: "secondary" }, "Clear filters");
  const applyBtn = el("button", { type: "button" }, "Show results");
  const modal = openModal(el("h2", {}, "Filter"), ...sections, el("div", { class: "buttons modal-buttons" }, clearBtn, applyBtn));

  clearBtn.addEventListener("click", () => {
    filtersByList[current.key] = {};
    modal.close();
    refreshItems();
  });
  applyBtn.addEventListener("click", () => {
    filtersByList[current.key] = draft;
    modal.close();
    refreshItems();
  });
}
