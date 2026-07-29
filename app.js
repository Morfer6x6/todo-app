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

// Applause tuning. The crowd is sized by rate rather than a fixed count, so the
// density stays the same whatever length you pick — a longer celebration means
// more claps, not slower ones. CLAP_MAX bounds the node count on long bursts.
const CLAPS_PER_SECOND = 30;
const CLAP_MIN = 2;
const CLAP_MAX = 96;

// Per-clap variation. Identical claps read as one person repeating themselves,
// so each gets its own filter centre, decay and level.
const CLAP_FREQ_MIN = 900;
const CLAP_FREQ_MAX = 2000;
const CLAP_DECAY_MIN = 0.12;
const CLAP_DECAY_MAX = 0.20;

// Fractions of the applause at which the crowd reaches full volume and starts
// dying down. A real room swells and tapers; it does not start and stop flat.
const CLAP_SWELL_END = 0.15;
const CLAP_TAPER_START = 0.65;

// Seconds of white noise generated once and shared by every clap.
const NOISE_BUFFER_SECONDS = 1;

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
const clearBtnEl = document.getElementById('clear-completed');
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

// The burst from the most recent slider preview, so the next one can replace it
// instead of stacking. Null once it has been cleaned up.
let previewBurst = null;

// Fires the celebration at a point on screen, applying the gates every caller
// needs: applause rides on its own setting, confetti additionally needs the
// visual toggle and is suppressed when the OS asks for reduced motion. Returns
// the burst element, or null when no confetti was drawn.
function celebrateAt(x, y) {
  if (fxSettings.sound) playApplause();
  if (!fxSettings.enabled || prefersReducedMotion()) return null;
  spawnConfetti(x, y);
  return fxLayerEl.lastElementChild;
}

// Centre of an element in viewport coordinates, which is what spawnConfetti
// expects.
function centreOf(el) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Fires a sample celebration from a slider, so the settings can be tuned
// without marking a real habit done. Bound to 'change' rather than 'input',
// which fires on release and so debounces a drag for free.
function previewCelebration(sliderEl) {
  // Drop a preview still in flight, so tweaking repeatedly shows the latest
  // settings rather than piling bursts on top of each other. Only previews are
  // tracked this way; bursts from real habits are left alone.
  if (previewBurst) previewBurst.remove();

  // Anchor the burst on the slider thumb, so the preview comes from the control
  // being adjusted rather than from nowhere in particular.
  const rect = sliderEl.getBoundingClientRect();
  const min = Number(sliderEl.min);
  const fraction = (Number(sliderEl.value) - min) / (Number(sliderEl.max) - min);
  previewBurst = celebrateAt(rect.left + fraction * rect.width, rect.top + rect.height / 2);
}

// Shows or hides the settings panel, keeping aria-expanded in step for
// screen readers.
function toggleFxPanel() {
  const open = fxPanelEl.hasAttribute('hidden');
  fxPanelEl.toggleAttribute('hidden', !open);
  fxToggleEl.setAttribute('aria-expanded', String(open));
  fxToggleEl.classList.toggle('active', open);
}

// How long the Clear button waits for the confirming second click before it
// gives up and returns to its normal label.
const CLEAR_CONFIRM_MS = 3000;

// Pending timer that reverts the Clear button out of its confirming state.
let clearConfirmTimer = null;

// Returns how many habits are currently marked done.
function countCompleted() {
  return habits.filter(h => h.done).length;
}

// Takes the Clear button out of its confirming state and cancels the timer that
// would have done so on its own.
function resetClearConfirm() {
  if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
  clearConfirmTimer = null;
  clearBtnEl.classList.remove('confirming');
}

// Refreshes the Clear button's label, count and enabled state, and drops any
// half-finished confirmation. Called from render() before its empty-list early
// return, so the button is still updated when the last habit disappears.
function updateClearButton() {
  const done = countCompleted();
  resetClearConfirm();
  // Kept short so all four controls fit the filter row on one line; the
  // neighbouring "Completed" filter supplies the missing word.
  clearBtnEl.textContent = 'Clear (' + done + ')';
  clearBtnEl.disabled = done === 0;
}

// Removes every completed habit, but only on a second click: the first click
// arms the button and it disarms itself after CLEAR_CONFIRM_MS. Deleting a
// dozen rows at once has no undo, so it should not be one stray click away.
function clearCompleted() {
  if (countCompleted() === 0) return;

  if (!clearBtnEl.classList.contains('confirming')) {
    clearBtnEl.classList.add('confirming');
    clearBtnEl.textContent = 'Sure? (' + countCompleted() + ')';
    clearConfirmTimer = setTimeout(() => {
      resetClearConfirm();
      updateClearButton();
    }, CLEAR_CONFIRM_MS);
    return;
  }

  // Read the button's position before anything re-renders, per the same rule
  // the row celebration follows.
  const origin = centreOf(clearBtnEl);

  // Cancel any celebration still running for these habits before they go, or
  // their timers would fire against rows that no longer exist.
  habits.filter(h => h.done).forEach(h => clearGrace(h.id));
  habits = habits.filter(h => !h.done);
  saveHabits(habits);
  resetClearConfirm();
  render();

  // Clearing a batch of finished habits is worth the same celebration as
  // finishing one. Fired after render() so it is not wiped by the rebuild.
  celebrateAt(origin.x, origin.y);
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

// The shared noise buffer, cached per context. Filling one buffer per clap
// would mean hundreds of thousands of Math.random() calls on the main thread
// for a single applause; instead every clap reads the same noise from a
// different random offset, which is just as varied and costs nothing.
let noiseBuffer = null;
let noiseBufferCtx = null;

// Returns the shared white-noise buffer, generating it on first use. Keyed on
// the context so an OfflineAudioContext (used by the tests) gets its own.
function getNoiseBuffer(ctx) {
  if (noiseBuffer && noiseBufferCtx === ctx) return noiseBuffer;
  const length = Math.floor(ctx.sampleRate * NOISE_BUFFER_SECONDS);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  noiseBufferCtx = ctx;
  return buffer;
}

// Returns a random number in [min, max).
function randBetween(min, max) {
  return min + Math.random() * (max - min);
}

// Schedules one clap at absolute time `at` on the context clock. Band-passed
// noise with a sharp exponential decay reads as a hand smack rather than a
// hiss, and the panner places this clapper somewhere in the stereo field —
// which is what makes a crowd sound like a crowd instead of one fast clapper.
function scheduleClap(ctx, dest, at) {
  const decay = randBetween(CLAP_DECAY_MIN, CLAP_DECAY_MAX);
  const buffer = getNoiseBuffer(ctx);
  // Start somewhere random in the shared noise so no two claps are identical.
  const offset = Math.random() * (NOISE_BUFFER_SECONDS - decay);

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = randBetween(CLAP_FREQ_MIN, CLAP_FREQ_MAX);
  filter.Q.value = 1.2;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(randBetween(0.5, 1), at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);

  const panner = ctx.createStereoPanner();
  panner.pan.value = randBetween(-0.8, 0.8);

  source.connect(filter).connect(gain).connect(panner).connect(dest);
  source.start(at, offset, decay);
}

// Applauds for exactly as long as the celebration lasts, with a crowd sized by
// that length. Everything is scheduled up front on the audio clock, so it needs
// no timers and cannot drift. Audio is decorative, so any failure is swallowed
// rather than allowed to interrupt marking a habit done.
function playApplause(ctx = getAudioContext(), seconds = fxSettings.burstMs / 1000) {
  try {
    if (!ctx) return null;
    // A tab restored from the background can come back suspended.
    if (ctx.state === 'suspended') ctx.resume();

    const count = Math.min(CLAP_MAX, Math.max(CLAP_MIN, Math.round(seconds * CLAPS_PER_SECOND)));
    const start = ctx.currentTime;

    // Overlapping claps sum, so the master pulls back to stop them clipping.
    // The attenuation depends on how many claps sound *at once*, which is
    // CLAPS_PER_SECOND x the average decay — a constant. Scaling by the total
    // count instead would make a long applause quieter than a short one, when
    // the two should differ in length only. Noise sums as sqrt, hence sqrt.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -6;
    compressor.ratio.value = 4;
    const master = ctx.createGain();
    master.connect(compressor).connect(ctx.destination);

    const overlap = CLAPS_PER_SECOND * (CLAP_DECAY_MIN + CLAP_DECAY_MAX) / 2;
    const peak = 1.6 / Math.sqrt(overlap);
    master.gain.setValueAtTime(0.0001, start);
    master.gain.linearRampToValueAtTime(peak, start + seconds * CLAP_SWELL_END);
    master.gain.setValueAtTime(peak, start + seconds * CLAP_TAPER_START);
    master.gain.linearRampToValueAtTime(0.0001, start + seconds);

    // One clap per slot, placed randomly inside it. Evenly spacing them would
    // sound mechanical; placing them uniformly at random would clump and leave
    // audible holes. Per-slot jitter gives an irregular but gapless crowd.
    const slot = seconds / count;
    for (let i = 0; i < count; i++) {
      scheduleClap(ctx, master, start + (i + Math.random()) * slot);
    }
    return count;
  } catch (e) {
    /* no sound is fine; never break the habit list over it */
    return null;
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

  // Before the early return below, so clearing the last habit still disables
  // the button rather than leaving it stuck on its previous count.
  updateClearButton();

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
      // Confetti and applause gate independently: either can be enjoyed without
      // the other. Reduced motion suppresses only the visual, since sound is
      // not animation. With no burst to watch there is nothing to hold the row
      // for, so applause alone does not delay the list.
      if (habit.done && fxSettings.sound) playApplause();

      if (habit.done && fxSettings.enabled && !prefersReducedMotion()) {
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
clearBtnEl.addEventListener('click', clearCompleted);
fxToggleEl.addEventListener('click', toggleFxPanel);
// 'input' rather than 'change' so the readouts track the slider as it is dragged.
[fxEnabledEl, fxSoundEl, fxDurationEl, fxPiecesEl].forEach(el => {
  el.addEventListener('input', updateFxSettings);
});
// 'change' fires once on release, so a drag previews only its final value.
[fxDurationEl, fxPiecesEl].forEach(el => {
  el.addEventListener('change', () => previewCelebration(el));
});

loadTheme();
applyFxSettings();
render();
