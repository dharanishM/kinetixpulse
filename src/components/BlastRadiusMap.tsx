import { Server } from 'lucide-react';
import { useState } from 'react';
import type { ServiceEdge, ServiceId, ServiceNode } from '../../shared/types.ts';

interface BlastRadiusMapProps {
  nodes: ServiceNode[];
  edges: ServiceEdge[];
  rootCauseService: ServiceId;
  blastRadiusServices: ServiceId[];
  onInspectService?: (service: ServiceId) => void;
}

const COMPACT_POS: Record<ServiceId, { x: number; y: number }> = {
  'api-gateway': { x: 64, y: 88 },
  'auth-service': { x: 185, y: 36 },
  'checkout-service': { x: 205, y: 108 },
  'payment-worker': { x: 356, y: 48 },
  'postgres-primary': { x: 362, y: 132 },
};

export function BlastRadiusMap({
  nodes,
  edges,
  rootCauseService,
  blastRadiusServices,
  onInspectService,
}: BlastRadiusMapProps) {
  const [selectedId, setSelectedId] = useState<ServiceId>(rootCauseService);
  const nodeMap = new Map<ServiceId, ServiceNode>(nodes.map((n) => [n.id, n]));
  const selectedNode = nodeMap.get(selectedId) ?? nodeMap.get(rootCauseService) ?? nodes[0];

  const getRole = (id: ServiceId): 'root' | 'downstream' | 'upstream' | 'isolated' => {
    if (id === rootCauseService) return 'root';
    if (!blastRadiusServices.includes(id)) return 'isolated';
    // Treat gateway as upstream caller when it is not the root cause
    if (id === 'api-gateway' || (id === 'checkout-service' && (rootCauseService === 'postgres-primary' || rootCauseService === 'payment-worker'))) {
      return 'upstream';
    }
    return 'downstream';
  };

  const roleColor = (role: ReturnType<typeof getRole>) => {
    if (role === 'root') return '#FF3355';
    if (role === 'downstream') return '#FFB703';
    if (role === 'upstream') return '#D4FF00';
    return '#00FF66';
  };

  const roleLabel = (role: ReturnType<typeof getRole>) => {
    if (role === 'root') return 'ROOT CAUSE';
    if (role === 'downstream') return 'IMPACTED';
    if (role === 'upstream') return 'UPSTREAM CALLER';
    return 'NOMINAL';
  };

  const handleSelect = (id: ServiceId) => {
    setSelectedId(id);
    onInspectService?.(id);
  };

  return (
    <div className="mt-3 rounded-md border border-[#00FF66]/20 bg-[#020603] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
        <span className="font-semibold text-[#E6F8EC]">
          Interactive Blast Radius Map
        </span>
        <div className="flex flex-wrap items-center gap-2.5 text-[#7A9E86]">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#D4FF00]" />
            Upstream
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#FF3355]" />
            Root Cause
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#FFB703]" />
            Downstream
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 440 168"
        className="h-[158px] w-full select-none"
        role="img"
        aria-label="Service dependency blast radius diagram"
      >
        {edges.map((edge) => {
          const from = COMPACT_POS[edge.from];
          const to = COMPACT_POS[edge.to];
          if (!from || !to) return null;
          const touchesRoot = edge.from === rootCauseService || edge.to === rootCauseService;
          const inBlast =
            blastRadiusServices.includes(edge.from) && blastRadiusServices.includes(edge.to);
          const color = touchesRoot ? '#FF3355' : inBlast ? '#FFB703' : 'rgba(0,255,102,0.28)';
          return (
            <line
              key={edge.id}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={color}
              strokeWidth={touchesRoot ? 2.2 : inBlast ? 1.8 : 1}
              strokeDasharray={touchesRoot ? '5 5' : undefined}
              className={touchesRoot ? 'animate-dash-flow' : undefined}
            />
          );
        })}

        {nodes.map((node) => {
          const pos = COMPACT_POS[node.id];
          if (!pos) return null;
          const role = getRole(node.id);
          const color = roleColor(role);
          const isSelected = selectedNode?.id === node.id;

          return (
            <g
              key={node.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => handleSelect(node.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleSelect(node.id);
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={`Inspect ${node.name} (${roleLabel(role)})`}
              className="cursor-pointer"
            >
              {role === 'root' && (
                <circle
                  r="18"
                  fill="none"
                  stroke="#FF3355"
                  strokeWidth="1.6"
                  className="animate-sonar-ring-fast"
                />
              )}
              {isSelected && (
                <circle
                  r="20"
                  fill="none"
                  stroke="#E6F8EC"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}
              <circle
                r="13"
                fill={role === 'root' ? '#26070d' : role === 'downstream' ? '#201604' : '#06150b'}
                stroke={color}
                strokeWidth={isSelected ? 2.2 : 1.5}
              />
              <circle r="3.5" fill={color} />
              <text
                y="24"
                textAnchor="middle"
                fill="#E6F8EC"
                fontFamily="JetBrains Mono, monospace"
                fontSize="8.5"
                fontWeight="600"
              >
                {node.name}
              </text>
            </g>
          );
        })}
      </svg>

      {selectedNode && (
        <div className="mt-2 grid grid-cols-2 gap-2 rounded border border-[#00FF66]/18 bg-[#050e08] px-3 py-2 font-mono text-[10.5px] sm:grid-cols-4">
          <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
            <Server
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: roleColor(getRole(selectedNode.id)) }}
            />
            <span className="truncate font-semibold text-[#E6F8EC]">
              {selectedNode.name}
            </span>
          </div>
          <div>
            <span className="text-[#5C8069]">p99: </span>
            <span className="font-semibold text-[#E6F8EC] tabular-nums">
              {selectedNode.p99LatencyMs} ms
            </span>
          </div>
          <div>
            <span className="text-[#5C8069]">5xx: </span>
            <span className="font-semibold text-[#E6F8EC] tabular-nums">
              {selectedNode.errorRatePct.toFixed(2)}%
            </span>
          </div>
          <div>
            <span className="text-[#5C8069]">Sat: </span>
            <span className="font-semibold text-[#E6F8EC] tabular-nums">
              CPU {selectedNode.cpuPct}% · DB {selectedNode.dbPoolPct}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
