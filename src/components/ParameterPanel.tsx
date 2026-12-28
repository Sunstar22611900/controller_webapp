import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RotateCcw,
  Save,
  Sliders,
  Upload,
} from 'lucide-react';
import {
  type ControllerMode,
  getPhysicalRangeLabel,
  getRegisters,
  physicalStringToRaw,
  rawToPhysicalString,
  type RegisterDefinition,
} from '../modbus/registers';

export interface ParameterBatchItem {
  def: RegisterDefinition;
  rawValue: number;
}

interface ParameterPanelProps {
  mode: ControllerMode;
  connected: boolean;
  deviceValues: Record<number, number>;
  isReadingAll: boolean;
  writingAddr: number | null;
  isWritingBatch: boolean;
  lastSyncedAt: string | null;
  feedback: string | null;
  onReadAll: () => Promise<void>;
  onWriteRegister: (def: RegisterDefinition, rawValue: number) => Promise<void>;
  onWriteBatch: (items: ParameterBatchItem[]) => Promise<void>;
  onFactoryReset: (def: RegisterDefinition) => Promise<void>;
}

interface ParsedDraft {
  raw: number | null;
  error: string | null;
}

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
  draft: string | undefined
): ParsedDraft {
  if (draft === undefined || draft.trim() === '') {
    return { raw: null, error: null };
  }

  if (def.options) {
    const num = Number(draft);
    if (!Number.isInteger(num)) {
      return { raw: null, error: '無效選項' };
    }
    if (
      (def.min !== undefined && num < def.min) ||
      (def.max !== undefined && num > def.max)
    ) {
      return { raw: null, error: '選項超出範圍' };
    }
    return { raw: num, error: null };
  }

  const raw = physicalStringToRaw(def, draft);
  if (raw === null) {
    return { raw: null, error: '請輸入有效數值' };
  }

  if (
    (def.min !== undefined && raw < def.min) ||
    (def.max !== undefined && raw > def.max)
  ) {
    const rangeLabel = getPhysicalRangeLabel(def);
    return {
      raw: null,
      error: rangeLabel ? `允許範圍 ${rangeLabel}` : '數值超出範圍',
    };
  }

  return { raw, error: null };
}

interface ParameterRowProps {
  def: RegisterDefinition;
  draft: string;
  deviceRaw: number | undefined;
  parsed: ParsedDraft;
  connected: boolean;
  busy: boolean;
  isWritingThis: boolean;
  onChangeDraft: (addr: number, value: string) => void;
  onWriteSingle: (def: RegisterDefinition, rawValue: number) => void;
}

function ParameterRow({
  def,
  draft,
  deviceRaw,
  parsed,
  connected,
  busy,
  isWritingThis,
  onChangeDraft,
  onWriteSingle,
}: ParameterRowProps) {
  const isDirty =
    deviceRaw !== undefined &&
    parsed.raw !== null &&
    parsed.error === null &&
    parsed.raw !== deviceRaw;

  const canWrite =
    connected && !busy && parsed.raw !== null && parsed.error === null;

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
        parsed.error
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
                重送電生效
              </span>
            )}
            {isDirty && (
              <span
                title="已修改尚未寫入"
                className="inline-flex items-center gap-1 text-[11px] text-amber-400"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                未儲存
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {deviceRaw !== undefined ? (
              <span>
                目前裝置值：
                <span className="font-mono text-slate-300">
                  {def.options
                    ? def.options[deviceRaw] ?? `未定義 (${deviceRaw})`
                    : `${rawToPhysicalString(def, deviceRaw)}${def.unit ? ` ${def.unit}` : ''}`}
                </span>
                <span className="text-slate-500 ml-1">(raw: {deviceRaw})</span>
              </span>
            ) : (
              <span>尚未讀取參數（{def.description}）</span>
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
              <option value="">-- 請先讀取 --</option>
              {currentOptionMissing && (
                <option value={draft}>未定義值 ({draft})</option>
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
                onChange={(e) => onChangeDraft(def.addr, e.target.value)}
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
            {isWritingThis ? '寫入中...' : '寫入'}
          </button>
        </div>
      </div>

      {(parsed.error || (!def.options && rangeLabel)) && (
        <div className="mt-1.5 flex items-center justify-between text-[11px]">
          <span className="text-slate-500">
            {!def.options && rangeLabel ? `範圍：${rangeLabel}` : ''}
          </span>
          {parsed.error && <span className="text-rose-400 font-medium">{parsed.error}</span>}
        </div>
      )}
    </div>
  );
}

export default function ParameterPanel({
  mode,
  connected,
  deviceValues,
  isReadingAll,
  writingAddr,
  isWritingBatch,
  lastSyncedAt,
  feedback,
  onReadAll,
  onWriteRegister,
  onWriteBatch,
  onFactoryReset,
}: ParameterPanelProps) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const prevModeRef = useRef<ControllerMode>(mode);
  const prevSyncedAtRef = useRef<string | null>(lastSyncedAt);
  const prevDeviceValuesRef = useRef<Record<number, number>>(deviceValues);

  const registers = useMemo(() => getRegisters(mode), [mode]);

  // Synchronize drafts on mode switch, clear/disconnect, full read, or per-register write
  useEffect(() => {
    const modeChanged = prevModeRef.current !== mode;
    const syncedChanged = prevSyncedAtRef.current !== lastSyncedAt;
    const valuesEmpty = Object.keys(deviceValues).length === 0;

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
      map[def.addr] = parseDraftValue(def, drafts[def.addr]);
    }
    return map;
  }, [editableRegisters, drafts]);

  const dirtyItems = useMemo<ParameterBatchItem[]>(() => {
    const items: ParameterBatchItem[] = [];
    for (const def of editableRegisters) {
      const deviceRaw = deviceValues[def.addr];
      const parsed = parsedMap[def.addr];
      if (
        deviceRaw !== undefined &&
        parsed &&
        parsed.raw !== null &&
        parsed.error === null &&
        parsed.raw !== deviceRaw
      ) {
        items.push({ def, rawValue: parsed.raw });
      }
    }
    return items;
  }, [editableRegisters, deviceValues, parsedMap]);

  const busy = isReadingAll || isWritingBatch || writingAddr !== null;

  const handleChangeDraft = (addr: number, value: string) => {
    setDrafts((prev) => ({ ...prev, [addr]: value }));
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

  const renderRows = (list: RegisterDefinition[]) =>
    list.map((def) => (
      <ParameterRow
        key={def.addr}
        def={def}
        draft={drafts[def.addr] ?? ''}
        deviceRaw={deviceValues[def.addr]}
        parsed={parsedMap[def.addr] ?? { raw: null, error: null }}
        connected={connected}
        busy={busy}
        isWritingThis={writingAddr === def.addr}
        onChangeDraft={handleChangeDraft}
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

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-base font-semibold text-white">
                完整參數調校面板（{mode === 'dual' ? '雙控制器 0006H~0027H' : '單控制器 0003H~000DH'}）
              </h2>
              <p className="text-xs text-slate-400">
                {lastSyncedAt
                  ? `已同步控制器參數（最後讀取：${lastSyncedAt}）`
                  : '請先點擊「讀取全部參數」以載入目前控制器設定值'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!connected || busy}
              onClick={() => void onReadAll()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4" />
              {isReadingAll ? '讀取中...' : '讀取全部參數'}
            </button>

            <button
              type="button"
              disabled={!connected || busy || dirtyItems.length === 0}
              onClick={() => void onWriteBatch(dirtyItems)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <Upload className="w-4 h-4" />
              {isWritingBatch ? '批次寫入中...' : `寫入變更 (${dirtyItems.length})`}
            </button>

            <button
              type="button"
              disabled={busy || dirtyItems.length === 0}
              onClick={handleDiscardChanges}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-sm transition cursor-pointer disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-4 h-4" />
              放棄變更
            </button>
          </div>
        </div>

        {feedback && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
      </section>

      {/* System / Communication Card */}
      <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            {mode === 'dual' ? '系統與通訊設定' : '系統與控制設定'}
          </h3>
          <span className="text-xs text-slate-400">
            透過 RS485 變更之參數會直接儲存至控制器
          </span>
        </div>

        <div className="grid gap-2.5 md:grid-cols-2">{renderRows(systemRegs)}</div>

        {factoryResetDef && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-rose-500/5 border border-rose-500/30 p-3 mt-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 font-mono text-[11px] text-rose-300">
                  {formatAddrHex(factoryResetDef.addr)}
                </span>
                <span className="text-sm font-semibold text-rose-200">
                  {factoryResetDef.name}
                </span>
              </div>
              <p className="text-xs text-rose-300/80">{factoryResetDef.description}</p>
            </div>
            <button
              type="button"
              disabled={!connected || busy}
              onClick={() => void onFactoryReset(factoryResetDef)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-medium transition shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              恢復出廠預設 ({formatAddrHex(factoryResetDef.addr)})
            </button>
          </div>
        )}
      </section>

      {mode === 'dual' ? (
        <>
          {/* Channel A & B Output Parameters */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-sky-400">
                  A 組輸出參數 (000EH ~ 0017H)
                </h3>
                <Save className="w-4 h-4 text-slate-500" />
              </div>
              <div className="space-y-2.5">{renderRows(channelARegs)}</div>
            </section>

            <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-indigo-400">
                  B 組輸出參數 (0018H ~ 0021H)
                </h3>
                <Save className="w-4 h-4 text-slate-500" />
              </div>
              <div className="space-y-2.5">{renderRows(channelBRegs)}</div>
            </section>
          </div>

          {/* PID Feedback Parameters */}
          <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              PID 反饋參數 (0022H ~ 0027H)
            </h3>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-sky-400">A 組反饋 PID</div>
                <div className="space-y-2">{renderRows(pidARegs)}</div>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-indigo-400">B 組反饋 PID</div>
                <div className="space-y-2">{renderRows(pidBRegs)}</div>
              </div>
            </div>
          </section>
        </>
      ) : (
        /* Single Controller Output Parameters */
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-sky-400">
            輸出參數 (0008H ~ 000DH)
          </h3>
          <div className="grid gap-2.5 md:grid-cols-2">{renderRows(outputRegs)}</div>
        </section>
      )}
    </div>
  );
}
