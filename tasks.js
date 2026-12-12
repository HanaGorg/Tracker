// tasks.js: the Tasks section.
// - Four categories (tabs): General, Education, Household, Creativity.
// - Tasks can have "baby steps" (opened with the ▾ on the right).
// - Recurring tasks live in a pop-up (the notepad button at the top right).
// Tasks are small, so they stay in localStorage, exactly as before.

// The name of the "drawer" in the browser's storage where we keep the tasks.
const STORAGE_KEY = "myTodoApp";
const TAB_KEY = "myTrackerTaskTab"; // which category tab was open last time

const CATEGORIES = [
  ["general", "General"],
  ["education", "Education"],
  ["household", "Household"],
  ["creativity", "Creativity"]
];
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

// ---------- What is saved ----------
// data = {
//   version: 2,
//   pool: [],     // old recurring tasks (kept empty, so older app versions can still read backups)
//   tasks: [...], // the tasks on your lists (typed in, or brought in by a recurring task)
//   rules: [...]  // the recurring tasks
// }
// A task: { id, title, cat, date (the day it appeared), done, doneDate, doneAt,
//           steps: [{ id, title, done }],
//           ruleId (if a recurring task brought it), extra (a "Do now" extra time),
//           ruleBefore (the recurring task's state before ticking, so un-ticking can undo it) }
// A recurring task ("rule"): { id, title, cat, type, steps: ["step name", …], added, … }
//   type "cycle":    on (days in a row), off (days hidden), streak, lastDone, nextDate
//   type "weekdays": days [0-6, 0 = Sunday], checked (last day looked at), skip (a day to skip)
//   type "monthly":  dates [19, 30], checked, skip
//   type "yearly":   dates [[19, 2], [26, 3]] (day, month), checked, skip
//   type "once":     date

// ---------- Saving and loading ----------

// Older saved data (before categories, baby steps and the new recurring tasks) is upgraded here.
function upgradeData(d) {
  if (!d || typeof d !== "object") d = {};
  const today = todayString();
  const tasks = Array.isArray(d.tasks) ? d.tasks : [];
  const rules = Array.isArray(d.rules) ? d.rules : [];
  for (const t of tasks) {
    if (!t.cat) t.cat = "general";
    if (!Array.isArray(t.steps)) t.steps = [];
    if (!t.date) t.date = today;
  }
  // The old "pool" (every N days) becomes "1 day on, N-1 days off".
  for (const p of Array.isArray(d.pool) ? d.pool : []) {
    const every = Math.max(1, parseInt(p.everyDays, 10) || 1);
    const rule = {
      id: p.id || makeId(), title: p.title, cat: "general", type: "cycle", steps: [],
      on: 1, off: every - 1, streak: 0,
      lastDone: p.lastDone || null,
      nextDate: p.lastDone ? addDays(p.lastDone, every) : (p.added || today),
      added: p.added || today
    };
    rules.push(rule);
    if (p.lastDone === today) {
      // It was ticked today: keep showing it as done today.
      const before = p.previousLastDone || null;
      tasks.push({
        id: makeId(), title: p.title, cat: "general", date: today, steps: [],
        done: true, doneDate: today, doneAt: p.doneAt || Date.now(), ruleId: rule.id,
        ruleBefore: { streak: 0, lastDone: before, nextDate: before ? addDays(before, every) : today }
      });
    }
  }
  return { version: 2, pool: [], tasks, rules };
}

// Load our data from the browser's storage.
function loadData() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return upgradeData(JSON.parse(saved)); // turn saved text back into a JavaScript object
    } catch (e) {
      // The saved text is damaged. Keep a copy of it under another name
      // (so nothing is truly lost) and start fresh instead of showing a blank page.
      localStorage.setItem(STORAGE_KEY + "-damaged", saved);
    }
  }
  return upgradeData({});
}

// Save everything. Storage can only hold text, so we turn the object into JSON text first.
function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// All the tasks live in this one variable while the app is open.
let data = loadData();

// Clean up: drop tasks that were finished on an earlier day.
// They are never shown again, so there is no reason to keep storing them.
data.tasks = data.tasks.filter(t => !t.done || t.doneDate === todayString());
saveData();

// The open category tab, and which tasks have their baby steps open.
let currentCat = localStorage.getItem(TAB_KEY);
if (!CATEGORIES.some(([id]) => id === currentCat)) currentCat = "general";
const openSteps = new Set();

// For the backup in Settings (app.js).
function getTaskData() {
  return data;
}
function setTaskData(newData) {
  data = upgradeData(newData);
  saveData();
  renderTasks();
}

// ---------- Small helpers ----------

function catName(id) {
  const found = CATEGORIES.find(([c]) => c === id);
  return found ? found[1] : "General";
}

function newTask(title, cat, date, stepTitles, extra) {
  return {
    id: makeId(), title, cat, date, done: false, doneDate: null, doneAt: 0,
    steps: stepTitles.map(s => ({ id: makeId(), title: s, done: false, date })),
    ...extra
  };
}

function ruleOf(t) {
  return t.ruleId ? data.rules.find(r => r.id === t.ruleId) || null : null;
}

// The unfinished task this recurring task brought in (or null).
// withExtra: also count a "Do now" extra time.
function openTaskOf(rule, withExtra) {
  return data.tasks.find(t => t.ruleId === rule.id && !t.done && (withExtra || !t.extra)) || null;
}

function addTaskFromRule(rule, date, extra) {
  data.tasks.push(newTask(rule.title, rule.cat, date, rule.steps || [], { ruleId: rule.id, extra: !!extra }));
}

// The age box colors: day 0 green, day 1 red, then 3 more days of darker red.
// From day 4 on it stays at the darkest red.
const AGE_COLORS = ["#3cb043", "#e53935", "#c62828", "#a31515", "#7f0000"];

function ageColor(days) {
  const i = Math.min(Math.max(days, 0), AGE_COLORS.length - 1);
  return AGE_COLORS[i];
}

// ---------- Recurring tasks: when do they appear? ----------

// Is date `s` one of the days of a weekdays / monthly / yearly task?
// A day the month doesn't have (like the 31st) means the month's last day.
function isScheduled(rule, s) {
  if (rule.type === "weekdays") return rule.days.includes(weekdayOf(s));
  const [y, m, d] = s.split("-").map(Number);
  const last = daysInMonth(y, m);
  const hits = (want) => want === d || (want > last && d === last);
  if (rule.type === "monthly") return rule.dates.some(hits);
  if (rule.type === "yearly") return rule.dates.some(([dd, mm]) => mm === m && hits(dd));
  return false;
}

// The first scheduled day after `after` (or null if none within a year).
function nextScheduled(rule, after) {
  for (let i = 1; i <= 400; i++) {
    const s = addDays(after, i);
    if (isScheduled(rule, s)) return s;
  }
  return null;
}

// Bring in the recurring tasks that are due today. Runs every time the list is drawn.
function addDueTasks(today) {
  let changed = false;
  for (const rule of [...data.rules]) {
    if (rule.type === "once") {
      // A one-time task becomes a normal task on its day, and leaves the recurring list.
      if (rule.date <= today) {
        data.tasks.push(newTask(rule.title, rule.cat, rule.date, rule.steps || []));
        data.rules = data.rules.filter(r => r !== rule);
        changed = true;
      }
      continue;
    }

    let dueDate = null;
    if (rule.type === "cycle") {
      if (rule.nextDate && rule.nextDate <= today) dueDate = rule.nextDate;
    } else if (rule.checked !== today) {
      // Look at every day since we last looked (a skipped day doesn't count).
      let s = rule.checked ? addDays(rule.checked, 1) : today;
      if (daysBetween(s, today) > 400) s = addDays(today, -400);
      for (; s <= today; s = addDays(s, 1)) {
        if (isScheduled(rule, s) && s !== rule.skip) dueDate = s;
      }
      if (rule.skip && rule.skip <= today) rule.skip = null;
      rule.checked = today;
      changed = true;
    }
    if (!dueDate) continue;

    if (openTaskOf(rule, false)) continue; // still waiting: keep just one
    const extra = openTaskOf(rule, true);
    if (extra) {
      extra.extra = false; // an extra time is still open: it now counts as the scheduled one
    } else {
      addTaskFromRule(rule, dueDate);
    }
    changed = true;
  }
  if (changed) saveData();
}

// Ticking a task that a recurring task brought in.
function ruleFinished(t, today) {
  const rule = ruleOf(t);
  if (!rule || t.extra || rule.type !== "cycle") return;
  t.ruleBefore = { streak: rule.streak, lastDone: rule.lastDone, nextDate: rule.nextDate };
  // Only finished days in a row count.
  rule.streak = rule.lastDone === addDays(today, -1) ? rule.streak + 1 : 1;
  rule.lastDone = today;
  if (rule.streak >= rule.on) {
    rule.streak = 0;
    rule.nextDate = addDays(today, rule.off + 1); // hidden for `off` days
  } else {
    rule.nextDate = addDays(today, 1); // comes back tomorrow
  }
}

// Un-ticking it again: undo what ticking did.
function ruleUnfinished(t) {
  const rule = ruleOf(t);
  if (rule && t.ruleBefore) Object.assign(rule, t.ruleBefore);
  t.ruleBefore = null;
}

function setDone(t, done, today) {
  if (t.done === done) return;
  t.done = done;
  t.doneDate = done ? today : null;
  t.doneAt = done ? Date.now() : 0;
  if (done) ruleFinished(t, today);
  else ruleUnfinished(t);
}

// After the baby steps changed: all ticked = task done; any unticked = not done.
function syncDone(t, today) {
  if (t.steps.length === 0) return;
  setDone(t, t.steps.every(s => s.done), today);
}

// ---------- Short descriptions ----------

function ruleTag(rule) {
  if (rule.type === "cycle") {
    if (rule.on === 1) return rule.off === 0 ? "every day" : `every ${rule.off + 1} days`;
    return `${rule.on} days on, ${rule.off} off`;
  }
  if (rule.type === "weekdays") return WEEK_ORDER.filter(d => rule.days.includes(d)).map(d => WEEKDAY_NAMES[d]).join(", ");
  if (rule.type === "monthly") return "monthly: " + rule.dates.join(", ");
  if (rule.type === "yearly") return "yearly: " + rule.dates.map(([d, m]) => `${pad2(d)}.${pad2(m)}`).join(", ");
  if (rule.type === "once") return "once: " + formatDate(rule.date);
  return "";
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

// "Next: 15.12.2026" for the recurring pop-up.
function ruleNextText(rule, today) {
  if (openTaskOf(rule, true)) return "On today's list";
  if (rule.type === "once") return "";
  let next;
  if (rule.type === "cycle") {
    next = rule.nextDate && rule.nextDate > today ? rule.nextDate : addDays(today, 1);
    const streak = rule.on > 1 && rule.streak > 0 ? ` · done ${rule.streak} of ${rule.on} days` : "";
    return `Next: ${formatDate(next)}${streak}`;
  }
  next = nextScheduled(rule, today);
  if (next && next === rule.skip) next = nextScheduled(rule, next);
  return next ? `Next: ${formatDate(next)}` : "";
}

// ---------- Drawing the page ----------

function renderTasks() {
  const today = todayString();
  addDueTasks(today);

  const weekday = new Date(today + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
  document.getElementById("today-date").textContent = `${weekday}, ${formatDate(today)}`;
  openRow = null; // the lists are rebuilt below, so nothing is slid open anymore

  renderTaskTabs();

  // The tasks of the open category: unfinished ones, and the ones finished today.
  const items = data.tasks.filter(t => t.cat === currentCat && (!t.done || t.doneDate === today));
  // Unfinished first (in the order they were added), finished at the bottom
  // (the most recently finished one goes to the very bottom).
  items.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) return a.doneAt - b.doneAt;
    return 0;
  });

  const list = document.getElementById("todo-list");
  list.innerHTML = ""; // clear the old list first
  if (items.length === 0) {
    list.innerHTML = '<li class="empty">Nothing to do today 🎉</li>';
  }
  for (const t of items) {
    list.append(taskRow(t, today));
    if (t.steps.length && openSteps.has(t.id)) list.append(stepsPanel(t, today));
  }

  // "Open all" / "Close all": only when some task here has baby steps.
  const withSteps = items.filter(t => t.steps.length);
  document.getElementById("steps-toggle").hidden = withSteps.length === 0;
  visibleWithSteps = withSteps.map(t => t.id);
}

// The tasks with baby steps that are on the screen right now (for "Open all").
let visibleWithSteps = [];

document.getElementById("open-all").addEventListener("click", () => {
  for (const id of visibleWithSteps) openSteps.add(id);
  renderTasks();
});
document.getElementById("close-all").addEventListener("click", () => {
  openSteps.clear();
  renderTasks();
});

// Tabs: General | Education | Household | Creativity, with how many are left in each.
function renderTaskTabs() {
  const nav = document.getElementById("task-tabs");
  nav.innerHTML = "";
  for (const [id, name] of CATEGORIES) {
    const left = data.tasks.filter(t => t.cat === id && !t.done).length;
    nav.append(el("button", {
      type: "button",
      class: "list-tab" + (id === currentCat ? " active" : ""),
      onclick: () => {
        currentCat = id;
        localStorage.setItem(TAB_KEY, id);
        renderTasks();
      }
    }, name, el("span", { class: "tab-count" }, left ? String(left) : "")));
  }
}

// One task: [✓] Title  [tag] [2/5] [age] [▾]
function taskRow(t, today) {
  const li = el("li", { class: t.done ? "done" : "" });
  const row = el("div", { class: "row" });

  const box = el("input", { type: "checkbox", checked: t.done });
  box.addEventListener("change", () => {
    const done = !t.done;
    setDone(t, done, today);
    for (const s of t.steps) s.done = done; // ticking the task ticks all its baby steps (and back)
    saveData();
    renderTasks();
  });
  row.append(box, el("span", { class: "title" }, t.title));

  const rule = ruleOf(t);
  if (rule) row.append(el("span", { class: "tag" }, t.extra ? "extra" : ruleTag(rule)));
  if (t.steps.length) {
    row.append(el("span", { class: "tag" }, `${t.steps.filter(s => s.done).length}/${t.steps.length}`));
  }

  // The age box: green when new, turning darker red each day it waits.
  const days = daysBetween(t.date, today);
  const age = el("span", { class: "age" });
  age.style.background = ageColor(days);
  age.title = days <= 0 ? "New today" : `Waiting ${days} day${days === 1 ? "" : "s"}`;
  row.append(age);

  // The ▾ opens the baby steps (only tasks that have some).
  if (t.steps.length) {
    const open = openSteps.has(t.id);
    row.append(el("button", {
      type: "button", class: "steps-btn", "aria-label": "Baby steps",
      onclick: () => {
        if (open) openSteps.delete(t.id);
        else openSteps.add(t.id);
        renderTasks();
      }
    }, open ? "▴" : "▾"));
  }

  // Swipe left for Edit and Delete.
  makeSwipeable(li, row, [
    { label: "Edit", className: "swipe-edit", onClick: () => startEdit(row, t, today) },
    { label: "Delete", className: "swipe-delete", onClick: () => deleteTask(t, today) }
  ]);
  return li;
}

// The baby steps under an opened task (new ones are added with swipe → Edit).
function stepsPanel(t, today) {
  const li = el("li", { class: "steps-panel" });
  for (const s of t.steps) {
    const box = el("input", { type: "checkbox", checked: s.done });
    box.addEventListener("change", () => {
      s.done = !s.done;
      syncDone(t, today);
      saveData();
      renderTasks();
    });
    // Its own age box: counted from when the step was added (older steps: from the task's day).
    const days = daysBetween(s.date || t.date, today);
    const age = el("span", { class: "age" });
    age.style.background = ageColor(days);
    age.title = days <= 0 ? "New today" : `Waiting ${days} day${days === 1 ? "" : "s"}`;
    li.append(el("label", { class: "check-row step" + (s.done ? " done" : "") }, box, el("span", { class: "step-title" }, s.title), age));
  }
  return li;
}

// ---------- Editing a task in place ----------

// The row becomes a small form: the name, each baby step (empty a step to remove it),
// and "+ baby step" to add a new one.
function startEdit(row, t, today) {
  row.classList.add("editing");
  row.innerHTML = "";

  // While editing, hide the opened baby steps below (they come back after Save).
  const panel = row.parentElement && row.parentElement.nextElementSibling;
  if (panel && panel.classList.contains("steps-panel")) panel.hidden = true;

  const titleInput = el("input", { type: "text", value: t.title, autocomplete: "off" });
  const stepInputs = t.steps.map(s => el("input", { type: "text", value: s.title, autocomplete: "off", placeholder: "Baby step" }));
  const newInputs = [];
  const stepBox = el("div", { class: "step-inputs" }, ...stepInputs);
  const addStepBtn = el("button", { type: "button", class: "link-btn" }, "+ baby step");
  addStepBtn.addEventListener("click", () => {
    const input = el("input", { type: "text", autocomplete: "off", placeholder: "Baby step" });
    newInputs.push(input);
    stepBox.append(input);
    input.focus();
  });
  const form = el("form", { class: "edit-form edit-steps" },
    titleInput, stepBox,
    el("div", { class: "edit-actions" }, addStepBtn, el("button", { type: "submit" }, "Save")));

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const newTitle = titleInput.value.trim();
    if (newTitle !== "") t.title = newTitle;
    t.steps = t.steps.filter((s, i) => {
      const text = stepInputs[i].value.trim();
      if (text !== "") s.title = text;
      return text !== "";
    });
    let added = false;
    for (const input of newInputs) {
      const text = input.value.trim();
      if (text === "") continue; // empty boxes are ignored
      t.steps.push({ id: makeId(), title: text, done: false, date: today });
      added = true;
    }
    if (added) openSteps.add(t.id); // show the new steps right away
    if (t.steps.length === 0) openSteps.delete(t.id);
    // A new unticked step makes a finished task unfinished again.
    if (added && t.done) setDone(t, false, today);
    else syncDone(t, today);
    saveData();
    renderTasks(); // redraw the list normally
  });

  row.append(form);
  titleInput.focus();
}

// ---------- What happens when you click things ----------

function deleteTask(t, today) {
  data.tasks = data.tasks.filter(x => x.id !== t.id);
  // Removing an unfinished "on / off" task hides it now and starts its days off.
  const rule = ruleOf(t);
  if (rule && rule.type === "cycle" && !t.extra && !t.done) {
    rule.streak = 0;
    rule.nextDate = addDays(today, rule.off + 1);
  }
  openSteps.delete(t.id);
  saveData();
  renderTasks();
}

// The text bar: pressing Enter or clicking "Add" adds a task to the open category.
document.getElementById("add-form").addEventListener("submit", (event) => {
  event.preventDefault(); // stop the browser from reloading the page (its default for forms)
  const input = document.getElementById("new-task");
  const text = input.value.trim();
  if (text === "") return; // ignore empty input
  data.tasks.push(newTask(text, currentCat, todayString(), []));
  input.value = "";
  saveData();
  renderTasks();
});

// ---------- The recurring tasks pop-up ----------

function openRecurringModal() {
  const list = el("ul", { class: "rule-list" });
  const addBtn = el("button", { type: "button" }, "+ Add");
  const closeBtn = el("button", { type: "button", class: "secondary" }, "Close");
  const modal = openModal(
    el("h2", {}, `Recurring: ${catName(currentCat)}`),
    list,
    el("div", { class: "buttons modal-buttons" }, closeBtn, addBtn)
  );
  closeBtn.addEventListener("click", modal.close);
  addBtn.addEventListener("click", () => openRuleForm(null, draw));

  function draw() {
    const today = todayString();
    addDueTasks(today);
    list.innerHTML = "";
    const rules = data.rules.filter(r => r.cat === currentCat);
    if (rules.length === 0) list.append(el("li", { class: "empty" }, "No recurring tasks here yet."));
    for (const rule of rules) {
      const li = el("li");
      const next = ruleNextText(rule, today);
      const steps = rule.steps && rule.steps.length ? ` · ${rule.steps.length} baby step${rule.steps.length === 1 ? "" : "s"}` : "";
      const row = el("div", { class: "row rule-row" },
        el("div", { class: "title" },
          el("div", {}, rule.title),
          el("div", { class: "rule-info" }, ruleTag(rule) + steps),
          next ? el("div", { class: "rule-info" }, next) : null),
        el("button", { type: "button", class: "do-now", onclick: () => doNow(rule, draw) }, "Do now"));
      makeSwipeable(li, row, [
        { label: "Edit", className: "swipe-edit", onClick: () => openRuleForm(rule, draw) },
        {
          label: "Delete", className: "swipe-delete",
          onClick: () => {
            if (!confirm(`Delete the recurring task "${rule.title}"?`)) return;
            data.rules = data.rules.filter(r => r !== rule);
            data.tasks = data.tasks.filter(t => t.ruleId !== rule.id || t.done); // its unfinished ones go too
            saveData();
            renderTasks();
            draw();
          }
        }
      ]);
      list.append(li);
    }
  }
  draw();
}

// "Do now": put it on today's list now.
function doNow(rule, redraw) {
  const today = todayString();
  if (openTaskOf(rule, true)) {
    alert("It's already on today's list.");
    return;
  }
  function finish() {
    saveData();
    renderTasks();
    redraw();
  }
  if (rule.type === "once") {
    data.tasks.push(newTask(rule.title, rule.cat, today, rule.steps || []));
    data.rules = data.rules.filter(r => r !== rule);
    finish();
    return;
  }

  const skipDay = rule.type === "cycle" ? null : nextScheduled(rule, today);
  const yesBtn = el("button", { type: "button" }, "Yes, instead");
  const noBtn = el("button", { type: "button", class: "secondary" }, "No, extra time");
  const cancelBtn = el("button", { type: "button", class: "link-btn cancel-link" }, "Cancel");
  const modal = openModal(
    el("h2", {}, rule.title),
    el("p", {}, "Do it now instead of the scheduled day?"),
    el("p", { class: "hint" },
      rule.type === "cycle"
        ? "Yes: the period starts again from today."
        : skipDay ? `Yes: ${formatDate(skipDay)} is skipped.` : "Yes: the next scheduled day is skipped."),
    el("p", { class: "hint" }, "No: an extra time today; the schedule stays the same."),
    el("div", { class: "buttons modal-buttons" }, noBtn, yesBtn),
    cancelBtn
  );
  cancelBtn.addEventListener("click", modal.close);
  yesBtn.addEventListener("click", () => {
    if (rule.type === "cycle") {
      rule.streak = 0;      // start counting again from today
      rule.lastDone = null;
    } else {
      rule.skip = skipDay;
    }
    addTaskFromRule(rule, today);
    modal.close();
    finish();
  });
  noBtn.addEventListener("click", () => {
    addTaskFromRule(rule, today, true);
    modal.close();
    finish();
  });
}

// ---------- Adding / editing a recurring task ----------

const RULE_TYPES = [["cycle", "On / off"], ["weekdays", "Weekdays"], ["dates", "Dates"], ["once", "Once"]];

function openRuleForm(rule, onSaved) {
  const today = todayString();
  let type = rule ? (rule.type === "monthly" || rule.type === "yearly" ? "dates" : rule.type) : "cycle";
  let dateMode = rule && rule.type === "yearly" ? "yearly" : "monthly";

  const titleInput = el("input", { type: "text", placeholder: "Task name", autocomplete: "off", value: rule ? rule.title : "" });

  // Type switch
  const typeBtns = RULE_TYPES.map(([id, label]) =>
    el("button", { type: "button", class: "seg", onclick: () => { type = id; show(); } }, label));

  // On / off
  const onInput = el("input", { type: "number", min: "1", value: rule && rule.type === "cycle" ? rule.on : 1 });
  const offInput = el("input", { type: "number", min: "0", value: rule && rule.type === "cycle" ? rule.off : 1 });
  const cyclePart = el("div", {},
    el("div", { class: "num-row" }, "Show for", onInput, "day(s) in a row,"),
    el("div", { class: "num-row" }, "then hide for", offInput, "day(s)."),
    el("p", { class: "hint" }, "Only days finished in a row count. Not finished: it stays on the list."));

  // Weekdays
  const days = new Set(rule && rule.type === "weekdays" ? rule.days : []);
  const dayChips = WEEK_ORDER.map(d => {
    const chip = el("button", { type: "button", class: "chip" + (days.has(d) ? " active" : "") }, WEEKDAY_NAMES[d]);
    chip.addEventListener("click", () => {
      if (days.has(d)) days.delete(d); else days.add(d);
      chip.classList.toggle("active", days.has(d));
    });
    return chip;
  });
  const weekPart = el("div", {}, el("div", { class: "chips" }, ...dayChips));

  // Dates (every month / every year)
  const monthBtn = el("button", { type: "button", class: "seg", onclick: () => { dateMode = "monthly"; show(); } }, "Every month");
  const yearBtn = el("button", { type: "button", class: "seg", onclick: () => { dateMode = "yearly"; show(); } }, "Every year");
  const datesInput = el("input", {
    type: "text", autocomplete: "off", inputmode: "decimal",
    value: !rule ? "" : rule.type === "monthly" ? rule.dates.join(", ")
      : rule.type === "yearly" ? rule.dates.map(([d, m]) => `${pad2(d)}.${pad2(m)}`).join(", ") : ""
  });
  const datesHint = el("p", { class: "hint" });
  const datesPart = el("div", {}, el("div", { class: "segmented" }, monthBtn, yearBtn), datesInput, datesHint);

  // Once
  const onceInput = el("input", { type: "date", min: today, value: rule && rule.type === "once" ? rule.date : addDays(today, 1) });
  const oncePart = el("div", {}, onceInput,
    el("p", { class: "hint" }, "It appears on that day and then stays until you finish it."));

  // Baby steps
  const stepBox = el("div", { class: "step-inputs" });
  function addStepInput(value) {
    const input = el("input", { type: "text", placeholder: "Baby step", autocomplete: "off", value: value || "" });
    stepBox.append(input);
    return input;
  }
  for (const s of rule && rule.steps ? rule.steps : []) addStepInput(s);
  const addStepBtn = el("button", { type: "button", class: "link-btn" }, "+ baby step");
  addStepBtn.addEventListener("click", () => addStepInput("").focus());

  const problem = el("p", { class: "taken-note" });
  const cancelBtn = el("button", { type: "button", class: "secondary" }, "Cancel");
  const saveBtn = el("button", { type: "button" }, "Save");

  const modal = openModal(
    el("h2", {}, rule ? "Edit recurring task" : `New recurring task: ${catName(currentCat)}`),
    titleInput,
    el("h3", { class: "modal-label" }, "Comes back"),
    el("div", { class: "segmented" }, ...typeBtns),
    cyclePart, weekPart, datesPart, oncePart,
    el("h3", { class: "modal-label" }, "Baby steps"),
    stepBox,
    el("div", {}, addStepBtn),
    problem,
    el("div", { class: "buttons modal-buttons" }, cancelBtn, saveBtn)
  );
  cancelBtn.addEventListener("click", modal.close);

  function show() {
    typeBtns.forEach((b, i) => b.classList.toggle("active", RULE_TYPES[i][0] === type));
    cyclePart.hidden = type !== "cycle";
    weekPart.hidden = type !== "weekdays";
    datesPart.hidden = type !== "dates";
    oncePart.hidden = type !== "once";
    monthBtn.classList.toggle("active", dateMode === "monthly");
    yearBtn.classList.toggle("active", dateMode === "yearly");
    datesInput.placeholder = dateMode === "monthly" ? "19, 20, 30" : "19.02, 26.03, 14.05";
    datesHint.textContent = dateMode === "monthly"
      ? "Days of the month, separated by commas. A day a month doesn't have (like 31) means its last day."
      : "Day.month, separated by commas. 29.02 means 28.02 in other years.";
    problem.textContent = "";
  }
  show();

  saveBtn.addEventListener("click", () => {
    const title = titleInput.value.trim();
    if (title === "") return (problem.textContent = "Please type a name.");

    const fresh = { title, steps: [...stepBox.querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean) };
    if (type === "cycle") {
      const on = parseInt(onInput.value, 10);
      const off = parseInt(offInput.value, 10);
      if (!(on >= 1) || !(off >= 0)) return (problem.textContent = "Days on: 1 or more. Days off: 0 or more.");
      Object.assign(fresh, { type: "cycle", on, off });
    } else if (type === "weekdays") {
      if (days.size === 0) return (problem.textContent = "Please pick at least one day.");
      Object.assign(fresh, { type: "weekdays", days: [...days] });
    } else if (type === "dates") {
      const parts = datesInput.value.split(/[,;\s]+/).filter(Boolean);
      if (parts.length === 0) return (problem.textContent = "Please type at least one date.");
      if (dateMode === "monthly") {
        const nums = parts.map(p => Number(p));
        if (nums.some(n => !Number.isInteger(n) || n < 1 || n > 31)) return (problem.textContent = "Days must be from 1 to 31, like: 19, 20, 30");
        Object.assign(fresh, { type: "monthly", dates: [...new Set(nums)].sort((a, b) => a - b) });
      } else {
        const pairs = parts.map(p => p.split(/[./-]/).map(Number));
        const bad = pairs.some(([d, m, extra]) => extra !== undefined || !Number.isInteger(d) || !Number.isInteger(m) ||
          m < 1 || m > 12 || d < 1 || d > daysInMonth(2024, m)); // 2024 is a leap year: allows 29.02
        if (bad) return (problem.textContent = "Dates must look like: 19.02, 26.03");
        pairs.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        Object.assign(fresh, { type: "yearly", dates: pairs });
      }
    } else {
      if (!onceInput.value) return (problem.textContent = "Please pick a date.");
      if (onceInput.value < today) return (problem.textContent = "Please pick today or a later date.");
      Object.assign(fresh, { type: "once", date: onceInput.value });
    }

    if (rule) {
      // Editing: keep where it is in its period, unless the type changed.
      const sameType = rule.type === fresh.type;
      if (!sameType) {
        for (const key of ["on", "off", "streak", "lastDone", "nextDate", "days", "dates", "checked", "skip", "date"]) delete rule[key];
        startRule(fresh, today);
      }
      Object.assign(rule, fresh);
      // Its unfinished tasks on today's list get the new name too.
      for (const t of data.tasks) if (t.ruleId === rule.id && !t.done) t.title = title;
    } else {
      startRule(fresh, today);
      data.rules.push({ id: makeId(), cat: currentCat, added: today, ...fresh });
    }
    saveData();
    modal.close();
    renderTasks(); // brings it in right away if it's due today
    onSaved();
  });
}

// A new (or changed) recurring task starts from today.
function startRule(rule, today) {
  if (rule.type === "cycle") Object.assign(rule, { streak: 0, lastDone: null, nextDate: today });
  else if (rule.type !== "once") Object.assign(rule, { checked: addDays(today, -1), skip: null });
}

document.getElementById("recurring-btn").addEventListener("click", openRecurringModal);

// Draw the tasks for the first time.
renderTasks();

// If the date changes while the app stays open (e.g. after midnight),
// redraw when you come back to it, so the right tasks appear.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderTasks();
});
