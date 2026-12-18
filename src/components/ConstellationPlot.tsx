import { useEffect, useRef } from 'react';
import type { Signal } from '../engine/types';
import type { PersistedPlot } from '../state/persistence';
import { useRFStore } from '../state/store';

interface ConstellationPlotProps {
  signal?: Signal;
  width: number;
  height: number;
  state?: PersistedPlot;
  onChange: (state: PersistedPlot) => void;
}

const MARGIN = { left: 46, right: 12, top: 12, bottom: 26 };
const POINT_BUDGET = 4000;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  if (a >= 0.001) return v.toFixed(3);
  return v.toExponential(1);
}

interface IQRange {
  iMin: number;
  iMax: number;
  qMin: number;
  qMax: number;
}

function iqRangeOf(signal: Signal): IQRange {
  const n = signal.samples.length >> 1;
  let iMin = Infinity;
  let iMax = -Infinity;
  let qMin = Infinity;
  let qMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const vr = signal.samples[i * 2];
    const vi = signal.samples[i * 2 + 1];
    if (vr < iMin) iMin = vr;
    if (vr > iMax) iMax = vr;
    if (vi < qMin) qMin = vi;
    if (vi > qMax) qMax = vi;
  }
  if (!Number.isFinite(iMin) || !Number.isFinite(iMax)) {
    iMin = -1;
    iMax = 1;
  }
  if (!Number.isFinite(qMin) || !Number.isFinite(qMax)) {
    qMin = -1;
    qMax = 1;
  }
  if (iMax - iMin < 1e-9) {
    iMin -= 1;
    iMax += 1;
  }
  if (qMax - qMin < 1e-9) {
    qMin -= 1;
    qMax += 1;
  }
  const iP = (iMax - iMin) * 0.1;
  const qP = (qMax - qMin) * 0.1;
  return { iMin: iMin - iP, iMax: iMax + iP, qMin: qMin - qP, qMax: qMax + qP };
}

function frozenIQ(view: PersistedPlot['view']): IQRange | null {
  if (
    view &&
    typeof view.yMin === 'number' &&
    typeof view.yMax === 'number' &&
    view.yMax > view.yMin &&
    view.end > view.start
  ) {
    return { iMin: view.start, iMax: view.end, qMin: view.yMin, qMax: view.yMax };
  }
  return null;
}

export function ConstellationPlot({ signal, width, height, state, onChange }: ConstellationPlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const auto = state?.auto ?? true;
  const view = state?.view ?? null;
  const drag = useRef<{ startX: number; startY: number; r: IQRange } | null>(null);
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

    if (!signal || signal.samples.length < 2) {
      ctx.fillStyle = '#8494ad';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('no signal — connect an input', width / 2, height / 2);
      return;
    }

    const auto_r = iqRangeOf(signal);
    const stored = auto ? null : frozenIQ(view);
    const r = stored ?? auto_r;

    const tx = (v: number) => MARGIN.left + ((v - r.iMin) / (r.iMax - r.iMin)) * pw;
    const ty = (v: number) => MARGIN.top + ((r.qMax - v) / (r.qMax - r.qMin)) * ph;

    ctx.lineWidth = 1;
    ctx.font = '10px system-ui, sans-serif';

    ctx.strokeStyle = '#1e2637';
    ctx.fillStyle = '#8494ad';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const v = r.qMin + ((r.qMax - r.qMin) * k) / 4;
      const y = ty(v);
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + pw, y);
      ctx.stroke();
      ctx.fillText(fmtTick(v), MARGIN.left - 6, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k <= 4; k++) {
      const v = r.iMin + ((r.iMax - r.iMin) * k) / 4;
      const x = tx(v);
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + ph);
      ctx.stroke();
      ctx.fillText(fmtTick(v), x, MARGIN.top + ph + 6);
    }

    ctx.fillText('I (V)', MARGIN.left + pw / 2, height - 13);
    ctx.textAlign = 'left';
    ctx.fillText('Q (V)', MARGIN.left + 4, MARGIN.top + 3);

    if (r.iMin < 0 && r.iMax > 0) {
      ctx.strokeStyle = '#3a4560';
      ctx.setLineDash([4, 4]);
      const x = tx(0);
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + ph);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (r.qMin < 0 && r.qMax > 0) {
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
    const n = signal.samples.length >> 1;
    const stride = Math.max(1, Math.floor(n / POINT_BUDGET));
    ctx.fillStyle = 'rgba(56, 214, 238, 0.75)';
    for (let i = 0; i < n; i += stride) {
      const x = tx(signal.samples[i * 2]);
      const y = ty(signal.samples[i * 2 + 1]);
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();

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
      const r = frozenIQ(view) ?? iqRangeOf(signal);
      const factor = e.deltaY > 0 ? 1.25 : 1 / 1.25;
      const fi = clamp((e.clientX - rect.left - MARGIN.left) / pw, 0, 1);
      const fq = clamp((e.clientY - rect.top - MARGIN.top) / ph, 0, 1);
      const iSpan = clamp((r.iMax - r.iMin) * factor, 1e-9, 1e6);
      const qSpan = clamp((r.qMax - r.qMin) * factor, 1e-9, 1e6);
      const iAnchor = r.iMin + fi * (r.iMax - r.iMin);
      const qAnchor = r.qMin + fq * (r.qMax - r.qMin);
      onChange({
        auto: false,
        view: {
          start: iAnchor - fi * iSpan,
          end: iAnchor - fi * iSpan + iSpan,
          yMin: qAnchor - fq * qSpan,
          yMax: qAnchor - fq * qSpan + qSpan,
        },
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [auto, signal, pw, ph, view, onChange]);

  return (
    <div className="plot-wrap">
      <canvas
        ref={canvasRef}
        className="plot-canvas nodrag nowheel"
        style={{ width, height, cursor: auto ? 'default' : 'grab' }}
        onPointerDown={(e) => {
          if (auto || !signal) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          drag.current = { startX: e.clientX, startY: e.clientY, r: frozenIQ(view) ?? iqRangeOf(signal) };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !signal) return;
          const di = (-(e.clientX - d.startX) / pw) * (d.r.iMax - d.r.iMin);
          const dq = ((e.clientY - d.startY) / ph) * (d.r.qMax - d.r.qMin);
          onChange({
            auto: false,
            view: {
              start: d.r.iMin + di,
              end: d.r.iMax + di,
              yMin: d.r.qMin + dq,
              yMax: d.r.qMax + dq,
            },
          });
        }}
        onPointerUp={() => {
          drag.current = null;
          endGesture();
        }}
        onPointerCancel={() => {
          drag.current = null;
          endGesture();
        }}
      />
      <div className="plot-btns">
        <button
          className={`autoscale-btn nodrag ${auto ? 'on' : ''}`}
          onClick={() => onChange({ auto: !auto, view: null })}
          title="Toggle automatic axis scaling"
        >
          autoscale
        </button>
      </div>
      {!auto && <span className="plot-hint">drag: pan · wheel: zoom</span>}
    </div>
  );
}