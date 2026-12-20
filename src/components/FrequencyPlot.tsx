import { useEffect, useRef, useState } from 'react';
import type { Spectrum } from '../engine/types';
import { isComplexSpectrum } from '../engine/types';
import type { PersistedPlot } from '../state/persistence';
import { useRFStore } from '../state/store';

interface FrequencyPlotProps {
  spectrum?: Spectrum;
  width: number;
  height: number;
  state?: PersistedPlot;
  onChange: (state: PersistedPlot) => void;
}

const MARGIN = { left: 46, right: 12, top: 12, bottom: 26 };
const MAX_SPAN_DB = 120;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function clampedView(view: PersistedPlot['view'], fMin: number, fMax: number): { start: number; end: number } {
  const minSpan = (fMax - fMin) / 500;
  const start = clamp(view?.start ?? fMin, fMin, fMax - minSpan);
  const end = clamp(view?.end ?? fMax, start + minSpan, fMax);
  return { start, end };
}

function fmtFreq(v: number): string {
  const s = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1000) {
    const k = a / 1000;
    return `${s}${k >= 100 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${s}${a.toFixed(0)}`;
}

function freqBand(spectrum: Spectrum): { fMin: number; fMax: number } {
  return isComplexSpectrum(spectrum)
    ? { fMin: -spectrum.sampleRate / 2, fMax: spectrum.sampleRate / 2 }
    : { fMin: 0, fMax: spectrum.sampleRate / 2 };
}

function lastBinOf(spectrum: Spectrum): number {
  return isComplexSpectrum(spectrum) ? spectrum.fftSize - 1 : spectrum.fftSize >> 1;
}

function binRuns(
  spectrum: Spectrum,
  f0: number,
  f1: number,
  binWidth: number,
): [start: number, end: number, negative: boolean][] {
  const n = spectrum.fftSize;
  if (!isComplexSpectrum(spectrum)) {
    const lastBin = n >> 1;
    return [[clamp(Math.floor(f0 / binWidth), 0, lastBin), clamp(Math.ceil(f1 / binWidth), 0, lastBin), false]];
  }
  const half = n >> 1;
  const runs: [number, number, boolean][] = [];
  if (f0 < 0) {
    const a = clamp(n + Math.round(f0 / binWidth), half, n - 1);
    const b = f1 < 0 ? clamp(n + Math.round(f1 / binWidth), half, n - 1) : n - 1;
    runs.push([a, b, true]);
  }
  if (f1 >= 0) {
    const a = f0 >= 0 ? clamp(Math.round(f0 / binWidth), 0, half) : 0;
    const b = clamp(Math.floor(f1 / binWidth), 0, half);
    runs.push([a, b, false]);
  }
  return runs;
}

function dbRangeOf(spectrum: Spectrum, f0: number, f1: number): { yMin: number; yMax: number } {
  const n = spectrum.fftSize;
  const sr = spectrum.sampleRate;
  const lastBin = lastBinOf(spectrum);
  const binWidth = sr / n;
  const db = new Float32Array(lastBin + 1);
  for (let k = 0; k <= lastBin; k++) {
    const re = spectrum.bins[k * 2];
    const im = spectrum.bins[k * 2 + 1];
    const mag = Math.sqrt(re * re + im * im) / n;
    db[k] = mag > 0 ? 20 * Math.log10(mag) : -300;
  }
  let dMin = Infinity;
  let dMax = -Infinity;
  for (const [a, b] of binRuns(spectrum, f0, f1, binWidth)) {
    for (let k = a; k <= b; k++) {
      if (db[k] < dMin) dMin = db[k];
      if (db[k] > dMax) dMax = db[k];
    }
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
  return { yMin: yMin - pad, yMax: yMax + pad };
}

function frozenY(view: PersistedPlot['view']): { yMin?: number; yMax?: number } {
  return view && typeof view.yMin === 'number' && typeof view.yMax === 'number' && view.yMax > view.yMin
    ? { yMin: view.yMin, yMax: view.yMax }
    : {};
}

export function FrequencyPlot({ spectrum, width, height, state, onChange }: FrequencyPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const auto = state?.auto ?? true;
  const view = state?.view ?? null;
  const panY = state?.panY ?? false;
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ startX: number; startY: number; f0: number; f1: number; yMin: number; yMax: number } | null>(null);
  const beginGesture = useRFStore((s) => s.beginGesture);
  const endGesture = useRFStore((s) => s.endGesture);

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
    const lastBin = lastBinOf(spectrum);
    const binWidth = sr / n;
    const { fMin, fMax } = freqBand(spectrum);

    const cv = clampedView(auto ? null : view, fMin, fMax);
    const f0 = cv.start;
    const f1 = cv.end;

    const db = new Float32Array(lastBin + 1);
    for (let k = 0; k <= lastBin; k++) {
      const re = spectrum.bins[k * 2];
      const im = spectrum.bins[k * 2 + 1];
      const mag = Math.sqrt(re * re + im * im) / n;
      db[k] = mag > 0 ? 20 * Math.log10(mag) : -300;
    }

    const runs = binRuns(spectrum, f0, f1, binWidth);

    let yMin: number;
    let yMax: number;
    const stored = frozenY(view);
    if (!auto && stored.yMin !== undefined && stored.yMax !== undefined) {
      yMin = stored.yMin;
      yMax = stored.yMax;
    } else {
      ({ yMin, yMax } = dbRangeOf(spectrum, f0, f1));
    }

    const tx = (f: number) => MARGIN.left + ((f - f0) / (f1 - f0)) * pw;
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
      const f = f0 + ((f1 - f0) * t) / 5;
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
    let started = false;
    for (const [a, b, neg] of runs) {
      for (let k = a; k <= b; k++) {
        const f = neg ? (k - n) * binWidth : k * binWidth;
        const x = tx(f);
        const y = ty(db[k]);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
    }
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#2a3448';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN.left + 0.5, MARGIN.top + 0.5, pw - 1, ph - 1);
  }, [spectrum, auto, view, width, height, pw, ph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (auto || !spectrum) return;
      const rect = canvas.getBoundingClientRect();
      const { fMin, fMax } = freqBand(spectrum);
      const cur = clampedView(view, fMin, fMax);
      if (e.shiftKey) {
        const dy = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (dy === 0) return;
        const stored = frozenY(view);
        const yr =
          stored.yMin !== undefined && stored.yMax !== undefined
            ? { yMin: stored.yMin, yMax: stored.yMax }
            : dbRangeOf(spectrum, cur.start, cur.end);
        const span = yr.yMax - yr.yMin;
        const newSpan = Math.min(Math.max(span * (dy > 0 ? 1.25 : 1 / 1.25), 1e-6), 1e9);
        const fy = Math.min(1, Math.max(0, (e.clientY - rect.top - MARGIN.top) / ph));
        const vm = yr.yMax - fy * span;
        const nyMax = vm + fy * newSpan;
        onChange({ auto: false, panY, view: { start: cur.start, end: cur.end, yMin: nyMax - newSpan, yMax: nyMax } });
        return;
      }
      const factor = e.deltaY > 0 ? 1.25 : 1 / 1.25;
      const fx = Math.min(1, Math.max(0, (e.clientX - rect.left - MARGIN.left) / pw));
      const span = cur.end - cur.start;
      const full = fMax - fMin;
      const newSpan = Math.min(full, Math.max(full / 500, span * factor));
      const anchor = cur.start + fx * span;
      const nf0 = clamp(anchor - fx * newSpan, fMin, fMax - newSpan);
      onChange({ auto: false, panY, view: { start: nf0, end: nf0 + newSpan, ...frozenY(view) } });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [auto, panY, spectrum, pw, ph, view, onChange]);

  return (
    <div className="plot-wrap">
      <canvas
        ref={canvasRef}
        className="plot-canvas nodrag nowheel"
        style={{ width, height, cursor: auto ? 'default' : panning ? 'grabbing' : panY ? 'move' : 'grab' }}
        onPointerDown={(e) => {
          if (auto || !spectrum) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          const { fMin, fMax } = freqBand(spectrum);
          const cur = clampedView(view, fMin, fMax);
          const stored = frozenY(view);
          const y =
            stored.yMin !== undefined && stored.yMax !== undefined
              ? { yMin: stored.yMin, yMax: stored.yMax }
              : dbRangeOf(spectrum, cur.start, cur.end);
          drag.current = {
            startX: e.clientX,
            startY: e.clientY,
            f0: cur.start,
            f1: cur.end,
            yMin: y.yMin,
            yMax: y.yMax,
          };
          setPanning(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !spectrum) return;
          const span = d.f1 - d.f0;
          const df = (-(e.clientX - d.startX) / pw) * span;
          const { fMin, fMax } = freqBand(spectrum);
          const nf0 = clamp(d.f0 + df, fMin, Math.max(fMin, fMax - span));
          let nyMin = d.yMin;
          let nyMax = d.yMax;
          if (panY) {
            const dy = ((e.clientY - d.startY) / ph) * (d.yMax - d.yMin);
            nyMin = d.yMin + dy;
            nyMax = d.yMax + dy;
          }
          onChange({ auto: false, panY, view: { start: nf0, end: nf0 + span, yMin: nyMin, yMax: nyMax } });
        }}
        onPointerUp={() => {
          drag.current = null;
          setPanning(false);
          endGesture();
        }}
        onPointerCancel={() => {
          drag.current = null;
          setPanning(false);
          endGesture();
        }}
      />
      <div className="plot-btns">
        <button
          className={`autoscale-btn nodrag ${auto ? 'on' : ''}`}
          onClick={() => {
            if (auto && spectrum && spectrum.bins.length > 0) {
              const { fMin, fMax } = freqBand(spectrum);
              const cur = clampedView(view, fMin, fMax);
              const { yMin, yMax } = dbRangeOf(spectrum, cur.start, cur.end);
              onChange({ auto: false, view: { start: cur.start, end: cur.end, yMin, yMax } });
            } else {
              onChange({ auto: !auto, view: null });
            }
          }}
          title="Toggle automatic axis scaling"
        >
          autoscale
        </button>
        {!auto && (
          <button
            className={`autoscale-btn nodrag ${panY ? 'on' : ''}`}
            onClick={() => onChange({ auto: false, panY: !panY, view })}
            title="Drag pans the signal freely in both axes"
          >
            pan y
          </button>
        )}
      </div>
      {!auto && <span className="plot-hint">drag: pan · wheel: zoom · shift+wheel: Y zoom</span>}
    </div>
  );
}