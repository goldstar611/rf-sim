# Playwright notes for this repo

Lessons from writing `tests/e2e.spec.ts` (6 tests). Run with `npm run test:e2e`
(auto-starts vite on :5173, reuses an existing server).

## Session gate
- Playwright is heavyweight; under a local model skip it by default and use
  `npm run smoke` + `npm run smoke:store`. Ask before running under doubt.

## Selectors
- Node name `<input>`s have no label — accessible name is the **placeholder**
  (block label, e.g. "Sine Source"), not the user-visible name ("Carrier").
  Prefer `[data-id="..."]` scoping: nodes keep engine-style ids
  (`sineSource-1`, `stft-4`); toolbar-added blocks need `[data-id^="type-"]`.
- **Chorded menu items have spaces in their accessible name.** Chromium inserts
  a space at each `.key-underline` span boundary: "STFT" → "S T FT",
  "Lowpass Filter" → "L owpass Filter". Use the `menuName()` helper in the spec
  (whitespace-tolerant regex). Toolbar buttons are unaffected ("Utility" works).
- Plain (non-chorded) items ("Undo", "Redo", "Reset", "autoscale", "pan y")
  match normally.
- Node drags: grab `.block-cat` (not the name input — it is editable/nodrag);
  plain mouse down/move/up works through React Flow's d3-drag.
- Wire connections: mouse down on a `.react-flow__handle`, move in steps to the
  target handle, up. The hovered handle gains `port-valid` / `port-invalid`
  (assert class with a regex) — valid/invalid rings come from `useConnection`
  state, so they lag a frame or two; `toHaveClass` retries.

## Traps
- **`page.addInitScript` has no module scope.** Scripts are serialized source;
  module consts (e.g. `STORAGE_KEY`) throw `ReferenceError` inside the page —
  silently, on the next navigation. Inline string literals in init scripts.
- **Toolbar-added blocks spawn at canvas center + jitter** and can overlap
  existing nodes (later nodes paint on top). Playwright clicks/pointer actions
  retry *forever* on hit-target failure → full test timeout with no error.
  Drag the new nodes apart (by `.block-cat`) before wiring or clicking them.
- **`fitView` (key `a`) animates.** Take `boundingBox()` only after a settle
  wait (~300 ms) or the boxes are mid-animation and pointer targets miss.
- `setInputFiles` buffer payloads must be `Buffer.from(...)`, not strings.
- Modifiers persist: `keyboard.down('Shift')` + `mouse.wheel` makes the wheel
  shiftKey; remember `keyboard.up('Shift')` before the next plain wheel.
- Keyboard undo targets `document` and is guarded by `isEditableTarget` —
  blur first after typing (click `.toolbar-hint`) or Ctrl+Z becomes native
  input undo.

## Observing app state
- The UI exposes almost no state; the observable is the **localStorage doc**
  (`web-rf-sim.graph`, 300 ms autosave debounce). Assert with
  `expect.poll` + a predicate (see `pollDoc` in the spec) — plot view state
  (`auto`, `view.{start,end,yMin,yMax}`, `panY`) proves pan/zoom/autoscale and
  undo/redo without inspecting canvas internals.
- One exception: canvas rendering is verified by pixel sums via
  `getImageData` (scale CSS coords by `devicePixelRatio`).
- History is LIFO and **redo replays chronologically**: after N undos the
  first redo restores the *earliest* undone state, not the last.
- View spans clamp at plot edges (`nx0 = clamp(..., 0, extent - span)`), so
  assert "the value moved", not exact expected positions, when near an edge.
