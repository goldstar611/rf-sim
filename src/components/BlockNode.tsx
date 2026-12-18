import { Handle, Position, useConnection, type NodeProps } from '@xyflow/react';
import { getBlock } from '../engine/registry';
import {
  isSignal,
  isSpectrogram,
  type EdgeSignal,
  type Signal,
  type SignalDomain,
  type Spectrogram,
  type Spectrum,
} from '../engine/types';
import { useRFStore, type BlockFlowNode } from '../state/store';
import { ConstellationPlot } from './ConstellationPlot';
import { FrequencyPlot } from './FrequencyPlot';
import { WaterfallPlot } from './WaterfallPlot';
import { ParamControls } from './ParamControls';
import { TimePlot } from './TimePlot';

const NODE_WIDTH = 232;
const GRAPH_WIDTH = 600;
const GRAPH_PLOT_W = 576;
const GRAPH_PLOT_H = 280;

function asTime(sig: EdgeSignal | undefined): Signal | undefined {
  return isSignal(sig) ? sig : undefined;
}

function asSpectrum(sig: EdgeSignal | undefined): Spectrum | undefined {
  return sig !== undefined && 'bins' in sig ? sig : undefined;
}

function asSpectrogram(sig: EdgeSignal | undefined): Spectrogram | undefined {
  return isSpectrogram(sig) ? sig : undefined;
}

interface PortProps {
  nodeId: string;
  portKey: string;
  handleType: 'source' | 'target';
  domain: SignalDomain;
  label: string;
  showLabel: boolean;
  connectable?: boolean;
}

function Port({ nodeId, portKey, handleType, domain, label, showLabel, connectable }: PortProps) {
  const hoverValid = useConnection((c) =>
    c.inProgress && c.toHandle?.nodeId === nodeId && c.toHandle?.id === portKey ? c.isValid : null,
  );
  const hoverClass = hoverValid === true ? ' port-valid' : hoverValid === false ? ' port-invalid' : '';
  const side = handleType === 'source' ? 'out' : 'in';
  return (
    <>
      {handleType === 'target' && (
        <Handle
          type="target"
          position={Position.Left}
          id={portKey}
          isConnectable={connectable}
          className={`port-${domain}${hoverClass}`}
        />
      )}
      {showLabel && <span className={`port-label port-label-${side}`}>{label}</span>}
      {handleType === 'source' && (
        <Handle
          type="source"
          position={Position.Right}
          id={portKey}
          className={`port-${domain}${hoverClass}`}
        />
      )}
    </>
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
  const isWaterfallGraph = def.type === 'waterfallGraph';
  const isConstellationGraph = def.type === 'constellationGraph';
  const isGraph = isTimeGraph || isFreqGraph || isWaterfallGraph || isConstellationGraph;
  const width = isGraph ? GRAPH_WIDTH : NODE_WIDTH;
  const inLabelled = def.inputs.length > 1;
  const outLabelled = def.outputs.length > 1;
  const rowCount = Math.max(def.inputs.length, def.outputs.length);

  return (
    <div
      className={`block-node cat-${def.category}${selected ? ' selected' : ''}${isWireSource ? ' wire-source' : ''}`}
      style={{ width }}
    >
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

      {Array.from({ length: rowCount }, (_, i) => {
        const inP = def.inputs[i];
        const outP = def.outputs[i];
        return (
          <div className="port-row" key={`row-${i}`}>
            {inP && (
              <Port
                nodeId={id}
                portKey={inP.key}
                handleType="target"
                domain={inP.domain}
                label={inP.label}
                showLabel={inLabelled}
                connectable={!isWired(inP.key)}
              />
            )}
            {outP && (
              <Port
                nodeId={id}
                portKey={outP.key}
                handleType="source"
                domain={outP.domain}
                label={outP.label}
                showLabel={outLabelled}
              />
            )}
          </div>
        );
      })}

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
        ) : isWaterfallGraph ? (
          <WaterfallPlot
            spectrogram={asSpectrogram(input?.spectrogram)}
            width={GRAPH_PLOT_W}
            height={GRAPH_PLOT_H}
            state={data.plot}
            onChange={(plot) => setPlotState(id, plot)}
          />
        ) : isConstellationGraph ? (
          <ConstellationPlot
            signal={asTime(input?.signal)}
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