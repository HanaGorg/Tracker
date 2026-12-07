// lists.js: the list pages (Films now; Series, Anime, Games later).
//
// Everything here works for ANY list. What is special about one list
// (where to search, which details to show, which filters) lives in its own
// small file (films.js, …), which adds itself to LIST_CONFIGS.

const LIST_CONFIGS = {};
const QUICK_ANSWERS = ["Fantastic", "Good", "Okay", "So-so", "Atrocious", "Boring"];
const PREFS_KEY = "myTrackerListPrefs";

// What is on screen right now.
const current = {
  key: null,        // "films", …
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

// 8 -> "8", 7.5 -> "7.5"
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

// ---------- Remembered choices per list (tab, sort) ----------

function getPrefs(key) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) {}
  return Object.assign({ tab: "later", sortKey: "listedAt", sortDir: "desc" }, all[key]);
}

function savePrefs(key, changes) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) {}
  all[key] = Object.assign(getPrefs(key), changes);
  localStorage.setItem(PREFS_KEY, JSON.stringify(all));
}

function getFilters() {
  if (!filtersByList[current.key]) filtersByList[current.key] = {};
  return filtersByList[current.key];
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
}

// Reload the open list (e.g. after importing a backup).
function reloadCurrentList() {
  if (current.key) openList(current.key);
}

// The parts of the page that stay put: tabs, search bar, sort, filter.
// (Built once, so the search bar keeps its text and the keyboard while you type.)
function buildListPage(body) {
  const c = current.config;
  const prefs = getPrefs(current.key);

  const laterTab = el("button", { type: "button", class: "sub-tab", onclick: () => switchTab("later") });
  const mineTab = el("button", { type: "button", class: "sub-tab", onclick: () => switchTab("mine") });

  const search = el("input", {
    type: "search", placeholder: `Search my ${c.plural}…`, autocomplete: "off",
    oninput: (e) => { current.search = e.target.value; refreshItems(); }
  });
  const addBtn = el("button", { type: "button", onclick: openAddModal }, "+ Add");

  const sortSelect = el("select", {
    class: "sort-select",
    onchange: (e) => { savePrefs(current.key, { sortKey: e.target.value }); refreshItems(); }
  }, ...c.sorts.map((s) => el("option", { value: s.key }, "Sort: " + s.label)));
  sortSelect.value = prefs.sortKey;

  const dirBtn = el("button", {
    type: "button", class: "secondary sort-dir", "aria-label": "Sort direction",
    onclick: () => {
      const p = getPrefs(current.key);
      savePrefs(current.key, { sortDir: p.sortDir === "desc" ? "asc" : "desc" });
      refreshItems();
    }
  });
  const filterBtn = el("button", { type: "button", class: "secondary", onclick: openFilterModal });

  body.replaceChildren(
    el("div", { class: "sub-tabs" }, laterTab, mineTab),
    el("div", { class: "toolbar" }, search, addBtn),
    el("div", { class: "toolbar" }, sortSelect, dirBtn, filterBtn),
    el("ul", { id: "items" })
  );
  current.ui = { laterTab, mineTab, dirBtn, filterBtn };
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

// Different filters must ALL match; choices inside one filter match ANY.
function matchesFilters(item) {
  const filters = getFilters();
  for (const f of current.config.filters) {
    const chosen = filters[f.key];
    if (f.type === "min") {
      if (chosen > 0 && !(item[f.key] > chosen)) return false;
    } else if (chosen && chosen.size) {
      if (!(item[f.key] || []).some((v) => chosen.has(v))) return false;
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
function sortItems(items, prefs) {
  const key = prefs.sortKey;
  const dir = prefs.sortDir === "desc" ? -1 : 1;
  const isEmpty = (v) => v === null || v === undefined || v === "";
  items.sort((a, b) => {
    const x = a[key], y = b[key];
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
  const prefs = getPrefs(current.key);

  const later = current.items.filter((i) => i.list === "later");
  const mine = current.items.filter((i) => i.list === "mine");
  ui.laterTab.textContent = `${c.laterLabel} (${later.length})`;
  ui.mineTab.textContent = `My list (${mine.length})`;
  ui.laterTab.classList.toggle("active", current.tab === "later");
  ui.mineTab.classList.toggle("active", current.tab === "mine");
  ui.dirBtn.textContent = prefs.sortDir === "desc" ? "↓" : "↑";
  const n = activeFilterCount();
  ui.filterBtn.textContent = n ? `Filter (${n})` : "Filter";

  const inTab = current.tab === "later" ? later : mine;
  const shown = inTab.filter(matchesSearch).filter(matchesFilters);
  sortItems(shown, prefs);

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

// One entry: "Title (Year)" on the left, my rating on the right (My list only).
function buildItemRow(item) {
  const c = current.config;
  const li = el("li");
  const row = el("div", { class: "row item-row" },
    el("span", { class: "title" }, item.title + (item.year ? ` (${item.year})` : "")));
  if (item.list === "mine") {
    row.append(el("span", { class: "my-rating" }, "★ " + formatRating(item.myRating || 0)));
  }

  const actions = item.list === "later"
    ? [
        { label: c.doneAction, className: "swipe-done", onClick: () => openRatingModal(item, { moveToMine: true }) },
        { label: "Delete", className: "swipe-delete", onClick: () => deleteItem(item) }
      ]
    : [
        { label: "Edit", className: "swipe-edit", onClick: () => openRatingModal(item, {}) },
        { label: "Delete", className: "swipe-delete", onClick: () => deleteItem(item) }
      ];

  // Tap: open this entry's details (and close any other).
  makeSwipeable(li, row, actions, () => {
    const opening = current.expandedId !== item.id;
    current.expandedId = opening ? item.id : null;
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

  const dl = el("dl");
  const add = (label, value, ddClass = "") => {
    if (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)) return;
    dl.append(el("dt", {}, label), el("dd", { class: ddClass }, Array.isArray(value) ? collapsibleList(value) : value));
  };
  for (const [label, value] of c.detailRows(item)) add(label, value);
  if (item.list === "mine") {
    add("My rating", `★ ${formatRating(item.myRating || 0)} / 10`);
    add("Review", item.review, "justify");
    add(c.dateLabel, item.watchedDate ? formatDate(item.watchedDate) : "—");
  }
  add("Added", formatDate(item.addedDate));
  li.append(dl);

  if (item.synopsis) li.append(el("p", { class: "synopsis" }, item.synopsis));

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
  const updated = Object.assign({}, item, fresh);
  if (JSON.stringify(updated) === JSON.stringify(item)) return; // nothing new
  Object.assign(item, fresh);
  await dbPut(c.store, item);
  if (current.config === c && current.expandedId === item.id) refreshItems();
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

  const laterBtn = el("button", { type: "button", class: "seg active" }, c.laterLabel);
  const mineBtn = el("button", { type: "button", class: "seg" }, "My list");
  function setTarget(t) {
    target = t;
    laterBtn.classList.toggle("active", t === "later");
    mineBtn.classList.toggle("active", t === "mine");
  }
  laterBtn.addEventListener("click", () => setTarget("later"));
  mineBtn.addEventListener("click", () => setTarget("mine"));

  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const addBtn = el("button", { type: "button", disabled: true }, "Add");

  const modal = openModal(
    el("h2", {}, `Add ${c.singular}`),
    form, message, results,
    el("div", { class: "modal-footer" },
      el("div", { class: "segmented" }, laterBtn, mineBtn),
      el("div", { class: "buttons" }, cancelBtn, addBtn))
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
    let details;
    try {
      details = await c.fetchDetails(selected.id);
    } catch (err) {
      message.textContent = err.message;
      addBtn.disabled = false;
      addBtn.textContent = "Add";
      return;
    }
    const item = Object.assign({}, details, {
      id: selected.id,
      list: target,
      listedAt: Date.now(),      // when it entered its current list (for "Date added" sorting)
      addedDate: todayString(),  // when it was first added to the app
      myRating: 0,
      review: "",
      watchedDate: null
    });
    await saveItem(c, item);
    modal.close();
    if (current.config === c) {
      current.tab = target; // show the tab it was added to
      savePrefs(current.key, { tab: target });
      refreshItems();
    }
    if (target === "mine") openRatingModal(item, { isNew: true, config: c });
  });

  input.focus();
}

// Rating pop-up: used for "Watched" (moves to My list), "Edit", and right after adding to My list.
function openRatingModal(item, { moveToMine = false, isNew = false, config = current.config } = {}) {
  const c = config;
  let rating = item.myRating || 0;

  // 10 stars: a grey row, with a gold row on top cut to the right width.
  const fill = el("div", { class: "stars-fill" }, "★★★★★★★★★★");
  const stars = el("div", { class: "stars" }, el("div", { class: "stars-base" }, "★★★★★★★★★★"), fill);
  const ratingText = el("span", { class: "rating-text" });
  function showRating() {
    fill.style.width = rating * 10 + "%";
    ratingText.textContent = `${formatRating(rating)} / 10`;
  }
  // Left half of a star = x.5, right half = whole number. You can also slide your finger.
  function setFromPointer(e) {
    const rect = stars.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    rating = Math.max(0.5, Math.ceil((x / rect.width) * 20) / 2);
    showRating();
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
  const clearBtn = el("button", { type: "button", class: "link-btn", onclick: () => { rating = 0; showRating(); } }, "Clear");
  showRating();

  const review = el("textarea", { rows: 4, placeholder: "My review…" });
  review.value = item.review || "";

  // Quick answers: visible only while the review box is empty or holds just a quick answer.
  // Tapping one puts that word in the box (replacing the previous quick answer).
  // As soon as you write your own text, they disappear, so a long review can't be erased by accident.
  const chipButtons = QUICK_ANSWERS.map((word) =>
    el("button", {
      type: "button", class: "chip",
      onclick: () => { review.value = word; updateChips(); }
    }, word));
  const chips = el("div", { class: "chips" }, ...chipButtons);
  function updateChips() {
    const text = review.value.trim();
    chips.hidden = text !== "" && !QUICK_ANSWERS.includes(text);
    for (const b of chipButtons) b.classList.toggle("active", b.textContent === text);
  }
  review.addEventListener("input", updateChips);
  updateChips();

  // Date: on by default with today's date; switch off for "don't remember".
  const dateOn = el("input", { type: "checkbox" });
  dateOn.checked = moveToMine || isNew || !!item.watchedDate;
  // `max`: the picker doesn't offer days after today.
  const dateInput = el("input", { type: "date", value: item.watchedDate || todayString(), max: todayString() });
  const syncDate = () => { dateInput.disabled = !dateOn.checked; };
  dateOn.addEventListener("change", syncDate);
  syncDate();

  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const saveBtn = el("button", { type: "button" }, "Save");

  const modal = openModal(
    el("h2", {}, item.title),
    el("div", { class: "stars-row" }, stars, ratingText, clearBtn),
    chips,
    review,
    el("div", { class: "date-row" }, el("label", {}, dateOn, " " + c.dateLabel), dateInput),
    el("div", { class: "buttons" }, cancelBtn, saveBtn)
  );
  cancelBtn.addEventListener("click", modal.close);

  saveBtn.addEventListener("click", async () => {
    // Some pickers (and typing on a PC) can still give a future date: refuse it here too.
    // ("YYYY-MM-DD" text compares correctly as text.)
    if (dateOn.checked && dateInput.value > todayString()) {
      alert("The date can't be in the future.");
      return;
    }
    item.myRating = rating;
    item.review = review.value.trim();
    item.watchedDate = dateOn.checked && dateInput.value ? dateInput.value : null;
    if (moveToMine) {
      item.list = "mine";
      item.listedAt = Date.now();
    }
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
        for (const v of new Set(item[f.key] || [])) counts.set(v, (counts.get(v) || 0) + 1);
      }
      const values = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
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
