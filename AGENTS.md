# AGENTS.md

Machine-readable guide to the `web-rf-sim` project for AI/LLM coding agents.
See also `HANDOFF.md` for session history and open items.

**This document is part of the contract.** Whenever a feature is added,
changed, or removed, update the relevant section here in the same change
(blocks table, engine contract, commands, gotchas). Treat every statement in
this file as an invariant to keep true — if a change invalidates one, either
restore the invariant or rewrite the statement to match the new reality.

## Project summary

A browser-based RF (radio frequency) block-diagram simulator. Users compose a
signal-processing graph on a React Flow canvas (drag blocks, wire ports, tweak
knob parameters) and the engine evaluates the graph offline (not real-time)
into sample buffers that are rendered as time-domain waveforms on canvas
plots. Entirely client-side; no backend, no persistence, no network calls.

## Stack

| Concern     | Choice                                                    |
| ----------- | --------------------------------------------------------- |
| Language    | TypeScript (strict), `"type": "module"`                   |
| UI          | React 19                                                  |
| Graph canvas| @xyflow/react v13 (`NodeChangeset.applyTo` API, not `applyNodeChanges`) |
| State       | Zustand single store (`src/state/store.ts`)               |
| Bundler     | Vite 8 (rolldown), plugin `@vitejs/plugin-react`          |
| Linter      | oxlint (`.oxlintrc.json`)                                 |
| Testing     | Hand-rolled assertion script `scripts/smoke.ts` (no framework) |

## Commands

```bash
npm run dev      # Vite dev server with HMR
npm run build    # tsc -b && vite build -> dist/ (static, offline-runnable artifact)
npm run lint     # oxlint
npm run preview  # serve dist/
npx -y tsx scripts/smoke.ts   # engine smoke tests (plain `node` fails: extensionless imports)
```

- There is no test framework; `scripts/smoke.ts` asserts engine correctness
  (AM math vs closed-form reference, cycle detection, partial graphs) and
  exits non-zero on failure.
- `dist/` output is fully static. Add `base: './'` to `vite.config.ts` if the
  artifact must open via `file://` (current build uses absolute paths).

## Architecture

```
src/engine/        pure DSP core (no React, no DOM)
  types.ts         Signal, ParamDef, BlockDef, EngineNode/Edge, EvalResult
  registry.ts      Map<type, BlockDef>; registerBlock/getBlock/listBlocks/defaultParams
  params.ts        shared num() param-coercion helper (used by blocks)
  evaluate.ts      topological evaluation of node/edge lists
  blocks/          block implementations, self-register on import
    sineSource.ts, amModulator.ts, resampler.ts, timeGraph.ts
    index.ts       imports all blocks (side-effectful; must be imported before defaultParams/evaluate)
src/state/store.ts Zustand store: bridges React Flow <-> engine, owns settings & eval results
src/components/
  BlockNode.tsx    custom node renderer (handles, name field, params or plot)
  Knob.tsx         draggable SVG knob (log/linear, step, shift=fine, dblclick=reset)
  ParamControls.tsx knob/number/select widgets from ParamDef
  TimePlot.tsx     canvas waveform with pan/zoom/autoscale
  Toolbar.tsx      add-block buttons + global Fs/duration settings
scripts/smoke.ts   engine assertions (run with tsx)
```

Data flow: user gesture -> store action -> `evaluate(nodes, edges, settings)`
-> results/inputs/errors stored -> `BlockNode` reads `inputs[id]` for its
sinks/plots.

## Engine contract

- `Signal` = `{ samples: Float32Array, sampleRate, duration }`. `duration`
  always equals the actual sample span (`samples.length / sampleRate`), not
  the requested ctx duration.
- `BlockDef.process(inputs, params, ctx) -> Record<string, Signal | undefined>`.
  Must be pure/synchronous. Return `{}` when required inputs are missing
  (partial graphs are legal, not errors).
- `evaluate()` topologically sorts nodes (Kahn), flags non-reachable nodes as
  `errors[id] = 'cycle detected'`, catches process exceptions per node, and
  wires edges into `inputs[targetHandle]`. **If multiple edges target one
  handle, the last edge in the array wins silently** — the store's
  `onConnect` plus the UI (`isConnectable` on wired handles and
  `isValidConnection` in App.tsx) prevent a second edge into the same target
  handle; rewiring requires deleting the existing edge first.
- **Sample-rate policy (no implicit resampling):** `evaluate()` checks that
  all signals reaching one node share a single sample rate; on mismatch it
  sets `errors[id] = 'sample rate mismatch (...) — connect a resampler
  block'` and skips the node. The `resampler` block converts any input to
  `ctx.sampleRate` (pass-through when rates already match). Caveat: it uses
  plain linear interpolation with **no anti-aliasing filter**, so on
  downsample it aliases near Nyquist and on upsample it rolls off near
  Nyquist — fine for preview-grade signals, not a proper polyphase
  resampler. Blocks themselves do not validate rates.
- Params are `number | string`; blocks coerce via the shared `num()` helper
  (`src/engine/params.ts`) and fall back to defaults on NaN.
  `defaultParams(type)` snapshots ParamDef defaults at registry time.

## Registered blocks

| type          | label        | category   | inputs             | outputs | params                                                            |
| ------------- | ------------ | ---------- | ------------------ | ------- | ----------------------------------------------------------------- |
| `sineSource`  | Sine Source  | `source`   | –                  | signal  | frequency (knob, 10–50000 Hz, log), amplitude (knob 0–2 V), phase (knob 0–360°) |
| `amModulator` | AM Modulator | `modulation`| carrier, message  | signal  | modulationIndex (knob 0–1.5, step 0.01)                           |
| `resampler`   | Resampler    | `utility`  | signal             | signal  | –                                                                 |
| `timeGraph`   | Time Graph   | `sink`     | signal             | –       | – (renders `TimePlot`)                                             |

Default graph (built in `store.ts`): carrier 1 kHz + message 100 Hz -> AM
modulator (μ=0.8) -> time graph. Global settings default: Fs = 100 kHz,
duration = 20 ms (N = 2000 samples).

## Adding a new block

1. Create `src/engine/blocks/<type>.ts` implementing `BlockDef` and call
   `registerBlock(def)` at module top level (duplicate type names throw).
2. Import the file in `src/engine/blocks/index.ts` (side-effect import).
3. Toolbar auto-populates from the registry grouped by `category`
   (`source` | `modulation` | `utility` | `sink`); if you add a category,
   extend `CATEGORY_ORDER` in `Toolbar.tsx` and the `--cat-<name>` /
   `.cat-<name>` / `.tbtn.cat-<name>` rules in `index.css`. Node width is
   232 px unless you extend the special-casing in `BlockNode.tsx`
   (`timeGraph` is special-cased).
4. Add engine assertions to `scripts/smoke.ts` and verify with
   `npx -y tsx scripts/smoke.ts`.

## Conventions & gotchas

- No comments in code (per project style); keep `oxlint` clean.
- React Flow handles use `id` = port key; `Handle` vertical offsets are
  hard-coded (`PORT_TOP`/`PORT_GAP` in BlockNode.tsx) — keep them in sync with
  node layout when adding ports.
- Interactive canvas/knob elements must carry the `nodrag nowheel` classes so
  React Flow doesn't hijack their pointer/wheel events.
- Node/edge IDs come from one shared counter (`nextId`); edge IDs are prefixed
  `e-`, node IDs `<type>-<n>`.
- Deleting nodes works with **Delete or Backspace** (`deleteKeyCode={['Delete', 'Backspace']}`
  in App.tsx, covering mac/Windows/Linux keyboard layouts).
- Do not add dependencies without checking `package.json` first; the runtime
  dependency set is intentionally tiny (react, react-dom, zustand,
  @xyflow/react).
