# HANDOFF.md

Session handoff notes for the next agent. **Read `AGENTS.md` first** — it is
the authoritative machine-readable contract (stack, commands, engine
invariants, block registry, conventions). This file only records what an
agent would otherwise have to re-discover by reading every source file.
When you finish a session, update both files.

## State of the project

Stable and verified: `npm run lint` clean, `npm run build` succeeds,
`npx -y tsx scripts/smoke.ts` passes all 23 checks. No git repo initialized;
no uncommitted-change tracking — diff against the descriptions below if in
doubt. `dist/` in the tree is current (contains the resampler).

## What the last session did (in order)

1. **Code review + AGENTS.md creation** — full review of all sources; findings
   below marked *fixed* or *open*. Created AGENTS.md as the project contract.
2. **Delete key** (fixed) — `deleteKeyCode={['Delete', 'Backspace']}` set on
   `<ReactFlow>` in `src/App.tsx`; toolbar hint updated.
3. **Rewire prevention** (fixed) — one edge per target handle, enforced at two
   levels: target `Handle` gets `isConnectable={!isWired(p.key)}` in
   `BlockNode.tsx`, and `isValidConnection` on `<ReactFlow>` in `App.tsx`
   rejects connections into an already-wired handle (takes `Connection | Edge`
   — the callback receives both types, hence the `?? null` normalization).
   Rewiring requires deleting the existing edge first.
4. **Sample-rate policy** (fixed, user chose "error + resampler block now") —
   **No implicit resampling anywhere.** `evaluate()` errors any node whose
   inputs arrive at multiple rates (`'sample rate mismatch (X Hz vs Y Hz) —
   connect a resampler block'`) and skips it. New `resampler` block converts
   any input to `ctx.sampleRate` (linear interpolation, pass-through when
   rates already match). This required: new `'utility'` value in
   `BlockCategory` (`types.ts`), `CATEGORY_ORDER` in `Toolbar.tsx`, and
   `--cat-utility` / `.cat-utility` / `.tbtn.cat-utility` rules in
   `index.css`.
5. **Cleanup** (fixed) — duplicated `num()` param helpers from
   `sineSource.ts`/`amModulator.ts` hoisted to `src/engine/params.ts`;
   O(n²) cycle check in `evaluate.ts` replaced with a `Set`; `sineSource`
   now reports `duration = n / sampleRate` (actual sample span) like the
   modulator.
6. **Smoke tests** — `scripts/smoke.ts` gained resampler tests (rate
   conversion, pass-through identity via object reference) and rate-mismatch
   tests using a test-only `doubleRate` block registered inside the script
   itself (emits a signal at `2 × ctx.sampleRate`; trick worth reusing —
   sources only emit ctx rate, so a fake block is the easiest way to force a
   mismatch in tests).

## Known open items (minor, all cosmetic or future-proofing)

- **Parameterless blocks look clipped**: `resampler` (no params) renders a
  ~30 px node while `PORT_TOP = 46` puts its handles below the node edge.
  Fix by giving `BlockNode.tsx` a min-height or placeholder body for
  `def.params.length === 0 && def.type !== 'timeGraph'`.
- **TimePlot min/max sampling stride**: `TimePlot.tsx` computes y-min/max
  with a stride of ~2000 samples, so extremes can be missed by up to one
  stride. Drawing is strided by design (perf); the *stats* loop could be
  full-range instead.
- **Resampler is preview-grade**: no anti-alias filter (documented in
  AGENTS.md). A proper polyphase resampler is the obvious upgrade path.
- **No persistence**: graph is lost on reload. Export/import (JSON) is the
  natural next feature and has never been discussed with the user.
- **`num()` clamping**: blocks fall back to defaults on NaN but do not clamp
  out-of-range values (knob UI clamps, direct param writes could bypass).

## Environment quirks that cost us time

- **`node scripts/smoke.ts` fails** with ERR_MODULE_NOT_FOUND: the script's
  imports are extensionless. Use `npx -y tsx scripts/smoke.ts`.
- **Stale toolbar after adding a block**: block registration is a
  side-effectful import; HMR does not re-run it reliably. Restart `npm run
  dev` (or rebuild + restart `npm run preview`) when a new block doesn't
  appear.
- **`dist/` is the deploy artifact** (user deploys it as static files). Any
  source change requires `npm run build` for the deployed copy.
- React Flow v13 uses `NodeChangeset.applyTo(prev)` — there is no
  `applyNodeChanges` in this version's store wiring.

## Verification checklist

```bash
npm run lint                 # oxlint, must be clean (no comments in code)
npm run build                # tsc -b && vite build
npx -y tsx scripts/smoke.ts  # 23 checks must pass
```

After adding/changing a block or engine behavior: update `AGENTS.md` in the
same change and add smoke assertions.
