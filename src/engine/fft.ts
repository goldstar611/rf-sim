interface FftStage {
  len: number;
  half: number;
  cos: Float64Array;
  sin: Float64Array;
}

interface FftPlan {
  rev: Uint32Array;
  stages: FftStage[];
}

const planCache = new Map<string, FftPlan>();

function getPlan(n: number, sign: number): FftPlan {
  const key = `${sign}:${n}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < levels; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = r;
  }
  const stages: FftStage[] = [];
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const cos = new Float64Array(half);
    const sin = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      const ang = (sign * 2 * Math.PI * k) / len;
      cos[k] = Math.cos(ang);
      sin[k] = Math.sin(ang);
    }
    stages.push({ len, half, cos, sin });
  }
  const plan: FftPlan = { rev, stages };
  planCache.set(key, plan);
  return plan;
}

export function fftInPlace(bins: Float32Array, sign: number): void {
  const n = bins.length >> 1;
  if (n < 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT size must be a power of two, got ${n}`);
  }

  const plan = getPlan(n, sign);
  for (let i = 0; i < n; i++) {
    const j = plan.rev[i];
    if (i < j) {
      const ai = i * 2;
      const bi = j * 2;
      const ar = bins[ai];
      const aim = bins[ai + 1];
      bins[ai] = bins[bi];
      bins[ai + 1] = bins[bi + 1];
      bins[bi] = ar;
      bins[bi + 1] = aim;
    }
  }

  for (const stage of plan.stages) {
    const { len, half, cos, sin } = stage;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wRe = cos[k];
        const wIm = sin[k];
        const a = (i + k) * 2;
        const b = (i + k + half) * 2;
        const br = bins[b];
        const bim = bins[b + 1];
        const tRe = wRe * br - wIm * bim;
        const tIm = wRe * bim + wIm * br;
        bins[b] = bins[a] - tRe;
        bins[b + 1] = bins[a + 1] - tIm;
        bins[a] += tRe;
        bins[a + 1] += tIm;
      }
    }
  }
}
