import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Globe,
  Moon,
  Play,
  Plug,
  PlugZap,
  RefreshCw,
  Send,
  Share,
  ShieldCheck,
  Square,
  Sun,
  Terminal,
  Trash2,
  Wand2,
  WifiOff,
} from 'lucide-react';
import CsvExportModal, {
  type ExportScope,
  type MonitorHistorySample,
} from './components/CsvExportModal';
import DemoControlPanel from './components/DemoControlPanel';
import DualRangeSlider from './components/DualRangeSlider';
import ParameterPanel, { type ParameterBatchItem } from './components/ParameterPanel';
import QuickSetupWizardModal from './components/QuickSetupWizardModal';
import Sparkline from './components/Sparkline';
import { type Locale, LOCALE_OPTIONS, translate, useI18n } from './i18n';
import { usePwaStatus } from './pwa/usePwaStatus';
import {
  type IModbusClient,
  isWebSerialSupported,
  type ModbusLogEntry,
  WebSerialModbusClient,
} from './modbus/modbusRtuClient';
import {
  createDefaultDemoSimConfig,
  type DemoSimConfig,
  VirtualModbusClient,
} from './modbus/virtualModbusClient';
import {
  BAUD_RATES,
  type ChannelSignalSource,
  type ControllerMode,
  formatRegisterValue,
  getLocalizedChannelSignalSource,
  getLocalizedQuickWritePresets,
  getLocalizedRegisterDefinition,
  getLocalizedStatusMap,
  type MonitorSnapshot,
  parseMonitorRegisters,
  type RegisterDefinition,
} from './modbus/registers';

const MAX_LOGS = 200;
const HISTORY_WINDOW_MS = 5 * 60 * 1000;
const PREFS_STORAGE_KEY = 'sunstar-modbus-webapp:prefs:v1';
const VALID_POLL_INTERVALS = [250, 500, 1000, 2000] as const;

interface SavedPreferences {
  mode: ControllerMode;
  baudRate: number;
  slaveId: number;
  pollIntervalMs: number;
  liveSliderWrite: boolean;
  enableCurrentRangeSlider: boolean;
}

const DEFAULT_PREFERENCES: SavedPreferences = {
  mode: 'dual',
  baudRate: 19200,
  slaveId: 1,
  pollIntervalMs: 500,
  liveSliderWrite: false,
  enableCurrentRangeSlider: false,
};

function loadSavedPreferences(): SavedPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const mode: ControllerMode =
      parsed.mode === 'single' || parsed.mode === 'dual'
        ? parsed.mode
        : DEFAULT_PREFERENCES.mode;
    const baudRate =
      typeof parsed.baudRate === 'number' &&
      (BAUD_RATES as readonly number[]).includes(parsed.baudRate)
        ? parsed.baudRate
        : DEFAULT_PREFERENCES.baudRate;
    const slaveId =
      typeof parsed.slaveId === 'number' &&
      Number.isInteger(parsed.slaveId) &&
      parsed.slaveId >= 1 &&
      parsed.slaveId <= 247
        ? parsed.slaveId
        : DEFAULT_PREFERENCES.slaveId;
    const pollIntervalMs =
      typeof parsed.pollIntervalMs === 'number' &&
      (VALID_POLL_INTERVALS as readonly number[]).includes(parsed.pollIntervalMs)
        ? parsed.pollIntervalMs
        : DEFAULT_PREFERENCES.pollIntervalMs;
    const liveSliderWrite =
      typeof parsed.liveSliderWrite === 'boolean'
        ? parsed.liveSliderWrite
        : DEFAULT_PREFERENCES.liveSliderWrite;
    const enableCurrentRangeSlider =
      typeof parsed.enableCurrentRangeSlider === 'boolean'
        ? parsed.enableCurrentRangeSlider
        : DEFAULT_PREFERENCES.enableCurrentRangeSlider;
    return {
      mode,
      baudRate,
      slaveId,
      pollIntervalMs,
      liveSliderWrite,
      enableCurrentRangeSlider,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function formatTimeWithMs(): string {
  const now = new Date();
  return (
    now.toTimeString().slice(0, 8) +
    '.' +
    now.getMilliseconds().toString().padStart(3, '0')
  );
}

function isInitialDemoUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('demo') === '1' || window.location.hash === '#demo';
}

function getInitialModeFromUrl(): ControllerMode | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search)
    .get('mode')
    ?.trim()
    .toLowerCase();
  if (raw === '1' || raw === 'single') return 'single';
  if (raw === '2' || raw === 'dual') return 'dual';
  return null;
}

function syncModeQueryParamIfPresent(nextMode: ControllerMode): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('mode')) return;
  url.searchParams.set('mode', nextMode === 'dual' ? '2' : '1');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

function formatMonitorAnalogValue(
  mode: ControllerMode,
  channel: 'A' | 'B',
  deviceValues: Record<number, number>,
  percent: number | undefined,
  statusCode: number | undefined
): string | null {
  if (percent === undefined) return null;

  let analogType: number | undefined;
  if (mode === 'dual') {
    if (channel === 'A') {
      if (deviceValues[0x000e] === 0) {
        analogType = deviceValues[0x0006];
      }
    } else {
      const selB = deviceValues[0x0018];
      if (selB === 1) {
        analogType = deviceValues[0x0006];
      } else if (selB === 2) {
        analogType = deviceValues[0x0007];
      }
    }
  } else {
    const sel = deviceValues[0x0003];
    if (sel === 0 || sel === 1 || sel === 2) {
      analogType = sel;
    }
  }

  if (analogType === 0) {
    return `${(percent * 0.1).toFixed(1)}V`;
  }
  if (analogType === 1) {
    return `${(percent * 0.05).toFixed(1)}V`;
  }
  if (analogType === 2) {
    if (statusCode === 1) return '0.0mA';
    return `${(4 + percent * 0.16).toFixed(1)}mA`;
  }
  return null;
}

function confirmFactoryReset(mode: ControllerMode, locale: Locale): boolean {
  const warningMsg = translate(
    locale,
    mode === 'dual' ? 'params.confirmResetDual' : 'params.confirmResetSingle'
  );
  return window.confirm(warningMsg);
}

function orderBatchItemsSafely(
  mode: ControllerMode,
  items: ParameterBatchItem[],
  currentDeviceValues: Record<number, number>
): ParameterBatchItem[] {
  const ordered = [...items];
  const pairs =
    mode === 'dual'
      ? [
          { minAddr: 0x0011, maxAddr: 0x0010 },
          { minAddr: 0x001b, maxAddr: 0x001a },
        ]
      : [{ minAddr: 0x0009, maxAddr: 0x0008 }];

  for (const pair of pairs) {
    const minIdx = ordered.findIndex((item) => item.def.addr === pair.minAddr);
    const maxIdx = ordered.findIndex((item) => item.def.addr === pair.maxAddr);
    if (minIdx === -1 || maxIdx === -1) continue;

    const oldMin = currentDeviceValues[pair.minAddr];
    const newMax = ordered[maxIdx].rawValue;
    const needMinFirst = oldMin !== undefined && newMax < oldMin + 10;

    if ((needMinFirst && minIdx > maxIdx) || (!needMinFirst && maxIdx > minIdx)) {
      const tmp = ordered[minIdx];
      ordered[minIdx] = ordered[maxIdx];
      ordered[maxIdx] = tmp;
    }
  }

  return ordered;
}

export default function App() {
  const serialSupported = isWebSerialSupported();
  const pwaStatus = usePwaStatus();
  const { locale, setLocale, t } = useI18n();
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('sunstar-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [initialPrefs] = useState<SavedPreferences>(() => loadSavedPreferences());

  useEffect(() => {
    if (theme === 'light') {
      document.documentElement.dataset.theme = 'light';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem('sunstar-theme', theme);
    } catch {
      // ignore storage failures in private browsing
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#0f172a');
    }
  }, [theme]);

  // Connection state
  const [initialMode] = useState<ControllerMode>(
    () => getInitialModeFromUrl() ?? initialPrefs.mode
  );
  const [demoMode, setDemoMode] = useState<boolean>(
    () => isInitialDemoUrl() || !serialSupported
  );
  const [mode, setMode] = useState<ControllerMode>(initialMode);
  const [demoConfig, setDemoConfig] = useState<DemoSimConfig>(() =>
    createDefaultDemoSimConfig(initialMode)
  );
  const [latchedShorts, setLatchedShorts] = useState<{
    a: boolean;
    b: boolean;
    single: boolean;
  }>({ a: false, b: false, single: false });
  const [baudRate, setBaudRate] = useState<number>(() =>
    isInitialDemoUrl() || !serialSupported ? 19200 : initialPrefs.baudRate
  );
  const [slaveId, setSlaveId] = useState<number>(() =>
    isInitialDemoUrl() || !serialSupported ? 1 : initialPrefs.slaveId
  );
  const [connected, setConnected] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [renderedError, setRenderedError] = useState<string | null>(null);

  // Polling state
  const [polling, setPolling] = useState<boolean>(false);
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(initialPrefs.pollIntervalMs);
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null);
  const [history, setHistory] = useState<MonitorHistorySample[]>([]);
  const [chartNowTs, setChartNowTs] = useState<number>(() => Date.now());
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [exportDefaultScope, setExportDefaultScope] = useState<ExportScope>('A');
  const [stats, setStats] = useState({ ok: 0, err: 0, lastLatencyMs: 0 });

  // Workspace, sticky bar, console & wizard state
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [showStickyMonitor, setShowStickyMonitor] = useState<boolean>(false);
  const [consoleExpanded, setConsoleExpanded] = useState<boolean>(false);
  const [pendingSummary, setPendingSummary] = useState<{
    count: number;
    hasError: boolean;
  }>({ count: 0, hasError: false });
  const [deviceValues, setDeviceValues] = useState<Record<number, number>>({});
  const [isReadingAll, setIsReadingAll] = useState<boolean>(false);
  const [writingAddr, setWritingAddr] = useState<number | null>(null);
  const [isWritingBatch, setIsWritingBatch] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [paramFeedback, setParamFeedback] = useState<string | null>(null);
  const [liveSliderWrite, setLiveSliderWrite] = useState<boolean>(
    initialPrefs.liveSliderWrite
  );
  const [enableCurrentRangeSlider, setEnableCurrentRangeSlider] = useState<boolean>(
    initialPrefs.enableCurrentRangeSlider
  );
  const [monitorSliderValues, setMonitorSliderValues] = useState<Record<number, number>>(
    {}
  );
  const [currentRangeDrafts, setCurrentRangeDrafts] = useState<Record<number, number>>(
    {}
  );

  // Manual 0x03 Read state
  const [readStartHex, setReadStartHex] = useState<string>('0000');
  const [readQuantity, setReadQuantity] = useState<number>(10);
  const [readResult, setReadResult] = useState<{ addr: number; value: number }[]>([]);

  // Manual 0x06 Write state
  const [selectedPresetIdx, setSelectedPresetIdx] = useState<string>('');
  const [writeAddrHex, setWriteAddrHex] = useState<string>(
    initialMode === 'dual' ? '0009' : '0006'
  );
  const [writeValue, setWriteValue] = useState<string>('0');
  const [writeFeedback, setWriteFeedback] = useState<string | null>(null);

  // Logs
  const [logs, setLogs] = useState<ModbusLogEntry[]>([]);

  const realClientRef = useRef<WebSerialModbusClient | null>(null);
  const virtualClientRef = useRef<VirtualModbusClient | null>(null);
  const clientRef = useRef<IModbusClient | null>(null);
  const unexpectedDemoDisconnectRef = useRef<() => void>(() => {});
  const didAutoStartDemoRef = useRef<boolean>(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollingActiveRef = useRef<boolean>(false);
  const monitorSliderTimersRef = useRef<Record<number, number>>({});
  const monitorCardsRef = useRef<HTMLDivElement | null>(null);
  const writePendingRef = useRef<(() => void) | null>(null);

  const clearMonitorSliderTimers = useCallback(() => {
    for (const timerId of Object.values(monitorSliderTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    monitorSliderTimersRef.current = {};
  }, []);

  const appendLog = useCallback((entry: ModbusLogEntry) => {
    setLogs((prev) => {
      const next = [...prev, entry];
      return next.length > MAX_LOGS ? next.slice(next.length - MAX_LOGS) : next;
    });
  }, []);

  if (!realClientRef.current) {
    realClientRef.current = new WebSerialModbusClient(appendLog);
  }
  if (!virtualClientRef.current) {
    virtualClientRef.current = new VirtualModbusClient(
      appendLog,
      () => unexpectedDemoDisconnectRef.current(),
      mode
    );
  }
  clientRef.current = demoMode ? virtualClientRef.current : realClientRef.current;

  const stopPolling = useCallback(() => {
    pollingActiveRef.current = false;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setPolling(false);
    setMonitor(null);
  }, []);

  const syncLatchedShorts = useCallback(() => {
    const next = virtualClientRef.current?.getLatchedShorts();
    if (!next) return;
    setLatchedShorts((prev) =>
      prev.a === next.a && prev.b === next.b && prev.single === next.single
        ? prev
        : next
    );
  }, []);

  unexpectedDemoDisconnectRef.current = () => {
    stopPolling();
    clearMonitorSliderTimers();
    setConnected(false);
    setErrorBanner(t('demo.wireUsbMissing'));
  };

  useEffect(() => {
    virtualClientRef.current?.updateConfig(demoConfig);
    syncLatchedShorts();
  }, [demoConfig, syncLatchedShorts]);

  // Keep latched short indicators updated without overwriting ParameterPanel until user clicks Sync
  useEffect(() => {
    if (!demoMode) return;
    const vClient = virtualClientRef.current;
    if (!vClient) return;
    return vClient.subscribe(() => {
      syncLatchedShorts();
    });
  }, [demoMode, syncLatchedShorts]);

  // Clear signalOverload injection automatically when input leaves analog 4~20mA
  useEffect(() => {
    if (!demoMode) return;
    const isA4to20 =
      mode === 'dual'
        ? deviceValues[0x000e] === 0 && deviceValues[0x0006] === 2
        : deviceValues[0x0003] === 2;
    const isB4to20 =
      mode === 'dual' &&
      ((deviceValues[0x0018] === 1 && deviceValues[0x0006] === 2) ||
        (deviceValues[0x0018] === 2 && deviceValues[0x0007] === 2));

    setDemoConfig((prev) => {
      const clearA = prev.faultA === 'signalOverload' && !isA4to20;
      const clearB = prev.faultB === 'signalOverload' && !isB4to20;
      if (!clearA && !clearB) return prev;
      return {
        ...prev,
        faultA: clearA ? 'none' : prev.faultA,
        faultB: clearB ? 'none' : prev.faultB,
      };
    });
  }, [demoMode, mode, deviceValues]);

  // Auto-dismiss floating error toast after 4s while retaining text during fade-out
  useEffect(() => {
    if (errorBanner) {
      setRenderedError(errorBanner);
      const dismissTimer = window.setTimeout(() => {
        setErrorBanner(null);
      }, 4000);
      return () => window.clearTimeout(dismissTimer);
    }
    const clearTimer = window.setTimeout(() => {
      setRenderedError(null);
    }, 320);
    return () => window.clearTimeout(clearTimer);
  }, [errorBanner]);

  // Persist connection and tuning preferences
  useEffect(() => {
    try {
      const prefs: SavedPreferences = {
        mode,
        baudRate,
        slaveId,
        pollIntervalMs,
        liveSliderWrite,
        enableCurrentRangeSlider,
      };
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage errors (e.g. quota or private browsing)
    }
  }, [mode, baudRate, slaveId, pollIntervalMs, liveSliderWrite, enableCurrentRangeSlider]);

  // Sync monitor slider & current range values when deviceValues updates
  useEffect(() => {
    setMonitorSliderValues((prev) => {
      const next: Record<number, number> = { ...prev };
      for (const addr of [0x0006, 0x0009, 0x000a]) {
        if (deviceValues[addr] !== undefined) {
          next[addr] = deviceValues[addr];
        } else {
          delete next[addr];
        }
      }
      return next;
    });

    setCurrentRangeDrafts((prev) => {
      const next: Record<number, number> = { ...prev };
      for (const addr of [0x0008, 0x0009, 0x0010, 0x0011, 0x001a, 0x001b]) {
        if (deviceValues[addr] !== undefined) {
          next[addr] = deviceValues[addr];
        } else {
          delete next[addr];
        }
      }
      return next;
    });
  }, [deviceValues]);

  // Keep Sparkline right edge advancing in real time even when polling is stopped
  const hasHistory = history.length > 0;
  useEffect(() => {
    if (!hasHistory) return;
    setChartNowTs(Date.now());
    const timer = window.setInterval(() => {
      setChartNowTs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [hasHistory]);

  useEffect(() => {
    if (!connected || !liveSliderWrite) {
      clearMonitorSliderTimers();
    }
  }, [connected, liveSliderWrite, clearMonitorSliderTimers]);

  // Show sticky compact monitor bar once live Group Cards scroll past viewport top
  useEffect(() => {
    let rafId = 0;

    const updateSticky = () => {
      rafId = 0;
      const el = monitorCardsRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setShowStickyMonitor((prev) => {
        if (!prev && rect.top < -36) return true;
        if (prev && rect.top > -16) return false;
        return prev;
      });
    };

    const scheduleCheck = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateSticky);
    };

    updateSticky();
    window.addEventListener('scroll', scheduleCheck, { passive: true });
    window.addEventListener('resize', scheduleCheck, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleCheck);
      window.removeEventListener('resize', scheduleCheck);
    };
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPolling();
      clearMonitorSliderTimers();
      void realClientRef.current?.disconnect();
      void virtualClientRef.current?.disconnect();
    };
  }, [stopPolling, clearMonitorSliderTimers]);

  const recordMonitorSnapshot = useCallback((snapshot: MonitorSnapshot) => {
    const ts = Date.now();
    const sample: MonitorHistorySample = {
      ts,
      timeLabel: snapshot.updatedAt,
      currentAMa: snapshot.currentAMa,
      signalAPercent: snapshot.signalAPercent,
      statusA: snapshot.statusA,
      currentBMa: snapshot.currentBMa,
      signalBPercent: snapshot.signalBPercent,
      statusB: snapshot.statusB,
    };
    setHistory((prev) => {
      const cutoff = ts - HISTORY_WINDOW_MS;
      const next = [...prev, sample];
      const firstValidIdx = next.findIndex((item) => item.ts >= cutoff);
      return firstValidIdx > 0 ? next.slice(firstValidIdx) : next;
    });
  }, []);

  const handleModeChange = (nextMode: ControllerMode) => {
    clearMonitorSliderTimers();
    setMode(nextMode);
    syncModeQueryParamIfPresent(nextMode);
    setDemoConfig((prev) => ({ ...prev, mode: nextMode }));
    setSelectedPresetIdx('');
    setWriteAddrHex(nextMode === 'dual' ? '0009' : '0006');
    setWriteValue('0');
    setWriteFeedback(null);
    setDeviceValues({});
    setMonitorSliderValues({});
    setCurrentRangeDrafts({});
    setHistory([]);
    setExportModalOpen(false);
    setLastSyncedAt(null);
    setParamFeedback(null);

    if (demoMode) {
      const updatedConfig: DemoSimConfig = { ...demoConfig, mode: nextMode };
      virtualClientRef.current?.updateConfig(updatedConfig);
      if (connected) {
        setMonitor(null);
        void handleReadAllParams(nextMode, slaveId, virtualClientRef.current);
      }
    }
  };

  const exitDemoMode = async () => {
    if (!serialSupported) {
      setErrorBanner(t('demo.exitBlockedUnsupported'));
      return;
    }

    stopPolling();
    clearMonitorSliderTimers();
    setErrorBanner(null);
    setParamFeedback(null);

    await virtualClientRef.current?.disconnect();
    clientRef.current = realClientRef.current;
    setDemoMode(false);
    setConnected(false);
    setDeviceValues({});
    setMonitorSliderValues({});
    setCurrentRangeDrafts({});
    setMonitor(null);
    setHistory([]);
    setStats({ ok: 0, err: 0, lastLatencyMs: 0 });
    setLastSyncedAt(null);

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      let changed = false;
      if (url.searchParams.has('demo')) {
        url.searchParams.delete('demo');
        changed = true;
      }
      if (url.hash === '#demo') {
        url.hash = '';
        changed = true;
      }
      if (changed) {
        window.history.replaceState(
          null,
          '',
          url.pathname + url.search + url.hash
        );
      }
    }
  };

  const handleResetDemoDevice = async () => {
    const vClient = virtualClientRef.current;
    if (!vClient) return;
    setErrorBanner(null);
    setParamFeedback(null);
    vClient.resetDevice();
    syncLatchedShorts();
    setSlaveId(1);
    setBaudRate(19200);
    setHistory([]);
    if (vClient.connected) {
      await vClient.connect({ baudRate: 19200 });
      if (demoConfig.wiring.power && demoConfig.wiring.rs485) {
        await handleReadAllParams(mode, 1, vClient);
        return;
      }
    }
    setDeviceValues({});
    setMonitor(null);
    setLastSyncedAt(null);
  };

  const handleConnect = async () => {
    setErrorBanner(null);
    const client = clientRef.current;
    if (!client) return;

    try {
      await client.connect({ baudRate });
      setConnected(true);
      await handleReadAllParams();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Ignore user cancelling the browser port picker
      if (!msg.includes('No port selected')) {
        setErrorBanner(msg);
      }
    }
  };

  const handleDisconnect = async () => {
    stopPolling();
    clearMonitorSliderTimers();
    setErrorBanner(null);
    await clientRef.current?.disconnect();
    setConnected(false);
    setDeviceValues({});
    setMonitorSliderValues({});
    setCurrentRangeDrafts({});
    setLastSyncedAt(null);
    setParamFeedback(null);
  };

  const pollOnce = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !client.connected) return;

    const quantity = mode === 'dual' ? 6 : 3;
    const t0 = performance.now();
    try {
      const regs = await client.readHoldingRegisters(slaveId, 0x0000, quantity, 600, 1);
      const latency = Math.round(performance.now() - t0);
      if (pollingActiveRef.current) {
        const snapshot = parseMonitorRegisters(mode, regs);
        setMonitor(snapshot);
        recordMonitorSnapshot(snapshot);
      }
      setStats((s) => ({ ok: s.ok + 1, err: s.err, lastLatencyMs: latency }));
      setErrorBanner(null);
      if (demoMode) syncLatchedShorts();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStats((s) => ({ ...s, err: s.err + 1 }));
      setErrorBanner(t('conn.pollError', { msg }));
      appendLog({
        id: Date.now() + Math.random(),
        timestamp: new Date().toTimeString().slice(0, 8),
        direction: 'ERR',
        message: msg,
      });
    }
  }, [mode, slaveId, appendLog, recordMonitorSnapshot, t]);

  const togglePolling = () => {
    if (polling) {
      stopPolling();
    } else {
      pollingActiveRef.current = true;
      setPolling(true);
    }
  };

  // Non-overlapping recursive polling loop
  useEffect(() => {
    if (!polling) {
      pollingActiveRef.current = false;
      return;
    }

    pollingActiveRef.current = true;
    let cancelled = false;

    const scheduleNext = async () => {
      await pollOnce();
      if (cancelled || !pollingActiveRef.current) return;
      pollTimerRef.current = window.setTimeout(() => {
        if (!cancelled && pollingActiveRef.current) {
          void scheduleNext();
        }
      }, pollIntervalMs);
    };

    void scheduleNext();

    return () => {
      cancelled = true;
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [polling, pollIntervalMs, pollOnce]);

  const handleManualRead = async (overrideStart?: number, overrideQty?: number) => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    setErrorBanner(null);

    const startAddr = overrideStart ?? parseInt(readStartHex, 16);
    const qty = overrideQty ?? readQuantity;

    if (Number.isNaN(startAddr) || startAddr < 0 || startAddr > 0xffff) {
      setErrorBanner(t('debug.errInvalidStartAddr'));
      return;
    }
    if (qty < 1 || qty > 125) {
      setErrorBanner(t('debug.errInvalidQty'));
      return;
    }

    try {
      const regs = await client.readHoldingRegisters(slaveId, startAddr, qty, 1500);
      setReadResult(regs.map((value, idx) => ({ addr: startAddr + idx, value })));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(t('debug.errReadFailed', { msg }));
    }
  };

  const handleManualWrite = async () => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    setErrorBanner(null);
    setWriteFeedback(null);

    const addr = parseInt(writeAddrHex, 16);
    const val = parseInt(writeValue, 10);

    if (Number.isNaN(addr) || addr < 0 || addr > 0xffff) {
      setErrorBanner(t('debug.errInvalidWriteAddr'));
      return;
    }
    if (Number.isNaN(val) || val < 0 || val > 65535) {
      setErrorBanner(t('debug.errInvalidWriteVal'));
      return;
    }

    const def = getLocalizedRegisterDefinition(mode, addr, locale);
    if (def?.isFactoryReset && val === (def.factoryResetValue ?? 5)) {
      if (!confirmFactoryReset(mode, locale)) return;
    }

    try {
      await client.writeSingleRegister(slaveId, addr, val, 1500);
      if (def?.isFactoryReset && val === (def.factoryResetValue ?? 5)) {
        if (mode === 'dual' || (slaveId === 1 && baudRate === 19200)) {
          await handleReadAllParams();
        } else {
          setDeviceValues({});
          setLastSyncedAt(null);
        }
      } else if (def && !def.isFactoryReset) {
        setDeviceValues((prev) => ({ ...prev, [addr]: val }));
      }
      setWriteFeedback(
        t('debug.writeSuccess', {
          addr: `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
          val,
        })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(t('debug.errWriteFailed', { msg }));
    }
  };

  const handleReadAllParams = async (
    overrideMode: ControllerMode = mode,
    overrideSlaveId: number = slaveId,
    overrideClient: IModbusClient | null = clientRef.current
  ) => {
    const client = overrideClient;
    if (!client || !client.connected) return;
    setErrorBanner(null);
    setParamFeedback(null);
    setIsReadingAll(true);

    const quantity = overrideMode === 'dual' ? 40 : 14;
    try {
      const regs = await client.readHoldingRegisters(
        overrideSlaveId,
        0x0000,
        quantity,
        1500
      );
      const nextValues: Record<number, number> = {};
      regs.forEach((value, idx) => {
        nextValues[idx] = value;
      });
      setDeviceValues(nextValues);
      setLastSyncedAt(formatTimeWithMs());
      setParamFeedback(t('params.feedbackReadAll', { count: regs.length }));
      if (demoMode) syncLatchedShorts();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(t('params.errReadAllFailed', { msg }));
    } finally {
      setIsReadingAll(false);
    }
  };

  // Initialize virtual simulator without auto-connecting or auto-polling
  useEffect(() => {
    if (!demoMode || didAutoStartDemoRef.current) return;
    didAutoStartDemoRef.current = true;
    if (!serialSupported && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.get('demo') !== '1') {
        url.searchParams.set('demo', '1');
        window.history.replaceState(
          null,
          '',
          url.pathname + url.search + url.hash
        );
      }
    }
    const vClient = virtualClientRef.current;
    if (!vClient) return;
    vClient.updateConfig(demoConfig);
    clientRef.current = vClient;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleWriteParam = async (def: RegisterDefinition, rawValue: number) => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    setErrorBanner(null);
    setParamFeedback(null);
    setWritingAddr(def.addr);

    try {
      await client.writeSingleRegister(slaveId, def.addr, rawValue, 1500);
      setDeviceValues((prev) => ({ ...prev, [def.addr]: rawValue }));
      const hexAddr = `${def.addr.toString(16).toUpperCase().padStart(4, '0')}H`;
      const formatted = formatRegisterValue(def, rawValue, locale);
      const powerNotice = def.requiresPowerCycle
        ? t('params.powerNoticeSingle')
        : '';
      setParamFeedback(
        t('params.feedbackWriteSingle', {
          name: def.name,
          addr: hexAddr,
          value: formatted,
          powerNotice,
        })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(t('params.errWriteSingleFailed', { name: def.name, msg }));
    } finally {
      setWritingAddr(null);
    }
  };

  const handleWriteBatchParams = async (items: ParameterBatchItem[]) => {
    const client = clientRef.current;
    if (!client || !client.connected || items.length === 0) return;
    setErrorBanner(null);
    setParamFeedback(null);
    setIsWritingBatch(true);

    const orderedItems = orderBatchItemsSafely(mode, items, deviceValues);
    let writtenCount = 0;
    let hasPowerCycleSetting = false;
    let currentItem: ParameterBatchItem | null = null;
    try {
      for (const item of orderedItems) {
        currentItem = item;
        await client.writeSingleRegister(slaveId, item.def.addr, item.rawValue, 1500);
        setDeviceValues((prev) => ({ ...prev, [item.def.addr]: item.rawValue }));
        writtenCount += 1;
        if (item.def.requiresPowerCycle) {
          hasPowerCycleSetting = true;
        }
      }
      const powerNotice = hasPowerCycleSetting
        ? t('params.powerNoticeBatch')
        : '';
      setParamFeedback(
        t('params.feedbackBatchDone', { count: writtenCount, powerNotice })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failTarget = currentItem
        ? t('params.errFailTarget', {
            name: currentItem.def.name,
            addr: `${currentItem.def.addr
              .toString(16)
              .toUpperCase()
              .padStart(4, '0')}H`,
            val: currentItem.rawValue,
          })
        : '';
      setErrorBanner(
        t('params.errBatchAborted', {
          ok: writtenCount,
          total: orderedItems.length,
          target: failTarget,
          msg,
        })
      );
    } finally {
      setIsWritingBatch(false);
    }
  };

  const handleSyncParams = async (items: ParameterBatchItem[]) => {
    const client = clientRef.current;
    if (!client || !client.connected) return;

    if (items.length === 0) {
      await handleReadAllParams();
      return;
    }

    setErrorBanner(null);
    setParamFeedback(null);
    setIsWritingBatch(true);

    const orderedItems = orderBatchItemsSafely(mode, items, deviceValues);
    let writtenCount = 0;
    let hasPowerCycleSetting = false;
    let currentItem: ParameterBatchItem | null = null;
    try {
      for (const item of orderedItems) {
        currentItem = item;
        await client.writeSingleRegister(
          slaveId,
          item.def.addr,
          item.rawValue,
          1500
        );
        setDeviceValues((prev) => ({
          ...prev,
          [item.def.addr]: item.rawValue,
        }));
        writtenCount += 1;
        if (item.def.requiresPowerCycle) {
          hasPowerCycleSetting = true;
        }
      }

      setIsReadingAll(true);
      const quantity = mode === 'dual' ? 40 : 14;
      const regs = await client.readHoldingRegisters(
        slaveId,
        0x0000,
        quantity,
        1500
      );
      const nextValues: Record<number, number> = {};
      regs.forEach((value, idx) => {
        nextValues[idx] = value;
      });
      setDeviceValues(nextValues);
      setLastSyncedAt(formatTimeWithMs());

      const powerNotice = hasPowerCycleSetting
        ? t('params.powerNoticeBatch')
        : '';
      setParamFeedback(
        t('params.feedbackSyncWriteRead', { count: writtenCount, powerNotice })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (writtenCount < orderedItems.length) {
        const failTarget = currentItem
          ? t('params.errFailTarget', {
              name: currentItem.def.name,
              addr: `${currentItem.def.addr
                .toString(16)
                .toUpperCase()
                .padStart(4, '0')}H`,
              val: currentItem.rawValue,
            })
          : '';
        setErrorBanner(
          t('params.errBatchAborted', {
            ok: writtenCount,
            total: orderedItems.length,
            target: failTarget,
            msg,
          })
        );
      } else {
        setErrorBanner(t('params.errReadAllFailed', { msg }));
      }
    } finally {
      setIsReadingAll(false);
      setIsWritingBatch(false);
    }
  };

  const handleFactoryReset = async (def: RegisterDefinition) => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    if (!confirmFactoryReset(mode, locale)) return;

    setErrorBanner(null);
    setParamFeedback(null);
    setWritingAddr(def.addr);

    try {
      const resetValue = def.factoryResetValue ?? 5;
      await client.writeSingleRegister(slaveId, def.addr, resetValue, 1500);
      if (mode === 'dual') {
        await handleReadAllParams();
        setParamFeedback(t('params.feedbackResetDual'));
      } else if (slaveId === 1 && baudRate === 19200) {
        await handleReadAllParams();
        setParamFeedback(t('params.feedbackResetSingle'));
      } else {
        setDeviceValues({});
        setLastSyncedAt(null);
        setParamFeedback(t('params.feedbackResetSingle'));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(t('params.errResetFailed', { msg }));
    } finally {
      setWritingAddr(null);
    }
  };

  const handleWizardConnectAndRead = async (
    targetMode: ControllerMode,
    targetBaud: number,
    targetSlaveId: number
  ): Promise<Record<number, number>> => {
    const client = clientRef.current;
    if (!client) {
      throw new Error(t('conn.noPortInit'));
    }

    setErrorBanner(null);
    setMode(targetMode);
    syncModeQueryParamIfPresent(targetMode);
    setDemoConfig((prev) => ({ ...prev, mode: targetMode }));
    if (demoMode) {
      virtualClientRef.current?.updateConfig({ ...demoConfig, mode: targetMode });
    }
    setBaudRate(targetBaud);
    setSlaveId(targetSlaveId);
    setWriteAddrHex(targetMode === 'dual' ? '0009' : '0006');

    if (!client.connected) {
      await client.connect({ baudRate: targetBaud });
      setConnected(true);
    }

    setIsReadingAll(true);
    try {
      const quantity = targetMode === 'dual' ? 40 : 14;
      const regs = await client.readHoldingRegisters(
        targetSlaveId,
        0x0000,
        quantity,
        1500
      );
      const nextValues: Record<number, number> = {};
      regs.forEach((value, idx) => {
        nextValues[idx] = value;
      });
      setDeviceValues(nextValues);
      setLastSyncedAt(formatTimeWithMs());
      return nextValues;
    } finally {
      setIsReadingAll(false);
    }
  };

  const handleWizardApplyParams = async (
    targetMode: ControllerMode,
    items: ParameterBatchItem[]
  ): Promise<boolean> => {
    const client = clientRef.current;
    if (!client || !client.connected) {
      setErrorBanner(t('wizard.errNotConnected'));
      return false;
    }
    if (items.length === 0) return true;

    setErrorBanner(null);
    setParamFeedback(null);
    setIsWritingBatch(true);

    const orderedItems = orderBatchItemsSafely(targetMode, items, deviceValues);
    let writtenCount = 0;
    let currentItem: ParameterBatchItem | null = null;
    try {
      for (const item of orderedItems) {
        currentItem = item;
        await client.writeSingleRegister(slaveId, item.def.addr, item.rawValue, 1500);
        setDeviceValues((prev) => ({ ...prev, [item.def.addr]: item.rawValue }));
        writtenCount += 1;
      }
      setParamFeedback(t('wizard.feedbackApplied', { count: writtenCount }));
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failTarget = currentItem
        ? t('params.errFailTarget', {
            name: currentItem.def.name,
            addr: `${currentItem.def.addr
              .toString(16)
              .toUpperCase()
              .padStart(4, '0')}H`,
            val: currentItem.rawValue,
          })
        : '';
      setErrorBanner(
        t('params.errBatchAborted', {
          ok: writtenCount,
          total: orderedItems.length,
          target: failTarget,
          msg,
        })
      );
      return false;
    } finally {
      setIsWritingBatch(false);
    }
  };

  const handleMonitorSliderChange = (controlAddr: number, nextValue: number) => {
    setMonitorSliderValues((prev) => ({ ...prev, [controlAddr]: nextValue }));
    if (!liveSliderWrite || !connected) return;
    const def = getLocalizedRegisterDefinition(mode, controlAddr, locale);
    if (!def) return;

    const existing = monitorSliderTimersRef.current[controlAddr];
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    monitorSliderTimersRef.current[controlAddr] = window.setTimeout(() => {
      delete monitorSliderTimersRef.current[controlAddr];
      void handleWriteParam(def, nextValue);
    }, 150);
  };

  const presets = getLocalizedQuickWritePresets(mode, locale);
  const modeName =
    mode === 'dual' ? t('profile.modeDualName') : t('profile.modeSingleName');
  const validRangeLabel = mode === 'dual' ? '0000H ~ 0027H' : '0000H ~ 000DH';
  const parsedWriteAddr =
    writeAddrHex.trim() === '' ? Number.NaN : parseInt(writeAddrHex, 16);
  const writeAddrDef = Number.isNaN(parsedWriteAddr)
    ? undefined
    : getLocalizedRegisterDefinition(mode, parsedWriteAddr, locale);

  const activeMonitor = polling ? monitor : null;
  const statusMap = getLocalizedStatusMap(locale);
  const statusAInfo =
    activeMonitor !== null
      ? statusMap[activeMonitor.statusA] ?? {
          label: t('conn.statusUnknown', { code: activeMonitor.statusA }),
          isError: true,
        }
      : null;
  const isGroupBOff =
    mode === 'dual' &&
    deviceValues[0x0018] === 0 &&
    activeMonitor?.statusB === 0;
  const statusBInfo =
    activeMonitor?.statusB !== undefined
      ? isGroupBOff
        ? { label: t('monitor.statusOff'), isError: false, isOff: true }
        : {
            ...(statusMap[activeMonitor.statusB] ?? {
              label: t('conn.statusUnknown', { code: activeMonitor.statusB }),
              isError: true,
            }),
            isOff: false,
          }
      : null;

  const analogA = formatMonitorAnalogValue(
    mode,
    'A',
    deviceValues,
    activeMonitor?.signalAPercent,
    activeMonitor?.statusA
  );
  const analogB =
    mode === 'dual'
      ? formatMonitorAnalogValue(
          mode,
          'B',
          deviceValues,
          activeMonitor?.signalBPercent,
          activeMonitor?.statusB
        )
      : null;

  const sourceA = getLocalizedChannelSignalSource(mode, 'A', deviceValues, locale);
  const sourceB =
    mode === 'dual'
      ? getLocalizedChannelSignalSource(mode, 'B', deviceValues, locale)
      : null;

  const maxCurrentAAddr = mode === 'dual' ? 0x0010 : 0x0008;
  const maxCurrentAMa = (deviceValues[maxCurrentAAddr] ?? 100) * 10;
  const maxCurrentBMa = (deviceValues[0x001a] ?? 100) * 10;
  const sparkGapThresholdMs = Math.max(pollIntervalMs * 2.5, 2500);

  const currentAPoints = useMemo(
    () => history.map((s) => ({ ts: s.ts, value: s.currentAMa })),
    [history]
  );
  const signalAPoints = useMemo(
    () => history.map((s) => ({ ts: s.ts, value: s.signalAPercent })),
    [history]
  );
  const currentBPoints = useMemo(
    () => history.map((s) => ({ ts: s.ts, value: s.currentBMa ?? 0 })),
    [history]
  );
  const signalBPoints = useMemo(
    () => history.map((s) => ({ ts: s.ts, value: s.signalBPercent ?? 0 })),
    [history]
  );

  const renderMonitorCurrentFooter = (channel: 'A' | 'B') => {
    const minAddr =
      mode === 'dual' ? (channel === 'A' ? 0x0011 : 0x001b) : 0x0009;
    const maxAddr =
      mode === 'dual' ? (channel === 'A' ? 0x0010 : 0x001a) : 0x0008;
    const synced =
      deviceValues[minAddr] !== undefined && deviceValues[maxAddr] !== undefined;
    const minRaw = currentRangeDrafts[minAddr] ?? deviceValues[minAddr] ?? 0;
    const maxRaw = currentRangeDrafts[maxAddr] ?? deviceValues[maxAddr] ?? 100;
    const sliderDisabled =
      !enableCurrentRangeSlider ||
      !connected ||
      !synced ||
      writingAddr !== null ||
      isWritingBatch;

    return (
      <div className="mt-2 pt-2 border-t border-slate-800/80 h-14 flex flex-col justify-center">
        <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
          {synced ? (
            <>
              <span className="text-slate-300 font-mono">
                {t('monitor.minCurrentShort', { val: (minRaw / 100).toFixed(2) })}
              </span>
              <span className="text-slate-300 font-mono">
                {t('monitor.maxCurrentShort', { val: (maxRaw / 100).toFixed(2) })}
              </span>
            </>
          ) : (
            <span className="text-slate-500">
              {t('monitor.notSyncedCurrentLimits')}
            </span>
          )}
        </div>
        <DualRangeSlider
          minRaw={minRaw}
          maxRaw={maxRaw}
          disabled={sliderDisabled}
          accent={channel === 'A' ? 'sky' : 'indigo'}
          onChangePreview={(which, nextRaw) => {
            const targetAddr = which === 'min' ? minAddr : maxAddr;
            setCurrentRangeDrafts((prev) => ({ ...prev, [targetAddr]: nextRaw }));
          }}
          onCommit={(which, finalRaw) => {
            const targetAddr = which === 'min' ? minAddr : maxAddr;
            if (finalRaw === deviceValues[targetAddr]) return;
            const def = getLocalizedRegisterDefinition(mode, targetAddr, locale);
            if (def) {
              void handleWriteParam(def, finalRaw);
            }
          }}
        />
      </div>
    );
  };

  const renderMonitorSignalFooter = (
    source: ChannelSignalSource,
    liveSignalPercent: number | undefined,
    accent: 'sky' | 'indigo'
  ) => {
    const isRs485Active =
      source.kind === 'rs485' && liveSliderWrite && connected;
    const trackedPercent = Math.round(
      Math.min(100, Math.max(0, liveSignalPercent ?? 0))
    );
    const sliderValue =
      source.kind === 'rs485' && isRs485Active
        ? monitorSliderValues[source.controlAddr] ??
          deviceValues[source.controlAddr] ??
          0
        : trackedPercent;

    const labelText =
      source.kind === 'unknown'
        ? t('monitor.notSyncedSignalSource')
        : source.label;
    const rightValueText = isRs485Active
      ? `${sliderValue}%`
      : liveSignalPercent !== undefined
      ? `${liveSignalPercent.toFixed(1)}%`
      : '--';

    return (
      <div className="mt-2 pt-2 border-t border-slate-800/80 h-14 flex flex-col justify-center">
        <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
          <span
            className={`truncate ${
              isRs485Active
                ? accent === 'indigo'
                  ? 'text-indigo-300 font-medium'
                  : 'text-sky-300 font-medium'
                : source.kind === 'unknown'
                ? 'text-slate-500'
                : 'text-slate-300'
            }`}
          >
            {labelText}
          </span>
          <span
            className={`font-mono shrink-0 ${
              isRs485Active
                ? accent === 'indigo'
                  ? 'text-indigo-400 font-semibold'
                  : 'text-sky-400 font-semibold'
                : 'text-slate-400'
            }`}
          >
            {rightValueText}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={sliderValue}
          disabled={!isRs485Active}
          onChange={(e) => {
            if (source.kind === 'rs485') {
              handleMonitorSliderChange(
                source.controlAddr,
                Number(e.target.value)
              );
            }
          }}
          className={`w-full h-5 ${
            isRs485Active
              ? accent === 'indigo'
                ? 'accent-indigo-500 cursor-pointer'
                : 'accent-sky-500 cursor-pointer'
              : 'accent-slate-500 opacity-50 cursor-not-allowed'
          }`}
        />
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 shrink-0">
              <img
                src="./sunstar-logo.png"
                alt="SUNSTAR"
                className="w-8 h-8 object-contain"
              />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">
                {t('app.title')}
              </h1>
              <p className="text-xs text-slate-400">
                {t('app.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Theme toggle */}
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              title={
                theme === 'dark' ? t('app.switchToLight') : t('app.switchToDark')
              }
              aria-label={
                theme === 'dark' ? t('app.switchToLight') : t('app.switchToDark')
              }
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-amber-400 transition cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4 text-sky-400" />
              )}
            </button>

            {/* Language switcher */}
            <div
              role="group"
              aria-label={t('app.languageAria')}
              className="inline-flex items-center h-8 rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs"
            >
              <Globe className="w-3.5 h-3.5 text-slate-400 mx-1.5 shrink-0" />
              {LOCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.locale}
                  type="button"
                  onClick={() => setLocale(opt.locale)}
                  title={opt.label}
                  className={`inline-flex items-center h-full px-2 rounded-md text-xs font-medium transition cursor-pointer ${
                    locale === opt.locale
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              {t('app.wizardBtn')}
            </button>

            {pwaStatus.canInstall && !pwaStatus.isStandalone && (
              <button
                type="button"
                onClick={() => void pwaStatus.promptInstall()}
                title={t('app.installOfflineTitle')}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-medium transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {t('app.installOffline')}
              </button>
            )}

            {pwaStatus.needRefresh && (
              <button
                type="button"
                onClick={() => {
                  if (
                    connected &&
                    !window.confirm(t('app.updateConfirmConnected'))
                  ) {
                    return;
                  }
                  pwaStatus.applyUpdate();
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-medium transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('app.updateAvailable')}
              </button>
            )}

            {!pwaStatus.isOnline ? (
              <span
                title={t('app.offlineModeTitle')}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-300 border border-amber-500/30"
              >
                <WifiOff className="w-3.5 h-3.5" />
                {t('app.offlineMode')}
              </span>
            ) : pwaStatus.offlineReady ? (
              <span
                title={t('app.offlineReadyTitle')}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-medium bg-slate-800/90 text-emerald-300 border border-slate-700"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                {t('app.offlineReady')}
              </span>
            ) : null}

            {/* Demo mode or Web Serial support badge */}
            {demoMode ? (
              <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40">
                <Cpu className="w-3.5 h-3.5" />
                {t('demo.headerBadge')}
              </span>
            ) : serialSupported ? (
              <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('app.webSerialOk')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-medium bg-rose-500/10 text-rose-400 border border-rose-500/30">
                <AlertTriangle className="w-3.5 h-3.5" />
                {t('app.webSerialUnsupported')}
              </span>
            )}
          </div>
        </header>

        {/* Demo Virtual Amplifier & Wiring Checklist */}
        {demoMode && (
          <DemoControlPanel
            mode={mode}
            connected={connected}
            config={demoConfig}
            deviceValues={deviceValues}
            virtualClient={virtualClientRef.current}
            latchedShorts={latchedShorts}
            onChangeConfig={setDemoConfig}
            onResetDevice={() => void handleResetDemoDevice()}
            onExitDemo={() => void exitDemoMode()}
          />
        )}

        {/* Connection Bar */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
            <div className="flex items-center gap-2">
              <Plug className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="text-base font-semibold text-white">
                {t('conn.sectionTitle')}
              </h2>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  connected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                }`}
              />
              <span>{connected ? t('conn.connected') : t('conn.notConnected')}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  {t('conn.baudRate')}
                </label>
                <select
                  value={baudRate}
                  disabled={connected}
                  onChange={(e) => setBaudRate(Number(e.target.value))}
                  className="h-8 bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-xs text-slate-100 disabled:opacity-50"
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
                  {t('conn.slaveId')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={247}
                  value={slaveId}
                  onChange={(e) => setSlaveId(Math.max(1, Math.min(247, Number(e.target.value) || 1)))}
                  className="w-24 h-8 bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  {t('conn.pollInterval')}
                </label>
                <select
                  value={pollIntervalMs}
                  onChange={(e) => setPollIntervalMs(Number(e.target.value))}
                  className="h-8 bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-xs text-slate-100"
                >
                  <option value={250}>250 ms</option>
                  <option value={500}>500 ms</option>
                  <option value={1000}>1000 ms</option>
                  <option value={2000}>2000 ms</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!connected ? (
                  <button
                    type="button"
                    disabled={!serialSupported && !demoMode}
                    onClick={() => void handleConnect()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer"
                  >
                    <Plug className="w-3.5 h-3.5" />
                    {t('conn.connectBtn')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDisconnect()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition cursor-pointer"
                  >
                    <PlugZap className="w-3.5 h-3.5" />
                    {t('conn.disconnectBtn')}
                  </button>
                )}
              </div>
            </div>

            {/* Right column (snaps flush-left when wrapped onto a 2nd row) */}
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                {t('conn.modelAndWizardLabel')}
              </label>
              <div className="inline-flex items-center h-8 rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleModeChange('dual')}
                  className={`inline-flex items-center h-full px-3 rounded-md font-medium transition cursor-pointer ${
                    mode === 'dual'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('app.modeDual')}
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange('single')}
                  className={`inline-flex items-center h-full px-3 rounded-md font-medium transition cursor-pointer ${
                    mode === 'single'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t('app.modeSingle')}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Real-time Monitor Section */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="text-base font-semibold text-white">
                {t('monitor.title', {
                  endAddr: mode === 'dual' ? '0005H' : '0002H',
                })}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!connected}
                onClick={togglePolling}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
                  polling
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {polling ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {polling ? t('monitor.stopPolling') : t('monitor.startPolling')}
              </button>
            </div>
          </div>

          {/* Group Cards */}
          <div
            ref={monitorCardsRef}
            className={`grid gap-4 ${mode === 'dual' ? 'md:grid-cols-2' : 'grid-cols-1'}`}
          >
            {/* Group A */}
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
              <div
                className={`flex items-center ${
                  mode === 'dual' ? 'justify-between' : 'justify-end'
                }`}
              >
                {mode === 'dual' && (
                  <span className="text-sm font-semibold text-sky-400">
                    {t('monitor.groupA')}
                  </span>
                )}
                <div className="flex items-center gap-1.5">
                  {statusAInfo && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        statusAInfo.isError
                          ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                          : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      }`}
                    >
                      {statusAInfo.label}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={history.length === 0}
                    title={
                      history.length === 0
                        ? t('monitor.exportCsvNone')
                        : t('monitor.exportCsvTitle')
                    }
                    aria-label={t('monitor.exportCsvAriaA')}
                    onClick={() => {
                      setExportDefaultScope('A');
                      setExportModalOpen(true);
                    }}
                    className="p-1.5 rounded-lg border border-slate-800 bg-slate-900/90 text-slate-300 hover:text-sky-400 hover:border-sky-500/40 disabled:opacity-35 disabled:hover:text-slate-300 disabled:hover:border-slate-800 transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Share className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-slate-900 p-3 h-[208px] flex flex-col justify-between overflow-hidden">
                  <div>
                    <div className="text-xs text-slate-400">
                      {t('monitor.outputCurrent', { addr: '0000H' })}
                    </div>
                    <div className="text-2xl font-mono font-bold text-white mt-1">
                      {activeMonitor ? `${activeMonitor.currentAMa}` : '----'}
                      <span className="text-sm font-normal text-slate-400 ml-1">mA</span>
                    </div>
                    <Sparkline
                      points={currentAPoints}
                      nowTs={chartNowTs}
                      isPolling={polling}
                      gapThresholdMs={sparkGapThresholdMs}
                      min={0}
                      max={maxCurrentAMa}
                      strokeClassName="text-sky-400"
                      gradientId="spark-current-a"
                    />
                  </div>
                  {renderMonitorCurrentFooter('A')}
                </div>
                <div className="rounded-lg bg-slate-900 p-3 h-[208px] flex flex-col justify-between overflow-hidden">
                  <div>
                    <div className="text-xs text-slate-400">
                      {t('monitor.inputSignal', { addr: '0001H' })}
                    </div>
                    <div className="text-2xl font-mono font-bold text-white mt-1 flex items-baseline flex-wrap gap-x-1">
                      <span>{activeMonitor ? activeMonitor.signalAPercent.toFixed(1) : '----'}</span>
                      <span className="text-sm font-normal text-slate-400">%</span>
                      {analogA && (
                        <span className="text-sm font-normal text-sky-300 ml-1">
                          {analogA}
                        </span>
                      )}
                    </div>
                    <Sparkline
                      points={signalAPoints}
                      nowTs={chartNowTs}
                      isPolling={polling}
                      gapThresholdMs={sparkGapThresholdMs}
                      min={0}
                      max={100}
                      strokeClassName="text-sky-300"
                      gradientId="spark-signal-a"
                    />
                  </div>
                  {renderMonitorSignalFooter(sourceA, activeMonitor?.signalAPercent, 'sky')}
                </div>
              </div>
            </div>

            {/* Group B */}
            {mode === 'dual' && (
              <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-indigo-400">
                    {t('monitor.groupB')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {statusBInfo && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          statusBInfo.isError
                            ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            : statusBInfo.isOff
                            ? 'bg-slate-800/90 text-slate-400 border border-slate-700'
                            : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        }`}
                      >
                        {statusBInfo.label}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={history.length === 0}
                      title={
                        history.length === 0
                          ? t('monitor.exportCsvNone')
                          : t('monitor.exportCsvTitle')
                      }
                      aria-label={t('monitor.exportCsvAriaB')}
                      onClick={() => {
                        setExportDefaultScope('B');
                        setExportModalOpen(true);
                      }}
                      className="p-1.5 rounded-lg border border-slate-800 bg-slate-900/90 text-slate-300 hover:text-indigo-400 hover:border-indigo-500/40 disabled:opacity-35 disabled:hover:text-slate-300 disabled:hover:border-slate-800 transition cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Share className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-slate-900 p-3 h-[208px] flex flex-col justify-between overflow-hidden">
                    <div>
                      <div className="text-xs text-slate-400">
                        {t('monitor.outputCurrent', { addr: '0003H' })}
                      </div>
                      <div className="text-2xl font-mono font-bold text-white mt-1">
                        {activeMonitor?.currentBMa !== undefined ? `${activeMonitor.currentBMa}` : '----'}
                        <span className="text-sm font-normal text-slate-400 ml-1">mA</span>
                      </div>
                      <Sparkline
                        points={currentBPoints}
                        nowTs={chartNowTs}
                        isPolling={polling}
                        gapThresholdMs={sparkGapThresholdMs}
                        min={0}
                        max={maxCurrentBMa}
                        strokeClassName="text-indigo-400"
                        gradientId="spark-current-b"
                      />
                    </div>
                    {renderMonitorCurrentFooter('B')}
                  </div>
                  <div className="rounded-lg bg-slate-900 p-3 h-[208px] flex flex-col justify-between overflow-hidden">
                    <div>
                      <div className="text-xs text-slate-400">
                        {t('monitor.inputSignal', { addr: '0004H' })}
                      </div>
                      <div className="text-2xl font-mono font-bold text-white mt-1 flex items-baseline flex-wrap gap-x-1">
                        <span>
                          {activeMonitor?.signalBPercent !== undefined
                            ? activeMonitor.signalBPercent.toFixed(1)
                            : '----'}
                        </span>
                        <span className="text-sm font-normal text-slate-400">%</span>
                        {analogB && (
                          <span className="text-sm font-normal text-indigo-300 ml-1">
                            {analogB}
                          </span>
                        )}
                      </div>
                      <Sparkline
                        points={signalBPoints}
                        nowTs={chartNowTs}
                        isPolling={polling}
                        gapThresholdMs={sparkGapThresholdMs}
                        min={0}
                        max={100}
                        strokeClassName="text-indigo-300"
                        gradientId="spark-signal-b"
                      />
                    </div>
                    {sourceB &&
                      renderMonitorSignalFooter(sourceB, activeMonitor?.signalBPercent, 'indigo')}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Stats footer & slider toggles */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <span>
                {t('monitor.statsOk')}{' '}
                <strong className="text-emerald-400 font-mono">{stats.ok}</strong>
              </span>
              <span>
                {t('monitor.statsErr')}{' '}
                <strong className="text-rose-400 font-mono">{stats.err}</strong>
              </span>
              <span>
                {t('monitor.statsLatency')}{' '}
                <strong className="text-sky-400 font-mono">{stats.lastLatencyMs} ms</strong>
              </span>
              {activeMonitor && (
                <span>{t('monitor.lastUpdated', { time: activeMonitor.updatedAt })}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-slate-950/80 border border-slate-800 text-xs font-medium text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enableCurrentRangeSlider}
                  onChange={(e) => setEnableCurrentRangeSlider(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 accent-sky-500 cursor-pointer"
                />
                <span>{t('monitor.enableCurrentSlider')}</span>
              </label>

              <label className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-slate-950/80 border border-slate-800 text-xs font-medium text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={liveSliderWrite}
                  onChange={(e) => setLiveSliderWrite(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 accent-sky-500 cursor-pointer"
                />
                <span>{t('monitor.enableRs485Slider')}</span>
              </label>
            </div>
          </div>
        </section>

        {/* Unified Workspace: Static Curve Top + Tabbed Parameter Sections + Debug */}
        <ParameterPanel
          mode={mode}
          slaveId={slaveId}
          connected={connected}
          deviceValues={deviceValues}
          isReadingAll={isReadingAll}
          writingAddr={writingAddr}
          isWritingBatch={isWritingBatch}
          lastSyncedAt={lastSyncedAt}
          feedback={paramFeedback}
          onPendingSummaryChange={setPendingSummary}
          writePendingRef={writePendingRef}
          onProfileFeedback={(msg) => {
            setErrorBanner(null);
            setParamFeedback(msg);
          }}
          onProfileError={(msg) => setErrorBanner(msg)}
          onSyncParams={handleSyncParams}
          onWriteRegister={handleWriteParam}
          onWriteBatch={handleWriteBatchParams}
          onFactoryReset={handleFactoryReset}
          debugContent={
            <div className="grid lg:grid-cols-2 gap-4">
              {/* 0x03 Read */}
              <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
                <h3 className="text-base font-semibold text-white">
                  {t('debug.readTitle')}
                </h3>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {t('debug.startAddrHex')}
                    </label>
                    <div className="flex items-center">
                      <span className="inline-flex items-center h-9 px-2.5 bg-slate-800 border border-r-0 border-slate-700 rounded-l-lg text-xs text-slate-400 font-mono">
                        0x
                      </span>
                      <input
                        type="text"
                        value={readStartHex}
                        onChange={(e) =>
                          setReadStartHex(
                            e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 4)
                          )
                        }
                        className="w-20 h-9 bg-slate-950 border border-slate-700 rounded-r-lg px-2.5 text-sm font-mono text-slate-100 uppercase"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {t('debug.quantity')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={125}
                      value={readQuantity}
                      onChange={(e) => setReadQuantity(Number(e.target.value) || 1)}
                      className="w-20 h-9 bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-sm font-mono text-slate-100"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={!connected}
                    onClick={() => void handleManualRead()}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    {t('debug.readBtn')}
                  </button>
                </div>

                {readResult.length > 0 && (
                  <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-950 text-slate-400 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-2 font-mono">
                            {t('debug.colAddr')}
                          </th>
                          <th className="text-left px-3 py-2">{t('debug.colName')}</th>
                          <th className="text-right px-3 py-2 font-mono">
                            {t('debug.colDec')}
                          </th>
                          <th className="text-right px-3 py-2 font-mono">
                            {t('debug.colHex')}
                          </th>
                          <th className="text-left px-3 py-2">{t('debug.colDesc')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {readResult.map((row) => {
                          const def = getLocalizedRegisterDefinition(
                            mode,
                            row.addr,
                            locale
                          );
                          const formatted = formatRegisterValue(
                            def,
                            row.value,
                            locale
                          );
                          return (
                            <tr key={row.addr} className="hover:bg-slate-800/40">
                              <td className="px-3 py-1.5 font-mono text-sky-400 whitespace-nowrap">
                                {row.addr.toString(16).toUpperCase().padStart(4, '0')}H
                              </td>
                              <td className="px-3 py-1.5 text-slate-200 whitespace-nowrap">
                                {def ? (
                                  def.name
                                ) : (
                                  <span className="text-amber-400">
                                    {t('debug.outOfRange')}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono text-slate-100">
                                {row.value}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono text-slate-400">
                                0x{row.value.toString(16).toUpperCase().padStart(4, '0')}
                              </td>
                              <td className="px-3 py-1.5 text-slate-300">
                                {def ? (
                                  formatted
                                ) : (
                                  <span className="text-amber-400/90">
                                    {t('debug.outOfRange')}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 0x06 Write */}
              <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
                <h3 className="text-base font-semibold text-white">
                  {t('debug.writeTitle')}
                </h3>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {t('debug.quickPresetLabel', { modeName })}
                  </label>
                  <select
                    value={selectedPresetIdx}
                    onChange={(e) => {
                      const idxStr = e.target.value;
                      setSelectedPresetIdx(idxStr);
                      if (idxStr === '') return;
                      const preset = presets[Number(idxStr)];
                      if (!preset) return;
                      setWriteAddrHex(
                        preset.addr.toString(16).toUpperCase().padStart(4, '0')
                      );
                      setWriteValue(String(preset.sampleValue));
                    }}
                    className="w-full h-9 bg-slate-950 border border-slate-700 rounded-lg px-3 text-xs text-slate-200"
                  >
                    <option value="">{t('debug.quickPresetPlaceholder')}</option>
                    {presets.map((p, idx) => (
                      <option key={p.addr} value={String(idx)}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {t('debug.targetAddrHex')}
                    </label>
                    <div className="flex items-center">
                      <span className="inline-flex items-center h-9 px-2.5 bg-slate-800 border border-r-0 border-slate-700 rounded-l-lg text-xs text-slate-400 font-mono">
                        0x
                      </span>
                      <input
                        type="text"
                        value={writeAddrHex}
                        onChange={(e) => {
                          setSelectedPresetIdx('');
                          setWriteAddrHex(
                            e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 4)
                          );
                        }}
                        className="w-20 h-9 bg-slate-950 border border-slate-700 rounded-r-lg px-2.5 text-sm font-mono text-slate-100 uppercase"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {t('debug.rawValue')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={65535}
                      value={writeValue}
                      onChange={(e) => setWriteValue(e.target.value)}
                      className="w-32 h-9 bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-sm font-mono text-slate-100"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={!connected}
                    onClick={() => void handleManualWrite()}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    {t('debug.writeBtn')}
                  </button>
                </div>

                {/* Target register metadata hint */}
                {Number.isNaN(parsedWriteAddr) ? (
                  <div className="px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
                    {t('debug.enterValidHexHint', { range: validRangeLabel })}
                  </div>
                ) : writeAddrDef ? (
                  <div
                    className={`px-3 py-2.5 rounded-lg border text-xs space-y-1 ${
                      writeAddrDef.access === 'R'
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                        : 'bg-slate-950/80 border-slate-800 text-slate-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-sky-400">
                        {writeAddrDef.addr.toString(16).toUpperCase().padStart(4, '0')}H
                      </span>
                      <span className="font-semibold text-white">
                        {writeAddrDef.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium ${
                          writeAddrDef.access === 'R'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {writeAddrDef.access === 'R'
                          ? t('debug.readOnlyBadge')
                          : t('debug.readWriteBadge')}
                      </span>
                    </div>
                    <div className="text-slate-300">{writeAddrDef.description}</div>
                    {writeAddrDef.access === 'R' && (
                      <div className="text-amber-300 font-medium">
                        {t('debug.readOnlyWarning')}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                    {t('debug.outOfRangeWriteError', {
                      addr: `${parsedWriteAddr
                        .toString(16)
                        .toUpperCase()
                        .padStart(4, '0')}H`,
                      modeName,
                      range: validRangeLabel,
                    })}
                  </div>
                )}

                {writeFeedback && (
                  <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
                    {writeFeedback}
                  </div>
                )}
              </div>
            </div>
          }
        />

        {/* Collapsible Raw RS-485 Console (collapsed by default) */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              <Terminal className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="text-base font-semibold text-white shrink-0">
                {t('debug.consoleTitle')}
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 shrink-0">
                {t('debug.logCount', { count: logs.length })}
              </span>
              {!consoleExpanded && logs.length > 0 && (
                <span className="hidden sm:inline-block truncate font-mono text-xs text-slate-400">
                  [{logs[logs.length - 1].timestamp}]{' '}
                  {logs[logs.length - 1].direction}{' '}
                  {logs[logs.length - 1].message}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('debug.clearLogs')}
                </button>
              )}

              <button
                type="button"
                aria-expanded={consoleExpanded}
                onClick={() => setConsoleExpanded((v) => !v)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-700 transition cursor-pointer"
              >
                {consoleExpanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    {t('debug.consoleCollapse')}
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    {t('debug.consoleExpand')}
                  </>
                )}
              </button>
            </div>
          </div>

          {consoleExpanded && (
            <div className="h-52 overflow-y-auto rounded-lg bg-slate-950 border border-slate-800 p-3 font-mono text-xs space-y-1">
              {logs.length === 0 ? (
                <div className="text-slate-600">{t('debug.noLogs')}</div>
              ) : (
                logs.map((log) => (
                  <div key={log.id} className="flex items-start gap-2">
                    <span className="text-slate-500 shrink-0">[{log.timestamp}]</span>
                    <span
                      className={`shrink-0 font-bold w-10 ${
                        log.direction === 'TX'
                          ? 'text-sky-400'
                          : log.direction === 'RX'
                          ? 'text-emerald-400'
                          : log.direction === 'ERR'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {log.direction}
                    </span>
                    <span className="text-slate-200 break-all">{log.message}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Footer */}
        <footer className="pt-3 pb-4 border-t border-slate-800/70 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span>Powered by</span>
          <span className="font-semibold tracking-wide text-slate-300">
            SUNSTAR HYDRAULICS
          </span>
          <span className="text-slate-700" aria-hidden="true">·</span>
          <a
            href="https://www.sunstaryuya.com.tw"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-400/90 hover:text-sky-300 underline-offset-4 hover:underline transition"
          >
            https://www.sunstaryuya.com.tw
          </a>
        </footer>
      </div>

      {/* Sticky Top Dock: 3 uniform slim rows (Title Bar + Connection Bar + Monitor Bar) */}
      <div
        aria-hidden={!showStickyMonitor}
        className={`fixed top-0 inset-x-0 z-40 border-b border-slate-800/90 bg-slate-950/95 backdrop-blur-md shadow-xl transition-all duration-200 divide-y divide-slate-800/80 ${
          showStickyMonitor
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        {/* Row 1: Compact Title Bar (Logo + Title + Demo Badge + Scroll Top) */}
        <div className="max-w-7xl mx-auto px-4 md:px-6 min-h-11 py-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1 rounded-lg bg-slate-900 border border-slate-800 shrink-0">
              <img
                src="./sunstar-logo.png"
                alt="SUNSTAR"
                className="w-5 h-5 object-contain"
              />
            </div>
            <span className="text-sm font-bold tracking-tight text-white truncate">
              {t('app.title')}
            </span>
            {demoMode && (
              <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40 shrink-0">
                <Cpu className="w-3 h-3 shrink-0" />
                {t('demo.headerBadge')}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer shrink-0"
          >
            <ArrowUp className="w-3 h-3" />
            {t('sticky.scrollTop')}
          </button>
        </div>

        {/* Row 2: Compact Connection Bar (Baud Rate + Slave ID on left, Connect/Disconnect on right) */}
        <div className="max-w-7xl mx-auto px-4 md:px-6 min-h-11 py-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs">
              <span className="text-slate-400 hidden sm:inline">
                {t('conn.baudRate')}
              </span>
              <select
                value={baudRate}
                disabled={connected}
                aria-label={t('conn.baudRate')}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="h-7 bg-slate-900 border border-slate-700 rounded-lg px-2 text-xs font-medium text-slate-100 disabled:opacity-50"
              >
                {BAUD_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} bps
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center gap-1.5 text-xs">
              <span className="text-slate-400 hidden sm:inline">ID</span>
              <input
                type="number"
                min={1}
                max={247}
                aria-label={t('conn.slaveId')}
                value={slaveId}
                onChange={(e) =>
                  setSlaveId(
                    Math.max(1, Math.min(247, Number(e.target.value) || 1))
                  )
                }
                className="w-16 h-7 bg-slate-900 border border-slate-700 rounded-lg px-2 text-xs font-mono font-medium text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center shrink-0">
            {!connected ? (
              <button
                type="button"
                disabled={!serialSupported && !demoMode}
                onClick={() => void handleConnect()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer"
              >
                <Plug className="w-3 h-3" />
                {t('conn.connectBtn')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition cursor-pointer"
              >
                <PlugZap className="w-3 h-3" />
                {t('conn.disconnectBtn')}
              </button>
            )}
          </div>
        </div>

        {/* Row 3: Compact Monitor Bar (A/B readouts + Polling + Quick Sync) */}
        <div className="max-w-7xl mx-auto px-4 md:px-6 min-h-11 py-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Compact A / Single card */}
            <div className="inline-flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-xs">
              <span className="font-semibold text-sky-400">
                {mode === 'dual'
                  ? t('sticky.groupAShort')
                  : t('sticky.singleShort')}
              </span>
              <span className="font-mono font-bold text-white">
                {activeMonitor ? `${activeMonitor.currentAMa}` : '----'}
                <span className="text-[11px] font-normal text-slate-400 ml-0.5">
                  mA
                </span>
              </span>
              <span className="text-slate-600">·</span>
              <span className="font-mono font-semibold text-sky-300">
                {activeMonitor ? `${activeMonitor.signalAPercent.toFixed(1)}%` : '--%'}
              </span>
              {statusAInfo && (
                <span
                  title={statusAInfo.label}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                    statusAInfo.isError ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      statusAInfo.isError ? 'bg-rose-400' : 'bg-emerald-400'
                    }`}
                  />
                  <span className="truncate max-w-[160px] sm:max-w-[220px]">
                    {statusAInfo.label}
                  </span>
                </span>
              )}
            </div>

            {/* Compact B card (dual mode) */}
            {mode === 'dual' && (
              <div className="inline-flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-xs">
                <span className="font-semibold text-indigo-400">
                  {t('sticky.groupBShort')}
                </span>
                <span className="font-mono font-bold text-white">
                  {activeMonitor?.currentBMa !== undefined
                    ? `${activeMonitor.currentBMa}`
                    : '----'}
                  <span className="text-[11px] font-normal text-slate-400 ml-0.5">
                    mA
                  </span>
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono font-semibold text-indigo-300">
                  {activeMonitor?.signalBPercent !== undefined
                    ? `${activeMonitor.signalBPercent.toFixed(1)}%`
                    : '--%'}
                </span>
                {statusBInfo && (
                  <span
                    title={statusBInfo.label}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                      statusBInfo.isError
                        ? 'text-rose-400'
                        : statusBInfo.isOff
                        ? 'text-slate-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        statusBInfo.isError
                          ? 'bg-rose-400'
                          : statusBInfo.isOff
                          ? 'bg-slate-500'
                          : 'bg-emerald-400'
                      }`}
                    />
                    <span className="truncate max-w-[160px] sm:max-w-[220px]">
                      {statusBInfo.label}
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!connected}
              onClick={togglePolling}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
                polling
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {polling ? (
                <Square className="w-3 h-3" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              {polling ? t('monitor.stopPolling') : t('monitor.startPolling')}
            </button>

            {pendingSummary.count > 0 && (
              <button
                type="button"
                disabled={
                  !connected ||
                  isReadingAll ||
                  isWritingBatch ||
                  writingAddr !== null ||
                  pendingSummary.hasError
                }
                onClick={() => writePendingRef.current?.()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
              >
                <RefreshCw
                  className={`w-3 h-3 ${
                    isReadingAll || isWritingBatch ? 'animate-spin' : ''
                  }`}
                />
                {t('params.syncBtnWithChanges', { count: pendingSummary.count })}
              </button>
            )}
          </div>
        </div>
      </div>

      <CsvExportModal
        open={exportModalOpen}
        mode={mode}
        defaultScope={exportDefaultScope}
        samples={history}
        onClose={() => setExportModalOpen(false)}
      />

      <QuickSetupWizardModal
        open={wizardOpen}
        currentMode={mode}
        currentBaudRate={baudRate}
        currentSlaveId={slaveId}
        connected={connected}
        deviceValues={deviceValues}
        onClose={() => setWizardOpen(false)}
        onDisconnect={handleDisconnect}
        onConnectAndRead={handleWizardConnectAndRead}
        onApplyWizardParams={handleWizardApplyParams}
      />

      {/* Floating Error Toast */}
      {renderedError && (
        <div
          aria-live="assertive"
          className={`fixed left-1/2 -translate-x-1/2 z-50 w-[min(92vw,38rem)] pointer-events-none transition-all duration-200 ${
            showStickyMonitor ? 'top-36' : 'top-4'
          }`}
        >
          <div
            className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-900/95 backdrop-blur-md border border-rose-500/45 shadow-2xl text-rose-200 text-sm transition-all duration-300 ${
              errorBanner
                ? 'opacity-100 translate-y-0 pointer-events-auto'
                : 'opacity-0 -translate-y-2 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="break-words">{renderedError}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-xs text-rose-300/80 hover:text-rose-100 underline shrink-0 cursor-pointer"
            >
              {t('conn.errorClose')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
