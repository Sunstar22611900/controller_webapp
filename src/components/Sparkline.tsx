import { useMemo } from 'react';
import { useI18n } from '../i18n';

export interface SparklinePoint {
  ts: number;
  value: number;
}

interface SparklineProps {
  points: SparklinePoint[];
  nowTs: number;
  isPolling: boolean;
  windowMs?: number;
  gapThresholdMs?: number;
  min?: number;
  max?: number;
  strokeClassName?: string;
  gradientId: string;
  height?: number;
  emptyLabel?: string;
}

const SVG_WIDTH = 240;
const SVG_HEIGHT = 48;
const Y_PAD_TOP = 3;
const Y_PAD_BOTTOM = 3;

export default function Sparkline({
  points,
  nowTs,
  isPolling,
  windowMs = 60_000,
  gapThresholdMs = 2500,
  min = 0,
  max,
  strokeClassName = 'text-sky-400',
  gradientId,
  height = 48,
  emptyLabel,
}: SparklineProps) {
  const { t } = useI18n();
  const resolvedEmptyLabel = emptyLabel ?? t('spark.empty');
  const chart = useMemo(() => {
    if (points.length === 0) return null;

    const latestDataTs = points[points.length - 1].ts;
    const rightTs = Math.max(nowTs, latestDataTs);
    const xSpan = windowMs;
    const xStart = rightTs - xSpan;

    const firstInWindowIdx = points.findIndex((p) => p.ts >= xStart);
    const rawSegments: SparklinePoint[][] = [];
    const rawGaps: Array<{ startTs: number; endTs: number }> = [];

    if (firstInWindowIdx === -1) {
      rawGaps.push({ startTs: xStart, endTs: rightTs });
    } else {
      const visible: SparklinePoint[] = [];
      const prev = firstInWindowIdx > 0 ? points[firstInWindowIdx - 1] : null;
      if (prev) {
        if (points[firstInWindowIdx].ts - prev.ts <= gapThresholdMs) {
          visible.push(prev);
        } else {
          rawGaps.push({ startTs: xStart, endTs: points[firstInWindowIdx].ts });
        }
      }
      for (let i = firstInWindowIdx; i < points.length; i++) {
        visible.push(points[i]);
      }

      let currentSeg: SparklinePoint[] = [visible[0]];
      for (let i = 1; i < visible.length; i++) {
        if (visible[i].ts - visible[i - 1].ts > gapThresholdMs) {
          rawSegments.push(currentSeg);
          rawGaps.push({ startTs: visible[i - 1].ts, endTs: visible[i].ts });
          currentSeg = [visible[i]];
        } else {
          currentSeg.push(visible[i]);
        }
      }
      rawSegments.push(currentSeg);

      const lastPoint = visible[visible.length - 1];
      if (
        (!isPolling && rightTs > lastPoint.ts) ||
        rightTs - lastPoint.ts > gapThresholdMs
      ) {
        rawGaps.push({
          startTs: Math.max(xStart, lastPoint.ts),
          endTs: rightTs,
        });
      }
    }

    const yMin = min;
    let yMax = Math.max(max ?? 0, yMin + 1);
    for (const seg of rawSegments) {
      for (const p of seg) {
        if (p.value > yMax) yMax = p.value;
      }
    }
    const ySpan = yMax - yMin;
    const drawableHeight = SVG_HEIGHT - Y_PAD_TOP - Y_PAD_BOTTOM;

    const toX = (ts: number) =>
      Number((((ts - xStart) / xSpan) * SVG_WIDTH).toFixed(2));
    const toY = (value: number) => {
      const yRatio = Math.min(1, Math.max(0, (value - yMin) / ySpan));
      return Number((SVG_HEIGHT - Y_PAD_BOTTOM - yRatio * drawableHeight).toFixed(2));
    };

    const segments = rawSegments.map((seg) => {
      const coords = seg.map((p) => ({ x: toX(p.ts), y: toY(p.value) }));
      if (coords.length === 1) {
        return {
          singlePoint: coords[0],
          linePath: null,
          areaPath: null,
        };
      }
      const linePath = coords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
        .join(' ');
      const first = coords[0];
      const last = coords[coords.length - 1];
      const areaPath = `${linePath} L ${last.x} ${SVG_HEIGHT} L ${first.x} ${SVG_HEIGHT} Z`;
      return {
        singlePoint: null,
        linePath,
        areaPath,
      };
    });

    const gaps = rawGaps
      .map((gap) => {
        const x1 = Math.max(0, toX(gap.startTs));
        const x2 = Math.min(SVG_WIDTH, toX(gap.endTs));
        const width = Number((x2 - x1).toFixed(2));
        return width > 0.5 ? { x: x1, width } : null;
      })
      .filter((g): g is { x: number; width: number } => g !== null);

    return {
      segments,
      gaps,
      noPointsInWindow: rawSegments.length === 0,
    };
  }, [points, nowTs, isPolling, windowMs, gapThresholdMs, min, max]);

  if (!chart) {
    return (
      <div
        style={{ height }}
        className="mt-2 flex items-center justify-center rounded border border-dashed border-slate-800/80 text-[11px] text-slate-500"
      >
        {resolvedEmptyLabel}
      </div>
    );
  }

  const gapPatternId = `${gradientId}-gap`;

  return (
    <div className={`relative mt-2 w-full overflow-hidden rounded ${strokeClassName}`}>
      <svg
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        preserveAspectRatio="none"
        style={{ height }}
        className="w-full block"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.25" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          <pattern
            id={gapPatternId}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="6" height="6" fill="rgba(148, 163, 184, 0.12)" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              stroke="rgba(148, 163, 184, 0.22)"
              strokeWidth="2"
            />
          </pattern>
        </defs>

        {[60, 120, 180].map((gridX) => (
          <line
            key={`grid-${gridX}`}
            x1={gridX}
            y1={0}
            x2={gridX}
            y2={SVG_HEIGHT}
            stroke="rgba(148, 163, 184, 0.08)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {chart.gaps.map((gap, idx) => (
          <rect
            key={`gap-${idx}`}
            x={gap.x}
            y={0}
            width={gap.width}
            height={SVG_HEIGHT}
            fill={`url(#${gapPatternId})`}
          />
        ))}

        {chart.segments.map((seg, idx) =>
          seg.singlePoint ? (
            <circle
              key={`seg-${idx}`}
              cx={seg.singlePoint.x}
              cy={seg.singlePoint.y}
              r={2.5}
              fill="currentColor"
            />
          ) : (
            <g key={`seg-${idx}`}>
              {seg.areaPath && (
                <path d={seg.areaPath} fill={`url(#${gradientId})`} />
              )}
              {seg.linePath && (
                <path
                  d={seg.linePath}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          )
        )}
      </svg>

      {chart.noPointsInWindow && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-400">
          {!isPolling ? t('spark.paused') : t('spark.waiting')}
        </div>
      )}
    </div>
  );
}
