import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cable,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  LogOut,
  RotateCcw,
  Sliders,
  Unplug,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { type ControllerMode } from '../modbus/registers';
import {
  createDefaultDemoWiring,
  type DemoFaultMode,
  type DemoSimConfig,
  type DemoWaveformMode,
  type DemoWiringState,
} from '../modbus/virtualModbusClient';

interface DemoControlPanelProps {
  mode: ControllerMode;
  connected: boolean;
  config: DemoSimConfig;
  deviceValues: Record<number, number>;
  latchedShorts?: { a: boolean; b: boolean; single: boolean };
  onChangeConfig: (
    updater: DemoSimConfig | ((prev: DemoSimConfig) => DemoSimConfig)
  ) => void;
  onResetDevice: () => void;
  onExitDemo: () => void;
}

interface WiringItemDef {
  key: keyof DemoWiringState;
  title: string;
  pinLabel: string;
  missingHint: string;
  severity: 'error' | 'warn' | 'muted';
}

function formatAnalogPhysical(
  signalType: number | undefined,
  percent: number
): string {
  const clamped = Math.max(0, Math.min(100, percent));
  switch (signalType) {
    case 1:
      return `${(clamped * 0.05).toFixed(2)} V (0~5V)`;
    case 2:
      return `${(4 + clamped * 0.16).toFixed(1)} mA (4~20mA)`;
    case 0:
    default:
      return `${(clamped * 0.1).toFixed(1)} V (0~10V)`;
  }
}

export default function DemoControlPanel({
  mode,
  connected,
  config,
  deviceValues,
  latchedShorts,
  onChangeConfig,
  onResetDevice,
  onExitDemo,
}: DemoControlPanelProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);

  const { wiring } = config;
  const sig1IsCurrent = deviceValues[0x0006] === 2;
  const sig2IsCurrent = deviceValues[0x0007] === 2;
  const dualBNoOutput = mode === 'dual' && deviceValues[0x0018] === 0;
  const singleInputSel = deviceValues[0x0003] ?? 0;
  const isA4to20mA =
    mode === 'dual'
      ? deviceValues[0x000e] === 0 && sig1IsCurrent
      : singleInputSel === 2;
  const isB4to20mA =
    mode === 'dual' &&
    ((deviceValues[0x0018] === 1 && sig1IsCurrent) ||
      (deviceValues[0x0018] === 2 && sig2IsCurrent));

  const wiringItems: WiringItemDef[] =
    mode === 'dual'
      ? [
          {
            key: 'power',
            title: t('demo.wirePowerTitle'),
            pinLabel: t('demo.wirePowerPin'),
            missingHint: t('demo.wirePowerMissing'),
            severity: 'error',
          },
          {
            key: 'coilA',
            title: t('demo.wireCoilATitle'),
            pinLabel: t('demo.wireCoilAPin'),
            missingHint: t('demo.wireCoilAMissing'),
            severity: 'error',
          },
          {
            key: 'coilB',
            title: t('demo.wireCoilBTitle'),
            pinLabel: t('demo.wireCoilBPin'),
            missingHint: dualBNoOutput
              ? t('demo.wireCoilBNoOutputNote')
              : t('demo.wireCoilBMissing'),
            severity: dualBNoOutput ? 'muted' : 'error',
          },
          {
            key: 'signal1',
            title: t('demo.wireSig1Title'),
            pinLabel: t('demo.wireSig1Pin'),
            missingHint: sig1IsCurrent
              ? t('demo.wireSig1MissingCurrent')
              : t('demo.wireSig1MissingVoltage'),
            severity: sig1IsCurrent ? 'error' : 'warn',
          },
          {
            key: 'signal2',
            title: t('demo.wireSig2Title'),
            pinLabel: t('demo.wireSig2Pin'),
            missingHint: sig2IsCurrent
              ? t('demo.wireSig2MissingCurrent')
              : t('demo.wireSig2MissingVoltage'),
            severity: sig2IsCurrent ? 'error' : 'warn',
          },
          {
            key: 'rs485',
            title: t('demo.wireRs485Title'),
            pinLabel: t('demo.wireRs485Pin'),
            missingHint: t('demo.wireRs485Missing'),
            severity: 'error',
          },
          {
            key: 'usbAdapter',
            title: t('demo.wireUsbTitle'),
            pinLabel: t('demo.wireUsbPin'),
            missingHint: t('demo.wireUsbMissing'),
            severity: 'error',
          },
        ]
      : [
          {
            key: 'power',
            title: t('demo.wirePowerTitle'),
            pinLabel: t('demo.wirePowerPin'),
            missingHint: t('demo.wirePowerMissing'),
            severity: 'error',
          },
          {
            key: 'coil',
            title: t('demo.wireSingleCoilTitle'),
            pinLabel: t('demo.wireCoilAPin'),
            missingHint: t('demo.wireSingleCoilMissing'),
            severity: 'error',
          },
          {
            key: 'voltageSignal',
            title: t('demo.wireVoltageTitle'),
            pinLabel: t('demo.wireVoltagePin'),
            missingHint: t('demo.wireVoltageMissing'),
            severity: singleInputSel === 0 || singleInputSel === 1 ? 'warn' : 'muted',
          },
          {
            key: 'currentSignal',
            title: t('demo.wireCurrentTitle'),
            pinLabel: t('demo.wireCurrentPin'),
            missingHint: t('demo.wireCurrentMissing'),
            severity: singleInputSel === 2 ? 'error' : 'muted',
          },
          {
            key: 'rs485',
            title: t('demo.wireRs485Title'),
            pinLabel: t('demo.wireRs485Pin'),
            missingHint: t('demo.wireRs485Missing'),
            severity: 'error',
          },
          {
            key: 'usbAdapter',
            title: t('demo.wireUsbTitle'),
            pinLabel: t('demo.wireUsbPin'),
            missingHint: t('demo.wireUsbMissing'),
            severity: 'error',
          },
        ];

  const wiredCount = wiringItems.filter((item) => wiring[item.key]).length;

  const toggleWire = (key: keyof DemoWiringState, checked: boolean) => {
    onChangeConfig((prev) => {
      const next: DemoSimConfig = {
        ...prev,
        wiring: { ...prev.wiring, [key]: checked },
      };
      if (!checked) {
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

  const setAllWiring = (allConnected: boolean) => {
    onChangeConfig((prev) => ({
      ...prev,
      wiring: createDefaultDemoWiring(allConnected),
      faultA: allConnected ? prev.faultA : 'none',
      faultB: allConnected ? prev.faultB : 'none',
    }));
  };

  const handleFaultChange = (
    channel: 'A' | 'B',
    nextFault: DemoFaultMode
  ) => {
    onChangeConfig((prev) => {
      const nextWiring = { ...prev.wiring };
      if (nextFault === 'coilShort') {
        if (channel === 'A') {
          if (mode === 'dual') nextWiring.coilA = true;
          else nextWiring.coil = true;
        } else {
          nextWiring.coilB = true;
        }
      }
      return {
        ...prev,
        wiring: nextWiring,
        faultA: channel === 'A' ? nextFault : prev.faultA,
        faultB: channel === 'B' ? nextFault : prev.faultB,
      };
    });
  };

  const singleAnalogIsCurrent = singleInputSel === 2;
  const singleAnalogIsVoltage = singleInputSel === 0 || singleInputSel === 1;
  const singleAnalogTerminal = singleAnalogIsCurrent
    ? t('demo.wireCurrentPin')
    : t('demo.wireVoltagePin');
  const singleAnalogWired = singleAnalogIsCurrent
    ? wiring.currentSignal
    : singleAnalogIsVoltage
    ? wiring.voltageSignal
    : true;

  const renderFaultSelector = (
    label: string,
    channel: 'A' | 'B',
    value: DemoFaultMode,
    coilOpen: boolean,
    is4to20mA: boolean,
    isLatchedShort: boolean,
    accentClass: string
  ) => {
    const options: { id: DemoFaultMode; label: string }[] = [
      { id: 'none', label: t('demo.faultNone') },
      { id: 'coilShort', label: t('demo.faultCoilShort') },
      { id: 'signalOverload', label: t('demo.faultSigOverload') },
    ];
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={`font-medium ${accentClass}`}>{label}</span>
          {coilOpen && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px]">
              <AlertTriangle className="w-3 h-3" />
              {t('demo.faultCoilOpenNote')}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {options.map((opt) => {
            const overloadDisabled = opt.id === 'signalOverload' && !is4to20mA;
            const active = value === opt.id && !coilOpen && !overloadDisabled;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={overloadDisabled}
                title={
                  overloadDisabled ? t('demo.faultOverloadOnly4to20') : undefined
                }
                onClick={() => handleFaultChange(channel, opt.id)}
                className={`h-8 px-2 rounded-lg text-xs font-medium border transition ${
                  overloadDisabled
                    ? 'bg-slate-950 border-slate-800 text-slate-500 opacity-40 cursor-not-allowed'
                    : active
                    ? opt.id === 'none'
                      ? 'bg-emerald-600 border-emerald-500 text-white cursor-pointer'
                      : 'bg-rose-600 border-rose-500 text-white cursor-pointer'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 cursor-pointer'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {isLatchedShort && value !== 'coilShort' && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{t('demo.faultShortLatchedNote')}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="rounded-xl bg-slate-900/90 border border-amber-500/40 shadow-lg overflow-hidden">
      {/* Top Banner */}
      <div className="px-4 py-3 bg-amber-500/10 border-b border-amber-500/25 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold tracking-wide bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
            <Cpu className="w-3.5 h-3.5" />
            {t('demo.headerBadge')}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              {t('demo.panelTitle')}
            </h2>
            <p className="text-xs text-slate-400 truncate">
              {t('demo.panelSubtitle')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border ${
              wiredCount === wiringItems.length
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}
          >
            <Cable className="w-3.5 h-3.5" />
            {t('demo.wiringSummary', {
              ok: wiredCount,
              total: wiringItems.length,
            })}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              connected
                ? 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                connected ? 'bg-sky-400 animate-pulse' : 'bg-slate-500'
              }`}
            />
            {connected ? t('demo.connectedBadge') : t('demo.disconnectedBadge')}
          </span>

          <button
            type="button"
            onClick={onResetDevice}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t('demo.resetBtn')}
          </button>

          <button
            type="button"
            onClick={onExitDemo}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-medium transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t('demo.exitBtn')}
          </button>

          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-slate-300 hover:text-white transition cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                {t('demo.collapse')}
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                {t('demo.expand')}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="p-4 grid lg:grid-cols-2 gap-4">
          {/* Left: Virtual Wiring Checklist */}
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cable className="w-4 h-4 text-amber-400 shrink-0" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
                  {t('demo.wiringTitle')}
                </h3>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAllWiring(true)}
                  className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium transition cursor-pointer"
                >
                  {t('demo.wireAllBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setAllWiring(false)}
                  className="h-7 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition cursor-pointer"
                >
                  {t('demo.unwireAllBtn')}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {wiringItems.map((item) => {
                const isChecked = wiring[item.key];
                const isErrorStyle = !isChecked && item.severity === 'error';
                const isWarnStyle = !isChecked && item.severity === 'warn';
                return (
                  <label
                    key={item.key}
                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border transition cursor-pointer select-none ${
                      isChecked
                        ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                        : isErrorStyle
                        ? 'bg-rose-500/10 border-rose-500/40'
                        : isWarnStyle
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : 'bg-slate-900/40 border-slate-800/80'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => toggleWire(item.key, e.target.checked)}
                        className="w-4 h-4 rounded border-slate-600 bg-slate-950 accent-sky-500 shrink-0 cursor-pointer"
                      />
                      <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-[11px] text-sky-400 shrink-0">
                        {item.pinLabel}
                      </span>
                      <span className="text-xs font-medium text-slate-100 truncate">
                        {item.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] shrink-0">
                      {isChecked ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t('demo.wireOk')}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isErrorStyle
                              ? 'text-rose-400'
                              : isWarnStyle
                              ? 'text-amber-400'
                              : 'text-slate-400'
                          }`}
                        >
                          <Unplug className="w-3.5 h-3.5 shrink-0" />
                          {item.missingHint}
                        </span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Right: External Analog Signals, Waveform & Fault Injection */}
          <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3.5 space-y-4">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-sky-400 shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
                {t('demo.simEnvTitle')}
              </h3>
            </div>

            {/* Waveform selector */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300 font-medium flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-sky-400" />
                  {t('demo.waveformLabel')}
                </span>
                {config.waveform !== 'manual' && (
                  <span className="text-[11px] text-sky-400">
                    {t('demo.waveAutoHint')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'manual', label: t('demo.waveManual') },
                    { id: 'sine', label: t('demo.waveSine') },
                    { id: 'step', label: t('demo.waveStep') },
                  ] as { id: DemoWaveformMode; label: string }[]
                ).map((wave) => (
                  <button
                    key={wave.id}
                    type="button"
                    onClick={() =>
                      onChangeConfig((prev) => ({ ...prev, waveform: wave.id }))
                    }
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      config.waveform === wave.id
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {wave.label}
                  </button>
                ))}
              </div>
            </div>

            {/* External Analog Input Sliders */}
            {mode === 'dual' ? (
              <div className="space-y-3 pt-1 border-t border-slate-800/80">
                {/* Signal 1 */}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-sky-300 font-medium">
                      {t('demo.analog1Label')} (7口)
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      {!wiring.signal1 && (
                        <span className="text-[11px] font-sans text-rose-400">
                          {t('demo.analogUnwiredWarn')}
                        </span>
                      )}
                      <span className="text-slate-200">
                        {config.analogInput1Percent}% ·{' '}
                        {formatAnalogPhysical(
                          deviceValues[0x0006],
                          wiring.signal1 ? config.analogInput1Percent : 0
                        )}
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    disabled={config.waveform !== 'manual'}
                    value={config.analogInput1Percent}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        analogInput1Percent: Number(e.target.value),
                      }))
                    }
                    className="w-full h-5 accent-sky-500 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  />
                </div>

                {/* Signal 2 */}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-indigo-300 font-medium">
                      {t('demo.analog2Label')} (8口)
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      {!wiring.signal2 && (
                        <span className="text-[11px] font-sans text-rose-400">
                          {t('demo.analogUnwiredWarn')}
                        </span>
                      )}
                      <span className="text-slate-200">
                        {config.analogInput2Percent}% ·{' '}
                        {formatAnalogPhysical(
                          deviceValues[0x0007],
                          wiring.signal2 ? config.analogInput2Percent : 0
                        )}
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    disabled={config.waveform !== 'manual'}
                    value={config.analogInput2Percent}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        analogInput2Percent: Number(e.target.value),
                      }))
                    }
                    className="w-full h-5 accent-indigo-500 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-sky-300 font-medium">
                    {t('demo.analogSingleLabel', {
                      terminal: singleAnalogTerminal,
                    })}
                  </span>
                  <div className="flex items-center gap-2 font-mono">
                    {!singleAnalogWired && (
                      <span className="text-[11px] font-sans text-rose-400">
                        {t('demo.analogUnwiredWarn')}
                      </span>
                    )}
                    <span className="text-slate-200">
                      {config.analogInput1Percent}% ·{' '}
                      {formatAnalogPhysical(
                        singleAnalogIsCurrent ? 2 : singleInputSel === 1 ? 1 : 0,
                        singleAnalogWired ? config.analogInput1Percent : 0
                      )}
                    </span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  disabled={config.waveform !== 'manual'}
                  value={config.analogInput1Percent}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      analogInput1Percent: Number(e.target.value),
                    }))
                  }
                  className="w-full h-5 accent-sky-500 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                />
                {singleInputSel === 3 && (
                  <p className="text-[11px] text-amber-400">
                    {t('demo.analogSingleRs485Hint')}
                  </p>
                )}
              </div>
            )}

            {/* Fault Injection */}
            <div className="space-y-3 pt-2 border-t border-slate-800/80">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Zap className="w-3.5 h-3.5 text-rose-400" />
                <span>{t('demo.faultTitle')}</span>
              </div>

              {mode === 'dual' ? (
                <div className="grid sm:grid-cols-2 gap-3">
                  {renderFaultSelector(
                    t('demo.faultGroupA'),
                    'A',
                    config.faultA,
                    !wiring.coilA,
                    isA4to20mA,
                    Boolean(latchedShorts?.a),
                    'text-sky-400'
                  )}
                  {renderFaultSelector(
                    t('demo.faultGroupB'),
                    'B',
                    config.faultB,
                    !wiring.coilB && !dualBNoOutput,
                    isB4to20mA,
                    Boolean(latchedShorts?.b),
                    'text-indigo-400'
                  )}
                </div>
              ) : (
                renderFaultSelector(
                  t('demo.faultSingle'),
                  'A',
                  config.faultA,
                  !wiring.coil,
                  isA4to20mA,
                  Boolean(latchedShorts?.single),
                  'text-sky-400'
                )
              )}

              <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={config.rs485Reversed}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      rs485Reversed: e.target.checked,
                    }))
                  }
                  className="w-4 h-4 rounded border-slate-600 bg-slate-950 accent-rose-500 cursor-pointer"
                />
                <span>{t('demo.rs485Reversed')}</span>
              </label>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
