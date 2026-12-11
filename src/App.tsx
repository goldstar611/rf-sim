import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { BlockNode } from './components/BlockNode';
import { Toolbar } from './components/Toolbar';
import { useRFStore } from './state/store';

const nodeTypes: NodeTypes = { block: BlockNode };

function Flow() {
  const nodes = useRFStore((s) => s.nodes);
  const edges = useRFStore((s) => s.edges);
  const onNodesChange = useRFStore((s) => s.onNodesChange);
  const onEdgesChange = useRFStore((s) => s.onEdgesChange);
  const onConnect = useRFStore((s) => s.onConnect);

  const isValidConnection = (connection: Connection | Edge): boolean => {
    const targetHandle = connection.targetHandle ?? null;
    return !edges.some(
      (e) => e.target === connection.target && (e.targetHandle ?? null) === targetHandle,
    );
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      isValidConnection={isValidConnection}
      nodeTypes={nodeTypes}
      deleteKeyCode={['Delete', 'Backspace']}
      fitView
      fitViewOptions={{ padding: 0.15 }}
      minZoom={0.15}
      maxZoom={2.5}
    >
      <Background color="#1c2436" gap={22} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <div className="app">
        <Toolbar />
        <div className="flow-wrap">
          <Flow />
        </div>
      </div>
    </ReactFlowProvider>
  );
}