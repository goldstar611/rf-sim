# Complex-engine implementation comparison: A (main worktree) vs B (`complex-engine`)

Two independent implementations of the same task — make the time-domain `Signal`
complex/interleaved re/im under the hood, add an `analyticSignal` block, update
plots — both on top of base commit `b3a11f7`:

- **A** — uncommitted working-tree changes in `/home/user/Desktop/web-rf-sim`
  (branch `master`; 23 modified files + 2 untracked: `src/engine/hilbert.ts`,
  `src/engine/blocks/analyticSignal.ts`). Smoke suite: **316 checks**, all pass.
- **B** — committed as `95613ad` on branch `complex-engine` in the linked
  worktree `/home/user/Desktop/web-rf-sim-complex` (25 files in the commit).
  Smoke suite: **299 checks**, all pass. B's citations below are prefixed
  `B:` and refer to files in the `complex-engine` worktree.

Both were verified by reading every differing file in both trees, running both
smoke suites, and running targeted numerical experiments (Hilbert sign /
one-sidedness, FM deviation-0 reproduction, small-n NaN behaviour). Files
identical between A and B (no divergence): `WaterfallPlot.tsx`, `sineSource.ts`,
`squareSource.ts`, `noiseSource.ts` output behavior (loop style only),
`evaluate.ts`, `registry.ts`, `scripts/store-smoke.ts`, `tests/e2e.spec.ts`,
`package.json`, and all other docs (`HANDOFF.md`, `CODE_REVIEW.md`,
`README.md`, `PLAYWRIGHT.md` untouched in both).

## Headline findings

1. **A's `analyticSignal` imaginary part has the wrong sign.** A produces the
   *conjugate/anti-analytic* signal (spectrum energy at negative frequencies);
   B produces the textbook positive-frequency analytic signal. Verified
   numerically (§2.2). A's own test suite cannot catch this; B pins the sign.
   A's AGENTS.md documents `z = x + j·H(x)` but A's code computes
   `x − j·H(x)` — the doc contradicts the code.
2. **FM diverges for complex carriers.** A keeps FM real-only (documented
   deviation); B makes FM complex-aware via an `e^{j(ψ−π/2)}` rotation that
   keeps the real part bit-identical to the legacy real path *and* reproduces
   an analytic carrier exactly at deviation 0 (verified: interior max dev
   3.8e-4). B's approach resolves the exact concern that motivated A's
   real-only choice (§3.2).
3. **B's `hilbertTransform` NaNs for short inputs (n ∈ [1, 31])** — reachable
   through the UI at the minimum settings (Fs = 2 kHz, duration = 1 ms → N = 2):
   B's `phaseNoise`/`analyticSignal` output NaN. A is safe (double clamp +
   `n < 2` short-circuit). The legacy pre-refactor `phaseNoise` had the same
   NaN quirk, so B is legacy-faithful and A is a genuine improvement — but for
   the *new* `analyticSignal` block B's NaN is a pure defect (§7.2).
4. **phaseNoise complex-path convention differs:** A rotates the raw signal;
   B excludes/re-adds the complex mean (consistent with its real path). Both
   documented; B's is more internally consistent (§3.7).
5. Otherwise the two engines are functionally equivalent block-by-block
   (add/multiply/gain/lowpass/delay/awgn/resampler/fft/ifft/stft/sources),
   with cosmetic differences in `complex`-flag emission (A omits for real,
   B emits explicit `false`), helper APIs, and plot legend styling.

---

## 1. Type contract & helpers

### Shapes

Both add the identical optional field to all three payload types:
`complex?: boolean` on `Signal`, `Spectrum`, `Spectrogram`
(A: `src/engine/types.ts:5,12,20`; B: `B:src/engine/types.ts:5,12,20`).
`Signal.samples` becomes interleaved re/im (length 2N) in both; the engine
contract (domains, `evaluate()` behavior, sample-rate policy) is unchanged —
neither implementation touched `evaluate.ts` or `registry.ts`.

### Helpers

- `signalSampleCount(sig)` exists in both (A: `types.ts:39-41`,
  B: `B:types.ts:46-48`), same implementation (`samples.length >> 1`).
- **B adds three predicates** `isComplexSignal` / `isComplexSpectrum` /
  `isComplexSpectrogram` (`B:types.ts:50-60`, each `sig.complex === true`)
  and uses them in `awgn`, `phaseNoise`, `fmModulator`, `ifft`.
  **A has no predicates** — it inlines `input.complex === true` everywhere
  (e.g. A: `awgn.ts:31`, `phaseNoise.ts:36`, `fmModulator.ts` — no complex
  branch at all). Purely stylistic; B's helpers read better at call sites.
- Function ordering in `types.ts` differs (A puts `signalSampleCount` before
  `signalDomain`, B after) — irrelevant.

### `complex`-flag emission convention (divergence)

- **A omits the flag for real signals**: `add`/`multiply` emit
  `complex: cond ? true : undefined` (A: `add.ts:34`, `multiply.ts:39`);
  `fft`/`ifft`/`stft` pass `sig.complex` through, so `undefined` stays
  `undefined` (A: `fft.ts:69`, `ifft.ts:27`, `stft.ts:92`).
- **B emits an explicit boolean**: `add`/`multiply` emit
  `complex: a.complex === true || b.complex === true` → `false` for real
  inputs (B: `add.ts:30`, `multiply.ts:34`); `fft`/`stft` emit
  `sig.complex === true` (B: `fft.ts:72`, `stft.ts:94`); `ifft` uses
  `isComplexSpectrum(spec)` (B: `ifft.ts:30`).
- Both are valid under the type (`complex?: boolean`) and under A's contract
  wording ("absent/false means real"). But **B's own AGENTS.md says real
  signals "omit the flag"** (`B:AGENTS.md:133-134`) while B's code emits
  `false` — a minor B doc/code inconsistency. A's contract is looser
  ("absent/false means real", A: `AGENTS.md:141-145`) and A's code matches it.
- Test strictness mirrors this: A asserts `realSum.complex === undefined`
  (A: `scripts/smoke.ts:2011`) and `realSpec.complex === undefined`
  (A: `smoke.ts:2209`); B asserts `bothReal.complex !== true`
  (B: `smoke.ts:1888`), accepting either.

No persistence impact: signals/spectra are never serialized (only the graph
doc is), so the in-memory shape difference is invisible to localStorage and
exports.

---

## 2. New modules: `hilbert.ts` and the `analyticSignal` block

### 2.1 `src/engine/hilbert.ts` — shared kernel extraction

Both extract the 63-tap Hann-windowed kernel that was inlined in the base
`phaseNoise` into a shared module; the kernel formula is **identical**
(`((1−cos(πt))/(πt))·Hann`, t = k−31; A: `hilbert.ts:4-15`,
B: `B:hilbert.ts:4-13`), as is the reflect-padding index math
(`j = i + k − 31`, reflect left, reflect right). Differences:

| | A (`hilbert.ts`) | B (`B:hilbert.ts`) |
|---|---|---|
| Input layout | **packed real** array, reads `x[j]` (:19, :29) | **interleaved** samples, reads `samples[j * 2]` (:17, :25) |
| Bounds safety | **double clamp**: `if (j < 0) j = 0; if (j >= n) j = n - 1;` (:27-28) | **no second clamp** (:22-25) |
| Exports | `HILBERT_TAPS`, `HILBERT_HALF` (:1-2), `HILBERT_KERNEL` (:17) | `HILBERT_TAPS`, `HILBERT_KERNEL` (:1, :15); `HALF` private (:2) |
| Trailing newline | missing (file ends :34 without `\n`) | present |

The double clamp matters: with a single reflect step, indices `j ∈ [n, n+30]`
map to `2(n−1) − j ∈ [n−32, n−2]`, which goes **negative when n < 32**.
A's clamp makes every index safe; B's does not (see §7.2 — NaN for n ∈ [1,31]).

Numerically, for real inputs and n ≥ 32 the two transforms are identical
(the clamp never fires); A's callers must pack the real component into a
separate `Float32Array(n)` first (A: `analyticSignal.ts:36-37`,
`phaseNoise.ts:49-52`), B's callers pass the interleaved buffer directly.

**Sign convention (critical):** both transforms use *correlation* indexing
(`x[i + k − HALF]`), which for this odd kernel yields `hx = −H(x)` where `H`
is the ideal Hilbert transform (verified: for a bin-centered cosine at bin
+10, A's `hilbertTransform` returns ≈ −sin, i.e. −H(cos); interior
max |hx + sin| = 0.0045 vs |hx − sin| = 2.0). This is inherited from the base
`phaseNoise`, which used the same correlation indexing
(`git show b3a11f7:src/engine/blocks/phaseNoise.ts`). Both implementations
keep it. The consumers then differ in whether they compensate — see §2.2.

### 2.2 `analyticSignal` block — the sign bug in A

| | A (`src/engine/blocks/analyticSignal.ts`) | B (`B:src/engine/blocks/analyticSignal.ts`) |
|---|---|---|
| Chord key | `'b'` (:10) → `u b` | `'h'` (:10) → `u h` (mnemonic for Hilbert) |
| Input port key | `'signal'` (:11) — outlier; most single-input blocks use `'in'` | `'in'` (:11) — matches `gain`/`lowpass`/`delay`/`awgn`/`phaseNoise` convention |
| Short-circuit | `complex === true \|\| n < 2` → passthrough, **flags `complex: true` even for real n=1 input** (:23-31) | `isComplexSignal \|\| n === 0` → passthrough, also flags `complex: true` (:22-23) |
| Mean handling | removes mean, Hilberts the mean-removed packed array, re-adds mean to real (:33-41) | no mean removal; real part is a bit-exact copy (:25-29) |
| Imag sign | `samples[i*2+1] = hx[i]` (:42) → **`x − j·H(x)`** | `samples[i*2+1] = -hx[i]` (:30) → **`x + j·H(x)`** |
| n ∈ [1,31] behavior | safe (clamp + n<2 guard) | **NaN** (B's hilbert has no clamp; verified: `n=1` → `[0.5, NaN]`) |
| Missing input | returns `{}` (:20), tested (A: `smoke.ts:2260`) | returns `{}` (:20), **not tested** |

**Verification of the sign (definitive):** for a bin-centered cosine
(N = 256, f = bin 10, Fs = 100 kHz), building `z = x + j·imag` and running
the forward FFT:

- A's output (`imag = +hx`): energy 255.95 at **bin 246 (negative freq)**,
  0.34 at bin 10 → anti-analytic / conjugate signal.
- B's output (`imag = −hx`): energy 255.95 at **bin 10 (positive freq)**,
  0.05 at bin 246 → textbook analytic signal.

So **A's block is functionally wrong**: it mirrors the spectrum. Consequences:
a TimePlot Q trace would be sign-mirrored; a FrequencyPlot 0…Fs view of its
output would show the spectrum mirrored about DC; and every planned
downstream consumer (constellation/eye/PSK/QAM/OFDM per A's own expansion
policy, A: `AGENTS.md:468-470`) would receive a conjugated signal. A's AGENTS
paragraph claims `z = x + j·H(x)` (A: `AGENTS.md:244-245`) — the code does the
opposite. B's AGENTS explicitly documents the negation and its rationale
("kernel applied with the same indexing as `phaseNoise` then negated so the
result is the textbook positive-frequency analytic signal",
B: `AGENTS.md:270-276`) and B's smoke pins it
("analytic signal imag = shared 63-tap Hilbert kernel (textbook sign)",
B: `smoke.ts:1944`, asserting `imag = −hilbertTransform(...)` to 1e-6).

Why A's 316-check suite misses it: every A analytic check is sign-invariant —
envelope |z| (A: `smoke.ts:2245`), real-part preservation (:2246), DC imag = 0
(:2223), complex passthrough (:2255), flag presence (:2248). Cross-check: B's
analytic implementation passes all of A's analytic checks, while A's fails
B's sign check.

Secondary notes:

- A's mean-removal makes DC imag **exactly** 0 by construction and makes the
  real part `(x − mean) + mean` (1-ulp rounding vs input; exact for the 0.5 DC
  test value). B's real part is a bit-exact copy and DC imag relies on the
  kernel summing to ~0 (measured max |hx| for DC 0.7: 3.3e-17; B's check
  tolerates < 1e-6). Both "DC passes exactly" in practice; B's real part is
  exact by construction, A's imag is exact by construction. B's approach is
  simpler and matches its doc ("real part passes the input through exactly").
- A flags a **real** n<2 input as `complex: true` on passthrough (semantic
  blemish; n=1 is unreachable via settings clamps since N ≥ 2, but reachable
  via direct `process()` calls/tests). B flags an n===0 real input as complex
  (equally unreachable/harmless) and NaNs n ∈ [1,31] (worse).
- Chord keys `'b'` (A) vs `'h'` (B): both free in `utility`; no collision.
  Cosmetic. Input key `'signal'` (A) vs `'in'` (B): B's matches the
  single-input-block convention; since `analyticSignal` is unreleased in both,
  renaming A's port now is free (handle IDs persist in exported graphs, but no
  graph containing this block exists yet).

---

## 3. Per-block semantics

### 3.1 Equivalence table

| Block | A vs B | Notes |
|---|---|---|
| `sineSource` / `squareSource` | **identical** | both write real to `[2i]`, imag zero, no flag (A: `sineSource.ts:26-31` diff vs base) |
| `noiseSource` | functionally identical | different loop style (A: float-index `p*4`, B: sample-index `i+=2`); same gauss-pair-per-two-samples order, same odd-n guard; both flagless |
| `add` | functionally identical | complex sum both components; flag emission differs (§1) |
| `multiply` | functionally identical | exact complex product; flag emission differs (§1) |
| `gain` | functionally identical | scales both components; `complex: input.complex` passthrough in both (A: `gain.ts:30`, B: `gain.ts:31`) |
| `lowpassFilter` | functionally identical | componentwise FIR, zero-padding edges, `cutoff ≥ Nyquist` passthrough keeps flag — identical code modulo variable names (A: `lowpassFilter.ts:81-99`, B: `B:lowpassFilter.ts:80-98`) |
| `delay` | functionally identical | pairs shift together; `d ≤ 0` passthrough keeps flag |
| `resampler` | functionally identical | linear interp of both components; **same-rate passthrough returns the input object identity** in both |
| `awgn` | functionally identical | see §3.5 |
| `phaseNoise` real path | **bit-identical to each other and to legacy** | same mean, same correlation-indexed hx, same `xr·cosφ − hx·sinφ`, same PRNG order (A: `phaseNoise.ts:49-63`, B: `B:phaseNoise.ts:57-66`) |
| `phaseNoise` complex path | **differs** | see §3.7 |
| `amModulator` | functionally identical | complex `(1 + μ·m/norm)·carrier` product; peak over |message| via `Math.hypot`; flag emission differs (§1) |
| `fmModulator` real path | functionally identical | tone estimation from real part, sin-phase output, flagless |
| `fmModulator` complex path | **differs materially** | see §3.2 |
| `fft` | functionally identical | window × both components, coherent-gain normalization, n<3 window skip, zero-pad; flag emission differs (§1) |
| `ifft` | functionally identical | full complex output × 1/N; flag mirrors input (A passes `spec.complex` through, B uses `isComplexSpectrum`) |
| `stft` | functionally identical | per-frame window + FFT of complex samples; flag emission differs (§1) |

### 3.2 `fmModulator` — the key behavioral divergence

**A: FM stays real-only** (A: `fmModulator.ts:52-63`). Tone estimation reads
the carrier's real part; output is `amp·sin(2πf·i·h + phase + 2π·k_f·∫m)` on
the real component only; imag exactly zero; **no `complex` flag ever**, even
for a complex carrier. A's AGENTS documents this as a deliberate deviation:
"FM stays **real-only**: tone estimation and the message integral use the
**real part** of the inputs (caveat: a complex carrier's imaginary part is
ignored), and the output's imaginary components are exactly zero with no
`complex` flag — real inputs reproduce the pre-complex-refactor output
bit-identically" (A: `AGENTS.md:438-443`). Verified: feeding A's
`analyticSignal` output as carrier with deviation 0 yields a real-only FM
output that does **not** reproduce the carrier (interior max dev 1.0).

**B: FM is complex-aware** (B: `B:fmModulator.ts:56-64`). For a complex
carrier, B emits the complex rotation
`A·e^{j(2πf·t + φ₀ + 2π·k_f·∫m − π/2)}` — i.e. real = `A·sin(ψ)`, imag =
`−A·cos(ψ)` — and flags the output complex. The real path (B:
`B:fmModulator.ts:65-69`) is unchanged, so real-input output is bit-identical
to legacy and to A. B's AGENTS documents the rationale: estimation still reads
the real part only (caveat: non-analytic I/Q carriers degrade the estimate),
and "feeding the `analyticSignal` block's output as carrier with deviation 0
reproduces it" (B: `AGENTS.md:432-440`).

The `−π/2` rotation is exactly the resolution of the concern behind A's
real-only choice: naively emitting `A·e^{jψ}` would put `A·cos(ψ)` on the real
part and break both legacy bit-identity and deviation-0 carrier reproduction
(legacy FM emits `A·sin(ψ)`). With `e^{j(ψ−π/2)}` the real part stays
`A·sin(ψ)` (bit-identical to the real path) while the imag carries the
quadrature. Verified numerically: B's FM with an analytic carrier at deviation
0 reproduces the carrier in I and Q to interior max dev 3.8e-4 (B's smoke
asserts < 0.01, B: `smoke.ts:1959-1968`; A's equivalent graph fails to
reproduce, dev 1.0). For a complex exponential carrier `e^{jψ₀}`, the
two-sample atan2 solve recovers `φ₀ + π/2` from the cos-referenced real part,
so deviation-0 output equals the carrier exactly (up to estimator/kernel
accuracy) — B's smoke confirms this end-to-end through
`sineSource → analyticSignal → fmModulator`.

Both share the same estimation caveat (imag ignored for tone estimation); B
simply preserves complexness instead of discarding it. **B's FM is strictly
more capable; A's is simpler but throws away the Q component of any complex
carrier.** Note the dependency: B's deviation-0-reproduces-carrier property
presupposes a *correct* analytic signal — porting B's FM into A requires the
§2.2 sign fix first.

### 3.3 `awgn` — per-component sigma, PRNG invariants

Functionally identical (verified line-by-line):

- **Real inputs:** one `gaussPair` per two samples, `g0 → sample 2i`,
  `g1 → sample 2i+1`, odd-n guard, imag untouched, flagless — bit-identical
  PRNG call order to `noiseSource` in both (A: `awgn.ts:38-44`,
  B: `B:awgn.ts:38-42`). Both AGENTS document the invariant (A:
  `AGENTS.md:262-264`, B: `B:AGENTS.md:246-249`).
- **Complex inputs:** one fresh `gaussPair` per sample, independent `σ·g` on
  real and imag, output flagged complex (A: `awgn.ts:32-37`,
  B: `B:awgn.ts:31-36`).
- **sigma 0:** exact passthrough copy keeping the input flag, no PRNG work,
  in both.
- A's AGENTS adds an explicit "Per-component convention" paragraph
  (A: `AGENTS.md:264-268`); B's awgn paragraph covers the same ground
  (B: `B:AGENTS.md:240-252`).

Test depth differs: A reconstructs the expected complex buffer from
`mulberry32(7) + gaussPair` and asserts **exact** PRNG-order equality
(A: `smoke.ts:2285-2293`, "complex awgn adds independent sigma*g per component
(PRG order exact)"), plus sigma-0 complex passthrough and real-flagless
checks. B uses statistical checks (per-component stddev ~σ, determinism) plus
the real-input `noiseSource` seed-1 invariant. A's is stronger.

### 3.4 `fft` / `ifft` / `stft`

Identical math in both: fft packs interleaved pairs straight through (no
`set()` trap), applies the real window to both components with coherent-gain
normalization, skips windowing for n < 3, zero-pads to `size`; ifft returns
the full complex signal scaled 1/N; stft frames complex windowed samples and
propagates the flag. Only differences: flag emission style (§1) and B's
`isComplexSpectrum` usage in ifft. Coverage differs more than code (§5).

### 3.5 Sources

Identical between A and B (imag exactly zero, no flag, `samples` length 2N).
B groups the "sources real-only" checks into one section (B: `smoke.ts:1838`,
sine/square/noise imag-all-zero); A has sine/square imag-zero checks but **no
noiseSource imag-zero check** (minor A gap).

### 3.6 `amModulator`

Identical complex math. B additionally tests AM on a complex carrier against
the closed form `(1+μ·m)·c` (B: `smoke.ts:2042-2054`) and AM real inputs
against the legacy formula (B: `smoke.ts:2055-2064`). A tests AM real-input
closed forms (legacy, carried over) plus a new zero-imag check
(A: `smoke.ts` "AM real-input output has zero imaginary part") but has **no
complex-carrier AM test** — a small A gap given the code path exists and is
shared with `multiply`.

### 3.7 `phaseNoise` complex path

- **A** rotates the raw signal: `z' = z·e^{jφ}` (A: `phaseNoise.ts:36-48`).
  Documented: "for a **complex** input it rotates the signal directly… (no
  Hilbert step)" (A: `AGENTS.md` phaseNoise paragraph).
- **B** excludes the complex mean, rotates the mean-removed signal, re-adds
  the mean (B: `B:phaseNoise.ts:37-56`). Documented: "the complex mean is
  excluded and `z[n] = x[n]·e^{jφ[n]}` rotates both components directly…
  (pure DC still passes through exactly)" (B: `B:AGENTS.md:259-263`).

PRNG order is identical (one `gaussPair[0]` per sample after i=0). The
difference is only DC/mean behavior: A rotates a mean offset around a circle;
B holds it fixed. B's is more consistent with its real path (which excludes
the mean "so DC passes through exactly") and with its documented
"pure DC still passes through exactly" claim for complex input — A's complex
path does *not* pass DC through exactly (a DC offset traces a circle under
rotation). A's behavior is internally consistent with its own doc, though.
Neither has a complex-phaseNoise DC test.

Legacy-rotation quirk (shared, not a divergence): both real paths compute
`Re(z·e^{−jφ})` rather than `Re(z·e^{+jφ})` because the inherited correlation
indexing yields `hx = −H(x)`; for a symmetric random walk this is
statistically identical, and B's AGENTS explicitly preserves it
("legacy rotation direction is preserved bit-for-bit", B: `AGENTS.md:282-283`).
A's double clamp also makes A's phaseNoise finite (unlike legacy/B) for
n ∈ [2,31] — see §7.2.

---

## 4. UI / plots

### TimePlot (diverges cosmetically)

- `yRangeOf` is **identical** in both (autoscale includes imag samples,
  2000-point stat stride, ±1 fallback, 12% pad).
- **Imag-trace gating:** A uses an absolute epsilon — `IMAG_EPS = 1e-6`
  (A: `TimePlot.tsx:16`), early-exit scan at draw stride inside the draw
  phase (:181-183). B uses a **relative** gate — `maxAbsImag > 1e-6 ·
  max(1e-12, peakReal)` — computed in a separate strided pre-pass
  (B: `TimePlot.tsx:114-123`). For real signals (imag exactly 0) both hide
  the Q trace. They diverge only for large-amplitude complex signals with
  tiny Q (B hides, A shows). Both defensible; B's is scale-aware, A's is
  simpler.
- **Colors/legend:** real trace `#38d6ee` in both. Imag: A `#e561e5` with a
  two-line stroke legend "I"/"Q" at 10px (A: `TimePlot.tsx:15,224-244`);
  B `#e879f9` with filled-rect swatches at 9px (B: `TimePlot.tsx:208,228-243`).
  Pure styling.

### FrequencyPlot (functionally identical)

Both show 0…Fs (last bin `n−1`) for complex spectra and 0…Fs/2 (last bin
`n>>1`) for real, in autoscale, manual clamp, wheel-zoom and drag-pan paths.
A extracts helpers `freqExtent()` / `lastBinOf()` (A: `FrequencyPlot.tsx:35-42`)
and calls them at all five sites; B inlines the ternaries
(B: `FrequencyPlot.tsx:37,87,115-116,210,297`). A is slightly DRYer; behavior
identical.

### WaterfallPlot (identical)

Identical changes in both trees: `fMax = complex ? sr : sr/2` and
`lastBin = complex ? fftSize−1 : fftSize>>1` (A: `WaterfallPlot.tsx:75,105`
diff vs base; B's commit is byte-identical here).

### BlockNode / Toolbar / store

Untouched in both — the new block appears automatically via the registry
(category `utility`); only the dropdown *position* differs because of the
`blocks/index.ts` import order (A imports `analyticSignal` after `add`;
B after `multiply`), which changes `listBlocks()` order within the category.
Cosmetic.

---

## 5. Tests

Both suites pass (A: 316 checks, `AGENTS.md:75`; B: 299 checks,
`B:AGENTS.md:75`). Neither implementation touched `scripts/store-smoke.ts`
(36 checks) or `tests/e2e.spec.ts` (7 tests) — consistent with the AGENTS
session-gate policy; the store is domain-agnostic so this is acceptable, and
both AGENTS files still describe those suites accurately.

B's new sections: "sources real-only" (:1838), "complex add/multiply
closed-form" (:1856), "complex fft -> ifft round-trip" (:1890), "analytic
signal block" (:1907), "complex lowpass/delay/awgn/resampler" (:1971),
"complex AM/FM regressions" (:2038). A's new sections: "complex signal layout
+ sources" (:1953), "complex add / multiply closed form" (:1974), "complex
gain / delay / resampler" (:2014), "complex lowpass filter" (:2084),
"complex FFT / IFFT" (:2135), "analyticSignal block" (:2212), "complex awgn /
phase noise" (:2263), "complex stft flag" (:2326). B has a reusable
`complexSig()` helper (B: `smoke.ts:1829-1836`); A builds buffers inline.

**A covers, B lacks:**

- Complex **fft block**: flag set, one-sidedness ("complex exponential lands
  on positive bin 10 only", A: `smoke.ts:2165`), fft→ifft round-trip through
  the blocks, ifft vs naive IDFT on crafted bins, ifft flag propagation,
  real-fft flag absent (A: `smoke.ts:2151-2209`). B only tests ifft on a
  complex spectrum crafted via raw `fftInPlace` (B: `smoke.ts:1890-1905`) —
  B never exercises the **fft block** with a complex input.
- Complex **stft**: flag + frame count + real-flag-absent (A: `smoke.ts:2326-2349`). B: none.
- Complex **phaseNoise**: 5 checks — first sample untouched, unit magnitude
  at small σ, determinism, actually rotates, σ-0 passthrough keeps flag
  (A: `smoke.ts:2304-2325`). B: **none** (B's phase-noise section is
  real-input only).
- Complex **awgn**: exact PRNG-order reconstruction (A: `smoke.ts:2285-2293`),
  σ-0 complex passthrough, real flagless. B: statistical stddev + determinism only.
- Complex **lowpass**: bitwise componentwise equivalence + passband real +
  stopband imag + Nyquist-passthrough flag (4 checks, A: `smoke.ts:2084-2133`)
  vs B's single componentwise check (B: `smoke.ts:1984`).
- Complex **gain** (A: "complex gain scales both components"); complex
  resampler upsampling; sineSource interleave details (5 checks vs B's 1);
  analytic missing-input `{}`.

**B covers, A lacks:**

- **Analytic sign pin** (B: `smoke.ts:1944`) — the decisive check A is missing (§2.2).
- **FM complex carrier**: graph-no-errors + deviation-0 reproduces the
  analytic carrier in I/Q (B: `smoke.ts:1946-1968`). A has no FM-complex test
  (its FM is real-only by design, but a test documenting "complex carrier →
  real-only output" would also be reasonable).
- **AM complex carrier** closed form + AM real-vs-legacy identity
  (B: `smoke.ts:2042-2064`).
- Complex ifft from crafted bins (weaker than A's fft-block round-trip; see above).
- `multiply` real-input imag-zero (B: "multiply real inputs stay real-only");
  noiseSource imag-zero (§3.5); resampler same-rate identity passthrough
  (B: `smoke.ts:2030-2036`; A's code has the identity passthrough but no test).

Net: A's suite is broader (316 vs 299) and stronger on fft/stft/awgn/lowpass/
phaseNoise complex paths; B's suite contains the single most important
discriminating check in the whole comparison (the analytic sign) plus the
AM/FM complex-carrier regressions.

---

## 6. Documentation (AGENTS.md and friends)

Neither implementation touched `HANDOFF.md`, `CODE_REVIEW.md`, `README.md`, or
`PLAYWRIGHT.md` (B's commit stat confirms; A's `git status` confirms). Both
updated only `AGENTS.md`, per the project contract.

**A's AGENTS.md** (uncommitted): adds `hilbert.ts` to the architecture tree
(:102-103), the `analyticSignal` block-table row (:209) and paragraph
(:244-253), the complex engine-contract paragraph (:137-148), per-block
complex notes, chord `u b` (:420), the FM real-only rationale (:438-443),
expansion-policy update (:468-470), check count 316 (:75), and an interleaving
gotcha bullet (:628-636). Issues: the analytic paragraph's `z = x + j·H(x)`
claim contradicts A's code (§2.2); the phaseNoise paragraph's "real inputs
reproduce the pre-complex-refactor output bit-identically" is true for n ≥ 32
but A's clamp deliberately diverges from legacy NaN behavior for n ∈ [2,31]
(improvement, worth a footnote); "inputs shorter than 2 samples … short-circuit"
is accurate for A.

**B's AGENTS.md** (committed): same structural updates plus a dedicated
"**Complexity flag:**" contract paragraph (:140-148) documenting the
producer-asserted semantics and the display-extent consumer rule, two new
gotcha bullets (interleaving + "Complexity flag propagation", :632-646),
chord `u h` (:419), the analytic paragraph with the negation rationale, the
kernel roll-off caveat ("|H| ≈ 0.57 at 1 kHz" at Fs = 100 kHz — a measured,
useful detail A lacks), the FM complex-carrier paragraph (:432-440), and the
phaseNoise complex-mean note. Issues: the contract says real signals "omit the
flag" (:133-134) while B's own producers emit `false` (§1); B's analytic
paragraph says "DC passes through exactly (the kernel sums to zero)" — exact
to ~1e-17, fine in practice.

B's docs are, on balance, the more precise of the two (flag-semantics
paragraph, gotchas, kernel-caveat, FM/analytic rationale), with one
self-inconsistency (omit vs false). A's docs are accurate everywhere except
the analytic-signal sign claim, which is wrong about its own code.

---

## 7. Correctness / robustness observations

### 7.1 A's analytic sign inversion (bug, high impact)

See §2.2. The only functional *correctness* bug found in either implementation
that changes signal content. A's block produces a conjugated signal; every
downstream plot/consumer that trusts the `complex` flag would see mirrored
spectra/Q. B is correct and pins it with a test.

### 7.2 B's short-input NaN (bug, latent but UI-reachable)

B's `hilbertTransform` (B: `B:hilbert.ts:22-25`) lacks A's second clamp
(A: `hilbert.ts:27-28`). For n < 32 the single reflect step maps some taps to
negative indices → `samples[j*2]` is `undefined` → NaN propagates through the
whole accumulator. Verified:

- n = 2…31: B's transform NaNs; A's stays finite (clamp fires).
- B's `phaseNoise` with a 2-sample real input (reachable: Fs = 2 kHz,
  duration = 1 ms is within `clampSettings` bounds) outputs `[NaN, 0, NaN, 0]`;
  A's outputs finite values.
- B's `analyticSignal` with n = 1 → `[0.5, NaN]` (n < 32 likewise); A
  short-circuits n < 2 (finite, but flags complex — §2.2).

Context: the base `phaseNoise` had the same unclamped reflect, so legacy (and
B) NaN at small n — B is faithful, A *fixed* a legacy quirk. But `analyticSignal`
is new in both, so B's NaN there is a defect with no legacy excuse. Neither
implementation tests phaseNoise/analyticSignal at n < 32 (A tests FM n=1/n=2
finiteness, A: `smoke.ts:1375`; both test 2-sample fft/stft finiteness).

### 7.3 Legacy fidelity

- Real-path `phaseNoise`, `awgn`, `noiseSource`, sources, AM/FM real outputs:
  bit-identical between A and B and to legacy (verified by code reading; the
  PRNG call orders and formulas match the base exactly).
- A's phaseNoise "bit-identical to pre-refactor" claim (A: `AGENTS.md` FM/
  phaseNoise paragraphs) holds for n ≥ 32; for n ∈ [2,31] A is finite where
  legacy NaNs (clamp). B is NaN-faithful at all n.
- `resampler` same-rate identity passthrough (`return { signal: sig }`) in
  both; B tests it, A doesn't.
- Last-edge-wins, determinism, domain checks, sample-rate policy: untouched in
  both, unchanged from base.

### 7.4 Minor / cosmetic

- A is missing trailing newlines in `analyticSignal.ts`, `hilbert.ts`,
  `ifft.ts`; B has them.
- A's `ifft`/`fft` non-windowed copy loops iterate floats (`i < n*2`); B's
  iterate samples (`i < n`) writing pairs — identical results.
- B's `estimateTone` drops A's intermediate `re[]` Float64Array packing and
  reads `samples[i*2]` directly (B: `B:fmModulator.ts:6-25` vs
  A: `fmModulator.ts:6-27`) — same values, one less allocation; A's version
  is byte-equivalent output.
- `blocks/index.ts` import order differs → utility-menu order differs (§4).

---

## 8. Recommendations: what to keep / port from B into A

Direction: A is the main worktree (uncommitted), B is the reference commit.
Ordered by importance.

### R1. MUST FIX — correct A's `analyticSignal` imag sign (port B's negation)

**What B does differently:** `samples[i*2+1] = -hx[i]` (B:
`analyticSignal.ts:30`), producing the textbook positive-frequency analytic
signal; B's AGENTS documents the negation and B's smoke pins it
(B: `smoke.ts:1944`).
**Why port:** A's current output is the conjugate signal (§2.2, verified by
FFT one-sidedness). This silently breaks every planned complex consumer
(constellation/PSK/QAM/OFDM, TimePlot Q sign, FrequencyPlot 0…Fs orientation)
and contradicts A's own AGENTS text (`z = x + j·H(x)`, A: `AGENTS.md:244`).
**Files in A:** `src/engine/blocks/analyticSignal.ts:42` (negate, or better:
adopt B's body wholesale — exact real passthrough + negated imag, dropping
A's mean-removal copy; keep A's `n < 2` guard but stop flagging real inputs
complex there, or guard `complex: input.complex === true ? true : undefined`…
simplest is B's `n === 0` guard + A's clamp in hilbert); `scripts/smoke.ts`
(add B's sign-pin check and a one-sidedness check: FFT of the block output on
a bin-centered tone must peak at the positive bin only); `AGENTS.md:244-253`
(the `z = x + j·H(x)` claim then becomes true — keep it, add B's negation/
kernel-rolloff caveat). **Do not** port B's `n === 0`-only short-circuit
without keeping A's hilbert clamp (see R3).

### R2. PORT — B's complex-carrier FM path (after R1)

**What B does differently:** complex carriers get `A·e^{j(ψ−π/2)}` output
(B: `B:fmModulator.ts:56-64`): real part bit-identical to the legacy real
path, imag the quadrature, deviation 0 reproduces an analytic carrier
(verified 3.8e-4 interior).
**Why port:** A's real-only choice discards the carrier's Q component and
cannot reproduce analytic carriers; B's `−π/2` rotation resolves exactly the
real-part-flip concern that motivated A's deviation, at the cost of ~8 lines.
It also makes A's engine coherent: every other block is complex-aware, FM
would be the sole exception.
**Files in A:** `src/engine/blocks/fmModulator.ts` (add B's
`isComplexSignal(carrier)` branch; A has no `isComplexSignal` helper — inline
`carrier.complex === true` or port B's helpers, R5); `scripts/smoke.ts` (port
B's two FM-complex checks, B: `smoke.ts:1946-1968`); `AGENTS.md:438-443`
(replace the "FM stays real-only" paragraph with B's complex-carrier
description, B: `AGENTS.md:432-440`). Depends on R1: the reproduce-the-
carrier property only holds with a correct analytic signal.

### R3. KEEP A's — hilbert clamp, short-input guards, real-path phaseNoise

**A is already better here; no action.** A's double clamp (A:
`hilbert.ts:27-28`) makes the transform NaN-free for all n ≥ 1, where B NaNs
for n ∈ [1,31] (§7.2, reachable via minimum settings). If anything, add a
regression test to A's smoke: `phaseNoise`/`analyticSignal` on a 2-sample
signal must stay finite (neither suite has one). Optionally adopt B's
interleaved-input `hilbertTransform(samples, n)` signature later to drop A's
per-call packed-array copies in `phaseNoise`/`analyticSignal` — a
micro-optimization, not a correctness issue; if adopted, keep A's clamp.

### R4. DECIDE — phaseNoise complex-path mean handling

**What B does differently:** excludes/re-adds the complex mean on the complex
path (B: `B:phaseNoise.ts:37-56`), so complex DC passes through exactly,
consistent with the real path.
**Why consider:** A's raw rotation (A: `phaseNoise.ts:36-48`) rotates a DC
offset around a circle — internally consistent with A's doc but inconsistent
with the real path's "DC passes through exactly" convention, and B's variant
is strictly more consistent. It is an 8-line change.
**Why maybe not:** it changes A's documented behavior ("rotates the signal
directly", A: AGENTS phaseNoise paragraph) and A's complex-phaseNoise tests
would need a DC check added either way. Low stakes (complex DC-offset inputs
are rare in this preview-grade tool).
**Recommendation:** port B's mean-exclusion for consistency, update A's
AGENTS paragraph and add a complex-DC passthrough check. If you prefer A's
simpler semantics, keep A and say so in AGENTS — but don't leave the two
conventions ambiguous.

### R5. OPTIONAL — B's `isComplex*` helpers

**What B does differently:** `isComplexSignal/isComplexSpectrum/
isComplexSpectrogram` (B: `B:types.ts:50-60`) used at call sites.
**Why:** readability only; A's inline `x.complex === true` is equivalent.
**Files in A:** `src/engine/types.ts` + call sites if adopted. Only worth it
if R2's FM branch lands (then `fmModulator` wants the predicate too). No
correctness impact either way.

### R6. DO NOT PORT — B's explicit `complex: false` emission

A's omit-for-real convention (A: `add.ts:34` etc.) is cleaner (smaller
in-memory payloads, matches "absent means real") and matches A's contract;
B's explicit `false` actually contradicts B's own "omit the flag" contract
text (§1). Keep A. If anything, tighten A's AGENTS to say producers omit the
flag for real (it already implies this). No code change.

### R7. DO NOT PORT — plot styling differences

TimePlot relative-epsilon gating and rect-swatch legend (B) vs A's
absolute-epsilon and stroke legend: cosmetic, both correct for real signals
(imag exactly 0). FrequencyPlot: A's extracted helpers are *more* DRY than
B's inlined ternaries — keep A. WaterfallPlot identical. No action.

### R8. PORT — small test-coverage gaps in A (cheap wins)

From B's suite, A lacks: noiseSource imag-zero check; `multiply` real-input
imag-zero; resampler same-rate identity passthrough; AM complex-carrier
closed form (B: `smoke.ts:2042-2054`) — worth adding alongside R1/R2 since
AM-on-complex-carrier is a path A ships but never tests. All are
`scripts/smoke.ts`-only additions; no engine changes.

### R9. OPTIONAL — chord key / input port key alignment

A's `analyticSignal` uses key `'b'` and input port `'signal'`
(A: `analyticSignal.ts:10-11`); B uses `'h'` and `'in'`. `'in'` matches the
single-input-block convention (`gain`/`lowpass`/`delay`/`awgn`/`phaseNoise`);
`'h'` is a better mnemonic (Hilbert). Both chord letters are free, so this is
pure convention. The block is unreleased in both trees, so renaming A's port
key now is free (handle IDs persist in exported graphs — no exported graph
can contain this block yet). Low priority; fold into R1 if touched.

### R10. NO ACTION — store-smoke / e2e

Neither implementation updated `scripts/store-smoke.ts` or
`tests/e2e.spec.ts`; both remain accurate per their AGENTS descriptions, and
the store/toolbar are domain-agnostic. If a browser-level check of complex
plots is ever wanted (Q trace visible, 0…Fs band), that would be new e2e
coverage in either tree — out of scope for this comparison, and gated by the
AGENTS session policy.

### Summary verdict

B wins on the two things that matter most: the analytic-signal sign is
correct and pinned by a test, and FM handles complex carriers gracefully
instead of discarding them. A wins on robustness (hilbert clamp, no NaN at
small n), on `complex`-flag hygiene (omit vs `false`), on plot-code DRYness,
and on overall test breadth (316 vs 299, stronger fft/stft/awgn/lowpass/
phaseNoise complex coverage). The recommended merge direction is: **fix A's
analytic sign (R1), port B's FM complex path (R2), keep A's hilbert/guards
(R3), then cherry-pick the few B-only tests (R8)** — everything else is
equivalent or A-favorable.

## Post-analysis status (applied)

- **R1 applied** — `analyticSignal` imag now negated (`−hx`), so the output is the
  textbook analytic signal `z = x + j·H(x)`; sign and one-sidedness (positive-bin
  dominance) checks added to `scripts/smoke.ts`. AGENTS.md documents the
  kernel-direction asymmetry (phaseNoise consumes `−H` raw, analyticSignal negates).
- **R2 applied** — FM complex-carrier path ported from B: complex carriers emit
  `A·e^{j(ψ − π/2)}` (real part identical to the real path, deviation 0 reproduces
  an analytic carrier); output flagged complex iff the carrier is. Dev-0
  reproduction, real-path equivalence, and closed-form checks added. The
  "FM stays real-only" AGENTS.md paragraph was replaced with B's convention.
- **R3 kept** — A's hilbert double clamp and short-input guards (B's NaN at
  n ∈ [1, 31] not ported).
- **R4 applied** — phaseNoise complex path now excludes/re-adds the complex mean
  (pure DC passes exactly, mirroring the real path); DC-exactness check added.
- **R5 applied** — `isComplexSignal` / `isComplexSpectrum` / `isComplexSpectrogram`
  helpers added to `types.ts` and adopted at all block and plot call sites.
- **R9 applied** — `analyticSignal` renamed to chord `u h` (Hilbert mnemonic) with
  input port key `in`, matching the single-input-block convention; smoke chord map
  and input records updated.
