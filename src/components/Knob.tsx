import { useRef } from 'react';
import type { ParamDef } from '../engine/types';
import { useRFStore } from '../state/store';

interface KnobProps {
  def: ParamDef;
  value: number;
  onChange: (v: number) => void;
}

const START_DEG = -135;
const SWEEP_DEG = 270;
const R = 22;
const C = 32;

function polar(deg: number, r: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [C + r * Math.sin(rad), C - r * Math.cos(rad)];
}

function arcPath(a0: number, a1: number, r: number): string {
  const [x0, y0] = polar(a0, r);
  const [x1, y1] = polar(a1, r);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function toNorm(v: number, def: ParamDef): number {
  const min = def.min ?? 0;
  const max = def.max ?? 1;
  let n: number;
  if (def.log && min > 0) {
    n = Math.log(Math.max(v, min) / min) / Math.log(max / min);
  } else {
    n = (v - min) / (max - min);
  }
  return Math.min(1, Math.max(0, n));
}

function fromNorm(n: number, def: ParamDef): number {
  const min = def.min ?? 0;
  const max = def.max ?? 1;
  let v: number;
  if (def.log && min > 0) {
    v = min * Math.pow(max / min, n);
  } else {
    v = min + n * (max - min);
  }
  if (def.step) {
    v = Math.round(v / def.step) * def.step;
    v = parseFloat(v.toFixed(6));
  }
  return Math.min(max, Math.max(min, v));
}

function trimNum(v: number): string {
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function formatValue(v: number, unit?: string): string {
  if (unit === 'Hz' && v >= 1000) return `${trimNum(v / 1000)}k`;
  return trimNum(v);
}

export function Knob({ def, value, onChange }: KnobProps) {
  const drag = useRef<{ y: number; norm: number } | null>(null);
  const beginGesture = useRFStore((s) => s.beginGesture);
  const endGesture = useRFStore((s) => s.endGesture);

  const norm = toNorm(value, def);
  const angle = START_DEG + norm * SWEEP_DEG;
  const [ax, ay] = polar(angle, 9);
  const [bx, by] = polar(angle, R - 6);

  return (
    <div className="knob">
      <svg
        width={64}
        height={64}
        viewBox="0 0 64 64"
        className="nodrag nowheel"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          beginGesture();
          drag.current = { y: e.clientY, norm: toNorm(value, def) };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const sens = e.shiftKey ? 1500 : 150;
          const dn = (drag.current.y - e.clientY) / sens;
          onChange(fromNorm(drag.current.norm + dn, def));
        }}
        onPointerUp={() => {
          drag.current = null;
          endGesture();
        }}
        onPointerCancel={() => {
          drag.current = null;
          endGesture();
        }}
        onDoubleClick={() => onChange(Number(def.default))}
      >
        <circle className="knob-face" cx={C} cy={C} r={R - 4} />
        <path className="knob-track" d={arcPath(START_DEG, START_DEG + SWEEP_DEG, R)} />
        {norm > 0.001 && <path className="knob-arc" d={arcPath(START_DEG, angle, R)} />}
        <line className="knob-ptr" x1={ax} y1={ay} x2={bx} y2={by} />
        <text className="knob-value" x={C} y={def.unit ? 31 : 36} textAnchor="middle">
          {formatValue(value, def.unit)}
        </text>
        {def.unit && (
          <text className="knob-unit" x={C} y={43} textAnchor="middle">
            {def.unit}
          </text>
        )}
      </svg>
      <span className="knob-label">{def.label}</span>
    </div>
  );
}