# Code Review — web-rf-sim

Review of the codebase with special attention to mathematical accuracy.
Each section below is the report of one review sub-agent. Baseline state at
review time: `npm run lint`, `npm run smoke` (182 checks), and
`npm run smoke:store` (30 checks) all pass.

Severity scale: **critical** (wrong results / crashes in normal use),
**major** (wrong results in plausible use), **minor** (edge cases, contract
violations, robustness), **nit** (style, docs, future-proofing).

---

## 1. FFT core + windowing (`src/engine/fft.ts`, `src/engine/windows.ts`)

Method: first-principles derivation plus numeric verification via scratch
scripts (naive float64 DFT and an independent float64 FFT as references,
bit-reversal/twiddle inspection, window value/mean/peak checks, end-to-end
runs of the real `fft` block). 76/76 checks pass. The FFT and window math is
fundamentally correct; one narrow edge-case bug and informational notes below.

**No critical or major defects found.**

### 1.1 MINOR — symmetric Hann at n=2 is all-zero → divide-by-zero → NaN spectrum

- `src/engine/windows.ts:36` (`const scale = n / sum;`), same latent
  divide-by-zero duplicated inline in `src/engine/blocks/fft.ts:66-67`
  (`gain = sum / n; … /= gain`).
- Symmetric Hann (`2πi/(n−1)`) at **n=2** is `[0, 0]`; sum is 0, so
  `scale = 2/0 = Infinity` and `0 * Infinity = NaN`.
  `normalizedWindowSamples('hann', 2)` returns `[NaN, NaN]`. The `n <= 1`
  guard (`windows.ts:25`) does not cover n=2.
- Evidence: unit-level `[NaN, NaN]`; end-to-end through the real `fft` block
  with a 2-sample input (Fs=2000, duration=1ms): `window=hann` → 512/512 bins
  NaN; rectangular/blackmanHarris → 0 NaN.
- Reachable via the UI: Toolbar enforces `sampleRate >= 2000`
  (`Toolbar.tsx:341`) and `duration >= 1ms` (`Toolbar.tsx:358`);
  `sineSource` uses `n = max(1, round(Fs·duration))`, so
  `Fs∈[2000,2499], duration=1ms` → n=2. The `stft` block (default window
  **hann**) hits the same path. Imported docs bypass UI limits.
- Why only minor: triggers only at the extreme minimum signal length and only
  for Hann; all realistic operating points are fine (for n≥3 the symmetric
  Hann sums to `(n−1)/2 > 0`). A `sum === 0` guard (fall back to rectangular,
  or require n≥3) would close it.

### 1.2 MINOR/INFO — symmetric (not periodic) Hann/BH used for spectral analysis

- `src/engine/windows.ts:6` and `:14` use the symmetric convention
  (`2πi/(n−1)`); scipy guidance is that symmetric windows are for filter
  design and periodic (`2πi/n`) for spectral analysis.
- Evidence: for a bin-centered tone at n=1024, A=1.5: mean-normalized
  symmetric Hann peak = 0.750000 (=A/2) but far-bin leakage = 3.06e-5;
  periodic Hann peak identical, far-bin leakage = 1.83e-8.
- Assessment: defensible and internally consistent — the identical symmetric
  formula is used in `lowpassFilter.ts:19-23` (where symmetric is the correct
  FIR-design convention), A/2 calibration is preserved either way, and
  AGENTS.md documents the symmetric choice. Not a bug; flagged because scipy
  recommends periodic for the analysis path. The consistency claim holds:
  `windows.ts` and `lowpassFilter.ts` use byte-identical window formulas.

### 1.3 NIT — Blackman-Harris endpoints are 6e-5, not exactly 0

- `src/engine/windows.ts:16-19`. Coefficients 0.35875 / 0.48829 / 0.14128 /
  0.01168 are the **canonical** minimum 4-term Blackman-Harris values
  (Harris 1978; scipy/MATLAB/LabVIEW standard). Sum is exactly 1; odd-n
  center exactly 1; even-n peak <1 (0.9999945 at n=1024) — matching scipy's
  documented behavior. Endpoint value 6.0e-5 is expected for the standard
  rounded coefficients, not a defect. Window is nonnegative everywhere.

### 1.4 NIT — plan cache has no eviction (currently bounded)

- `src/engine/fft.ts:13`. Cache keyed `` `${sign}:${n}` ``, never evicts.
  Today bounded: sizes clamped to {256…8192}, only sign=±1 → ≤12 plans,
  ~0.62 MB total. Keys unambiguous, no staleness (plan fully determined by
  `(n, sign)`). Only a *future* caller passing many arbitrary powers of two
  would grow it unboundedly; a size cap or LRU would be harmless insurance.

### Verified correct (coverage summary)

- **Bit-reversal (`fft.ts:19-29`):** `Math.log2(n)` exact for powers of two;
  reversal table matches reference for n=8/256/1024/8192 and is a verified
  involution.
- **Butterfly / in-place order (`fft.ts:76-83`):** correct — old *b* captured
  before write; `bins[b] = a − t` reads old *a* before `bins[a] += t`
  mutates it; no in-place aliasing.
- **Twiddle math & sign convention (`fft.ts:36`):** `sign=−1` gives forward
  DFT `Σx[n]e^{−j2πkn/N}` (used by fft/stft); `sign=+1` conjugate kernel
  (used by ifft with 1/N). Bin-centered tone → peak exactly A/2 at bin k₀,
  phase ±φ per sign; conjugate symmetry holds; `fft(+1)∘fft(−1) = N·x`.
- **Reference agreement:** vs naive float64 DFT and independent float64 FFT
  on float32-quantized random input: relPeak error 5e-8…1.3e-7 for
  n=256/1024/8192 — at the float32 epsilon floor. Float64 twiddles correctly
  remove twiddle rounding as an error source (Float32-twiddle variant lands
  at the same floor — bottleneck is float32 data storage, mandated by the
  contract). Round-trip per-sample error ≤3e-7.
- **Edge sizes (`fft.ts:48-51`):** n=1 accepted and is a verified identity;
  n=2 → `[a+b, a−b]` verified; n=0 throws (guard necessary:
  `0 & −1 == 0` would slip through the bit trick); non-powers-of-two throw.
- **Hann (`windows.ts:6`):** symmetric convention, endpoints exactly 0,
  n=3 → `[0,1,0]`, mean `(n−1)/(2n)` verified.
- **Coherent-gain normalization (`windows.ts:31-39`):** dividing by window
  mean makes normalized mean exactly 1 — correct coherent-gain normalization;
  bin-centered tone peak = A/2 verified for both windows (A=1.5 → 0.750000).
  The `fft` block's inline gain is mathematically identical (max diff 2.4e-7).
- **Guards:** `windowSamples`/`normalizedWindowSamples` return undefined for
  n≤1 and rectangular/unknown kinds; only zero-sum case is symmetric Hann
  n=2 (finding 1.1); BH never zero-sum.
- **Consistency:** `windows.ts` and `lowpassFilter.ts` use identical symmetric
  Hann/BH formulas; fft-block windowing applied over actual `n` before
  zero-padding; STFT window length always equals frame length — no off-by-one
  in window/frame alignment.

---

## 2. Spectral blocks (`blocks/fft.ts`, `blocks/ifft.ts`, `blocks/stft.ts`, `blocks/resampler.ts`)

### 2.1 MINOR — Hann window with n=2 divides by zero → all-NaN spectrum

- `src/engine/blocks/fft.ts:66-67` (and `stft.ts:73` via `windows.ts:36`).
  Coherent-gain division `gain = sum/n`; symmetric Hann of length 2 is
  `[0,0]`, so `gain = 0` and every bin becomes NaN, silently propagated to
  plots (no exception for `evaluate` to catch). STFT same failure via
  `normalizedWindowSamples`. Reachable from the UI (Fs min 2000 Hz, duration
  min 1 ms → n=2 with `window: 'hann'`). Evidence: scratch test —
  `fft n=2 hann: NaN bins 512/512`, `stft n=2 hann: NaN`. Blackman-Harris
  n=2 is finite but has gain 6e-5 → ~1.7×10⁴ amplification. Fix: guard
  `gain > 0` (or skip windowing for n<3). *(Same root cause as 1.1.)*

### 2.2 MINOR — ifft has no defensive check that `bins.length === 2 * fftSize`

- `src/engine/blocks/ifft.ts:22-26`. `fftInPlace` derives its length from
  `bins.length >> 1` while the output loop indexes up to `spec.fftSize`. A
  malformed `Spectrum` with `fftSize=1024, bins.length=512` transforms 256
  points without throwing, then produces 768/1024 NaN samples. Not reachable
  from the `fft` block or persistence (spectra aren't persisted), so
  robustness-only.

### 2.3 MINOR — resampler `duration` field violates the engine contract

- `src/engine/blocks/resampler.ts:21,33`. Contract:
  `duration === samples.length / sampleRate`. The block sets
  `duration: sig.duration` while `outN = max(1, round(ctxRate * sig.duration))`,
  so true duration `outN/ctxRate` differs by up to 0.5/ctxRate. Measured
  worst case 4.22×10⁻⁵ s (8 kHz→11.025 kHz); ~5 µs at 100 kHz.
  Imperceptible on plots but contract-breaking.

### 2.4 NIT — resampler endpoint-anchored mapping gives slightly wrong effective output rate

- `src/engine/blocks/resampler.ts:24`. `scale = (inN-1)/(outN-1)` places
  output sample j at input index `j·(inN-1)/(outN-1)`, so effective spacing
  is `(outN-1)·fs_in/(inN-1)` instead of `1/fs_out`. Measured: 480→960
  samples gives 96100.2 Hz effective rate vs 96000 (0.1% drift). Preserves
  first/last samples (defensible) but introduces systematic timing error,
  worst for small N; negligible for typical N ≥ 1000.

### 2.5 NIT — resampler passthrough returns the same object reference

- `src/engine/blocks/resampler.ts:20`. Verified `out.signal === sig`. No
  block or plot mutates input buffers today (all write to fresh arrays), so
  currently safe, but any future in-place consumer would corrupt the shared
  signal across evaluations.

### 2.6 NIT — inconsistent empty-input behavior between fft and stft

- `src/engine/blocks/fft.ts:54` vs `stft.ts:67`. FFT on 0 samples returns an
  all-zero `Spectrum` of the requested size; STFT returns `{}`. Both legal
  per the partial-graph contract, but the asymmetry is undocumented.

### 2.7 NIT (docs) — "amplitude A → 0.5" is a display-level claim

- The `fft`/`stft` blocks emit peak bin magnitude A·N/2 (verified:
  0.7·1024/2 = 358.4 exactly); the A/2 figure only holds after
  `FrequencyPlot.tsx:36` / `WaterfallPlot.tsx:116` divide by `fftSize`. The
  AGENTS.md parenthetical is consistent with the plots but could mislead
  someone consuming `Spectrum.bins` directly.

### Verified correct

- FFT packing (samples at even indices); bin-centered tone (A=0.7, bin 100)
  peak = A·N/2 to <1e-3; phase convention; conjugate symmetry.
- Coherent-gain division `sum/n` equals mean-window normalization (Hann and
  BH peaks both = A·N/2 within 1e-2, with expected main-lobe spread).
- Window applied over `n = min(size, len)` before zero-padding; 300-sample
  input into size-1024 with Hann matches hand-computed window-then-pad DFT
  to 1e-2 relative.
- `size` validation: invalid values ('700', 'abc', '', '0', '99999', '3.5')
  all fall back to 1024; truncation takes exactly the first `size` samples;
  empty input → finite zero spectrum; n=1 Hann → finite.
- IFFT: rect round-trip max err < 1e-6 over 1024 samples; Hann round-trip
  recovers `windowed/gain` to < 1e-6; real-part extraction and
  `duration = n/sampleRate` correct; inverse sign (+1) and 1/N scaling correct.
- STFT frame counts: N=size→1, N=size+hop→2, N=1024/size=256/hop=64→13,
  hop=32→25, N<size→1 zero-padded finite frame; `hopSize`/`fftSize`/
  `sampleRate` propagated; invalid size/hop/window → 256/1/4(rect).
- STFT window-length logic: when N≥size, `frameCount = floor((N-size)/hop)+1`
  guarantees `start+size ≤ N`, so every frame has n=size (verified: N=1000,
  12 frames, every frame's tone peak exactly 128.000); when N<size, win
  length = N and coherent gain normalized over actual length. Tone
  calibration A·size/2 in all frames.
- Resampler math: linear interpolation error vs true tone matches theory
  A/8·(2πf/Fs)² (0.0189 vs 0.0193); endpoint clamps correct; outN ≥ 1 for
  tiny durations; 1-sample input finite; passthrough when rates match.
- Resampler aliasing matches the documented caveat (40 kHz tone at 100k→50k
  lands dominantly at 10 kHz — no anti-alias filter, as AGENTS.md states).
- Sample-rate/duration contract holds for fft (spectrum), stft
  (spectrogram), ifft (signal), and all non-converting resampler paths;
  partial inputs return `{}` correctly in all four blocks.

---

## 3. Sources & modulators (`blocks/sineSource.ts`, `blocks/squareSource.ts`, `blocks/amModulator.ts`, `blocks/fmModulator.ts`, `blocks/noiseSource.ts`)

### 3.1 MAJOR — FM carrier estimation: zero-crossing count wrong at window edges; documented invariant false

- `src/engine/blocks/fmModulator.ts:14-19`. The pair loop covers only
  intervals `(i−1, i)` for `i=1..n−1`, so a crossing falling in the final
  sub-sample interval `[t_{n−1}, T)` is never seen; and the
  `(prev<=0 && cur>0)` convention counts a *phantom* crossing at t=0 whenever
  `samples[0]` is exactly 0.
- Consequence: the AGENTS.md invariant (AGENTS.md:302-304: "For bin-centered
  carriers … the estimates are exact and deviation 0 reproduces the carrier
  sample-for-sample") is **false in general**.
- Measured: 1 kHz carrier (bin-centered, 20 cycles/window) at **phase=181°**
  → crossings=39 → est. freq 975 Hz (one full 25 Hz quantization step low);
  FM at deviation=0 differs from the input by **maxdiff 2.0** (sign
  inversion), vs 2.8e-14 for phase=0. A 1010 Hz carrier gives crossings=41 →
  1025 Hz, error **+15 Hz**, exceeding the documented "±½-cycle (±12.5 Hz at
  20 ms)" bound. Phase 0/90/180/270 happen to be self-compensating; other
  phases are not.
- Independently confirmed by the reviewer: for phase=181°, continuous zero
  crossings lie at `i = 50k − 50.28`; the k=40 crossing (i≈1999.72) falls in
  `[1999, 2000)`, which the loop never inspects → 39 crossings →
  `39·Fs/(2n) = 975 Hz`.
- Fix direction: count crossings including the edge sub-sample intervals
  (or extrapolate), or replace with a more robust tone estimator; at minimum
  correct the AGENTS.md claim.

### 3.2 MINOR — FM amplitude estimate underestimates when peak falls between samples

- `src/engine/blocks/fmModulator.ts:7-11`. `amp = max|samples|` misses the
  true peak between samples. Measured: 1 kHz, phase=30° → `amp=0.99978`
  (peak at i≈16.67), so deviation=0 output is 0.022% small (maxdiff 2.5e-4
  vs input). Combined with 3.1, "reproduces the carrier" only holds for
  phases where peak *and* all crossings align with the sampling grid.

### 3.3 MINOR — FM phase branch disambiguation degenerate at n=1

- `src/engine/blocks/fmModulator.ts:21-26`. The disambiguation itself is
  sound (verified: phase=359° → −1°, phase=181° correctly picks `phaseB`;
  `w` is rad/sample, consistent with the model at i=1). But at `n=1`
  (min-length edge), `samples[1]` is `undefined` → `errA/errB` NaN →
  `errA<=errB` false → always `phaseB`; this happens to still be correct
  because `sin(π−φA)=sin(φA)`, but only by luck. Non-tone carriers
  (noise, modulated signals) produce meaningless output — documented
  limitation, confirmed.

### 3.4 MINOR — square source duty semantics asymmetric at the extremes

- `src/engine/blocks/squareSource.ts:33`. `frac < duty` with duty=0 →
  **all −amp**, duty=100 → **all +amp** (verified). A defensible convention
  but it inverts DC between the extremes; worth documenting.

### 3.5 NIT — noise source: negative seeds wrap silently

- `src/engine/blocks/noiseSource.ts:6`. `seed >>> 0`: seed −1 and 4294967295
  produce identical streams (verified). UI min is 0, but imported docs could
  carry negatives; harmless, just non-obvious.

### 3.6 NIT — FM crossing convention does not double-count exact zeros

- `src/engine/blocks/fmModulator.ts:17`. Despite the `<=`/`>=` overlap, the
  strict `cur>0`/`cur<0` guards make the two conditions mutually exclusive;
  sequences like `+1,0,−1` and `0,−1,0,+1` count exactly once each (verified
  by hand-trace and a degenerate exact-zero carrier test).

### Verified correct

- **sineSource**: deg→rad conversion exact (phase=90° matches cos to 2.7e-8,
  float32 rounding); float64 math → Float32 storage keeps 50 kHz/5 s within
  2.3e-10; `n = max(1, round(Fs·duration))`, `duration = n/Fs` per contract.
- **squareSource**: phase advance direction consistent with sine
  (`+phase/360` shifts left); `floor` wrap correct for any sign; **0
  mismatches vs exact `(f·i mod Fs)/Fs` modulo over 1e6 samples** at
  f=49999, Fs=100k — float64 `f·i` is exact (<2^53) and division error
  ~1e-11 is irrelevant vs 1% duty steps; duty clamped to [0,1].
- **amModulator**: matches documented convention exactly — unnormalized
  `carrier·(1+μ·m)` (maxerr 5.9e-8 vs closed form), `peakNormalize` over
  first n samples with norm=1 when peak=0 (zero-message + normalize returns
  carrier bit-identically), DSB-SC `carrier·(μ·m/norm)` (μ=1 → unity
  product, maxerr 1.5e-8), `n=min` lengths, rate/duration follow carrier;
  overmodulation μ>1 permitted as documented.
- **fmModulator math**: `2π·k_f·∫m` term gives instantaneous frequency
  `f_c + k_f·m(t)` with k_f in Hz/V; trapezoidal
  `integral += h·(m[i−1]+m[i])/2` for i>0 is exactly ∫₀^{ih} m dt (verified:
  integral[i] = h·i·M for DC). **DC-message test**: constant 1 V message,
  deviation=1000 → output instantaneous frequency measured **2000.0 Hz** via
  zero crossings, bit-close to a 2 kHz sine reference (maxdiff 4e-12) —
  frequency shift is exactly k_f·M. Silent carrier (amp=0) → output all
  zeros.
- **noiseSource**: PRNG is a faithful canonical mulberry32 (the `>>> 0`
  state vs signed `| 0` makes no difference — all downstream ops are 32-bit
  bitwise); generated buffer matches a reference mulberry32 + Box-Muller
  implementation **2000/2000 samples within 1e-6** for seed=1, σ=0.3.
  Determinism confirmed. Statistics over N=200 000, σ=0.3, seed=42: mean
  −9.7e-5, std 0.29960 (target 0.3) — consistent with sampling error
  (~σ/√N ≈ 6.7e-4). Box-Muller form `r·cos/sin(2πu2)` with
  `r=√(−2 ln u1)` is standard; the `u1 ≥ 1e-12` clamp fires with probability
  ~1e-12 → negligible bias. Odd n: last pair's sin component correctly
  discarded. `sigma ≤ 0` → all-zero buffer via the `sigma > 0` guard; `seed`
  coerced with `Math.round`.

---

## 4. Filter / channel / arithmetic blocks (`blocks/lowpassFilter.ts`, `blocks/delay.ts`, `blocks/add.ts`, `blocks/multiply.ts`, `blocks/gain.ts`)

### 4.1 MINOR — lowpass edge transients undocumented

- `src/engine/blocks/lowpassFilter.ts:85-91`. Zero-padded 'same' convolution
  attenuates the first/last `(taps−1)/2` samples. Evidence: DC input,
  fc=10 kHz, 31-tap Hann → `y[0]=0.6004`, `y[3999]=0.6004`, interior exactly
  1.0. Mathematically correct 'same' behavior, but AGENTS.md documents no
  edge caveat, so users may see unexplained edge dips. Doc-only fix.

### 4.2 MINOR — delay: negative delay silently passes through

- `src/engine/blocks/delay.ts:24-28`. `d = Math.round(negative) ≤ 0` →
  returns a copy. Only reachable via imported doc (knob min 0); no
  toast/validation. NaN is handled (`num` → fallback 1 ms). Nit-level, but a
  warning would be cheap.

### 4.3 NIT — window formula duplication (lowpassFilter vs windows.ts)

- `src/engine/blocks/lowpassFilter.ts:15-29` vs `src/engine/windows.ts:3-22`.
  `windowOf` re-implements Hann/BH instead of reusing `windowSamples`.
  Confirmed coefficient-identical (byte-identical expressions), so behavior
  is consistent as documented, but a future window-coefficient change must
  touch both. Also `windowOf` lacks `windows.ts`'s `n<=1` guard (unreachable:
  `tapsOf` ≥ 7).

### 4.4 NIT — add/multiply: no in-block rate check; no clipping

- `src/engine/blocks/add.ts:29` / `multiply.ts:29`. Rate mismatch is
  rejected upstream (`evaluate.ts:88-90`), so unreachable via the engine;
  the block itself would silently emit A's rate with B's samples if called
  directly. Sum of two 2 V signals → 4 V, unclamped (fine for a Float32
  simulator; noted).

### 4.5 NOTE (not a bug) — −3 dB point sits below the knob cutoff

- `src/engine/blocks/lowpassFilter.ts:31-45`. Measured gain **at** fc = 0.50
  (−6 dB) for all windows/taps — the standard windowed-sinc property that fc
  is the transition *center*; the −3 dB frequency is ~0.9·fc (63-tap Hann:
  0.786 at 0.9·fc). Consistent with textbook design; worth a doc line if
  users expect −3 dB at the knob value.

### Verified correct

- **designTaps formula**: `h[k]=2fc·sin(x)/x, x=2πfc(k−m)` ≡
  `2fc·sinc(2fc(k−m))` (normalized sinc) = ideal LPF `sin(2πfc·n)/(πn)`;
  `x===0` guard gives `h[m]=2fc` (correct limit). Numeric proof: impulse
  peak 0.188 = 0.2/1.064 (rect, fc=0.1, 31 taps) matches raw-sinc truncation
  sum.
- **DC normalization exact**: interior output = 1.000000 for 7
  cutoff/tap/window combos incl. extremes (fc=0.0005·Fs, fc=0.49·Fs, taps
  7/127). `sum===0` impossible for LPF (center term 2fc·w dominates); guard
  at :41 is harmless.
- **Window symmetry/consistency**: symmetric `2πi/(n−1)` over full tap set;
  identical to `windows.ts`; h stays symmetric (sinc even × window symmetric).
- **tapsOf**: clamp checked *before* odd-ify (:11-12), so `v+1` can never
  exceed 127 (max even in range is 126→127). Tested 126→127, 128→31, 6→31,
  NaN/'x'→31, 30.4→31. All fallbacks correct.
- **Zero group delay**: impulse at p=2000 → output peak at i=2000 for taps
  7/31/127 (`j=i+m−k` puts h's peak k=m at i=p).
- **Frequency response**: passband ≈1.000 (Hann/BH; rect +2% Gibbs ripple as
  expected), stopband −35 dB (rect) / −55 dB (Hann) / >80 dB (BH) at 3fc —
  window ordering correct; −6 dB at fc (see 4.5).
- **fc→Fs/2**: fc=0.49·Fs passes 40 kHz tone at gain 1.0001 (no garbage;
  h→delta as fc→0.5); cutoff ≥ Fs/2 returns a *copy* (verified distinct
  array, values intact).
- **delay**: exact sample shift verified for d=137 (1.37 ms @ 100 kHz);
  d=0 → distinct copy; d>n → all zeros (sane); duration = n/Fs contract
  holds; JS half-up rounding matches the documented `round()` spec.
- **add/multiply**: min-length truncation, rate/duration from A, `{}` on
  partial input (verified `undefined` output).
- **gain**: 10^(dB/20) exact (−60 dB → 1.000e−3); NaN → fallback 0 dB → g=1.
- **Partial-input contracts**: all five blocks return `{}` for
  missing/non-signal input; all outputs satisfy
  `duration = samples.length/sampleRate`.

---

## 5. Graph evaluation engine (`src/engine/evaluate.ts`, `types.ts`, `params.ts`, `registry.ts`)

71/71 scratch checks pass.

### 5.1 MINOR — input-gathering loop uses raw edges (junk key for missing-source edges)

- `src/engine/evaluate.ts:61-66`. The loop iterates the **raw** `edges`
  array, not the line-24-filtered set. An edge whose *source* node is missing
  (correctly skipped for indegree) still executes
  `inputs[e.targetHandle] = results[missing]?.[port]` → injects an
  `undefined`-valued key into the `inputs` record returned to the store.
  Harmless today (`Object.values().filter(s !== undefined)` at line 85 drops
  it; `process` treats it as missing), and unreachable from the UI (edges die
  with their nodes), but a hand-edited imported doc can produce it.

### 5.2 MINOR — domain check only iterates declared ports

- `src/engine/evaluate.ts:69-78`. An edge with an undeclared `targetHandle`
  stores its signal under a key the check never inspects, so it reaches
  `process` with zero domain validation. UI's `isValidConnection` (App.tsx:89,
  115) prevents this, but imported docs don't. Evidence: spectrum delivered
  to a block declaring only a `signal` time port via handle `bogus` → no
  error, `inputs.bogus` = Spectrum, `process` receives it unvalidated.

### 5.3 MINOR — `signalDomain` fallback returns 'time' for any object

- `src/engine/types.ts:36-41`. Returns `'time'` for *any*
  non-Spectrum/non-Spectrogram object, including `{}` (no `isSignal`
  verification). A buggy block emitting `{}` passes the domain check as time:
  1-input case → junk reaches `process` (verified); 2-input case → caught
  later by the rate check but with a misleading message "sample rate mismatch
  (undefined Hz vs 1000 Hz)" (verified). Not injectable via import — a
  robustness hazard for future blocks only.

### 5.4 NIT — cycle flagging covers all descendants; docs undersell it

- `src/engine/evaluate.ts:34-50`. Flags not just cycle members but **all
  descendants** of a cycle (anything Kahn never reaches). Sound (they can't
  evaluate) and no false flags (upstream of a cycle still evaluates —
  verified), but AGENTS.md's "non-reachable nodes" phrasing undersells it.
  Also `queue.shift()` makes Kahn O(N²); irrelevant at current scale.

### 5.5 NIT — rate-mismatch message shows only two of 3+ rates

- `src/engine/evaluate.ts:89-90`. Verified: 1000/2000/3000 Hz → "(1000 Hz vs
  2000 Hz)". Cosmetic.

### 5.6 NIT — inconsistent error-state shape (`{}` vs undefined)

- `src/engine/evaluate.ts:81,91,99`. Domain/rate errors set
  `results[id] = {}`, while unknown-type (line 57) and process-exception
  (line 99) leave `results[id]` **undefined**. Downstream is safe both ways
  (verified no crash; UI consumes `inputs[id]`/`errors[id]` with optional
  chaining), but a future `results[id].x` consumer would trip on undefined.

### 5.7 NIT — duplicate node IDs processed twice

- `src/engine/evaluate.ts:14-31`. `byId`/`indegree` dedupe, but the
  queue-seeding loop (line 30) iterates `nodes[]`, so a repeated id is queued
  twice → processed twice. Unreachable from the UI (counter-derived ids).

### 5.8 NIT — O(N·E) input gathering

- `src/engine/evaluate.ts:61`. All edges scanned per node. Measured 200-node
  chain: 0.8 ms. Fine; only worth an index map if graphs grow ~10×.

### Verified correct

- **Kahn sort**: 100 random DAGs (seeded PRNG) — zero false cycle flags, all
  nodes processed, order valid (every `bin` node received both upstream
  inputs, proving precedence); diamonds, self-loops, 2-cycles, cycle+upstream
  (upstream evaluates, not flagged), cycle+downstream (flagged),
  self-edge+other-edges all correct.
- **Line 24 skip** is the right choice vs erroring: skipping *before*
  indegree increment prevents false cycle flags on targets of stale edges.
- **Domain check** runs before `process` and before the rate check (domain
  error wins on a node with both problems); first-mismatch-only `break`
  acceptable since `errors[id]` is a single string; errored node →
  `results[id] = {}`, downstream sees undefined, no crash.
- **Rate check**: only when ≥2 connected inputs; partial input skips it;
  matching rates pass; mixed-domain never reaches it (domain check first).
- **Last-wins** on duplicate targetHandle edges proven numerically:
  `[ma→a, mb→a]` → 22+11=33, reversed → 11+11=22.
- **Exception containment**: Error message captured; non-Error → 'process
  failed'; downstream of thrower gets undefined input and returns `{}`
  without crashing.
- **Unknown block type**: error set, `results[id]` undefined, downstream
  unaffected.
- **Guards**: `isSignal`/`isSpectrum`/`isSpectrogram` mutually exclusive
  across the three shapes; `signalDomain(undefined) = undefined`.
- **`num()`**: rejects NaN/±Infinity/strings/booleans/null, passes 0; select
  params (fft/stft `size`/`hop`) use `Number()` directly — consistent.
- **Registry**: duplicate type throws; chord-key check is per-category
  (noiseSource `a`/noise + add `a`/utility coexist; duplicate `a` in utility
  throws; same key across categories OK); `defaultParams` returns a fresh
  object (mutation doesn't leak), unknown type → `{}`.
- **Purity/determinism**: `nodes`/`edges`/`ctx` unmutated (JSON snapshots
  identical); FFT bins and seeded noiseSource bit-identical across repeated
  evaluations.

---

## 6. State management (`src/state/store.ts`, `src/state/history.ts`, `src/state/persistence.ts`)

### 6.1 MAJOR — parseDoc accepts unbounded sampleRate/duration → OOM/tab freeze via crafted import

- `src/state/persistence.ts:119`. `parseDoc` accepts any finite
  `sampleRate`/`duration` with no upper/lower bounds. Toolbar clamps Fs≥2000
  (`Toolbar.tsx:341`) and duration ≥1 ms (`Toolbar.tsx:358`), but imports
  bypass both. `sineSource.ts:25-26` then allocates
  `Float32Array(round(Fs·duration))` — e.g. `{sampleRate: 1e6, duration:
  1000}` = 1e9 samples ≈ 4 GB + a 1e9-iteration loop → tab freeze/OOM via a
  crafted import file. Evidence: scratch test confirms parseDoc accepts it;
  a 1e10-sample probe hung the machine until killed (only >max-length throws
  catchable RangeError; allocatable-but-huge sizes freeze). The
  `Math.max(1,…)` guard bounds only the low end.
- Fix direction: bound settings in parseDoc (e.g. 2000 ≤ Fs ≤ 1e6,
  1 ms ≤ duration ≤ 10 s, and/or cap `Fs·duration` sample count).

### 6.2 MINOR — parseDoc filters field shape, not semantics

- `src/state/persistence.ts:126-127`. Unknown `blockType` KEPT, duplicate
  node ids KEPT (two nodes with id `a`), edges to missing nodes KEPT. No
  crash — `BlockNode.tsx:87-90` renders "Unknown block", `evaluate.ts:24`
  skips dangling edges — but duplicate ids collapse in evaluate's `byId`
  (last wins) and cause React Flow key warnings.

### 6.3 MINOR — nodesToDoc shares params/plot object references with live nodes

- `src/state/store.ts:407-413` (`nodesToDoc` at store.ts:124-135). History
  snapshots share `params`/`plot` object references between snapshots and
  live store nodes. Safe today only because every writer spreads into new
  objects (verified: defaults pristine after reset+mutate); any future
  in-place param mutation would silently corrupt history and localStorage.

### 6.4 NIT — resetGraph's clearDoc is immediately undone by autosave

- `src/state/store.ts:440,540-545`. `resetGraph`'s `clearDoc()` is followed
  by its own `set`, which fires the autosave subscriber, rewriting the
  default doc 300 ms later (storage empty synchronously, repopulated after).
  Harmless net effect, redundant clear; `toastTimer` also survives reset.

### 6.5 NIT — resetGraph reuses module-level default array identities

- `src/state/store.ts:448-449`. Every reset reuses the same
  `defaultNodes`/`defaultEdges` array identities (`edges === prevEdges`);
  safe under current immutability discipline, latent hazard otherwise.

### 6.6 NIT — mid-gesture partial state is autosaved

- `src/state/store.ts:412 + 540`. A partial doc (e.g. freq=777 during an
  active gesture) can be persisted. Valid doc, history still one step;
  acceptable crash-recovery behavior, noted for completeness.

### 6.7 NIT — undo/redo flush coalesce before the mid-gesture guard

- `src/state/store.ts:281-282`. `undo`/`redo` run `flushCoalesce()` *before*
  the `if (gestureStartDoc) return` guard, so an undo during an active
  gesture would still commit a pending coalesce as a step. Near-unreachable
  (setPlotState is gesture-gated; setName mid-drag unrealistic); the common
  rename→immediate-undo path is correct.

### 6.8 NIT — saveTimer never nulled; flag-only sets retrigger autosave

- `src/state/store.ts:542`. `saveTimer` never reset to `null` after firing
  (next `clearTimeout` targets an expired id — harmless no-op). Also
  flag-only/toast/wireMode `set`s retrigger the autosave subscriber,
  rescheduling writes for unchanged docs (debounce collapses; wasted I/O).

### 6.9 NIT — plot view start/end not ordered; no import file-size limit

- `src/state/persistence.ts:78`. `view.start/end` kept without checking
  `start < end`; inverted windows render garbage (no crash). No import
  file-size limit (`Toolbar.tsx:167` `file.text()` reads whole file).

### Verified correct

- **Undo/redo**: sameDoc no-op (commit-on-doc-diff), HISTORY_LIMIT=50 evicts
  oldest, canUndo false at exactly 50 undos, redo cleared on new commit,
  param undo restores exact prior doc.
- **400ms coalesce** flushed before gesture/undo/redo/point-action/import/
  reset — no stale-timer clobber; rename→immediate undo reverts as one step.
- **beginGesture** idempotent; endGesture commits only on doc change; empty
  gesture adds no step; undo blocked mid-gesture.
- **Viewport excluded from snapshots**: pan/zoom creates no step; undo/redo
  leaves viewport untouched; import applies viewport without a history step.
- **Autosave**: 300ms debounce, last-write-wins (subscriber uses notified
  state, no stale closure), persists live viewport and plot state.
- **parseDoc** rejects bad version/missing/non-finite fields; sanitizes plot
  (drops inverted yMax≤yMin and non-finite Y) and viewport (zoom≤0 or >10
  dropped).
- **maxIdCounter** = max numeric suffix over nodes+edges; restored via
  Math.max on hydrate/applyDoc; no id collisions.
- **resetGraph is undoable** (pushes step, history intact); import validates
  via parseDoc (try/catch around JSON.parse), file.text() caught, toasts
  success/failure; export doc is acyclic plain data.
- wireMode/wireSource/toast/selection/dimensions excluded from history.
- evaluate synchronous on every engine-affecting change; results rebuilt
  fresh — no stale node ids after delete; dangling edges/unknown types
  degrade gracefully.
- Garbage param values neutralized by num() fallback; negative/zero Fs
  clamped to 1-sample signal without throwing.
- Blocks registered before module-scope initialEval (import order); default
  graph ids/counter consistent.
- No timer/listener leaks; all actions return new references (immutability
  held).

---

## 7. UI components & interaction (`src/App.tsx`, `BlockNode.tsx`, `Knob.tsx`, `ParamControls.tsx`, `Toolbar.tsx`, `keyboard.ts`, `Toast.tsx`)

### 7.1 MAJOR — Fs/duration inputs: rejected keystrokes snap back; no upper clamp on commit

- `src/components/Toolbar.tsx:332-362` (reviewer-confirmed). Fs/duration
  inputs are controlled but only commit when valid (`if (Number.isFinite(v)
  && v >= 2000) setSettings(...)`); React restores the DOM value when state
  doesn't change, so any edit whose intermediate keystroke fails the check
  snaps back (e.g. 100000 → 50000 by typing: "5" is rejected → field
  reverts; reducing Fs digit-by-digit below the current leading digit is
  broken; paste works).
- No upper clamp in onChange (`max={1000000}`/`max={1000}` are HTML
  attributes only) — typing 999999 ms is accepted and commits
  `duration = 999.999 s` → a full evaluate over ~10⁸ samples (≈400 MB per
  source buffer) → tab freeze. **Reachable through the normal UI**, unlike
  the crafted-import OOM (6.1).
- Fix direction: commit-on-blur/Enter or clamp in the handler; enforce the
  max in onChange.

### 7.2 MINOR — wire-mode click guard misses plot-control buttons and knob

- `src/App.tsx:140`. The guard uses `isEditableTarget` (INPUT/TEXTAREA/
  SELECT/contentEditable only); plot-control `<button>`s (TimePlot.tsx:281-
  299, no stopPropagation) and the Knob SVG still fire `wireSelectNode` —
  clicking "auto"/"pan y" in wire mode both toggles the control and
  starts/completes a wire. AGENTS.md claims form-control clicks are skipped;
  buttons aren't covered.

### 7.3 MINOR — sink first-click in wire mode: doc/code mismatch

- `src/state/store.ts:353-357` vs AGENTS.md. First click on a sink toasts
  `WIRE_NO_OUTPUT` and *stays* in wire mode; AGENTS.md says sinks are
  "ignored" and that failed attempts "exit wire mode AND raise a toast".
  Code behavior is defensible; doc is wrong.

### 7.4 MINOR — BlockNode duck-types spectrum instead of using isSpectrum

- `src/components/BlockNode.tsx:27-29`. `asSpectrum` duck-types
  (`'bins' in sig`) instead of the exported `isSpectrum`
  (engine/types.ts:24), contradicting the AGENTS narrowing contract; works
  but bypasses the shared type guard.

### 7.5 MINOR — chord 2 s timeout not extended by keypresses

- `src/components/Toolbar.tsx:155-159`. The 2 s timeout runs from
  menu-open and is never extended by keypresses: pressing invalid second
  keys doesn't reset it, so a user mid-chord can have the menu vanish
  mid-thought. Prefix jump does reset it (open changes → effect re-runs).
  Mouse-opened menus correctly have no timeout.

### 7.6 MINOR — self-connections allowed; misleading fallback toast

- `src/App.tsx:75-93`. `isValidConnection` doesn't reject self-connections
  (source node === target node with matching domain), so a node can wire its
  own output into its own input; only caught later by engine cycle
  detection. Also line 126 fallback toasts `WIRE_ALREADY_WIRED` for any
  other `isValid === false` case (misleading message).

### 7.7 NIT — number input lacks nowheel; "-" stores NaN

- `src/components/ParamControls.tsx:63-71`. Wheel over the number input
  zooms the canvas; typing "-" stores NaN (engine `num()` falls back, but
  the field renders blank).

### 7.8 NIT — Escape closes menus before the isEditableTarget check

- `src/components/Toolbar.tsx:102-106`. Escape while typing in a field
  still closes the toolbar menu; inconsistent with every other guard.

### 7.9 NIT — accessibility gaps

- `src/components/Toast.tsx:6` — no `role="status"`/`aria-live`; toasts are
  silent for screen readers. `Knob.tsx:80` — SVG knob has no tabIndex/role/
  aria-valuenow (mouse-only control).

### 7.10 NIT — Alt+F/Alt+E layout-dependent

- `src/components/Toolbar.tsx:108-116`. Relies on `e.key === 'f'/'e'`
  (macOS Option produces ƒ); re-pressing Alt+F while open reopens rather
  than toggles.

### Verified correct

- Undo/redo branch (App.tsx:40-50) runs before modifier bail (:51) and
  `isChordPending()` (:56); `isEditableTarget` first (:39) keeps native
  undo in fields — matches AGENTS.
- Escape exits wire mode (App.tsx:52, pre-chordPending) *and* closes menus
  (Toolbar.tsx:103) — both listeners fire.
- chordPending cannot stick: effect cleanup sets `false` on every open
  change/unmount (Toolbar.tsx:150-153); category letters don't collide with
  App bare keys.
- Chord machine: first key opens dropdown w/ keyOpen, second key adds via
  `BlockDef.key`, invalid keys ignored, prefix jump switches, timers cleared
  via effect cleanup.
- Knob math: `toNorm`/`fromNorm` exact log inverses `min·(max/min)^n`
  (Knob.tsx:33-49), step snap + `toFixed(6)` + clamp, shift sensitivity
  1500 vs 150, dblclick → default, `setPointerCapture`, `nodrag nowheel`.
- Delete/Backspace safe in text fields: v13 `useKeyPress` + `isInputDOMNode`
  guard verified in node_modules source.
- `ariaLabelConfig` keys match v13 `defaultAriaLabelConfig`;
  `FinalConnectionState` nullable handles guarded; handle normalization by
  `type` (App.tsx:107-108) correct.
- Port rows: `rowCount = max(inputs, outputs)`, no inline `top` styles
  (BlockNode.tsx:99-145); hooks all before early return.
- `useConnection` selector returns primitive `boolean|null` — re-renders
  limited to hovered handle.
- `orderedCategories`: known order first, unknown appended alphabetically;
  `KeyLabel` underline + `.key-cap` fallback.
- `pushHistory` dedupes identical docs (history.ts:24-27) — no-op knob
  clicks create no history steps.
- Import resets `input.value` (re-import same file), Reset uses rAF-deferred
  fitView, document listeners/timeouts all cleaned up — no leaks found.

---

## 8. Plot components (`src/components/TimePlot.tsx`, `FrequencyPlot.tsx`, `WaterfallPlot.tsx`)

### 8.1 MINOR — all-zero spectrogram renders fully hot

- `src/components/WaterfallPlot.tsx:120-139`. Zero bins → `dbAt` = −300;
  `maxDb` init −300 → `floorDb` = −400 → every pixel maps to `idx = 255`
  (top color, orange). Reachable via `noiseSource` sigma=0. Evidence:
  `maxDb = -300` init, `(db - floorDb)/100*255 = 255`.

### 8.2 MINOR — persisted view not clamped to (possibly shortened) signal

- `src/components/TimePlot.tsx:94-95`, `FrequencyPlot.tsx:109-110`
  (WaterfallPlot.tsx:75-78 does clamp). If the signal shortens (`add`
  truncates, duration change), `view.end > dur` → waveform squeezed left,
  ticks past data; pan clamp `Math.min(Math.max(0, x), dur - span)` returns
  **negative** start when `span > dur` (TimePlot.tsx:259, FrequencyPlot.tsx:
  259).

### 8.3 MINOR — sanitizePlot doesn't check `start < end`

- `src/state/persistence.ts:73-88` (cross-listed with 6.9). Hand-edited/
  imported doc with `start ≥ end` → zero/negative span → Infinity coords →
  canvas no-ops (blank plot).

### 8.4 MINOR — shift+wheel Y-zoom sign is platform-dependent

- `TimePlot.tsx:200`, `FrequencyPlot.tsx:201`, `WaterfallPlot.tsx:205`. The
  fallback `deltaY !== 0 ? deltaY : deltaX` is structurally correct, but
  deltaX's sign under the browser's Shift+wheel→horizontal rewrite is
  platform-dependent; where the sign is inverted, Y-zoom direction inverts.
  Not statically verifiable.

### 8.5 MINOR — autoscale strided sampling can miss peaks; NaN handling in TimePlot

- `TimePlot.tsx:31-36,169-178`. Autoscale strided sampling (≤2000 pts) can
  miss sparse peaks; NaN samples silently excluded from min/max (comparisons
  false) and `ty(NaN)` → `lineTo` no-op draws a chord skipping the NaN.
  All-NaN handled (fallback ±1, lines 37-40). Freq/Waterfall NaN-safe via
  `mag > 0 ? … : -300`.

### 8.6 MINOR (docs) — "amplitude A → 0.5" scaling claim

- AGENTS.md says "amplitude A → 0.5"; code uses `mag = |bin|/fftSize`
  (FrequencyPlot.tsx:36,116; WaterfallPlot.tsx:116), which yields **A/2**
  (A=1 → 0.5). Doc literally true only for A=1; standard amplitude
  calibration would be `2|X|/N = A`. Code is self-consistent across
  plots/STFT. *(Cross-listed with 2.7.)*

### 8.7 MINOR — FrequencyPlot dB range computed over all bins even when zoomed

- `FrequencyPlot.tsx:33-38,112-118`. `dbRangeOf` computes dB for all
  `lastBin+1` bins but scans only visible `[k0,k1]`; draw effect recomputes
  all bins. O(n) per render even zoomed into a small window.

### 8.8 NIT — WaterfallPlot allocates offscreen canvas + ImageData every render

- `WaterfallPlot.tsx:129-134` (PALETTE module-level is good); size ≈ pw×ph
  so cheap.

### 8.9 NIT — wheel listener re-attached every render

- `TimePlot.tsx:225`, `FrequencyPlot.tsx:226`. Effect deps include
  `onChange` (inline arrow in BlockNode.tsx:154, new identity each render)
  and `view` → listener re-attached every render/pan frame.

### 8.10 NIT — waterfall pixel rounding; no DPR-change re-render; single-sample view draws nothing

- `WaterfallPlot.tsx:111-112`. `colFrame`/`rowBin` round to nearest
  frame/bin: up to half-frame/bin misalignment vs axis labels; acceptable.
- No re-render on `devicePixelRatio` change (browser zoom); fixed
  GRAPH_PLOT_W/H means no ResizeObserver needed.
- `TimePlot.tsx:179-181`. If `i1 === i0` (single sample in view, very short
  signal at max zoom) only `moveTo` → nothing drawn.

### Verified correct

- Cursor-anchored zoom math (X and Y) preserves the data point under the
  cursor (verified algebraically: `vm = yMax − fy·span`,
  `nyMax = vm + fy·newSpan`).
- Wheel attached via `addEventListener(..., {passive:false})` +
  `preventDefault()` before auto-check; `nodrag nowheel` on all canvases;
  `setPointerCapture` + `beginGesture/endGesture` on pan.
- Y-freeze contract: disable-autoscale button captures `yRangeOf` window;
  first pan/shift+wheel in manual mode captures then freezes; re-enable sets
  `view: null` (clears panY too).
- FrequencyPlot displays 0..Fs/2 only (`lastBin = n>>1`, `nyq = sr/2`), no
  fftshift.
- Waterfall 100 dB window: `floorDb = maxDb − 100`, idx clamped [0,255];
  `heat()` colormap continuous, stops monotonic.
- Waterfall `tMax = (frames−1)·hop/sr` matches "frame starts only" doc;
  autoscale captures full duration/Nyquist; view clamped with min-span
  guards.
- Pan clamped to data bounds (no infinite pan) except the negative-start
  edge above; degenerate flat/zero signal → ±1 then 12% padding (Time),
  [−100,0] fallback (Freq).
- Fully controlled: only local state is transient `panning` (cursor hint);
  all view state via `plot`/`setPlotState`; units consistent (s/Hz time
  plots, s/Hz waterfall).
- DPR handled (`canvas.width = round(width·dpr)` + `setTransform`);
  empty/missing input shows placeholder message.

---

## 9. Test scripts (`scripts/smoke.ts`, `scripts/store-smoke.ts`)

### 9.1 MAJOR (test quality) — lowpass passband/stopband checks share one measurement

- `scripts/smoke.ts:799-811` (reviewer-confirmed). `lpPassDev` and
  `lpStopPeak` are updated from the *same* `residual` in one loop (lines
  806-807), so "20 kHz attenuated < 5%" (line 811) is a literal duplicate of
  the passband check (line 810); the stopband is never isolated. Input is
  500 Hz + 20 kHz (lines 786-787). Bounded impact: the aggregate residual
  still catches large leaks (>5%), but the passband check can false-negative
  due to stopband content and 20 kHz attenuation is not independently
  verified. Sub-agent rated this HIGH.

### 9.2 MAJOR (test quality) — resampler interpolation values never asserted

- `scripts/smoke.ts:174-185` + `:30-33` (reviewer-confirmed). `doubleRate`
  emits an all-zero buffer (`new Float32Array(n)`, line 32); the conversion
  test only checks errors/rate/length/duration (lines 182-185), and the
  second test (lines 194-199) only checks same-rate pass-through identity
  (object reference). A zero-output resampler passes the suite. Line 185
  also asserts `duration === 0.02` = `sig.duration`, encoding the
  contract-violating duration behavior (2.3) without exercising a ratio
  where it diverges.

### 9.3 REFUTED by reviewer — alleged Hann calibration doc/code mismatch

- Sub-agent claimed smoke.ts:397,426 (calibrated peaks ~0.5) contradicts an
  AGENTS.md statement that windowing "makes it appear about 0.5x smaller …
  correct DSP behavior, not a bug". Reviewer verified: AGENTS.md:198-201
  explicitly documents coherent-gain division and the calibrated peak
  ("amplitude A → 0.5") — matching code and tests. The quoted sentence does
  not exist in AGENTS.md (the only "not a bug" is HANDOFF.md:342 about
  main-lobe spreading). No mismatch; finding withdrawn.

### 9.4 MINOR — FM test phase coverage too narrow

- `scripts/smoke.ts:729-737`. FM phase coverage is only 0° and 90°. The
  asin branch disambiguation (fmModulator.ts:21-26) uses only `samples[1]`;
  phases near the errA≈errB boundary, non-bin-centered carriers
  (zero-crossing freq error — see 3.1), and amplitude-error cases are
  untested. Tolerance 1e-3 vs the trapezoid-vs-analytic integral error floor
  (~4e-4 rad) — a real phase bug of that size would slip through.

### 9.5 MINOR — connection-undo step count not asserted

- `scripts/store-smoke.ts:141-142`. "Undoing a connection is one step"
  asserts only `errors.length===0 && canRedo`; it never counts edges, so an
  undo removing *both* connections would pass.

### 9.6 NIT — store-smoke exits before autosave fires

- `scripts/store-smoke.ts:173`. `process.exit(0)` kills the 300 ms autosave
  debounce; the localStorage persistence path is never exercised by
  store-smoke (no failure masked, but no coverage either).

### 9.7 NIT — square-source duty extremes; delay rounding boundaries untested

- `scripts/smoke.ts:881`. Duty-0 clamp encoded as correct (−amp); opposite
  extreme duty 100 untested (see 3.4).
- `scripts/smoke.ts:978-990`. Delay rounding asserted only at 0.104→10;
  boundary (x.5), delay > buffer (all-zero output), and negative-coercion
  untested.

### 9.8 OK — spot-checked expected values derive correctly

- History cap math consistent (smoke.ts:1159-1163): 60 pushes into cap 50
  leaves past=[n9..n58], undo→n58; AM peak ~1.8, FFT bin-10 peak 0.5,
  STFT frames=28=floor((2000−256)/64)+1 all derive correctly.

### Coverage gaps (documented invariants with no test)

- **persistence**: no Fs/duration bounds test (known unbounded-import issue
  6.1); plot view `start >= end` untested (only `'x'` and inverted Y);
  duplicate node/edge ids.
- **engine edge cases**: ifft bins-length mismatch; evaluate duplicate ids /
  dangling edges / multi-edge-per-handle; sample-rate mismatch message with
  3+ rates (test uses 2).
- **lowpass**: edge transients (excluded via edgeN=200, never asserted);
  even-taps rounding, taps clamp, window fallback.
- **noise**: distribution shape beyond mean/std (Box-Muller normality),
  seed/sigma coercion.
- **windows**: Hann n=2 NaN edge untested (known bug 1.1/2.1).
- **UI/headless-untestable (note)**: wire-mode toast text, chord state
  machine, gesture flush ordering vs coalesce timer, setPlotState.

### Verdict

Both suites pass: smoke.ts 182/182, store-smoke.ts 30/30 — counts match
AGENTS.md; hygiene is mostly sound (checks genuinely assert), main
weaknesses are the duplicated lowpass check and the vacuous resampler-value
test.

---

## Summary

### Method

Nine review sub-agents ran sequentially (one at a time), each covering a
disjoint area; every sub-agent verified claims numerically via scratch
scripts under `/tmp/opencode` where possible. The coordinating reviewer
independently re-verified the load-bearing claims (FM crossing-count
mechanism, Toolbar input clamps, parseDoc bounds, lowpass check duplication,
resampler zero-source test, Hann doc wording) against the source.

### Coverage

| # | Area | Files | Verdict |
|---|------|-------|---------|
| 1 | FFT core + windows | engine/fft.ts, engine/windows.ts | sound; 1 minor NaN edge |
| 2 | Spectral blocks | blocks/fft, ifft, stft, resampler | sound; minor contract/robustness items |
| 3 | Sources & modulators | blocks/sine, square, am, fm, noise | **1 major** (FM estimator) |
| 4 | Filter/channel/arithmetic | blocks/lowpass, delay, add, multiply, gain | sound; doc gaps |
| 5 | Graph evaluation | engine/evaluate, types, params, registry | sound; robustness nits |
| 6 | State management | state/store, history, persistence | **1 major** (unbounded import settings) |
| 7 | UI & interaction | App, BlockNode, Knob, ParamControls, Toolbar, keyboard, Toast | **1 major** (Fs/duration inputs) |
| 8 | Plot components | TimePlot, FrequencyPlot, WaterfallPlot | sound; minor edge cases |
| 9 | Test scripts | scripts/smoke, store-smoke | 2 major test-quality issues |

### Top action items (by severity)

1. **MAJOR — FM carrier estimation** (3.1): zero-crossing count is wrong at
   window edges; the documented "bin-centered carriers exact / deviation 0
   reproduces the carrier sample-for-sample" invariant (AGENTS.md:302-304)
   is false for most phases (measured: sign inversion at phase 181°). Fix
   the estimator or correct the doc.
2. **MAJOR — unbounded sampleRate/duration** (6.1, 7.1): `parseDoc` accepts
   any finite values → crafted import can allocate ~4 GB and freeze the tab;
   the Toolbar duration input has no upper clamp on commit → a plain UI typo
   (999999 ms) triggers a ~10⁸-sample evaluate. Bound both paths.
3. **MAJOR — Hann n=2 divide-by-zero → NaN spectrum** (1.1, 2.1): symmetric
   Hann of length 2 is `[0,0]`; coherent-gain division produces NaN.
   Reachable from the UI (Fs∈[2000,2499] at 1 ms). Guard `sum === 0`.
4. **MAJOR (tests) — lowpass stopband check is a duplicate of the passband
   check; resampler values never asserted** (9.1, 9.2): fix the shared
   `residual` and give the resampler test a non-zero source.
5. **MAJOR (UX) — Fs input rejects intermediate keystrokes** (7.1):
   controlled input only commits when valid, so typing a new Fs snaps back.

### Cross-cutting themes

- **Documentation drift**: several AGENTS.md claims don't match code — FM
  exactness (3.1), sink wire-mode behavior (7.3), "amplitude A → 0.5" being
  display-level (2.7, 8.6), cycle-flag phrasing (5.4), undocumented lowpass
  edge transients and −3 dB placement (4.1, 4.5). AGENTS.md is part of the
  project contract, so drift matters.
- **Validation gaps at trust boundaries**: the import path (6.1, 6.2, 8.3),
  undeclared target handles (5.2), and the `signalDomain` fallback (5.3)
  all accept shapes the UI would never produce.
- **Shared-reference hazards**: resampler passthrough (2.5), `nodesToDoc`
  reference sharing (6.3), and reset's default-array identities (6.5) are
  safe only under the current discipline of never mutating in place.
- **Test coverage** is strongest on engine happy paths, weakest on edge
  cases (window n=2, FM phases, delay boundaries) and the newer UI
  interaction paths.