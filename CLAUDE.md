# Habit Tracker

## Stack
- Plain HTML, CSS, JavaScript — no framework, no build step
- Data stored in `localStorage`
- Open `index.html` in Chrome to run the app

## File structure
- `index.html` — markup only
- `style.css` — all styles
- `app.js` — all logic
- `#fx-layer` in `index.html` — full-viewport overlay for transient effects; never intercepts clicks

## Conventions
- Add a comment above each function explaining what it does
- Always confirm with me before adding a new feature or page that wasn't in the original request
- `render()` wipes and rebuilds the whole list, so an animation attached to a row is destroyed on the next state change — and under the Active filter the row is removed outright
- Put transient visual effects in the `#fx-layer` overlay instead, and read an element's coordinates *before* calling `render()`
- Confetti duration and piece count have one source of truth in `fxSettings`; `spawnConfetti()` passes them to CSS as `--burst-ms` and `--count` set *per burst*, so a burst in flight keeps its own timing when the sliders move
- `--count` also drives the fan angle (`360deg / var(--count)`) — a fixed per-piece angle would gap or overlap once the count changes
- Confetti and applause gate independently: `fxSettings.enabled` controls only the visual, `fxSettings.sound` only the audio, and `prefers-reduced-motion` suppresses only the visual
- Applause lasts exactly `fxSettings.burstMs` and is scheduled up front on the audio clock; every clap reads the one shared noise buffer at a random offset, never its own
- Irreversible bulk actions confirm in place — the button arms on the first click and acts on the second, reverting itself after a timeout. No `confirm()`: a native dialog blocks the Chrome extension, so it cannot be verified in the browser
- Anything selected by `[data-filter]` is treated as a filter button (`app.js`) — give non-filter controls in that row their own `id` instead

## Do not
- Add npm packages or a `node_modules` folder
- Inline styles in HTML — all styles go in `style.css`