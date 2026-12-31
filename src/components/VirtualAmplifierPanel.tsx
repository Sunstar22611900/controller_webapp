import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Cpu,
  Save,
  Unplug,
  Usb,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  type ControllerMode,
  getLocalizedRegisterDefinition,
} from '../modbus/registers';
import {
  computeLedState,
  createInitialPanelState,
  type DigitCell,
  getActiveSevenSegText,
  getMenuDescriptors,
  type PanelEvent,
  type PanelParamDescriptor,
  type PanelState,
  parseSevenSegText,
  reducePanelEvent,
  SEVEN_SEG_MAP,
} from '../modbus/panelSpec';
import {
  type DemoSimConfig,
  type DemoWiringState,
  type PanelDeviceSnapshot,
  type VirtualModbusClient,
} from '../modbus/virtualModbusClient';

interface VirtualAmplifierPanelProps {
  mode: ControllerMode;
  connected: boolean;
  config: DemoSimConfig;
  deviceValues: Record<number, number>;
  virtualClient: VirtualModbusClient | null;
  onChangeConfig: (
    updater: DemoSimConfig | ((prev: DemoSimConfig) => DemoSimConfig)
  ) => void;
  onSetAllWiring: (allConnected: boolean) => void;
}

type PanelButtonId = 'DOWN' | 'UP' | 'SET';

interface HoldIndicator {
  button: PanelButtonId;
  progress: number; // 0..1
}

function SevenSegDigit({
  cell,
  powered,
}: {
  cell: DigitCell;
  powered: boolean;
}) {
  const segs = SEVEN_SEG_MAP[cell.char] ?? SEVEN_SEG_MAP[' '];
  const onColor = '#ef4444';
  const offColor = powered
    ? 'rgba(255, 255, 255, 0.07)'
    : 'rgba(255, 255, 255, 0.03)';

  // Clean angled 7-segment coordinates inside 0..64 x 0..86 viewBox
  const paths: Array<{ key: keyof typeof segs; d: string }> = [
    { key: 'a', d: 'M14 6 L48 6 L42 13 L19 13 Z' },
    { key: 'b', d: 'M50 8 L54 12 L51 39 L45 35 L48 14 Z' },
    { key: 'c', d: 'M46 46 L50 49 L47 76 L41 80 L39 72 L42 49 Z' },
    { key: 'd', d: 'M10 80 L39 80 L34 73 L16 73 Z' },
    { key: 'e', d: 'M12 46 L17 49 L14 72 L8 78 L6 74 L9 49 Z' },
    { key: 'f', d: 'M14 8 L18 14 L15 36 L10 39 L12 12 Z' },
    { key: 'g', d: 'M13 43 L18 39 L43 39 L47 43 L42 47 L17 47 Z' },
  ];

  return (
    <svg viewBox="0 0 64 88" className="w-11 h-16 sm:w-12 sm:h-[70px]">
      {paths.map(({ key, d }) => {
        const lit = powered && segs[key];
        return (
          <path
            key={key}
            d={d}
            fill={lit ? onColor : offColor}
            style={
              lit
                ? { filter: 'drop-shadow(0 0 4px rgba(239, 68, 68, 0.75))' }
                : undefined
            }
          />
        );
      })}
      <circle
        cx={56}
        cy={77}
        r={4.2}
        fill={powered && cell.dp ? onColor : offColor}
        style={
          powered && cell.dp
            ? { filter: 'drop-shadow(0 0 4px rgba(239, 68, 68, 0.8))' }
            : undefined
        }
      />
    </svg>
  );
}

interface WiringPillConfig {
  key: keyof DemoWiringState;
  pillLabel: string;
  title: string;
  missingHint: string;
  severity: 'error' | 'warn' | 'muted';
  colorHex: string;
}

export default function VirtualAmplifierPanel({
  mode,
  connected,
  config,
  deviceValues,
  virtualClient,
  onChangeConfig,
  onSetAllWiring,
}: VirtualAmplifierPanelProps) {
  const { locale, t } = useI18n();
  const { wiring } = config;

  const [snapshot, setSnapshot] = useState<PanelDeviceSnapshot | null>(() =>
    virtualClient?.getPanelSnapshot() ?? null
  );
  const [panelState, setPanelState] = useState<PanelState>(() =>
    createInitialPanelState(config.wiring.power, Date.now())
  );
  const [holdIndicator, setHoldIndicator] = useState<HoldIndicator | null>(null);
  const [pressedBtn, setPressedBtn] = useState<PanelButtonId | null>(null);
  const [holdFlashBtn, setHoldFlashBtn] = useState<PanelButtonId | null>(null);

  const panelStateRef = useRef(panelState);
  panelStateRef.current = panelState;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const holdTimerRef = useRef<number | null>(null);
  const repeatTimerRef = useRef<number | null>(null);
  const holdCompletedRef = useRef(false);
  const repeatCountRef = useRef(0);

  const clearButtonTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
    setHoldIndicator(null);
    setPressedBtn(null);
    repeatCountRef.current = 0;
  }, []);

  const dispatchPanelEvent = useCallback(
    (event: PanelEvent) => {
      if (!virtualClient) return;
      const snap = virtualClient.getPanelSnapshot();
      setSnapshot(snap);
      setPanelState((prev) => reducePanelEvent(prev, event, snap, virtualClient));
    },
    [virtualClient]
  );

  // Sync with virtualClient events
  useEffect(() => {
    if (!virtualClient) return;
    setSnapshot(virtualClient.getPanelSnapshot());
    return virtualClient.subscribe(() => {
      setSnapshot(virtualClient.getPanelSnapshot());
    });
  }, [virtualClient]);

  // Refresh snapshot when demo simulation config updates
  useEffect(() => {
    if (!virtualClient) return;
    setSnapshot(virtualClient.getPanelSnapshot());
  }, [virtualClient, config, mode]);

  // Track power transitions
  const prevPowerRef = useRef(wiring.power);
  useEffect(() => {
    if (prevPowerRef.current !== wiring.power) {
      prevPowerRef.current = wiring.power;
      clearButtonTimers();
      dispatchPanelEvent({
        type: 'POWER_CHANGED',
        powered: wiring.power,
        nowMs: Date.now(),
      });
    }
  }, [wiring.power, clearButtonTimers, dispatchPanelEvent]);

  // Track mode transitions
  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      clearButtonTimers();
      dispatchPanelEvent({
        type: 'MODE_CHANGED',
        powered: wiring.power,
        nowMs: Date.now(),
      });
    }
  }, [mode, wiring.power, clearButtonTimers, dispatchPanelEvent]);

  // Live 250ms tick for 7-segment display & 60s menu timeout while powered
  useEffect(() => {
    if (!wiring.power || !virtualClient) return;
    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      const snap = virtualClient.getPanelSnapshot();
      setSnapshot(snap);
      setPanelState((prev) => {
        if (
          prev.screen === 'paramSelect' ||
          prev.screen === 'valueEdit' ||
          (prev.pctPreviewUntilMs > 0 && nowMs >= prev.pctPreviewUntilMs)
        ) {
          return reducePanelEvent(prev, { type: 'TICK', nowMs }, snap, virtualClient);
        }
        return prev;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [wiring.power, virtualClient]);

  useEffect(() => {
    if (panelState.screen === 'normal') {
      clearButtonTimers();
    }
  }, [panelState.screen, clearButtonTimers]);

  useEffect(() => {
    return () => clearButtonTimers();
  }, [clearButtonTimers]);

  const triggerHoldFlash = useCallback((btn: PanelButtonId) => {
    setHoldFlashBtn(btn);
    window.setTimeout(() => {
      setHoldFlashBtn((cur) => (cur === btn ? null : cur));
    }, 350);
  }, []);

  const handleButtonPointerDown = (
    btn: PanelButtonId,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    if (!wiring.power || !virtualClient) return;

    clearButtonTimers();
    e.currentTarget.setPointerCapture(e.pointerId);
    setPressedBtn(btn);
    holdCompletedRef.current = false;

    const snap = virtualClient.getPanelSnapshot();
    const state = panelStateRef.current;

    if (btn === 'SET') {
      const startMs = performance.now();
      setHoldIndicator({ button: 'SET', progress: 0 });
      holdTimerRef.current = window.setInterval(() => {
        const elapsed = performance.now() - startMs;
        const progress = Math.min(1, elapsed / 2000);
        setHoldIndicator({ button: 'SET', progress });
        if (elapsed >= 2000) {
          holdCompletedRef.current = true;
          clearButtonTimers();
          triggerHoldFlash('SET');
          dispatchPanelEvent({ type: 'SET_HOLD_2S', nowMs: Date.now() });
        }
      }, 40);
      return;
    }

    // UP button in Dual paramSelect: short press = next item, 2s hold = toggle PID menu
    if (btn === 'UP' && state.screen === 'paramSelect' && snap.mode === 'dual') {
      const startMs = performance.now();
      setHoldIndicator({ button: 'UP', progress: 0 });
      holdTimerRef.current = window.setInterval(() => {
        const elapsed = performance.now() - startMs;
        const progress = Math.min(1, elapsed / 2000);
        setHoldIndicator({ button: 'UP', progress });
        if (elapsed >= 2000) {
          holdCompletedRef.current = true;
          clearButtonTimers();
          triggerHoldFlash('UP');
          dispatchPanelEvent({ type: 'UP_HOLD_2S', nowMs: Date.now() });
        }
      }, 40);
      return;
    }

    // Immediate single step for UP / DOWN in other states
    const stepType = btn === 'UP' ? 'UP_STEP' : 'DOWN_STEP';
    dispatchPanelEvent({ type: stepType, nowMs: Date.now() });

    const isValueFastRepeat =
      state.screen === 'valueEdit' ||
      (state.screen === 'normal' &&
        snap.mode === 'single' &&
        (snap.ramRegs[0x0003] ?? 0) === 4);

    const holdThresholdMs = isValueFastRepeat ? 2000 : 650;
    const startMs = performance.now();

    if (isValueFastRepeat) {
      setHoldIndicator({ button: btn, progress: 0 });
    }

    holdTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - startMs;
      if (isValueFastRepeat) {
        setHoldIndicator({
          button: btn,
          progress: Math.min(1, elapsed / holdThresholdMs),
        });
      }
      if (elapsed >= holdThresholdMs) {
        if (holdTimerRef.current !== null) {
          window.clearInterval(holdTimerRef.current);
          holdTimerRef.current = null;
        }
        setHoldIndicator(null);
        triggerHoldFlash(btn);
        repeatCountRef.current = 0;

        const desc = getMenuDescriptors(
          snap.mode,
          panelStateRef.current.menuGroup
        )[panelStateRef.current.selectedIndex];
        const wideRange = desc ? desc.max - desc.min >= 200 : false;

        repeatTimerRef.current = window.setInterval(() => {
          repeatCountRef.current += 1;
          const mult =
            isValueFastRepeat && wideRange && repeatCountRef.current > 14
              ? 10
              : 1;
          dispatchPanelEvent({
            type: stepType,
            nowMs: Date.now(),
            repeatStep: mult,
          });
        }, isValueFastRepeat ? 85 : 220);
      }
    }, 45);
  };

  const handleButtonPointerUp = (
    btn: PanelButtonId,
    isCancel: boolean,
    e: ReactPointerEvent<HTMLButtonElement>
  ) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const wasHoldCompleted = holdCompletedRef.current;
    const snap = snapshotRef.current;
    const state = panelStateRef.current;
    clearButtonTimers();

    if (isCancel || !wiring.power || wasHoldCompleted) return;

    if (btn === 'SET') {
      dispatchPanelEvent({ type: 'SET_SHORT', nowMs: Date.now() });
    } else if (
      btn === 'UP' &&
      state.screen === 'paramSelect' &&
      snap?.mode === 'dual'
    ) {
      dispatchPanelEvent({ type: 'UP_STEP', nowMs: Date.now() });
    }
  };

  const toggleWire = (key: keyof DemoWiringState) => {
    onChangeConfig((prev) => {
      const nextChecked = !prev.wiring[key];
      const next: DemoSimConfig = {
        ...prev,
        wiring: { ...prev.wiring, [key]: nextChecked },
      };
      if (!nextChecked) {
        if ((key === 'coilA' || key === 'coil') && prev.faultA === 'coilShort') {
          next.faultA = 'none';
        }
        if (key === 'coilB' && prev.faultB === 'coilShort') {
          next.faultB = 'none';
        }
      }
      return next;
    });
  };

  const sig1IsCurrent = (snapshot?.ramRegs[0x0006] ?? deviceValues[0x0006]) === 2;
  const sig2IsCurrent = (snapshot?.ramRegs[0x0007] ?? deviceValues[0x0007]) === 2;
  const dualBNoOutput =
    mode === 'dual' &&
    (snapshot?.ramRegs[0x0018] ?? deviceValues[0x0018]) === 0;
  const singleInputSel =
    snapshot?.ramRegs[0x0003] ?? deviceValues[0x0003] ?? 0;
  const singlePeaEnabled =
    mode === 'single' &&
    (snapshot?.ramRegs[0x0004] ?? deviceValues[0x0004] ?? 0) === 1;

  const wiringPills: WiringPillConfig[] = useMemo(
    () =>
      mode === 'dual'
        ? [
            {
              key: 'power',
              pillLabel: t('demo.pillPower'),
              title: t('demo.wirePowerTitle'),
              missingHint: t('demo.wirePowerMissing'),
              severity: 'error',
              colorHex: '#ef4444',
            },
            {
              key: 'coilA',
              pillLabel: t('demo.pillCoilA'),
              title: t('demo.wireCoilATitle'),
              missingHint: t('demo.wireCoilAMissing'),
              severity: 'error',
              colorHex: '#38bdf8',
            },
            {
              key: 'coilB',
              pillLabel: t('demo.pillCoilB'),
              title: t('demo.wireCoilBTitle'),
              missingHint: dualBNoOutput
                ? t('demo.wireCoilBNoOutputNote')
                : t('demo.wireCoilBMissing'),
              severity: dualBNoOutput ? 'muted' : 'error',
              colorHex: '#818cf8',
            },
            {
              key: 'signal1',
              pillLabel: t('demo.pillSig1'),
              title: t('demo.wireSig1Title'),
              missingHint: sig1IsCurrent
                ? t('demo.wireSig1MissingCurrent')
                : t('demo.wireSig1MissingVoltage'),
              severity: sig1IsCurrent ? 'error' : 'warn',
              colorHex: '#10b981',
            },
            {
              key: 'signal2',
              pillLabel: t('demo.pillSig2'),
              title: t('demo.wireSig2Title'),
              missingHint: sig2IsCurrent
                ? t('demo.wireSig2MissingCurrent')
                : t('demo.wireSig2MissingVoltage'),
              severity: sig2IsCurrent ? 'error' : 'warn',
              colorHex: '#14b8a6',
            },
            {
              key: 'rs485',
              pillLabel: t('demo.pillRs485'),
              title: t('demo.wireRs485Title'),
              missingHint: t('demo.wireRs485Missing'),
              severity: 'error',
              colorHex: '#f59e0b',
            },
          ]
        : [
            {
              key: 'power',
              pillLabel: t('demo.pillPower'),
              title: t('demo.wirePowerTitle'),
              missingHint: t('demo.wirePowerMissing'),
              severity: 'error',
              colorHex: '#ef4444',
            },
            {
              key: 'coil',
              pillLabel: t('demo.pillCoil'),
              title: t('demo.wireSingleCoilTitle'),
              missingHint: t('demo.wireSingleCoilMissing'),
              severity: 'error',
              colorHex: '#38bdf8',
            },
            {
              key: 'voltageSignal',
              pillLabel: t('demo.pillVolt'),
              title: t('demo.wireVoltageTitle'),
              missingHint: t('demo.wireVoltageMissing'),
              severity:
                singleInputSel === 0 || singleInputSel === 1 ? 'warn' : 'muted',
              colorHex: '#10b981',
            },
            {
              key: 'currentSignal',
              pillLabel: t('demo.pillCurr'),
              title: t('demo.wireCurrentTitle'),
              missingHint: t('demo.wireCurrentMissing'),
              severity: singleInputSel === 2 ? 'error' : 'muted',
              colorHex: '#14b8a6',
            },
            {
              key: 'enableSignal',
              pillLabel: t('demo.pillEn'),
              title: t('demo.wireEnTitle'),
              missingHint: singlePeaEnabled
                ? t('demo.wireEnMissingActive')
                : t('demo.wireEnMissingIdle'),
              severity: singlePeaEnabled ? 'warn' : 'muted',
              colorHex: '#a855f7',
            },
            {
              key: 'rs485',
              pillLabel: t('demo.pillRs485'),
              title: t('demo.wireRs485Title'),
              missingHint: t('demo.wireRs485Missing'),
              severity: 'error',
              colorHex: '#f59e0b',
            },
          ],
    [mode, dualBNoOutput, sig1IsCurrent, sig2IsCurrent, singleInputSel, singlePeaEnabled, t]
  );

  const nowMs = Date.now();
  const displayText = snapshot
    ? getActiveSevenSegText(panelState, snapshot, nowMs)
    : '   ';
  const digits = parseSevenSegText(displayText);
  const led = snapshot
    ? computeLedState(snapshot)
    : {
        color: 'off' as const,
        blink: false,
        labelKey: 'demo.panelLedOff' as const,
      };

  const activeDesc: PanelParamDescriptor | undefined =
    snapshot &&
    (panelState.screen === 'paramSelect' || panelState.screen === 'valueEdit')
      ? getMenuDescriptors(snapshot.mode, panelState.menuGroup)[
          panelState.selectedIndex
        ]
      : undefined;

  const describeActiveParam = (): string => {
    if (!activeDesc) return '';
    if (activeDesc.kind === 'actionSave') return t('demo.panelActionSaveDesc');
    if (activeDesc.kind === 'actionReset') return t('demo.panelActionResetDesc');
    if (activeDesc.kind === 'actionClear') return t('demo.panelActionClearDesc');
    if (activeDesc.kind === 'singleSlave') {
      return t('demo.panelAdrSingleDesc');
    }
    if (activeDesc.kind === 'singleBaud') {
      return t('demo.panelBdrSingleDesc');
    }
    if (activeDesc.addr === 0x000b) {
      return t('demo.panelAdrDesc');
    }
    if (activeDesc.addr === 0x000c) {
      return t('demo.panelBdrDesc');
    }
    if (activeDesc.addr !== undefined) {
      const def = getLocalizedRegisterDefinition(mode, activeDesc.addr, locale);
      if (def) return def.name;
    }
    return activeDesc.code;
  };

  const panelHintText = !wiring.power
    ? t('demo.panelHintPowerOff')
    : holdIndicator
    ? t('demo.panelHoldHint', {
        sec: (holdIndicator.progress * 2).toFixed(1),
      })
    : panelState.screen === 'normal'
    ? mode === 'single' && (snapshot?.ramRegs[0x0003] ?? 0) === 4
      ? t('demo.panelHintNormalPct', { val: snapshot?.ramRegs[0x0006] ?? 0 })
      : t('demo.panelHintNormal')
    : panelState.screen === 'paramSelect'
    ? mode === 'dual'
      ? t('demo.panelHintSelectDual')
      : t('demo.panelHintSelect')
    : t('demo.panelHintEdit');

  const unwiredAlerts = wiringPills.filter(
    (p) => !wiring[p.key] && p.severity !== 'muted'
  );

  // SVG 11-pin terminal geometry: 11 terminals * 48px = 528px wide
  const pinCenters = Array.from({ length: 11 }, (_, i) => 24 + i * 48);

  const renderTerminalWire = (
    pinIndex: number,
    wireKey: keyof DemoWiringState,
    colorHex: string,
    label?: string
  ) => {
    const cx = pinCenters[pinIndex];
    const wired = wiring[wireKey];
    return (
      <g
        key={`wire-${wireKey}-${pinIndex}`}
        onClick={() => toggleWire(wireKey)}
        className="cursor-pointer"
      >
        {wired ? (
          <>
            <line
              x1={cx}
              y1={84}
              x2={cx}
              y2={116}
              stroke={colorHex}
              strokeWidth={4}
              strokeLinecap="round"
            />
            {label && (
              <text
                x={cx}
                y={104}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono"
              >
                {label}
              </text>
            )}
          </>
        ) : (
          <line
            x1={cx}
            y1={84}
            x2={cx}
            y2={116}
            stroke="currentColor"
            className="text-rose-500/70"
            strokeWidth={2}
            strokeDasharray="3 3"
          />
        )}
      </g>
    );
  };

  const renderPanelButton = (btn: PanelButtonId) => {
    const isPressed = pressedBtn === btn;
    const isFlashing = holdFlashBtn === btn;
    const activeHold =
      holdIndicator?.button === btn ? holdIndicator.progress : 0;
    const circumference = 2 * Math.PI * 27;
    const dashOffset = circumference * (1 - activeHold);

    return (
      <button
        key={btn}
        type="button"
        disabled={!wiring.power}
        onPointerDown={(e) => handleButtonPointerDown(btn, e)}
        onPointerUp={(e) => handleButtonPointerUp(btn, false, e)}
        onPointerCancel={(e) => handleButtonPointerUp(btn, true, e)}
        onContextMenu={(e) => e.preventDefault()}
        className={`relative w-14 h-14 rounded-full bg-zinc-700 hover:bg-zinc-600 text-zinc-50 border-2 flex items-center justify-center text-xs font-bold tracking-wide shadow-md select-none touch-none transition-transform ${
          !wiring.power
            ? 'opacity-45 border-zinc-600 cursor-not-allowed'
            : isPressed
            ? 'scale-95 border-sky-400 cursor-pointer'
            : isFlashing
            ? 'scale-105 border-emerald-400 ring-2 ring-emerald-400/50 cursor-pointer'
            : 'border-zinc-500 cursor-pointer'
        }`}
      >
        {activeHold > 0 && (
          <svg
            viewBox="0 0 64 64"
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 -rotate-90 pointer-events-none"
          >
            <circle
              cx={32}
              cy={32}
              r={27}
              fill="none"
              stroke="#38bdf8"
              strokeWidth={3}
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
            />
          </svg>
        )}
        <span>{btn}</span>
      </button>
    );
  };

  return (
    <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3.5 space-y-3">
      {/* Outer Card Header matching right-hand panel */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
        <div className="flex items-center gap-2 min-h-7">
          <Cable className="w-4 h-4 text-amber-400 shrink-0" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
            {t('demo.wiringTitle')}
          </h3>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSetAllWiring(true)}
            className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium transition cursor-pointer"
          >
            {t('demo.wireAllBtn')}
          </button>
          <button
            type="button"
            onClick={() => onSetAllWiring(false)}
            className="h-7 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition cursor-pointer"
          >
            {t('demo.unwireAllBtn')}
          </button>
        </div>
      </div>

      {/* Inner Card 1: Proportional Controller Front Panel, Right-Side Wiring Pills & 11-Pin Block */}
      <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-3 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch justify-between gap-3">
          {/* Left / Main Area: Card Title + Centered 7-Seg / LED / Buttons */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Cpu className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{t('demo.ampCardTitle')}</span>
            </div>

            {/* 7-Segment Display centered above UP button, circular LED slightly to the right */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 px-1">
              <div aria-hidden="true" />

              {/* 7-Segment LED Bezel (intentionally always dark for authentic LED contrast) */}
              <div
                style={{ backgroundColor: '#0b1120' }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border-2 border-slate-700 shadow-inner justify-self-center"
              >
                {digits.map((cell, idx) => (
                  <SevenSegDigit
                    key={idx}
                    cell={cell}
                    powered={Boolean(wiring.power)}
                  />
                ))}
              </div>

              {/* LED Indicator slightly to the right of the 7-segment display */}
              <div className="justify-self-start flex items-center">
                <div
                  title={t(led.labelKey)}
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border-2 flex items-center justify-center text-[10px] font-bold tracking-wider transition ${
                    led.color === 'off'
                      ? 'bg-slate-900 border-slate-700 text-slate-500'
                      : led.color === 'yellow'
                      ? 'bg-amber-400 border-amber-300 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.7)]'
                      : led.color === 'green'
                      ? 'bg-emerald-500 border-emerald-300 text-zinc-50 shadow-[0_0_12px_rgba(16,185,129,0.7)]'
                      : `bg-rose-500 border-rose-300 text-zinc-50 shadow-[0_0_12px_rgba(244,63,94,0.8)] ${
                          led.blink ? 'animate-pulse' : ''
                        }`
                  }`}
                >
                  LED
                </div>
              </div>
            </div>

            {/* Tactile DOWN / UP / SET Buttons (centered on UP / 7-segment centerline) */}
            <div className="flex flex-col items-center gap-2 pt-0.5">
              <div className="flex items-center justify-center gap-4 sm:gap-6">
                {renderPanelButton('DOWN')}
                {renderPanelButton('UP')}
                {renderPanelButton('SET')}
              </div>

              {/* LED description & Flash status badges */}
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded-full bg-slate-950/80 border border-slate-800 text-slate-300 font-medium">
                  {t(led.labelKey)}
                </span>
                {wiring.power && snapshot && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                      snapshot.hasUnsavedChanges
                        ? 'bg-amber-500/10 border-amber-500/35 text-amber-400 font-medium'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    }`}
                  >
                    {snapshot.hasUnsavedChanges ? (
                      <>
                        <Save className="w-3 h-3" />
                        <span>{t('demo.panelUnsavedFlash')}</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{t('demo.panelSavedFlash')}</span>
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-center">
                {activeDesc && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-sky-300 font-medium">
                    {panelState.menuGroup === 'pid' && (
                      <span className="px-1 rounded bg-indigo-500/25 text-indigo-300 font-semibold">
                        {t('demo.panelPidBadge')}
                      </span>
                    )}
                    <span className="font-mono font-bold">{activeDesc.code}</span>
                    <span>· {describeActiveParam()}</span>
                  </span>
                )}
                <span className="text-slate-400">{panelHintText}</span>
              </div>
            </div>
          </div>

          {/* Top-Right Vertical Stack of Terminal Wiring Toggle Pills */}
          <div className="flex flex-row flex-wrap sm:flex-col items-center sm:items-end justify-center sm:justify-start gap-1.5 shrink-0">
            {wiringPills.map((pill) => {
              const checked = wiring[pill.key];
              const isError = !checked && pill.severity === 'error';
              const isWarn = !checked && pill.severity === 'warn';
              return (
                <button
                  key={pill.key}
                  type="button"
                  title={`${pill.title} — ${
                    checked ? t('demo.wireOk') : pill.missingHint
                  }`}
                  onClick={() => toggleWire(pill.key)}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium border transition cursor-pointer ${
                    checked
                      ? 'bg-slate-950/80 border-slate-700 text-slate-200 hover:border-slate-600'
                      : isError
                      ? 'bg-rose-500/15 border-rose-500/50 text-rose-400'
                      : isWarn
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-400'
                      : 'bg-slate-950/50 border-slate-800 text-slate-400'
                  }`}
                >
                  {checked ? (
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: pill.colorHex }}
                    />
                  ) : (
                    <Unplug className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{pill.pillLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Bottom Row: 11-Pin Schematic Terminal Block + Diagnostic Strip */}
        <div className="pt-2 border-t border-slate-800/80 space-y-2">
          <svg
            viewBox="0 0 528 122"
            className="w-full h-auto select-none"
            aria-label="Amplifier terminal schematic"
          >
            {/* Top group annotations */}
            {mode === 'dual' ? (
              <>
                <text x={24} y={16} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">GND</text>
                <text x={72} y={16} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">VS+</text>
                <text x={144} y={16} textAnchor="middle" className="fill-sky-400 text-[10px] font-semibold font-mono">Coil_A</text>
                <text x={120} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">+</text>
                <text x={168} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">-</text>
                <rect x={128} y={24} width={32} height={11} fill="none" stroke="currentColor" className="text-slate-500" strokeWidth={1.2} />

                <text x={240} y={16} textAnchor="middle" className="fill-indigo-400 text-[10px] font-semibold font-mono">Coil_B</text>
                <text x={216} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">+</text>
                <text x={264} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">-</text>
                <rect x={224} y={24} width={32} height={11} fill="none" stroke="currentColor" className="text-slate-500" strokeWidth={1.2} />

                <text x={312} y={16} textAnchor="middle" className="fill-emerald-400 text-[10px] font-mono">CMD1</text>
                <text x={360} y={16} textAnchor="middle" className="fill-teal-400 text-[10px] font-mono">CMD2</text>
                <text x={408} y={16} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">Vref</text>

                <text x={480} y={16} textAnchor="middle" className="fill-amber-400 text-[10px] font-semibold font-mono">RS485</text>
                <text x={456} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">+</text>
                <text x={504} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">-</text>
                <rect x={464} y={24} width={32} height={11} fill="none" stroke="currentColor" className="text-slate-500" strokeWidth={1.2} />
              </>
            ) : (
              <>
                <text x={24} y={16} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">VS-</text>
                <text x={72} y={16} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">VS+</text>
                <text x={144} y={16} textAnchor="middle" className="fill-sky-400 text-[10px] font-semibold font-mono">Out</text>
                <text x={120} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">+</text>
                <text x={168} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">-</text>
                <rect x={128} y={24} width={32} height={11} fill="none" stroke="currentColor" className="text-slate-500" strokeWidth={1.2} />

                <text x={216} y={16} textAnchor="middle" className="fill-emerald-400 text-[10px] font-mono">Vi+</text>
                <text x={264} y={16} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">Vi-/Ii-</text>
                <text x={312} y={16} textAnchor="middle" className="fill-teal-400 text-[10px] font-mono">Ii+</text>
                <text x={360} y={16} textAnchor="middle" className="fill-purple-400 text-[9px] font-mono font-semibold">EN</text>
                <text x={408} y={16} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">Vref</text>
                <text x={480} y={16} textAnchor="middle" className="fill-amber-400 text-[10px] font-semibold font-mono">RS485</text>
                <text x={456} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">D+</text>
                <text x={504} y={32} textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">D-</text>
                <rect x={464} y={24} width={32} height={11} fill="none" stroke="currentColor" className="text-slate-500" strokeWidth={1.2} />
              </>
            )}

            {/* 11 Terminal Screws */}
            {pinCenters.map((cx, idx) => {
              const pinNum = idx + 1;
              let wireKey: keyof DemoWiringState | null = null;
              let isWired = false;
              let isAlert = false;

              if (pinNum <= 2) {
                wireKey = 'power';
                isWired = wiring.power;
                isAlert = !isWired;
              } else if (pinNum <= 4) {
                wireKey = mode === 'dual' ? 'coilA' : 'coil';
                isWired = wiring[wireKey];
                isAlert = !isWired;
              } else if (pinNum >= 10) {
                wireKey = 'rs485';
                isWired = wiring.rs485;
                isAlert = !isWired;
              } else if (mode === 'dual') {
                if (pinNum <= 6) wireKey = 'coilB';
                else if (pinNum === 7) wireKey = 'signal1';
                else if (pinNum === 8) wireKey = 'signal2';
                isWired = wireKey ? wiring[wireKey] : false;
                isAlert = Boolean(
                  wireKey && !isWired && !(wireKey === 'coilB' && dualBNoOutput)
                );
              } else {
                if (pinNum === 5) {
                  wireKey = 'voltageSignal';
                  isWired = wiring.voltageSignal;
                  isAlert =
                    (singleInputSel === 0 || singleInputSel === 1) &&
                    !wiring.voltageSignal;
                } else if (pinNum === 6) {
                  wireKey =
                    singleInputSel === 2 ? 'currentSignal' : 'voltageSignal';
                  isWired = wiring.voltageSignal || wiring.currentSignal;
                  isAlert =
                    ((singleInputSel === 0 || singleInputSel === 1) &&
                      !wiring.voltageSignal) ||
                    (singleInputSel === 2 && !wiring.currentSignal);
                } else if (pinNum === 7) {
                  wireKey = 'currentSignal';
                  isWired = wiring.currentSignal;
                  isAlert = singleInputSel === 2 && !wiring.currentSignal;
                } else if (pinNum === 8) {
                  wireKey = 'enableSignal';
                  isWired = wiring.enableSignal;
                  isAlert = singlePeaEnabled && !wiring.enableSignal;
                }
              }

              return (
                <g
                  key={pinNum}
                  onClick={wireKey ? () => toggleWire(wireKey) : undefined}
                  className={wireKey ? 'cursor-pointer' : undefined}
                >
                  <rect
                    x={idx * 48 + 2}
                    y={38}
                    width={44}
                    height={46}
                    rx={4}
                    className={
                      isAlert
                        ? 'fill-rose-500/15 stroke-rose-500'
                        : isWired
                        ? 'fill-slate-900 stroke-slate-600'
                        : 'fill-slate-900/50 stroke-slate-700'
                    }
                    strokeWidth={1.5}
                  />
                  <circle
                    cx={cx}
                    cy={57}
                    r={12}
                    className="fill-slate-950 stroke-slate-500"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={cx - 7}
                    y1={51}
                    x2={cx + 7}
                    y2={63}
                    className="stroke-slate-500"
                    strokeWidth={1.4}
                  />
                  <text
                    x={cx}
                    y={80}
                    textAnchor="middle"
                    className="fill-slate-400 text-[9px] font-mono"
                  >
                    {pinNum}
                  </text>
                </g>
              );
            })}

            {/* Downward wires matching mode */}
            {renderTerminalWire(0, 'power', '#334155')}
            {renderTerminalWire(1, 'power', '#ef4444')}
            {mode === 'dual' ? (
              <>
                {renderTerminalWire(2, 'coilA', '#38bdf8')}
                {renderTerminalWire(3, 'coilA', '#0284c7')}
                {renderTerminalWire(4, 'coilB', '#818cf8')}
                {renderTerminalWire(5, 'coilB', '#6366f1')}
                {renderTerminalWire(6, 'signal1', '#10b981')}
                {renderTerminalWire(7, 'signal2', '#14b8a6')}
              </>
            ) : (
              <>
                {renderTerminalWire(2, 'coil', '#38bdf8')}
                {renderTerminalWire(3, 'coil', '#0284c7')}
                {/* Voltage signal pair (Pin 5 Vi+ & Pin 6 left Vi-) */}
                {renderTerminalWire(4, 'voltageSignal', '#10b981')}
                <g
                  onClick={() => toggleWire('voltageSignal')}
                  className="cursor-pointer"
                >
                  {wiring.voltageSignal ? (
                    <line
                      x1={pinCenters[5] - 6}
                      y1={84}
                      x2={pinCenters[5] - 6}
                      y2={116}
                      stroke="#059669"
                      strokeWidth={3.5}
                      strokeLinecap="round"
                    />
                  ) : (
                    <line
                      x1={pinCenters[5] - 6}
                      y1={84}
                      x2={pinCenters[5] - 6}
                      y2={116}
                      stroke="currentColor"
                      className="text-rose-500/70"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                    />
                  )}
                </g>
                {/* Current signal pair (Pin 7 Ii+ & Pin 6 right Ii-) */}
                {renderTerminalWire(6, 'currentSignal', '#14b8a6')}
                <g
                  onClick={() => toggleWire('currentSignal')}
                  className="cursor-pointer"
                >
                  {wiring.currentSignal ? (
                    <line
                      x1={pinCenters[5] + 6}
                      y1={84}
                      x2={pinCenters[5] + 6}
                      y2={116}
                      stroke="#0d9488"
                      strokeWidth={3.5}
                      strokeLinecap="round"
                    />
                  ) : (
                    <line
                      x1={pinCenters[5] + 6}
                      y1={84}
                      x2={pinCenters[5] + 6}
                      y2={116}
                      stroke="currentColor"
                      className="text-rose-500/70"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                    />
                  )}
                </g>
                {/* Pin 8 External Enable EN -> GND */}
                <g
                  onClick={() => toggleWire('enableSignal')}
                  className="cursor-pointer"
                >
                  {wiring.enableSignal ? (
                    <>
                      <line
                        x1={pinCenters[7]}
                        y1={84}
                        x2={pinCenters[7]}
                        y2={106}
                        stroke="#a855f7"
                        strokeWidth={3.5}
                        strokeLinecap="round"
                      />
                      <line
                        x1={pinCenters[7] - 8}
                        y1={106}
                        x2={pinCenters[7] + 8}
                        y2={106}
                        stroke="#a855f7"
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                      <line
                        x1={pinCenters[7] - 5}
                        y1={111}
                        x2={pinCenters[7] + 5}
                        y2={111}
                        stroke="#a855f7"
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                      <line
                        x1={pinCenters[7] - 2}
                        y1={116}
                        x2={pinCenters[7] + 2}
                        y2={116}
                        stroke="#a855f7"
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                    </>
                  ) : (
                    <line
                      x1={pinCenters[7]}
                      y1={84}
                      x2={pinCenters[7]}
                      y2={116}
                      stroke="currentColor"
                      className={
                        singlePeaEnabled
                          ? 'text-amber-400/80'
                          : 'text-slate-600'
                      }
                      strokeWidth={2}
                      strokeDasharray="3 3"
                    />
                  )}
                </g>
              </>
            )}

          {/* RS-485 wires (crossed red when rs485Reversed) */}
            {wiring.rs485 && config.rs485Reversed ? (
              <g onClick={() => toggleWire('rs485')} className="cursor-pointer">
                <line
                  x1={pinCenters[9]}
                  y1={84}
                  x2={pinCenters[10]}
                  y2={116}
                  stroke="#f43f5e"
                  strokeWidth={3.5}
                  strokeLinecap="round"
                />
                <line
                  x1={pinCenters[10]}
                  y1={84}
                  x2={pinCenters[9]}
                  y2={116}
                  stroke="#f43f5e"
                  strokeWidth={3.5}
                  strokeLinecap="round"
                />
              </g>
            ) : (
              <>
                {renderTerminalWire(9, 'rs485', '#f59e0b')}
                {renderTerminalWire(10, 'rs485', '#d97706')}
              </>
            )}
          </svg>

          {/* Mobile-friendly Live Wiring Diagnostic Strip */}
          {unwiredAlerts.length > 0 ? (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 space-y-0.5 text-[11px] text-rose-300">
              {unwiredAlerts.map((item) => (
                <div key={item.key} className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3 h-3 shrink-0 text-rose-400" />
                  <span className="font-semibold">{item.title}:</span>
                  <span>{item.missingHint}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{t('demo.wireAllConnectedMsg')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Inner Card 2: Independent PC USB <-> USB-RS485 Adapter Card */}
      <div
        onClick={() => toggleWire('usbAdapter')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleWire('usbAdapter');
          }
        }}
        className={`rounded-lg border p-3 transition cursor-pointer select-none ${
          wiring.usbAdapter
            ? 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
            : 'bg-rose-500/10 border-rose-500/45 hover:border-rose-500/70'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Usb className="w-4 h-4 text-sky-400 shrink-0" />
            <span>{t('demo.usbCardTitle')}</span>
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
              wiring.usbAdapter
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
            }`}
          >
            {wiring.usbAdapter ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                {t('demo.usbCardBtnUnplug')}
              </>
            ) : (
              <>
                <Unplug className="w-3 h-3" />
                {t('demo.usbCardBtnPlug')}
              </>
            )}
          </span>
        </div>

        {/* Schematic SVG: PC USB Port <-> USB-RS485 Dongle -> D+/D- */}
        <svg viewBox="0 0 460 56" className="w-full h-12 select-none">
          {/* PC USB Host Block */}
          <rect
            x={8}
            y={10}
            width={88}
            height={36}
            rx={6}
            className="fill-slate-900 stroke-slate-600"
            strokeWidth={1.5}
          />
          <text
            x={52}
            y={32}
            textAnchor="middle"
            className="fill-slate-200 text-[11px] font-mono font-semibold"
          >
            PC USB
          </text>

          {/* USB Plug & Connection Gap */}
          {wiring.usbAdapter ? (
            <>
              <rect
                x={96}
                y={20}
                width={26}
                height={16}
                rx={2}
                className="fill-sky-500/30 stroke-sky-400"
                strokeWidth={1.4}
              />
              <line
                x1={122}
                y1={28}
                x2={148}
                y2={28}
                stroke="#38bdf8"
                strokeWidth={3}
              />
            </>
          ) : (
            <>
              <line
                x1={102}
                y1={28}
                x2={160}
                y2={28}
                stroke="#f43f5e"
                strokeWidth={2}
                strokeDasharray="4 4"
              />
              <rect
                x={160}
                y={20}
                width={20}
                height={16}
                rx={2}
                className="fill-rose-500/20 stroke-rose-400"
                strokeWidth={1.4}
              />
            </>
          )}

          {/* USB-RS485 Adapter Body */}
          <rect
            x={wiring.usbAdapter ? 148 : 180}
            y={8}
            width={154}
            height={40}
            rx={7}
            className={
              wiring.usbAdapter
                ? 'fill-slate-900 stroke-sky-500/70'
                : 'fill-slate-900/70 stroke-rose-500/60'
            }
            strokeWidth={1.6}
          />
          <circle
            cx={wiring.usbAdapter ? 164 : 196}
            cy={28}
            r={4}
            fill={wiring.usbAdapter ? '#10b981' : '#64748b'}
          />
          <text
            x={wiring.usbAdapter ? 232 : 264}
            y={32}
            textAnchor="middle"
            className="fill-slate-100 text-[11px] font-mono font-semibold"
          >
            USB-RS485
          </text>

          {/* Output to Amplifier D+/D- */}
          <line
            x1={wiring.usbAdapter ? 302 : 334}
            y1={21}
            x2={394}
            y2={21}
            stroke={wiring.rs485 ? '#f59e0b' : '#64748b'}
            strokeWidth={2}
            strokeDasharray={wiring.rs485 ? undefined : '4 3'}
          />
          <line
            x1={wiring.usbAdapter ? 302 : 334}
            y1={35}
            x2={394}
            y2={35}
            stroke={wiring.rs485 ? '#d97706' : '#64748b'}
            strokeWidth={2}
            strokeDasharray={wiring.rs485 ? undefined : '4 3'}
          />
          <text
            x={402}
            y={24}
            className="fill-amber-400 text-[10px] font-mono"
          >
            D+ (10)
          </text>
          <text
            x={402}
            y={38}
            className="fill-amber-400 text-[10px] font-mono"
          >
            D- (11)
          </text>
        </svg>

        <div className="flex items-center justify-between gap-2 text-[11px] mt-1">
          <span
            className={
              wiring.usbAdapter ? 'text-slate-400' : 'text-rose-400 font-medium'
            }
          >
            {wiring.usbAdapter
              ? t('demo.usbCardPlugged')
              : t('demo.usbCardUnplugged')}
          </span>
          {connected && (
            <span className="inline-flex items-center gap-1 text-sky-400 font-mono shrink-0">
              <Cpu className="w-3 h-3" />
              {t('conn.connected')}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
