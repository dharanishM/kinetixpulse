import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TelemetryPoint } from '../../shared/types.ts';

interface TelemetryChartsProps {
  history: TelemetryPoint[];
  thresholds: {
    p99LatencyMs: number;
    errorRatePct: number;
    dbPoolPct: number;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{ value: number; name: string; color: string }>;
  unit: string;
}

function KernelTooltip({ active, label, payload, unit }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0];
  return (
    <div className="rounded border border-[#00FF66]/45 bg-[#040c06]/95 px-2.5 py-1.5 font-mono text-[11px] shadow-lg">
      <div className="text-[#7A9E86]">{label}</div>
      <div className="font-semibold text-[#E6F8EC] tabular-nums">
        {item.value} {unit}
      </div>
    </div>
  );
}

export function TelemetryCharts({ history, thresholds }: TelemetryChartsProps) {
  const latest = history[history.length - 1];
  const p99Breached = (latest?.p99LatencyMs ?? 0) > thresholds.p99LatencyMs;
  const errBreached = (latest?.errorRatePct ?? 0) > thresholds.errorRatePct;
  const poolBreached = (latest?.dbPoolPct ?? 0) > thresholds.dbPoolPct;

  return (
    <section className="flex h-full flex-col gap-3">
      {/* p99 Latency Stream */}
      <div className="sonar-panel flex-1 rounded-lg p-3.5">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#E6F8EC]">API p99 Latency</h3>
            <p className="font-mono text-[10px] text-[#6B9077]">
              Threshold {thresholds.p99LatencyMs} ms
            </p>
          </div>
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            <span
              className={`text-lg font-semibold ${
                p99Breached ? 'text-[#FF3355]' : 'text-[#00FF66]'
              }`}
            >
              {latest?.p99LatencyMs ?? 0}
            </span>
            <span className="text-[10px] text-[#7A9E86]">ms</span>
          </div>
        </div>
        <div className="h-[108px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={history} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id="p99GradKernel" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="5%"
                    stopColor={p99Breached ? '#FF3355' : '#00FF66'}
                    stopOpacity={0.34}
                  />
                  <stop
                    offset="95%"
                    stopColor={p99Breached ? '#FF3355' : '#00FF66'}
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(0,255,102,0.08)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<KernelTooltip unit="ms" />} />
              <ReferenceLine
                y={thresholds.p99LatencyMs}
                stroke="#D4FF00"
                strokeDasharray="4 4"
                strokeOpacity={0.75}
              />
              <Area
                type="monotone"
                dataKey="p99LatencyMs"
                stroke={p99Breached ? '#FF3355' : '#00FF66'}
                strokeWidth={2}
                fill="url(#p99GradKernel)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Error Rate & DB Pool split row */}
      <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
        {/* 5xx Error Rate */}
        <div className="sonar-panel rounded-lg p-3.5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#E6F8EC]">5xx Error Rate</h3>
              <p className="font-mono text-[10px] text-[#6B9077]">
                Threshold {thresholds.errorRatePct}%
              </p>
            </div>
            <div className="flex items-baseline gap-0.5 font-mono tabular-nums">
              <span
                className={`text-lg font-semibold ${
                  errBreached ? 'text-[#FF3355]' : 'text-[#00FF66]'
                }`}
              >
                {(latest?.errorRatePct ?? 0).toFixed(2)}
              </span>
              <span className="text-[10px] text-[#7A9E86]">%</span>
            </div>
          </div>
          <div className="h-[108px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                <defs>
                  <linearGradient id="errGradKernel" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={errBreached ? '#FF3355' : '#00FF66'}
                      stopOpacity={0.34}
                    />
                    <stop
                      offset="95%"
                      stopColor={errBreached ? '#FF3355' : '#00FF66'}
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(0,255,102,0.08)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<KernelTooltip unit="%" />} />
                <ReferenceLine
                  y={thresholds.errorRatePct}
                  stroke="#D4FF00"
                  strokeDasharray="4 4"
                  strokeOpacity={0.75}
                />
                <Area
                  type="monotone"
                  dataKey="errorRatePct"
                  stroke={errBreached ? '#FF3355' : '#00FF66'}
                  strokeWidth={2}
                  fill="url(#errGradKernel)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* DB Connection Pool */}
        <div className="sonar-panel rounded-lg p-3.5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#E6F8EC]">DB Pool Utilization</h3>
              <p className="font-mono text-[10px] text-[#6B9077]">
                Threshold {thresholds.dbPoolPct}%
              </p>
            </div>
            <div className="flex items-baseline gap-0.5 font-mono tabular-nums">
              <span
                className={`text-lg font-semibold ${
                  poolBreached
                    ? 'text-[#FF3355]'
                    : latest && latest.dbPoolPct >= 65
                      ? 'text-[#D4FF00]'
                      : 'text-[#00FF66]'
                }`}
              >
                {latest?.dbPoolPct ?? 0}
              </span>
              <span className="text-[10px] text-[#7A9E86]">%</span>
            </div>
          </div>
          <div className="h-[108px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
                <defs>
                  <linearGradient id="poolGradKernel" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={poolBreached ? '#FF3355' : latest && latest.dbPoolPct >= 65 ? '#D4FF00' : '#00FF66'}
                      stopOpacity={0.32}
                    />
                    <stop
                      offset="95%"
                      stopColor={poolBreached ? '#FF3355' : '#00FF66'}
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(0,255,102,0.08)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fill: '#5C8069', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<KernelTooltip unit="%" />} />
                <ReferenceLine
                  y={thresholds.dbPoolPct}
                  stroke="#FF3355"
                  strokeDasharray="4 4"
                  strokeOpacity={0.75}
                />
                <Area
                  type="monotone"
                  dataKey="dbPoolPct"
                  stroke={
                    poolBreached
                      ? '#FF3355'
                      : latest && latest.dbPoolPct >= 65
                        ? '#D4FF00'
                        : '#00FF66'
                  }
                  strokeWidth={2}
                  fill="url(#poolGradKernel)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
}
