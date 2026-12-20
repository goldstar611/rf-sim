import { useEffect, useRef, useState } from 'react';
import type { Signal } from '../engine/types';
import type { PersistedPlot } from '../state/persistence';
import { useRFStore } from '../state/store';

interface TimePlotProps {
  signal?: Signal;
  width: number;
  height: number;
  state?: PersistedPlot;
  onChange: (state: PersistedPlot) => void;
}

const MARGIN = { left: 46, right: 12, top: 12, bottom: 26 };
const IMAG_COLOR = '#e561e5';
const IMAG_EPS = 1e-6;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function clampedView(view: PersistedPlot['view'], extent: number): { start: number; end: number } {
  const minSpan = extent / 500;
  const start = clamp(view?.start ?? 0, 0, Math.max(0, extent - minSpan));
  const end = clamp(view?.end ?? extent, start + minSpan, extent);
  return { start, end };
}

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  if (a >= 0.001) return v.toFixed(3);
  return v.toExponential(1);
}

function yRangeOf(signal: Signal, x0: number, x1: number): { yMin: number; yMax: number } {
  const sr = signal.sampleRate;
  const n = signal.samples.length >> 1;
  const i0 = Math.max(0, Math.floor(x0 * sr));
  const i1 = Math.min(n - 1, Math.ceil(x1 * sr));
  let yMin = Infinity;
  let yMax = -Infinity;
  const statStride = Math.max(1, Math.floor((i1 - i0) / 2000));
  const complex = signal.complex === true;
  for (let i = i0; i <= i1; i += statStride) {
    const vr = signal.samples[i * 2];
    if (vr < yMin) yMin = vr;
    if (vr > yMax) yMax = vr;
    if (complex) {
      const vi = signal.samples[i * 2 + 1];
      if (vi < yMin) yMin = vi;
      if (vi > yMax) yMax = vi;
    }
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = -1;
    yMax = 1;
  }
  if (yMax - yMin < 1e-9) {
    yMin -= 1;
    yMax += 1;
  }
  const pad = (yMax - yMin) * 0.12;
  return { yMin: yMin - pad, yMax: yMax + pad };
}

function frozenY(view: PersistedPlot['view']): { yMin?: number; yMax?: number } {
  return view && typeof view.yMin === 'number' && typeof view.yMax === 'number' && view.yMax > view.yMin
    ? { yMin: view.yMin, yMax: view.yMax }
    : {};
}

export function TimePlot({ signal, width, height, state, onChange }: TimePlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const auto = state?.auto ?? true;
  const view = state?.view ?? null;
  const panY = state?.panY ?? false;
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ startX: number; startY: number; x0: number; x1: number; yMin: number; yMax: number } | null>(null);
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

    if (!signal || signal.samples.length === 0) {
      ctx.fillStyle = '#8494ad';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('no signal — connect an input', width / 2, height / 2);
      return;
    }

    const sr = signal.sampleRate;
    const dur = signal.duration;
    const cv = clampedView(auto ? null : view, dur);
    const x0 = cv.start;
    const x1 = cv.end;

    const n = signal.samples.length >> 1;
    const i0 = Math.max(0, Math.floor(x0 * sr));
    const i1 = Math.min(n - 1, Math.ceil(x1 * sr));

    let yMin: number;
    let yMax: number;
    const stored = frozenY(view);
    if (!auto && stored.yMin !== undefined && stored.yMax !== undefined) {
      yMin = stored.yMin;
      yMax = stored.yMax;
    } else {
      ({ yMin, yMax } = yRangeOf(signal, x0, x1));
    }

    const tx = (i: number) => MARGIN.left + ((i / sr - x0) / (x1 - x0)) * pw;
    const ty = (v: number) => MARGIN.top + ((yMax - v) / (yMax - yMin)) * ph;

    ctx.lineWidth = 1;
    ctx.font = '10px system-ui, sans-serif';

    ctx.strokeStyle = '#1e2637';
    ctx.fillStyle = '#8494ad';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const v = yMin + ((yMax - yMin) * k) / 4;
      const y = ty(v);
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + pw, y);
      ctx.stroke();
      ctx.fillText(fmtTick(v), MARGIN.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k <= 5; k++) {
      const t = x0 + ((x1 - x0) * k) / 5;
      const x = tx(t * sr);
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + ph);
      ctx.stroke();
      const ms = t * 1000;
      ctx.fillText(ms < 10 ? ms.toFixed(1) : ms.toFixed(0), x, MARGIN.top + ph + 6);
    }

    ctx.textAlign = 'center';
    ctx.fillText('time (ms)', MARGIN.left + pw / 2, height - 13);
    ctx.textAlign = 'left';
    ctx.fillText('amplitude (V)', MARGIN.left + 4, MARGIN.top + 3);

    if (yMin < 0 && yMax > 0) {
      ctx.strokeStyle = '#3a4560';
      ctx.setLineDash([4, 4]);
      const y = ty(0);
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + pw, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(MARGIN.left, MARGIN.top, pw, ph);
    ctx.clip();
    const drawStride = Math.max(1, Math.floor((i1 - i0) / (pw * 2)));
    const complex = signal.complex === true;
    let hasImag = complex;
    if (!complex) {
      for (let i = i0; i <= i1 && !hasImag; i += drawStride) {
        if (Math.abs(signal.samples[i * 2 + 1]) > IMAG_EPS) hasImag = true;
      }
    }
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#38d6ee';
    ctx.beginPath();
    let started = false;
    for (let i = i0; i <= i1; i += drawStride) {
      const x = tx(i);
      const y = ty(signal.samples[i * 2]);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    if (started && i1 > i0 + drawStride) {
      ctx.lineTo(tx(i1), ty(signal.samples[i1 * 2]));
    }
    ctx.stroke();
    if (hasImag) {
      ctx.strokeStyle = IMAG_COLOR;
      ctx.beginPath();
      let imStarted = false;
      for (let i = i0; i <= i1; i += drawStride) {
        const x = tx(i);
        const y = ty(signal.samples[i * 2 + 1]);
        if (!imStarted) {
          ctx.moveTo(x, y);
          imStarted = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (imStarted && i1 > i0 + drawStride) {
        ctx.lineTo(tx(i1), ty(signal.samples[i1 * 2 + 1]));
      }
      ctx.stroke();
    }
    ctx.restore();

    if (hasImag) {
      const legX = MARGIN.left + pw - 40;
      const legY = MARGIN.top + 10;
      ctx.lineWidth = 2;
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#38d6ee';
      ctx.beginPath();
      ctx.moveTo(legX, legY);
      ctx.lineTo(legX + 12, legY);
      ctx.stroke();
      ctx.fillStyle = '#8494ad';
      ctx.fillText('I', legX + 16, legY);
      ctx.strokeStyle = IMAG_COLOR;
      ctx.beginPath();
      ctx.moveTo(legX, legY + 11);
      ctx.lineTo(legX + 12, legY + 11);
      ctx.stroke();
      ctx.fillText('Q', legX + 16, legY + 11);
    }

    ctx.strokeStyle = '#2a3448';
    ctx.lineWidth = 1;
    ctx.strokeRect(MARGIN.left + 0.5, MARGIN.top + 0.5, pw - 1, ph - 1);
  }, [signal, auto, view, width, height, pw, ph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (auto || !signal) return;
      const rect = canvas.getBoundingClientRect();
      const dur = signal.duration;
      const cur = clampedView(view, dur);
      if (e.shiftKey) {
        const dy = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (dy === 0) return;
        const stored = frozenY(view);
        const yr =
          stored.yMin !== undefined && stored.yMax !== undefined
            ? { yMin: stored.yMin, yMax: stored.yMax }
            : yRangeOf(signal, cur.start, cur.end);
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
      const newSpan = Math.min(dur, Math.max(dur / 500, span * factor));
      const anchor = cur.start + fx * span;
      const nx0 = Math.min(Math.max(0, anchor - fx * newSpan), dur - newSpan);
      onChange({ auto: false, panY, view: { start: nx0, end: nx0 + newSpan, ...frozenY(view) } });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [auto, panY, signal, pw, ph, view, onChange]);

  return (
    <div className="plot-wrap">
      <canvas
        ref={canvasRef}
        className="plot-canvas nodrag nowheel"
        style={{ width, height, cursor: auto ? 'default' : panning ? 'grabbing' : panY ? 'move' : 'grab' }}
        onPointerDown={(e) => {
          if (auto || !signal) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          const cur = clampedView(view, signal.duration);
          const stored = frozenY(view);
          const y =
            stored.yMin !== undefined && stored.yMax !== undefined
              ? { yMin: stored.yMin, yMax: stored.yMax }
              : yRangeOf(signal, cur.start, cur.end);
          drag.current = {
            startX: e.clientX,
            startY: e.clientY,
            x0: cur.start,
            x1: cur.end,
            yMin: y.yMin,
            yMax: y.yMax,
          };
          setPanning(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !signal) return;
          const span = d.x1 - d.x0;
          const dur = signal.duration;
          const dt = (-(e.clientX - d.startX) / pw) * span;
          const nx0 = clamp(d.x0 + dt, 0, Math.max(0, dur - span));
          let nyMin = d.yMin;
          let nyMax = d.yMax;
          if (panY) {
            const dy = ((e.clientY - d.startY) / ph) * (d.yMax - d.yMin);
            nyMin = d.yMin + dy;
            nyMax = d.yMax + dy;
          }
          onChange({ auto: false, panY, view: { start: nx0, end: nx0 + span, yMin: nyMin, yMax: nyMax } });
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
            if (auto && signal && signal.samples.length > 0) {
              const cur = clampedView(view, signal.duration);
              const { yMin, yMax } = yRangeOf(signal, cur.start, cur.end);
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