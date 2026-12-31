import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';
import { useI18n } from '../i18n';

interface AnalogKnobProps {
  label: string;
  value: number; // 0..100
  physicalText: string;
  accent: 'sky' | 'indigo';
  disabled?: boolean;
  unwiredWarn?: string;
  onChange: (nextValue: number) => void;
}

const START_MATH_DEG = 225; // Q3 lower-left (7:30)
const SWEEP_CW_DEG = 270; // CW 270 deg -> Q4 lower-right (315 / -45 deg, 4:30)
const TICK_PERCENTS = [0, 25, 50, 75, 100] as const;

function clampPercent(val: number): number {
  return Math.max(0, Math.min(100, Math.round(val)));
}

function valueToMathDeg(pct: number): number {
  return START_MATH_DEG - (clampPercent(pct) / 100) * SWEEP_CW_DEG;
}

function polarToSvg(
  cx: number,
  cy: number,
  r: number,
  mathDeg: number
): { x: number; y: number } {
  const rad = (mathDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy - r * Math.sin(rad),
  };
}

function describeCwArc(
  cx: number,
  cy: number,
  r: number,
  startMathDeg: number,
  sweepCwDeg: number
): string {
  if (sweepCwDeg <= 0.01) return '';
  const clampedSweep = Math.min(359.99, sweepCwDeg);
  const endMathDeg = startMathDeg - clampedSweep;
  const start = polarToSvg(cx, cy, r, startMathDeg);
  const end = polarToSvg(cx, cy, r, endMathDeg);
  const largeArcFlag = clampedSweep > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Rotary potentiometer-style knob spanning 270° clockwise from 225° (Q3) to 315° (Q4).
 * Supports direct pointer dragging on the knob body and flanking CCW/CW hold buttons.
 */
export default function AnalogKnob({
  label,
  value,
  physicalText,
  accent,
  disabled = false,
  unwiredWarn,
  onChange,
}: AnalogKnobProps) {
  const { t } = useI18n();
  const clampedValue = clampPercent(value);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);
  const prevDragValRef = useRef(clampedValue);
  const valueRef = useRef(clampedValue);
  valueRef.current = clampedValue;

  const holdTimeoutRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const holdTicksRef = useRef(0);

  const clearHoldTimers = useCallback(() => {
    if (holdTimeoutRef.current !== null) {
      window.clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    holdTicksRef.current = 0;
  }, []);

  useEffect(() => {
    if (disabled) {
      draggingRef.current = false;
      clearHoldTimers();
    }
  }, [disabled, clearHoldTimers]);

  useEffect(() => () => clearHoldTimers(), [clearHoldTimers]);

  const commitValue = useCallback(
    (next: number) => {
      const clamped = clampPercent(next);
      valueRef.current = clamped;
      onChange(clamped);
    },
    [onChange]
  );

  const stepBy = useCallback(
    (delta: number) => {
      commitValue(valueRef.current + delta);
    },
    [commitValue]
  );

  const computeCwFromStart = (
    clientX: number,
    clientY: number
  ): { cwFromStart: number; dist: number } | null => {
    const el = svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = cy - clientY;
    const dist = Math.hypot(dx, dy);
    const mathDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const cwFromStart = (((START_MATH_DEG - mathDeg) % 360) + 360) % 360;
    return { cwFromStart, dist };
  };

  const handleKnobPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (disabled) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    prevDragValRef.current = valueRef.current;

    const hit = computeCwFromStart(e.clientX, e.clientY);
    if (!hit || hit.dist < 6) return;

    const nextVal =
      hit.cwFromStart <= SWEEP_CW_DEG
        ? clampPercent((hit.cwFromStart / SWEEP_CW_DEG) * 100)
        : hit.cwFromStart <= 315
        ? 100
        : 0;
    prevDragValRef.current = nextVal;
    commitValue(nextVal);
  };

  const handleKnobPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current || disabled) return;
    const hit = computeCwFromStart(e.clientX, e.clientY);
    if (!hit || hit.dist < 6) return;

    let nextVal: number;
    if (hit.cwFromStart > SWEEP_CW_DEG) {
      nextVal = prevDragValRef.current >= 50 ? 100 : 0;
    } else {
      const candidate = clampPercent((hit.cwFromStart / SWEEP_CW_DEG) * 100);
      if (prevDragValRef.current >= 85 && candidate <= 15) {
        nextVal = 100;
      } else if (prevDragValRef.current <= 15 && candidate >= 85) {
        nextVal = 0;
      } else {
        nextVal = candidate;
      }
    }

    if (nextVal !== prevDragValRef.current) {
      prevDragValRef.current = nextVal;
      commitValue(nextVal);
    }
  };

  const handleKnobPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleKnobDoubleClick = () => {
    if (disabled) return;
    commitValue(0);
  };

  const handleKnobWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    stepBy(e.deltaY < 0 ? step : -step);
  };

  const handleKnobKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (disabled) return;
    let handled = true;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') stepBy(1);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') stepBy(-1);
    else if (e.key === 'PageUp') stepBy(10);
    else if (e.key === 'PageDown') stepBy(-10);
    else if (e.key === 'Home') commitValue(0);
    else if (e.key === 'End') commitValue(100);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const handleHoldStart = (
    dir: -1 | 1,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    if (disabled) return;
    clearHoldTimers();
    e.currentTarget.setPointerCapture(e.pointerId);
    stepBy(dir);
    holdTimeoutRef.current = window.setTimeout(() => {
      holdIntervalRef.current = window.setInterval(() => {
        holdTicksRef.current += 1;
        const step = holdTicksRef.current > 12 ? 2 : 1;
        stepBy(dir * step);
      }, 65);
    }, 300);
  };

  const handleHoldEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    clearHoldTimers();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const accentHex = accent === 'sky' ? '#0ea5e9' : '#6366f1';
  const labelColorClass = accent === 'sky' ? 'text-sky-300' : 'text-indigo-300';
  const focusRingClass =
    accent === 'sky' ? 'focus:ring-sky-500/60' : 'focus:ring-indigo-500/60';

  const trackPath = describeCwArc(60, 60, 45, START_MATH_DEG, SWEEP_CW_DEG);
  const progressPath = describeCwArc(
    60,
    60,
    45,
    START_MATH_DEG,
    (clampedValue / 100) * SWEEP_CW_DEG
  );

  const needleMathDeg = valueToMathDeg(clampedValue);
  const needleInner = polarToSvg(60, 60, 14, needleMathDeg);
  const needleOuter = polarToSvg(60, 60, 29, needleMathDeg);
  const needleDot = polarToSvg(60, 60, 25, needleMathDeg);

  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg bg-slate-950/60 border border-slate-800/90 px-2.5 py-2.5">
      <span className={`text-xs font-medium text-center ${labelColorClass}`}>
        {label}
      </span>

      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          disabled={disabled}
          title={t('demo.knobDecHint')}
          aria-label={`${label} ${t('demo.knobDecHint')}`}
          onPointerDown={(e) => handleHoldStart(-1, e)}
          onPointerUp={handleHoldEnd}
          onPointerCancel={handleHoldEnd}
          onContextMenu={(e) => e.preventDefault()}
          className="w-8 h-8 rounded-full bg-slate-900 border border-slate-700 hover:border-slate-500 hover:bg-slate-800 active:scale-95 text-slate-200 flex items-center justify-center transition select-none touch-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <svg
          ref={svgRef}
          viewBox="0 0 120 120"
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedValue}
          aria-disabled={disabled}
          onPointerDown={handleKnobPointerDown}
          onPointerMove={handleKnobPointerMove}
          onPointerUp={handleKnobPointerUp}
          onPointerCancel={handleKnobPointerUp}
          onDoubleClick={handleKnobDoubleClick}
          onWheel={handleKnobWheel}
          onKeyDown={handleKnobKeyDown}
          className={`w-28 h-28 select-none touch-none outline-none rounded-full focus:ring-2 ${focusRingClass} ${
            disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {/* Outer 0%, 25%, 50%, 75%, 100% scale ticks */}
          {TICK_PERCENTS.map((pct) => {
            const deg = valueToMathDeg(pct);
            const p1 = polarToSvg(60, 60, 53, deg);
            const p2 = polarToSvg(60, 60, 57, deg);
            return (
              <line
                key={pct}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                className={
                  pct === 0 || pct === 100
                    ? 'stroke-slate-400'
                    : 'stroke-slate-600'
                }
                strokeWidth={pct === 0 || pct === 50 || pct === 100 ? 1.8 : 1.2}
                strokeLinecap="round"
              />
            );
          })}

          {/* 270 deg background arc track */}
          <path
            d={trackPath}
            fill="none"
            className="stroke-slate-800"
            strokeWidth={7}
            strokeLinecap="round"
          />

          {/* Active progress arc */}
          {progressPath && (
            <path
              d={progressPath}
              fill="none"
              stroke={accentHex}
              strokeWidth={7}
              strokeLinecap="round"
            />
          )}

          {/* Rotary knob body */}
          <circle
            cx={60}
            cy={60}
            r={34}
            className="fill-slate-950 stroke-slate-600"
            strokeWidth={1.6}
          />
          <circle
            cx={60}
            cy={60}
            r={28}
            className="fill-slate-900 stroke-slate-700"
            strokeWidth={1.2}
          />

          {/* Indicator needle + glowing tip dot */}
          <line
            x1={needleInner.x}
            y1={needleInner.y}
            x2={needleOuter.x}
            y2={needleOuter.y}
            stroke={accentHex}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          <circle cx={needleDot.x} cy={needleDot.y} r={2.2} fill={accentHex} />

          {/* Center percentage readout */}
          <text
            x={60}
            y={64}
            textAnchor="middle"
            className="fill-slate-100 text-[13px] font-mono font-bold pointer-events-none"
          >
            {clampedValue}%
          </text>
        </svg>

        <button
          type="button"
          disabled={disabled}
          title={t('demo.knobIncHint')}
          aria-label={`${label} ${t('demo.knobIncHint')}`}
          onPointerDown={(e) => handleHoldStart(1, e)}
          onPointerUp={handleHoldEnd}
          onPointerCancel={handleHoldEnd}
          onContextMenu={(e) => e.preventDefault()}
          className="w-8 h-8 rounded-full bg-slate-900 border border-slate-700 hover:border-slate-500 hover:bg-slate-800 active:scale-95 text-slate-200 flex items-center justify-center transition select-none touch-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="text-center space-y-0.5">
        <div className="text-xs font-mono text-slate-200">{physicalText}</div>
        {unwiredWarn && (
          <div className="text-[11px] font-sans text-rose-400">
            {unwiredWarn}
          </div>
        )}
      </div>
    </div>
  );
}
