const STORAGE_KEY = 'habits';
const THEME_KEY = 'theme';

// Confetti tuning. CONFETTI_MS matches the animation duration in style.css and
// sets how long a completed row is held on screen; the burst nodes live slightly
// longer so the last (delayed) pieces finish before cleanup.
const CONFETTI_COUNT = 24;
const CONFETTI_MS = 700;
const CONFETTI_CLEANUP_MS = 900;
const ROW_FADE_MS = 250;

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

// Habit IDs kept visible past the current filter while their confetti plays.
// Value is the phase: 'celebrating' (solid) or 'leaving' (fading out).
const gracedHabits = new Map();

// Pending exit timers per habit ID, so unchecking or removing a habit
// mid-celebration can cancel them instead of leaving the row stranded.
const graceTimers = new Map();

// When each fading row began its exit. render() rebuilds every row, which would
// restart the fade from full opacity — checking another habit mid-fade would
// make the departing row flash back into view. Storing the start lets the
// rebuilt row resume via a negative animation-delay.
const leaveStartedAt = new Map();

const listEl = document.getElementById('habit-list');
const inputEl = document.getElementById('habit-input');
const addBtn = document.getElementById('add-btn');
const themeToggleEl = document.getElementById('theme-toggle');
const filterBtns = document.querySelectorAll('[data-filter]');
const sortToggleEl = document.getElementById('sort-toggle');
const fxLayerEl = document.getElementById('fx-layer');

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

// Returns true if the visitor has asked the OS to minimise animation.
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Cancels any pending exit timers for a habit and drops its grace entry, so the
// row goes back to obeying the current filter immediately.
function clearGrace(id) {
  const timers = graceTimers.get(id);
  if (timers) timers.forEach(clearTimeout);
  graceTimers.delete(id);
  gracedHabits.delete(id);
  leaveStartedAt.delete(id);
}

// Fires a confetti burst centred on the given viewport coordinates. The pieces
// live in #fx-layer rather than in the list, so they survive the re-render that
// follows a habit being checked — and play even if its row is filtered away.
function spawnConfetti(x, y) {
  const burst = document.createElement('div');
  burst.className = 'confetti-burst';
  burst.style.setProperty('--x', x + 'px');
  burst.style.setProperty('--y', y + 'px');

  for (let i = 0; i < CONFETTI_COUNT; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    // Only the fan index is set here; style.css derives angle, colour and spin.
    piece.style.setProperty('--i', i);
    burst.appendChild(piece);
  }

  fxLayerEl.appendChild(burst);
  setTimeout(() => burst.remove(), CONFETTI_CLEANUP_MS);
}

// Celebrates a habit just marked done: holds its row on screen past the current
// filter, bursts confetti from the checkbox, then fades the row out if the
// filter no longer wants it. Reads the checkbox position before re-rendering,
// since render() replaces every row and would invalidate the element.
function celebrate(habit, checkboxEl) {
  const rect = checkboxEl.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;

  clearGrace(habit.id);
  gracedHabits.set(habit.id, 'celebrating');
  render();
  spawnConfetti(x, y);

  const exitTimer = setTimeout(() => {
    // Belongs in this view anyway (e.g. the All list): just release the hold.
    if (matchesFilter(habit)) {
      clearGrace(habit.id);
      return;
    }
    gracedHabits.set(habit.id, 'leaving');
    leaveStartedAt.set(habit.id, performance.now());
    render();
    const removeTimer = setTimeout(() => {
      clearGrace(habit.id);
      render();
    }, ROW_FADE_MS);
    graceTimers.set(habit.id, [removeTimer]);
  }, CONFETTI_MS);

  graceTimers.set(habit.id, [exitTimer]);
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

  // Habits mid-celebration are exempt from the filter so their row stays put
  // while the confetti plays. matchesFilter itself is left pure.
  const visible = habits.filter(h => matchesFilter(h) || gracedHabits.has(h.id));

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
    if (gracedHabits.get(habit.id) === 'leaving') {
      li.classList.add('leaving');
      // Resume the fade where it left off rather than restarting it.
      const elapsed = performance.now() - (leaveStartedAt.get(habit.id) || 0);
      li.style.setProperty('--leave-offset', -Math.min(elapsed, ROW_FADE_MS) + 'ms');
    }

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = habit.done;
    checkbox.addEventListener('change', () => {
      habit.done = checkbox.checked;
      saveHabits(habits);
      if (habit.done && !prefersReducedMotion()) {
        celebrate(habit, checkbox);
      } else {
        clearGrace(habit.id);
        render();
      }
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
      clearGrace(habit.id);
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
