import {
  type ChangeEvent,
  type MutableRefObject,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileDown,
  FileUp,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Wrench,
} from 'lucide-react';
import {
  buildControllerProfile,
  downloadProfileJson,
  parseProfileJson,
} from '../modbus/profile';
import { type Locale, translate, useI18n } from '../i18n';
import {
  type ControllerMode,
  type DualControlTopology,
  getDualControlTopology,
  getLocalizedRegisters,
  getPhysicalRangeLabel,
  rawToPhysicalString,
  type RegisterDefinition,
} from '../modbus/registers';
import StaticCurveChart, {
  type ChannelCurveConfig,
  type CurveDragPatch,
  type CurvePointParams,
} from './StaticCurveChart';

export interface ParameterBatchItem {
  def: RegisterDefinition;
  rawValue: number;
}

export type ParameterSectionId =
  | 'system'
  | 'channelA'
  | 'channelB'
  | 'pid'
  | 'output'
  | 'debug';

interface ParameterPanelProps {
  mode: ControllerMode;
  slaveId: number;
  connected: boolean;
  deviceValues: Record<number, number>;
  isReadingAll: boolean;
  writingAddr: number | null;
  isWritingBatch: boolean;
  lastSyncedAt: string | null;
  feedback: string | null;
  debugContent: ReactNode;
  onPendingSummaryChange?: (summary: {
    count: number;
    hasError: boolean;
  }) => void;
  writePendingRef?: MutableRefObject<(() => void) | null>;
  onProfileFeedback: (message: string) => void;
  onProfileError: (message: string) => void;
  onSyncParams: (items: ParameterBatchItem[]) => Promise<void>;
  onWriteRegister: (def: RegisterDefinition, rawValue: number) => Promise<void>;
  onWriteBatch: (items: ParameterBatchItem[]) => Promise<void>;
  onFactoryReset: (def: RegisterDefinition) => Promise<void>;
}

interface ParsedDraft {
  raw: number | null;
  error: string | null;
}

interface CurrentPair {
  minAddr: number;
  maxAddr: number;
}

const CURRENT_PAIRS_BY_MODE: Record<ControllerMode, readonly CurrentPair[]> = {
  dual: [
    { minAddr: 0x0011, maxAddr: 0x0010 },
    { minAddr: 0x001b, maxAddr: 0x001a },
  ],
  single: [{ minAddr: 0x0009, maxAddr: 0x0008 }],
};

function formatAddrHex(addr: number): string {
  return `${addr.toString(16).toUpperCase().padStart(4, '0')}H`;
}

function formatDraftFromRaw(def: RegisterDefinition, raw: number): string {
  if (def.options) {
    return String(raw);
  }
  return rawToPhysicalString(def, raw);
}

function parseDraftValue(
  def: RegisterDefinition,
  draft: string | undefined,
  locale: Locale
): ParsedDraft {
  if (draft === undefined || draft.trim() === '') {
    return { raw: null, error: null };
  }

  if (def.options) {
    const num = Number(draft);
    if (!Number.isInteger(num)) {
      return { raw: null, error: translate(locale, 'params.errInvalidOption') };
    }
    if (
      (def.min !== undefined && num < def.min) ||
      (def.max !== undefined && num > def.max)
    ) {
      return {
        raw: null,
        error: translate(locale, 'params.errOptionOutOfRange'),
      };
    }
    return { raw: num, error: null };
  }

  const trimmed = draft.trim();
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { raw: null, error: translate(locale, 'params.errInvalidNumber') };
  }

  const scale = def.scale ?? 1;
  const raw = Math.round(num / scale);
  const isStepAligned = Math.abs(num - raw * scale) <= 1e-6;
  const outOfRange =
    (def.min !== undefined && (raw < def.min || num < def.min * scale - 1e-6)) ||
    (def.max !== undefined && (raw > def.max || num > def.max * scale + 1e-6));

  const stepVal = def.step ?? scale;
  const stepLabel = def.unit ? `${stepVal} ${def.unit}` : String(stepVal);
  const rangeLabel = getPhysicalRangeLabel(def);

  if (outOfRange && !isStepAligned) {
    return {
      raw: null,
      error: rangeLabel
        ? translate(locale, 'params.errRangeAndStep', {
            range: rangeLabel,
            step: stepLabel,
          })
        : translate(locale, 'params.errNoRangeAndStep', { step: stepLabel }),
    };
  }

  if (outOfRange) {
    return {
      raw: null,
      error: rangeLabel
        ? translate(locale, 'params.errOutOfRangeRange', { range: rangeLabel })
        : translate(locale, 'params.errOutOfRangeVal'),
    };
  }

  if (!isStepAligned) {
    return {
      raw: null,
      error: translate(locale, 'params.errStepUnit', { step: stepLabel }),
    };
  }

  return { raw, error: null };
}

interface ParameterRowProps {
  def: RegisterDefinition;
  draft: string;
  deviceRaw: number | undefined;
  parsed: ParsedDraft;
  crossError: string | null;
  connected: boolean;
  busy: boolean;
  isWritingThis: boolean;
  onChangeDraft: (addr: number, value: string) => void;
  onSliderMove: (def: RegisterDefinition, value: string) => void;
  onWriteSingle: (def: RegisterDefinition, rawValue: number) => void;
}

function ParameterRow({
  def,
  draft,
  deviceRaw,
  parsed,
  crossError,
  connected,
  busy,
  isWritingThis,
  onChangeDraft,
  onSliderMove,
  onWriteSingle,
}: ParameterRowProps) {
  const { t } = useI18n();
  const effectiveError = parsed.error ?? crossError;
  const isDirty =
    parsed.raw !== null &&
    effectiveError === null &&
    (deviceRaw === undefined || parsed.raw !== deviceRaw);

  const canWrite =
    connected && !busy && parsed.raw !== null && effectiveError === null;

  const rangeLabel = getPhysicalRangeLabel(def);
  const currentOptionMissing =
    def.options !== undefined &&
    draft !== '' &&
    !(Number(draft) in def.options);

  const sliderValue =
    parsed.raw !== null
      ? Math.min(def.max ?? 100, Math.max(def.min ?? 0, parsed.raw))
      : def.min ?? 0;

  return (
    <div
      className={`rounded-lg border p-3 transition ${
        effectiveError
          ? 'bg-rose-500/5 border-rose-500/40'
          : isDirty
          ? 'bg-amber-500/5 border-amber-500/35'
          : 'bg-slate-950/60 border-slate-800/90'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-sky-400">
              {formatAddrHex(def.addr)}
            </span>
            <span className="text-sm font-medium text-slate-100">{def.name}</span>
            {def.requiresPowerCycle && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300">
                {t('params.rowReboot')}
              </span>
            )}
            {isDirty && (
              <span
                title={
                  deviceRaw === undefined
                    ? t('params.rowPendingWriteTitle')
                    : t('params.rowUnsavedTitle')
                }
                className="inline-flex items-center gap-1 text-[11px] text-amber-400"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                {deviceRaw === undefined
                  ? t('params.rowPendingWrite')
                  : t('params.rowUnsaved')}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {deviceRaw !== undefined ? (
              <span>
                {t('params.rowCurrentValue')}
                <span className="font-mono text-slate-300">
                  {def.options
                    ? def.options[deviceRaw] ??
                      t('params.rowUndefinedValue', { raw: deviceRaw })
                    : `${rawToPhysicalString(def, deviceRaw)}${def.unit ? ` ${def.unit}` : ''}`}
                </span>
                <span className="text-slate-500 ml-1">(raw: {deviceRaw})</span>
              </span>
            ) : (
              <span>{t('params.rowNotRead', { desc: def.description })}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {def.options ? (
            <select
              value={draft}
              onChange={(e) => onChangeDraft(def.addr, e.target.value)}
              className="min-w-40 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="">{t('params.rowSelectPlaceholder')}</option>
              {currentOptionMissing && (
                <option value={draft}>
                  {t('params.rowUndefinedOptionShort', { raw: draft })}
                </option>
              )}
              {Object.entries(def.options).map(([val, label]) => (
                <option key={val} value={val}>
                  {val}: {label}
                </option>
              ))}
            </select>
          ) : def.isControlSignal ? (
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={def.min ?? 0}
                max={def.max ?? 100}
                step={def.step ?? 1}
                value={sliderValue}
                onChange={(e) => onSliderMove(def, e.target.value)}
                className="w-24 sm:w-32 accent-sky-500 cursor-pointer"
              />
              <div className="flex items-center">
                <input
                  type="number"
                  min={def.min !== undefined ? Number(rawToPhysicalString(def, def.min)) : undefined}
                  max={def.max !== undefined ? Number(rawToPhysicalString(def, def.max)) : undefined}
                  step={def.step ?? 1}
                  placeholder="--"
                  value={draft}
                  onChange={(e) => onChangeDraft(def.addr, e.target.value)}
                  className="w-16 bg-slate-950 border border-slate-700 rounded-l-lg px-2 py-1.5 text-xs font-mono text-right text-slate-100"
                />
                {def.unit && (
                  <span className="px-2 py-1.5 bg-slate-800 border border-l-0 border-slate-700 rounded-r-lg text-xs text-slate-400">
                    {def.unit}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-end">
              <div className="flex items-center">
                <input
                  type="number"
                  min={def.min !== undefined ? Number(rawToPhysicalString(def, def.min)) : undefined}
                  max={def.max !== undefined ? Number(rawToPhysicalString(def, def.max)) : undefined}
                  step={def.step ?? 1}
                  placeholder="--"
                  value={draft}
                  onChange={(e) => onChangeDraft(def.addr, e.target.value)}
                  className={`w-24 bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-right text-slate-100 ${
                    def.unit ? 'rounded-l-lg' : 'rounded-lg'
                  }`}
                />
                {def.unit && (
                  <span className="px-2 py-1.5 bg-slate-800 border border-l-0 border-slate-700 rounded-r-lg text-xs text-slate-400">
                    {def.unit}
                  </span>
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!canWrite}
            onClick={() => {
              if (parsed.raw !== null) {
                onWriteSingle(def, parsed.raw);
              }
            }}
            className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
          >
            {isWritingThis ? t('params.rowWritingBtn') : t('params.rowWriteBtn')}
          </button>
        </div>
      </div>

      {(effectiveError || (!def.options && rangeLabel)) && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-500">
            {!def.options && rangeLabel
              ? t('params.rowRangePrefix', { range: rangeLabel })
              : ''}
          </span>
          {effectiveError && (
            <span className="text-rose-400 font-medium">{effectiveError}</span>
          )}
        </div>
      )}
    </div>
  );
}

export default function ParameterPanel({
  mode,
  slaveId,
  connected,
  deviceValues,
  isReadingAll,
  writingAddr,
  isWritingBatch,
  lastSyncedAt,
  feedback,
  debugContent,
  onPendingSummaryChange,
  writePendingRef,
  onProfileFeedback,
  onProfileError,
  onSyncParams,
  onWriteRegister,
  onWriteBatch,
  onFactoryReset,
}: ParameterPanelProps) {
  const { locale, t } = useI18n();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [activeSection, setActiveSection] = useState<ParameterSectionId>('system');

  useEffect(() => {
    if (mode === 'dual' && activeSection === 'output') {
      setActiveSection('system');
    } else if (
      mode === 'single' &&
      (activeSection === 'channelA' ||
        activeSection === 'channelB' ||
        activeSection === 'pid')
    ) {
      setActiveSection('system');
    }
  }, [mode, activeSection]);

  const prevModeRef = useRef<ControllerMode>(mode);
  const prevSyncedAtRef = useRef<string | null>(lastSyncedAt);
  const prevDeviceValuesRef = useRef<Record<number, number>>(deviceValues);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const registers = useMemo(
    () => getLocalizedRegisters(mode, locale),
    [mode, locale]
  );

  // Synchronize drafts on mode switch, clear/disconnect, full read, or per-register write
  useEffect(() => {
    const modeChanged = prevModeRef.current !== mode;
    const syncedChanged = prevSyncedAtRef.current !== lastSyncedAt;
    const valuesEmpty =
      Object.keys(deviceValues).length === 0 &&
      Object.keys(prevDeviceValuesRef.current).length > 0;

    if (modeChanged || syncedChanged || valuesEmpty) {
      const nextDrafts: Record<number, string> = {};
      for (const def of registers) {
        const raw = deviceValues[def.addr];
        if (raw !== undefined) {
          nextDrafts[def.addr] = formatDraftFromRaw(def, raw);
        }
      }
      setDrafts(nextDrafts);
    } else {
      const changedAddrs = registers.filter(
        (def) =>
          deviceValues[def.addr] !== undefined &&
          deviceValues[def.addr] !== prevDeviceValuesRef.current[def.addr]
      );
      if (changedAddrs.length > 0) {
        setDrafts((prev) => {
          const next = { ...prev };
          for (const def of changedAddrs) {
            next[def.addr] = formatDraftFromRaw(def, deviceValues[def.addr]);
          }
          return next;
        });
      }
    }

    prevModeRef.current = mode;
    prevSyncedAtRef.current = lastSyncedAt;
    prevDeviceValuesRef.current = deviceValues;
  }, [mode, deviceValues, lastSyncedAt, registers]);

  const editableRegisters = useMemo(
    () => registers.filter((def) => def.access === 'RW' && !def.isFactoryReset),
    [registers]
  );

  const factoryResetDef = useMemo(
    () => registers.find((def) => def.isFactoryReset),
    [registers]
  );

  const parsedMap = useMemo(() => {
    const map: Record<number, ParsedDraft> = {};
    for (const def of editableRegisters) {
      map[def.addr] = parseDraftValue(def, drafts[def.addr], locale);
    }
    return map;
  }, [editableRegisters, drafts, locale]);

  const crossErrors = useMemo(() => {
    const errors: Record<number, string> = {};
    const resolveRaw = (addr: number): number | null => {
      const draftStr = (drafts[addr] ?? '').trim();
      if (draftStr !== '') {
        return parsedMap[addr]?.raw ?? null;
      }
      return deviceValues[addr] ?? null;
    };

    for (const pair of CURRENT_PAIRS_BY_MODE[mode]) {
      const minRaw = resolveRaw(pair.minAddr);
      const maxRaw = resolveRaw(pair.maxAddr);
      if (minRaw !== null && maxRaw !== null && maxRaw - minRaw < 10) {
        const maxAllowedMin = ((maxRaw - 10) / 100).toFixed(2);
        const minAllowedMax = ((minRaw + 10) / 100).toFixed(2);
        errors[pair.minAddr] = t('params.errMinGap', { limit: maxAllowedMin });
        errors[pair.maxAddr] = t('params.errMaxGap', { limit: minAllowedMax });
      }
    }

    // Dual-mode analog signal conflict check:
    // Feedback signals (000FH, 0019H) cannot reuse the same physical channel (Signal 1 / Signal 2)
    // as input signals (000EH, 0018H) or each other.
    if (mode === 'dual') {
      const resolveAnalogChannel = (addr: number): 1 | 2 | null => {
        const raw = resolveRaw(addr);
        if (raw === null) return null;
        if (addr === 0x000e) return raw === 0 ? 1 : null;
        if (addr === 0x0018) return raw === 1 ? 1 : raw === 2 ? 2 : null;
        if (addr === 0x000f || addr === 0x0019) {
          return raw === 1 ? 1 : raw === 2 ? 2 : null;
        }
        return null;
      };

      const regNameByAddr = (addr: number): string => {
        const def = registers.find((r) => r.addr === addr);
        const hex = formatAddrHex(addr);
        return def ? `${def.name} (${hex})` : hex;
      };

      const signalConflictPairs: ReadonlyArray<[number, number]> = [
        [0x000f, 0x000e],
        [0x000f, 0x0018],
        [0x0019, 0x000e],
        [0x0019, 0x0018],
        [0x000f, 0x0019],
      ];

      const conflictsByAddr: Record<number, { signal: 1 | 2; targets: string[] }> = {};
      for (const [addrA, addrB] of signalConflictPairs) {
        const sigA = resolveAnalogChannel(addrA);
        const sigB = resolveAnalogChannel(addrB);
        if (sigA !== null && sigA === sigB) {
          if (!conflictsByAddr[addrA]) {
            conflictsByAddr[addrA] = { signal: sigA, targets: [] };
          }
          conflictsByAddr[addrA].targets.push(regNameByAddr(addrB));

          if (!conflictsByAddr[addrB]) {
            conflictsByAddr[addrB] = { signal: sigB, targets: [] };
          }
          conflictsByAddr[addrB].targets.push(regNameByAddr(addrA));
        }
      }

      const targetSeparator = locale === 'en' ? ', ' : '、';
      for (const [addrStr, info] of Object.entries(conflictsByAddr)) {
        const addr = Number(addrStr);
        errors[addr] = t('params.errSignalConflict', {
          target: info.targets.join(targetSeparator),
          signal: info.signal === 1 ? t('params.signal1') : t('params.signal2'),
        });
      }
    }

    return errors;
  }, [mode, drafts, parsedMap, deviceValues, registers, locale, t]);

  const dirtyItems = useMemo<ParameterBatchItem[]>(() => {
    const items: ParameterBatchItem[] = [];
    for (const def of editableRegisters) {
      const deviceRaw = deviceValues[def.addr];
      const parsed = parsedMap[def.addr];
      const crossError = crossErrors[def.addr];
      if (
        parsed &&
        parsed.raw !== null &&
        parsed.error === null &&
        !crossError &&
        (deviceRaw === undefined || parsed.raw !== deviceRaw)
      ) {
        items.push({ def, rawValue: parsed.raw });
      }
    }
    return items;
  }, [editableRegisters, deviceValues, parsedMap, crossErrors]);

  const hasAnyError = useMemo(
    () =>
      Object.keys(crossErrors).length > 0 ||
      Object.values(parsedMap).some((p) => p.error !== null),
    [crossErrors, parsedMap]
  );

  const sectionBadges = useMemo(() => {
    const counts: Record<
      Exclude<ParameterSectionId, 'debug'>,
      { dirtyCount: number; errorCount: number }
    > = {
      system: { dirtyCount: 0, errorCount: 0 },
      channelA: { dirtyCount: 0, errorCount: 0 },
      channelB: { dirtyCount: 0, errorCount: 0 },
      pid: { dirtyCount: 0, errorCount: 0 },
      output: { dirtyCount: 0, errorCount: 0 },
    };

    for (const def of editableRegisters) {
      const group = def.group;
      if (group === 'monitor') continue;
      const parsed = parsedMap[def.addr];
      const crossError = crossErrors[def.addr];
      if (crossError || (parsed && parsed.error !== null)) {
        counts[group].errorCount += 1;
      } else if (
        parsed &&
        parsed.raw !== null &&
        (deviceValues[def.addr] === undefined ||
          parsed.raw !== deviceValues[def.addr])
      ) {
        counts[group].dirtyCount += 1;
      }
    }
    return counts;
  }, [editableRegisters, parsedMap, crossErrors, deviceValues]);

  useEffect(() => {
    onPendingSummaryChange?.({
      count: dirtyItems.length,
      hasError: hasAnyError,
    });
  }, [dirtyItems.length, hasAnyError, onPendingSummaryChange]);

  useEffect(() => {
    if (!writePendingRef) return;
    writePendingRef.current = () => {
      if (dirtyItems.length > 0 && !hasAnyError) {
        void onSyncParams(dirtyItems);
      }
    };
    return () => {
      writePendingRef.current = null;
    };
  }, [writePendingRef, dirtyItems, hasAnyError, onSyncParams]);

  const hasSyncedValues = useMemo(
    () => editableRegisters.some((def) => deviceValues[def.addr] !== undefined),
    [editableRegisters, deviceValues]
  );

  const busy = isReadingAll || isWritingBatch || writingAddr !== null;

  const handleChangeDraft = (addr: number, value: string) => {
    setDrafts((prev) => ({ ...prev, [addr]: value }));
  };

  const handleSliderMove = (def: RegisterDefinition, value: string) => {
    handleChangeDraft(def.addr, value);
  };

  const handleDiscardChanges = () => {
    const resetDrafts: Record<number, string> = {};
    for (const def of registers) {
      const raw = deviceValues[def.addr];
      if (raw !== undefined) {
        resetDrafts[def.addr] = formatDraftFromRaw(def, raw);
      }
    }
    setDrafts(resetDrafts);
  };

  const handleExportProfile = () => {
    const profile = buildControllerProfile(mode, deviceValues, slaveId);
    const count = Object.keys(profile.registers).length;
    if (count === 0) {
      onProfileError(t('params.errExportReadFirst'));
      return;
    }
    downloadProfileJson(profile);
    onProfileFeedback(t('params.feedbackExportSuccess', { count }));
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const result = parseProfileJson(text, mode, locale);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const def of editableRegisters) {
          const raw = result.values[def.addr];
          if (raw !== undefined) {
            next[def.addr] = formatDraftFromRaw(def, raw);
          }
        }
        return next;
      });
      const skippedNotice =
        result.skipped > 0
          ? t('params.importSkippedNotice', { skipped: result.skipped })
          : '';
      onProfileFeedback(
        t('params.feedbackImportSuccess', {
          count: result.count,
          skippedNotice,
        })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onProfileError(t('params.errImportFailed', { msg }));
    }
  };

  const renderRows = (list: RegisterDefinition[]) =>
    list.map((def) => (
      <ParameterRow
        key={def.addr}
        def={def}
        draft={drafts[def.addr] ?? ''}
        deviceRaw={deviceValues[def.addr]}
        parsed={parsedMap[def.addr] ?? { raw: null, error: null }}
        crossError={crossErrors[def.addr] ?? null}
        connected={connected}
        busy={busy}
        isWritingThis={writingAddr === def.addr}
        onChangeDraft={handleChangeDraft}
        onSliderMove={handleSliderMove}
        onWriteSingle={(targetDef, rawValue) => void onWriteRegister(targetDef, rawValue)}
      />
    ));

  const systemRegs = editableRegisters.filter((r) => r.group === 'system');
  const channelARegs = editableRegisters.filter((r) => r.group === 'channelA');
  const channelBRegs = editableRegisters.filter((r) => r.group === 'channelB');
  const pidARegs = editableRegisters.filter(
    (r) => r.group === 'pid' && r.addr >= 0x0022 && r.addr <= 0x0024
  );
  const pidBRegs = editableRegisters.filter(
    (r) => r.group === 'pid' && r.addr >= 0x0025 && r.addr <= 0x0027
  );
  const outputRegs = editableRegisters.filter((r) => r.group === 'output');

  const {
    channelACurve,
    channelBCurve,
    draftTopology,
    topologyChangedFromSaved,
  } = useMemo(() => {
    const buildParams = (
      maxAddr: number,
      minAddr: number,
      deadbandAddr: number
    ): { saved: CurvePointParams | null; draft: CurvePointParams | null } => {
      const savedMax = deviceValues[maxAddr];
      const savedMin = deviceValues[minAddr];
      const savedDb = deviceValues[deadbandAddr];
      const saved =
        savedMax !== undefined && savedMin !== undefined && savedDb !== undefined
          ? { minA: savedMin / 100, maxA: savedMax / 100, deadbandPct: savedDb }
          : null;

      const draftMax = parsedMap[maxAddr]?.raw ?? savedMax ?? null;
      const draftMin = parsedMap[minAddr]?.raw ?? savedMin ?? null;
      const draftDb = parsedMap[deadbandAddr]?.raw ?? savedDb ?? null;
      const draft =
        draftMax !== null && draftMin !== null && draftDb !== null
          ? { minA: draftMin / 100, maxA: draftMax / 100, deadbandPct: draftDb }
          : null;

      return { saved, draft };
    };

    const aAddrs =
      mode === 'dual'
        ? { max: 0x0010, min: 0x0011, db: 0x0014 }
        : { max: 0x0008, min: 0x0009, db: 0x000d };
    const aParams = buildParams(aAddrs.max, aAddrs.min, aAddrs.db);
    const channelA: ChannelCurveConfig = {
      label: mode === 'dual' ? t('curve.groupA') : t('curve.tagSingleLabel'),
      strokeHex: '#38bdf8',
      badgeClassName: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
      saved: aParams.saved,
      draft: aParams.draft,
    };

    if (mode !== 'dual') {
      return {
        channelACurve: channelA,
        channelBCurve: undefined,
        draftTopology: 'mode1' as DualControlTopology,
        topologyChangedFromSaved: false,
      };
    }

    const savedInputA = deviceValues[0x000e];
    const savedInputB = deviceValues[0x0018];
    const draftInputA = parsedMap[0x000e]?.raw ?? savedInputA;
    const draftInputB = parsedMap[0x0018]?.raw ?? savedInputB;
    const savedTopo = getDualControlTopology(savedInputA, savedInputB);
    const draftTopo = getDualControlTopology(draftInputA, draftInputB);
    const topoChanged =
      savedInputA !== undefined &&
      savedInputB !== undefined &&
      savedTopo !== draftTopo;

    const bParams = buildParams(0x001a, 0x001b, 0x001e);
    const channelB: ChannelCurveConfig = {
      label: t('curve.groupB'),
      strokeHex: '#818cf8',
      badgeClassName: 'bg-indigo-500/10 border-indigo-500/30 text-indigo-300',
      saved: bParams.saved,
      draft: bParams.draft,
    };

    return {
      channelACurve: channelA,
      channelBCurve: channelB,
      draftTopology: draftTopo,
      topologyChangedFromSaved: topoChanged,
    };
  }, [mode, deviceValues, parsedMap, t]);

  const curveAddrs = useMemo(() => {
    const set = new Set<number>(
      mode === 'dual'
        ? [0x0010, 0x0011, 0x0014]
        : [0x0008, 0x0009, 0x000d]
    );
    if (mode === 'dual' && draftTopology !== 'mode1') {
      set.add(0x001a);
      set.add(0x001b);
      set.add(0x001e);
    }
    return set;
  }, [mode, draftTopology]);

  const curveDirtyItems = useMemo(
    () => dirtyItems.filter((item) => curveAddrs.has(item.def.addr)),
    [dirtyItems, curveAddrs]
  );

  const handleCurveDragChange = (
    channel: 'A' | 'B',
    patch: CurveDragPatch
  ) => {
    const addrs =
      mode === 'dual'
        ? channel === 'A'
          ? { max: 0x0010, min: 0x0011, db: 0x0014 }
          : { max: 0x001a, min: 0x001b, db: 0x001e }
        : { max: 0x0008, min: 0x0009, db: 0x000d };

    setDrafts((prev) => {
      const next = { ...prev };
      if (patch.minRaw !== undefined) {
        const def = registers.find((r) => r.addr === addrs.min);
        if (def) next[addrs.min] = formatDraftFromRaw(def, patch.minRaw);
      }
      if (patch.maxRaw !== undefined) {
        const def = registers.find((r) => r.addr === addrs.max);
        if (def) next[addrs.max] = formatDraftFromRaw(def, patch.maxRaw);
      }
      if (patch.deadbandPct !== undefined) {
        const def = registers.find((r) => r.addr === addrs.db);
        if (def) next[addrs.db] = formatDraftFromRaw(def, patch.deadbandPct);
      }
      return next;
    });
  };

  const handleApplyCurve = () => {
    if (curveDirtyItems.length === 0) return;
    void onWriteBatch(curveDirtyItems);
  };

  const handleResetCurve = () => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const addr of curveAddrs) {
        const def = registers.find((r) => r.addr === addr);
        const raw = deviceValues[addr];
        if (def && raw !== undefined) {
          next[addr] = formatDraftFromRaw(def, raw);
        } else {
          delete next[addr];
        }
      }
      return next;
    });
  };

  const paramTabs: Array<{
    id: Exclude<ParameterSectionId, 'debug'>;
    label: string;
    dirtyCount: number;
    errorCount: number;
  }> =
    mode === 'dual'
      ? [
          { id: 'system', label: t('nav.system'), ...sectionBadges.system },
          { id: 'channelA', label: t('nav.channelA'), ...sectionBadges.channelA },
          { id: 'channelB', label: t('nav.channelB'), ...sectionBadges.channelB },
          { id: 'pid', label: t('nav.pid'), ...sectionBadges.pid },
        ]
      : [
          { id: 'system', label: t('nav.systemSingle'), ...sectionBadges.system },
          { id: 'output', label: t('nav.output'), ...sectionBadges.output },
        ];

  return (
    <div className="space-y-5">
      {/* Unified Action Toolbar + Category Navigation Bar + Nested Active Sub-Card */}
      <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-base font-semibold text-white">
                {mode === 'dual' ? t('params.titleDual') : t('params.titleSingle')}
              </h2>
              <p className="text-xs text-slate-400">
                {lastSyncedAt
                  ? t('params.syncedAt', { time: lastSyncedAt })
                  : t('params.syncPrompt')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || (dirtyItems.length === 0 && !hasAnyError)}
              onClick={handleDiscardChanges}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('params.discardBtn')}
            </button>

            <button
              type="button"
              disabled={!connected || busy || hasAnyError}
              title={hasAnyError ? t('params.syncFixErrorTitle') : undefined}
              onClick={() => void onSyncParams(dirtyItems)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-white text-xs font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                dirtyItems.length > 0
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-sky-600 hover:bg-sky-500'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isReadingAll || isWritingBatch ? 'animate-spin' : ''
                }`}
              />
              {isReadingAll || isWritingBatch
                ? t('params.syncingBtn')
                : dirtyItems.length > 0
                ? t('params.syncBtnWithChanges', { count: dirtyItems.length })
                : t('params.syncBtn')}
            </button>

            <div className="h-5 w-px bg-slate-800 hidden sm:block" />

            <button
              type="button"
              disabled={!hasSyncedValues || busy}
              title={
                hasSyncedValues
                  ? t('params.exportJsonTitleReady')
                  : t('params.exportJsonTitleEmpty')
              }
              onClick={handleExportProfile}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <FileDown className="w-3.5 h-3.5" />
              {t('params.exportJsonBtn')}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <FileUp className="w-3.5 h-3.5" />
              {t('params.importJsonBtn')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
          </div>
        </div>

        {feedback && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Section Navigation Tabs */}
        <nav
          role="tablist"
          className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/90"
        >
          {paramTabs.map((tab) => {
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSection(tab.id)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition cursor-pointer ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'bg-slate-950/70 text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                {tab.dirtyCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                      isActive
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    }`}
                  >
                    {tab.dirtyCount}
                  </span>
                )}
                {tab.errorCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                )}
              </button>
            );
          })}

          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'debug'}
            aria-label={t('nav.debug')}
            title={t('nav.debug')}
            onClick={() => setActiveSection('debug')}
            className={`ml-auto inline-flex items-center justify-center h-8 w-8 rounded-lg transition cursor-pointer ${
              activeSection === 'debug'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-slate-950/70 text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
          </button>
        </nav>

        {/* Active Section Sub-Card */}
        {activeSection === 'system' && (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              {mode === 'dual' ? t('params.sysCommTitle') : t('params.sysCtrlTitle')}
            </h3>

            <div className="grid gap-2.5 md:grid-cols-2">{renderRows(systemRegs)}</div>

            {factoryResetDef && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-amber-500/5 border border-amber-500/30 p-3 mt-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 font-mono text-[11px] text-amber-300">
                      {formatAddrHex(factoryResetDef.addr)}
                    </span>
                    <span className="text-sm font-semibold text-amber-200">
                      {factoryResetDef.name}
                    </span>
                  </div>
                  <p className="text-xs text-amber-300/80">{factoryResetDef.description}</p>
                </div>
                <button
                  type="button"
                  disabled={!connected || busy}
                  onClick={() => void onFactoryReset(factoryResetDef)}
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-medium transition shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {t('params.factoryResetBtn', { addr: formatAddrHex(factoryResetDef.addr) })}
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'dual' && activeSection === 'channelA' && (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-sky-400">
                {t('params.groupAOutput')}
              </h3>
              <Save className="w-4 h-4 text-slate-500" />
            </div>
            <div className="grid gap-2.5 md:grid-cols-2">{renderRows(channelARegs)}</div>
          </div>
        )}

        {mode === 'dual' && activeSection === 'channelB' && (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-indigo-400">
                {t('params.groupBOutput')}
              </h3>
              <Save className="w-4 h-4 text-slate-500" />
            </div>
            <div className="grid gap-2.5 md:grid-cols-2">{renderRows(channelBRegs)}</div>
          </div>
        )}

        {mode === 'dual' && activeSection === 'pid' && (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              {t('params.pidTitle')}
            </h3>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-sky-400">
                  {t('params.pidA')}
                </div>
                <div className="space-y-2">{renderRows(pidARegs)}</div>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-indigo-400">
                  {t('params.pidB')}
                </div>
                <div className="space-y-2">{renderRows(pidBRegs)}</div>
              </div>
            </div>
          </div>
        )}

        {mode === 'single' && activeSection === 'output' && (
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-sky-400">
              {t('params.singleOutputTitle')}
            </h3>
            <div className="grid gap-2.5 md:grid-cols-2">{renderRows(outputRegs)}</div>
          </div>
        )}

        {activeSection === 'debug' && debugContent}
      </section>

      {/* Static Curve placed below Parameter Panel */}
      {activeSection !== 'debug' && (
        <StaticCurveChart
          mode={mode}
          topology={draftTopology}
          topologyChangedFromSaved={topologyChangedFromSaved}
          connected={connected}
          busy={busy}
          pendingCurveChangesCount={curveDirtyItems.length}
          channelA={channelACurve}
          channelB={channelBCurve}
          onDragChange={handleCurveDragChange}
          onApplyCurve={handleApplyCurve}
          onResetCurve={handleResetCurve}
        />
      )}
    </div>
  );
}
