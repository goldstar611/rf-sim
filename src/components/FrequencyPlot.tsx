import { useEffect, useRef } from 'react';
import type { Spectrum } from '../engine/types';

interface FrequencyPlotProps {
  spectrum?: Spectrum;
  width: number;
  height: number;
}

const MARGIN = { left: 46, right: 12, top: 12, bottom: 26 };
const MAX_SPAN_DB = 120;

function fmtFreq(v: number): string {
  if (v >= 1000) {
    const k = v / 1000;
    return `${k >= 100 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return v.toFixed(0);
}

export function FrequencyPlot({ spectrum, width, height }: FrequencyPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const pw = width - MARGIN.left - MARGIN.right;
  const ph = height - MARGIN.top - MARGIN.bottom;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = '#10151f';
    ctx.fillRect(MARGIN.left, MARGIN.top, pw, ph);

    if (!spectrum || spectrum.bins.length === 0) {
      ctx.fillStyle = '#8494ad';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('no spectrum — connect an FFT', width / 2, height / 2);
      return;
    }

    const n = spectrum.fftSize;
    const sr = spectrum.sampleRate;
    const lastBin = n >> 1;
    const binWidth = sr / n;

    const db = new Float32Array(lastBin + 1);
    let dMin = Infinity;
    let dMax = -Infinity;
    for (let k = 0; k <= lastBin; k++) {
      const re = spectrum.bins[k * 2];
      const im = spectrum.bins[k * 2 + 1];
      const mag = Math.sqrt(re * re + im * im) / n;
      const v = mag > 0 ? 20 * Math.log10(mag) : -300;
      db[k] = v;
      if (v < dMin) dMin = v;
      if (v > dMax) dMax = v;
    }
    if (!Number.isFinite(dMin) || !Number.isFinite(dMax)) {
      dMin = -100;
      dMax = 0;
    }

    let yMax = dMax;
    let yMin = Math.max(dMin, dMax - MAX_SPAN_DB);
    if (yMax - yMin < 1e-6) {
      yMin -= 3;
      yMax += 3;
    }
    const pad = (yMax - yMin) * 0.12;
    yMin -= pad;
    yMax += pad;

    const tx = (f: number) => MARGIN.left + (f / (sr / 2)) * pw;
    const ty = (v: number) => MARGIN.top + ((yMax - v) / (yMax - yMin)) * ph;

    ctx.lineWidth = 1;
    ctx.font = '10px system-ui, sans-serif';

    ctx.strokeStyle = '#1e2637';
    ctx.fillStyle = '#8494ad';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let t = 0; t <= 4; t++) {
      const v = yMin + ((yMax - yMin) * t) / 4;
      const y = ty(v);
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + pw, y);
      ctx.stroke();
      ctx.fillText(v.toFixed(0), MARGIN.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= 5; t++) {
      const f = ((sr / 2) * t) / 5;
      const x = tx(f);
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + ph);
      ctx.stroke();
      ctx.fillText(fmtFreq(f), x, MARGIN.top + ph + 6);
    }

    ctx.textAlign = 'center';
    ctx.fillText('frequency (Hz)', MARGIN.left + pw / 2, height - 13);
    ctx.textAlign = 'left';
    ctx.fillText('magnitude (dB)', MARGIN.left + 4, MARGIN.top + 3);

    ctx.save();
    ctx.beginPath();
    ctx.rect(MARGIN.left, MARGIN.top, pw, ph);
    ctx.clip();
    ctx.strokeStyle = '#38d6ee';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let k = 0; k <= lastBin; k++) {
      const x = tx(k * binWidth);
      const y = ty(db[k]);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#2a3448';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN.left + 0.5, MARGIN.top + 0.5, pw - 1, ph - 1);
  }, [spectrum, width, height, pw, ph]);

  return (
    <div className="plot-wrap">
      <canvas
        ref={canvasRef}
        className="plot-canvas nodrag nowheel"
        style={{ width, height }}
      />
    </div>
  );
}