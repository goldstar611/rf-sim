import { useEffect, useRef, useState } from 'react';
import type { Spectrogram } from '../engine/types';
import { isComplexSpectrogram } from '../engine/types';
import type { PersistedPlot } from '../state/persistence';
import { useRFStore } from '../state/store';

interface WaterfallPlotProps {
  spectrogram?: Spectrogram;
  width: number;
  height: number;
  state?: PersistedPlot;
  onChange: (state: PersistedPlot) => void;
}

const MARGIN = { left: 46, right: 12, top: 12, bottom: 26 };

const STOPS: { t: number; c: [number, number, number] }[] = [
  { t: 0, c: [12, 18, 34] },
  { t: 0.28, c: [30, 64, 175] },
  { t: 0.52, c: [6, 182, 212] },
  { t: 0.76, c: [250, 204, 21] },
  { t: 1, c: [249, 115, 22] },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function heat(t: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i].t) {
      const a = STOPS[i - 1];
      const b = STOPS[i];
      const k = (t - a.t) / (b.t - a.t);
      return [
        Math.round(a.c[0] + (b.c[0] - a.c[0]) * k),
        Math.round(a.c[1] + (b.c[1] - a.c[1]) * k),
        Math.round(a.c[2] + (b.c[2] - a.c[2]) * k),
      ];
    }
  }
  return STOPS[STOPS.length - 1].c;
}

const PALETTE = Array.from({ length: 256 }, (_, i) => heat(i / 255));
const NO_FRAMES: Float32Array[] = [];

function fmtTime(v: number): string {
  if (v < 0.1) return `${(v * 1000).toFixed(0)} ms`;
  return `${v.toFixed(3)} s`;
}

function fmtFreq(v: number): string {
  const s = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1000) return `${s}${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}k`;
  return `${s}${a.toFixed(0)}`;
}

export function WaterfallPlot({ spectrogram, width, height, state, onChange }: WaterfallPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fullMaxRef = useRef<{ spectrogram: Spectrogram; maxDb: number } | null>(null);
  const auto = state?.auto ?? true;
  const view = state?.view ?? null;
  const panY = state?.panY ?? false;
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ startX: number; startY: number; t0: number; t1: number; f0: number; f1: number } | null>(null);
  const beginGesture = useRFStore((s) => s.beginGesture);
  const endGesture = useRFStore((s) => s.endGesture);

  const pw = width - MARGIN.left - MARGIN.right;
  const ph = height - MARGIN.top - MARGIN.bottom;
  const frames = spectrogram?.frames ?? NO_FRAMES;
  const fftSize = spectrogram?.fftSize ?? 0;
  const sr = spectrogram?.sampleRate ?? 0;
  const hop = spectrogram?.hopSize || 1;
  const tMax = Math.max(frames.length > 1 ? ((frames.length - 1) * hop) / sr : 0, hop / sr);
  const complex = isComplexSpectrogram(spectrogram);
  const fMin = complex ? -sr / 2 : 0;
  const fMax = Math.max(sr / 2, 1);
  const extent = fMax - fMin;
  const tSpan = tMax / 500;
  const t0 = auto || !view ? 0 : clamp(view.start, 0, Math.max(0, tMax - tSpan));
  const t1 = auto || !view ? tMax : clamp(view.end, t0 + tSpan, tMax);
  const f0 = auto || !view ? fMin : clamp(view.yMin ?? fMin, fMin, fMax - extent / 500);
  const f1 = auto || !view ? fMax : clamp(view.yMax ?? fMax, f0 + extent / 500, fMax);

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
    ctx.font = '10px system-ui, sans-serif';

    if (!spectrogram || frames.length === 0 || fftSize < 2) {
      ctx.fillStyle = '#8494ad';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('no spectrogram — connect an STFT', width / 2, height / 2);
      return;
    }

    const binWidth = sr / fftSize;
    const lastBin = complex ? fftSize - 1 : fftSize >> 1;
    const i0 = clamp(Math.floor((t0 * sr) / hop), 0, frames.length - 1);
    const i1 = clamp(Math.ceil((t1 * sr) / hop), i0 + 1, frames.length - 1);
    const cols = Math.min(pw, Math.max(1, i1 - i0 + 1));
    const half = fftSize >> 1;
    const posCount =
      f1 >= 0
        ? clamp(Math.floor(f1 / binWidth), 0, half) - (f0 >= 0 ? clamp(Math.round(f0 / binWidth), 0, half) : 0) + 1
        : 0;
    const negCount =
      f0 < 0
        ? clamp(Math.round(f1 / binWidth) + fftSize, half, fftSize - 1) -
            clamp(Math.round(f0 / binWidth) + fftSize, half, fftSize - 1) +
          1
        : 0;
    const binsInView = complex ? posCount + negCount : Math.round((f1 - f0) / binWidth) + 1;
    const rows = Math.min(ph, Math.max(1, binsInView));
    const colFrame = (c: number) => frames[i0 + Math.round((c / Math.max(1, cols - 1)) * (i1 - i0))];
    const binForFreq = (f: number) => {
      let k = Math.round(f / binWidth);
      if (k < 0) k += fftSize;
      return clamp(k, 0, fftSize - 1);
    };
    const rowBin = (r: number) => binForFreq(f1 - (r / Math.max(1, rows - 1)) * (f1 - f0));
    const dbAt = (frame: Float32Array, k: number) => {
      const re = frame[k * 2];
      const im = frame[k * 2 + 1];
      const mag = Math.sqrt(re * re + im * im) / fftSize;
      return mag > 0 ? 20 * Math.log10(mag) : -300;
    };

    let maxDb = -300;
    if (fullMaxRef.current && fullMaxRef.current.spectrogram === spectrogram) {
      maxDb = fullMaxRef.current.maxDb;
    } else {
      for (const frame of frames) {
        for (let k = 0; k <= lastBin; k++) maxDb = Math.max(maxDb, dbAt(frame, k));
      }
      fullMaxRef.current = { spectrogram, maxDb };
    }
    const floorDb = maxDb - 100;
    const hasEnergy = maxDb > -300;

    const off = document.createElement('canvas');
    off.width = cols;
    off.height = rows;
    const offCtx = off.getContext('2d');
    if (offCtx) {
      const img = offCtx.createImageData(cols, rows);
      for (let c = 0; c < cols; c++) {
        const frame = colFrame(c);
        for (let r = 0; r < rows; r++) {
          const db = dbAt(frame, rowBin(r));
          const idx = hasEnergy ? clamp(Math.round(((db - floorDb) / 100) * 255), 0, 255) : 0;
          const color = PALETTE[idx];
          const p = (r * cols + c) * 4;
          img.data[p] = color[0];
          img.data[p + 1] = color[1];
          img.data[p + 2] = color[2];
          img.data[p + 3] = 255;
        }
      }
      offCtx.putImageData(img, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(MARGIN.left, MARGIN.top, pw, ph);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, MARGIN.left, MARGIN.top, pw, ph);
      ctx.restore();
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.fillStyle = '#8494ad';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let j = 0; j <= 4; j++) {
      const f = f0 + ((f1 - f0) * j) / 4;
      const y = MARGIN.top + ((f1 - f) / (f1 - f0)) * ph;
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + pw, y);
      ctx.stroke();
      ctx.fillText(fmtFreq(f), MARGIN.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let j = 0; j <= 5; j++) {
      const t = t0 + ((t1 - t0) * j) / 5;
      const x = MARGIN.left + ((t - t0) / (t1 - t0)) * pw;
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + ph);
      ctx.stroke();
      ctx.fillText(fmtTime(t), x, MARGIN.top + ph + 6);
    }

    ctx.fillText('time', MARGIN.left + pw / 2, height - 13);
    ctx.textAlign = 'left';
    ctx.fillText('frequency (Hz)', MARGIN.left + 4, MARGIN.top + 3);
    ctx.textAlign = 'right';
    ctx.fillText(`${floorDb.toFixed(0)}…${maxDb.toFixed(0)} dB`, MARGIN.left + pw - 4, MARGIN.top + 3);

    ctx.strokeStyle = '#2a3448';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN.left + 0.5, MARGIN.top + 0.5, pw - 1, ph - 1);
  }, [spectrogram, frames, fftSize, sr, hop, width, height, pw, ph, auto, view, t0, t1, f0, f1, complex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (auto || !spectrogram) return;
      const rect = canvas.getBoundingClientRect();
      const fx = clamp((e.clientX - rect.left - MARGIN.left) / pw, 0, 1);
      const fy = clamp((e.clientY - rect.top - MARGIN.top) / ph, 0, 1);
      if (e.shiftKey) {
        const dy = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (dy === 0) return;
        const span = f1 - f0;
        const next = clamp(span * (dy > 0 ? 1.25 : 1 / 1.25), extent / 500, extent);
        const anchor = f0 + (1 - fy) * span;
        const nf0 = clamp(anchor - (1 - fy) * next, fMin, fMax - next);
        onChange({ auto: false, panY, view: { start: t0, end: t1, yMin: nf0, yMax: nf0 + next } });
        return;
      }
      const span = t1 - t0;
      const next = clamp(span * (e.deltaY > 0 ? 1.25 : 1 / 1.25), tMax / 500, tMax);
      const anchor = t0 + fx * span;
      const nt0 = clamp(anchor - fx * next, 0, tMax - next);
      onChange({ auto: false, panY, view: { start: nt0, end: nt0 + next, yMin: f0, yMax: f1 } });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [auto, panY, spectrogram, pw, ph, view, onChange, t0, t1, f0, f1, tMax, fMin, fMax, extent]);

  return (
    <div className="plot-wrap">
      <canvas
        ref={canvasRef}
        className="plot-canvas nodrag nowheel"
        style={{ width, height, cursor: auto ? 'default' : panning ? 'grabbing' : panY ? 'move' : 'grab' }}
        onPointerDown={(e) => {
          if (auto || !spectrogram) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          drag.current = { startX: e.clientX, startY: e.clientY, t0, t1, f0, f1 };
          setPanning(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const timeSpan = d.t1 - d.t0;
          const freqSpan = d.f1 - d.f0;
          const dt = (-(e.clientX - d.startX) / pw) * timeSpan;
          const df = panY ? ((e.clientY - d.startY) / ph) * freqSpan : 0;
          const nt0 = clamp(d.t0 + dt, 0, Math.max(0, tMax - timeSpan));
          const nf0 = clamp(d.f0 + df, fMin, Math.max(fMin, fMax - freqSpan));
          onChange({
            auto: false,
            panY,
            view: { start: nt0, end: nt0 + timeSpan, yMin: nf0, yMax: nf0 + freqSpan },
          });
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
            if (auto && spectrogram) {
              onChange({ auto: false, view: { start: 0, end: tMax, yMin: fMin, yMax: fMax } });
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
            title="Drag pans the frequency axis freely"
          >
            pan y
          </button>
        )}
      </div>
      {!auto && <span className="plot-hint">drag: pan · wheel: zoom · shift+wheel: frequency zoom</span>}
    </div>
  );
}
