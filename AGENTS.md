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
into sample buffers and spectra that are rendered as time-domain waveforms and
frequency-domain magnitude plots on canvas. Entirely client-side; no backend, no
network calls; the graph auto-saves to localStorage.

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
npm run dev         # Vite dev server with HMR
npm run build       # tsc -b && vite build -> dist/ (static, offline-runnable artifact)
npm run lint        # oxlint
npm run preview     # serve dist/
npm run smoke       # engine smoke tests (npx tsx scripts/smoke.ts)
npm run smoke:store # Zustand store smoke tests (npx tsx scripts/store-smoke.ts)
npm run test:e2e    # Playwright browser tests (tests/e2e.spec.ts; auto-starts vite dev server)
```

- **Session gate:** Playwright is heavyweight (launches Chromium + vite dev
  server). When running under a **local model** (e.g. LM Studio / Ollama
  sessions), skip it by default and rely on `npm run smoke` +
  `npm run smoke:store` instead; when in doubt or under a cloud/hosted
  model, **ask the user whether Playwright should be used for the session**
  before invoking `npm run test:e2e` or writing new `tests/*.spec.ts` files.
- Playwright (`@playwright/test` devDependency) drives a real Chromium against
  the Vite dev server (`playwright.config.ts` starts/stops it via `webServer`,
  reusing an already-running one). Browsers live in `~/.cache/ms-playwright`
  — run `npx playwright install chromium` after a version bump. Headless
  tests use `chromium_headless_shell`; headed/debug runs use the full
  `chromium` build. Artifacts (trace on failure) land in `test-results/`.
- `tests/e2e.spec.ts` (8 tests) covers the previously hand-verified browser
  behaviors: STFT→Waterfall wiring via drag-connect and wire tool, waterfall
  canvas rendering (pixel check), waterfall autoscale/wheel/drag-pan/pans-y +
  per-gesture undo, waterfall color stability across pan/zoom (whole-
  spectrogram calibration), cross-domain rejection toast + red ring, one-step knob/
  node drags, coalesced name/Fs edits, Alt+F/E menus, add-block chords,
  undo/redo disabled states, Reset/Import undo, and QAM→Constellation wiring
  with a cyan-pixel-class render check. See `PLAYWRIGHT.md` for the
  selector/accessibility traps (chorded menu items get spaces in their
  accessible name — use the `menuName()` helper; `addInitScript` has no
  module scope; drag newly added nodes apart before interacting).
- Node labels ("Sine Source") are `aria-label`s on the per-node name
  `<input>`s, not visible text — select them with
  `getByRole('textbox', { name: ... })`; the visible text is the
  user-assigned node name (e.g. "Carrier").

- There is no test framework; both scripts are hand-rolled assertion suites
  with `check()` + non-zero exit on failure. Plain `node` fails on the
  extensionless imports, so both run through `npx -y tsx`.
- `scripts/smoke.ts` (492 checks) asserts engine correctness (AM math vs
  closed-form reference, ASK/PSK/FSK/QAM symbol-stream closed forms, cycle detection,
  partial graphs, FFT/STFT peaks and
  round-trips, domain mismatch, FFT vs naive-DFT reference, complex
  add/multiply closed forms, complex FFT/IFFT round-trip, analytic signal,
  complex lowpass/delay/awgn/resampler/phaseNoise paths, FM non-unit-carrier
  amplitude, evaluate
  robustness: edge handling, exception containment, last-wins, determinism)
  plus persistence (`parseDoc` / `maxIdCounter`, parseDoc graph hardening,
  settings clamping, viewport bounds,
  `writeDoc` quota errors) and pure history helpers.
- `scripts/store-smoke.ts` (36 checks) exercises the live Zustand store:
  add/undo/redo, one step per gesture (knob/node drag), 400 ms coalescing for
  name/settings, Reset/Import undoability, viewport excluded from history,
  STFT → waterfall wiring, autosave debounce (via the `storage-mock` module
  imported before the store so hydration + autosave hit a Map-backed
  localStorage), and default-params purity across Reset. It calls
  `process.exit()` so the store's autosave timers cannot keep Node alive.
- `dist/` output is fully static. Add `base: './'` to `vite.config.ts` if the
  artifact must open via `file://` (current build uses absolute paths).

## Architecture

```
src/engine/        pure DSP core (no React, no DOM)
  types.ts         Signal, Spectrum, ParamDef, BlockDef, EngineNode/Edge, EvalResult, isSignal/isSpectrum/isSpectrogram, isComplex*, signalSampleCount
  registry.ts      Map<type, BlockDef>; registerBlock/getBlock/listBlocks/defaultParams
  params.ts        shared num() param-coercion helper (used by blocks)
  fft.ts           in-place iterative radix-2 FFT (interleaved re/im pairs)
  windows.ts       shared Hann / Blackman-Harris window samples
  hilbert.ts       shared 63-tap Hann-windowed discrete Hilbert kernel
                   (reflect padding) for analyticSignal + phaseNoise
  evaluate.ts      topological evaluation of node/edge lists
  blocks/          block implementations, self-register on import
    sineSource.ts, amModulator.ts, resampler.ts, timeGraph.ts,
    fft.ts, ifft.ts, freqGraph.ts
  random.ts        shared mulberry32 PRNG + Box-Muller gauss pair (noiseSource, awgn, phaseNoise)
  digital.ts       shared digital-modulation helpers (symbolStream, samplesPerSymbol) for askSource + pskSource + fskSource + qamSource
    index.ts       imports all blocks (side-effectful; must be imported before defaultParams/evaluate)
src/state/store.ts Zustand store: bridges React Flow <-> engine, owns settings, eval results & undo/redo
src/state/history.ts pure undo/redo stack (PersistedDoc snapshots, cap, gesture-free)
src/state/persistence.ts localStorage autosave: versioned graph doc, parse/validate, id-counter restore
src/components/
  BlockNode.tsx    custom node renderer (handles, name field, params or plot)
  Knob.tsx         draggable SVG knob (log/linear, step, shift=fine, dblclick=reset)
  ParamControls.tsx knob/number/select/checkbox widgets from ParamDef
   TimePlot.tsx     canvas waveform (real cyan; complex adds a magenta imag
                    trace + I/Q legend) with pan/zoom/autoscale; the flag is
                    trusted — `complex: true` always draws the Q trace and
                    legend (flat zero line when Q is all zeros)
   FrequencyPlot.tsx canvas spectrum (dB magnitude, autoscale toggle; wheel
                    zoom + drag pan when off; fftshifted −Fs/2…+Fs/2 band for
                    complex spectra)
   WaterfallPlot.tsx canvas spectrogram (time × frequency × dB, autoscale/
                    pan/zoom; fftshifted −Fs/2…+Fs/2 band for complex
                    spectrograms)
   ConstellationPlot.tsx canvas I/Q scatter (I on X, Q on Y; autoscale,
                    drag pan + wheel zoom in manual mode; point budget
                    ~4000 via stride)
  Toolbar.tsx      File/Edit menus + Wire button + per-category add-block dropdowns + Fs/duration
  keyboard.ts      shared isEditableTarget helper (App.tsx + Toolbar.tsx keydown guards)
  Toast.tsx        transient error/warning toast (store-driven, auto-dismiss ~4.5s)
scripts/smoke.ts   engine assertions (run with tsx)
scripts/store-smoke.ts live Zustand store assertions (run with tsx)
```

Data flow: user gesture -> store action -> `evaluate(nodes, edges, settings)`
-> results/inputs/errors stored -> `BlockNode` reads `inputs[id]` for its
sinks/plots.

## Engine contract

- Three signal domains. `Signal` (time) = `{ samples: Float32Array, sampleRate,
  duration }` where `samples` is **interleaved re/im pairs** (length `2N`,
  sample i real at `[2i]`, imaginary at `[2i+1]` — same layout as
  `Spectrum.bins`); `duration` always equals the actual sample span
  (`(samples.length / 2) / sampleRate`), not the requested ctx duration.
  `signalSampleCount(sig)` returns N. `Signal`, `Spectrum`, and `Spectrogram`
  carry an optional `complex?: boolean` flag set by producers (`analyticSignal`,
  `fft`/`stft` propagation, complex-input paths of `awgn`/`phaseNoise`, …);
  absent/false means real (imag components are exactly zero). `Spectrum`
  (freq) = `{ bins: Float32Array, fftSize, sampleRate }` where `bins` is
  interleaved re/im pairs (length `2 * fftSize`, bin k at `[2k], [2k+1]`).
  `Spectrogram` (spectrogram) = `{ frames: Float32Array[], fftSize, sampleRate,
  hopSize }`, one interleaved re/im frame per time step (same bin layout as
  `Spectrum`). Edge payloads are `EdgeSignal = Signal | Spectrum |
  Spectrogram`; narrow with `isSignal()` / `isSpectrum()` / `isSpectrogram()`
  (all accept `undefined`), or classify with `signalDomain()`; complexity
  checks go through `isComplexSignal()` / `isComplexSpectrum()` /
  `isComplexSpectrogram()` (all `undefined`-safe). Complexity is a
  property of the payload, **not** a port domain — time ports accept real and
  complex signals alike.
- `BlockDef.process(inputs, params, ctx) -> Record<string, EdgeSignal | undefined>`.
  Must be pure/synchronous. Return `{}` when required inputs are missing
  (partial graphs are legal, not errors).
- Every `PortDef` carries `domain: 'time' | 'freq' | 'spectrogram'`. `evaluate()` errors any
  node whose incoming signal's domain differs from the target port's declared
  domain (`errors[id] = 'domain mismatch (...)'`) and skips it;
  `isValidConnection` in App.tsx rejects cross-domain edges in the UI (it
  looks up both port defs via the registry).
- `evaluate()` topologically sorts nodes (Kahn), flags every node it cannot
  reach — cycle members and their descendants — as
  `errors[id] = 'cycle detected'`, catches process exceptions per node, and
  wires edges into `inputs[targetHandle]`. **If multiple edges target one
  handle, the last edge in the array wins silently** — the store's
  `onConnect` plus the UI (`isConnectable` on wired handles and
  `isValidConnection` in App.tsx) prevent a second edge into the same target
  handle; rewiring requires deleting the existing edge first.
- **Sample-rate policy (no implicit resampling):** `evaluate()` checks that
  all signals reaching one node share a single sample rate (domain mismatches
  are caught first, so mixed-domain inputs never reach this check); on
  mismatch it sets `errors[id] = 'sample rate mismatch (...) — connect a
  resampler block'` and skips the node. The `resampler` block converts any input to
  `ctx.sampleRate` (pass-through when rates already match). Caveat: it uses
  plain linear interpolation with **no anti-aliasing filter**, so on
  downsample it aliases near Nyquist and on upsample it rolls off near
  Nyquist — fine for preview-grade signals, not a proper polyphase
  resampler. Blocks themselves do not validate rates.
- Params are `number | string | boolean`; blocks coerce numeric params via the
  shared `num()` helper
  (`src/engine/params.ts`) and fall back to defaults on NaN.
  `defaultParams(type)` snapshots ParamDef defaults at registry time.

## Registered blocks

| type          | label        | category   | inputs             | outputs | params                                                            |
| ------------- | ------------ | ---------- | ------------------ | ------- | ----------------------------------------------------------------- |
| `sineSource`  | Sine Source  | `source`   | –                  | signal  | frequency (knob, 10–50000 Hz, log), amplitude (knob 0–2 V), phase (knob 0–360°) |
| `squareSource` | Square Source | `source`   | –                  | signal  | frequency (knob, 10–50000 Hz, log), amplitude (knob 0–2 V), duty (knob 0–100 %), phase (knob 0–360°) |
| `amModulator` | AM Modulator | `modulation`| carrier, message  | signal  | modulationIndex (knob 0–1.5, step 0.01), peakNormalize (checkbox, default off), suppressedCarrier (checkbox, default off) |

AM convention: **default is unnormalized** `y = A_c·(1 + μ·m)` — the message
source's amplitude knob directly scales modulation depth (μ > 1 + amp > 1
visibly overmodulates, which the 0–1.5 knob permits deliberately). The
`peakNormalize` checkbox restores peak-normalized `y = A_c·(1 + μ·m/peak(m))`,
which makes the message amplitude a no-op (depth set by μ alone). The
`suppressedCarrier` checkbox switches to DSB-SC: `y = carrier·(μ·m/norm)`
(same `norm` as above) — the `1 +` carrier term is dropped, so μ and
peakNormalize keep their roles but act as pure gain/normalization on the
message product; μ=1, normalize off gives the unity product
`carrier·m`.
| `fmModulator` | FM Modulator | `modulation`| carrier, message  | signal  | deviation (knob 0–25000 Hz, step 10, default 5000) — frequency sensitivity k_f: peak deviation = k_f × peak\|m\| |
| `askSource` | ASK Source | `modulation` | –                | signal  | bitRate (knob, 10–50000 Hz, log, default 1000), amplitude (knob 0–2 V, default 1), levels (select 2 (OOK)/4, default 2), seed (number, integer step 1, default 1) |
| `pskSource` | PSK Source | `modulation` | –                | signal  | bitRate (knob, 10–50000 Hz, log, default 1000), amplitude (knob 0–2 V, default 1), order (select 2 (BPSK)/4 (QPSK), default 2), seed (number, integer step 1, default 1) |
| `fskSource` | FSK Source | `modulation` | –                | signal  | bitRate (knob, 10–50000 Hz, log, default 1000), amplitude (knob 0–2 V, default 1), spacing (knob, 100–20000 Hz, step 10, default 2000 — tone separation; tones at ±spacing/2 around DC), seed (number, integer step 1, default 1) |
| `qamSource` | QAM Source | `modulation` | –                | signal  | bitRate (knob, 10–50000 Hz, log, default 1000), amplitude (knob 0–2 V, default 1 — peak constellation-point magnitude), order (select 4 (QPSK)/16, default 4), seed (number, integer step 1, default 1) |
| `noiseSource` | AWGN Source  | `noise`    | –                  | signal  | sigma (knob 0–2 V, step 0.01, default 0.3), seed (number, integer step 1, default 1) |
| `resampler`   | Resampler    | `utility`  | signal             | signal  | –                                                                 |
| `add`         | Add          | `utility`  | in A, in B (time)  | signal  | –                                                                 |
| `multiply`    | Multiply     | `utility`  | in A, in B (time)  | signal  | –                                                                 |
| `gain`        | Gain         | `utility`  | in (time)          | signal  | gainDb (knob −60…+60 dB, step 0.5) — linear factor 10^(dB/20)     |
| `analyticSignal` | Analytic Signal | `utility` | in (time)          | signal  | – (real → complex via Hilbert transform; complex input passes through) |
| `lowpassFilter` | Lowpass Filter | `filter` | in (time)        | signal  | cutoff (knob 50–25000 Hz, log, default 4000), taps (knob 7–127 odd, default 31), window (select rectangular/hann/blackmanHarris, default hann) |
| `delay`       | Delay         | `channel`  | in (time)          | signal  | delay (knob 0–50 ms, step 0.1, default 1) — D = round(ms/1000·Fs) sample delay |
| `awgn`        | AWGN Channel  | `channel`  | in (time)          | signal  | sigma (knob 0–2 V, step 0.01, default 0.3), seed (number, integer step 1, default 1) |
| `phaseNoise`  | Phase Noise   | `channel`  | in (time)          | signal  | sigma (knob 0–45°, step 0.5, default 1), seed (number, integer step 1, default 1) |

`squareSource` duty uses the `frac < duty` convention: duty 0 outputs all
−amp, duty 100 all +amp — the DC level inverts between the extremes. The
pure sources (`sineSource`, `squareSource`, `noiseSource`) emit **real**
signals: imaginary components are exactly zero and no `complex` flag is set.
The four digital-modulation sources (`askSource`, `pskSource`, `fskSource`,
`qamSource`) emit **complex baseband** I/Q signals with `complex: true` —
there is no internal carrier (see the baseband convention below).

`askSource` is the first digital-modulation block (chord `m k`, keying): a
pure source emitting **unipolar** amplitude-shift keying. Symbols
v ∈ [0, levels) come i.i.d. from the shared seeded mulberry32 via
`symbolStream` (`src/engine/digital.ts`, deterministic per seed) and map to
amplitudes a = amp·v/(levels−1) — levels 2 gives {0, amp} (classic OOK),
levels 4 gives {0, amp/3, 2amp/3, amp}. `bitRate` is the **bit** rate:
symbolRate = bitRate/log2(levels), and samples per symbol
`spb = max(1, round(Fs·bitsPerSymbol/bitRate))` (`samplesPerSymbol` in the
same module) — the clamp is required because at Fs = 2 kHz with bitRate =
50 kHz the raw ratio is < 1 (rounds to 0 → division by zero / infinite loop
without it). Output sample i is `a_k + j0` with k = floor(i/spb) — the
symbol amplitude sits constant on the I component for the whole symbol
(ASK is real amplitude; the Q component is exactly zero, but the signal
still carries `complex: true` as I/Q data), and the last symbol may be
truncated by the buffer end. Defensive fallbacks mirror the `fft` block's
size/window pattern: levels ∉ {2, 4} → 2, bitRate ≤ 0 → 1000, NaN or
non-integer seed → 1, NaN amplitude → its default; amplitude is clamped ≥ 0.

`pskSource` is phase-shift keying (chord `m p`): a pure source emitting a
**constant-envelope** complex baseband signal whose phase is set per symbol.
Symbols v ∈ [0, order) come i.i.d. from the shared seeded mulberry32 via
`symbolStream` (`src/engine/digital.ts`, deterministic per seed) and map to
phase offsets φ_v = 2π·v/order (natural binary mapping; order 2 → {0, π}
BPSK, order 4 → {0, π/2, π, 3π/2} QPSK). `bitRate` is the **bit** rate:
symbolRate = bitRate/log2(order), and samples per symbol
`spb = max(1, round(Fs·bitsPerSymbol/bitRate))` (`samplesPerSymbol`, same
clamp rationale as `askSource`). Output sample i is
`amp·e^{jφ_v}` with k = floor(i/spb) — i.e. I = amp·cos(φ_v), Q =
amp·sin(φ_v), constant across the whole symbol. There is no carrier: the
phase IS the symbol, and the phase jumps at symbol boundaries ARE the
modulation (do NOT accumulate phase across symbols — each symbol sits at
its own constellation point). |y| = amp at every sample regardless of
symbol; the last symbol may be truncated by the buffer end. Defensive
fallbacks mirror `askSource`/`fft`: order ∉ {2, 4} → 2, bitRate ≤ 0 → 1000,
NaN or non-integer seed → 1, NaN amplitude → its default; amplitude is
clamped ≥ 0. Complex baseband, `complex: true`.

`fskSource` is binary frequency-shift keying (chord `m f`) — **continuous
phase** FSK (CPFSK): a pure source emitting one of two tones,
`f_low = −spacing/2` (space, symbol 0) or `f_high = +spacing/2` (mark,
symbol 1), with `spacing` the tone separation around DC (baseband — negative
frequencies are valid, no clamping). Symbols v ∈ [0, 2) come i.i.d.
from the shared seeded mulberry32 via `symbolStream`
(`src/engine/digital.ts`, deterministic per seed). `bitRate` is the symbol
rate here (binary: 1 bit/symbol), and `spb = max(1, round(Fs/bitRate))`
(`samplesPerSymbol` with bitsPerSymbol = 1, same clamp rationale as
`askSource`). The phase **accumulates across symbol boundaries with no
discontinuity** — the defining convention, in deliberate contrast to
`pskSource`'s per-symbol phase reference: φ[0] = 0,
φ[i] = φ[i−1] + 2π·f[i]/Fs (the step into sample i uses sample i's own tone),
y[i] = amp·e^{jφ[i]}, computed incrementally in one loop (a Float64 `let phi`
accumulator written into the Float32Array). So y[0] is always (amp, 0) and
the waveform never jumps at a tone switch (smoke pins this two ways: a
sample-to-sample complex-jump bound of 1.1·2π·max|f|/Fs, and a divergence
check against a reconstructed per-symbol phase-reference buffer at
spacing = 2500 (tones ±1250 Hz, 1.25 cycles per symbol), where the
accumulated phase drifts a quarter cycle per symbol and the two conventions
diverge by up to the full chord of 2 — the smoke asserts complex distance
> 0.5 at spacing 2500; at default params the tones happen to run an integer
number of cycles per symbol, so the two conventions nearly coincide there;
don't use default params to pin continuity). The last symbol may be
truncated by the buffer end. Defensive fallbacks mirror `askSource`/`pskSource`:
bitRate ≤ 0 → 1000, spacing ≤ 0 → 2000, NaN or non-integer seed → 1, NaN
amplitude → its default; amplitude is clamped ≥ 0. Complex baseband,
`complex: true`.

`qamSource` is quadrature amplitude modulation (chord `m q`): a pure source
emitting a square-grid QAM signal, orders 4 (QPSK) and 16. Symbols
v ∈ [0, order) come i.i.d. from the shared seeded mulberry32 via
`symbolStream` (`src/engine/digital.ts`, deterministic per seed). `bitRate`
is the **bit** rate: symbolRate = bitRate/log2(order) (2 bits/symbol for
order 4, 4 for order 16), and samples per symbol `spb = max(1, round(Fs·
bitsPerSymbol/bitRate))` (`samplesPerSymbol`, same clamp rationale as
`askSource`).
**Constellation mapping:** natural (non-Gray) binary mapping, MSB → I —
order 4: v = 2·b1 + b0 (b1 = MSB), I from b1 and Q from b0, per-axis grid
coords {−1, +1}; order 16: v = 8·b3 + 4·b2 + 2·b1 + b0 (b3 = MSB), high
2 bits → I and low 2 bits → Q, per-axis grid coord g = (2d−3)/3 ∈ {−1,
−1/3, +1/3, +1} from the 2 bits d ∈ {0..3}. **Normalization:** every grid
coordinate is divided by the constellation's maximum point magnitude √2
(the corner (1,1), shared by both orders) and scaled by the amplitude knob,
so the maximum point MAGNITUDE equals `amplitude`: QPSK points sit on the
circle of radius amp, 16-QAM corners at amp, inner points at amp/3.
**Output (complex baseband — the constellation IS the signal):**
y[i] = amp·(I_k + j·Q_k) with k = floor(i/spb) — no upconversion, no carrier
phase reference; the amplitude/phase steps at symbol boundaries are the
modulation, and the last symbol may be truncated by the buffer end.
Envelope bound: |y[i]| = amp·√(I_k² + Q_k²) ≤ amp for every sample (equality
for QPSK at every sample — constant envelope). Defensive fallbacks mirror
`pskSource`: order ∉ {4, 16} → 4, bitRate ≤ 0 → 1000, NaN or non-integer
seed → 1, NaN amplitude → its default; amplitude is clamped ≥ 0. Complex
baseband, `complex: true`.

**Baseband convention (digital-modulation sources):** all four digital
sources emit a **complex baseband** I/Q signal (`complex: true`) — the
constellation point, symbol phase, or tone IS the signal; there is no
internal carrier and no `carrierFreq` param (removed when the blocks were
converted from real passband output). Consequences worth knowing: complex
spectra are NOT conjugate-symmetric, so `FrequencyPlot`/`WaterfallPlot`
show the fftshifted −Fs/2…+Fs/2 band for them (the 0…Fs/2 view is lossless
only for real signals);
ASK is the degenerate case — unipolar real amplitude lives entirely on the
I component (Q exactly zero) but still carries the flag. To transmit, a
future passband stage would upconvert externally (the engine has no complex
exponential source yet — `multiply` with a real `sineSource` gives Re{z·cos},
not Re{z·e^{jωt}}); the constellation graph `g c` and OFDM consume the
baseband form directly.

The `add` block sums two time-domain signals sample-wise (same convention as
other multi-input blocks: output length is the shorter of the two inputs,
output rate/duration follow input A). It returns `{}` until both inputs are
connected (partial graphs are legal, not errors) — so summing 3+ signals means
chaining two `add` blocks. The `multiply` block is the sample-wise **complex**
product `(ar·br − ai·bi) + j(ar·bi + ai·br)` with the same length/rate/partial
conventions (e.g. for coherent DSB-SC detection ahead of a future lowpass
filter); `gain` applies a linear factor `10^(gainDb/20)` to both components of
its single input. `add`/`multiply`/`gain` set the output `complex` flag when
any input is complex; real inputs keep it absent.

`lowpassFilter` is a windowed-sinc FIR: taps `h[k] = 2·fc/Fs·sinc(2·fc/Fs·(k−M))·w[k]`
normalized to unity DC gain (Σh = 1), convolved **centered** ('same', zero
padding past the edges) so there is no group delay — the only artifacts of
the finite window are edge transients: zero-padding attenuates the first/last
(taps−1)/2 samples (measured: DC input, 31-tap Hann → y[0] ≈ 0.60). `fc` is
the transition *center*: measured gain **at** `fc` is 0.5 (−6 dB) for all
windows/taps, and the −3 dB point sits near 0.9·`fc` (standard windowed-sinc
property). `cutoff ≥ Nyquist` short-circuits to a passthrough copy. `taps` is
forced odd within 7–127 (even rounds up); unknown `window` values fall back
to rectangular (same pattern as `fft`). On complex input the same taps are
applied to the real and imaginary components independently (a linear FIR is
componentwise; bitwise equal to filtering the components separately).

`analyticSignal` converts a real input to its analytic signal
`z = x + j·H(x)` using the shared 63-tap Hann-windowed discrete Hilbert
kernel (`src/engine/hilbert.ts`, reflect padding — the same kernel
`phaseNoise` uses): the mean is excluded from the Hilbert input and added
back to the real part (pure DC passes through exactly, imag exactly zero),
the kernel result is **negated** in this block (the shared kernel is applied
correlation-style and thus yields `−H(x)` — `phaseNoise` consumes it raw to
preserve legacy rotation direction, while `analyticSignal` negates so the
output is the textbook positive-frequency analytic signal; a tone's FFT
energy lands in the positive-frequency half), and the output carries
`complex: true`. Complex input (or inputs shorter
than 2 samples, where the 63-tap estimate is meaningless) short-circuits to
an exact passthrough copy that preserves the input's `complex` flag (a real
short input keeps the flag absent, unlike the main path). Edge caveat:
reflect padding makes the first/last
~(taps−1)/2 samples of the imaginary part deviate from ideal quadrature.
Kernel accuracy caveat (shared with `phaseNoise`): the 63-tap Hann kernel's
main lobe (≈ 4π/62 rad/sample) has not decayed at low frequencies — at the
default Fs = 100 kHz the transform is accurate mid-band (|H| = 1.0004 at
10 kHz) but weak near DC (|H| ≈ 0.57 at 1 kHz), so quadrature accuracy
degrades for tones below ~5 kHz and negative-bin leakage grows accordingly.

`awgn` adds per-sample white Gaussian noise `y = x + σ·g[n]` to its input
(Box-Muller over a seeded mulberry32 — the same PRNG/pairing as
`noiseSource`, so an AWGN channel with seed 1 emits exactly the
`noiseSource(seed 1)` sequence added sample-wise). σ is the noise standard
deviation per sample in volts; sigma 0 short-circuits to an exact
passthrough copy (no PRNG work). Deterministic per seed; output length/
rate/duration follow the input. **Per-component convention:** for real
inputs the noise lands on the real component only and the PRNG call order
is bit-identical to `noiseSource` (the AGENTS invariant above); for complex
inputs (`complex: true`) each sample gets an independent σ·g on the real
and the imaginary component (one gauss pair per sample), and the output
keeps `complex: true`. Preview-grade: per-sample σ, so SNR depends
on the signal power (no dB/SNR param yet).

`phaseNoise` applies a Wiener (random-walk) phase process,
`φ[n] = φ[n−1] + σ·g[n]` with σ from the knob in degrees (converted to
radians) and `φ[0] = 0` — the first sample is always untouched. For a
**complex** input the complex mean is excluded from rotation and added back
unrotated (pure DC passes through exactly, mirroring the real-path
convention), then the signal rotates directly, `z[n]·e^{jφ[n]}` (no
Hilbert step; output keeps `complex: true`). For a **real** input it
rotates the analytic signal: a fixed 63-tap Hann-windowed discrete Hilbert
transformer (same centered 'same'-convolution pattern as `lowpassFilter`,
but with **reflect padding** at the buffer edges so DC and periodic-ish
signals do not wobble at the boundaries — shared module
`src/engine/hilbert.ts`) builds the imaginary part, the signal mean is
excluded from rotation and added back (pure DC passes through exactly),
and the output is the real part of `z[n]·e^{jφ[n]}` (real-only, imag
exactly zero — byte-identical to the pre-complex-refactor behavior).
sigma 0 or inputs shorter than 2 samples short-circuit to an exact
passthrough copy. Preview-grade: the walk drifts unboundedly over
long windows (variance grows ∝ time), and accuracy degrades near DC/Nyquist
where the 63-tap Hilbert estimate is weak (non-tone signals wobble
slightly).

`delay` is a delay line over the finite eval buffer: `out[n] = in[n − D]`
with `D = round(delay/1000·Fs)`; samples before `D` are zero (signal hasn't
"arrived" within the window), delay 0 short-circuits to an exact passthrough
copy, and output length/rate/duration equal the input's. It is sample-based,
so fractional delays round to the nearest sample (linear interpolation for
fractional delay is a possible future upgrade).
| `fft`         | FFT          | `utility`  | signal (time)      | spectrum (freq) | size (select 256–8192, powers of two, default 1024); window (select rectangular/hann/blackmanHarris, default rectangular) |
| `stft`        | STFT         | `utility`  | signal (time)      | spectrogram     | size (select 256–8192, powers of two, default 256); window (select rectangular/hann/blackmanHarris, default hann); hop (select 1/2, 1/4, 1/8 of size, default 1/4) |
| `ifft`        | IFFT         | `utility`  | spectrum (freq)    | signal (time)   | –                                                          |
| `timeGraph`   | Time Graph   | `graph`    | signal             | –       | – (renders `TimePlot`)                                             |
| `freqGraph`   | Freq Graph   | `graph`    | spectrum           | –       | – (renders `FrequencyPlot`)                                        |
| `waterfallGraph` | Waterfall Graph | `graph` | spectrogram        | –       | – (renders `WaterfallPlot`)                                        |
| `constellationGraph` | Constellation Graph | `graph` | signal (time) | –       | – (renders `ConstellationPlot`)                                    |

FFT/IFFT are explicit time↔frequency converters (not a hidden conversion
inside the sink) so future frequency-domain processing — e.g. OFDM subcarrier
mapping — can compose on `Spectrum` directly. The `fft` block takes the first
`size` samples of its input and zero-pads if shorter. **Window option**
(`window` param, select rectangular/hann/blackmanHarris, default
rectangular): the Hann and Blackman-Harris windows are applied over the
*actual* `n` samples before zero-padding (never over the padded length), and
the windowed samples are divided by the window's coherent gain (mean of the
applied window) so a bin-centered tone keeps the same calibrated peak
magnitude as rectangular: `bins` hold A·N/2 for an amplitude-A tone, and
the plots divide by `fftSize`, so the *displayed* peak is A/2. Known
side effect: a bin-centered tone spreads beyond its own bin under any
window (main-lobe width: ±1 bin with Hann, ±3 bins with Blackman-Harris),
which is expected.
For `n < 3` windowing is skipped and processing falls back to rectangular:
symmetric Hann at n=2 sums to zero (coherent-gain division would divide by
zero), and Blackman-Harris at n=2 degenerates to ~6e-5 gain.
Invalid/unknown `window` values fall back to rectangular (same pattern as
`size`).
Invalid `size` values fall back to 1024. The `fft` block packs the input's
interleaved re/im pairs straight into the bins buffer (the time and freq
layouts are identical — no packing step), applies the real window to **both**
components, and propagates the input's `complex` flag onto the `Spectrum`;
a complex input is transformed without any conjugate-symmetry assumption.
`ifft` returns the **full complex** time signal (both components) scaled by
1/N, with the spectrum's `complex` flag (real spectrum → real signal with
zero imag and flag absent). Display is 0…Fs/2 for real spectra and the
**fftshifted −Fs/2…+Fs/2 band (DC centered)** for complex spectra; the
0…Fs/2 view is lossless for real signals (conjugate symmetry), while
complex (I/Q) spectra need the full band with the negative-frequency half
(bins N/2…N−1) displayed left of DC — OFDM-style signals arrive via
`analyticSignal`/complex sources.

The `stft` block emits a `Spectrogram`: `hop = size / hopDivisor` with divisor
2/4/8 (default 4), and the frame count is `floor((N − size) / hop) + 1`
(one zero-padded frame if the input is shorter than `size`). Each frame is an
FFT of `size` samples starting at `f * hop`, windowed over the *actual* frame
length before zero-padding and divided by the window's coherent gain, so
bin-centered tone magnitudes stay calibrated (bins hold A·size/2; the
waterfall displays |bin|/size → A/2). The window is real and applies to both
components of a complex input; the input's `complex` flag is propagated onto
the `Spectrogram`. Inputs shorter than
3 samples skip windowing (same rectangular fallback as the `fft` block).
Invalid `size` falls back to 256, invalid `window` to rectangular, invalid
`hop` to 1/4.
`waterfallGraph` renders it as time × frequency × dB (100 dB dynamic window
relative to the peak of the **entire spectrogram**, not the visible window —
the color scale is view-independent, so panning/zooming never recolors; the
scan is memoized per spectrogram object so view changes do not rescan); its
`plot.view` uses `{ start, end }` in
seconds and `yMin`/`yMax` in Hz. Time axis covers frame starts only (last
frame's `size`-sample span is not added to the duration).

Default graph (built in `store.ts`): carrier 1 kHz + message 100 Hz -> AM
modulator (μ=0.8) -> time graph. Global settings default: Fs = 100 kHz,
duration = 20 ms (N = 2000 samples).

## Adding a new block

1. Create `src/engine/blocks/<type>.ts` implementing `BlockDef` and call
   `registerBlock(def)` at module top level (duplicate type names throw, as do
   duplicate `key` chord letters within a category — set `key` to a free
   letter so the block is keyboard-addable).
2. Import the file in `src/engine/blocks/index.ts` (side-effect import).
3. Toolbar renders one dropdown per `category`, derived from the registry:
   known categories (`source` | `modulation` | `utility` | `graph`) keep
   `CATEGORY_ORDER` in `Toolbar.tsx`, any new category is appended
   alphabetically without toolbar changes. A new block therefore appears in
   its category menu automatically. For a proper accent color, add the
   `--cat-<name>` / `.cat-<name>` / `.tbtn.cat-<name>` rules in `index.css`
   (unknown categories fall back to blue) and extend the `BlockCategory`
   union in `types.ts`. Node width is 232 px unless you extend the
   special-casing in `BlockNode.tsx` (`timeGraph`, `freqGraph`,
   `waterfallGraph` and `constellationGraph` are special-cased to render plots).
4. Add engine assertions to `scripts/smoke.ts` and verify with
   `npx -y tsx scripts/smoke.ts`.

## Key chords (keyboard)

Bare-key handling is guarded by `isEditableTarget`
(`src/components/keyboard.ts`, shared by App.tsx and Toolbar.tsx) so typing
in name/param fields never triggers shortcuts. `ctrl`/`cmd` are otherwise
unused — they belong to the browser (zoom, reload) — except for undo/redo.

**Single-key actions** (App.tsx document keydown): `w` wire tool,
`Escape` (exit wire mode / close menu), `Delete`/`Backspace` delete
selection, `a` fit view (`fitView({ padding: 0.15 })`), `+` or `=` zoom in,
`-` or `_` zoom out (`zoomIn`/`zoomOut`). Digits `0-9` are reserved for
future presets. React Flow Controls tooltips show those keys
(`Fit view (a)`, `Zoom in (+)`, `Zoom out (-)` via `ariaLabelConfig` in
App.tsx); the toolbar hint itself only documents knob gestures.

**Menus and undo/redo:** Alt+F opens File (Export / Import / Reset), Alt+E
opens Edit (Undo / Redo). Bare `f` still means the Filter category, so File
uses Alt+F. Edit's menu button is always enabled; Undo/Redo items are
independently disabled from `canUndo`/`canRedo`. Ctrl/Cmd+Z undoes,
Ctrl/Cmd+Shift+Z and Ctrl+Y redo; the shortcut branch in App.tsx runs before
both the modifier bail and `isChordPending()`, so undo works with a menu open
but `isEditableTarget` still leaves native undo intact in text fields.

**Two-stage add-block chords** (Toolbar.tsx owns the handler; the open
dropdown is the pending-chord indicator): the first key is a category
prefix — `CATEGORY_KEYS` in Toolbar.tsx maps `source`→`s`,
`modulation`→`m`, `noise`→`n`, `utility`→`u`, `filter`→`f`, `graph`→`g`
(category renamed from
`sink` so `g` reads as graph) — and it **opens that category's dropdown**
as immediate visible feedback. The second key is the block's
`BlockDef.key` letter (explicit; `registerBlock` throws on a duplicate key
within a category). Pressing another category prefix while a menu is open
switches menus (prefix jump). Closing: `Escape`, outside mousedown, or a
2 s timeout — but only for keyboard-opened menus (`keyOpen` flag);
mouse-opened menus behave like classic dropdowns with no timeout. Invalid
second keys are ignored (menu stays open). While ANY category dropdown is
open (keyboard- or mouse-opened), App-level bare keys (`w`, `a`, `+`, `-`)
are suppressed via the shared `chordPending` flag in `keyboard.ts` —
otherwise a block letter like `a` would both add a block and fire fit view. `Escape`
still exits wire mode while a menu is open. Windows-style visibility:
the chord letter in every label is underlined + accent-colored
(`.key-underline`, colored via the category's `--cat`), with a `.key-cap`
letter badge fallback when the letter isn't in the label. Current chords:
`s s` sine, `s q` square, `m a` AM, `u r` resampler, `u a` add, `u f` FFT,
`u i` IFFT, `u t` STFT, `g t` time graph, `g f` freq graph, `g w` waterfall,
 `g c` constellation (Constellation Graph; `graph` category),
  `u m` multiply, `u g` gain, `u h` analytic signal,
`f l` lowpass filter (first `filter`-category block; category accent red),
`n a` noise (first `noise`-category block; category accent green),
`c d` delay, `c a` AWGN, `c p` phase noise (`channel` category; accent
purple), `m k` ASK (ASK Source; `modulation` category), `m p` PSK (PSK
Source; `modulation` category), `m f` FSK (FSK Source; `modulation`
category), `m q` QAM (QAM Source; `modulation` category).

FM convention: the block **regenerates** the carrier from the input signal —
it estimates tone frequency (zero-crossing count over the window, including
the final interval (n−1, n) via periodic extension), amplitude (√2·RMS of
the real part), and initial phase (two-sample atan2 solve against the real
parts of samples[0]/samples[1]), then emits
`y = A·sin(2π·f_c·t + φ₀ + 2π·k_f·∫m dt)` with a trapezoidal message
integral (real part of the message). For **complex carriers**
(`complex: true`) tone estimation reads the real part only (a complex
carrier's Q is ignored for estimation — caveat: non-analytic I/Q carriers
degrade the estimate) and the output is the complex rotation
`A·e^{j(2π·f_c·t + φ₀ + 2π·k_f·∫m − π/2)}` — real part identical to the real
path, imaginary the quadrature, so feeding the `analyticSignal` block's
output as carrier with deviation 0 reproduces it (kernel accuracy aside).
For integer-cycle carriers (integer cycles per window) the
estimates are exact at ALL phases and deviation 0 reproduces the carrier to
~1e-6; non-integer-cycle carriers get frequency error up to ±2 crossings
(±Fs/n Hz; ±50 Hz at default Fs/duration). Inputs shorter than 2 samples
fall back to freq 0 / phase 0 (NaN-free). Non-tone carriers (noise,
already-modulated signals) are not meaningful inputs. Output length is the
shorter of the two inputs, rate follows the carrier; output is flagged
complex iff the carrier is (real inputs reproduce the pre-complex-refactor
output bit-identically).

AWGN convention: `noiseSource` generates white Gaussian noise via the
Box-Muller transform over a seeded mulberry32 PRNG (seeded from the integer
`seed` param), so the same seed always produces the identical sample buffer —
deterministic across evaluations. `sigma` is the noise standard deviation in
volts (knob 0–2 V, default 0.3); coerced values are clamped to ≥ 0 and a
sigma of exactly 0 short-circuits to an all-zero Float32Array (no PRNG work,
exact zeros rather than float coincidence). n = `Math.round(Fs·duration)`,
rate/duration per the engine contract; a pure source (no inputs).

**Expansion policy** — fit view is on `a` (not `f`) because `f` belongs to
the `filter` category. Planned categories and
prefixes (registry-derived, so dropdowns appear automatically; only
`--cat-<name>` CSS and the `BlockCategory` union need adding):
`sync`→`y` (the `noise`→`n`, `filter`→`f`, and `channel`→`c` categories now
exist). Planned block
letters: noise `n p` pink / `n b` brown (AWGN `n a` shipped); digital
modulation as **separate blocks** (user decision) — `m k` ASK shipped
(keying), `m p` PSK shipped, `m f` FSK shipped, `m q` QAM shipped;
`m o` OFDM remains planned follow-up work (analog FM is shipped as
`m m` — `fmModulator` holds the `m` letter in the `modulation` category);
filters `f l` lowpass / `f h`
highpass / `f b` bandpass / `f n` notch / `f r` FIR; channel `c r` Rayleigh / `c i` Rician / `c m` multipath / `c f` CFO /
`c q` IQ imbalance / `c x` nonlinearity (`c d` delay / `c a` AWGN / `c p`
phase noise shipped); sync
`y c` carrier recovery / `y t` timing recovery / `y a` AGC / `y e`
 equalizer; graph `g c` constellation shipped (`g e` eye diagram / `g m` meter
planned; `g w` waterfall shipped); utility `u m` multiply / `u g` gain / `u h`
analytic signal (shipped). The complex (I/Q) time-domain `Signal` layout is
now in place (interleaved re/im + `complex` flag), and the four digital
sources emit complex baseband directly, so constellation/eye/OFDM are
unblocked (QAM shipped first); colored
noise, filters, and channel impairments work on the complex engine.

## Conventions & gotchas

- No comments in code (per project style); keep `oxlint` clean.
- React Flow handles use `id` = port key; ports render in **flow layout** —
  each port row is a `.port-row` div (26 px tall) between `.block-header` and
  `.block-body`, holding input `i` on the left and output `i` on the right
  (`BlockNode.tsx` builds `max(inputs, outputs)` rows). Handles have no inline
  `top`; they center on the row via xyflow's default CSS. Node height is
  therefore always tall enough for the outermost port on either side — never
  reintroduce absolute `PORT_TOP`-style offsets in JSX.
- Interactive canvas/knob elements must carry the `nodrag nowheel` classes so
  React Flow doesn't hijack their pointer/wheel events.
- Param `<select>`s auto-size to their longest option label (`.param select`
  is `width: auto; min-width: 84px` in `index.css`), so long option labels
  (e.g. "Blackman-Harris") fit without abbreviating; the 84 px minimum keeps
  short selects (e.g. FFT `size`) visually stable. When option labels grow
  past the 232 px node width the param rows wrap — expected, the node just
  grows taller.
- **Wire tool (`w`):** pressing `w` toggles a LabVIEW-style two-click wiring
  mode (state in the store: `wireMode` / `wireSource`; `Escape` or `w` exits).
  First click on a node picks its first output port as the pending source
  (sinks have no outputs: clicking one toasts "that block has no output
  ports" and wire mode **stays on** — deliberate, informative retry; clicking
  the pending source node itself is a no-op); second click on another node
  wires into its first input whose domain matches the pending source and is
  not already wired. Wire mode **exits after any completed second-click
  attempt**, successful or not. It reuses the same replace-existing-edge
  semantics as `onConnect` (one edge per input handle) and skips clicks on
  form controls and `<button>` elements inside nodes (plot-control buttons
  like `auto`/`pan y` don't start or complete wires; knob clicks still count
  as node clicks).
  In wire mode the canvas gets a `wire-mode` class (crosshair cursor) and the
  pending source node gets a `wire-source` glow; a `.wire-banner` overlay just
  below the toolbar shows the click prompt (out of flow, so it never shifts
  the toolbar).
  Failed attempts are no longer silent: they raise a toast (`showToast` in
  the store) explaining why — no outputs / no inputs / input already wired /
  domain mismatch with an FFT / IFFT / STFT (or IFFT then STFT) suggestion
  based on the source→target pair. Every failure exits wire mode EXCEPT the
  sink first-click (no outputs), which keeps it on.
- **Cross-domain connection feedback:** cross-domain edges are still rejected
  by `isValidConnection` (App.tsx), but three layers of UI explain it:
  1. `onConnectEnd` in App.tsx fires for rejected drops with
     `FinalConnectionState.isValid === false` and both handles present
     (verified against v13 source: hovering an already-wired handle also sets
      `toHandle` with `isValid: false`, since `toHandle` is populated even when
      `connectable`/`connectableend` classes are missing). It toasts
      "domain mismatch …" (helpers `domainMismatchMessage` /
      `converterForDomains` in store.ts, with an FFT/IFFT hint only for
      time↔freq, STFT for time→spectrogram, IFFT then STFT for
      freq→spectrogram, and no hint out of spectrogram) or "input already
      wired" (`WIRE_ALREADY_WIRED`).
      Handles are normalized by their `type` field first (dragging from an
      input handle to an output handle is legal in React Flow, so
      `fromHandle` is not always the source).
   2. Ports are color-coded by domain: `port-time` (blue `--dom-time`),
      `port-freq` (orange `--dom-freq`) and `port-spectrogram` (pink
      `--dom-spectrogram`) classes on the `Handle`, plus a dot legend in the
      toolbar (`domain-legend`).
  3. During a connection drag, the `Port` sub-component in BlockNode.tsx
     subscribes per-handle via `useConnection` (selector returns the hovered
     handle's `isValid` or `null` — primitives only, so re-renders are limited
     to the hovered handle). Hovered handles ring green (`port-valid`) when
     connectable and red + shake (`port-invalid`) when not. There is no
     built-in `invalid` CSS class on handles in v13 — only `valid` — which is
     why this is computed manually.
  Options discussed but deferred: auto-inserting the converter block
  (with or without confirmation) and letting the edge exist with engine-error
  badges — see HANDOFF.md open items.
- Node/edge IDs come from one shared counter (`nextId`); edge IDs are prefixed
  `e-`, node IDs `<type>-<n>`. On hydration the counter is restored from the
  loaded ids (`maxIdCounter`) so new nodes/edges never collide.
- **Persistence (localStorage):** the graph auto-saves to `localStorage`
  (key `web-rf-sim.graph`, versioned `PersistedDoc`) on every store change
  (300 ms debounce so drags don't thrash storage); on load the store hydrates
  from it, falling back to the default example when absent/corrupt/
  version-mismatched. `resetGraph` clears storage and restores the default
  example. File export/import ships on the same doc: `exportGraph` downloads
  the graph as pretty-printed JSON (`rf-sim-graph.json`); Import reads a file,
  validates with `parseDoc`, and `loadGraph` swaps in the graph (counter
  restored via `maxIdCounter`); toasts report success or failure reason.
  **Doc hardening (parseDoc):** beyond field validation, `parseDoc` drops
  nodes whose `blockType` is not in the registry, keeps only the first of
  duplicate node ids, drops edges whose source/target node did not survive,
  and rejects edges whose `sourceHandle`/`targetHandle` is present but not a
  non-empty string — a crafted import cannot inject unknown node types,
  phantom ids, or `undefined`-valued input keys (dropped ids are excluded
  from `maxIdCounter`).
  **Settings are clamped at the trust boundary:** `clampSettings`
  (`persistence.ts`) bounds sampleRate to 2 kHz–1 MHz and duration to
  1 ms–10 s (matching the Toolbar's input limits); it is applied in
  `parseDoc` (imports + localStorage hydration) and in `setSettings`, so
  no entry path can reach the engine with unbounded Fs·duration (a
  crafted doc would otherwise allocate a giant buffer and freeze the
  tab). Clamp, not reject — same silent-sanitize pattern as plots.
  Per-node **plot view state** (`auto`, `panY`, `view {start, end, yMin?, yMax?}`
  — time plots in seconds, freq plots in Hz, y-range in V / dB; waterfall
  `start`/`end` are seconds and `yMin`/`yMax` are Hz; constellation
  `start`/`end` are I volts and `yMin`/`yMax` are Q volts) persists
  the same way: it lives in
  `BlockNodeData.plot` / `PersistedNode.data.plot`, set via the `setPlotState`
  action (no re-evaluation), and `TimePlot`/`FrequencyPlot`/`WaterfallPlot`/
  `ConstellationPlot` are fully controlled by it (no local autoscale/zoom state). **Y freeze:** while
  `auto` is on, Y autoscales to the visible window; disabling autoscale
  (or the first pan/shift+wheel interaction in manual mode) captures the
  currently computed Y range into `view.yMin`/`view.yMax` and freezes it —
  pan/wheel then control X only, and a shrunk signal (e.g. after a
  lowpass) stays visibly smaller instead of rescaling to full height.
  Shift+wheel zooms Y around the cursor (read `deltaY` with a `deltaX`
  fallback — browsers rewrite Shift+wheel into horizontal scroll, so
  `deltaY` alone is 0 and the zoom would only work one way). **Pan Y:**
  a second button (shown only in manual mode) toggles `panY`, which makes
  drag pan both axes — vertical drag moves the frozen Y window freely, so
  signals with large DC offsets can be centered by hand; the cursor
  becomes `move` while active. Re-enabling autoscale clears the
  stored manual window entirely (`view: null`, and `panY` with it), so
  the button also doubles
  as an escape hatch from a bad zoom — the next disable re-captures a
    fresh Y range from the full span. `parseDoc` sanitizes `plot` per
   node (drops inverted/non-finite Y pairs, and drops the whole `view`
   when `start >= end` or either bound is non-finite — an inverted/zero
   span would produce Infinity canvas coords and a blank plot; the plot
   components' `clampedView` additionally clamp the view to a minimum
   span of extent/500, so a stored view pinned at the right edge renders
   the last extent/500 of data instead of a zero-span blank) and
   silently drops malformed
   values (old docs without `plot` or `yMin`/`yMax` load as before, so no
   version bump was needed). `WaterfallPlot` uses the same `view` fields with
   time on X and frequency on Y: its autoscale toggle captures the full
   duration / Nyquist range, drag pans time only by default (the `pan y`
   button in manual mode makes drag pan frequency too, cursor `move`), and
   shift+wheel zooms frequency. The canvas
  **viewport** (`{x, y, zoom}`) persists the same way as an optional
  doc-level field: `setViewport` stores it (via `onMoveEnd` in App.tsx), and
  on load the ReactFlow gets it as `defaultViewport` with `fitView` disabled;
  a doc without a viewport (or fresh storage) keeps the old fitView-on-mount
  behavior. Imports apply the doc viewport via `useReactFlow().setViewport`.
  `resetGraph` clears the stored viewport (store field is
  `Viewport | undefined`; an undefined viewport is omitted from the saved doc)
  and the File menu's Reset handler re-fits via `useReactFlow().fitView`
  (rAF-deferred so the reset nodes are committed first).
- **Undo/redo** (`src/state/history.ts` + store): memory-only stack of
  `PersistedDoc` snapshots, `HISTORY_LIMIT = 50` (single constant to retune),
  seeded from the hydrated doc. Snapshots omit `viewport`, so pan/zoom never
  creates a step, never clears redo, and undo/redo leaves the canvas where
  the user put it; Autosave still persists the live viewport, and Import still
  applies the imported file's viewport as an explicit action. Point actions
  (add, delete, connect, param select/checkbox/number, Reset, Import) commit
  one step; continuous edits are gated: `beginGesture()` captures the doc on
  pointerdown (knob, node drag, plot pan) and `endGesture()` on pointerup
  commits one step if it changed (`beginGesture()` is idempotent while a
  gesture is active — React Flow emits many `dragging: true` batches per
  drag). Name, Fs/duration and wheel zoom coalesce
  over a 400 ms idle timer, flushed before a gesture or undo/redo. Selection,
  React Flow dimension changes, wire mode, toast and viewport are excluded —
  commit-on-doc-diff keeps them from creating steps or clearing redo. A new
  commit clears the redo future; Undo/Redo items are disabled independently.
  Restoring a snapshot re-runs `evaluate`, clears wire mode, and keeps
  `nodeCounter` monotonic via `Math.max` (gaps in ids are harmless). History
  is not in exported/imported files and does not survive a reload.
- Deleting nodes works with **Delete or Backspace** (`deleteKeyCode={['Delete', 'Backspace']}`
  in App.tsx, covering mac/Windows/Linux keyboard layouts).
- Do not add dependencies without checking `package.json` first; the runtime
  dependency set is intentionally tiny (react, react-dom, zustand,
  @xyflow/react).
- `Signal.samples` and `Spectrum.bins` are both interleaved `[re0, im0, re1,
  im1, …]`. A **real** N-sample signal lives at the even indices only
  (`samples[2i]` = value, `[2i+1]` = 0), so N samples occupy 2N floats. When
  packing a real buffer for `fftInPlace`, write samples to **even indices**
  (`reim[2i] = samples[i]`); never `set()` a sample buffer straight into a
  bins buffer — it silently transforms even samples as real and odd as
  imaginary (symptom: spectral energy at 2× the expected bin, with leakage).
  The same trap applies to time-domain code: index sample i at `[2i]`, use
  `signalSampleCount()` for N, and never treat `samples.length` as N.
