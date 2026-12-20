# Code Review — web-rf-sim (post-review, 2026-12-19)

Review of all code added since the previous review (`CODE_REVIEW_2026-12-14.md`,
committed as `86a67a2`). Range reviewed: `86a67a2..c6760dd` — 36 commits, 42
src/scripts files (+3593/−259), plus `tests/e2e.spec.ts` and docs. Review
executed with the local model `llama-swap/qwen4-35b` in three sequential
sessions per `prompts/CODE_REVIEW_PROMPT.md`. Baseline state at review time:
`npm run lint`, `npm run smoke` (479 checks), and `npm run smoke:store`
(36 checks) all pass; working tree clean before and after.

Severity scale (as the previous review): **critical** (wrong results / crashes
in normal use), **major** (wrong results in plausible use), **minor** (edge
cases, contract violations, robustness), **nit** (style, docs, future-proofing).

## Overall summary

| Severity | Count | IDs |
| -------- | ----- | --- |
| critical | 0     | —   |
| major    | 0     | —   |
| minor    | 4     | F-1, F-4, G-3, E2E-1 (plus 2 pre-existing notes P1/P2, not introduced by this range) |
| nit      | 20    | a1–a4, N1–N5, D1, F-2, F-3, F-5, G-1, G-2, G-4, G-5, G-6, E2E-2, E2E-3 |

The complex (I/Q) engine refactor, the four digital-modulation sources, the
channel-impairment blocks, the plot rework, and the FM/AM modulator changes
were all verified numerically against independent first-principles references
(~340 scratch checks across five verification scripts under `/tmp/opencode`);
no math defect was found. The previous review's demanded fixes (Hann n=2
window guard, FM integer-cycle estimation, settings clamping, plot-view
sanitization) are all confirmed in place. The previous review's item 6.2
(parseDoc leniency) remains open — see F-1.

Each section below is the report of one review sub-session.

---

## Code review — area (a) interleaved re/im complex engine + area (b) digital-modulation sources

- Repo: `/home/user/Desktop/web-rf-sim`, HEAD `c6760dd` (range `86a67a2..HEAD`), working tree clean.
- Review date: 2026-12-19. Reviewer: independent verification pass (opencode).
- Constraint honored: **no repo files modified**; all verification artifacts live in `/tmp/opencode`.
- Severity scale per `CODE_REVIEW_2026-12-14.md`: critical / major / minor / nit.

### Method

1. **Baseline first:** `npm run lint` (oxlint), `npm run smoke` (479 engine checks), `npm run smoke:store` (36 store checks) — all green before and after the review (`git status` clean; nothing was changed).
2. **Read all in-scope sources** (listed under Coverage) and re-derived expected behavior from first principles: DSP conventions, the AGENTS.md engine contract, and the documented block conventions — not from existing tests.
3. **Numerical verification with independent references** (hand-rolled, no test framework, run via `npx -y tsx` against the repo's compiled modules):
   - `/tmp/opencode/verify-a.ts` — area (a): **40/40 checks passed**. Naive float64 DFT vs the `fft` block (complex exponential + real tone), closed forms for `add`/`multiply`/`gain`, bit-exact componentwise `lowpassFilter` vs real-only filtering of the components, per-frame naive DFT vs `stft`, `fft→ifft` round-trip (float32-exact, input immutability), `fround`-exact delay shift, `resampler` linear-interpolation closed forms (up/down sample, flag passthrough), real-only `sineSource`/`squareSource`, `evaluate()`-level graph propagation of the `complex` flag and the duration/sample-rate contract.
   - `/tmp/opencode/verify-b.ts` — area (b): **76/76 checks passed**. An independent **BigInt reimplementation of canonical mulberry32** compared bit-exactly against `random.ts` (9 seeds incl. 0, −5, 2³¹−1, 2³²−1 × 500 outputs); `gaussPair` distribution stats over 200k pairs (mean/std within 0.01 of N(0,1), max |g| < √(−2·ln 1e−12) ≈ 7.434, exactly 2 uniforms per pair); `symbolStream` vs the BigInt reference for 5 (seed, count, levels) configs; `samplesPerSymbol` over 10 cases incl. rounding and the Fs=2 kHz/bitRate=50 kHz clamp; symbol-index sufficiency guard `floor((n−1)/spb) < ceil(n/spb)` incl. non-dividing spb=3; per-block **fround-exact closed forms** (matching the blocks' float64 associativity exactly — see Derivations); envelope invariants (PSK |y| = amp, QAM max |y| ≤ amp); PSK per-symbol phase (no accumulation, checked at late symbols); FSK `y[0] = (amp, 0)`, CPFSK closed forms at spacing 2000/2500/20000, continuity bound, divergence-from-reference at spacing 2500, negative-tone non-clamping; QAM orders 4/16 grid mapping bit-exact incl. `v=1 → (−1,+1)/√2·amp`, magnitude classes, all-16-points coverage (200 symbols, duration 0.8); the full defensive-fallback matrix for all four blocks; cross-block symbol-stream determinism (ASK↔PSK↔QAM at the same seed/levels/order).
4. **Failures triaged before flagging.** Four initial script failures were all traced to test-side bugs, not engine defects, and fixed in the scripts:
   - `lowpassFilter` imag comparison used the wrong component index (imag of output vs real of the imaginary-channel reference) — after correction, bit-exact.
   - `fft` peak expectation: complex exponential peaks at A·N, not A·N/2 (the A·N/2 figure applies to a real cosine); both now asserted correctly.
   - `delay` comparison needed `Math.fround` on the float64 reference (storage is float32).
   - `fskSource` default-spacing "coincidence" check: the naive per-symbol reference omits the block's documented tone-application offset (see Clarification below); replaced with the offset-corrected reference (< 1e-6) plus a bounded-offset/no-accumulation assertion.
5. **Re-ran both scripts to green** and re-ran the full baseline at the end.

#### Derivations that made fround-exact comparison possible

Verified the blocks' float64 arithmetic associativity matches the references operation-for-operation, so `Math.fround(reference)` equals the stored float32 bit-for-bit:

- `askSource.ts`: `(amp * symbols[k]) / (levels - 1)`.
- `pskSource.ts`: `phi = (2 * Math.PI * v) / order`; samples `amp * Math.cos/sin(phi)`.
- `fskSource.ts:34-35`: `wLow = (2 * Math.PI * (-spacing / 2)) / ctx.sampleRate`, `wHigh = (2 * Math.PI * (spacing / 2)) / ctx.sampleRate`; `phi += sym === 1 ? wHigh : wLow` for `i > 0`, `phi[0] = 0`.
- `qamSource.ts`: `dI = (v >> 1) * 3` (order 4) / `v >> 2` (order 16), `dQ = (v & 1) * 3` / `v & 3`, grid `(2 * d - 3) / 3 / Math.SQRT2` (left-assoc), output `amp * pts`.

---

### Area (a) — interleaved re/im complex engine

Scope: `types.ts` helpers (`complex?` flag, `isComplex*` guards, `signalSampleCount`); complex paths of `add`, `multiply`, `gain`, `lowpassFilter`, `fft`, `stft`, `ifft`, `delay`, `resampler`, `sineSource`, `squareSource`; flag propagation; evaluate-level integration.

#### Verified — no defect found

- **Layout & duration contract:** `samples` interleaved length 2N, `duration = (samples.length >> 1) / sampleRate` — checked on every in-scope block's output.
- **`add` / `multiply`:** complex sum/product closed forms match (tol 1e-5/1e-6); output `complex` flag set when any input is complex (`add.ts:34`, `multiply.ts:39`); real inputs keep the flag absent.
- **`gain`:** linear factor `10^(dB/20)` applied to both components; flag passthrough (`gain.ts:30`).
- **`lowpassFilter`:** complex path is **bit-exactly** componentwise-equivalent to filtering the real and imaginary channels separately (max diff 0.0); `Σh = 1` DC normalization; edge transients as documented.
- **`fft`:** matches a naive float64 DFT for both complex-exponential and real-tone inputs; peak magnitudes A·N (complex exp) / A·N/2 (real cosine) with window coherent-gain normalization; window applied over the actual n before zero-padding; input `complex` flag propagated onto the Spectrum (`fft.ts:69`).
- **`stft`:** per-frame naive DFT match; windowed over actual frame length; hop divisors 1/2, 1/4, 1/8; short-input single-frame fallback; flag propagated (`stft.ts:92`).
- **`ifft`:** full complex `fft→ifft` round-trip returns the original to float32 precision; 1/N scaling; input bins not mutated (`ifft.ts:22` copies); flag propagated (`ifft.ts:27`).
- **`delay`:** zero-prefix + exact `fround` shift; `d ≤ 0` short-circuits to a **copy** (`delay.ts:28`); flag passthrough; duration/rate follow input.
- **`resampler`:** linear-interpolation closed forms at up- and down-sample ratios; endpoint clamping; flag passthrough (`resampler.ts:34`); duration = outN/Fs.
- **`sineSource` / `squareSource`:** real-only — imaginary components exactly zero, no `complex` flag; closed forms match.
- **`evaluate()` integration:** `complex` flag propagates through multi-block chains (e.g. analytic→awgn→fft→ifft); sample-rate mismatch and domain-mismatch errors still fire correctly with complex payloads.

#### Findings (area a) — 4 nits, no critical/major/minor

- **nit a1 — `resampler.ts:20`: passthrough aliases the input object.** `if (sig.sampleRate === ctx.sampleRate) return { signal: sig };` returns the same `Signal` object (and its `Float32Array`) rather than a copy. Every other passthrough copies: `lowpassFilter.ts:80` and `delay.ts:28` both do `new Float32Array(input.samples)`. Harmless today (the engine contract is pure; no block mutates its input), but it is the only aliasing passthrough and a latent hazard if a future block mutates in place — note `fftInPlace` mutates its argument, which is exactly why `ifft.ts:22` copies first. Suggest copying for consistency.
- **nit a2 — `blocks/fft.ts:54`: missing empty-input guard.** The guard is `if (!sig || !isSignal(sig)) return {};` — no `samples.length === 0` check, unlike `stft.ts:67` (`|| sig.samples.length === 0`). An empty input yields `n = 0` (`fft.ts:58`), `normalizedWindowSamples(…, 0)` → `undefined`, and an all-zero zero-padded Spectrum instead of `{}`. Bounded and currently unreachable (every producer emits n ≥ 1), but inconsistent with `stft`.
- **nit a3 — `ifft.ts:21-26`: trusts `spec.bins.length === spec.fftSize * 2`.** `fftInPlace` derives its transform length from `bins.length >> 1` (`engine/fft.ts:48`) and throws for non-power-of-two (`fft.ts:49-51`), while the 1/N scaling uses the declared `spec.fftSize` (`ifft.ts:25`). A Spectrum whose two length fields disagree would silently scale by the wrong N or throw (the throw is contained by evaluate's per-node catch). Unreachable via the UI — the only Spectrum producer is the `fft` block, which always emits `bins.length = fftSize * 2` (`fft.ts:56`, `:69`), and spectra are never persisted/imported. Pure robustness nit.
- **nit a4 — `lowpassFilter.ts:32`: negative/zero cutoff silently clamps.** `fc = Math.min(Math.max(cutoff / sampleRate, 0.0001), 0.5)` maps any `cutoff ≤ 0` to `fc = 1e-4` — a window-shaped moving-average filter with DC gain 1 — rather than passthrough or rejection. Unreachable via the UI (knob min 50 Hz, `lowpassFilter.ts:55`); bounded and harmless, but the clamp constant is arbitrary. Consider documenting it or routing `cutoff ≤ 0` to a passthrough like the `cutoff ≥ Nyquist` branch (`lowpassFilter.ts:79-81`).

#### Explicit "no defect found" statement (area a)

The interleaved re/im complex refactor is numerically sound. All checked paths match independent float64 references (bit-exact where float32 storage permits), `complex` flag propagation is complete and correct across all eleven in-scope blocks, the duration/sample-rate contract holds on every output, no block mutates its input, and no crash or NaN path was found on partial or edge inputs. **No critical, major, or minor findings.** The four nits above are consistency/robustness observations, all bounded and UI-unreachable. (Known-and-documented, not a finding: the resampler's linear interpolation has no anti-alias filter — AGENTS.md caveat, preview-grade by design.)

---

### Area (b) — digital-modulation sources + `digital.ts` / `random.ts`

Scope: `askSource`, `pskSource`, `fskSource`, `qamSource`, `src/engine/digital.ts`, `src/engine/random.ts`.

#### Verified — no defect found

- **`random.ts` mulberry32:** bit-exact match against an independent BigInt reimplementation of the canonical algorithm for 9 seeds (incl. 0, −5, 2³¹−1, 2³²−1) × 500 outputs. The `>>> 0` state representation vs the canonical `| 0` is immaterial (the bit pattern is preserved through ToInt32/ToUint32), and `t ^= t + imul(t ^ (t >>> 7), t | 61)` has the same precedence as the canonical form.
- **`gaussPair`:** consumes exactly 2 uniforms per pair; deterministic per seed; N(0,1) statistics over 200k pairs (|mean| < 0.01, |std − 1| < 0.01); hard bound |g| ≤ √(−2·ln 1e−12) ≈ 7.434 from the `u1 = Math.max(rand(), 1e-12)` clamp — observed maximum within bound. (Note: the bound is 7.434, not the 5.26 sometimes quoted.)
- **`digital.ts` `symbolStream`:** bit-exact vs the BigInt reference for 5 (seed, count, levels) configs; values in `[0, levels)`; deterministic per seed; different seeds diverge; count 0 → empty. `Uint8Array` is safe for all supported levels/orders (max 16).
- **`digital.ts` `samplesPerSymbol`:** `max(1, round(Fs·bps/bitRate))` verified over 10 cases including rounding (33.33→33, 14.29→14) and the clamp (Fs=2 kHz, bitRate=50 kHz → 1, which prevents the div-by-zero/infinite-loop the AGENTS contract warns about).
- **Symbol-index sufficiency:** `floor((n−1)/spb) < ceil(n/spb)` holds for all tested (n, spb) pairs, incl. non-dividing spb=3 (n=2000 → 667 symbols, max index 666) — no out-of-bounds reads possible.
- **`askSource`:** closed form `(amp·v)/(levels−1)` fround-exact; levels 2 (OOK {0, amp}) and 4 ({0, amp/3, 2amp/3, amp}); unipolar; imaginary component exactly zero; `complex: true` set (I/Q data even though Q ≡ 0); spb clamp; last symbol truncation at buffer end.
- **`pskSource`:** per-symbol phase `φ = 2π·v/order` fround-exact; orders 2/4; **constant envelope** |y| = amp at every sample (max err < 1e-6); phase verified per-symbol with **no accumulation** (checked at late symbols — each symbol sits at its own constellation point); BPSK points (±amp, ~0); fallbacks.
- **`fskSource`:** `y[0] = (amp, 0)` exactly (`phi[0] = 0`); CPFSK closed form fround-exact including the precomputed `wLow`/`wHigh` constants; **continuity:** max sample-to-sample complex jump ≤ 1.1·2π·max|f|/Fs at spacing 20000 (observed 0.618 ≤ bound 0.691 — chord ≤ arc); **divergence** from a per-symbol phase reference at spacing 2500 exceeds 0.5 (quarter-cycle drift per symbol accumulates; the two conventions genuinely differ there); the space tone is **not** clamped at 0 (differs from an all-positive-tone variant by > 0.5 — negative baseband frequencies are valid per contract); fallbacks.
- **`qamSource`:** natural (non-Gray) binary mapping, MSB→I, verified bit-exact for both orders, incl. `v=1 → (−1, +1)/√2·amp` for order 4; normalization by √2 makes max point **magnitude** = amp (QPSK constant envelope = amp at every sample; 16-QAM corners = amp, inner points = amp/3); magnitude classes {1/3, √5/3, 1}·amp for 16-QAM; all 16 constellation points observed over 200 symbols (duration 0.8, spb=400); `max |y| ≤ amp` at every sample; fallbacks (`order ∉ {4,16} → 4`).
- **Defensive-fallback matrix (all four blocks):** `bitRate ≤ 0`/NaN → 1000; non-integer/NaN `seed` → 1 (negative integer seeds like −3 are accepted and handled by mulberry32's `>>> 0`); NaN `amplitude` → default; negative amplitude clamped to 0; block-specific: `levels ∉ {2,4} → 2`, `order ∉ {2,4} → 2` (PSK) / `∉ {4,16} → 4` (QAM), `spacing ≤ 0`/NaN → 2000. All match the AGENTS.md contract.
- **Cross-block determinism:** ASK (levels=4), PSK (order=4), and QAM (order=4) at the same seed consume the identical `symbolStream(seed, count, 4)` sequence — recovered symbol streams are identical across all three pairwise comparisons.

#### Findings (area b)

**None.** No critical, major, minor, or nit findings. Every documented convention (unipolar ASK amplitudes, per-symbol PSK phase with no accumulation, CPFSK phase accumulation with the documented tone-application step, QAM √2-normalized natural-binary mapping) holds exactly, and all defensive fallbacks match the contract.

#### One clarification for the record (not a defect)

AGENTS.md says that at default FSK spacing (2000 Hz = 1 cycle/symbol at Fs=100 kHz) "the two conventions nearly coincide." Precisely: they differ by a **bounded constant offset**, not by zero. The block's documented convention — the step *into* sample i uses sample i's own tone (`fskSource.ts:39`), with sample 0 receiving no step — puts the phase at the start of symbol k at

`phi[k·spb] = (spb−1)·w₀ + Σ_{s=1}^{k−1} spb·w_s + w_k ≡ 99·w₀ + w_k (mod 2π)`

(since `spb·w_s = ±2π` exactly at integer cycles/symbol). The offset chord is at most `2·|sin(98w/2)| ≈ 0.126` — bounded and **non-accumulating** (verified: second-half max distance equals first-half; with the offset-corrected reference the block matches to < 1e-6). This does not affect the smoke suite: the continuity bound uses default params (where the offset is bounded) and the divergence check uses spacing 2500 (where drift dominates). Worth a one-line precision note in AGENTS.md at the next docs pass; no code change warranted.

---

### Coverage notes

- Files read in full: `src/engine/{types,digital,random,fft,windows,params,registry,evaluate}.ts`; `src/engine/blocks/{add,multiply,gain,lowpassFilter,fft,stft,ifft,delay,resampler,sineSource,squareSource,askSource,pskSource,fskSource,qamSource}.ts`.
- `scripts/smoke.ts` (479 checks) and `scripts/store-smoke.ts` (36 checks) already cover substantial ground in both areas; this review is an **independent re-derivation** (first principles + independent BigInt/float64 references), not a re-run of those suites. Both were re-run green at the end.
- Verification scripts remain at `/tmp/opencode/verify-a.ts` (40 checks) and `/tmp/opencode/verify-b.ts` (76 checks), outside the repo per the no-modification constraint. Diagnostics: `/tmp/opencode/debug1.ts`, `/tmp/opencode/debug-fsk.ts`.
- Minor observation outside the four requested nits: `signalSampleCount` (`types.ts:39`) has no production caller (only `scripts/smoke.ts:2825` and docs) — dead-code candidate, harmless.

### Verdict

**Areas (a) and (b): no critical, major, or minor defects.** Four nits (a1–a4), all bounded, UI-unreachable, and recommended purely for consistency/robustness. The AGENTS.md engine contract holds everywhere it was checked.


---

## Code review — part 2: areas (c), (d), (e)

Range: `86a67a2..HEAD` (36 files, +1197). Reviewer: opencode (local session).
Scope per `prompts/CODE_REVIEW_PROMPT.md`:
(c) analytic/noise/hilbert/random engine math, (d) the four plot components,
(e) FM/AM modulators. Areas (a), (b), (f) and the rest are covered elsewhere.

Severity scale per `CODE_REVIEW_2026-12-14.md`: critical / major / minor / nit.

### Verdict

**No critical, major, or minor defects introduced by this range.** Five nits and
one documentation nit are recorded below, plus two pre-existing issues that are
documented for completeness but were *not* introduced here (verified against the
base commit). All engine math in (c) and (e) was verified numerically against
first-principles references; all plot math in (d) was verified with pure-logic
replicas (no DOM harness available; e2e skipped per session gate).

### Method

- Baseline green: `npm run lint`, `npm run smoke` (479 checks), `npm run smoke:store` (36 checks).
- Three scratch scripts under `/tmp/opencode`, run with `npx -y tsx` from the repo root,
  importing repo modules by absolute path (blocks registered via `src/engine/blocks/index`):
  - `verify-engine.ts` — areas (c)+(e): **66/66 passed** after triaging 3 initial failures
    as test bugs (see "Triaged test bugs" below).
  - `verify-kernel-fm.ts` — Hilbert kernel frequency response + FM convention diagnostics: **9/9**.
  - `verify-plotlogic.ts` — area (d): replicas of `clampedView`, `yRangeOf`, `drawStride`,
    `binRuns`, `binForFreq`/`rowBin`/`binsInView`, constellation stride, waterfall zero-span:
    **40/40**.
- f32 rule applied: `Float32Array` samples compared against `Math.fround(literal)` where
  relevant; engine outputs are f32, references are f64 — tolerances set per measurement.
- Every own-test failure triaged as test bug vs engine defect before being reported.
  Three initial `verify-engine.ts` failures and one `verify-plotlogic.ts` failure were
  all test bugs (details in "Triaged test bugs").
- Diff scope re-checked with `git diff 86a67a2..HEAD --stat` and per-file diffs for all
  four plot components; base-commit versions pulled with `git show 86a67a2:...` to
  separate new code from pre-existing behavior.

### Findings

#### Nits (introduced by this range)

**N1 — `TimePlot.yRangeOf` unconditionally includes the imaginary component**
`src/components/TimePlot.tsx:46,49-50`
The diff changed `yRangeOf` from `n = samples.length` scanning `samples[i]` (correct for
the old real-only layout at 86a67a2, verified: `sineSource` allocated `Float32Array(n)`)
to `n = samples.length >> 1` scanning both `samples[i*2]` and `samples[i*2+1]` — the
correct adaptation to the interleaved layout introduced by `00870e2`. Including the
imaginary component is *required* for complex signals. For **real** signals the imag
component is exactly zero by contract, so autoscale Y is always dragged toward 0.
Measured: no current block produces a one-sided real signal (AM default is bipolar
±1.79 with imag 0 inside the range — no-op; square/noise/AM symmetric; ASK real part
touches 0), so there is **no visible impact today**. Latent only: a synthetic all-positive
real signal (5 + 0.1·sin) autoscales to [−0.61, 5.71] instead of [4.88, 5.12] — 3.2% of
canvas height used, spurious zero line. If a DC-offset-capable block is ever added, gate
the imag scan on `signal.complex === true` (the flag is trusted per contract).

**N2 — `phaseNoise` discards the second Box-Muller output per sample**
`src/engine/blocks/phaseNoise.ts:47,67` (`gaussPair(rand)[0]`)
`noiseSource` (`src/engine/blocks/noiseSource.ts:29-32`) and `awgn` use both members of
each Box-Muller pair (one per sample); `phaseNoise` consumes a pair per sample but keeps
only `[0]`. Harmless (deterministic, seeded, no parity requirement — only `awgn`-real must
match `noiseSource`, and it does, bit-identically, verified), but the PRNG consumption
pattern is inconsistent across the noise family. Efficiency/consistency observation only.

**N3 — `fmModulator` does not clamp `deviation` to ≥ 0**
`src/engine/blocks/fmModulator.ts:50` (`const kf = num(params, 'deviation', 5000)`)
Contract-compliant (`num()` falls back to default on NaN only; the knob UI has min 0), but
an imported doc can carry a negative deviation → inverted phase integral. Precedent for
clamping exists in the same family: `noiseSource.ts:23` and `awgn` do
`Math.max(0, num(params, 'sigma', ...))`. Suggest `Math.max(0, ...)` for consistency.
Harmless either way (sign flip = inverted modulation).

**N4 — `analyticSignal` sets `complex: true` on real `n < 2` passthrough**
`src/engine/blocks/analyticSignal.ts:29` (passthrough branch) vs `:44` (main path)
The `n < 2` short-circuit returns the input copy with `complex: true` even when the input
is real. Contract says the flag marks complex payloads; a real signal with the flag set
renders a flat-zero Q trace + I/Q legend (contract-sanctioned behavior, so visible but
misleading). Unreachable in practice for real inputs shorter than 2 samples except via
degenerate imports. Defensive-code observation; consider preserving `input.complex`
instead of forcing `true` (as `phaseNoise`'s passthrough does, `phaseNoise.ts:30`).

**N5 — `ConstellationPlot` scales I and Q independently**
`src/components/ConstellationPlot.tsx:36-68` (`iqRangeOf`)
I and Q ranges are computed and padded (10%) independently, so a circular constellation
(QPSK) renders as an ellipse whenever the plot aspect ratio is not 1:1. Cosmetic by
design for a scatter plot; noted for completeness. Also: padding is 10% here vs 12% in
`TimePlot.yRangeOf` — trivial inconsistency.

#### Documentation nit

**D1 — AGENTS.md `analyticSignal` section lacks the near-DC accuracy caveat**
The section asserts "a tone's FFT energy lands in the positive-frequency half" without
the caveat the `phaseNoise` section carries ("accuracy degrades near DC/Nyquist where the
63-tap Hilbert estimate is weak"). Measured at default Fs = 100 kHz: the kernel is
mid-band accurate (|H(ω=0.628, 10 kHz)| = 1.0004, phase err ≈ 0) but at the default 1 kHz
tone (ω = 0.0628) |H| = 0.5717 — the Hann main lobe (≈ 4π/62 ≈ 0.203 rad/sample) has not
decayed. Consequence: 1 kHz analytic signal quadrature deviates up to ~0.43 in the
interior and FFT negative-bin leakage is ~27% of positive (−11.6 dB). The block itself is
correct (documented 63-tap approximation); only the doc sentence overstates. Suggest
adding the near-DC/Nyquist caveat or a frequency range qualifier.

#### Pre-existing (documented, NOT introduced by this range)

**P1 — Manual mode without frozen Y: X-wheel rescales Y**
`src/components/TimePlot.tsx:285`, `src/components/FrequencyPlot.tsx:279`
(`...frozenY(view)` spreads `{}` when the persisted view has no `yMin`/`yMax`). Reachable
only by importing an old-format doc (`auto: false`, `view {start, end}` without Y bounds —
`parseDoc` accepts views without Y bounds); in that state an X-wheel zoom leaves Y
recomputing from the new window, contradicting the Y-freeze contract wording ("pan/wheel
then control X only"). Verified pre-existing: the `...frozenY(view)` lines are context
(unchanged) in both diffs; TimePlot's was already at old line 221 at 86a67a2. Unreachable
via normal UI (disabling autoscale captures Y; re-enabling sets `view: null`).

**P2 — `WaterfallPlot` zero-span time view → NaN tick coordinates**
`src/components/WaterfallPlot.tsx:82-83`: imported view with `start ≥ tMax` gives
`t0 = t1 = tMax`; tick x coords become NaN/Inf (canvas no-op, ticks silently missing;
no crash). Verified pre-existing (context lines in the diff) and unreachable via UI
gestures, which always keep span ≥ tMax/500 (verified numerically).

#### Triaged test bugs (not engine defects, recorded for the audit trail)

1. `verify-engine.ts` analyticSignal interior convention check initially used the default
   1 kHz tone with a tight tolerance → failed because of the kernel's near-DC response
   (N1/D1 measurement above, not a block defect). Fixed by testing at 10 kHz
   (re err 8.2e-9, im err 3.6e-4) and downgrading the FFT check to the directional claim
   the docs actually make (pos > neg; measured neg/pos = 0.274 at 1 kHz).
2. `verify-engine.ts` FM dev-0 complex-carrier check compared the block output against
   the `analyticSignal` block's output → both carry the same kernel limitation, so the
   comparison measured the kernel, not FM. Rewritten against the exact analytic reference
   `(sin θ, −cos θ)`: re err 2.9e-8, im err 2.9e-8 in the interior; bounded comparison
   against the block output (im diff 0.4282 < 0.5) kept as a convention check.
3. `verify-plotlogic.ts` drawStride endpoint test assumed `i1` is never a stride
   multiple; for `i1 = 1000, ds = 5` the loop lands exactly on `i1` and the explicit
   `lineTo(i1)` (TimePlot.tsx:202) is a harmless duplicate. Test fixed (i1 = 1001 case
   proves the explicit endpoint is needed when `i1` is not a multiple).
4. `verify-plotlogic.ts` "AM default signal is all-positive" was a wrong premise — AM is
   a bipolar carrier with a positive envelope (measured real range ±1.790). This killed
   the initially-drafted "minor" yRangeOf finding (see N1): the imag=0 drag has no
   visible impact on any currently reachable signal.

### Area (c) — analytic / noise / hilbert / random: no defects found

Verified numerically (`verify-engine.ts`, `verify-kernel-fm.ts`):

- **Kernel** (`src/engine/hilbert.ts:4-15`): 63-tap Hann-windowed discrete Hilbert
  kernel; even taps bitwise 0; Σh = 1.76e-16; antisymmetry holds to f64 rounding
  (max dev 2.08e-17); frequency response |H| = 1.0004 at ω = 0.628 (10 kHz @ 100 kHz),
  0.5717 at ω = 0.0628 (1 kHz) — the transition-band behavior behind N1/D1, documented.
- **Correlation form = −H**: `hilbertTransform` (hilbert.ts:19-33) computes the
  correlation-style transform, yielding −H(x) (cos → −sin, err 4.5e-3 at 10 kHz);
  `analyticSignal.ts:42` negates (`-hx[i]`) so the output is the textbook +H analytic
  signal: A·cos θ → A·e^{jθ} (interior re err 8.2e-9 at 10 kHz). `phaseNoise` consumes
  the raw kernel, preserving the documented legacy e^{−jφ} rotation direction — verified
  against an explicit negative-rotation reference.
- **DC passthrough**: mean excluded from the Hilbert input and added back in both
  `analyticSignal` (analyticSignal.ts:33-37) and `phaseNoise` — pure DC passes through
  exactly (imag exactly zero) in both blocks, real and complex paths.
- **PRNG** (`src/engine/random.ts`): mulberry32 + Box-Muller (u1 floored at 1e-12);
  `awgn` (σ = 0.3, seed 1) on zero input is **bit-identical** to `noiseSource(0.3, seed 1)`
  (the AGENTS invariant); real-input imag exactly 0 and flag absent; noise mean −0.0021 /
  std 0.3035 at σ = 0.3; complex input noises both components independently (measured
  im max 1.137), flag propagated; σ = 0 short-circuits to exact passthrough (bitwise);
  different seeds give different streams; odd sample counts do not crash.
- **`phaseNoise`**: Wiener walk φ[0] = 0 (first sample untouched), σ in degrees→radians,
  complex path rotates directly (no Hilbert), real path rotates the analytic signal and
  takes the real part (byte-identical to pre-refactor behavior); σ = 0 and n < 2
  passthrough; complex passthrough preserves `input.complex` (phaseNoise.ts:30).

### Area (d) — plot components: no defects introduced

Verified with pure-logic replicas (`verify-plotlogic.ts`, 40/40) plus full diff review of
all four components against 86a67a2:

- **`clampedView`** (TimePlot.tsx:22-26, FrequencyPlot.tsx:22-26): null/inverted/
  out-of-range/zero-span views all clamp correctly; min span = extent/500 enforced.
- **TimePlot drawStride** (TimePlot.tsx:180,192-204): swept all (pw, span) combinations —
  the final sample is always covered (loop end or explicit `lineTo(i1)` at :202); no
  missed-last-point bug. The `hasImag` fallback scan (:182-185) is dead code for contract-
  obeying real inputs (imag exactly 0) — cheap defensive insurance, no impact.
- **FrequencyPlot `binRuns`** (FrequencyPlot.tsx:48-72): full complex band → 2 runs,
  n+1 points with the Nyquist bin legitimately at both ±Fs/2 edges (fftshifted band
  semantics, not a duplicate-draw bug); negative-only, DC-straddling, positive-only, and
  real-clamped views all correct; x-coordinates monotonic in drawing order across the
  negative→positive run boundary (no gap: neg run tops out at −bw, adjacent to DC).
- **WaterfallPlot `binForFreq`/`rowBin`/`binsInView`** (WaterfallPlot.tsx:116-134):
  −0.4bw → bin 0 (JS `round(-0.4) = -0`, no wrap), −0.5bw → bin 0 (ties-to-even/-0),
  −0.6bw → bin n−1; ±Fs/2 → bin half at both ends; row sweep crosses DC continuously;
  decimation (rows < binsInView, ph cap) is by design — `rowBin` is linear in r so the
  sweep always spans [f0, f1] regardless of row count; full complex band binsInView =
  n+1 (Nyquist twice, consistent with FrequencyPlot); real full band = half+1.
- **Whole-spectrogram color calibration** (WaterfallPlot.tsx:142-155): `fullMaxRef`
  memoized on spectrogram object identity → view-independent color scale (the prior
  review's fix, confirmed present); `hasEnergy` guard (:152,164) prevents NaN palette
  indices on all-zero spectrograms.
- **Wheel/pan anchors**: TimePlot/FrequencyPlot X-wheel anchor math and pan clamps
  (complex-aware `freqBand`, `Math.max(fMin, fMax - span)` guards) correct in all four
  plots; WaterfallPlot freq-wheel anchor `f0 + (1−fy)·span` correct; autoscale-disable
  captures the current Y range; autoscale re-enable clears `view` entirely.
- **ConstellationPlot stride** (ConstellationPlot.tsx:185): point budget ~4000 respected
  for n ∈ {2 … 100000} (stride 25 at n = 100000 → exactly 4000 points).
- Diff content confirmed: all four components' changes in this range are complex-band
  support (fftshifted band, flag-trusted I/Q, `isComplex*` helpers), signed frequency
  formatting, `clampedView` hardening, and the waterfall calibration/hasEnergy fixes.
  No regressions to real-signal rendering paths identified.

### Area (e) — FM / AM modulators: no defects found

Verified numerically (`verify-engine.ts`, `verify-kernel-fm.ts`; cross-checked against
`scripts/smoke.ts` assertions):

- **FM tone estimation** (`fmModulator.ts:6-27`): zero-crossing count includes the final
  interval (n−1, n) via periodic extension (prior review §3.1 fix, confirmed at :19-21);
  amplitude √2·RMS of the real part (§3.2, :11); two-sample atan2 phase solve with n < 2
  guard (§3.3, :12,24-26); integer-cycle carriers exact at all phases (smoke 360-phase
  sweep), non-integer-cycle error bounded ±Fs/n Hz.
- **FM complex path**: deviation 0 with an analytic carrier reproduces the exact analytic
  reference `A·e^{j(ψ−π/2)}` to 2.9e-8 (real and imag) in the interior; real part matches
  the real path; bounded agreement with the `analyticSignal` block output (0.4282, kernel
  limitation, not FM); degenerate atan2 at Nyquist carrier accepted (documented).
- **FM message integral**: trapezoidal on the real part; output length = shorter input,
  rate follows carrier; complex flag iff carrier complex; real inputs bit-identical to
  pre-refactor behavior (smoke).
- **AM** (`amModulator.ts`): three modes verified closed-form against `scripts/smoke.ts`
  references — default unnormalized `A_c·(1 + μ·m)` (message amplitude scales depth, μ > 1
  deliberately overmodulates via the 0–1.5 knob), `peakNormalize` (`/peak(m)` via
  `Math.hypot`, :35-42), `suppressedCarrier` DSB-SC (`carrier·(μ·m/norm)`, carrier term
  dropped). Peak normalization makes the message amplitude a no-op, as documented.

### Verification artifacts

- `/tmp/opencode/verify-engine.ts` — 66/66 (areas c + e)
- `/tmp/opencode/verify-kernel-fm.ts` — 9/9 (kernel response, FM conventions)
- `/tmp/opencode/verify-plotlogic.ts` — 40/40 (area d)
- All three re-runnable with `npx -y tsx <path>` from the repo root.


---

## Code review — areas (f) persistence/settings sanitization & (g) test-suite correctness

Project: `web-rf-sim` · Range: `86a67a2..HEAD` (HEAD `c6760dd`) · Date: 2026-12-19
Severity scale per `CODE_REVIEW_2026-12-14.md`: critical / major / minor / nit.

### Method

- No repo files modified. All dynamic evidence produced via scratch scripts in `/tmp/opencode/`
  run with `npx -y tsx` against absolute-path imports of repo modules:
  `f-persistence.ts`, `f-hann-fm.ts`, `f-fm-bound.ts`, `f-plot-degenerate.ts`, `f-dup-dangle.ts`.
- Baseline re-run: `npm run lint` clean (oxlint); `npm run smoke` = 479 checks pass;
  `npm run smoke:store` = 36 checks pass.
- Playwright **not** run (session gate: local model → skip `npm run test:e2e`);
  `tests/e2e.spec.ts` (628 lines, 7 tests) reviewed statically.
- Expected behavior derived from first principles (engine contract in AGENTS.md, prior review
  items 1.1 / 3.1 / 6.x / 7.1 / 8.x), then verified numerically. Own scratch-test failures were
  triaged as test-vs-engine before being recorded.
- Test-only block types (`markA`, `markB`, `bin`, `doubleRate`, `halfRate`, `thrower*`) are
  registered inside `scripts/smoke.ts` and are absent from the real registry — all scratch tests
  import `src/engine/blocks` first and use real port keys (`add`: `a`/`b`→`signal`; `gain`: `in`→`signal`).

### Area (f) — persistence / settings sanitization / post-review regression fixes

#### Findings

**F-1 · minor — `parseDoc` still accepts duplicate node ids, unknown block types, dangling edges,
and untyped handles (review item 6.2 remains unfixed).**
`src/state/persistence.ts` `isValidNode` (`:67+`) checks shape only. Evidence
(`/tmp/opencode/f-persistence.ts`, `/tmp/opencode/f-dup-dangle.ts`): all three malformed classes
survive `parseDoc` and load. `scripts/smoke.ts:1026-1027` *pins* dangling-edge survival, so this is
the current tested contract rather than an oversight — but the review item asked for rejection.
Runtime impact is graceful, which is why this is minor not major:
- duplicate ids: `evaluate.ts:14-15` builds `byId` last-wins — deterministic, no crash (verified empirically);
- dangling edges: `evaluate.ts:24` skips edges whose source or target is missing, silently;
- unknown blockType: `evaluate.ts:55-57` per-node error + `BlockNode.tsx:88-90` renders a
  `block-unknown` placeholder ("Unknown block: …") — no crash;
- untyped/mismatched handles: `evaluate.ts:62-65` — see F-2.
Uncertainty (stated precisely, per brief): React Flow's **main** edge-render path for an edge whose
endpoint node is absent could not be confirmed from the minified bundle
(`node_modules/@xyflow/react/dist/index.js`); the minimap path verifiably filters missing-endpoint
edges. Browser verification was out of scope (no Playwright this session).
Suggested fix: in `parseDoc`, drop nodes with duplicate ids (keep first or last — document choice),
drop edges whose endpoints are not in the node set, and either drop or error unknown blockTypes.
If leniency is the deliberate product choice, update review item 6.2 and the AGENTS persistence
paragraph to say so explicitly.

**F-2 · nit — crafted import can inject an `undefined`-valued input key.**
`evaluate.ts:62` skips edges with falsy `targetHandle`, but an edge with a *non-matching*
`sourceHandle` still writes `inputs[targetHandle] = upstream?.[port]` → key present, value
`undefined` (`evaluate.ts:65`). Only reachable via crafted import (`isValidConnection`/`onConnect`
never produce it). Harmless in practice: grep confirms no block in `src/engine/blocks/` uses
`in inputs`, `hasOwnProperty`, or `Object.keys(inputs)` — every guard is truthiness, so an
undefined-valued key is indistinguishable from a missing one. Fix (optional): validate handle
types in `parseDoc`, or skip the write when `upstream[port] === undefined`.

**F-3 · nit — Toolbar Fs/duration inputs keep a stale draft across undo/reset/import.**
`src/components/Toolbar.tsx:356-373` (Fs) and `:375+` (duration): `value={draft ?? settings.*}`,
`onChange` stores a draft, `onBlur`/Enter commit via `commitFs`/`commitDuration`. The draft-sync
effect (`:165-171`) deliberately does not clear the draft while the input is focused — so if the
user focuses the Fs field, then triggers undo/Reset/Import (which change `settings`), the field
still shows the stale draft and blur/Enter re-commits it. Validation on commit (`commitFs`)
rejects out-of-range/non-finite values by reverting, and `setSettings` re-clamps via
`clampSettings` (`store.ts:~433`), so no bad state can reach the engine — only a confusing UI
value. Suggested fix: clear the draft in the sync effect when `settings.sampleRate`/`duration`
changes underneath (or on undo/reset/import actions).

**F-4 · minor (residual, NOT a regression) — degenerate zero-span plot view renders a blank plot.**
When the data extent shrinks below a saved `view.start` (e.g. signal shortened after an edit while
a manual view is persisted), `clampedView` in the four plot components (`TimePlot.tsx`,
`FrequencyPlot.tsx`, `WaterfallPlot.tsx:25`, `ConstellationPlot.tsx:17`) yields `start >= end` →
zero-width window → blank canvas and drag-pan is a no-op (span 0). Wheel zoom and the autoscale
toggle recover. Verified in `/tmp/opencode/f-plot-degenerate.ts`. The pre-fix code also rendered
blank in this state, so the 8.2/8.3 sanitization did not regress this — it is a residual edge case.
Suggested fix: clamp `start` to `extent * (1 - 1/500)` (or similar) when `start >= extent`, so the
view always retains a sliver of visible data instead of going blank.

**F-5 · nit — smoke does not assert the viewport upper zoom bound or non-finite viewport x.**
`sanitizeViewport` was only exercised by scratch (`f-persistence.ts`: zoom 12 clamped, zoom 0 and
non-finite rejected). `scripts/smoke.ts` persistence section covers zoom lower bound and plot
states but not these two cases. Low risk (the function is small and the other bounds are pinned),
but the scratch evidence should be folded into the suite.

#### Verified — no defects found (area f)

1. **`clampSettings`** (`persistence.ts:44-57`): bounds 2 kHz–1 MHz × 1 ms–10 s, NaN-safe,
   clamp-not-reject. Applied at every trust boundary: `parseDoc` (imports + localStorage
   hydration) and `setSettings`. Crafted-import OOM path closed — verified numerically
   (`f-persistence.ts`): `1e400` → `Infinity` is rejected by `isFiniteNumber` (`:63-65`) before
   allocation; a 1e9-duration doc is clamped to 10 s. No remaining path reaches the engine with
   unbounded Fs·duration.
2. **Toolbar constant drift**: `Toolbar.tsx:6` imports `MIN/MAX_SAMPLE_RATE`, `MIN/MAX_DURATION`
   from `persistence.ts` — single source of truth; UI limits and store clamp cannot diverge.
   `commitFs`/`commitDuration` validate finite + in-range, silently revert otherwise, and are
   idempotent under double-commit (blur after Enter).
3. **Hann n=2 zero-sum guard** (review 1.1; `windows.ts:33`, `fft.ts`, `stft.ts`): `n < 3`
   skips windowing → rectangular fallback; symmetric Hann at n=2 would sum to zero (division by
   zero coherent gain). Smoke `:890-970` is thorough (undefined fallback both windows, hann n=3 =
   [0,3,0], coherent gain = 1 at 256/1024, end-to-end fft/stft bit-identical to rectangular).
   Scratch `f-hann-fm.ts` passes. No defect.
4. **FM tone estimation** (review 3.1; `fmModulator.ts:6-27`): documented bound
   |f_est − f| ≤ Fs/n holds numerically — worst measured error 47 Hz < 50 Hz at default
   Fs=100 kHz / 20 ms (`f-fm-bound.ts`). Integer-cycle carriers exact (0.0 Hz error). Phase
   deviations at 250 Hz / 49950 Hz are float32/conditioning artifacts of the two-sample atan2
   solve, not engine bugs (triaged per brief). n<2 guard NaN-free; smoke `:1244-1430` covers
   dev-0 carrier reproduction (1e-6), closed form (1e-3), 360-phase sweep (tol 1e-5), non-bin
   1005 Hz correlation, degenerate inputs. No defect.
5. **Plot-view sanitization** (`sanitizePlot`): inverted/non-finite Y pairs dropped; whole `view`
   dropped when `start >= end` or bounds non-finite; old docs without `plot` load unchanged.
   Verified (`f-persistence.ts`). No defect.
6. **Viewport sanitization**: zoom clamped, non-finite zoom rejected, `zoom > 10` clamped
   (scratch-verified; smoke gap noted as F-5). App.tsx interaction bounds `minZoom={0.15}
   maxZoom={2.5}` (`App.tsx:155-156`) are consistent. No defect.
7. **`loadGraph`** (`store.ts:474-476`): `withHistory({...applyDoc(doc), viewport: doc.viewport ??
   get().viewport})` — one undoable step; imported viewport optional and applied explicitly;
   snapshots omit viewport so pan/zoom never creates history steps. Matches AGENTS contract.
8. **Unknown blockType rendering**: graceful placeholder (`BlockNode.tsx:88-90`) + engine error —
   import of a doc with an unknown type degrades cleanly (see F-1 for the parseDoc leniency itself).
9. **`maxIdCounter`** restore on hydration: verified no id collisions after import
   (`f-persistence.ts`).

### Area (g) — test-suite correctness

#### Findings

**G-1 · nit — tautological check in store-smoke.**
`scripts/store-smoke.ts:59` `check('coalesced name is committed', s().canUndo)` — `canUndo` is
already true from the point-action `setParam` at `:51`, so the check cannot fail even if coalescing
is completely broken. The real assertion is the next line (`:61`, undo → `name === undefined`).
Fix: assert something discriminating (e.g. exactly one history step was added across both fills,
or that the flushed snapshot carries the second name).

**G-2 · nit — overstated check label in smoke.**
`scripts/smoke.ts:483` is labeled along the lines of "injects no undefined-keyed inputs" for the
duplicate-target-handle case, but the test only proves **last-wins overwrite**: with two edges into
one handle the second wins. A ghost edge *alone* (no duplicate) would leave `{a: undefined}` —
proven in scratch. The assertion is valid for what it tests; the label overstates the guarantee.
Fix: reword the label, or add a ghost-edge-only case asserting the undefined-valued key behavior
is benign (ties to F-2).

**G-3 · minor — chord-key coverage gap: `awgn` and `phaseNoise`.**
Every registered block's chord `key` is asserted except these two: `smoke.ts:2659-2680` covers 20
blocks via `expectedKeys`, plus `stft` (`:2712`), `waterfallGraph` (`:2713`),
`constellationGraph` (`:2781`), and per-source checks for ask/psk/fsk/qam (`:1794`, `:1954`,
`:2094`, `:2302`). `awgn` (`c a`) and `phaseNoise` (`c p`) only get registration + param checks
(`:1682-1724`). A key typo or reassignment on either would silently break the documented chords
until a user hit it. Fix: add `check("awgn chord key is 'a'", getBlock('awgn')?.key === 'a')` and
the phaseNoise equivalent (or extend `expectedKeys`).

**G-4 · nit — AGENTS.md expansion-policy note is stale.**
AGENTS says "`m o` OFDM remains planned follow-up work (analog FM would take `m m`)", but
`fmModulator` (the analog FM block) is shipped and already holds key `'m'` — asserted at
`smoke.ts:2663`. The AGENTS contract requires every statement to stay true; the parenthetical
should be corrected (e.g. "`m m` taken by shipped `fmModulator`; OFDM planned as `m o`").

**G-5 · nit — smoke's store section runs against the real store with no storage mock.**
`smoke.ts:1155-1164` exercises `resetGraph`/`setSettings` clamping through the live store. In
Node there is no `localStorage`, so `writeDoc`'s try/catch swallows the ReferenceError — safe
today, and ordering is fine (runs after engine sections, before the pure-history section). But in
any environment that defines `localStorage` (future Node flag, browser-like runner) autosave would
write to it, and the section is order-dependent. Fix: import `scripts/storage-mock.ts` first here
too (store-smoke already does, correctly — see no-defect #2), or note the assumption.

**G-6 · nit — FM amplitude estimator never exercised at non-unit amplitude.**
The FM smoke section (`:1244-1430`) uses the default amplitude-1 carrier throughout, so the
√2·RMS amplitude estimate (`fmModulator.ts:11`) is only pinned at one scale. Both the RMS
estimate and the atan2 phase solve are scale-invariant, so risk is low — but a single
amplitude-0.3 closed-form check would close the matrix (every other digital/utility block has an
amplitude NaN/negative fallback check).

**E2E-1 · minor — constellation plot has zero e2e coverage.**
`ConstellationPlot.tsx` (+278 lines this range) is the newest and most gesture-heavy component
(drag pan + wheel zoom in manual mode, ~4000-point stride budget, I/Q autoscale). Smoke covers
its engine side (registration, no-params, missing input, domain mismatch — `smoke.ts:2780-2815`),
but no e2e test touches it: no pixel check, no gesture test, no autoscale-capture test — unlike
waterfall, which has three dedicated tests. Suggested: one e2e test seeding a QAM→constellation
doc, asserting canvas pixels are non-blank, autoscale-off captures the I/Q range, and one drag
gesture commits exactly one undo step (mirroring the waterfall test-4 pattern).

**E2E-2 · nit — brittle magic constants in waterfall pixel tests.**
Test 5 duplicates WaterfallPlot's layout constants inside the test
(`pw 542, ph 242, mLeft 46, mTop 12` — `e2e.spec.ts:351-354`) and test 2 hardcodes pixel
coordinates `[317,249]`/`[317,133]` (`:170-171`). Any plot-layout change silently shifts the
sampled pixels. Mitigating factor: both tests are anchored by a bright-pixel baseline
(`sums![0] > 150`, `sum(toneBase) > 150`), so layout drift fails loudly instead of passing
vacuously — but the failure message would be confusing. Consider exporting the layout constants
or deriving sample points from the canvas bounding box.

**E2E-3 · nit — fixed waits and sensitivity coupling.**
`await page.waitForTimeout(300)` after fitView (`e2e.spec.ts:135`, `:190`) is a fixed wait for a
variable-duration animation — generous but flake-prone under load; `expect.poll` on the resulting
bounding boxes would be more robust. Test 6 asserts the knob lands on exactly `'50k'` after a
120 px drag (`:477`) — this intentionally pins the clamp-at-max behavior but couples the test to
Knob drag sensitivity; a sensitivity change breaks it for the wrong reason.

#### Verified — no defects found (area g)

1. **No tautological or always-true checks**: `grep 'check([^,]*, true)'` → zero hits in both
   smoke suites. Every check has a discriminating predicate.
2. **`storage-mock.ts` integration is correct**: installed on `globalThis` before the store
   module loads (`store-smoke.ts:2` precedes `:4`), so hydration + autosave hit the Map-backed
   stub. The "no autosave write at 150 ms" assertion is only meaningful because the store
   reschedules a single debounce timer — verified the store does so. `process.exit()` prevents
   timer leaks. `storedDoc()` parses unguarded, acceptable in a test helper.
3. **History cap/eviction arithmetic in smoke is exact**: 60 pushes at `HISTORY_LIMIT = 50` →
   `past[0] === 'n9'` (d0 + n0..n8 evicted) and `undo → 'n58'` — recomputed by hand and correct
   (`smoke.ts:3353-3390`). No-op commit skipped via identity (`=== h1`), redo cleared on branch,
   all pinned.
4. **Digital-source sections are rigorous**: closed-form references are independently reconstructed
   per block and compared with exact `sameBuf` equality (ASK levels 2/4, PSK orders 2/4 incl.
   spb=67 non-integer case, FSK CPFSK incl. the spacing-2500 divergence check that pins the
   phase-accumulation convention with complex distance > 0.5, QAM orders 4/16 incl. envelope
   bound two-sided `max|y| <= amp && > 0.5*amp`). Full fallback matrix per block (NaN/non-integer
   seed, bitRate 0/NaN, invalid levels/order/spacing, NaN/negative amplitude), tiny-buffer n=1/n=2
   guards, determinism + seed-divergence, complex-flag and zero-imag conventions, spb clamp at
   Fs=2 kHz / 50 kbit. No wrong-tolerance or vacuous assertions found.
5. **Cross-block PRNG invariant pinned**: `awgn(seed 1) on zeros == noiseSource(seed 1)`
   sample-wise (`smoke.ts` complex-engine section) — the AGENTS bit-identity claim is tested,
   not just documented.
6. **Complex-engine sections**: exact complex-multiply/add closed forms, bitwise componentwise
   lowpass equality, DC-exact phaseNoise (mean excluded, `dcDev === 0`), analytic-signal textbook
   sign (imag ≈ −cos for sin input, tol 0.1) and one-sided dominance (`posPeak > 10·negPeak`),
   fft→ifft exact round-trip, known kernel caveats asserted as bounds rather than false precision
   (low-tone envelope `< 0.9`, mid-tone `~1 ± 0.01`).
7. **Evaluate-robustness section is strong** (`smoke.ts:464-591`): ghost edges, duplicate-target
   last-wins in both orderings, exception containment (Error and non-Error throwers), unknown
   block type, purity, determinism, defaultParams isolation.
8. **Persistence section is thorough** (`smoke.ts:989-1242`): plot states, Y-freeze, inverted and
   non-finite views, viewport, export/import round-trip, `writeDoc` quota errors, settings
   clamping through the live store (`:1155-1164`). Note: `:1026-1027` deliberately cements
   dangling-edge survival — the suite pins the current lenient contract (see F-1).
9. **E2E helper design eliminates the known races**: `pollDoc` (`expect.poll`, 5 s) waits for
   autosave persistence before every doc assertion; `menuName()` regex tolerates the
   space-inserted accessible names of chorded menu items (PLAYWRIGHT.md trap); `blur()` clicks
   `.toolbar-hint` before Ctrl+Z so native text-field undo cannot fire; `dragConnect` waits for
   `port-valid` before mouse-up; `freshApp` (goto → removeItem → reload) leaves no stale-storage
   race; `addInitScript` seeds with a literal doc (no module-scope trap); `page.on('dialog')`
   accepts the Reset confirm.
10. **E2E selectors match component reality**: node `data-id` prefixes match the store's
    `<type>-<n>` scheme; textbox accessible names are the `placeholder={def.label}` on name
    inputs (`BlockNode.tsx:112`); `.block-cat` is not `nodrag`, so `dragNode` anchoring works;
    `.react-flow__edge` counts (3 default → 4 → 5) match the default graph's 3 edges;
    storage key + `version: 1` match `persistence.ts`; `T_MAX = 27·64/100000` correctly covers
    frame starts only (AGENTS: last frame's span not added).
11. **E2E undo/redo coverage is exact**: test 4 walks three gestures back and forth with strict
    float comparisons that are safe because view values round-trip JSON doubles exactly
    (0 / T_MAX / F_MAX / 1.25 / 1.5625 factors recomputed and correct); test 6 pins one-step knob
    and node-drag gestures, 400 ms name and Fs coalescing (two fills/Enters → one undo), and
    settings persistence; test 7 pins undo/redo disabled states in both directions, Reset
    undoability (default doc = 4 nodes: carrier + message + AM + time graph — count verified),
    Import undoability as a single step including settings (48000 → 100000), and the
    import-failed toast for malformed JSON.

### Summary

| ID    | Severity | Area | One-line                                                              |
| ----- | -------- | ---- | --------------------------------------------------------------------- |
| F-1   | minor    | f    | parseDoc accepts dup ids / unknown types / dangling edges (6.2 open)  |
| F-4   | minor    | f    | degenerate zero-span plot view → blank plot (residual, not regression)|
| G-3   | minor    | g    | awgn / phaseNoise chord keys never asserted                           |
| E2E-1 | minor    | g    | constellation plot has zero e2e coverage                              |
| F-2   | nit      | f    | crafted import can inject undefined-valued input key (harmless)       |
| F-3   | nit      | f    | Toolbar stale draft across undo/reset/import                          |
| F-5   | nit      | f    | smoke gaps: viewport zoom upper bound, non-finite x                   |
| G-1   | nit      | g    | tautological canUndo check (store-smoke:59)                           |
| G-2   | nit      | g    | overstated label (smoke:483)                                          |
| G-4   | nit      | g    | AGENTS stale "analog FM would take m m" (fmModulator holds 'm')       |
| G-5   | nit      | g    | smoke store section runs unmocked in Node                             |
| G-6   | nit      | g    | FM amplitude estimator never tested off-unit                          |
| E2E-2 | nit      | g    | duplicated layout constants / magic pixels in waterfall tests         |
| E2E-3 | nit      | g    | fixed 300 ms fitView wait; knob '50k' sensitivity coupling            |

No critical or major defects found in either area. The four minor items are the actionable set:
three are small test/parseDoc hardening changes; F-4 is a one-line clamp in the four plot
components' `clampedView`.


