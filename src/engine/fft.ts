export function fftInPlace(bins: Float32Array, sign: number): void {
  const n = bins.length >> 1;
  if (n < 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT size must be a power of two, got ${n}`);
  }

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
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

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const ang = (sign * 2 * Math.PI * k) / len;
        const wRe = Math.cos(ang);
        const wIm = Math.sin(ang);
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