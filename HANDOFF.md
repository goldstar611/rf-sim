# HANDOFF.md

Session handoff notes for the next agent. **Read `AGENTS.md` first** — it is
the authoritative machine-readable contract (stack, commands, engine
invariants, block registry, conventions). This file only records what an
agent would otherwise have to re-discover by reading every source file.
When you finish a session, update both files.

## Session: constellation graph (`g c`)

The payoff block for the complex-baseband arc — user-picked from the
"what next" list (constellation > eye diagram > complex oscillator > OFDM).

- **Engine** (`src/engine/blocks/constellationGraph.ts`): pure sink like the
  other graph blocks — `graph` category, key `c` (first free letter; `g t`/
  `g f`/`g w` already taken), input `signal` (time), no outputs, no params,
  `process: () => ({})`. Imported in `blocks/index.ts`.
- **UI** (`src/components/ConstellationPlot.tsx`): canvas scatter of the
  input's I/Q samples — I on X, Q on Y, both in volts. Reuses `PersistedPlot`
  unchanged: `view.start/end` = I range, `view.yMin/yMax` = Q range (so
  `parseDoc` sanitization applies for free — no persistence changes). Auto
  mode scales each axis independently to the data with 10% padding (±1
  expansion when degenerate); manual mode: drag pans both axes, wheel zooms
  both axes around the cursor (span clamped 1e-9…1e6 V), autoscale toggle
  button (no pan-y button — drag always pans both). Point budget 4000 via
  stride (20 ms @ 100 kHz = 2000 samples draws every sample). Cyan
  `rgba(56,214,238,0.75)` dots r=1.6, dashed zero lines, I/Q axis labels.
  Real (unflagged) signals degenerate to a horizontal Q=0 line — harmless.
- **BlockNode.tsx**: `isConstellationGraph` joined the `isGraph` width
  special-case (600 px) and renders `ConstellationPlot` with `input?.signal`
  (port key `signal` matches the store's inputs-by-handle wiring).
- **Smoke** +6 checks (479 total): registered with key `c`, empty params,
  QAM→constellation wires with no errors, no outputs, missing input `{}`,
  spectrogram→time port domain mismatch. One gotcha hit while writing it:
  the domain-mismatch case needs the stft to actually HAVE an input — an
  input-less stft is a legal partial graph that returns `{}`, so no payload
  flows and no mismatch error is raised.
- Not browser-verified yet (session gate — ask before `npm run test:e2e`;
  an e2e test for this block would follow the waterfall wiring pattern).
- AGENTS.md updated: block table, chord list (`g c`), architecture
  (ConstellationPlot line + BlockNode special-casing note), plot-view-state
  paragraph (constellation view units), expansion policy (`g c` shipped),
  smoke count 473→479.

## Session: complex-display fixes (plots trust the engine complex flag)

Follow-up to the baseband conversion session above, driven by the user
seeing digital-source outputs "only look real" and the waterfall looking
"shifted".

- **TimePlot now trusts the `complex` flag** instead of sniffing samples:
  `complex: true` always draws the magenta Q trace and the I/Q legend, even
  when Q is exactly zero (ASK / BPSK — a flat zero Q line; before, the
  legend only appeared when some visible sample had |imag| > 1e-6, which is
  why ASK/BPSK looked like real signals). Flag-less signals keep the
  content-sniffing path.
- **FrequencyPlot + WaterfallPlot complex display was wrong (the reported
  "shifted" waterfall):** both mapped bin k → k·Fs/N linearly over a 0…Fs
  axis, but an unshifted complex FFT's bins N/2…N−1 hold the NEGATIVE
  frequencies −Fs/2…−1bin — so a baseband signal's lower sideband rendered
  at the top of the plot mislabeled as ≈Fs, and FSK's ±spacing/2 tones
  appeared split to the two plot edges. Fixed by displaying the fftshifted
  band −Fs/2…+Fs/2 (DC centered) for complex payloads: FrequencyPlot draws
  the trace in two frequency-ascending runs (`binRuns` helper: negative
  bins ascending k, then positive bins; per-run freq mapping k→(k−N)·bw /
  k→k·bw), `dbRangeOf` scans the same runs, view clamps/pan/zoom work in
  [−Fs/2, +Fs/2]; WaterfallPlot maps each pixel row's frequency → bin with
  wrap-around (`binForFreq`), rows count distinct in-view bins across the
  DC seam, autoscale capture and pan/shift+wheel clamp to the band, tick
  labels are sign-aware. Real-spectrum paths are untouched (0…Fs/2).
- AGENTS.md updated (plot lines, ifft display paragraph, baseband
  convention). No e2e run yet (session gate) — existing waterfall e2e
  tests use real signals so they exercise the untouched path; ask before
  running `npm run test:e2e`. Lint/build/smoke(473)/store-smoke(36) clean.

## Session: digital sources → complex baseband (internal carriers removed)

- **Change:** the four digital-modulation sources (`askSource`, `pskSource`,
  `fskSource`, `qamSource`) no longer carry an internal carrier: the
  `carrierFreq` knob was removed from all four and the outputs are now
  **complex baseband I/Q** with `complex: true` (interleaved re/im per the
  engine contract). Output forms: ASK `a_k + j0` (unipolar amplitude on I
  only — Q exactly zero, the degenerate complex case); PSK `amp·e^{jφ_v}`
  with φ_v = 2π·v/order constant across each symbol; FSK keeps CPFSK with
  tones now at ±spacing/2 around DC (φ[0] = 0, y[i] = amp·e^{jφ[i]}, so
  y[0] = (amp, 0)); QAM `amp·(I_k + j·Q_k)` — the constellation IS the
  signal. Symbol streams, mapping/normalization conventions, spb clamp and
  all defensive fallbacks are unchanged (AGENTS.md per-block paragraphs
  updated accordingly).
- **FSK low-tone clamp policy removed:** the passband clamp
  `max(0, f_c − spacing/2)` only existed because a passband f_c could sit
  below spacing/2. Baseband tones ±spacing/2 are always valid (spacing knob
  min 100 Hz) and negative frequencies need no clamping — the smoke now
  pins the negative space tone with a spacing = 20000 closed form (tones
  ±10 kHz) instead of the old clamp test.
- **Persistence:** old saved graphs / exports may still carry a stale
  `carrierFreq` param on these nodes. `parseDoc` passes node params through
  untouched and the blocks read only their declared keys, so the extra key
  is inert — no migration or doc-version bump was needed.
- **Smoke:** 474 → **473 checks**. Closed forms rewritten to the baseband
  expressions (bit-exact `sameBuf` matches kept, incl. the spb=67 and
  spacing=20000 cases); FSK divergence-vs-phase-reference check now uses
  tones ±1250 and complex distance (asserts > 0.5; the random-walk phase
  residual can reach the full chord of 2). Passband-only checks were
  replaced by baseband pins: complex constant-envelope checks (PSK/FSK/QPSK
  |y| = amp per sample), exact per-symbol constellation spot checks for
  QAM (`Math.fround` equality across the symbol window), FSK
  instantaneous frequency = ±1 kHz at *every* step (CPFSK phase steps are
  tone-exact across boundaries too), PSK per-symbol phase = 2π·v/order via
  atan2, FSK spectrum peak at bins 20/2028 (tones ±1280 Hz via spacing
  2560 @ Fs 131072; measured tone/peak 0.84 and 1.00), QAM spectrum
  baseband-centered (near-DC bins ±1 kHz vs ≥9.7 kHz band; measured 155×,
  threshold 10×), and `!('carrierFreq' in defaults)` presence checks. The
  old analytic-signal demodulation cross-check section is gone — with
  baseband output it was validating a round-trip the blocks no longer
  perform. store-smoke unchanged (36). Lint/build clean. No e2e run (the
  e2e specs don't touch these blocks; engine-only change).

## Session: digital modulation — QAM source

- **`qamSource` block** (chord `m q`, key `q` was free in `modulation`;
  existing modulation keys were `a` AM, `m` FM, `k` ASK, `p` PSK, `f` FSK;
  `modulation` category): pure source, no inputs, one time output `signal`.
  Params: bitRate (knob log 10–50k, default 1000 — **bit** rate,
  symbolRate = bitRate/log2(order)), amplitude (knob 0–2 V, default 1 —
  peak constellation-point magnitude), carrierFreq (knob log, default
  5000), order (select '4 (QPSK)' / '16', default '4'), seed (number,
  default 1). Symbols v ∈ [0, order) from the shared `symbolStream`
  (`src/engine/digital.ts` — reused as-is, no changes);
  `spb = samplesPerSymbol(Fs, bitRate, log2(order))` — order 4 is
  2 bits/symbol (spb = 200 at default Fs/bitRate), order 16 is 4
  bits/symbol (spb = 400).
- **Conventions a future agent must know:**
  - **Constellation:** natural (non-Gray) binary mapping, **MSB → I**.
    Order 4: v = 2·b1 + b0 (b1 MSB), I from b1, Q from b0, per-axis grid
    coords {−1, +1}. Order 16: high 2 bits → I, low 2 bits → Q, per-axis
    grid coord g = (2d−3)/3 ∈ {−1, −1/3, +1/3, +1} from the 2 bits
    d ∈ {0..3}. (The task brief's example "v=3 → I=−1, Q=−1" was
    inconsistent with its own formula; the formula + MSB→I won: v=3 →
    I=+1, Q=+1.)
  - **Normalization:** divide every grid coordinate by √2 — the maximum
    point magnitude (the corner (1,1), shared by both orders' grids) — and
    scale by amp, so the maximum point MAGNITUDE equals the amplitude knob:
    QPSK points at radius amp (unit circle), 16-QAM corners at amp, inner
    points at amp/3. Uniform across orders.
  - **Upconversion:** y[i] = amp·[I_k·cos(2π·f_c·i/Fs) − Q_k·sin(2π·f_c·i/Fs)],
    k = floor(i/spb) — the Re{(I+jQ)·e^{j2πf_c·t}} form with **one
    continuous carrier phase reference** across the whole buffer (same
    convention as `askSource`; the amplitude/phase steps at symbol
    boundaries are the modulation). Real output (imag exactly zero, no
    `complex` flag) — the constellation lives in the cos/sin upconversion,
    not in the Signal. Envelope bound |y| ≤ amp·√(I²+Q²) ≤ amp per sample
    (smoke: max|y| ≤ amp+1e-6 and > 0.5·amp at default params; measured
    0.9877·amp — sample-grid alignment, cos(0.05π)).
  - Reuses `symbolStream` + `samplesPerSymbol` unchanged; defensive
    fallbacks mirror `pskSource`: order ∉ {4, 16} → 4, bitRate ≤ 0 → 1000,
    seed validated with `Number.isInteger` (→ 1 otherwise), amp clamped ≥ 0,
    NaN amp/carrierFreq → defaults.
- Smoke 427 → **461 checks** (34 new: registration/chord map, determinism,
  structure, bit-exact closed forms for order 4 (spb 200) and order 16
  (spb 400), QPSK + 16-QAM symbol-window spot checks (cos/sin correlation
  signs + magnitudes vs the mapped I/Q, window peak vs point magnitude),
  envelope bounds, spectral sanity (1024-pt FFT, peak within 3 bins of the
  fc bin 51, near-band energy > 10× the sub-1.5 kHz band — measured ~586×),
  spb-clamp edge at Fs = 2 kHz / bitRate 50 kHz order 16, tiny n=1/n=2
  buffers, invalid-param fallbacks, graph wiring). store-smoke stays 36.
  Lint/build clean. Toolbar/CSS needed no changes (registry-derived). No
  e2e run this session (out of scope).

## Session: digital modulation — FSK source

- **`fskSource` block** (chord `m f`, key `f` was free in `modulation`;
  existing modulation keys were `a` AM, `m` FM, `k` ASK, `p` PSK;
  `modulation` category): pure source, no inputs, one time output `signal`.
  Params: bitRate (knob log 10–50k, default 1000 — **symbol** rate here,
  binary FSK: 1 bit/symbol), amplitude (knob 0–2 V), carrierFreq (knob log,
  default 5000 — **center** frequency), spacing (knob linear 100–20000,
  step 10, default 2000), seed (number, default 1). Tones:
  `f_low = max(0, f_c − spacing/2)` (space, symbol 0),
  `f_high = f_c + spacing/2` (mark, symbol 1). Symbols v ∈ [0, 2) from the
  shared `symbolStream` (`src/engine/digital.ts` — reused as-is, no changes);
  `spb = samplesPerSymbol(Fs, bitRate, 1)`.
- **Conventions a future agent must know:**
  - **Continuous phase (CPFSK)** — φ[0] = 0, φ[i] = φ[i−1] + 2π·f[i]/Fs
    (the step into sample i uses sample i's own tone), y[i] = amp·sin(φ[i]),
    accumulated incrementally in one loop (Float64 `let phi` written into the
    Float32Array). y[0] is always 0; the waveform never jumps at a tone
    switch. This is the deliberate opposite of `pskSource`'s per-symbol
    phase reference — do not "unify" them.
  - **Low-tone clamp policy:** knob ranges permit carrierFreq = 10 Hz with
    spacing = 20000 Hz (raw low tone −9990 Hz); the block clamps the low
    tone to 0 Hz (`max(0, f_c − spacing/2)`), so space symbols freeze the
    phase instead of running a negative frequency. Mark tone unaffected.
  - **Continuity smoke pin:** at default params the tones run an integer
    number of cycles per symbol (4000/6000 Hz × spb 100 / Fs 100 kHz = 4/6
    cycles), so continuous and per-symbol-reference conventions nearly
    coincide (max diff only 0.125 — the boundary-step residue). The
    divergence pin therefore uses **spacing = 2500 (tones 3750/6250)**,
    where the two conventions differ by up to 2.0 in amplitude; the test
    reconstructs the discontinuous buffer and asserts (a) maxDiff > 0.5,
    (b) the actual output's sample-to-sample jumps stay within
    1.1·2π·max(f)/Fs, and (c) at the first 0↔1 symbol boundary the actual
    output is smooth (≤ bound) while the reconstruction jumps (> 0.5).
  - Spectral pin setup: Fs = 131072, bitRate = 1024 (spb = 128),
    carrierFreq = 5120, spacing = 2048 → tones 4096/6144 Hz land exactly on
    bins 64/96 of a 2048-point FFT (64 Hz/bin); center bin 80 stays below
    0.15× peak (measured 0.053×).
  - Reuses `symbolStream` + `samplesPerSymbol` unchanged; defensive
    fallbacks mirror `askSource`/`pskSource`: bitRate ≤ 0 → 1000,
    spacing ≤ 0 → 2000, seed validated with `Number.isInteger` (→ 1
    otherwise), amp clamped ≥ 0, NaN amp/carrierFreq → defaults. Real
    signal (imag exactly zero, no `complex` flag).
- Smoke 394 → **427 checks** (33 new: registration/chord map, determinism,
  structure, bit-exact continuous-phase closed form at default params,
  jump-bound + spacing=2500 divergence/continuity pins, coherent spectral
  peaks, spb-clamp edge at Fs = 2 kHz, low-tone clamp (finite + bit-exact
  fLow=0 closed form), invalid-param fallbacks, graph wiring). store-smoke
  stays 36. Lint/build clean. Toolbar/CSS needed no changes (registry-
  derived). No e2e run this session (out of scope).

## Session: digital modulation — PSK source

- **`pskSource` block** (chord `m p`, key `p` was free in `modulation`;
  `modulation` category): pure source, no inputs, one time output `signal`.
  Params: bitRate (knob log 10–50k, default 1000 — **bit** rate,
  symbolRate = bitRate/log2(order)), amplitude (knob 0–2 V), carrierFreq
  (knob log, default 5000), order (select '2 (BPSK)' / '4 (QPSK)', default
  '2'), seed (number, default 1). Symbols v ∈ [0, order) from the shared
  `symbolStream` (`src/engine/digital.ts` — reused as-is, no changes) map to
  phase offsets **φ_v = 2π·v/order** (natural mapping: BPSK {0, π}, QPSK
  {0, π/2, π, 3π/2}).
- **Conventions a future agent must know:**
  - **Per-symbol phase reference** — output is
    `y[i] = amp·sin(2π·f_c·(i − k·spb)/Fs + φ_v)`, k = floor(i/spb): the
    carrier phase RESTARTS at every symbol boundary (phase jumps ARE the
    modulation). This deliberately differs from `askSource`'s one continuous
    carrier phase — do not "unify" them. Note the smoke pin: at default
    params (fc 5 kHz / Fs 100 kHz → 20-sample period, spb a multiple of 20)
    per-symbol and continuous-phase math coincide, so the closed-form pin
    uses **bitRate = 1500 (spb = 67)**, where the two conventions diverge by
    up to 2.0 in amplitude.
  - Constant envelope: |y| peaks at amp for every symbol (with default
    params a sample lands exactly on the carrier peak, so the smoke asserts
    per-symbol peak === amp within 1e-6, both directions).
  - Reuses `symbolStream` + `samplesPerSymbol` from `digital.ts` unchanged;
    defensive fallbacks mirror `askSource`: order ∉ {2, 4} → 2, bitRate ≤ 0
    → 1000, seed validated with `Number.isInteger` (non-integer/NaN → 1),
    amp clamped ≥ 0. Real signal (imag exactly zero, no `complex` flag).
- Smoke 365 → **394 checks** (29 new: registration/chord, determinism,
  structure, exact closed-form reconstruction for order 2 and 4 plus the
  bitRate=1500 per-symbol-reference pin, constant-envelope per symbol, a
  BPSK 0→1 boundary phase-restart spot check, spb-clamp edge at Fs = 2 kHz
  for both orders, invalid-param fallbacks, graph wiring). store-smoke
  stays 36. Lint/build clean. Toolbar/CSS needed no changes (registry-
  derived). No e2e run this session (out of scope).

## Session: digital modulation — ASK source

- **New branch `digital-modulation`** (worktree `../web-rf-sim-digital`),
  first step of the digital-modulation family (PSK `m p`, FSK `m f`, QAM
  `m q` shipped in the sessions below; only OFDM `m o` remains planned).
- **`src/engine/digital.ts` (new)**: shared helpers for the family —
  `symbolStream(seed, count, levels)` (i.i.d. uniform symbols in [0, levels)
  over the shared mulberry32, deterministic per seed) and
  `samplesPerSymbol(sampleRate, bitRate, bitsPerSymbol)` with the required
  `max(1, …)` clamp (at Fs = 2 kHz / bitRate = 50 kHz the raw ratio is < 1;
  without the clamp it rounds to 0 → division by zero / infinite loop).
  Reuse both in PSK/FSK/QAM rather than reinventing them.
- **`askSource` block** (chord `m k`, keying; `modulation` category): pure
  source, no inputs. Params: bitRate (knob log 10–50k, default 1000 — this
  is the **bit** rate, symbolRate = bitRate/log2(levels)), amplitude (knob
  0–2 V), carrierFreq (knob log, default 5000), levels (select '2 (OOK)' /
  '4', default '2'), seed (number, default 1). Unipolar mapping
  a = amp·v/(levels−1): levels 2 → {0, amp} classic OOK; levels 4 →
  {0, amp/3, 2amp/3, amp}. Output `a_k·sin(2π·f_c·i/Fs)`, k = floor(i/spb),
  **one continuous carrier phase** for the whole buffer (no per-symbol
  phase reset); last symbol may be truncated by the buffer end. Real
  signal (imag exactly zero, no `complex` flag). Defensive fallbacks mirror
  `fft`: levels ∉ {2,4} → 2, bitRate ≤ 0 → 1000, NaN/non-integer seed → 1
  (note: seed uses `Number.isInteger` validation, **not** `Math.round` like
  noiseSource — a non-integer seed falls back to 1 rather than rounding),
  amp clamped ≥ 0.
- Smoke 334 → **365 checks** (31 new: registration/chord, determinism,
  structure, closed-form exact reconstruction for levels 2 and 4 via
  `symbolStream`, per-symbol envelope levels, spb clamp edge at Fs = 2 kHz,
  invalid-param fallbacks, graph wiring). store-smoke stays 36. Lint/build
  clean. `k` was free in `modulation` (existing: `a` AM, `m` FM).
- Toolbar/CSS needed no changes (registry-derived; `modulation` accent
  already exists). No e2e run this session (out of scope).

## Session: complex (I/Q) engine refactor + implementation comparison

The big infrastructure session. Executed via a subagent from a fixed brief
(`/tmp/opencode/subagent-prompt-complex.md`, user-approved design decisions);
then a second, independently committed implementation of the same brief was
discovered on branch `complex-engine` (worktree `../web-rf-sim-complex`,
commit `95613ad`) and the two were compared and reconciled.

- **Engine is complex under the hood**: `Signal.samples` is now interleaved
  re/im (length 2N, same layout as `Spectrum.bins`); `Signal`/`Spectrum`/
  `Spectrogram` carry an optional `complex?: boolean` (absent = real);
  `signalSampleCount()` returns N. All 17 blocks handle complex inputs;
  real-only behavior is unchanged (imag exactly zero, flag absent).
  `src/engine/hilbert.ts` (new) holds the 63-tap Hann Hilbert kernel shared
  by `analyticSignal` (new block, real→complex textbook analytic signal) and
  `phaseNoise` (legacy rotation direction preserved).
- **Comparison doc: `docs/complex-engine-implementation-comparison.md`** —
  full A (master) vs B (`complex-engine`) analysis with R1–R10
  recommendations, each grounded in file:line and numerically verified.
  Key finding: **A's analyticSignal had an inverted imag sign**
  (correlation-style application of the odd kernel yields `−H(x)`); its
  316 magnitude-only smoke checks could not catch it. R1/R2/R4/R8 were
  ported from B; R3 (A's hilbert double-clamp — B NaNs for n ∈ [1,31])
  kept; R6/R7 explicitly not ported; R5/R9 applied as polish; R10 no action.
- **Conventions to know**: FM on complex carriers emits
  `A·e^{j(2πf t + φ₀ + 2πk_f∫m − π/2)}` (real part identical to the real
  path; deviation 0 reproduces an analytic carrier); phaseNoise excludes/
  re-adds the complex mean on the complex path; `analyticSignal` is chord
  `u h` with input port `in`; `isComplexSignal/Spectrum/Spectrogram()`
  helpers in types.ts are the way to branch on complexity. The Hilbert
  kernel's gain at 1 kHz/Fs=100 kHz is |H| ≈ 0.57, but the *envelope* of the
  analytic output is ~0.80 (real part unattenuated) — don't "fix" either.
- Smoke grew 266 → **334 checks** (complex closed forms, sign pins,
  tiny-input NaN guards, flag propagation, FM/AM complex carriers);
  store-smoke stays 36. e2e re-run after the refactor: 7/7 pass.
- Reconciliation landed as commits `00870e2` (refactor), `c681b65`
  (review-gap tests), `5b3a6bd` (isComplex* helpers + analyticSignal
  key/port rename), `b022081` (architecture-tree doc). The `complex-engine`
  worktree/branch were then removed — its value is in master, a git merge
  would only conflict.

## Session: channel impairments (AWGN + phase noise)

- **Two new `channel` blocks** complete the impairments the category was
  created for: `awgn` (chord `c a`, sigma 0–2 V + seed) and `phaseNoise`
  (chord `c p`, sigma 0–45° + seed). Toolbar/chords/CSS needed no changes
  (registry-derived; purple channel accent already existed).
- **`src/engine/random.ts` (new)**: shared `mulberry32` + Box-Muller
  `gaussPair`, extracted from `noiseSource` (refactored to import it —
  noise sequence is bit-identical, same rand() call order). Both channel
  blocks reuse it, so `awgn` with seed 1 emits exactly the
  `noiseSource(seed 1)` sequence added sample-wise.
- **`awgn`**: `y = x + σ·g[n]`, σ per sample in volts; sigma 0 → exact
  passthrough (no PRNG work); deterministic per seed; output follows input
  length/rate/duration. Preview-grade: per-sample σ (SNR depends on signal
  power), no dB/SNR param yet.
- **`phaseNoise`**: Wiener random walk `φ[n] = φ[n−1] + σ·g[n]`
  (φ[0] = 0 — first sample always untouched), applied by rotating the
  analytic signal: fixed 63-tap Hann-windowed Hilbert transformer (same
  windowed-sinc 'same'-convolution pattern as `lowpassFilter`), output is
  `Re{z·e^{jφ}}` with the mean excluded from rotation (pure DC passes
  exactly). **Reflect padding** at the convolution edges (not zero-padding
  like lowpass): zero padding breaks the kernel's antisymmetry at the
  boundaries → nonzero `H(x)` at the edges → a drifting walk visibly
  wobbles constant inputs there (measured 0.39 V dip on a 0.5 V DC line at
  sample 0/1999 with σ=10°). Reflect padding makes DC exact end to end.
  Preview-grade: walk drifts unboundedly (variance ∝ time), accuracy
  degrades near DC/Nyquist where the 63-tap Hilbert estimate is weak.
- Smoke +19 checks (266 total): deterministic/seed-difference, sigma-0
  exact passthrough, missing-input `{}`, noise mean/stddev ≈ σ, first
  sample untouched, 1° tone peak/rms preservation, pure DC exactness,
  20° perturbation, bounded real output. Lint/build/smoke:store clean.

## Session: Playwright browser verification

All pending browser-verification items are now covered by `tests/e2e.spec.ts`
(7 tests, `npm run test:e2e`, ~15 s): STFT→Waterfall wiring via drag-connect
(with live `port-valid` ring) and wire tool (`w` + node clicks), waterfall
canvas pixel check (bright at 1 kHz tone row, dark mid-band), waterfall
autoscale capture / wheel zoom / drag pan / shift+wheel frequency zoom /
`pan y`, cross-domain drag rejection (`port-invalid` ring + toast with STFT
hint + no edge), one step per knob/node drag gesture, 400 ms coalesced name
and Fs edits, Alt+F/E menus + bare `f` Filter menu, add-block chords
(`u t`, `g w`, `u a`, `u r`), Undo/Redo disabled states, Reset and Import
undo (including invalid-file toast), and waterfall color stability across
pan/zoom (whole-spectrogram calibration; verified it fails on the old
visible-area calibration). All green across repeat runs; lint, build,
smoke, smoke:store clean.

Hard-won selector/trap knowledge lives in **`PLAYWRIGHT.md`** (new): chorded
menu items get spaces in their accessible name ("S T FT") → `menuName()`
regex helper; `page.addInitScript` has no module scope (module consts throw
silently); toolbar-added blocks spawn at canvas center + jitter and overlap —
drag them apart by `.block-cat` before wiring or Playwright clicks retry
forever; wait ~300 ms after `a` (fitView animates) before `boundingBox()`;
`setInputFiles` buffers must be `Buffer`; observe app state via the
localStorage doc with `expect.poll` (plot `view`/`panY` is the pan/zoom/
undo observable); history redo replays chronologically; pan clamps at plot
edges (assert "moved", not exact values).

## Session: STFT + waterfall graph

- **Third signal domain**: `Spectrogram { frames: Float32Array[], fftSize,
  sampleRate, hopSize }` added to `EdgeSignal`; `SignalDomain` is now
  `'time' | 'freq' | 'spectrogram'`. New guards `isSignal`/`isSpectrogram`
  and `signalDomain()` classify payloads; `evaluate()` uses the helper so
  spectrograms cannot reach time/freq ports (and vice versa). All time blocks
  now reject non-`Signal` payloads with `isSignal()` instead of just
  `isSpectrum()`. `converterForDomains(source, target)` is pair-based:
  FFT for time→freq, IFFT for freq→time, STFT for time→spectrogram,
  IFFT then STFT for freq→spectrogram, and no hint out of spectrogram.
- **Shared windows**: Hann / Blackman-Harris construction moved from `fft.ts`
  into `src/engine/windows.ts`; both FFT and STFT import it.
- **New blocks**: `stft` (`u t`, utility, time→spectrogram) computes one FFT
  per hop window over the actual frame samples (coherent-gain normalized),
  `size` 256–8192 default 256, `window` default hann, `hop` 1/2/1/4/1/8 of
  size default 1/4; frame count `floor((N−size)/hop)+1`, one zero-padded
  frame if shorter. `waterfallGraph` (`g w`, graph) is a spectrogram sink
  rendering `WaterfallPlot`. Both registered in `blocks/index.ts`; keys `t`
  (utility) and `w` (graph) were free.
- **WaterfallPlot**: time × frequency × dB canvas, heat palette with a 100 dB
  window relative to the visible peak, autoscale toggle, `pan y` button (manual
  mode only) that makes drag pan frequency in addition to time (default drag
  is time-only, cursor `move` when active), and wheel/shift+wheel zoom
  (time X, frequency Y). Uses `PersistedPlot.view` (`start`/`end` seconds,
  `yMin`/`yMax` Hz) plus `panY`, and the same gesture hooks as the other plots
  for single-step undo. `BlockNode` special-cases it to 600 px graph width.
  Port color `--dom-spectrogram` (pink) + toolbar legend.
- Smoke +13 checks (registration/keys, frame count/bin/hop, coherent-tone
  peak calibration, no-output sink, missing input, invalid param fallback,
  cross-domain error); **182 checks total**. Lint + build clean.
- The ad-hoc store probes used during undo/redo and STFT work were promoted
  into `scripts/store-smoke.ts` (30 checks) and exposed as
  `npm run smoke:store`; it keeps the hand-rolled `check()` style, uses
  relative imports, and `process.exit()`es so autosave timers cannot hang
  Node. Engine smoke stays pure (no store/React imports).
- Browser verification (STFT → Waterfall wiring via drag/wire tool, port
  colors, waterfall pan/zoom/autoscale, undo of a plot drag) is now covered
  by `tests/e2e.spec.ts` — see the Playwright session at the top.

## Session: undo/redo + File/Edit menus

- **New `src/state/history.ts`**: pure `createHistory`/`pushHistory`/`undoHistory`/`redoHistory`
  over `PersistedDoc` snapshots, `HISTORY_LIMIT = 50` (one constant to
  retune). `past`/`future` arrays plus `current`; `sameDoc` uses
  `JSON.stringify` so no-op commits are skipped; new commits clear future.
  Cap evicts oldest past entries. Smoke +13 checks (initial state, boundary
  no-ops, push/no-op, undo/redo, future clear, cap eviction); **169 checks
  total**.
- **Store wiring**: history seeded from the hydrated doc. `withHistory(patch)`
  merges a patch into current state, builds a snapshot with **viewport
  omitted**, and returns `canUndo`/`canRedo` flags. Point actions commit one
  step; `beginGesture()`/`endGesture()` gate knob drags (`Knob.tsx`),
  node drags (`onNodesChange` reads `position` changes' `dragging`) and plot
  pans (both plot canvases) into one step per gesture; `beginGesture()` is
  idempotent while active so React Flow's many `dragging: true` batches do
  not split a drag into several steps. Name, Fs/duration and
  wheel zoom coalesce on a 400 ms idle timer, flushed before gestures and
  undo/redo. Commit-on-doc-diff keeps selection, React Flow dimension
  changes, wire mode, toast and viewport out of history. `undo`/`redo` apply
  via a shared `applyDoc` (also used by `loadGraph`): re-evaluate, clear wire
  mode, keep current viewport, `nodeCounter = Math.max`. Reset and Import
  push steps and are undoable; history is memory-only and absent from JSON
  export/import.
- **Toolbar**: Export/Import/Reset moved into a new **File** menu (Alt+F,
  underline accelerator) and Undo/Redo into a new **Edit** menu (Alt+E).
  `MenuId = 'file' | 'edit' | BlockCategory` generalizes the single-open-menu
  state; category letters still jump menus, `chordPending` covers File/Edit
  too, and keyboard-opened menus keep the 2 s auto-close. Edit button is
  always enabled; Undo/Redo items are independently disabled via
  `canUndo`/`canRedo` with right-aligned `Ctrl/⌘+Z` hints. CSS adds
  `.tmenu-item:disabled`, `.tmenu-shortcut`, `.tmenu-sep`.
- **App.tsx**: Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z / Ctrl+Y handled before the
  modifier bail and before `isChordPending()`, but after `isEditableTarget`
  so native undo still works in inputs.
- Lint, build and smoke clean. Browser verification (one step per knob/node/
  plot drag, coalesced name/Fs edits, Undo/Redo disabled state, Reset/Import
  undo, Alt+F/E and bare `f` still opening Filter) is now covered by
  `tests/e2e.spec.ts` — see the Playwright session at the top.

## Session: delay block (channel category)

- **First `channel`-category block: `delay`** (`src/engine/blocks/delay.ts`,
  chord `c d`, accent purple `#c084fc`): sample-based delay line over the
  finite eval buffer, `D = round(delayMs/1000·Fs)` with a `delay` knob
  0–50 ms (step 0.1, default 1). Samples before `D` stay zero, delay 0 is an
  exact passthrough copy, output length/rate/duration equal the input's.
  Fractional ms values round to the nearest sample (linear interpolation is
  noted in AGENTS.md as a possible upgrade). Rejects `Spectrum` inputs and
  returns `{}` when unconnected, like the other time-domain blocks.
- New category plumbing: `BlockCategory` union + `CATEGORY_ORDER` (before
  `graph`) + `CATEGORY_KEYS` (`c`) + `--cat-channel` / `.cat-channel` /
  `.tbtn.cat-channel:hover` CSS.
- Smoke +12 checks (registration, 0.1 ms = 10-sample shift, zero-padded head,
  passthrough at 0, fractional rounding, length/rate/duration, partial graph,
  sine→delay→timeGraph, chord key); **156 checks total**. Lint + build clean.

## Session: AWGN noise source (noise category)

- **New block `noiseSource`** (`src/engine/blocks/noiseSource.ts`, label
  "AWGN Source", pure source: no inputs, one time output `signal`): white
  Gaussian noise via Box-Muller over a seeded mulberry32 PRNG — `u1` clamped
  to 1e-12 so `Math.log(0)` never fires, pairs generated cos/sin per two
  samples (odd n handled by dropping the second half). Determinism required
  and smoke-tested: identical params → identical buffers; different `seed` →
  different buffers. `sigma` (knob 0–2 V, default 0.3) is the noise std-dev;
  clamped to ≥ 0 and **sigma 0 short-circuits to an exact all-zero
  Float32Array** (no PRNG work). `seed` is the first `kind: 'number'` param
  in the registry (default 1, integer step 1). Stats at seed 1, sigma 0.3,
  N=2000: mean ≈ −0.002, std ≈ 0.304.
- **New `noise` category** (third added, after `filter`): `BlockCategory`
  union + `CATEGORY_ORDER` (between `modulation` and `utility`) +
  `CATEGORY_KEYS` (`n`) + `--cat-noise` CSS. **Accent green is `#4ade80`,
  NOT the spec'd `#34d399`** — that hex is already `--cat-source`; green
  family kept as requested.
- Smoke +11 checks (registration, 2 chord keys incl. the previously missing
  `lowpassFilter: 'l'`, determinism, seed variance, sigma-0 zeros, mean,
  stddev, sine+noise→add→timeGraph graph); **144 checks total**.

## Session: frozen Y axis in manual plot mode

- **Y autoscale now freezes when autoscale is off** (both `TimePlot` and
  `FrequencyPlot`): previously Y was recomputed from the visible window
  every draw even in manual mode, so a filtered signal always filled the
  frame and only the axis legend changed. Now `view` carries optional
  `yMin`/`yMax` (V or dB): the autoscale toggle captures the current
  computed Y range when switching to manual; pan/first wheel also capture
  if not yet frozen; shift+wheel zooms Y around the cursor (deltaY with
  deltaX fallback — browsers rewrite Shift+wheel to horizontal scroll).
- **Free Y panning**: a `pan y` button (manual mode only, next to
  `autoscale`, both inside a shared `.plot-btns` container) toggles
  `panY`, which turns drag into a free 2D pan — vertical drag moves the
  frozen Y window, cursor becomes `move`. Fix for inspecting signals with
  large DC offsets after an LPF. Re-enabling autoscale clears the manual
  window AND `panY` (`view: null`).
- `PersistedPlot` extended with `panY?` and `view.yMin?`/`view.yMax?`;
  `sanitizePlot` keeps booleans and drops inverted/non-finite Y pairs
  (old docs unaffected, no version bump).
- Smoke +3 checks (round-trip of frozen Y, inverted pair dropped,
  non-finite pair dropped); **144 checks total**.

## Session: lowpass filter block (filter category)

- **First `filter`-category block: `lowpassFilter`** (chord `f l`, red
  accent `--cat-filter`): windowed-sinc FIR with `cutoff` (log knob
  50–25000 Hz), `taps` (odd 7–127), `window` (rectangular/hann/
  blackmanHarris). Taps normalized to unity DC gain and convolved
  **centered** ('same', zero-padded edges) → zero group delay; edge
  transients only. `cutoff ≥ Nyquist` is a passthrough copy; even taps
  round up; unknown window falls back to rectangular.
- New category plumbing: `BlockCategory` union + `CATEGORY_ORDER`/
  `CATEGORY_KEYS` (f) + `--cat-filter` CSS — this is the template for
  future categories (`noise` `n`, `channel` `c`, `sync` `y`).
- Smoke +7 checks (registration, passband ripple, 5× stopband
  attenuation, DC gain, Nyquist passthrough, partial graph); **130
  checks total**.

## Session: multiply + gain utility blocks

- **New `multiply` block** (`u m`): sample-wise product of two time inputs,
  same conventions as `add` (output length = shorter input, rate/duration
  follow input A, `{}` until both inputs connected). Enables the coherent
  DSB-SC detection chain (multiply → future lowpass filter).
- **New `gain` block** (`u g`): single knob `gainDb` (−60…+60 dB, step 0.5,
  default 0), applies linear factor `10^(gainDb/20)`; rate/length pass
  through, `{}` until connected.
- Smoke +8 checks (registration, chord keys, sample-wise product,
  6 dB scaling, graph no errors, gain partial); **123 checks total**.

## Session: AM suppressed carrier (DSB-SC)

- **`amModulator` gains a `suppressedCarrier` checkbox** (default off):
  on, the block emits DSB-SC `y = carrier·(μ·m/norm)` — the `1 +` carrier
  term is dropped, the carrier line disappears from the spectrum (mean ~0,
  envelope inverts at message zero crossings). μ and peakNormalize keep
  their roles as pure gain/normalization on the message product (μ=1,
  normalize off → unity product `carrier·m`); normalization still makes
  the message amplitude knob a no-op.
- Smoke +4 checks (product formula without `1+`, normalized variant
  scaling, mean ~0, no errors); **115 checks total**.

## Session: FM modulator block

- **New block `fmModulator`** (`src/engine/blocks/fmModulator.ts`,
  category `modulation`, chord `m m` per the planned map): inputs
  `carrier` + `message` (time), one knob — `deviation` 0–25000 Hz
  (frequency sensitivity k_f; peak deviation = k_f × peak|m|). Carrier
  frequency/amplitude/phase are taken from the carrier *input signal*
  (estimated: zero-crossing count → f_c, peak |carrier| → A_c, asin of
  first sample with branch disambiguated via the second sample → φ₀), so
  there is no carrier-freq param to keep in sync — a dialog for extra
  params was considered but unnecessary since everything fits knobs.
  Output: `y = A·sin(2π·f_c·t + φ₀ + 2π·k_f·∫m dt)` with a trapezoidal
  message integral; output length = shorter of the two inputs, rate
  follows the carrier.
- Precision caveat (documented in AGENTS.md): estimates are exact for
  bin-centered carriers (integer cycles per window — the common case in
  this sim); arbitrary carriers carry ±½-cycle error (±12.5 Hz at 20 ms),
  and non-tone carriers are not meaningful inputs.
- Smoke +6 checks (registration, deviation-0 ≡ carrier, closed-form match
  at β=10 with 1 kHz/100 Hz tones, carrier phase 90° honored, missing
  inputs → `{}`, chord key); **111 checks total**.

## Session: square wave source

- **New block `squareSource`** (`src/engine/blocks/squareSource.ts`): four
  knob params mirroring the sine source (frequency log 10–50 kHz, amplitude
  0–2 V, phase 0–360°) plus **duty cycle** (knob 0–100 %, default 50).
  Waveform is two-level ±amp: `frac = (freq·i/Fs + phase/360) mod 1`,
  sample = `frac < duty/100 ? amp : -amp` — phase 0° puts the rising edge
  at t=0 (cycle starts high), phase 180° inverts polarity, duty 0 %/100 %
  sit at −amp/+amp. No anti-aliasing (harmonics above Nyquist fold —
  preview-grade, consistent with the resampler caveat).
- Chord `s q` (key `q` in the `source` category). Appears in the Source
  dropdown automatically via the registry.
- Smoke +6 checks (registration, 50 %/25 % duty waveform, phase inversion,
  duty 0 % clamp, chord key); **105 checks total**.

## Session: keyboard chords (add-block menus + view keys)

Built the two-stage chord system from the open-items list (user-approved
proposal), with the future-expansion policy folded in:

- **Category rename**: `sink` → `graph` (types.ts union, timeGraph/freqGraph
  defs, Toolbar `CATEGORY_ORDER`, all `--cat-sink`/`.cat-sink` CSS →
  `-graph`) so the chord prefix `g` reads naturally.
- **Registry**: `BlockDef.key?` chord letter; `registerBlock` throws on a
  duplicate key within the same category (cross-category reuse is legal).
  Keys assigned: sine `s`, AM `a`, resampler `r`, add `a`, FFT `f`,
  IFFT `i`, time graph `t`, freq graph `f`.
- **Chords (Toolbar.tsx)**: the first key opens the category dropdown as
  immediate visible feedback, the second key adds the block; a category
  prefix while a menu is open jumps straight to that menu. Closing:
  Escape, outside mousedown, or a 2 s auto-close — but only for
  keyboard-opened menus (`keyOpen` state); mouse-opened menus keep classic
  no-timeout dropdown behavior. Unknown second keys are ignored silently
  (Windows-accelerator style, menu stays open). A defect found during
  testing: `m` + `a` added the AM block AND re-centered the canvas — App's
  bare-key handler didn't know a chord was pending. Fix: a module-level
  `chordPending` flag in `keyboard.ts` (`setChordPending` from the
  Toolbar's `keyOpen` effect, `isChordPending()` checked by App.tsx before
  handling `w`/`a`/`+`/`-`; Escape still exits wire mode).
  `isEditableTarget` moved to shared `src/components/keyboard.ts`
  (App.tsx imports it too).
- **Windows-style labels**: the chord letter in every category button and
  menu item is underlined + accent-colored (`.key-underline`, colored via
  the category's `--cat`); `.key-cap` letter badge is the fallback when the
  letter isn't in the label (`KeyLabel` helper in Toolbar.tsx).
- **View keys (App.tsx)**: `a` fit view, `+`/`=` zoom in, `-`/`_` zoom out
  (bare keys, modifier-guarded; ctrl/cmd deliberately reserved for the
  browser — no ctrl+R fit view, that key is page reload).
- **Future map documented in AGENTS.md** with user decisions baked in:
  digital modulation as **separate blocks** — `m p` PSK, `m q` QAM,
  `m f` FSK, `m o` OFDM (analog FM would take `m m`); fit view lives on
  `a` because `f` is reserved for the planned `filter` category; planned
  categories `noise`→`n`, `filter`→`f`, `channel`→`c`, `sync`→`y` appear
  in dropdowns automatically via the registry, needing only `--cat-<name>`
  CSS + the `BlockCategory` union.
- Toolbar hint rewritten for the new keymap. Smoke +10 checks (the 8 block
  keys, duplicate-key-in-category throw, cross-category key reuse);
  **99 checks total**. Not yet verified visually in a browser.

## Session: Blackman-Harris window + auto-width selects

User request (first open item from the list), with an explicit constraint:
the FFT window dropdown must actually fit its option text (the 84 px select
was why the rectangular option displayed as "None").

- **Engine** (`fft.ts`): new `blackmanHarris` option — the symmetric 4-term
  Blackman-Harris window (coefficients 0.35875 / 0.48829 / 0.14128 /
  0.01168). Window construction refactored into a `windowSamples(kind, n)`
  helper returning the window or `undefined` (rectangular / unknown value /
  n ≤ 1); `process` applies it generically with the same coherent-gain
  (mean-of-window) normalization Hann used, so bin-centered tones stay
  calibrated at A/2 for every window. Fallback pattern unchanged: unknown
  `window` values → rectangular.
- **Dropdown width** (`index.css`): `.param select` is now
  `width: auto; min-width: 84px` — selects size to their longest option in
  every browser, so nothing truncates regardless of label length. With the
  constraint gone, the rectangular option's display label was restored from
  "None" to "Rectangular" (stored value `rectangular` unchanged; no
  migration). Short selects (FFT `size`) keep the 84 px look via the
  min-width. The two FFT selects may wrap to two rows inside the 232 px node
  with the longest label — expected, the node just grows.
- **Main-lobe extent measured numerically** (window DTFT at integer-bin
  offsets, N=1024): Hann significant ±1 bin (nulls ±2); Blackman-Harris
  significant ±3 bins (−36 dB at ±3, nulls at ±4). Documented in AGENTS.md.
- Smoke: +6 checks — BH coherent-tone calibration (peak bin 10, magnitude
  ≈ 0.5 within 1e-3) and BH leakage on the 10.5-bin fractional tone
  (sidelobe RMS < rect/100, < hann, < 0.001); leakage graph gained a third
  FFT node. **89 checks total** — note the count includes 7 checks from
  parallel `add`-block work that appeared in the tree during this session
  (untracked `src/engine/blocks/add.ts` + registry import + smoke section +
  AGENTS.md docs); that work is untouched by this session.

## Session: viewport persistence

User bug report: with a large layout, refresh always zoomed out/fit — the
canvas pan+zoom was never saved. Root cause: `fitView` (App.tsx) re-fits on
every mount and nothing persisted the viewport.

Fix — the viewport (`{x, y, zoom}`) now persists as an optional doc-level
field:
- `persistence.ts`: `PersistedDoc.viewport?` + `sanitizeViewport` (finite
  x/y, zoom in `(0, 10]`; invalid → dropped).
- `store.ts`: `viewport: Viewport` state + `setViewport` action (no
  re-evaluation); `buildDoc(settings, nodes, edges, viewport)` includes it;
  `loadGraph` adopts `doc.viewport ?? current`; module consts
  `initialViewport` + exported `viewportRestored` flag. No version bump.
- `App.tsx`: `fitView` is now conditional (`fitView={!viewportRestored}`) —
  fresh users still get the nice fit-on-mount, returning users restore the
  exact saved pan/zoom via `defaultViewport`. `onMoveEnd` stores the
  viewport (debounced autosave picks it up). Programmatic fitView does not
  fire `onMoveEnd`, so a fit-only session is not persisted until the user
  pans — matches old behavior.
- `Toolbar.tsx`: import applies `doc.viewport` via
  `useReactFlow().setViewport` (programmatic move, no event needed).
- Smoke: +3 `parseDoc` checks (valid viewport kept, non-numeric dropped,
  zero zoom dropped); 76 checks total.

## Session: Hann window on the FFT block

User request (first open item from the list). New `window` select param on
the `fft` block (`rectangular` default / `hann`), same fallback pattern as
`size`: unknown values → rectangular, missing param (old saved graphs) →
default. Implementation in `fft.ts`:
- `hannWindow(n)` builds the symmetric Hann window (`2πi/(n-1)`) over
  over the *actual* sample count `n = min(size, samples.length)` — windowing
  happens before zero-padding, never over the padded length.
- Windowed samples are divided by the window's **coherent gain** (mean of
  the applied window, `sum(w)/n`) so a bin-centered tone keeps the same
  calibrated peak magnitude as rectangular (amplitude A → 0.5 peak bin).
  This is the design choice that keeps Freq Graph amplitude readouts
  comparable across windows.
- Known visual side effect (documented in AGENTS.md): even a bin-centered
  tone spreads ±1 bin under Hann (main-lobe width) — not a bug.
Smoke: +7 checks (coherent-tone calibration with Hann, leakage comparison
rect vs hann on a fractional-bin tone outside bins 7–14 — hann sidelobe RMS
< rect/10 and < 0.01 — and invalid `window` falling back to rectangular);
73 checks total. Blackman-Harris stays on the open-items list. Cosmetic:
the rectangular option displays as **"None"** (select box is 84 px, too
narrow for "Rectangular"); the stored value is still `rectangular`.

## State of the project

Stable and verified: `npm run lint` clean, `npm run build` succeeds,
`npx -y tsx scripts/smoke.ts` passes all 76 checks. Git repo initialized on
branch `master` with root commit `ac6670f` (initial import of all sources;
`dist/` and `node_modules/` are gitignored). `dist/` in the tree is current
(contains the frequency-domain blocks, toolbar dropdowns, FrequencyPlot zoom,
localStorage autosave, and graph file export/import).

## Session: graph file export/import

Extension of the persistence MVP (user-chosen next move from the open-items
list). **Export** downloads the current graph as pretty-printed JSON
(`rf-sim-graph.json`) via Blob + detached-anchor click; **Import** uses a
hidden `<input type="file">` behind a toolbar button, reads the file with
`File.text()`, validates with `parseDoc`, and swaps the graph in through the
new `loadGraph` store action (restores `nodeCounter` via `maxIdCounter`,
re-evaluates, resets wire mode). No confirm on import — the file picker is
the deliberate step (unlike Reset). Feedback is toast-based: "graph imported"
on success; distinct messages for an invalid file vs an unreadable one.
Doc-building was deduplicated into `buildDoc(settings, nodes, edges)` in
store.ts, shared by the autosave subscriber and `exportGraph`. Toolbar order:
Export / Import / Reset. Smoke: +8 round-trip checks (rich doc with boolean/
string params and a node name → `JSON.stringify(doc, null, 2)` → `parseDoc`
→ all fields preserved, `maxIdCounter` correct); total 62 checks.

## Session: plot view persistence

User bug report: Time/Freq Graph view state (autoscale toggle + pan/zoom
window) reset on reload. Root cause: `auto`/`view` were local `useState`
inside `TimePlot.tsx`/`FrequencyPlot.tsx`, never reaching the store or doc.

Fix — the plots are now fully controlled by per-node data:
- `persistence.ts`: new optional `PersistedPlot { auto?: boolean; view?:
  { start, end } | null }` on `PersistedNode.data.plot`; `parseDoc`
  sanitizes per node via `sanitizeNode`/`sanitizePlot` (malformed `plot`
  values are silently dropped, the node is kept). Generic `{start, end}`
  keys serve both plot types (seconds for time, Hz for freq).
- `store.ts`: `BlockNodeData.plot?` + `setPlotState(nodeId, plot)` action
  (updates node data only, **no re-evaluation** — like `setName`); included
  in `nodesToDoc`/`docToNodes`. Store subscriber debounce persists it for
  free.
- `BlockNode.tsx` passes `data.plot` + `setPlotState` into both plots.
- `TimePlot.tsx`/`FrequencyPlot.tsx`: `state`/`onChange` props replace the
  autoscale/view `useState`s; autoscale button, wheel zoom, and drag pan all
  emit `onChange({ auto, view })`. `panning` stays local (transient cursor
  feedback, not persistable). Wheel effect deps now include `view`/`onChange`
  (was functional-setView; stale-closure risk otherwise).
- No version bump: absent `plot` → autoscale on, matching old behavior.
- Smoke: +4 `parseDoc` checks (valid plot kept, view-less plot kept,
  malformed view/object dropped); 66 checks total. Old local state shape
  `{x0,x1}`/`{f0,f1}` renamed to `{start,end}`.

## Session: flow-based port layout (worktree `../web-rf-sim-ports`, branch `ports-flow-layout`)

Replaced the hard-coded `PORT_TOP = 46` / `PORT_GAP = 26` handle offsets in
`BlockNode.tsx` with normal-flow port rows. Motivation: parameterless blocks
(`resampler`) rendered ~30 px tall, putting their handles below the node edge;
the magic offsets were also coupled to `.block-header`/`.block-body` CSS.

- `BlockNode.tsx`: no `Fragment` import, no inline `style={{ top }}` on
  handles. Renders `max(inputs, outputs)` `.port-row` divs **between**
  `.block-header` and `.block-body`; row `i` holds input `i` (left) and output
  `i` (right). `Port` renders its own `Handle` + optional label (labels now
  inline in the row, `.port-label-in` / `.port-label-out` via flex auto
  margins). Row alignment across sides is by construction; node height is
  always tall enough for the outermost port — the resampler clipping bug is
  structurally impossible now.
- `index.css`: `.port-row` = `position: relative; display: flex; height:
  26px` (replaces `PORT_GAP`; handles are absolutely positioned by xyflow's
  default CSS and center on the row's edges). `.port-label` is `position:
  static` now, margins instead of `left`/`right`.
- First port row center lands at ~44 px (was 46 px) — near-identical look.
  Multi-input nodes (AM modulator) are ~26 px taller: port rows reserve real
  space instead of overlaying the knob row.
- Verified in the worktree: lint, `tsc -b`, and smoke all pass. Worktree has
  a symlinked `node_modules -> ../web-rf-sim/node_modules` (gitignored).
- Not yet verified visually in a browser — run `npm run dev` in the worktree
  and check: handle dots on node edges, drag-connect + wire tool (`w`),
  valid/invalid hover rings, port labels on the AM modulator, and that edges
  anchor to the moved dots.

## Session: AM normalization checkbox

User noticed the message amplitude knob had no effect on the AM waveform —
root cause: the block peak-normalized the message unconditionally. Fix (user
decision): made normalization a **`peakNormalize` checkbox (default off)** on
the AM Modulator. Default is now the *unnormalized* textbook form
`y = A_c·(1 + μ·m)` — message amplitude scales depth, μ > 1 + amp > 1
overmodulates (the 1.5 knob max is deliberate); the checkbox restores
`y = A_c·(1 + μ·m/peak(m))` (amplitude knob becomes a no-op). Required
`ParamValue` to accept `boolean` and a new `checkbox` kind in `ParamDef` +
`ParamControls` (styled `.param-check`, accent-color checkbox). Existing
saved graphs lack the key and read as off (no migration needed — engine tests
`=== true`). Smoke: 4 new checks (off: amp 0.5 → depth 0.4/peak 1.4 matches
closed form; on: peak 1.8 regardless of amp). Total 54 checks.

### Later in the same session: cross-domain connection UX (merged from wire-ux-feedback)

Silent rejection of cross-domain wiring replaced with three feedback layers:
`onConnectEnd` toast (mismatch w/ FFT/IFFT suggestion vs already-wired, works
for both drag directions — handles normalized by `type`), domain-colored
ports (`port-time` blue / `port-freq` orange + toolbar legend), and a live
green/red hover ring via `useConnection` (no `invalid` CSS class exists on
v13 handles — computed per-handle). Wire mode failures now toast instead of
silently exiting; output→output and input→input drops toast too. Toast CSS
wraps at `min(80vw, 560px)` (was `nowrap`). Deferred options (auto-insert
converter, engine-error badges) are documented under open items below.

## What the last session did (in order) — cross-domain connection UX feedback

User problem: dragging a Freq Graph output onto a time-domain sink (or vice
versa) was **silently rejected** — `isValidConnection` returned `false` and
wire mode exited without a word. Fix shipped (options 1–3 of a discussion;
4–5 documented below under open items), all UI-only, engine untouched:

1. **Toast on rejected attempts** — store gained `toast: string | null` +
   `showToast(message)` (module-level timer, auto-dismiss 4.5 s; new
   `Toast.tsx` rendered in `flow-wrap`, red-tinted `.toast` style). Two paths
   raise it: `onConnectEnd` in App.tsx (fires for invalid drops with
   `FinalConnectionState.isValid === false` + both handles) and the wire tool
   (`wireSelectNode`), which previously returned silently on no-outputs /
   no-inputs / no-compatible-input. Distinguishes "already wired" from
   "domain mismatch"; the mismatch message names the converter
   (`domainMismatchMessage` / `converterForDomains` in store.ts, so text stays
   in one place).
2. **Domain-colored ports** — every `Handle` gets `port-time` (blue) or
   `port-freq` (orange) via a new `Port` sub-component in BlockNode.tsx;
   `--dom-time` / `--dom-freq` in index.css; dot legend at the right end of
   the toolbar (`domain-legend`). Wire mode's crosshair cursor rules and the
   old `.connectionindicator:hover` blue were kept/absorbed accordingly.
3. **Live invalid ring during drag** — same `Port` component calls
   `useConnection` with a per-handle selector returning the hovered handle's
   `isValid` (or `null` otherwise). Selected value is a primitive, so only
   the hovered handle re-renders. Green ring when valid, red + shake when
   not. **v13 gotcha: handles have no `invalid` CSS class** (only `valid`,
   plus `connectingfrom`/`connectingto`/`connectionindicator`), so validity
   must be read from connection state — do not try to style `.invalid`.

Verification: oxlint clean, `npm run build` OK, smoke still 40/40 (engine
untouched, no new assertions needed).

### Options discussed but deferred (user chose to document, not build)

- **Option 4 — auto-insert converter on cross-domain connect:** instead of
  rejecting, insert an `fft` (time→freq) or `ifft` (freq→time) block between
  the two nodes and wire through it. Two flavors: fully automatic (wire "just
  works", but surprising, clutters the graph on accidental drops) vs toast
  with an "insert FFT/IFFT?" action button (explicit, teaches the model —
   the recommended variant if picked up). Implementation sketch: reuse
   `converterForDomains`; in `commitConnection`-adjacent store action, splice
  the new node between source/target with a reasonable position (midpoint of
  the two nodes), then wire source→converter→target in one `set`.
- **Option 5 — accept the edge, surface engine error:** drop the domain check
  from `isValidConnection`, let the edge exist, and show the existing engine
  `errors[id] = 'domain mismatch (...)'` as a badge on the node. Cheap (the
  engine already errors these nodes) but leaves a dangling edge and pushes
  the fix entirely onto the user; worse discovery than 1–3 but more honest
  about graph state. Probably only worth doing if the engine ever needs to
  tolerate mixed-domain graphs (e.g. implicit-conversion mode).

## Previous session (frequency-domain support)

User decision: **explicit FFT/IFFT blocks**, not a hidden time→freq conversion
inside the sink — communication systems (OFDM) work in the frequency domain,
so `Spectrum` must compose as a first-class signal between blocks; sinks only
display. fftshift and a complex (I/Q) time domain were explicitly deferred
until complex-signal work (real-signal display at 0…Fs/2 is lossless).

1. **Engine types** (`types.ts`) — `Spectrum { bins, fftSize, sampleRate }`
   with `bins` interleaved re/im pairs (length `2·fftSize`, bin k at
   `[2k],[2k+1]`); `EdgeSignal = Signal | Spectrum`; `isSpectrum()` guard
   (accepts `undefined`); `PortDef.domain: 'time' | 'freq'`; `BlockDef.process`
   and `EvalResult` carry `EdgeSignal`.
2. **FFT core** (`src/engine/fft.ts`) — in-place iterative radix-2
   Cooley-Tukey (bit-reversal + butterflies), twiddles computed per stage
   (no recurrence drift), `sign` param: −1 forward, +1 inverse (unscaled —
   the ifft block applies 1/N). No new dependency.
3. **Blocks** — `fft` (utility; `size` select 256–8192 powers of two, invalid
   values fall back to 1024; takes the first `size` samples, zero-pads if
   shorter; **rectangular window only**), `ifft` (utility; real part, 1/N;
   copies bins before transforming to stay pure), `freqGraph` (sink; renders
   `FrequencyPlot`). Existing blocks updated to typed ports; time-domain
   blocks also reject `Spectrum` inputs defensively (engine errors first).
4. **Domain enforcement** — `evaluate()` sets `errors[id] = 'domain mismatch
   (...)'` and skips a node whose input domain differs from the port's
   declared domain (checked before the sample-rate check); `isValidConnection`
   in `App.tsx` rejects cross-domain edges via registry port lookups.
5. **FrequencyPlot** (`src/components/FrequencyPlot.tsx`) — magnitude in dB
   (20·log10, normalized by fftSize), x-axis 0…Fs/2, autoscaled y capped to a
   120 dB window (deep noise floors can't squash structure), no pan/zoom in
   v1. `BlockNode.tsx` special-cases `freqGraph` like `timeGraph`.
6. **Smoke tests** — impulse→flat spectrum (core), coherent-tone peak bin /
   magnitude / off-peak quiet, FFT→IFFT round-trip, zero-padding, size
   fallback, domain-mismatch error, freqGraph wiring. 40 checks total.
   Coherent-tone trick: `frequency = k·Fs/N` (bin 10 at Fs=100 kHz, N=1024 →
   976.5625 Hz) gives ~zero leakage and peak exactly A/2.

**Bug found & fixed during testing:** the `fft` block originally packed input
with `reim.set(samples)` — wrong layout; bins are interleaved, so samples must
go to **even indices**. Symptom: energy at 2× the expected bin (20 instead of
10) with leakage. The impulse test could not catch it (an impulse is flat
under any bin permutation); the coherent-tone test did. Gotcha documented in
AGENTS.md.

### Later in the same session: toolbar dropdown menus

User goal: the top bar must not grow one button per block as the catalog
expands. Replaced the flat per-block buttons with **one dropdown per
category** (labels only, user's choice): `+ Source ▾`, `+ Modulation ▾`, …
Categories are now **derived from the registry** — known order
(`source → modulation → utility → sink`) first via `CATEGORY_ORDER`, any new
category appended alphabetically — so a new block shows up in its category
menu with zero toolbar changes. Menus: one open at a time, close on outside
mousedown / Escape / item pick; new nodes still spawn at canvas center +
jitter. CSS: `.tdrop` (positioning + open-state accent), `.tmenu` /
`.tmenu-item` (panel, `--cat` hover accent inherited from `.tdrop.cat-*`);
`.toolbar` gained `position: relative; z-index: 30` so menus paint above the
canvas. Discussed and deferred: single "Add block" menu, filter box,
Ctrl+K palette, side drawer.

### Later in the same session: FrequencyPlot autoscale + pan/zoom

User request: the freq graph lacked an autoscale button and manual zoom.
Ported TimePlot's interaction model verbatim into `FrequencyPlot.tsx`:
same `autoscale` toggle button; OFF enables wheel zoom around the cursor
frequency (1.25× per notch, span clamped to full band … (Fs/2)/500) and
drag-to-pan (pointer capture, grab/grabbing cursor); ON shows the full
0…Fs/2 band and ignores any view (same semantics as TimePlot — the view
persists across toggles). The dB axis auto-fits the **visible** bins
(120 dB window cap kept), so zooming into a band reveals that band's noise
floor; trace and x-axis ticks cover only the visible bin range. UI-only
change — no engine edits.

### Later in the same session: persistence (localStorage autosave + reset)

User scoped persistence as an MVP: auto-save the graph to `localStorage` on
every change plus a reset button; file export/import is a later extension of
the same mechanism. New `src/state/persistence.ts` defines the versioned
`PersistedDoc` (`{ version, settings, nodes, edges }`) plus pure
`parseDoc`/`maxIdCounter` (validation + highest-id-suffix recovery) and thin
`readDoc`/`writeDoc`/`clearDoc` localStorage wrappers. `store.ts` hydrates from
storage at module load (falling back to the default example on
absent/corrupt/version-mismatch), restores the shared `nodeCounter` via
`maxIdCounter` so new ids never collide, and subscribes to the store to
auto-save (300 ms debounce so drags don't thrash storage). New `resetGraph`
action clears storage and restores `defaultNodes/Edges/Settings` (renamed from
the old `initial*` consts). Toolbar gained a **Reset** button (with a
`window.confirm` guard). Smoke tests cover `parseDoc` validation +
`maxIdCounter` (50 checks total). File export/import would reuse
`parseDoc`/serialization + a runtime `loadGraph` action — not built yet.

## Previous session (code review + resampler / rate policy)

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

- **Window functions**: the `fft` block has a `window` select
  (rectangular/hann/blackmanHarris, default rectangular). Windows are
  applied over the actual samples before zero-padding and divided by their
  coherent gain (mean) so bin-centered tone amplitudes stay calibrated; a
  bin-centered tone spreads beyond its own bin under any window (±1 bin
  Hann, ±3 bins Blackman-Harris — main-lobe width) — expected. Other
  windows (flat-top, Kaiser, …) are possible follow-ups.
- **fftshift + complex time domain deferred** (user-agreed): display is
  0…Fs/2, lossless for real signals. OFDM-style complex (I/Q) signals need a
  complex time-domain `Signal` variant plus fftshift display. `Spectrum` bins
  are already complex, so frequency-domain subcarrier mapping could be built
  today without the time-domain work.
- **FFT is single-frame**: takes the first `size` samples of its input; the
  separate `stft` block now handles framing into a spectrogram. Possible
  follow-ups: configurable overlap beyond 1/2–1/8 size, reassignment, or
  frequency-domain processing on individual frames.
- **UI cleanup deferred by user** (good work, later session):
- **Parameterless blocks look clipped**: `resampler` (no params) renders a
  ~30 px node while `PORT_TOP = 46` puts its handles below the node edge.
  Fix by giving `BlockNode.tsx` a min-height or placeholder body for
  `def.params.length === 0 && def.type !== 'timeGraph'` (note: now also
  exclude `freqGraph` — it renders a plot like `timeGraph`).
- **TimePlot min/max sampling stride**: `TimePlot.tsx` computes y-min/max
  with a stride of ~2000 samples, so extremes can be missed by up to one
  stride. Drawing is strided by design (perf); the *stats* loop could be
  full-range instead.
- **Resampler is preview-grade**: no anti-alias filter (documented in
  AGENTS.md). A proper polyphase resampler is the obvious upgrade path.
- **Persistence complete** (localStorage autosave + reset + file
  export/import via `exportGraph`/`loadGraph`, JSON round-trip through
  `parseDoc`). Nothing pending on this thread.
- **`num()` clamping**: blocks fall back to defaults on NaN but do not clamp
  out-of-range values (knob UI clamps, direct param writes could bypass).
- **Chorded menu items render without spaces** (user-reported, CSS-only): in
  the toolbar dropdowns, `KeyLabel` splits the label into three parts
  (before / underlined chord letter / after) and the space that starts the
  trailing text fragment is not rendered — "FM Modulator" displays as
  "FMModulator", "ASK Source" as "ASKSource". The space IS present in the
  DOM; likely a whitespace-collapse interaction between the trailing text
  node and the `key-underline`/`key-cap` span styling (e.g. flex layout or
  `white-space` on the menu item). Fix in `Toolbar.tsx` / `index.css`.
  Related nit in the same helper: the chord underline matches the *first*
  occurrence of the letter, so for FM the `m` underline lands on the M of
  "FM" instead of "Modulator" (and for ASK, `k` on "ASK"). Consider matching
  the chord inside the word rather than at acronym position, or using the
  key-cap badge when the match is in the acronym.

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
npm run smoke                # engine smoke: 479 checks must pass
npm run smoke:store          # store smoke: 36 checks must pass
```

After adding/changing a block or engine behavior: update `AGENTS.md` in the
same change and add smoke assertions.
