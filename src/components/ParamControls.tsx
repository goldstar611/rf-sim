import type { BlockDef, ParamValue } from '../engine/types';
import { Knob } from './Knob';

interface ParamControlsProps {
  def: BlockDef;
  params: Record<string, ParamValue>;
  onChange: (key: string, value: ParamValue) => void;
}

export function ParamControls({ def, params, onChange }: ParamControlsProps) {
  if (def.params.length === 0) return null;
  return (
    <div className="param-controls">
      {def.params.map((p) => {
        const value = params[p.key] ?? p.default;
        if (p.kind === 'knob') {
          return (
            <Knob
              key={p.key}
              def={p}
              value={typeof value === 'number' ? value : Number(p.default)}
              onChange={(v) => onChange(p.key, v)}
            />
          );
        }
        if (p.kind === 'checkbox') {
          return (
            <label key={p.key} className="param param-check">
              <input
                className="nodrag"
                type="checkbox"
                checked={value === true}
                onChange={(e) => onChange(p.key, e.target.checked)}
              />
              <span>{p.label}</span>
            </label>
          );
        }
        if (p.kind === 'select') {
          return (
            <label key={p.key} className="param">
              <span>{p.label}</span>
              <select
                className="nodrag"
                value={String(value)}
                onChange={(e) => onChange(p.key, e.target.value)}
              >
                {p.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          );
        }
        return (
          <label key={p.key} className="param">
            <span>
              {p.label}
              {p.unit ? ` (${p.unit})` : ''}
            </span>
            <input
              className="nodrag nowheel"
              type="number"
              value={typeof value === 'number' ? value : Number(p.default)}
              min={p.min}
              max={p.max}
              step={p.step}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onChange(p.key, v);
              }}
            />
          </label>
        );
      })}
    </div>
  );
}