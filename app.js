const STORAGE_KEY = 'habits';
const THEME_KEY = 'theme';

// Reads the saved habits array from localStorage, or returns an empty array if none exists.
function loadHabits() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

// Writes the current habits array to localStorage so it survives a browser restart.
function saveHabits(habits) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
}

let habits = loadHabits();

// ID of the habit currently being edited, or null if none is being edited.
let editingId = null;

// The active list filter: 'all', 'active' (not done), or 'completed' (done).
let currentFilter = 'all';

// Whether the "All" view groups habits by status (active first, completed last).
let sortByStatus = false;

const listEl = document.getElementById('habit-list');
const inputEl = document.getElementById('habit-input');
const addBtn = document.getElementById('add-btn');
const themeToggleEl = document.getElementById('theme-toggle');
const filterBtns = document.querySelectorAll('[data-filter]');
const sortToggleEl = document.getElementById('sort-toggle');

// Applies the given theme ('dark' or 'light') to the page and updates the toggle button's label and state.
function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.body.classList.toggle('dark', isDark);
  themeToggleEl.textContent = isDark ? '☀️ Light' : '🌙 Dark';
  themeToggleEl.setAttribute('aria-pressed', String(isDark));
}

// Reads the saved theme from localStorage (defaulting to 'light') and applies it.
function loadTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  applyTheme(saved === 'dark' ? 'dark' : 'light');
}

// Switches between dark and light themes, persists the choice, and applies it.
function toggleTheme() {
  const next = document.body.classList.contains('dark') ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
}

// Returns true if the given habit should be shown under the current filter.
function matchesFilter(habit) {
  if (currentFilter === 'active') return !habit.done;
  if (currentFilter === 'completed') return habit.done;
  return true;
}

// Reflects the current grouping state on the Group button (label, active style, aria).
function updateSortButton() {
  sortToggleEl.textContent = sortByStatus ? '⇅ Grouped' : '⇅ Group';
  sortToggleEl.classList.toggle('active', sortByStatus);
  sortToggleEl.setAttribute('aria-pressed', String(sortByStatus));
}

// Sets the active filter, gates grouping to the All view, and re-renders the list.
function setFilter(filter) {
  currentFilter = filter;
  filterBtns.forEach(btn => {
    const isActive = btn.dataset.filter === filter;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
  // Grouping only works in the All view: disable the Group button elsewhere and
  // turn grouping off when leaving All.
  sortToggleEl.disabled = filter !== 'all';
  if (filter !== 'all' && sortByStatus) {
    sortByStatus = false;
    updateSortButton();
  }
  render();
}

// Toggles status grouping on/off and re-renders.
function toggleSort() {
  sortByStatus = !sortByStatus;
  updateSortButton();
  render();
}

// Saves the trimmed edit-input value as the habit's new name and exits edit mode.
function saveEdit(habit, editInput) {
  const newName = editInput.value.trim();
  if (newName) {
    habit.name = newName;
    saveHabits(habits);
  }
  editingId = null;
  render();
}

// Rebuilds the habit list in the DOM from the current in-memory habits array.
function render() {
  listEl.innerHTML = '';

  if (habits.length === 0) {
    const msg = document.createElement('p');
    msg.className = 'empty-msg';
    msg.textContent = 'No habits yet. Add one above.';
    listEl.appendChild(msg);
    return;
  }

  const visible = habits.filter(matchesFilter);

  // Group by status in the "All" view when enabled: active first, completed last.
  // Sort is stable and runs on the filtered copy, so stored order is untouched.
  if (sortByStatus && currentFilter === 'all') {
    visible.sort((a, b) => Number(a.done) - Number(b.done));
  }

  if (visible.length === 0) {
    const msg = document.createElement('p');
    msg.className = 'empty-msg';
    msg.textContent = currentFilter === 'active'
      ? 'No active habits.'
      : 'No completed habits.';
    listEl.appendChild(msg);
    return;
  }

  visible.forEach(habit => {
    const li = document.createElement('li');
    li.className = 'habit' + (habit.done ? ' done' : '');

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = habit.done;
    checkbox.addEventListener('change', () => {
      habit.done = checkbox.checked;
      saveHabits(habits);
      render();
    });

    li.appendChild(checkbox);

    if (editingId === habit.id) {
      const editInput = document.createElement('input');
      editInput.type = 'text';
      editInput.className = 'edit-input';
      editInput.value = habit.name;
      editInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') saveEdit(habit, editInput);
        if (e.key === 'Escape') {
          editingId = null;
          render();
        }
      });

      const saveBtn = document.createElement('button');
      saveBtn.className = 'save-btn';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', () => saveEdit(habit, editInput));

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'cancel-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        editingId = null;
        render();
      });

      li.appendChild(editInput);
      li.appendChild(saveBtn);
      li.appendChild(cancelBtn);
      listEl.appendChild(li);
      editInput.focus();
      return;
    }

    const name = document.createElement('span');
    name.className = 'habit-name';
    name.textContent = habit.name;

    const editBtn = document.createElement('button');
    editBtn.className = 'edit-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      editingId = habit.id;
      render();
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'remove-btn';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      habits = habits.filter(h => h.id !== habit.id);
      saveHabits(habits);
      render();
    });

    li.appendChild(name);
    li.appendChild(editBtn);
    li.appendChild(removeBtn);
    listEl.appendChild(li);
  });
}

// Reads the text field, adds a new habit if it's non-empty, and re-renders.
function addHabit() {
  const name = inputEl.value.trim();
  if (!name) return;
  habits.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2), name, done: false });
  saveHabits(habits);
  inputEl.value = '';
  inputEl.focus();
  render();
}

addBtn.addEventListener('click', addHabit);
inputEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') addHabit();
});
themeToggleEl.addEventListener('click', toggleTheme);
filterBtns.forEach(btn => {
  btn.addEventListener('click', () => setFilter(btn.dataset.filter));
});
sortToggleEl.addEventListener('click', toggleSort);

loadTheme();
render();
