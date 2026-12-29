import { type PointerEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  TrendingUp,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  type ControllerMode,
  type DualControlTopology,
} from '../modbus/registers';

export interface CurvePointParams {
  minA: number;
  maxA: number;
  deadbandPct: number;
}

export interface ChannelCurveConfig {
  label: string;
  strokeHex: string;
  badgeClassName: string;
  saved: CurvePointParams | null;
  draft: CurvePointParams | null;
}

export interface CurveDragPatch {
  minRaw?: number;
  maxRaw?: number;
  deadbandPct?: number;
}

interface StaticCurveChartProps {
  mode: ControllerMode;
  topology?: DualControlTopology;
  topologyChangedFromSaved?: boolean;
  embedded?: boolean;
  connected: boolean;
  busy: boolean;
  pendingCurveChangesCount?: number;
  channelA: ChannelCurveConfig;
  channelB?: ChannelCurveConfig;
  onDragChange: (channel: 'A' | 'B', patch: CurveDragPatch) => void;
  onApplyCurve?: () => void;
  onResetCurve?: () => void;
}

interface DragState {
  channel: 'A' | 'B';
  handle: 'min' | 'max';
}

interface PlotChannelItem {
  key: 'A' | 'B';
  config: ChannelCurveConfig;
}

const SVG_W_FULL = 640;
const SVG_W_SPLIT = 380;
const SVG_H = 236;
const PAD_LEFT = 48;
const PAD_RIGHT = 20;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;
const Y_MAX_A = 3.0;
const Y_TICKS = [0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
const CURVE_EXPANDED_STORAGE_KEY = 'sunstar-modbus-webapp:curve-expanded:v1';

const TOPOLOGY_META: Record<
  DualControlTopology,
  { badgeKey: 'curve.badgeMode1' | 'curve.badgeMode2' | 'curve.badgeMode3'; badgeClass: string }
> = {
  mode1: {
    badgeKey: 'curve.badgeMode1',
    badgeClass: 'bg-slate-800 border-slate-700 text-slate-300',
  },
  mode2: {
    badgeKey: 'curve.badgeMode2',
    badgeClass: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
  },
  mode3: {
    badgeKey: 'curve.badgeMode3',
    badgeClass: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
  },
};

export function evaluateCurveCurrentA(
  params: CurvePointParams,
  inputPct: number,
  topology: DualControlTopology = 'mode2',
  channel: 'A' | 'B' = 'A'
): number {
  if (topology === 'mode3') {
    if (channel === 'B') {
      const edge = 50 - params.deadbandPct;
      if (params.deadbandPct > 0) {
        if (inputPct > edge) return 0;
        const t =
          edge > 0 ? Math.min(1, Math.max(0, (edge - inputPct) / edge)) : 0;
        return params.minA + t * (params.maxA - params.minA);
      }
      if (inputPct >= 50) return 0;
      const t = Math.min(1, Math.max(0, (50 - inputPct) / 50));
      return params.minA + t * (params.maxA - params.minA);
    }

    const edge = 50 + params.deadbandPct;
    if (params.deadbandPct > 0) {
      if (inputPct < edge) return 0;
      const span = 100 - edge;
      const t =
        span > 0 ? Math.min(1, Math.max(0, (inputPct - edge) / span)) : 0;
      return params.minA + t * (params.maxA - params.minA);
    }
    if (inputPct <= 50) return 0;
    const t = Math.min(1, Math.max(0, (inputPct - 50) / 50));
    return params.minA + t * (params.maxA - params.minA);
  }

  if (params.deadbandPct > 0 && inputPct < params.deadbandPct) {
    return 0;
  }
  if (params.deadbandPct >= 100) {
    return params.minA;
  }
  const t = Math.min(
    1,
    Math.max(0, (inputPct - params.deadbandPct) / (100 - params.deadbandPct))
  );
  return params.minA + t * (params.maxA - params.minA);
}

function curvesDiffer(
  a: CurvePointParams | null,
  b: CurvePointParams | null
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.minA - b.minA) > 1e-4 ||
    Math.abs(a.maxA - b.maxA) > 1e-4 ||
    Math.abs(a.deadbandPct - b.deadbandPct) > 1e-4
  );
}

interface CurvePlotProps {
  mode: ControllerMode;
  effectiveTopology: DualControlTopology;
  topologyChangedFromSaved: boolean;
  busy: boolean;
  channels: PlotChannelItem[];
  svgWidth: number;
  headerLeft: ReactNode;
  headerRight?: ReactNode;
  onDragChange: (channel: 'A' | 'B', patch: CurveDragPatch) => void;
}

function CurvePlot({
  mode,
  effectiveTopology,
  topologyChangedFromSaved,
  busy,
  channels,
  svgWidth,
  headerLeft,
  headerRight,
  onDragChange,
}: CurvePlotProps) {
  const { t } = useI18n();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState<DragState | null>(null);
  const [topChannel, setTopChannel] = useState<'A' | 'B'>('A');

  const plotW = svgWidth - PAD_LEFT - PAD_RIGHT;

  const orderedChannels = useMemo(() => {
    if (channels.length === 2 && topChannel === 'A') {
      const a = channels.find((c) => c.key === 'A');
      const b = channels.find((c) => c.key === 'B');
      if (a && b) return [b, a];
    }
    return channels;
  }, [channels, topChannel]);

  const xGridTicks = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const xLabelTicks =
    effectiveTopology === 'mode3'
      ? [0, 20, 40, 50, 60, 80, 100]
      : [0, 20, 40, 60, 80, 100];

  const toX = (pct: number) =>
    Number((PAD_LEFT + (Math.min(100, Math.max(0, pct)) / 100) * plotW).toFixed(2));
  const toY = (amps: number) =>
    Number(
      (
        PAD_TOP +
        PLOT_H -
        (Math.min(Y_MAX_A, Math.max(0, amps)) / Y_MAX_A) * PLOT_H
      ).toFixed(2)
    );

  const buildCurvePath = (
    params: CurvePointParams,
    channel: 'A' | 'B'
  ): string => {
    if (effectiveTopology === 'mode3') {
      if (channel === 'B') {
        const edge = 50 - params.deadbandPct;
        if (params.deadbandPct > 0) {
          return `M ${toX(0)} ${toY(params.maxA)} L ${toX(edge)} ${toY(
            params.minA
          )} L ${toX(edge)} ${toY(0)} L ${toX(50)} ${toY(0)}`;
        }
        return `M ${toX(0)} ${toY(params.maxA)} L ${toX(50)} ${toY(
          params.minA
        )} L ${toX(50)} ${toY(0)}`;
      }

      const edge = 50 + params.deadbandPct;
      if (params.deadbandPct > 0) {
        return `M ${toX(50)} ${toY(0)} L ${toX(edge)} ${toY(0)} L ${toX(
          edge
        )} ${toY(params.minA)} L ${toX(100)} ${toY(params.maxA)}`;
      }
      return `M ${toX(50)} ${toY(0)} L ${toX(50)} ${toY(params.minA)} L ${toX(
        100
      )} ${toY(params.maxA)}`;
    }

    if (params.deadbandPct > 0) {
      return `M ${toX(0)} ${toY(0)} L ${toX(params.deadbandPct)} ${toY(
        0
      )} L ${toX(params.deadbandPct)} ${toY(params.minA)} L ${toX(100)} ${toY(
        params.maxA
      )}`;
    }
    return `M ${toX(0)} ${toY(params.minA)} L ${toX(100)} ${toY(params.maxA)}`;
  };

  const getHandles = (
    params: CurvePointParams,
    channel: 'A' | 'B'
  ): Array<{ handle: 'min' | 'max'; pct: number; amps: number }> => {
    if (effectiveTopology === 'mode3') {
      if (channel === 'B') {
        return [
          { handle: 'max', pct: 0, amps: params.maxA },
          { handle: 'min', pct: 50 - params.deadbandPct, amps: params.minA },
        ];
      }
      return [
        { handle: 'min', pct: 50 + params.deadbandPct, amps: params.minA },
        { handle: 'max', pct: 100, amps: params.maxA },
      ];
    }
    return [
      { handle: 'min', pct: params.deadbandPct, amps: params.minA },
      { handle: 'max', pct: 100, amps: params.maxA },
    ];
  };

  const clientToPlot = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    const pct = ((pt.x - PAD_LEFT) / plotW) * 100;
    const amps = ((PAD_TOP + PLOT_H - pt.y) / PLOT_H) * Y_MAX_A;
    return { pct, amps };
  };

  const handleStartDrag = (
    e: PointerEvent<SVGGElement>,
    channel: 'A' | 'B',
    handle: 'min' | 'max'
  ) => {
    if (busy) return;
    e.stopPropagation();
    const svg = svgRef.current;
    if (svg) {
      svg.setPointerCapture(e.pointerId);
    }
    setTopChannel(channel);
    setHoverPct(null);
    setDragging({ channel, handle });
  };

  const handleSvgPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const coords = clientToPlot(e.clientX, e.clientY);
    if (!coords) return;

    if (!dragging) {
      const pct = Math.round(Math.min(100, Math.max(0, coords.pct)));
      setHoverPct(pct);
      return;
    }

    const item = channels.find((c) => c.key === dragging.channel);
    const active = item?.config.draft ?? item?.config.saved;
    if (!active) return;

    const currentMinRaw = Math.round(active.minA * 100);
    const currentMaxRaw = Math.round(active.maxA * 100);

    if (dragging.handle === 'min') {
      const nextMinRaw = Math.max(
        0,
        Math.min(100, currentMaxRaw - 10, Math.round(coords.amps * 100))
      );
      let nextDeadband: number;
      if (effectiveTopology === 'mode3') {
        nextDeadband =
          dragging.channel === 'B'
            ? Math.max(0, Math.min(5, Math.round(50 - coords.pct)))
            : Math.max(0, Math.min(5, Math.round(coords.pct - 50)));
      } else {
        nextDeadband = Math.max(0, Math.min(5, Math.round(coords.pct)));
      }
      onDragChange(dragging.channel, {
        minRaw: nextMinRaw,
        deadbandPct: nextDeadband,
      });
    } else {
      const nextMaxRaw = Math.max(
        20,
        currentMinRaw + 10,
        Math.min(300, Math.round(coords.amps * 100))
      );
      onDragChange(dragging.channel, { maxRaw: nextMaxRaw });
    }
  };

  const handleSvgPointerEnd = (e: PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const svg = svgRef.current;
    if (svg && svg.hasPointerCapture(e.pointerId)) {
      svg.releasePointerCapture(e.pointerId);
    }
    setDragging(null);
  };

  // Dynamic floating readout anchored directly beside the dragged or hovered point
  const floatingTooltip = useMemo(() => {
    if (dragging) {
      const item = channels.find((c) => c.key === dragging.channel);
      const active = item?.config.draft ?? item?.config.saved;
      if (!item || !active) return null;
      const handlePt = getHandles(active, dragging.channel).find(
        (h) => h.handle === dragging.handle
      );
      if (!handlePt) return null;
      const x = toX(handlePt.pct);
      const y = toY(handlePt.amps);
      const text =
        dragging.handle === 'min'
          ? t('curve.draggingStart', {
              label: item.config.label,
              deadband: active.deadbandPct,
              minA: active.minA.toFixed(2),
            })
          : t('curve.draggingMax', {
              label: item.config.label,
              maxA: active.maxA.toFixed(2),
            });
      return {
        xPct: (x / svgWidth) * 100,
        yPct: (y / SVG_H) * 100,
        content: (
          <span style={{ color: item.config.strokeHex }} className="font-semibold">
            {text}
          </span>
        ),
      };
    }

    if (hoverPct !== null) {
      let targetItem: PlotChannelItem | undefined;
      if (effectiveTopology === 'mode3' && channels.length === 2) {
        targetItem =
          hoverPct < 50
            ? channels.find((c) => c.key === 'B')
            : channels.find((c) => c.key === 'A');
      } else {
        targetItem = channels[0];
      }
      if (!targetItem) return null;
      const active = targetItem.config.draft ?? targetItem.config.saved;
      if (!active) return null;
      const yVal = evaluateCurveCurrentA(
        active,
        hoverPct,
        effectiveTopology,
        targetItem.key
      );
      const x = toX(hoverPct);
      const y = toY(yVal);
      const showPrefix = mode === 'dual' && channels.length > 1;
      return {
        xPct: (x / svgWidth) * 100,
        yPct: (y / SVG_H) * 100,
        content: (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-slate-400">
              {t('curve.hoverInput', { pct: hoverPct })}
            </span>
            <span
              style={{ color: targetItem.config.strokeHex }}
              className="font-semibold"
            >
              {showPrefix ? `${targetItem.key}: ` : ''}
              {yVal.toFixed(2)} A
            </span>
          </span>
        ),
      };
    }

    return null;
  }, [dragging, hoverPct, channels, effectiveTopology, mode, svgWidth, t]);

  const tooltipTransform = floatingTooltip
    ? `${
        floatingTooltip.xPct > 68
          ? 'translateX(calc(-100% - 10px))'
          : floatingTooltip.xPct < 24
          ? 'translateX(10px)'
          : 'translateX(-50%)'
      } ${
        floatingTooltip.yPct < 26
          ? 'translateY(12px)'
          : 'translateY(calc(-100% - 10px))'
      }`
    : undefined;

  return (
    <div className="rounded-lg bg-slate-950/80 border border-slate-800/90 p-2.5 space-y-2">
      {/* Fixed summary tag bar directly above this curve */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">{headerLeft}</div>
        {headerRight && (
          <div className="flex flex-wrap items-center gap-2">{headerRight}</div>
        )}
      </div>

      {/* SVG Canvas with floating point-anchored readout */}
      <div className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgWidth} ${SVG_H}`}
          className="w-full h-auto block select-none touch-none"
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerEnd}
          onPointerCancel={handleSvgPointerEnd}
          onPointerLeave={() => {
            if (!dragging) setHoverPct(null);
          }}
        >
          {/* Horizontal gridlines & Y labels */}
          {Y_TICKS.map((tick) => {
            const y = toY(tick);
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={svgWidth - PAD_RIGHT}
                  y2={y}
                  stroke={
                    tick === 0
                      ? 'var(--curve-grid-axis)'
                      : 'var(--curve-grid-major)'
                  }
                  strokeWidth={1}
                />
                <text
                  x={PAD_LEFT - 8}
                  y={y + 3}
                  textAnchor="end"
                  fill="var(--curve-label)"
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                >
                  {tick.toFixed(1)}A
                </text>
              </g>
            );
          })}

          {/* Vertical gridlines */}
          {xGridTicks.map((pct) => {
            const x = toX(pct);
            const isMode3Center = effectiveTopology === 'mode3' && pct === 50;
            return (
              <line
                key={`x-grid-${pct}`}
                x1={x}
                y1={PAD_TOP}
                x2={x}
                y2={PAD_TOP + PLOT_H}
                stroke={
                  isMode3Center
                    ? 'var(--curve-grid-center)'
                    : pct === 0
                    ? 'var(--curve-grid-axis)'
                    : pct % 20 === 0
                    ? 'var(--curve-grid-major)'
                    : 'var(--curve-grid-minor)'
                }
                strokeDasharray={isMode3Center ? '4 3' : undefined}
                strokeWidth={1}
              />
            );
          })}

          {/* X labels */}
          {xLabelTicks.map((pct) => {
            const isMode3Center = effectiveTopology === 'mode3' && pct === 50;
            return (
              <text
                key={`x-label-${pct}`}
                x={toX(pct)}
                y={SVG_H - 8}
                textAnchor="middle"
                fill={
                  isMode3Center
                    ? 'var(--curve-label-strong)'
                    : 'var(--curve-label)'
                }
                fontWeight={isMode3Center ? '600' : '400'}
                fontSize="10"
                fontFamily="ui-monospace, monospace"
              >
                {pct}%
              </text>
            );
          })}

          {effectiveTopology === 'mode3' && (
            <text
              x={toX(50)}
              y={PAD_TOP + 10}
              textAnchor="middle"
              fill="var(--curve-label)"
              fontSize="10"
            >
              {t('curve.neutral50')}
            </text>
          )}

          {/* Curves & draggable handles */}
          {orderedChannels.map(({ key, config }) => {
            const hasDiff =
              !topologyChangedFromSaved &&
              curvesDiffer(config.saved, config.draft);
            const active = config.draft ?? config.saved;

            return (
              <g key={key}>
                {hasDiff && config.saved && (
                  <path
                    d={buildCurvePath(config.saved, key)}
                    fill="none"
                    stroke={config.strokeHex}
                    strokeWidth={1.75}
                    strokeDasharray="5 4"
                    opacity={0.4}
                  />
                )}

                {active && (
                  <>
                    <path
                      d={buildCurvePath(active, key)}
                      fill="none"
                      stroke={config.strokeHex}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {getHandles(active, key).map((pt) => {
                      const isActiveDrag =
                        dragging?.channel === key &&
                        dragging.handle === pt.handle;
                      const cx = toX(pt.pct);
                      const cy = toY(pt.amps);
                      return (
                        <g
                          key={`handle-${key}-${pt.handle}`}
                          onPointerDown={(e) =>
                            handleStartDrag(e, key, pt.handle)
                          }
                          className={
                            busy
                              ? 'cursor-not-allowed'
                              : isActiveDrag
                              ? 'cursor-grabbing'
                              : pt.handle === 'max'
                              ? 'cursor-ns-resize'
                              : 'cursor-move'
                          }
                        >
                          {/* Generous invisible hit target */}
                          <circle cx={cx} cy={cy} r={13} fill="transparent" />
                          {isActiveDrag && (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={10}
                              fill={config.strokeHex}
                              fillOpacity={0.22}
                            />
                          )}
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isActiveDrag ? 6.5 : 5}
                            fill={
                              pt.handle === 'max'
                                ? config.strokeHex
                                : 'var(--curve-handle-bg)'
                            }
                            stroke={
                              isActiveDrag
                                ? 'var(--curve-handle-active-stroke)'
                                : config.strokeHex
                            }
                            strokeWidth={2}
                          />
                        </g>
                      );
                    })}
                  </>
                )}
              </g>
            );
          })}

          {/* Hover guide line (hidden while dragging) */}
          {!dragging && hoverPct !== null && (
            <g pointerEvents="none">
              <line
                x1={toX(hoverPct)}
                y1={PAD_TOP}
                x2={toX(hoverPct)}
                y2={PAD_TOP + PLOT_H}
                stroke="var(--curve-hover-line)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {orderedChannels.map(({ key, config }) => {
                const active = config.draft ?? config.saved;
                if (!active) return null;
                if (effectiveTopology === 'mode3') {
                  if (key === 'B' && hoverPct > 50) return null;
                  if (key === 'A' && hoverPct < 50) return null;
                }
                const yVal = evaluateCurveCurrentA(
                  active,
                  hoverPct,
                  effectiveTopology,
                  key
                );
                return (
                  <circle
                    key={`hover-${key}`}
                    cx={toX(hoverPct)}
                    cy={toY(yVal)}
                    r={3.5}
                    fill="var(--curve-hover-dot-bg)"
                    stroke={config.strokeHex}
                    strokeWidth={1.75}
                  />
                );
              })}
            </g>
          )}
        </svg>

        {/* Point-following dynamic readout */}
        {floatingTooltip && (
          <div
            style={{
              left: `${floatingTooltip.xPct}%`,
              top: `${floatingTooltip.yPct}%`,
              transform: tooltipTransform,
            }}
            className="pointer-events-none absolute z-20 px-2 py-1 rounded-md bg-slate-900/95 border border-slate-700 shadow-lg text-[11px] font-mono whitespace-nowrap"
          >
            {floatingTooltip.content}
          </div>
        )}
      </div>
    </div>
  );
}

export default function StaticCurveChart({
  mode,
  topology,
  topologyChangedFromSaved = false,
  embedded = false,
  connected,
  busy,
  pendingCurveChangesCount = 0,
  channelA,
  channelB,
  onDragChange,
  onApplyCurve,
  onResetCurve,
}: StaticCurveChartProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(CURVE_EXPANDED_STORAGE_KEY);
      if (saved === '0') return false;
      if (saved === '1') return true;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });
  const isExpanded = embedded || expanded;

  const handleToggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CURVE_EXPANDED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  };

  const effectiveTopology: DualControlTopology =
    mode === 'dual' ? topology ?? 'mode2' : 'mode1';

  const isSplitMode2 =
    mode === 'dual' && Boolean(channelB) && effectiveTopology === 'mode2';

  const activeChannels = useMemo<PlotChannelItem[]>(() => {
    const list: PlotChannelItem[] = [{ key: 'A', config: channelA }];
    if (mode === 'dual' && effectiveTopology !== 'mode1' && channelB) {
      list.push({ key: 'B', config: channelB });
    }
    return list;
  }, [mode, effectiveTopology, channelA, channelB]);

  const hasAnyCurveData =
    Boolean(channelA.draft ?? channelA.saved) ||
    Boolean(
      mode === 'dual' &&
        effectiveTopology !== 'mode1' &&
        (channelB?.draft ?? channelB?.saved)
    );

  const hasAnyComparison =
    !topologyChangedFromSaved &&
    activeChannels.some(({ config }) => curvesDiffer(config.saved, config.draft));

  const topologyMeta = TOPOLOGY_META[effectiveTopology];

  const renderChannelTag = (key: 'A' | 'B', config: ChannelCurveConfig) => {
    const active = config.draft ?? config.saved;
    if (!active) return null;
    const isEdited =
      !topologyChangedFromSaved && curvesDiffer(config.saved, config.draft);
    const rangeLabel =
      effectiveTopology === 'mode3'
        ? key === 'B'
          ? ` (0 ~ ${50 - active.deadbandPct}%)`
          : ` (${50 + active.deadbandPct} ~ 100%)`
        : '';
    return (
      <div
        key={`tag-${key}`}
        className={`inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg border ${config.badgeClassName}`}
      >
        <span className="font-semibold">
          {config.label}
          {rangeLabel}
        </span>
        <span className="font-mono">
          {t('curve.tagSummary', {
            deadband: active.deadbandPct,
            minA: active.minA.toFixed(2),
            maxA: active.maxA.toFixed(2),
          })}
        </span>
        {isEdited && (
          <span className="text-[11px] text-amber-300">
            {t('curve.tagUnapplied')}
          </span>
        )}
      </div>
    );
  };

  return (
    <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <TrendingUp className="w-5 h-5 text-sky-400 shrink-0" />
          <h2 className="text-base font-semibold text-white">
            {t('curve.title')}
          </h2>
          {mode === 'dual' && hasAnyCurveData && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${topologyMeta.badgeClass}`}
            >
              {t(topologyMeta.badgeKey)}
            </span>
          )}
          {topologyChangedFromSaved && (
            <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
              {t('curve.modePreviewUnsaved')}
            </span>
          )}
          {hasAnyComparison && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
              {t('curve.legendCompare')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!embedded && hasAnyCurveData && (
            <>
              <button
                type="button"
                disabled={!connected || busy || pendingCurveChangesCount === 0}
                onClick={onApplyCurve}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
              >
                <Check className="w-3.5 h-3.5" />
                {t('curve.applyBtn')}
                {pendingCurveChangesCount > 0 ? ` (${pendingCurveChangesCount})` : ''}
              </button>

              {pendingCurveChangesCount > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onResetCurve}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-3 h-3" />
                  {t('curve.resetBtn')}
                </button>
              )}
            </>
          )}

          {!embedded && (
            <button
              type="button"
              onClick={handleToggleExpanded}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-700 transition cursor-pointer"
            >
              {expanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  {t('curve.collapse')}
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  {t('curve.expand')}
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {isExpanded && (
        <>
          {!hasAnyCurveData ? (
            <div className="h-40 flex items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/50 text-xs text-slate-500">
              {t('curve.emptyPrompt')}
            </div>
          ) : (
            <div className="space-y-2.5">
              {isSplitMode2 && channelB ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <CurvePlot
                    mode={mode}
                    effectiveTopology={effectiveTopology}
                    topologyChangedFromSaved={topologyChangedFromSaved}
                    busy={busy}
                    channels={[{ key: 'A', config: channelA }]}
                    svgWidth={SVG_W_SPLIT}
                    headerLeft={renderChannelTag('A', channelA)}
                    onDragChange={onDragChange}
                  />
                  <CurvePlot
                    mode={mode}
                    effectiveTopology={effectiveTopology}
                    topologyChangedFromSaved={topologyChangedFromSaved}
                    busy={busy}
                    channels={[{ key: 'B', config: channelB }]}
                    svgWidth={SVG_W_SPLIT}
                    headerLeft={renderChannelTag('B', channelB)}
                    onDragChange={onDragChange}
                  />
                </div>
              ) : effectiveTopology === 'mode3' && channelB ? (
                <CurvePlot
                  mode={mode}
                  effectiveTopology={effectiveTopology}
                  topologyChangedFromSaved={topologyChangedFromSaved}
                  busy={busy}
                  channels={[
                    { key: 'B', config: channelB },
                    { key: 'A', config: channelA },
                  ]}
                  svgWidth={SVG_W_FULL}
                  headerLeft={renderChannelTag('B', channelB)}
                  headerRight={renderChannelTag('A', channelA)}
                  onDragChange={onDragChange}
                />
              ) : (
                <CurvePlot
                  mode={mode}
                  effectiveTopology={effectiveTopology}
                  topologyChangedFromSaved={topologyChangedFromSaved}
                  busy={busy}
                  channels={[{ key: 'A', config: channelA }]}
                  svgWidth={SVG_W_FULL}
                  headerLeft={
                    <>
                      {renderChannelTag('A', channelA)}
                      {mode === 'dual' && effectiveTopology === 'mode1' && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-800/70 text-slate-400">
                          {t('curve.tagBMode1Disabled')}
                        </span>
                      )}
                    </>
                  }
                  onDragChange={onDragChange}
                />
              )}

              <div className="flex justify-end text-[11px] text-slate-400">
                <span>
                  {embedded ? t('curve.hintEmbedded') : t('curve.hintStandalone')}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
