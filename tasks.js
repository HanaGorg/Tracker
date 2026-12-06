// tasks.js: the Tasks section (today's to-dos and the recurring pool).
// Tasks are small, so they stay in localStorage, exactly as before.

// The name of the "drawer" in the browser's storage where we keep the tasks.
const STORAGE_KEY = "myTodoApp";

// ---------- Saving and loading ----------

// Load our data from the browser's storage.
function loadData() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return JSON.parse(saved); // turn saved text back into a JavaScript object
    } catch (e) {
      // The saved text is damaged. Keep a copy of it under another name
      // (so nothing is truly lost) and start fresh instead of showing a blank page.
      localStorage.setItem(STORAGE_KEY + "-damaged", saved);
    }
  }
  return {
    pool: [], // recurring tasks
    tasks: [] // one-off to-dos you type in the text bar
  };
}

// Save everything. Storage can only hold text, so we turn the object into JSON text first.
function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// All the tasks live in this one variable while the app is open.
let data = loadData();

// Clean up: drop one-off tasks that were finished on an earlier day.
// They are never shown again, so there is no reason to keep storing them.
data.tasks = data.tasks.filter(t => !t.done || t.doneDate === todayString());
saveData();

// For the backup in Settings (app.js).
function getTaskData() {
  return data;
}
function setTaskData(newData) {
  data = newData;
  saveData();
  renderTasks();
}

// ---------- The rules ----------

// A recurring task is "due" if it was never done,
// or if at least `everyDays` days have passed since it was last done.
// If you skip it, it stays on the list until you do it.
function isDue(poolItem, today) {
  if (poolItem.lastDone === null) return true;
  return daysBetween(poolItem.lastDone, today) >= poolItem.everyDays;
}

// The age box colors: day 0 green, day 1 red, then 3 more days of darker red.
// From day 4 on it stays at the darkest red.
const AGE_COLORS = ["#3cb043", "#e53935", "#c62828", "#a31515", "#7f0000"];

function ageColor(days) {
  const i = Math.min(Math.max(days, 0), AGE_COLORS.length - 1);
  return AGE_COLORS[i];
}

// How many days a recurring task has been waiting since it became due.
function recurringAge(p, today) {
  if (p.lastDone) return daysBetween(p.lastDone, today) - p.everyDays;
  if (p.added) return daysBetween(p.added, today); // never done: count from when it was added
  return 0; // older pool tasks don't know when they were added: stay green
}

// ---------- Editing a task in place ----------

// Turn the row into a small form, right where the task is.
// `everyDays` is only given for pool tasks (then a number box appears too).
// Press Save (or Enter) to keep the change. An empty name keeps the old one.
function startEdit(row, title, everyDays, onSave) {
  row.classList.add("editing");
  row.innerHTML = "";

  const form = document.createElement("form");
  form.className = "edit-form";

  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.value = title;
  titleInput.autocomplete = "off";
  form.append(titleInput);

  let daysInput = null;
  if (everyDays !== null) {
    daysInput = document.createElement("input");
    daysInput.type = "number";
    daysInput.min = "1";
    daysInput.value = everyDays;
    form.append("every", daysInput, "days");
  }

  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save";
  form.append(save);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const newTitle = titleInput.value.trim();
    const newDays = daysInput ? parseInt(daysInput.value, 10) : null;
    if (newTitle !== "") onSave(newTitle, newDays >= 1 ? newDays : everyDays);
    saveData();
    renderTasks(); // redraw the list normally
  });

  row.append(form);
  titleInput.focus();
}

// ---------- Drawing the page ----------

function renderTasks() {
  const today = todayString();
  document.getElementById("today-date").textContent = today;
  openRow = null; // the lists are rebuilt below, so nothing is slid open anymore

  // 1. Collect everything that belongs on today's list into one array.
  const items = [];

  for (const p of data.pool) {
    const doneToday = p.lastDone === today;
    if (doneToday || isDue(p, today)) {
      items.push({
        title: p.title,
        done: doneToday,
        doneAt: p.doneAt,
        tag: `every ${p.everyDays} day${p.everyDays === 1 ? "" : "s"}`,
        age: doneToday ? 0 : recurringAge(p, today),
        onToggle: () => toggleRecurring(p, today),
        onDelete: null // recurring tasks are removed from the pool section instead
      });
    }
  }

  for (const t of data.tasks) {
    // Show: tasks added today, unfinished tasks from earlier days (carried over),
    // and tasks finished today. Tasks finished on earlier days disappear.
    if (t.date === today || !t.done || t.doneDate === today) {
      items.push({
        title: t.title,
        done: t.done,
        doneAt: t.doneAt,
        tag: "",
        age: daysBetween(t.date, today), // days since the task was added
        onToggle: () => toggleTask(t, today),
        onEdit: (row) => startEdit(row, t.title, null, (title) => { t.title = title; }),
        onDelete: () => deleteTask(t)
      });
    }
  }

  // 2. Sort: unfinished first, finished at the bottom
  //    (the most recently finished one goes to the very bottom).
  items.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) return a.doneAt - b.doneAt;
    return 0; // keep unfinished ones in their original order
  });

  // 3. Turn each item into a line on the page.
  const list = document.getElementById("todo-list");
  list.innerHTML = ""; // clear the old list first
  if (items.length === 0) {
    list.innerHTML = '<li class="empty">Nothing to do today 🎉</li>';
  }
  for (const item of items) {
    const li = document.createElement("li");
    if (item.done) li.classList.add("done"); // the CSS rule "li.done" adds the strikethrough

    const row = document.createElement("div");
    row.className = "row";

    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = item.done;
    box.addEventListener("change", item.onToggle);

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = item.title;

    row.append(box, title);

    if (item.tag) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = item.tag;
      row.append(tag);
    }

    // The age box: green when new, turning darker red each day it waits.
    const age = document.createElement("span");
    age.className = "age";
    age.style.background = ageColor(item.age);
    age.title = item.age <= 0 ? "New today" : `Waiting ${item.age} day${item.age === 1 ? "" : "s"}`;
    row.append(age);

    if (item.onDelete) {
      // One-off tasks: swipe left for Edit and Delete.
      makeSwipeable(li, row, [
        { label: "Edit", className: "swipe-edit", onClick: () => item.onEdit(row) },
        { label: "Delete", className: "swipe-delete", onClick: item.onDelete }
      ]);
    } else {
      li.append(row); // recurring tasks: edited/removed in the pool section instead
    }
    list.append(li);
  }

  renderPool();
}

function renderPool() {
  const list = document.getElementById("pool-list");
  list.innerHTML = "";
  for (const p of data.pool) {
    const li = document.createElement("li");
    const row = document.createElement("div");
    row.className = "row";

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = p.title;

    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = `every ${p.everyDays} day${p.everyDays === 1 ? "" : "s"}` +
                      (p.lastDone ? ` · last done ${p.lastDone}` : " · never done");

    row.append(title, tag);

    // Swipe left, then tap Edit (name and days) or Delete (remove from the pool).
    makeSwipeable(li, row, [
      {
        label: "Edit", className: "swipe-edit",
        onClick: () => startEdit(row, p.title, p.everyDays, (title, days) => {
          p.title = title;
          p.everyDays = days;
        })
      },
      {
        label: "Delete", className: "swipe-delete",
        onClick: () => {
          data.pool = data.pool.filter(x => x.id !== p.id);
          saveData();
          renderTasks();
        }
      }
    ]);
    list.append(li);
  }
}

// ---------- What happens when you click things ----------

function toggleRecurring(p, today) {
  if (p.lastDone === today) {
    // Un-ticking: go back to the date it was done before today.
    p.lastDone = p.previousLastDone;
  } else {
    // Ticking: remember the old date (in case you un-tick), then mark done today.
    p.previousLastDone = p.lastDone;
    p.lastDone = today;
    p.doneAt = Date.now();
  }
  saveData();
  renderTasks();
}

function toggleTask(t, today) {
  t.done = !t.done;
  t.doneDate = t.done ? today : null;
  t.doneAt = t.done ? Date.now() : 0;
  saveData();
  renderTasks();
}

function deleteTask(t) {
  data.tasks = data.tasks.filter(x => x.id !== t.id);
  saveData();
  renderTasks();
}

// The text bar: pressing Enter or clicking "Add" submits the form.
document.getElementById("add-form").addEventListener("submit", (event) => {
  event.preventDefault(); // stop the browser from reloading the page (its default for forms)
  const input = document.getElementById("new-task");
  const text = input.value.trim();
  if (text === "") return; // ignore empty input
  data.tasks.push({ id: makeId(), title: text, date: todayString(), done: false, doneDate: null, doneAt: 0 });
  input.value = "";
  saveData();
  renderTasks();
});

// Adding a new recurring task to the pool.
document.getElementById("pool-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const titleInput = document.getElementById("pool-title");
  const daysInput = document.getElementById("pool-days");
  const title = titleInput.value.trim();
  const everyDays = parseInt(daysInput.value, 10);
  if (title === "" || !(everyDays >= 1)) return;
  data.pool.push({ id: makeId(), title, everyDays, lastDone: null, previousLastDone: null, doneAt: 0, added: todayString() });
  titleInput.value = "";
  saveData();
  renderTasks();
});

// Draw the tasks for the first time.
renderTasks();

// If the date changes while the app stays open (e.g. after midnight),
// redraw when you come back to it, so the right tasks appear.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderTasks();
});
