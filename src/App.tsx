import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Play,
  Plug,
  PlugZap,
  RefreshCw,
  Send,
  Share,
  ShieldCheck,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Wand2,
  WifiOff,
  Wrench,
} from 'lucide-react';
import CsvExportModal, {
  type ExportScope,
  type MonitorHistorySample,
} from './components/CsvExportModal';
import DualRangeSlider from './components/DualRangeSlider';
import ParameterPanel, { type ParameterBatchItem } from './components/ParameterPanel';
import QuickSetupWizardModal from './components/QuickSetupWizardModal';
import Sparkline from './components/Sparkline';
import { usePwaStatus } from './pwa/usePwaStatus';
import {
  isWebSerialSupported,
  type ModbusLogEntry,
  WebSerialModbusClient,
} from './modbus/modbusRtuClient';
import {
  BAUD_RATES,
  type ChannelSignalSource,
  type ControllerMode,
  DUAL_STATUS_MAP,
  formatRegisterValue,
  getChannelSignalSource,
  getRegisterDefinition,
  type MonitorSnapshot,
  parseMonitorRegisters,
  QUICK_WRITE_PRESETS_BY_MODE,
  type RegisterDefinition,
  SINGLE_STATUS_MAP,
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

function confirmFactoryReset(mode: ControllerMode): boolean {
  const warningMsg =
    mode === 'dual'
      ? '警告：寫入 000DH = 5 將觸發雙組控制器「恢復出廠預設」，重置 0003H~0027H 為預設值（通訊位址及鮑率重新送電後生效），確定要執行嗎？'
      : '警告：寫入 0007H = 5 將觸發單組控制器「恢復出廠預設」，重置 0003H~000DH 為預設值（通訊位址及鮑率也會重置），確定要執行嗎？';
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
  const [initialPrefs] = useState<SavedPreferences>(() => loadSavedPreferences());

  // Connection state
  const [mode, setMode] = useState<ControllerMode>(initialPrefs.mode);
  const [baudRate, setBaudRate] = useState<number>(initialPrefs.baudRate);
  const [slaveId, setSlaveId] = useState<number>(initialPrefs.slaveId);
  const [connected, setConnected] = useState<boolean>(false);
  const [portLabel, setPortLabel] = useState<string>('未連線');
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

  // Tabs & Phase 2/3 parameter & wizard state
  const [activeTab, setActiveTab] = useState<'params' | 'debug'>('params');
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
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
    initialPrefs.mode === 'dual' ? '0009' : '0006'
  );
  const [writeValue, setWriteValue] = useState<string>('0');
  const [writeFeedback, setWriteFeedback] = useState<string | null>(null);

  // Logs
  const [logs, setLogs] = useState<ModbusLogEntry[]>([]);

  const clientRef = useRef<WebSerialModbusClient | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollingActiveRef = useRef<boolean>(false);
  const monitorSliderTimersRef = useRef<Record<number, number>>({});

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

  if (!clientRef.current) {
    clientRef.current = new WebSerialModbusClient(appendLog);
  }

  const stopPolling = useCallback(() => {
    pollingActiveRef.current = false;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setPolling(false);
  }, []);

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

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPolling();
      clearMonitorSliderTimers();
      void clientRef.current?.disconnect();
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
  };

  const handleConnect = async () => {
    setErrorBanner(null);
    const client = clientRef.current;
    if (!client) return;

    try {
      await client.connect({ baudRate });
      setConnected(true);
      setPortLabel(client.getPortLabel());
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
    setPortLabel('未連線');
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
      const snapshot = parseMonitorRegisters(mode, regs);
      setMonitor(snapshot);
      recordMonitorSnapshot(snapshot);
      setStats((s) => ({ ok: s.ok + 1, err: s.err, lastLatencyMs: latency }));
      setErrorBanner(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStats((s) => ({ ...s, err: s.err + 1 }));
      setErrorBanner(`輪詢失敗：${msg}`);
      appendLog({
        id: Date.now() + Math.random(),
        timestamp: new Date().toTimeString().slice(0, 8),
        direction: 'ERR',
        message: msg,
      });
    }
  }, [mode, slaveId, appendLog, recordMonitorSnapshot]);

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
      setErrorBanner('起始位址必須為有效的十六進位數 (0000 ~ FFFF)');
      return;
    }
    if (qty < 1 || qty > 125) {
      setErrorBanner('讀取數量必須介於 1 ~ 125 之間');
      return;
    }

    try {
      const regs = await client.readHoldingRegisters(slaveId, startAddr, qty, 1500);
      setReadResult(regs.map((value, idx) => ({ addr: startAddr + idx, value })));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`讀取 0x03 失敗：${msg}`);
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
      setErrorBanner('寫入位址必須為有效的十六進位數 (0000 ~ FFFF)');
      return;
    }
    if (Number.isNaN(val) || val < 0 || val > 65535) {
      setErrorBanner('寫入數值必須為 0 ~ 65535 的整數');
      return;
    }

    const def = getRegisterDefinition(mode, addr);
    if (def?.isFactoryReset && val === (def.factoryResetValue ?? 5)) {
      if (!confirmFactoryReset(mode)) return;
    }

    try {
      await client.writeSingleRegister(slaveId, addr, val, 1500);
      if (def && !def.isFactoryReset) {
        setDeviceValues((prev) => ({ ...prev, [addr]: val }));
      }
      setWriteFeedback(
        `成功寫入 0x${addr.toString(16).toUpperCase().padStart(4, '0')} = ${val}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`寫入 0x06 失敗：${msg}`);
    }
  };

  const handleReadAllParams = async () => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    setErrorBanner(null);
    setParamFeedback(null);
    setIsReadingAll(true);

    const quantity = mode === 'dual' ? 40 : 14;
    try {
      const regs = await client.readHoldingRegisters(slaveId, 0x0000, quantity, 1500);
      const nextValues: Record<number, number> = {};
      regs.forEach((value, idx) => {
        nextValues[idx] = value;
      });
      setDeviceValues(nextValues);
      setLastSyncedAt(formatTimeWithMs());
      const snapshot = parseMonitorRegisters(
        mode,
        regs.slice(0, mode === 'dual' ? 6 : 3)
      );
      setMonitor(snapshot);
      recordMonitorSnapshot(snapshot);
      setParamFeedback(`已成功讀取全部 ${regs.length} 筆暫存器參數`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`讀取全部參數失敗：${msg}`);
    } finally {
      setIsReadingAll(false);
    }
  };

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
      const formatted = formatRegisterValue(def, rawValue);
      const powerNotice = def.requiresPowerCycle ? '（需重新送電後生效）' : '';
      setParamFeedback(`已寫入 ${def.name} (${hexAddr}) = ${formatted}${powerNotice}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`寫入 ${def.name} 失敗：${msg}`);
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
      const powerNotice = hasPowerCycleSetting ? '（其中含需重新送電後生效之設定）' : '';
      setParamFeedback(`批次寫入完成，共更新 ${writtenCount} 項參數${powerNotice}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failTarget = currentItem
        ? `，失敗於 ${currentItem.def.name} ${currentItem.def.addr
            .toString(16)
            .toUpperCase()
            .padStart(4, '0')}H = ${currentItem.rawValue}`
        : '';
      setErrorBanner(
        `批次寫入中斷（已成功 ${writtenCount}/${orderedItems.length} 項${failTarget}）：${msg}`
      );
    } finally {
      setIsWritingBatch(false);
    }
  };

  const handleFactoryReset = async (def: RegisterDefinition) => {
    const client = clientRef.current;
    if (!client || !client.connected) return;
    if (!confirmFactoryReset(mode)) return;

    setErrorBanner(null);
    setParamFeedback(null);
    setWritingAddr(def.addr);

    try {
      const resetValue = def.factoryResetValue ?? 5;
      await client.writeSingleRegister(slaveId, def.addr, resetValue, 1500);
      if (mode === 'dual') {
        await handleReadAllParams();
        setParamFeedback(
          '已執行雙組控制器恢復出廠預設（000DH = 5）並重新讀取參數；若曾修改通訊位址或鮑率需重新送電後生效'
        );
      } else {
        setDeviceValues({});
        setLastSyncedAt(null);
        setParamFeedback(
          '已執行單組控制器恢復出廠預設（0007H = 5）；注意：通訊位址與鮑率也會重置為預設值 (ID: 1, 19200 bps)'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`恢復出廠預設失敗：${msg}`);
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
      throw new Error('Modbus 客戶端未初始化');
    }

    setErrorBanner(null);
    setMode(targetMode);
    setBaudRate(targetBaud);
    setSlaveId(targetSlaveId);
    setWriteAddrHex(targetMode === 'dual' ? '0009' : '0006');

    if (!client.connected) {
      await client.connect({ baudRate: targetBaud });
      setConnected(true);
      setPortLabel(client.getPortLabel());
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
      const snapshot = parseMonitorRegisters(
        targetMode,
        regs.slice(0, targetMode === 'dual' ? 6 : 3)
      );
      setMonitor(snapshot);
      recordMonitorSnapshot(snapshot);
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
      setErrorBanner('尚未連接序列埠');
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
      setParamFeedback(
        `快速設定精靈已完成寫入，共更新 ${writtenCount} 項參數`
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failTarget = currentItem
        ? `，失敗於 ${currentItem.def.name} ${currentItem.def.addr
            .toString(16)
            .toUpperCase()
            .padStart(4, '0')}H = ${currentItem.rawValue}`
        : '';
      setErrorBanner(
        `精靈寫入中斷（已成功 ${writtenCount}/${orderedItems.length} 項${failTarget}）：${msg}`
      );
      return false;
    } finally {
      setIsWritingBatch(false);
    }
  };

  const handleMonitorSliderChange = (controlAddr: number, nextValue: number) => {
    setMonitorSliderValues((prev) => ({ ...prev, [controlAddr]: nextValue }));
    if (!liveSliderWrite || !connected) return;
    const def = getRegisterDefinition(mode, controlAddr);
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

  const presets = QUICK_WRITE_PRESETS_BY_MODE[mode];
  const validRangeLabel = mode === 'dual' ? '0000H ~ 0027H' : '0000H ~ 000DH';
  const parsedWriteAddr =
    writeAddrHex.trim() === '' ? Number.NaN : parseInt(writeAddrHex, 16);
  const writeAddrDef = Number.isNaN(parsedWriteAddr)
    ? undefined
    : getRegisterDefinition(mode, parsedWriteAddr);

  const statusMap = mode === 'dual' ? DUAL_STATUS_MAP : SINGLE_STATUS_MAP;
  const statusAInfo =
    monitor !== null
      ? statusMap[monitor.statusA] ?? { label: `未知 (${monitor.statusA})`, isError: true }
      : null;
  const statusBInfo =
    monitor?.statusB !== undefined
      ? statusMap[monitor.statusB] ?? { label: `未知 (${monitor.statusB})`, isError: true }
      : null;

  const sourceA = getChannelSignalSource(mode, 'A', deviceValues);
  const sourceB =
    mode === 'dual' ? getChannelSignalSource(mode, 'B', deviceValues) : null;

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
                最小 {(minRaw / 100).toFixed(2)} A
              </span>
              <span className="text-slate-300 font-mono">
                最大 {(maxRaw / 100).toFixed(2)} A
              </span>
            </>
          ) : (
            <span className="text-slate-500">尚未同步電流上下限</span>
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
            const def = getRegisterDefinition(mode, targetAddr);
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
      source.kind === 'unknown' ? '尚未同步信號來源' : source.label;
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
            <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
              <Cpu className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">
                SUNSTAR Modbus RTU WebApp
              </h1>
              <p className="text-xs text-slate-400">
                即時監控、快速設定精靈、靜態曲線與離線調校
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pwaStatus.canInstall && !pwaStatus.isStandalone && (
              <button
                type="button"
                onClick={() => void pwaStatus.promptInstall()}
                title="安裝至電腦或平板桌面，無網路工廠環境可直接開啟"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-medium transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                安裝離線版
              </button>
            )}

            {pwaStatus.needRefresh && (
              <button
                type="button"
                onClick={() => {
                  if (
                    connected &&
                    !window.confirm(
                      '更新版本將重新載入頁面並中斷目前序列埠連線，是否立即更新？'
                    )
                  ) {
                    return;
                  }
                  pwaStatus.applyUpdate();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-medium transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                有新版本 · 更新
              </button>
            )}

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              快速設定精靈
            </button>

            {/* Mode switch */}
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleModeChange('dual')}
                className={`px-3 py-1.5 rounded-md font-medium transition ${
                  mode === 'dual'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                雙控制器 (SY-DPCA-*-2)
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('single')}
                className={`px-3 py-1.5 rounded-md font-medium transition ${
                  mode === 'single'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                單控制器 (SY-DPCA-*-1)
              </button>
            </div>

            {!pwaStatus.isOnline ? (
              <span
                title="目前處於無網路狀態，本機離線快取與 Web Serial 序列埠調校仍可正常運作"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-300 border border-amber-500/30"
              >
                <WifiOff className="w-3.5 h-3.5" />
                離線模式
              </span>
            ) : pwaStatus.offlineReady ? (
              <span
                title="已快取完整應用程式檔案，斷網後仍可從桌面或瀏覽器開啟使用"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800/90 text-emerald-300 border border-slate-700"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                離線快取就緒
              </span>
            ) : null}

            {/* Web Serial support badge */}
            {serialSupported ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Web Serial 可用
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-500/10 text-rose-400 border border-rose-500/30">
                <AlertTriangle className="w-3.5 h-3.5" />
                不支援 Web Serial（請改用 Chrome / Edge）
              </span>
            )}
          </div>
        </header>

        {/* Connection Bar */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">鮑率 (Baud Rate)</label>
              <select
                value={baudRate}
                disabled={connected}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
              >
                {BAUD_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} bps
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">設備位址 (Slave ID)</label>
              <input
                type="number"
                min={1}
                max={247}
                value={slaveId}
                onChange={(e) => setSlaveId(Math.max(1, Math.min(247, Number(e.target.value) || 1)))}
                className="w-24 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">輪詢週期</label>
              <select
                value={pollIntervalMs}
                onChange={(e) => setPollIntervalMs(Number(e.target.value))}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              >
                <option value={250}>250 ms</option>
                <option value={500}>500 ms</option>
                <option value={1000}>1000 ms</option>
                <option value={2000}>2000 ms</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              {!connected ? (
                <button
                  type="button"
                  disabled={!serialSupported}
                  onClick={() => void handleConnect()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
                >
                  <Plug className="w-4 h-4" />
                  選擇 USB-RS485 並連線
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition cursor-pointer"
                >
                  <PlugZap className="w-4 h-4" />
                  斷開連線
                </button>
              )}
            </div>

            <div className="ml-auto flex items-center gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    connected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                  }`}
                />
                {portLabel}
              </span>
            </div>
          </div>
        </section>

        {/* Real-time Monitor Section */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-sky-400" />
              <h2 className="text-base font-semibold text-white">
                即時監控區（0000H ~ {mode === 'dual' ? '0005H' : '0002H'}）
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enableCurrentRangeSlider}
                  onChange={(e) => setEnableCurrentRangeSlider(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 accent-sky-500 cursor-pointer"
                />
                <span>啟用電流設定值滑桿調整</span>
              </label>

              <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={liveSliderWrite}
                  onChange={(e) => setLiveSliderWrite(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950 accent-sky-500 cursor-pointer"
                />
                <span>啟用 485 滑桿控制</span>
              </label>

              <button
                type="button"
                disabled={!connected}
                onClick={togglePolling}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer disabled:opacity-40 ${
                  polling
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {polling ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {polling ? '停止輪詢' : '開始輪詢'}
              </button>

              <button
                type="button"
                disabled={!connected}
                onClick={() => void pollOnce()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-sm transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                單次讀取
              </button>

              <button
                type="button"
                disabled={!connected}
                onClick={() => void handleManualRead(0x0000, mode === 'dual' ? 40 : 14)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-sm transition cursor-pointer"
              >
                讀取全部暫存器 ({mode === 'dual' ? '40筆' : '14筆'})
              </button>
            </div>
          </div>

          {/* Group Cards */}
          <div className={`grid gap-4 ${mode === 'dual' ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
            {/* Group A */}
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-sky-400">
                  A 組輸出 (0000H ~ 0002H)
                </span>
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
                    title={history.length === 0 ? '尚無歷史波形可匯出' : '匯出歷史波形 CSV'}
                    aria-label="匯出 A 組歷史波形 CSV"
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
                    <div className="text-xs text-slate-400">輸出電流 (0000H)</div>
                    <div className="text-2xl font-mono font-bold text-white mt-1">
                      {monitor ? `${monitor.currentAMa}` : '----'}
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
                    <div className="text-xs text-slate-400">輸入信號 (0001H)</div>
                    <div className="text-2xl font-mono font-bold text-white mt-1">
                      {monitor ? monitor.signalAPercent.toFixed(1) : '----'}
                      <span className="text-sm font-normal text-slate-400 ml-1">%</span>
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
                  {renderMonitorSignalFooter(sourceA, monitor?.signalAPercent, 'sky')}
                </div>
              </div>
            </div>

            {/* Group B */}
            {mode === 'dual' && (
              <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-indigo-400">
                    B 組輸出 (0003H ~ 0005H)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {statusBInfo && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          statusBInfo.isError
                            ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        }`}
                      >
                        {statusBInfo.label}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={history.length === 0}
                      title={history.length === 0 ? '尚無歷史波形可匯出' : '匯出歷史波形 CSV'}
                      aria-label="匯出 B 組歷史波形 CSV"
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
                      <div className="text-xs text-slate-400">輸出電流 (0003H)</div>
                      <div className="text-2xl font-mono font-bold text-white mt-1">
                        {monitor?.currentBMa !== undefined ? `${monitor.currentBMa}` : '----'}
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
                      <div className="text-xs text-slate-400">輸入信號 (0004H)</div>
                      <div className="text-2xl font-mono font-bold text-white mt-1">
                        {monitor?.signalBPercent !== undefined
                          ? monitor.signalBPercent.toFixed(1)
                          : '----'}
                        <span className="text-sm font-normal text-slate-400 ml-1">%</span>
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
                      renderMonitorSignalFooter(sourceB, monitor?.signalBPercent, 'indigo')}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Stats footer */}
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 pt-1">
            <span>
              成功次數：<strong className="text-emerald-400 font-mono">{stats.ok}</strong>
            </span>
            <span>
              錯誤次數：<strong className="text-rose-400 font-mono">{stats.err}</strong>
            </span>
            <span>
              最近往返延遲：<strong className="text-sky-400 font-mono">{stats.lastLatencyMs} ms</strong>
            </span>
            {monitor && <span>最後更新：{monitor.updatedAt}</span>}
          </div>
        </section>

        {/* Workspace Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('params')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
              activeTab === 'params'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
            }`}
          >
            <Sliders className="w-4 h-4" />
            參數調校面板
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('debug')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
              activeTab === 'debug'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
            }`}
          >
            <Wrench className="w-4 h-4" />
            工程讀寫測試 (0x03 / 0x06)
          </button>
        </div>

        {activeTab === 'params' ? (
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
            liveSliderWrite={liveSliderWrite}
            onToggleLiveSliderWrite={setLiveSliderWrite}
            onProfileFeedback={(msg) => {
              setErrorBanner(null);
              setParamFeedback(msg);
            }}
            onProfileError={(msg) => setErrorBanner(msg)}
            onReadAll={handleReadAllParams}
            onWriteRegister={handleWriteParam}
            onWriteBatch={handleWriteBatchParams}
            onFactoryReset={handleFactoryReset}
          />
        ) : (
          /* Manual Read (0x03) & Write (0x06) */
          <div className="grid lg:grid-cols-2 gap-5">
          {/* 0x03 Read */}
          <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
            <h2 className="text-base font-semibold text-white">
              手動讀取測試 (FC 0x03 Read Holding Registers)
            </h2>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">起始位址 (Hex)</label>
                <div className="flex items-center">
                  <span className="px-2 py-2 bg-slate-800 border border-r-0 border-slate-700 rounded-l-lg text-xs text-slate-400 font-mono">
                    0x
                  </span>
                  <input
                    type="text"
                    value={readStartHex}
                    onChange={(e) => setReadStartHex(e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 4))}
                    className="w-20 bg-slate-950 border border-slate-700 rounded-r-lg px-2.5 py-2 text-sm font-mono text-slate-100 uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">數量 (1~125)</label>
                <input
                  type="number"
                  min={1}
                  max={125}
                  value={readQuantity}
                  onChange={(e) => setReadQuantity(Number(e.target.value) || 1)}
                  className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-sm font-mono text-slate-100"
                />
              </div>

              <button
                type="button"
                disabled={!connected}
                onClick={() => void handleManualRead()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                執行讀取
              </button>
            </div>

            {readResult.length > 0 && (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-950 text-slate-400 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-mono">位址</th>
                      <th className="text-left px-3 py-2">參數名稱</th>
                      <th className="text-right px-3 py-2 font-mono">十進位</th>
                      <th className="text-right px-3 py-2 font-mono">Hex</th>
                      <th className="text-left px-3 py-2">換算 / 說明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {readResult.map((row) => {
                      const def = getRegisterDefinition(mode, row.addr);
                      const formatted = formatRegisterValue(def, row.value);
                      return (
                        <tr key={row.addr} className="hover:bg-slate-800/40">
                          <td className="px-3 py-1.5 font-mono text-sky-400 whitespace-nowrap">
                            {row.addr.toString(16).toUpperCase().padStart(4, '0')}H
                          </td>
                          <td className="px-3 py-1.5 text-slate-200 whitespace-nowrap">
                            {def ? def.name : <span className="text-amber-400">超出定義範圍</span>}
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
                              <span className="text-amber-400/90">超出定義範圍</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 0x06 Write */}
          <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
            <h2 className="text-base font-semibold text-white">
              單一暫存器寫入測試 (FC 0x06 Write Single Register)
            </h2>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                常用測試暫存器快捷填入（目前：{mode === 'dual' ? '雙控制器' : '單控制器'}）
              </label>
              <select
                value={selectedPresetIdx}
                onChange={(e) => {
                  const idxStr = e.target.value;
                  setSelectedPresetIdx(idxStr);
                  if (idxStr === '') return;
                  const preset = presets[Number(idxStr)];
                  if (!preset) return;
                  setWriteAddrHex(preset.addr.toString(16).toUpperCase().padStart(4, '0'));
                  setWriteValue(String(preset.sampleValue));
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200"
              >
                <option value="">-- 選擇預設暫存器 --</option>
                {presets.map((p, idx) => (
                  <option key={p.addr} value={String(idx)}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">目標位址 (Hex)</label>
                <div className="flex items-center">
                  <span className="px-2 py-2 bg-slate-800 border border-r-0 border-slate-700 rounded-l-lg text-xs text-slate-400 font-mono">
                    0x
                  </span>
                  <input
                    type="text"
                    value={writeAddrHex}
                    onChange={(e) => {
                      setSelectedPresetIdx('');
                      setWriteAddrHex(e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 4));
                    }}
                    className="w-20 bg-slate-950 border border-slate-700 rounded-r-lg px-2.5 py-2 text-sm font-mono text-slate-100 uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">寫入原始值 (0~65535)</label>
                <input
                  type="number"
                  min={0}
                  max={65535}
                  value={writeValue}
                  onChange={(e) => setWriteValue(e.target.value)}
                  className="w-32 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-sm font-mono text-slate-100"
                />
              </div>

              <button
                type="button"
                disabled={!connected}
                onClick={() => void handleManualWrite()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
              >
                <Send className="w-4 h-4" />
                寫入 (0x06)
              </button>
            </div>

            {/* Target register metadata hint */}
            {Number.isNaN(parsedWriteAddr) ? (
              <div className="px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-400">
                請輸入有效的十六進位暫存器位址（目前模式有效範圍：{validRangeLabel}）。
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
                  <span className="font-semibold text-white">{writeAddrDef.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-medium ${
                      writeAddrDef.access === 'R'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    {writeAddrDef.access === 'R' ? 'R 唯讀' : 'RW 可讀寫'}
                  </span>
                </div>
                <div className="text-slate-300">{writeAddrDef.description}</div>
                {writeAddrDef.access === 'R' && (
                  <div className="text-amber-300 font-medium">
                    注意：此暫存器為唯讀 (R)，送出 0x06 寫入預期會遭控制器拒絕。
                  </div>
                )}
              </div>
            ) : (
              <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                位址 {parsedWriteAddr.toString(16).toUpperCase().padStart(4, '0')}H 超出「
                {mode === 'dual' ? '雙控制器' : '單控制器'}」有效範圍（{validRangeLabel}），寫入將回傳錯誤。
              </div>
            )}

            {writeFeedback && (
              <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
                {writeFeedback}
              </div>
            )}
          </section>
        </div>
        )}

        {/* Raw RS-485 Console */}
        <section className="rounded-xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-400" />
              <h2 className="text-sm font-semibold text-white">
                RS-485 原始封包監看 (TX / RX Hex)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setLogs([])}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清除紀錄
            </button>
          </div>

          <div className="h-52 overflow-y-auto rounded-lg bg-slate-950 border border-slate-800 p-3 font-mono text-xs space-y-1">
            {logs.length === 0 ? (
              <div className="text-slate-600">尚無通訊紀錄。請先點擊「選擇 USB-RS485 並連線」。</div>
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
        </section>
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
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,38rem)] pointer-events-none"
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
              關閉
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
