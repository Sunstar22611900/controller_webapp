import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Plug,
  RefreshCw,
  Wand2,
  X,
} from 'lucide-react';
import {
  BAUD_RATES,
  type ControllerMode,
  formatRegisterValue,
  getPhysicalRangeLabel,
  getRegisterDefinition,
  getRegisters,
  rawToPhysicalString,
} from '../modbus/registers';
import { type ParameterBatchItem } from './ParameterPanel';
import StaticCurveChart, {
  type ChannelCurveConfig,
  type CurveDragPatch,
  type CurvePointParams,
} from './StaticCurveChart';
import {
  type DualCombinedMode,
  getFilteredStepOptions,
  getNextWizardStep,
  getStepRegisterAddrs,
  getWizardStepTitle,
  inferDualCombinedMode,
  isComboStep,
  isCurveStep,
  isNumericStep,
  validateWizardStepInputs,
  WIZARD_ZERO_DEFAULTS,
  type WizardStepId,
} from './wizardLogic';

interface QuickSetupWizardModalProps {
  open: boolean;
  currentMode: ControllerMode;
  currentBaudRate: number;
  currentSlaveId: number;
  connected: boolean;
  deviceValues: Record<number, number>;
  onClose: () => void;
  onDisconnect: () => Promise<void>;
  onConnectAndRead: (
    mode: ControllerMode,
    baudRate: number,
    slaveId: number
  ) => Promise<Record<number, number>>;
  onApplyWizardParams: (
    mode: ControllerMode,
    items: ParameterBatchItem[]
  ) => Promise<boolean>;
}

const DUAL_MODE_CARDS: readonly {
  mode: DualCombinedMode;
  title: string;
  subtitle: string;
  detail: string;
}[] = [
  {
    mode: 1,
    title: '模式一：單組信號 vs. 單組輸出',
    subtitle: 'MODE 1 · 僅啟用 A 組',
    detail: '將 B 組設為「無輸出」，僅使用 A 組控制單顆比例閥線圈。',
  },
  {
    mode: 2,
    title: '模式二：雙組獨立信號 vs. 雙組獨立輸出',
    subtitle: 'MODE 2 · A / B 獨立控制',
    detail: 'A 組與 B 組各自接收不同的類比或 RS-485 指令獨立輸出。',
  },
  {
    mode: 3,
    title: '模式三：單組信號 vs. 雙組連動輸出',
    subtitle: 'MODE 3 · 共用單一輸入（50% 中立點）',
    detail: '以同一輸入信號連動控制 A / B 雙線圈（0~50% B 組、50~100% A 組）。',
  },
];

function formatAddrHex(addr: number): string {
  return `${addr.toString(16).toUpperCase().padStart(4, '0')}H`;
}

export default function QuickSetupWizardModal({
  open,
  currentMode,
  currentBaudRate,
  currentSlaveId,
  connected,
  deviceValues,
  onClose,
  onDisconnect,
  onConnectAndRead,
  onApplyWizardParams,
}: QuickSetupWizardModalProps) {
  const [step, setStep] = useState<WizardStepId>('model');
  const [stepHistory, setStepHistory] = useState<WizardStepId[]>([]);
  const [selectedMode, setSelectedMode] = useState<ControllerMode>(currentMode);
  const [selectedBaud, setSelectedBaud] = useState<number>(currentBaudRate);
  const [selectedSlaveId, setSelectedSlaveId] = useState<number>(currentSlaveId);
  const [syncedMode, setSyncedMode] = useState<ControllerMode | null>(null);
  const [combinedMode, setCombinedMode] = useState<DualCombinedMode | 0>(0);

  const [initialValues, setInitialValues] = useState<Record<number, number>>({});
  const [wizardParams, setWizardParams] = useState<Record<number, number>>({});
  const [stepDrafts, setStepDrafts] = useState<Record<number, string>>({});
  const [modifiedAddrs, setModifiedAddrs] = useState<Set<number>>(new Set());

  const [stepWarning, setStepWarning] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const wasOpenRef = useRef<boolean>(false);

  // Initialize wizard state once whenever modal opens
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setStep('model');
      setStepHistory([]);
      setSelectedMode(currentMode);
      setSelectedBaud(currentBaudRate);
      setSelectedSlaveId(currentSlaveId);
      setStepDrafts({});
      setModifiedAddrs(new Set());
      setStepWarning(null);
      setIsConnecting(false);
      setIsApplying(false);

      if (connected && Object.keys(deviceValues).length > 0) {
        setInitialValues({ ...deviceValues });
        setWizardParams({ ...deviceValues });
        setSyncedMode(currentMode);
        setCombinedMode(
          currentMode === 'dual' ? inferDualCombinedMode(deviceValues) : 0
        );
      } else {
        setInitialValues({});
        setWizardParams({});
        setSyncedMode(null);
        setCombinedMode(0);
      }
    }
    wasOpenRef.current = open;
  }, [open, currentMode, currentBaudRate, currentSlaveId, connected, deviceValues]);

  // Escape key closes modal when not busy
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isConnecting && !isApplying) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, isConnecting, isApplying, onClose]);

  const numericValidation = useMemo(() => {
    if (!isNumericStep(step)) {
      return { parsedRaw: {} as Record<number, number>, errors: {} as Record<number, string> };
    }
    return validateWizardStepInputs(step, selectedMode, stepDrafts, wizardParams);
  }, [step, selectedMode, stepDrafts, wizardParams]);

  const comboFilterResult = useMemo(() => {
    if (!isComboStep(step)) {
      return { validEntries: [] as Array<[number, string]>, excludedCount: 0 };
    }
    return getFilteredStepOptions(step, selectedMode, wizardParams);
  }, [step, selectedMode, wizardParams]);

  const reviewItems = useMemo(() => {
    if (step !== 'review') return [];
    const list: Array<{
      def: NonNullable<ReturnType<typeof getRegisterDefinition>>;
      oldRaw: number | undefined;
      newRaw: number;
    }> = [];

    for (const def of getRegisters(selectedMode)) {
      if (def.access !== 'RW' || def.isFactoryReset) continue;
      if (!modifiedAddrs.has(def.addr)) continue;
      const newRaw = wizardParams[def.addr];
      const oldRaw = initialValues[def.addr];
      if (newRaw !== undefined && newRaw !== oldRaw) {
        list.push({ def, oldRaw, newRaw });
      }
    }
    return list;
  }, [step, selectedMode, modifiedAddrs, wizardParams, initialValues]);

  // Build curve chart props for output-setting steps
  const curveChartConfig = useMemo(() => {
    if (!isCurveStep(step)) return null;

    const resolveEffectiveRaw = (addr: number): number | null => {
      const parsed = numericValidation.parsedRaw[addr];
      if (parsed !== undefined) return parsed;
      const existing = wizardParams[addr];
      if (existing !== undefined && existing !== 0) return existing;
      const fallback = WIZARD_ZERO_DEFAULTS[selectedMode][addr];
      if (existing !== undefined) return existing;
      return fallback ?? null;
    };

    const buildChannelConfig = (
      label: string,
      strokeHex: string,
      badgeClassName: string,
      maxAddr: number,
      minAddr: number,
      dbAddr: number
    ): ChannelCurveConfig => {
      const savedMax = initialValues[maxAddr];
      const savedMin = initialValues[minAddr];
      const savedDb = initialValues[dbAddr];
      const saved: CurvePointParams | null =
        savedMax !== undefined && savedMin !== undefined && savedDb !== undefined
          ? { minA: savedMin / 100, maxA: savedMax / 100, deadbandPct: savedDb }
          : null;

      const draftMax = resolveEffectiveRaw(maxAddr);
      const draftMin = resolveEffectiveRaw(minAddr);
      const draftDb = resolveEffectiveRaw(dbAddr);
      const draft: CurvePointParams | null =
        draftMax !== null && draftMin !== null && draftDb !== null
          ? { minA: draftMin / 100, maxA: draftMax / 100, deadbandPct: draftDb }
          : null;

      return { label, strokeHex, badgeClassName, saved, draft };
    };

    if (step === 's_limits') {
      return {
        chartMode: 'single' as ControllerMode,
        topology: 'mode1' as const,
        channelA: buildChannelConfig(
          '輸出曲線',
          '#38bdf8',
          'bg-sky-500/10 border-sky-500/30 text-sky-300',
          0x0008,
          0x0009,
          0x000d
        ),
        channelB: undefined,
      };
    }

    if (step === '7_1g_no_fb') {
      return {
        chartMode: 'dual' as ControllerMode,
        topology: 'mode1' as const,
        channelA: buildChannelConfig(
          'A 組',
          '#38bdf8',
          'bg-sky-500/10 border-sky-500/30 text-sky-300',
          0x0010,
          0x0011,
          0x0014
        ),
        channelB: undefined,
      };
    }

    if (step === '9_2g_no_a_fb') {
      if (combinedMode === 3) {
        return {
          chartMode: 'dual' as ControllerMode,
          topology: 'mode3' as const,
          channelA: buildChannelConfig(
            'A 組',
            '#38bdf8',
            'bg-sky-500/10 border-sky-500/30 text-sky-300',
            0x0010,
            0x0011,
            0x0014
          ),
          channelB: buildChannelConfig(
            'B 組',
            '#818cf8',
            'bg-indigo-500/10 border-indigo-500/30 text-indigo-300',
            0x001a,
            0x001b,
            0x001e
          ),
        };
      }
      return {
        chartMode: 'single' as ControllerMode,
        topology: 'mode2' as const,
        channelA: buildChannelConfig(
          'A 組',
          '#38bdf8',
          'bg-sky-500/10 border-sky-500/30 text-sky-300',
          0x0010,
          0x0011,
          0x0014
        ),
        channelB: undefined,
      };
    }

    // step === '11_2g_no_b_fb'
    if (combinedMode === 3) {
      return {
        chartMode: 'dual' as ControllerMode,
        topology: 'mode3' as const,
        channelA: buildChannelConfig(
          'A 組',
          '#38bdf8',
          'bg-sky-500/10 border-sky-500/30 text-sky-300',
          0x0010,
          0x0011,
          0x0014
        ),
        channelB: buildChannelConfig(
          'B 組',
          '#818cf8',
          'bg-indigo-500/10 border-indigo-500/30 text-indigo-300',
          0x001a,
          0x001b,
          0x001e
        ),
      };
    }

    return {
      chartMode: 'single' as ControllerMode,
      topology: 'mode2' as const,
      channelA: buildChannelConfig(
        'B 組',
        '#818cf8',
        'bg-indigo-500/10 border-indigo-500/30 text-indigo-300',
        0x001a,
        0x001b,
        0x001e
      ),
      channelB: undefined,
    };
  }, [step, selectedMode, combinedMode, numericValidation.parsedRaw, wizardParams, initialValues]);

  if (!open) return null;

  const enterStep = (
    targetStep: WizardStepId,
    workingParams: Record<number, number>,
    workingModified: Set<number>
  ) => {
    const nextParams = { ...workingParams };
    const nextModified = new Set(workingModified);

    if (isComboStep(targetStep)) {
      const addr = getStepRegisterAddrs(targetStep)[0];
      const { validEntries } = getFilteredStepOptions(
        targetStep,
        selectedMode,
        nextParams
      );
      if (addr !== undefined && validEntries.length > 0) {
        const cur = nextParams[addr];
        const validKeys = new Set(validEntries.map(([k]) => k));
        if (cur === undefined || !validKeys.has(cur)) {
          nextParams[addr] = validEntries[0][0];
          nextModified.add(addr);
        }
      }
    } else if (isNumericStep(targetStep)) {
      const nextDrafts: Record<number, string> = {};
      const defaults = WIZARD_ZERO_DEFAULTS[selectedMode];
      for (const addr of getStepRegisterAddrs(targetStep)) {
        const def = getRegisterDefinition(selectedMode, addr);
        if (!def) continue;
        let raw = nextParams[addr];
        const fallback = defaults[addr];
        if (fallback !== undefined && (raw === undefined || (raw === 0 && fallback !== 0))) {
          raw = fallback;
          nextParams[addr] = raw;
          nextModified.add(addr);
        }
        nextDrafts[addr] =
          raw !== undefined ? rawToPhysicalString(def, raw) : '';
      }
      setStepDrafts(nextDrafts);
    }

    setWizardParams(nextParams);
    setModifiedAddrs(nextModified);
    setStep(targetStep);
  };

  const handleSelectModel = (nextMode: ControllerMode) => {
    setSelectedMode(nextMode);
    if (nextMode !== syncedMode) {
      setSyncedMode(null);
      setInitialValues({});
      setWizardParams({});
      setModifiedAddrs(new Set());
      setCombinedMode(0);
    }
  };

  const handleConnectClick = async () => {
    setStepWarning(null);
    setIsConnecting(true);
    try {
      const regsMap = await onConnectAndRead(
        selectedMode,
        selectedBaud,
        selectedSlaveId
      );
      setInitialValues({ ...regsMap });
      setWizardParams({ ...regsMap });
      setSyncedMode(selectedMode);
      setModifiedAddrs(new Set());
      setCombinedMode(
        selectedMode === 'dual' ? inferDualCombinedMode(regsMap) : 0
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('No port selected')) {
        setStepWarning(msg);
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleBack = async () => {
    setStepWarning(null);
    if (step === 'connect' && connected) {
      await onDisconnect();
      setSyncedMode(null);
      setInitialValues({});
      setWizardParams({});
      setModifiedAddrs(new Set());
      setCombinedMode(0);
    }

    if (stepHistory.length > 0) {
      const prevStep = stepHistory[stepHistory.length - 1];
      setStepHistory((prev) => prev.slice(0, -1));
      enterStep(prevStep, wizardParams, modifiedAddrs);
    }
  };

  const handleNext = () => {
    setStepWarning(null);

    if (step === 'model') {
      setStepHistory((prev) => [...prev, 'model']);
      enterStep('connect', wizardParams, modifiedAddrs);
      return;
    }

    if (step === 'connect') {
      if (!connected || syncedMode !== selectedMode) {
        setStepWarning('請先連接控制器並同步參數才能繼續。');
        return;
      }
      const next = getNextWizardStep('connect', selectedMode, combinedMode, wizardParams);
      setStepHistory((prev) => [...prev, 'connect']);
      enterStep(next, wizardParams, modifiedAddrs);
      return;
    }

    if (step === 'd_mode') {
      if (combinedMode === 0) {
        setStepWarning('請先選擇一種操作模式。');
        return;
      }
      const nextParams = { ...wizardParams };
      const nextModified = new Set(modifiedAddrs);
      if (combinedMode === 1) {
        nextParams[0x0018] = 0;
        nextModified.add(0x0018);
      }
      const next = getNextWizardStep('d_mode', selectedMode, combinedMode, nextParams);
      setStepHistory((prev) => [...prev, 'd_mode']);
      enterStep(next, nextParams, nextModified);
      return;
    }

    if (isComboStep(step)) {
      const addr = getStepRegisterAddrs(step)[0];
      const val = wizardParams[addr] ?? comboFilterResult.validEntries[0]?.[0];
      if (addr === undefined || val === undefined) {
        setStepWarning('請先選擇一個有效項目。');
        return;
      }
      const nextParams = { ...wizardParams, [addr]: val };
      const nextModified = new Set(modifiedAddrs);
      nextModified.add(addr);

      if (step === '6_2g_link') {
        nextParams[0x0018] = val === 0 ? 1 : 3;
        nextModified.add(0x0018);
      }

      const next = getNextWizardStep(step, selectedMode, combinedMode, nextParams);
      setStepHistory((prev) => [...prev, step]);
      enterStep(next, nextParams, nextModified);
      return;
    }

    if (isNumericStep(step)) {
      if (Object.keys(numericValidation.errors).length > 0) {
        setStepWarning('請修正紅色標示欄位的輸入錯誤後再繼續。');
        return;
      }
      const nextParams = { ...wizardParams };
      const nextModified = new Set(modifiedAddrs);
      for (const [addrStr, raw] of Object.entries(numericValidation.parsedRaw)) {
        const addr = Number(addrStr);
        nextParams[addr] = raw;
        nextModified.add(addr);
      }
      const next = getNextWizardStep(step, selectedMode, combinedMode, nextParams);
      setStepHistory((prev) => [...prev, step]);
      enterStep(next, nextParams, nextModified);
    }
  };

  const handleCurveDrag = (channel: 'A' | 'B', patch: CurveDragPatch) => {
    const stepAddrs = getStepRegisterAddrs(step);
    const addrs =
      step === 's_limits'
        ? { max: 0x0008, min: 0x0009, db: 0x000d }
        : step === '11_2g_no_b_fb' && combinedMode !== 3
        ? { max: 0x001a, min: 0x001b, db: 0x001e }
        : channel === 'A'
        ? { max: 0x0010, min: 0x0011, db: 0x0014 }
        : { max: 0x001a, min: 0x001b, db: 0x001e };

    const updates: Array<[number, number]> = [];
    if (patch.minRaw !== undefined) updates.push([addrs.min, patch.minRaw]);
    if (patch.maxRaw !== undefined) updates.push([addrs.max, patch.maxRaw]);
    if (patch.deadbandPct !== undefined) updates.push([addrs.db, patch.deadbandPct]);

    setStepDrafts((prev) => {
      const next = { ...prev };
      for (const [addr, raw] of updates) {
        if (!stepAddrs.includes(addr)) continue;
        const def = getRegisterDefinition(selectedMode, addr);
        if (def) next[addr] = rawToPhysicalString(def, raw);
      }
      return next;
    });

    const offStepUpdates = updates.filter(([addr]) => !stepAddrs.includes(addr));
    if (offStepUpdates.length > 0) {
      setWizardParams((prev) => {
        const next = { ...prev };
        for (const [addr, raw] of offStepUpdates) {
          next[addr] = raw;
        }
        return next;
      });
      setModifiedAddrs((prev) => {
        const next = new Set(prev);
        for (const [addr] of offStepUpdates) {
          next.add(addr);
        }
        return next;
      });
    }
  };

  const handleConfirmApply = async () => {
    if (reviewItems.length === 0) {
      onClose();
      return;
    }
    setStepWarning(null);
    setIsApplying(true);
    try {
      const batch: ParameterBatchItem[] = reviewItems.map((item) => ({
        def: item.def,
        rawValue: item.newRaw,
      }));
      const ok = await onApplyWizardParams(selectedMode, batch);
      if (ok) {
        onClose();
      } else {
        setStepWarning('寫入控制器時發生錯誤，請檢查上方浮動提示與 RS-485 紀錄。');
      }
    } finally {
      setIsApplying(false);
    }
  };

  const comboAddr = isComboStep(step) ? getStepRegisterAddrs(step)[0] : undefined;
  const comboDef =
    comboAddr !== undefined
      ? getRegisterDefinition(selectedMode, comboAddr)
      : undefined;
  const numericAddrs = isNumericStep(step) ? getStepRegisterAddrs(step) : [];

  return (
    <div
      onClick={() => {
        if (!isConnecting && !isApplying) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wizard-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-800 bg-slate-900/95">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400">
              <Wand2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-sky-400 font-medium">
                快速設定精靈
              </div>
              <h3 id="wizard-modal-title" className="text-base font-semibold text-white">
                {getWizardStepTitle(step)}
              </h3>
            </div>
          </div>
          <button
            type="button"
            disabled={isConnecting || isApplying}
            onClick={onClose}
            aria-label="關閉精靈"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {stepWarning && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{stepWarning}</span>
            </div>
          )}

          {/* Step: Model selection */}
          {step === 'model' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                請選擇您要設定的 SUNSTAR 比例線圈控制器型號：
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'dual' as ControllerMode,
                    title: '雙控制器 (SY-DPCA-*-2)',
                    desc: '支援雙比例線圈獨立或連動控制（0000H ~ 0027H，40 筆暫存器）。',
                  },
                  {
                    id: 'single' as ControllerMode,
                    title: '單控制器 (SY-DPCA-*-1)',
                    desc: '單比例線圈輸出控制（0000H ~ 000DH，14 筆暫存器）。',
                  },
                ].map((opt) => {
                  const active = selectedMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectModel(opt.id)}
                      className={`text-left rounded-xl border p-4 space-y-1.5 transition cursor-pointer ${
                        active
                          ? 'bg-sky-500/10 border-sky-500 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-semibold">
                          <Cpu className="w-4 h-4 text-sky-400" />
                          {opt.title}
                        </span>
                        {active && (
                          <span className="w-5 h-5 rounded-full bg-sky-500 text-white flex items-center justify-center">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step: Modbus connection */}
          {step === 'connect' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                確認鮑率與設備位址後建立 USB-RS485 連線，精靈會自動預讀目前控制器設定作為基準。
              </p>

              <div className="grid sm:grid-cols-2 gap-3 rounded-xl bg-slate-950/70 border border-slate-800 p-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    鮑率 (Baud Rate)
                  </label>
                  <select
                    value={selectedBaud}
                    disabled={connected}
                    onChange={(e) => setSelectedBaud(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
                  >
                    {BAUD_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate} bps
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    設備位址 (Slave ID)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={247}
                    value={selectedSlaveId}
                    onChange={(e) =>
                      setSelectedSlaveId(
                        Math.max(1, Math.min(247, Number(e.target.value) || 1))
                      )
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/60 border border-slate-800 p-4">
                {connected && syncedMode === selectedMode ? (
                  <div className="flex items-center gap-2 text-emerald-400 text-xs font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      已連線並同步{' '}
                      {selectedMode === 'dual' ? '雙控制器 (40 筆)' : '單控制器 (14 筆)'}{' '}
                      參數
                    </span>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">
                    {connected
                      ? '序列埠已連線，請點擊右側按鈕讀取目標機型初始參數'
                      : '尚未連線，請點擊右側按鈕選擇 USB-RS485 序列埠'}
                  </div>
                )}

                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void handleConnectClick()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer"
                >
                  {connected ? (
                    <RefreshCw className={`w-3.5 h-3.5 ${isConnecting ? 'animate-spin' : ''}`} />
                  ) : (
                    <Plug className="w-3.5 h-3.5" />
                  )}
                  {isConnecting
                    ? '連線與讀取中...'
                    : connected
                    ? '重新讀取初始參數'
                    : '選擇 USB-RS485 並連線'}
                </button>
              </div>
            </div>
          )}

          {/* Step: Dual operating mode */}
          {step === 'd_mode' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                請選擇雙比例控制器的輸出與輸入控制拓樸架構：
              </p>
              <div className="space-y-2.5">
                {DUAL_MODE_CARDS.map((card) => {
                  const active = combinedMode === card.mode;
                  return (
                    <button
                      key={card.mode}
                      type="button"
                      onClick={() => setCombinedMode(card.mode)}
                      className={`w-full text-left rounded-xl border p-4 transition cursor-pointer ${
                        active
                          ? 'bg-sky-500/10 border-sky-500 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold">{card.title}</div>
                          <div className="text-[11px] text-sky-400 font-mono mt-0.5">
                            {card.subtitle}
                          </div>
                        </div>
                        {active && (
                          <span className="w-5 h-5 rounded-full bg-sky-500 text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-1.5">{card.detail}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step: Combo option selection */}
          {isComboStep(step) && comboAddr !== undefined && comboDef && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-sky-400">
                  {formatAddrHex(comboAddr)}
                </span>
                <span className="font-medium text-slate-200">{comboDef.name}</span>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                {comboFilterResult.validEntries.map(([val, label]) => {
                  const active = wizardParams[comboAddr] === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() =>
                        setWizardParams((prev) => ({ ...prev, [comboAddr]: val }))
                      }
                      className={`text-left rounded-xl border px-4 py-3 flex items-center justify-between gap-2 transition cursor-pointer ${
                        active
                          ? 'bg-sky-500/15 border-sky-500 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="text-sm font-medium">
                        <span className="font-mono text-sky-400 mr-2">{val}:</span>
                        {label}
                      </span>
                      {active && (
                        <span className="w-4 h-4 rounded-full bg-sky-500 text-white flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {comboFilterResult.excludedCount > 0 && (
                <p className="text-[11px] text-slate-400">
                  已自動過濾 {comboFilterResult.excludedCount}{' '}
                  個與先前輸入／反饋衝突的選項，避免重複指派端子。
                </p>
              )}
            </div>
          )}

          {/* Step: Numeric parameter inputs (+ embedded draggable curve) */}
          {isNumericStep(step) && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                {numericAddrs.map((addr) => {
                  const def = getRegisterDefinition(selectedMode, addr);
                  if (!def) return null;
                  const error = numericValidation.errors[addr];
                  const parsedRaw = numericValidation.parsedRaw[addr];
                  const isDirty =
                    !error &&
                    parsedRaw !== undefined &&
                    (initialValues[addr] === undefined ||
                      parsedRaw !== initialValues[addr]);
                  const rangeLabel = getPhysicalRangeLabel(def);
                  const draftVal = stepDrafts[addr] ?? '';

                  return (
                    <div
                      key={addr}
                      className={`rounded-xl border p-3 space-y-1.5 transition ${
                        error
                          ? 'bg-rose-500/5 border-rose-500/40'
                          : isDirty
                          ? 'bg-amber-500/5 border-amber-500/35'
                          : 'bg-slate-950/70 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-sky-400">
                            {formatAddrHex(addr)}
                          </span>
                          <span className="text-xs font-medium text-slate-100 truncate">
                            {def.name}
                          </span>
                        </div>
                        {isDirty && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-400 shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            已變更
                          </span>
                        )}
                      </div>

                      <div className="flex items-center">
                        <input
                          type="number"
                          min={
                            def.min !== undefined
                              ? Number(rawToPhysicalString(def, def.min))
                              : undefined
                          }
                          max={
                            def.max !== undefined
                              ? Number(rawToPhysicalString(def, def.max))
                              : undefined
                          }
                          step={def.step ?? 1}
                          value={draftVal}
                          onChange={(e) =>
                            setStepDrafts((prev) => ({
                              ...prev,
                              [addr]: e.target.value,
                            }))
                          }
                          className={`w-full bg-slate-900 border border-slate-700 px-3 py-1.5 text-sm font-mono text-right text-slate-100 ${
                            def.unit ? 'rounded-l-lg' : 'rounded-lg'
                          }`}
                        />
                        {def.unit && (
                          <span className="px-2.5 py-1.5 bg-slate-800 border border-l-0 border-slate-700 rounded-r-lg text-xs text-slate-400">
                            {def.unit}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                        <span className="text-slate-500">
                          {rangeLabel ? `範圍：${rangeLabel}` : ''}
                        </span>
                        {error && <span className="text-rose-400 font-medium">{error}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>

              {curveChartConfig && (
                <StaticCurveChart
                  mode={curveChartConfig.chartMode}
                  topology={curveChartConfig.topology}
                  embedded
                  connected={connected}
                  busy={isApplying}
                  channelA={curveChartConfig.channelA}
                  channelB={curveChartConfig.channelB}
                  onDragChange={handleCurveDrag}
                />
              )}
            </div>
          )}

          {/* Step: Final review & confirm */}
          {step === 'review' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                以下列出本次快速設定精靈即將寫入控制器的異動項目，確認無誤後點擊「確認並寫入控制器」：
              </p>

              {reviewItems.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                  所有參數皆與控制器目前設定一致，無需寫入任何變更。
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-950 text-slate-400 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2 font-mono">位址</th>
                        <th className="text-left px-3 py-2">參數名稱</th>
                        <th className="text-right px-3 py-2">原值</th>
                        <th className="text-right px-3 py-2">新值</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {reviewItems.map(({ def, oldRaw, newRaw }) => (
                        <tr key={def.addr} className="hover:bg-slate-800/30">
                          <td className="px-3 py-2 font-mono text-sky-400">
                            {formatAddrHex(def.addr)}
                          </td>
                          <td className="px-3 py-2 text-slate-200">{def.name}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-400">
                            {oldRaw !== undefined
                              ? formatRegisterValue(def, oldRaw)
                              : '--'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-400">
                            {formatRegisterValue(def, newRaw)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-800 bg-slate-900/95">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={stepHistory.length === 0 || isConnecting || isApplying}
              onClick={() => void handleBack()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              上一步
            </button>

            {step === 'model' && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-slate-200 transition cursor-pointer"
              >
                直接進入主畫面
              </button>
            )}
          </div>

          {step === 'review' ? (
            <button
              type="button"
              disabled={isApplying}
              onClick={() => void handleConfirmApply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
            >
              <Check className="w-3.5 h-3.5" />
              {isApplying
                ? '寫入控制器中...'
                : reviewItems.length > 0
                ? `確認並寫入控制器 (${reviewItems.length} 項)`
                : '完成並關閉'}
            </button>
          ) : (
            <button
              type="button"
              disabled={isConnecting}
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer"
            >
              <span>{step === 'model' ? '開始精靈設定' : '下一步'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
