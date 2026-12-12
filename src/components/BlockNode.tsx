import { Fragment } from 'react';
import { Handle, Position, useConnection, type NodeProps } from '@xyflow/react';
import { getBlock } from '../engine/registry';
import { isSpectrum, type EdgeSignal, type Signal, type SignalDomain, type Spectrum } from '../engine/types';
import { useRFStore, type BlockFlowNode } from '../state/store';
import { FrequencyPlot } from './FrequencyPlot';
import { ParamControls } from './ParamControls';
import { TimePlot } from './TimePlot';

const PORT_TOP = 46;
const PORT_GAP = 26;
const NODE_WIDTH = 232;
const GRAPH_WIDTH = 600;
const GRAPH_PLOT_W = 576;
const GRAPH_PLOT_H = 280;

function asTime(sig: EdgeSignal | undefined): Signal | undefined {
  return !isSpectrum(sig) ? sig : undefined;
}

function asSpectrum(sig: EdgeSignal | undefined): Spectrum | undefined {
  return isSpectrum(sig) ? sig : undefined;
}

interface PortProps {
  nodeId: string;
  portKey: string;
  handleType: 'source' | 'target';
  domain: SignalDomain;
  top: number;
  connectable?: boolean;
}

function Port({ nodeId, portKey, handleType, domain, top, connectable }: PortProps) {
  const hoverValid = useConnection((c) =>
    c.inProgress && c.toHandle?.nodeId === nodeId && c.toHandle?.id === portKey ? c.isValid : null,
  );
  const hoverClass = hoverValid === true ? ' port-valid' : hoverValid === false ? ' port-invalid' : '';
  return (
    <Handle
      type={handleType}
      position={handleType === 'source' ? Position.Right : Position.Left}
      id={portKey}
      style={{ top }}
      isConnectable={connectable}
      className={`port-${domain}${hoverClass}`}
    />
  );
}

export function BlockNode({ id, data, selected }: NodeProps<BlockFlowNode>) {
  const setParam = useRFStore((s) => s.setParam);
  const setName = useRFStore((s) => s.setName);
  const setPlotState = useRFStore((s) => s.setPlotState);
  const input = useRFStore((s) => s.inputs[id]);
  const error = useRFStore((s) => s.errors[id]);
  const edges = useRFStore((s) => s.edges);
  const isWireSource = useRFStore((s) => s.wireSource?.nodeId === id);

  const isWired = (handle: string): boolean =>
    edges.some((e) => e.target === id && e.targetHandle === handle);

  const def = getBlock(data.blockType);
  if (!def) {
    return <div className="block-node block-unknown">Unknown block: {String(data.blockType)}</div>;
  }

  const isTimeGraph = def.type === 'timeGraph';
  const isFreqGraph = def.type === 'freqGraph';
  const isGraph = isTimeGraph || isFreqGraph;
  const width = isGraph ? GRAPH_WIDTH : NODE_WIDTH;
  const inLabelled = def.inputs.length > 1;
  const outLabelled = def.outputs.length > 1;

  return (
    <div
      className={`block-node cat-${def.category}${selected ? ' selected' : ''}${isWireSource ? ' wire-source' : ''}`}
      style={{ width }}
    >
      {def.inputs.map((p, i) => {
        const top = PORT_TOP + i * PORT_GAP;
        return (
          <Fragment key={p.key}>
            <Port
              nodeId={id}
              portKey={p.key}
              handleType="target"
              domain={p.domain}
              top={top}
              connectable={!isWired(p.key)}
            />
            {inLabelled && (
              <span className="port-label port-label-in" style={{ top: top - 6 }}>
                {p.label}
              </span>
            )}
          </Fragment>
        );
      })}
      {def.outputs.map((p, i) => {
        const top = PORT_TOP + i * PORT_GAP;
        return (
          <Fragment key={p.key}>
            <Port nodeId={id} portKey={p.key} handleType="source" domain={p.domain} top={top} />
            {outLabelled && (
              <span className="port-label port-label-out" style={{ top: top - 6 }}>
                {p.label}
              </span>
            )}
          </Fragment>
        );
      })}

      <div className="block-header">
        <input
          className="block-name nodrag"
          value={data.name ?? ''}
          placeholder={def.label}
          onChange={(e) => setName(id, e.target.value)}
          spellCheck={false}
        />
        <span className="block-cat">{def.category}</span>
      </div>

      <div className="block-body">
        {isTimeGraph ? (
          <TimePlot
            signal={asTime(input?.signal)}
            width={GRAPH_PLOT_W}
            height={GRAPH_PLOT_H}
            state={data.plot}
            onChange={(plot) => setPlotState(id, plot)}
          />
        ) : isFreqGraph ? (
          <FrequencyPlot
            spectrum={asSpectrum(input?.spectrum)}
            width={GRAPH_PLOT_W}
            height={GRAPH_PLOT_H}
            state={data.plot}
            onChange={(plot) => setPlotState(id, plot)}
          />
        ) : (
          <ParamControls
            def={def}
            params={data.params}
            onChange={(key, value) => setParam(id, key, value)}
          />
        )}
        {error && <div className="block-error">{error}</div>}
      </div>
    </div>
  );
}