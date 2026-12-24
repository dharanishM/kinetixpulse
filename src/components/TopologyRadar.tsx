import { Crosshair, Server, X } from 'lucide-react';
import type { HealthState, ServiceEdge, ServiceId, ServiceNode } from '../../shared/types.ts';

interface TopologyRadarProps {
  nodes: ServiceNode[];
  edges: ServiceEdge[];
  activeNodeId: ServiceId | null;
  selectedServiceFilter: ServiceId | null;
  onSelectServiceFilter: (service: ServiceId | null) => void;
  activeHop: { from: ServiceId; to: ServiceId } | null;
  ruledOutServices: ServiceId[];
  rootCauseService: ServiceId | null;
}

const HEALTH_COLOR: Record<HealthState, string> = {
  healthy: '#00FF66',
  investigating: '#D4FF00',
  degraded: '#D4FF00',
  critical: '#FF3355',
};

const HEALTH_LABEL: Record<HealthState, string> = {
  healthy: 'Nominal',
  investigating: 'Probing',
  degraded: 'Degraded',
  critical: 'Root Cause',
};

export function TopologyRadar({
  nodes,
  edges,
  activeNodeId,
  selectedServiceFilter,
  onSelectServiceFilter,
  activeHop,
  ruledOutServices,
  rootCauseService,
}: TopologyRadarProps) {
  const nodeMap = new Map<ServiceId, ServiceNode>(nodes.map((n) => [n.id, n]));
  const focusedId = selectedServiceFilter ?? activeNodeId ?? rootCauseService ?? 'checkout-service';
  const focusedNode = nodeMap.get(focusedId) ?? nodes[0];

  const getVisualState = (node: ServiceNode): HealthState => {
    if (rootCauseService === node.id) return 'critical';
    if (activeNodeId === node.id) return 'investigating';
    if (ruledOutServices.includes(node.id)) return 'healthy';
    return node.health;
  };

  // Compute upstream + downstream blast-radius membership for clicked node
  const blastEdgeIds = new Set<string>();
  const blastNodeIds = new Set<ServiceId>();
  if (selectedServiceFilter) {
    blastNodeIds.add(selectedServiceFilter);
    for (const edge of edges) {
      if (edge.from === selectedServiceFilter || edge.to === selectedServiceFilter) {
        blastEdgeIds.add(edge.id);
        blastNodeIds.add(edge.from);
        blastNodeIds.add(edge.to);
      }
    }
  }

  return (
    <section className="sonar-panel flex h-full flex-col rounded-lg p-4">
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-[#E6F8EC]">
            Service Topology & Blast-Radius Radar
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-[#7A9E86]">
            Click any node to highlight blast radius & filter Evidence Logs
          </p>
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px] text-[#84A98F]">
          {selectedServiceFilter && (
            <button
              type="button"
              onClick={() => onSelectServiceFilter(null)}
              className="flex items-center gap-1 rounded border border-[#00FF66]/40 bg-[#00FF66]/10 px-2 py-0.5 text-[10px] text-[#00FF66] transition-colors hover:bg-[#00FF66]/20 cursor-pointer"
            >
              <span>Filter: {selectedServiceFilter}</span>
              <X className="h-3 w-3" />
            </button>
          )}
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#00FF66]" />
            Healthy
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#D4FF00]" />
            Probe
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#FF3355]" />
            Alert
          </span>
        </div>
      </div>

      {/* Interactive SVG Sonar Map */}
      <div className="relative flex-1 overflow-hidden rounded-md border border-[#00FF66]/20 bg-[#020603]">
        <svg
          viewBox="0 0 560 360"
          className="h-full min-h-[295px] w-full select-none"
          role="img"
          aria-label="Interactive microservice blast-radius topology radar"
        >
          <defs>
            <radialGradient id="phosphorSweepGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(0, 255, 102, 0.25)" />
              <stop offset="100%" stopColor="rgba(0, 255, 102, 0)" />
            </radialGradient>
            <filter id="glowPhosphor" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="glowCrimsonKernel" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Concentric sonar range rings */}
          <g stroke="rgba(0, 255, 102, 0.1)" fill="none" strokeWidth="1">
            <circle cx="280" cy="180" r="68" />
            <circle cx="280" cy="180" r="128" />
            <circle cx="280" cy="180" r="188" strokeDasharray="3 5" />
            <line x1="20" y1="180" x2="540" y2="180" strokeDasharray="2 6" />
            <line x1="280" y1="12" x2="280" y2="348" strokeDasharray="2 6" />
          </g>

          <g fill="rgba(0, 255, 102, 0.32)" fontFamily="JetBrains Mono, monospace" fontSize="9">
            <text x="285" y="110">1 hop</text>
            <text x="285" y="50">2 hops</text>
          </g>

          {/* Rotating phosphor sweep */}
          <g className="animate-sonar-sweep">
            <path
              d="M280,180 L280,8 A172,172 0 0,1 398,58 Z"
              fill="url(#phosphorSweepGrad)"
              opacity="0.38"
            />
            <line
              x1="280"
              y1="180"
              x2="280"
              y2="8"
              stroke="rgba(0, 255, 102, 0.3)"
              strokeWidth="1"
            />
          </g>

          {/* Directional dependency edges with blast-radius highlight */}
          {edges.map((edge) => {
            const fromNode = nodeMap.get(edge.from);
            const toNode = nodeMap.get(edge.to);
            if (!fromNode || !toNode) return null;

            const isHop =
              activeHop && activeHop.from === edge.from && activeHop.to === edge.to;
            const inBlast = !selectedServiceFilter || blastEdgeIds.has(edge.id);
            const isBlastHighlight = selectedServiceFilter && blastEdgeIds.has(edge.id);
            const color = isHop
              ? '#D4FF00'
              : edge.state === 'critical'
                ? '#FF3355'
                : edge.state === 'degraded'
                  ? '#D4FF00'
                  : isBlastHighlight
                    ? '#00FF66'
                    : 'rgba(0, 255, 102, 0.42)';

            const midX = (fromNode.x + toNode.x) / 2;
            const midY = (fromNode.y + toNode.y) / 2;

            return (
              <g key={edge.id} opacity={inBlast ? 1 : 0.2}>
                <line
                  x1={fromNode.x}
                  y1={fromNode.y}
                  x2={toNode.x}
                  y2={toNode.y}
                  stroke={color}
                  strokeWidth={isHop || isBlastHighlight ? 2.8 : edge.state === 'critical' ? 2.5 : 1.5}
                  strokeOpacity={isHop || isBlastHighlight ? 1 : edge.state === 'healthy' ? 0.55 : 0.9}
                  filter={
                    isHop || edge.state === 'critical'
                      ? 'url(#glowCrimsonKernel)'
                      : isBlastHighlight
                        ? 'url(#glowPhosphor)'
                        : undefined
                  }
                />
                {(isHop || isBlastHighlight || edge.state === 'critical' || edge.state === 'degraded') && (
                  <line
                    x1={fromNode.x}
                    y1={fromNode.y}
                    x2={toNode.x}
                    y2={toNode.y}
                    stroke={isHop ? '#F3FF8A' : edge.state === 'critical' ? '#FF8098' : '#7BFFB1'}
                    strokeWidth={isHop ? 2 : 1.6}
                    strokeDasharray="6 8"
                    className="animate-dash-flow"
                  />
                )}
                <g transform={`translate(${midX}, ${midY})`}>
                  <rect
                    x="-28"
                    y="-9"
                    width="56"
                    height="17"
                    rx="3"
                    fill="#040b06"
                    stroke={color}
                    strokeOpacity="0.55"
                    strokeWidth="0.8"
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={edge.state === 'critical' ? '#FF8098' : isHop ? '#D4FF00' : '#A6DFB8'}
                    fontFamily="JetBrains Mono, monospace"
                    fontSize="8.5"
                  >
                    {edge.avgMs} ms
                  </text>
                </g>
              </g>
            );
          })}

          {/* Microservice nodes */}
          {nodes.map((node) => {
            const state = getVisualState(node);
            const color = HEALTH_COLOR[state];
            const isSelected = selectedServiceFilter === node.id;
            const inBlast = !selectedServiceFilter || blastNodeIds.has(node.id);
            const isRuledOut = ruledOutServices.includes(node.id);

            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() =>
                  onSelectServiceFilter(isSelected ? null : node.id)
                }
                opacity={inBlast ? 1 : 0.34}
                className="cursor-pointer transition-opacity duration-200"
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${node.name} status ${HEALTH_LABEL[state]}. Click to toggle blast-radius filter.`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectServiceFilter(isSelected ? null : node.id);
                  }
                }}
              >
                {/* Pulse ring */}
                <circle
                  r="24"
                  fill="none"
                  stroke={color}
                  strokeWidth={state === 'critical' ? 2.2 : isSelected ? 2 : 1.1}
                  strokeOpacity={state === 'critical' ? 0.9 : 0.45}
                  className={
                    state === 'critical' || isSelected
                      ? 'animate-sonar-ring-fast'
                      : 'animate-sonar-ring'
                  }
                />

                {isSelected && (
                  <circle
                    r="29"
                    fill="none"
                    stroke="#00FF66"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />
                )}

                <circle
                  r="20"
                  fill={
                    state === 'critical'
                      ? '#24070d'
                      : state === 'investigating'
                        ? '#1c1f06'
                        : '#06160b'
                  }
                  stroke={color}
                  strokeWidth={isSelected ? 2.6 : 1.8}
                  filter={
                    state === 'critical'
                      ? 'url(#glowCrimsonKernel)'
                      : 'url(#glowPhosphor)'
                  }
                />

                <circle r="5" fill={color} />

                <text
                  y="34"
                  textAnchor="middle"
                  fill="#E6F8EC"
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="10.5"
                  fontWeight="600"
                >
                  {node.name}
                </text>
                <text
                  y="46"
                  textAnchor="middle"
                  fill={isRuledOut ? '#00FF66' : color}
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="8.8"
                >
                  {isRuledOut
                    ? 'Ruled Out'
                    : `${node.p99LatencyMs}ms · ${node.errorRatePct.toFixed(1)}%`}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 font-mono text-[10px] text-[#00FF66]/70">
          <Crosshair className="h-3 w-3" />
          <span>
            {selectedServiceFilter
              ? `BLAST RADIUS: ${selectedServiceFilter} (${blastEdgeIds.size} linked edges)`
              : 'MESH: us-east-1 · 5/5 nodes online'}
          </span>
        </div>
      </div>

      {/* Selected Node Inspector Strip */}
      {focusedNode && (
        <div className="mt-3 grid grid-cols-2 gap-3 rounded-md border border-[#00FF66]/20 bg-[#040c06]/95 px-3.5 py-2.5 sm:grid-cols-5">
          <div className="col-span-2 flex items-center gap-2.5 sm:col-span-2">
            <Server
              className="h-4 w-4 shrink-0"
              style={{ color: HEALTH_COLOR[getVisualState(focusedNode)] }}
            />
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-semibold text-[#E6F8EC]">
                {focusedNode.name}
              </div>
              <div className="truncate font-mono text-[10px] text-[#7A9E86]">
                {focusedNode.pod} · {focusedNode.region}
              </div>
            </div>
          </div>
          <div>
            <div className="font-mono text-[10px] text-[#5C8069]">p99 Latency</div>
            <div className="font-mono text-xs font-semibold text-[#E6F8EC] tabular-nums">
              {focusedNode.p99LatencyMs} ms
            </div>
          </div>
          <div>
            <div className="font-mono text-[10px] text-[#5C8069]">5xx Rate</div>
            <div className="font-mono text-xs font-semibold text-[#E6F8EC] tabular-nums">
              {focusedNode.errorRatePct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div className="font-mono text-[10px] text-[#5C8069]">DB Pool</div>
            <div className="font-mono text-xs font-semibold text-[#E6F8EC] tabular-nums">
              {focusedNode.dbPoolPct}%
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
