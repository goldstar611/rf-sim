import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEffect } from 'react';
import { BlockNode } from './components/BlockNode';
import { isChordPending, isEditableTarget } from './components/keyboard';
import { Toast } from './components/Toast';
import { Toolbar } from './components/Toolbar';
import { getBlock } from './engine/registry';
import { domainMismatchMessage, WIRE_ALREADY_WIRED, WIRE_PORTS_MISMATCH, useRFStore, viewportRestored } from './state/store';
import type { Viewport } from '@xyflow/react';

const nodeTypes: NodeTypes = { block: BlockNode };

function Flow() {
  const nodes = useRFStore((s) => s.nodes);
  const edges = useRFStore((s) => s.edges);
  const wireMode = useRFStore((s) => s.wireMode);
  const onNodesChange = useRFStore((s) => s.onNodesChange);
  const onEdgesChange = useRFStore((s) => s.onEdgesChange);
  const onConnect = useRFStore((s) => s.onConnect);
  const undo = useRFStore((s) => s.undo);
  const redo = useRFStore((s) => s.redo);
  const toggleWireMode = useRFStore((s) => s.toggleWireMode);
  const wireSelectNode = useRFStore((s) => s.wireSelectNode);
  const { fitView, zoomIn, zoomOut } = useReactFlow();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && useRFStore.getState().wireMode) {
        toggleWireMode();
        return;
      }
      if (isChordPending()) return;
      if (e.key === 'w') {
        e.preventDefault();
        toggleWireMode();
      } else if (e.key === 'a') {
        e.preventDefault();
        fitView({ padding: 0.15 });
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomOut();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggleWireMode, fitView, zoomIn, zoomOut, undo, redo]);

  const isValidConnection = (connection: Connection | Edge): boolean => {
    if (connection.source === connection.target) return false;
    const targetHandle = connection.targetHandle ?? null;
    const wired = edges.some(
      (e) => e.target === connection.target && (e.targetHandle ?? null) === targetHandle,
    );
    if (wired) return false;
    const sourceNode = nodes.find((n) => n.id === connection.source);
    const targetNode = nodes.find((n) => n.id === connection.target);
    const outPort = sourceNode
      ? getBlock(sourceNode.data.blockType)?.outputs.find(
          (p) => p.key === (connection.sourceHandle ?? 'signal'),
        )
      : undefined;
    const inPort = targetNode
      ? getBlock(targetNode.data.blockType)?.inputs.find((p) => p.key === targetHandle)
      : undefined;
    if (outPort && inPort && outPort.domain !== inPort.domain) return false;
    return true;
  };

  const onConnectEnd = (_event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid !== false || !state.fromHandle || !state.toHandle) return;
    const { showToast, nodes, edges } = useRFStore.getState();
    const sameEnd =
      state.fromHandle.type === state.toHandle.type &&
      state.fromHandle.nodeId === state.toHandle.nodeId &&
      (state.fromHandle.id ?? null) === (state.toHandle.id ?? null);
    if (sameEnd) return;
    if (state.fromHandle.type === state.toHandle.type) {
      showToast(WIRE_PORTS_MISMATCH);
      return;
    }
    const sourceHandle = state.fromHandle.type === 'source' ? state.fromHandle : state.toHandle;
    const targetHandle = sourceHandle === state.fromHandle ? state.toHandle : state.fromHandle;
    const sourceNode = nodes.find((n) => n.id === sourceHandle.nodeId);
    const targetNode = nodes.find((n) => n.id === targetHandle.nodeId);
    const outPort = sourceNode
      ? getBlock(sourceNode.data.blockType)?.outputs.find((p) => p.key === (sourceHandle.id ?? 'signal'))
      : undefined;
    const inPort = targetNode
      ? getBlock(targetNode.data.blockType)?.inputs.find((p) => p.key === targetHandle.id)
      : undefined;
    if (!outPort || !inPort) return;
    if (sourceHandle.nodeId === targetHandle.nodeId) {
      showToast('a block cannot wire its output to its own input');
      return;
    }
    const wired = edges.some(
      (e) => e.target === targetHandle.nodeId && (e.targetHandle ?? null) === (targetHandle.id ?? null),
    );
    if (wired) {
      showToast(WIRE_ALREADY_WIRED);
    } else if (outPort.domain !== inPort.domain) {
      showToast(domainMismatchMessage(outPort.domain, inPort.domain));
    } else {
      showToast(WIRE_ALREADY_WIRED);
    }
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      className={wireMode ? 'wire-mode' : undefined}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      onNodeClick={(e, node) => {
        if (!wireMode || isEditableTarget(e.target)) return;
        if ((e.target as Element).closest('button')) return;
        wireSelectNode(node.id);
      }}
      isValidConnection={isValidConnection}
      nodeTypes={nodeTypes}
      deleteKeyCode={['Delete', 'Backspace']}
      defaultViewport={useRFStore.getState().viewport}
      fitView={!viewportRestored}
      fitViewOptions={{ padding: 0.15 }}
      minZoom={0.15}
      maxZoom={2.5}
      ariaLabelConfig={{
        'controls.zoomIn.ariaLabel': 'Zoom in (+)',
        'controls.zoomOut.ariaLabel': 'Zoom out (-)',
        'controls.fitView.ariaLabel': 'Fit view (a)',
      }}
      onMoveEnd={(_event, viewport: Viewport) => {
        useRFStore.getState().setViewport(viewport);
      }}
    >
      <Background color="#1c2436" gap={22} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function App() {
  const wireMode = useRFStore((s) => s.wireMode);
  const wireSource = useRFStore((s) => s.wireSource);
  return (
    <ReactFlowProvider>
      <div className="app">
        <Toolbar />
        <div className="flow-wrap">
          <Flow />
          {wireMode && (
            <div className="wire-badge wire-banner">
              {wireSource ? 'click sink node to connect' : 'wire mode: click source node'}
            </div>
          )}
          <Toast />
        </div>
      </div>
    </ReactFlowProvider>
  );
}