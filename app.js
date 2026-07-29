const STORAGE_KEY = 'habits';
const THEME_KEY = 'theme';
const FX_KEY = 'fxSettings';

// Bounds for the tunable celebration settings. These mirror the min/max on the
// range inputs in index.html, and are enforced again on load so a hand-edited
// localStorage cannot produce a 90-second burst or a negative piece count.
const FX_LIMITS = {
  burstMs: { min: 200, max: 2000 },
  pieces: { min: 6, max: 60 },
};

// Defaults reproduce the original hardcoded effect. Sound starts off: a page
// that makes noise unprompted on first use is hostile.
const FX_DEFAULTS = { enabled: true, burstMs: 700, pieces: 24, sound: false };

// How long a row fades out for once the burst has finished. Independent of the
// burst duration, so it stays a constant.
const ROW_FADE_MS = 250;

// The largest per-piece launch delay, as a fraction of the burst duration. The
// nth-child delay rules in style.css scale by this same factor, so the two must
// be changed together.
const MAX_PIECE_DELAY_RATIO = 0.12;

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

// Clamps a value into a range, falling back to the default if it is not a
// finite number (a hand-edited or corrupt localStorage entry).
function clampSetting(value, min, max, fallback) {
  // Number(null), Number('') and Number(false) are all 0, which would silently
  // clamp to the minimum instead of falling back. Reject them up front. Strings
  // are still accepted, since the range inputs hand back their value as one.
  if (value === null || value === '' || typeof value === 'boolean') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// Reads the saved celebration settings from localStorage, falling back to the
// defaults for anything missing, corrupt or out of range.
function loadFxSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(FX_KEY)) || {};
  } catch (e) {
    saved = {};
  }
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : FX_DEFAULTS.enabled,
    sound: typeof saved.sound === 'boolean' ? saved.sound : FX_DEFAULTS.sound,
    burstMs: clampSetting(saved.burstMs, FX_LIMITS.burstMs.min, FX_LIMITS.burstMs.max, FX_DEFAULTS.burstMs),
    pieces: clampSetting(saved.pieces, FX_LIMITS.pieces.min, FX_LIMITS.pieces.max, FX_DEFAULTS.pieces),
  };
}

// Writes the current celebration settings to localStorage.
function saveFxSettings() {
  localStorage.setItem(FX_KEY, JSON.stringify(fxSettings));
}

let habits = loadHabits();

// Tunable settings for the completion celebration: whether it plays at all,
// how long the burst lasts, how many pieces it throws, and whether it claps.
let fxSettings = loadFxSettings();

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
const fxToggleEl = document.getElementById('fx-toggle');
const fxPanelEl = document.getElementById('fx-panel');
const fxEnabledEl = document.getElementById('fx-enabled');
const fxDurationEl = document.getElementById('fx-duration');
const fxDurationValEl = document.getElementById('fx-duration-val');
const fxPiecesEl = document.getElementById('fx-pieces');
const fxPiecesValEl = document.getElementById('fx-pieces-val');
const fxSoundEl = document.getElementById('fx-sound');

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

// Syncs the settings panel controls and their readouts to the current
// fxSettings. The duration and piece sliders stay usable while confetti is off,
// since turning it back on should restore the values you had chosen.
function applyFxSettings() {
  fxEnabledEl.checked = fxSettings.enabled;
  fxSoundEl.checked = fxSettings.sound;
  fxDurationEl.value = String(fxSettings.burstMs);
  fxPiecesEl.value = String(fxSettings.pieces);
  fxDurationValEl.textContent = fxSettings.burstMs + ' ms';
  fxPiecesValEl.textContent = String(fxSettings.pieces);
}

// Reads the four controls back into fxSettings, persists them and refreshes the
// readouts. The habit list is untouched, so this deliberately does not render().
function updateFxSettings() {
  fxSettings.enabled = fxEnabledEl.checked;
  fxSettings.sound = fxSoundEl.checked;
  fxSettings.burstMs = clampSetting(fxDurationEl.value, FX_LIMITS.burstMs.min, FX_LIMITS.burstMs.max, FX_DEFAULTS.burstMs);
  fxSettings.pieces = clampSetting(fxPiecesEl.value, FX_LIMITS.pieces.min, FX_LIMITS.pieces.max, FX_DEFAULTS.pieces);
  saveFxSettings();
  applyFxSettings();
}

// Shows or hides the settings panel, keeping aria-expanded in step for
// screen readers.
function toggleFxPanel() {
  const open = fxPanelEl.hasAttribute('hidden');
  fxPanelEl.toggleAttribute('hidden', !open);
  fxToggleEl.setAttribute('aria-expanded', String(open));
  fxToggleEl.classList.toggle('active', open);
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

// The shared Web Audio context, created on first use. Browsers block audio
// until a user gesture, and the first clap always follows a checkbox click, so
// creating it lazily means it starts unblocked.
let audioCtx = null;

// Returns the shared AudioContext, creating it on first call. Returns null if
// the browser has no Web Audio support.
function getAudioContext() {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  audioCtx = new Ctor();
  return audioCtx;
}

// Plays one short noise burst: the building block of the clap. Band-passed
// white noise with a sharp exponential decay reads as a hand smack rather than
// a hiss. `at` is an offset in seconds from now.
function playClapBurst(ctx, at, gainPeak) {
  const length = Math.floor(ctx.sampleRate * 0.2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1200;
  filter.Q.value = 1.2;

  const gain = ctx.createGain();
  const start = ctx.currentTime + at;
  gain.gain.setValueAtTime(gainPeak, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);

  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(start);
  source.stop(start + 0.2);
}

// Fires a two-hit clap. Audio is decorative, so any failure is swallowed rather
// than allowed to interrupt marking a habit done.
function playClap() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    // A tab restored from the background can come back suspended.
    if (ctx.state === 'suspended') ctx.resume();
    playClapBurst(ctx, 0, 0.5);
    playClapBurst(ctx, 0.03, 0.35);
  } catch (e) {
    /* no sound is fine; never break the habit list over it */
  }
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
  const { burstMs, pieces } = fxSettings;

  const burst = document.createElement('div');
  burst.className = 'confetti-burst';
  burst.style.setProperty('--x', x + 'px');
  burst.style.setProperty('--y', y + 'px');
  // Duration and count are set per burst rather than on :root so a burst
  // already in flight keeps its own timing if the sliders move while it plays.
  // --count also drives the fan angle, which would otherwise gap or overlap.
  burst.style.setProperty('--burst-ms', burstMs + 'ms');
  burst.style.setProperty('--count', pieces);

  for (let i = 0; i < pieces; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    // Only the fan index is set here; style.css derives angle, colour and spin.
    piece.style.setProperty('--i', i);
    burst.appendChild(piece);
  }

  fxLayerEl.appendChild(burst);
  // The last pieces launch a fraction of the duration late, so cleanup has to
  // trail the burst by that much plus a margin.
  const cleanupMs = Math.round(burstMs * (1 + MAX_PIECE_DELAY_RATIO)) + 120;
  setTimeout(() => burst.remove(), cleanupMs);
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
  }, fxSettings.burstMs);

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
      // Celebrating at all is gated on the master toggle; the visual half is
      // gated again on reduced motion, which the OS wins. The clap is not
      // motion, so it still plays when only the animation is suppressed.
      const celebrating = habit.done && fxSettings.enabled;
      if (celebrating && fxSettings.sound) playClap();

      if (celebrating && !prefersReducedMotion()) {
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
fxToggleEl.addEventListener('click', toggleFxPanel);
// 'input' rather than 'change' so the readouts track the slider as it is dragged.
[fxEnabledEl, fxSoundEl, fxDurationEl, fxPiecesEl].forEach(el => {
  el.addEventListener('input', updateFxSettings);
});

loadTheme();
applyFxSettings();
render();
