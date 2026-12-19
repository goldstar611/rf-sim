# Prompt: Post-review code review of changes since 2026-12-14

Local model to use: `llama-swap/qwen4-35b` (`opencode -m llama-swap/qwen4-35b`).

## Context

The previous code review lives at `CODE_REVIEW_2026-12-14.md` (renamed from
`CODE_REVIEW.md`; first committed as `86a67a2` on 2026-12-14 07:35:46 -0600,
"docs: add code review findings (9-area sub-agent review)"). That review
covered the codebase as of commit `86a67a2`, with a baseline of
`npm run lint`, `npm run smoke` (182 checks), and `npm run smoke:store`
(30 checks) all passing.

The new review covers everything since: commits `86a67a2..HEAD` — 31 commits,
42 src/scripts files changed (+3593/−259), plus `tests/e2e.spec.ts` (+628
lines, 7 tests) and docs. Verify the range first with:

```bash
git log --format='%h %ad %s' --date=short 86a67a2..HEAD
git diff --stat 86a67a2..HEAD -- src scripts
```

Scope may have drifted since this prompt was written (new commits); use the
actual `86a67a2..HEAD` diff, not the file list below.

## Scope of changes (as of prompt writing)

1. **Complex (I/Q) engine refactor** — interleaved re/im `Signal`/`Spectrum`
   layout + optional `complex` flag (`src/engine/types.ts`),
   `isSignal`/`isSpectrum`/`isSpectrogram`/`isComplex*`/
   `signalSampleCount` helpers, and the refactor ripple through nearly every
   block: `add`, `multiply`, `gain`, `lowpassFilter`, `fft`, `stft`, `ifft`,
   `delay`, `resampler`, `awgn`, `phaseNoise`, `noiseSource`, `sineSource`,
   `squareSource`.
2. **New shared engine modules:** `src/engine/hilbert.ts` (63-tap Hann-windowed
   discrete Hilbert kernel, reflect padding), `src/engine/random.ts`
   (mulberry32 + Box-Muller), `src/engine/digital.ts` (symbolStream,
   samplesPerSymbol).
3. **New blocks:** `analyticSignal`, `awgn` (AWGN Channel), `phaseNoise`
   (Phase Noise), `askSource`, `pskSource` (BPSK/QPSK, per-symbol phase, no
   carrier), `fskSource` (continuous-phase FSK, accumulating phase),
   `qamSource` (QPSK/16-QAM, natural mapping, corner-normalized),
   `constellationGraph` (new `ConstellationPlot.tsx` renderer).
4. **FM/AM modulator changes:** `fmModulator` carrier regeneration rewrite
   (zero-crossing freq estimate, √2·RMS amplitude, two-sample atan2 phase,
   complex-carrier rotation path), `amModulator` peakNormalize +
   suppressedCarrier options.
5. **Plot display:** fftshifted −Fs/2…+Fs/2 band and flag-trusted I/Q
   rendering in `FrequencyPlot`, `TimePlot`, `WaterfallPlot`; waterfall
   whole-spectrogram color calibration.
6. **Post-review fixes** (validating the previous review's findings):
   Hann n=2 zero-sum guard (`windows.ts`, `fft.ts`), FM integer-cycle
   carrier estimation exactness, settings clamping in
   `src/state/persistence.ts` (`clampSettings`), plot-view sanitization in
   `parseDoc`, draft-state settings inputs, UI guards.
7. **Tests:** `scripts/smoke.ts` (182 → 479 checks, +2374 lines),
   `scripts/store-smoke.ts` (36 checks), `scripts/storage-mock.ts`,
   `tests/e2e.spec.ts` (Playwright, 7 tests).

## Task

Review the diff `86a67a2..HEAD` with special attention to mathematical
accuracy, as the previous review did. Work area by area:

- (a) Complex engine refactor + fft/stft/ifft/lowpass/add/multiply/gain
  complex paths — index handling, `complex` flag propagation, windowing over
  both components, real-vs-complex conventions.
- (b) Digital-modulation sources + `digital.ts`/`random.ts` — symbol stream
  determinism, spb clamp, constellation mappings and normalization, CPFSK
  phase accumulation, envelope/magnitude invariants.
- (c) `analyticSignal`/`awgn`/`phaseNoise` + `hilbert.ts` — kernel math,
  padding, mean exclusion, negation convention, rotation paths, PRNG parity
  between `noiseSource(seed 1)` and `awgn(seed 1)` real path.
- (d) Plot components — complex display, fftshift band edges, autoscale/Y
  freeze, `ConstellationPlot` scaling/point budget.
- (e) `fmModulator`/`amModulator` — estimation math, complex-carrier path,
  normalization options.
- (f) `persistence.ts` clamping/sanitization + post-review fix regression
  checks (Hann n=2, FM estimates).
- (g) Test-suite correctness: do the 479 smoke checks actually assert what
  they claim? Any tautological assertions? Playwright selector fragility.

Method: derive expected behavior from first principles, then verify numerically
with scratch scripts under `/tmp/opencode` (float64 references, closed forms)
before flagging; cite `file:line` for every finding. Use the severity scale
from the previous review: **critical** (wrong results / crashes in normal use),
**major** (wrong results in plausible use), **minor** (edge cases, contract
violations, robustness), **nit** (style, docs, future-proofing). Validate the
fixes the previous review demanded actually hold.

Baseline before review: `npm run lint`, `npm run smoke`, `npm run smoke:store`
must pass (Playwright e2e skipped under local-model sessions per AGENTS.md
session gate).

## Output

Write findings to `CODE_REVIEW_2026-12-19.md` in the same structure as the
previous review: one section per review area, method notes first, findings
with severity + file:line + evidence. Note the baseline check counts and the
reviewed commit range in the header.
