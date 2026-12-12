// app.js: the menu, switching sections, Settings (keys, backup, storage), and the service worker.

// ---------- Side menu ----------

const drawer = document.getElementById("drawer");
const overlay = document.getElementById("overlay");

function openMenu() {
  overlay.hidden = false;
  drawer.classList.add("open");
}
function closeMenu() {
  overlay.hidden = true;
  drawer.classList.remove("open");
}
document.getElementById("menu-btn").addEventListener("click", openMenu);
overlay.addEventListener("click", closeMenu);

// "Lists" with + / −: show or hide Anime, Films, Series, Games.
const listsToggle = document.getElementById("lists-toggle");
function setListsExpanded(expanded) {
  document.getElementById("lists-sub").hidden = !expanded;
  document.getElementById("lists-icon").textContent = expanded ? "−" : "+";
  listsToggle.setAttribute("aria-expanded", expanded);
}
listsToggle.addEventListener("click", () => {
  setListsExpanded(document.getElementById("lists-sub").hidden);
});

// ---------- Switching sections ----------

const LIST_NAMES = { anime: "Anime", films: "Films", series: "Series", games: "Games" };

// Show one section: "tasks", "settings", or "list" (with which list: "films" etc.).
function showView(view, list) {
  for (const section of document.querySelectorAll(".view")) {
    section.hidden = section.id !== "view-" + view;
  }

  const title = view === "list" ? LIST_NAMES[list] : view === "settings" ? "Settings" : "Tasks";
  document.getElementById("topbar-title").textContent = title;
  // Highlight the current list in the tab row on the list page.
  for (const tab of document.querySelectorAll(".list-tab")) {
    tab.classList.toggle("active", tab.dataset.list === list);
  }

  // Highlight the current section in the menu.
  for (const item of document.querySelectorAll(".nav-item[data-view]")) {
    const active = item.dataset.view === view && (view !== "list" || item.dataset.list === list);
    item.classList.toggle("active", active);
  }
  if (view === "list") {
    setListsExpanded(true);
    openList(list); // lists.js: load and draw this list
  }
  if (view === "settings") showStorageStatus();

  // Remember it, so the app reopens where you left it.
  localStorage.setItem("myTrackerLastView", JSON.stringify({ view, list }));
  closeMenu();
  window.scrollTo(0, 0);
}

for (const item of document.querySelectorAll(".nav-item[data-view]")) {
  item.addEventListener("click", () => showView(item.dataset.view, item.dataset.list));
}

// The tab row on the list page: one tap to switch lists.
for (const tab of document.querySelectorAll(".list-tab")) {
  tab.addEventListener("click", () => showView("list", tab.dataset.list));
}

// ---------- Settings: API keys ----------

const tmdbInput = document.getElementById("key-tmdb");
const steamInput = document.getElementById("key-steam"); // the Steam helper's address
const itadInput = document.getElementById("key-itad");
const savedKeys = loadApiKeys();
tmdbInput.value = savedKeys.tmdb || "";
steamInput.value = savedKeys.steam || "";
itadInput.value = savedKeys.itad || "";

// The country for game prices (the list is in games.js).
const countrySelect = document.getElementById("key-country");
for (const [code, name, currency] of COUNTRIES) {
  countrySelect.append(new Option(`${name} (${currency})`, code));
}
countrySelect.value = savedKeys.country || "US";

// Try a key. Returns the answer's status number (200 = fine, 401 = key refused, 500+ = their
// site has problems), or null if there was no answer (within 20 seconds).
async function tryRequest(makeRequest) {
  try {
    const tooSlow = new Promise((resolve, reject) => setTimeout(reject, 20000));
    const response = await Promise.race([makeRequest(), tooSlow]);
    return response.status;
  } catch (e) {
    return null;
  }
}

function keyResult(name, key, status) {
  if (!key) return `${name}: not set`;
  if (status === null) return `${name}: no answer (no internet, or ${name} is down). Your key may be fine.`;
  if (status >= 200 && status < 300) return `${name}: ✓ works`;
  if (status === 401 || status === 403) return `${name}: ✗ key not accepted, check it was copied fully`;
  return `${name}: ${name} is having problems (error ${status}). Your key may be fine.`;
}

document.getElementById("keys-save").addEventListener("click", async () => {
  const keys = { tmdb: tmdbInput.value.trim(), steam: steamInput.value.trim(), itad: itadInput.value.trim(), country: countrySelect.value };
  if (keys.country !== (loadApiKeys().country || "US")) {
    // New country: forget prices loaded in the old currency, and update the games soon.
    localStorage.removeItem("myTrackerRefreshed-games");
    bundleCache.clear();
    dlcCache.clear();
    itadCache.clear();
  }
  saveApiKeys(keys);

  const status = document.getElementById("keys-status");
  status.textContent = "Saved. Testing…";

  const tmdbStatus = keys.tmdb ? await tryRequest(() => tmdbFetch("/configuration")) : null;

  // Test the Steam helper by asking for one game (Portal 2).
  let steamResult = "not set";
  if (keys.steam) {
    try {
      const game = (await steamItems([620])).get(620);
      steamResult = game ? "✓ works" : "✗ it answered, but without any game info";
    } catch (e) {
      steamResult = "✗ " + e.message;
    }
  }

  // Test IsThereAnyDeal (it goes through the helper too).
  let itadResult = "not set";
  if (keys.itad && !keys.steam) itadResult = "needs the Steam helper address";
  else if (keys.itad) {
    itadCache.clear(); // so a new key is really tested
    try {
      const data = await loadItad(620);
      itadResult = !data.found ? "✗ it answered, but didn't find the test game"
        : data.problems.length ? "partly works. " + data.problems.join(" ") : "✓ works";
    } catch (e) {
      itadResult = "✗ " + e.message + " If the Steam helper works, paste its newest code into Cloudflare.";
    }
  }

  status.textContent = "Saved.\n" + keyResult("TMDB", keys.tmdb, tmdbStatus) + "\nSteam helper: " + steamResult + "\nITAD: " + itadResult;
});

// ---------- Settings: storage protection ----------

// Ask the browser to treat our data as permanent, so it won't delete it on its own
// (for example when the phone is low on space). Runs once each time the app opens.
async function protectStorage() {
  if (!(navigator.storage && navigator.storage.persist)) return null; // not supported
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
const storageProtected = protectStorage().catch(() => null);

async function showStorageStatus() {
  const status = document.getElementById("storage-status");
  const isProtected = await storageProtected;
  let text;
  if (isProtected === true) text = "✓ Protected: the browser won't delete your data on its own.";
  else if (isProtected === false) text = "Not protected yet. The browser may allow it later (using the app from the home screen helps). Keep exporting backups.";
  else text = "This browser can't mark storage as permanent. Keep exporting backups.";

  if (navigator.storage && navigator.storage.estimate) {
    const { usage } = await navigator.storage.estimate();
    text += `\nUsing about ${(usage / 1024 / 1024).toFixed(1)} MB.`;
  }
  status.textContent = text;
}

// ---------- Settings: backup (tasks + all lists) ----------

// Export: one .json file with everything.
// iPhone: opens the Share menu (choose "Save to Files"). Android / PC: downloads the file.
document.getElementById("export-btn").addEventListener("click", async () => {
  const backup = {
    app: "my-tracker",
    version: 2,
    exported: todayString(),
    tasks: getTaskData(),
    lists: await dbExportAll()
  };
  const name = `tracker-backup-${todayString()}.json`;
  const file = new File([JSON.stringify(backup, null, 2)], name, { type: "application/json" });

  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
                (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPad
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === "AbortError") return; // you pressed "Cancel"
      // Any other problem: fall through to a normal download below.
    }
  }

  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000); // free the memory afterwards
});

// Import: the button opens the hidden file picker.
const importFile = document.getElementById("import-file");
document.getElementById("import-btn").addEventListener("click", () => importFile.click());

function isTaskData(x) {
  return x && Array.isArray(x.pool) && Array.isArray(x.tasks);
}

importFile.addEventListener("change", async () => {
  const file = importFile.files[0];
  importFile.value = ""; // reset, so picking the same file again still works
  if (!file) return;

  let imported;
  try {
    imported = JSON.parse(await file.text());
  } catch (e) {
    alert("This file can't be read. Is it a backup from this app?");
    return;
  }

  if (imported && imported.app === "my-tracker" && isTaskData(imported.tasks) && imported.lists) {
    // New backup: tasks + lists.
    if (!confirm("Replace all current tasks and lists with this backup?")) return;
    try {
      await dbReplaceAll(imported.lists); // lists first: if this fails, nothing has changed
    } catch (e) {
      alert("The lists in this backup couldn't be loaded. Nothing was changed.");
      return;
    }
    setTaskData(imported.tasks);
    reloadCurrentList();
    alert("Backup loaded.");
  } else if (isTaskData(imported)) {
    // Older backup (from before the lists existed): tasks only.
    if (!confirm("This is an older backup with tasks only. Replace all current tasks? Your lists stay as they are.")) return;
    setTaskData(imported);
    alert("Backup loaded.");
  } else {
    alert("This file isn't a backup from this app.");
  }
});

// ---------- Start ----------

// Reopen the section you were in last time.
try {
  const last = JSON.parse(localStorage.getItem("myTrackerLastView"));
  if (last && last.view) showView(last.view, last.list);
} catch (e) {
  // nothing saved yet: stay on Tasks
}

// ---------- PWA: start the service worker ----------
// Service workers only work on https:// (or localhost), not on file:///.
// So when you double-click the file on your PC, this part simply does nothing.
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js");
}
