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

## Do not
- Add npm packages or a `node_modules` folder
- Inline styles in HTML — all styles go in `style.css`