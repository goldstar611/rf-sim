export const HILBERT_TAPS = 63;
export const HILBERT_HALF = (HILBERT_TAPS - 1) / 2;

function buildKernel(): Float64Array {
  const h = new Float64Array(HILBERT_TAPS);
  for (let k = 0; k < HILBERT_TAPS; k++) {
    const t = k - HILBERT_HALF;
    if (t !== 0) {
      h[k] =
        ((1 - Math.cos(Math.PI * t)) / (Math.PI * t)) *
        (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (HILBERT_TAPS - 1)));
    }
  }
  return h;
}

export const HILBERT_KERNEL = buildKernel();

export function hilbertTransform(x: Float32Array, n: number): Float64Array {
  const hx = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k < HILBERT_TAPS; k++) {
      let j = i + k - HILBERT_HALF;
      if (j < 0) j = -j;
      if (j >= n) j = 2 * (n - 1) - j;
      if (j < 0) j = 0;
      if (j >= n) j = n - 1;
      acc += HILBERT_KERNEL[k] * x[j];
    }
    hx[i] = acc;
  }
  return hx;
}