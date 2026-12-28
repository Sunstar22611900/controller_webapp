import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { useI18n } from '../i18n';

interface DualRangeSliderProps {
  minRaw: number;
  maxRaw: number;
  disabled: boolean;
  accent?: 'sky' | 'indigo';
  onChangePreview: (which: 'min' | 'max', nextRaw: number) => void;
  onCommit: (which: 'min' | 'max', finalRaw: number) => void;
}

const TOTAL_RAW_MAX = 300; // 3.00 A
const MIN_CURRENT_HARD_MAX = 100; // 1.00 A
const MAX_CURRENT_HARD_MIN = 20; // 0.20 A
const MIN_GAP_RAW = 10; // 0.10 A

export default function DualRangeSlider({
  minRaw,
  maxRaw,
  disabled,
  accent = 'sky',
  onChangePreview,
  onCommit,
}: DualRangeSliderProps) {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activeThumbRef = useRef<'min' | 'max' | null>(null);
  const latestRawRef = useRef<number>(0);
  const [activeThumb, setActiveThumb] = useState<'min' | 'max' | null>(null);

  const safeMin = Math.max(0, Math.min(MIN_CURRENT_HARD_MAX, minRaw));
  const safeMax = Math.max(MAX_CURRENT_HARD_MIN, Math.min(TOTAL_RAW_MAX, maxRaw));

  const minUpperBound = Math.max(0, Math.min(MIN_CURRENT_HARD_MAX, safeMax - MIN_GAP_RAW));
  const maxLowerBound = Math.min(
    TOTAL_RAW_MAX,
    Math.max(MAX_CURRENT_HARD_MIN, safeMin + MIN_GAP_RAW)
  );

  const clampForThumb = (which: 'min' | 'max', raw: number): number => {
    if (which === 'min') {
      return Math.min(minUpperBound, Math.max(0, raw));
    }
    return Math.min(TOTAL_RAW_MAX, Math.max(maxLowerBound, raw));
  };

  const clientXToRaw = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(ratio * TOTAL_RAW_MAX);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const targetThumb = (e.target as HTMLElement).dataset.thumb;
    const pointerRaw = clientXToRaw(e.clientX);

    let which: 'min' | 'max';
    if (targetThumb === 'min' || targetThumb === 'max') {
      which = targetThumb;
    } else {
      const distMin = Math.abs(pointerRaw - safeMin);
      const distMax = Math.abs(pointerRaw - safeMax);
      if (distMin === distMax) {
        which = pointerRaw >= safeMax ? 'max' : 'min';
      } else {
        which = distMin < distMax ? 'min' : 'max';
      }
    }

    const nextRaw = clampForThumb(which, pointerRaw);
    activeThumbRef.current = which;
    latestRawRef.current = nextRaw;
    setActiveThumb(which);
    e.currentTarget.setPointerCapture(e.pointerId);
    onChangePreview(which, nextRaw);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const which = activeThumbRef.current;
    if (!which || disabled) return;
    const nextRaw = clampForThumb(which, clientXToRaw(e.clientX));
    if (nextRaw !== latestRawRef.current) {
      latestRawRef.current = nextRaw;
      onChangePreview(which, nextRaw);
    }
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    const which = activeThumbRef.current;
    if (!which) return;
    const finalRaw = latestRawRef.current;
    activeThumbRef.current = null;
    setActiveThumb(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onCommit(which, finalRaw);
  };

  const handleKeyDown = (which: 'min' | 'max', e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const current = which === 'min' ? safeMin : safeMax;
    const step = e.shiftKey ? 10 : 1;
    let next: number | null = null;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = current - step;
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = current + step;
    } else if (e.key === 'Home') {
      next = which === 'min' ? 0 : maxLowerBound;
    } else if (e.key === 'End') {
      next = which === 'min' ? minUpperBound : TOTAL_RAW_MAX;
    }

    if (next === null) return;
    e.preventDefault();
    const clamped = clampForThumb(which, next);
    if (clamped !== current) {
      onChangePreview(which, clamped);
      onCommit(which, clamped);
    }
  };

  const minPct = (safeMin / TOTAL_RAW_MAX) * 100;
  const maxPct = (safeMax / TOTAL_RAW_MAX) * 100;
  const activeBarColor = disabled
    ? 'bg-slate-600'
    : accent === 'indigo'
    ? 'bg-indigo-500'
    : 'bg-sky-500';
  const thumbRingColor =
    accent === 'indigo' ? 'border-indigo-400' : 'border-sky-400';
  const maxThumbBg = disabled
    ? 'bg-slate-500 border-slate-300'
    : accent === 'indigo'
    ? 'bg-indigo-400 border-white'
    : 'bg-sky-400 border-white';

  return (
    <div
      ref={trackRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      className={`relative h-5 flex items-center select-none touch-none ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      {/* Background track */}
      <div className="relative h-1.5 w-full rounded-full bg-slate-800">
        {/* 1.00 A (min current hard cap) reference tick */}
        <div
          title={t('slider.minTickTitle')}
          style={{ left: `${(MIN_CURRENT_HARD_MAX / TOTAL_RAW_MAX) * 100}%` }}
          className="absolute -top-0.5 h-2.5 w-px bg-slate-600/80"
        />

        {/* Selected [min, max] range bar */}
        <div
          style={{
            left: `${minPct}%`,
            width: `${Math.max(0, maxPct - minPct)}%`,
          }}
          className={`absolute top-0 h-1.5 rounded-full transition-colors ${activeBarColor}`}
        />
      </div>

      {/* Min current thumb (left) */}
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        data-thumb="min"
        aria-label={t('slider.minAria')}
        aria-valuemin={0}
        aria-valuemax={minUpperBound}
        aria-valuenow={safeMin}
        aria-valuetext={`${(safeMin / 100).toFixed(2)} A`}
        aria-disabled={disabled}
        onKeyDown={(e) => handleKeyDown('min', e)}
        style={{ left: `${minPct}%` }}
        className={`absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 shadow transition-transform focus:outline-none focus:ring-2 focus:ring-sky-400/60 ${
          disabled
            ? 'bg-slate-400 border-slate-600'
            : `bg-slate-950 ${thumbRingColor}`
        } ${activeThumb === 'min' ? 'scale-125 z-20' : 'z-10 hover:scale-110'}`}
      />

      {/* Max current thumb (right) */}
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        data-thumb="max"
        aria-label={t('slider.maxAria')}
        aria-valuemin={maxLowerBound}
        aria-valuemax={TOTAL_RAW_MAX}
        aria-valuenow={safeMax}
        aria-valuetext={`${(safeMax / 100).toFixed(2)} A`}
        aria-disabled={disabled}
        onKeyDown={(e) => handleKeyDown('max', e)}
        style={{ left: `${maxPct}%` }}
        className={`absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 shadow transition-transform focus:outline-none focus:ring-2 focus:ring-sky-400/60 ${maxThumbBg} ${
          activeThumb === 'max' ? 'scale-125 z-20' : 'z-10 hover:scale-110'
        }`}
      />
    </div>
  );
}
