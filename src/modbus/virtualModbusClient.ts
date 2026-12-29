import { appendCrc16, toHexString } from './crc16';
import {
  type IModbusClient,
  type LogDirection,
  ModbusExceptionError,
  type ModbusLogEntry,
  type SerialConnectOptions,
} from './modbusRtuClient';
import { type ControllerMode, getRegisterDefinition } from './registers';

export type DemoWaveformMode = 'manual' | 'sine' | 'step';
export type DemoFaultMode = 'none' | 'coilShort' | 'signalOverload';

export interface DemoWiringState {
  /** USB-RS485 adapter plugged into PC USB port */
  usbAdapter: boolean;
  /** Amplifier power (1=GND, 2=V+) */
  power: boolean;
  /** RS-485 bus wiring (10=+, 11=-) */
  rs485: boolean;
  /** Dual: Coil A (3/4 terminals) */
  coilA: boolean;
  /** Dual: Coil B (5/6 terminals) */
  coilB: boolean;
  /** Dual: Control Signal 1 (7=Signal1, 1=GND) */
  signal1: boolean;
  /** Dual: Control Signal 2 (8=Signal2, 1=GND) */
  signal2: boolean;
  /** Single: Coil (3/4 terminals) */
  coil: boolean;
  /** Single: Voltage Signal (5=V, 6=GND) */
  voltageSignal: boolean;
  /** Single: Current Signal (7=I, 6=GND) */
  currentSignal: boolean;
}

export interface DemoSimConfig {
  mode: ControllerMode;
  wiring: DemoWiringState;
  analogInput1Percent: number;
  analogInput2Percent: number;
  waveform: DemoWaveformMode;
  faultA: DemoFaultMode;
  faultB: DemoFaultMode;
  rs485Reversed: boolean;
}

export function createDefaultDemoWiring(allConnected = true): DemoWiringState {
  return {
    usbAdapter: allConnected,
    power: allConnected,
    rs485: allConnected,
    coilA: allConnected,
    coilB: allConnected,
    signal1: allConnected,
    signal2: allConnected,
    coil: allConnected,
    voltageSignal: allConnected,
    currentSignal: allConnected,
  };
}

export function createDefaultDemoSimConfig(mode: ControllerMode): DemoSimConfig {
  return {
    mode,
    wiring: createDefaultDemoWiring(true),
    analogInput1Percent: 50,
    analogInput2Percent: 35,
    waveform: 'manual',
    faultA: 'none',
    faultB: 'none',
    rs485Reversed: false,
  };
}

function createDefaultDualRegisters(): number[] {
  const regs = new Array<number>(40).fill(0);
  // System & Comm (0x0006 ~ 0x000D)
  regs[0x0006] = 0; // Signal 1: 0~10V
  regs[0x0007] = 0; // Signal 2: 0~10V
  regs[0x0008] = 0; // Panel display: A current
  regs[0x0009] = 0; // RS485 control (1)
  regs[0x000a] = 0; // RS485 control (2)
  regs[0x000b] = 1; // Slave ID
  regs[0x000c] = 2; // Baud: 19200
  regs[0x000d] = 0; // Factory reset

  // Channel A (0x000E ~ 0x0017)
  regs[0x000e] = 0; // Input: Signal 1
  regs[0x000f] = 0; // Feedback: off
  regs[0x0010] = 150; // Max current: 1.50 A
  regs[0x0011] = 30; // Min current: 0.30 A
  regs[0x0012] = 10; // Ramp up: 1.0 s
  regs[0x0013] = 10; // Ramp down: 1.0 s
  regs[0x0014] = 2; // Deadband: 2 %
  regs[0x0015] = 35; // PWM freq: 350 Hz
  regs[0x0016] = 25; // Dither freq: 250 Hz
  regs[0x0017] = 10; // Dither amp: 10 %

  // Channel B (0x0018 ~ 0x0021)
  regs[0x0018] = 2; // Input: Signal 2
  regs[0x0019] = 0; // Feedback: off
  regs[0x001a] = 150; // Max current: 1.50 A
  regs[0x001b] = 30; // Min current: 0.30 A
  regs[0x001c] = 10; // Ramp up: 1.0 s
  regs[0x001d] = 10; // Ramp down: 1.0 s
  regs[0x001e] = 2; // Deadband: 2 %
  regs[0x001f] = 35; // PWM freq: 350 Hz
  regs[0x0020] = 25; // Dither freq: 250 Hz
  regs[0x0021] = 10; // Dither amp: 10 %

  // PID (0x0022 ~ 0x0027)
  regs[0x0022] = 100;
  regs[0x0023] = 50;
  regs[0x0024] = 0;
  regs[0x0025] = 100;
  regs[0x0026] = 50;
  regs[0x0027] = 0;
  return regs;
}

function createDefaultSingleRegisters(): number[] {
  const regs = new Array<number>(14).fill(0);
  regs[0x0003] = 0; // Input: 0~10V
  regs[0x0004] = 0; // Enable mode: off
  regs[0x0005] = 0; // Panel display: current
  regs[0x0006] = 0; // RS485 control
  regs[0x0007] = 0; // Factory reset
  regs[0x0008] = 150; // Max current: 1.50 A
  regs[0x0009] = 30; // Min current: 0.30 A
  regs[0x000a] = 10; // Ramp up: 1.0 s
  regs[0x000b] = 10; // Ramp down: 1.0 s
  regs[0x000c] = 25; // Dither freq: 250 Hz
  regs[0x000d] = 2; // Deadband: 2 %
  return regs;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

const STEP_WAVE_1 = [0, 25, 50, 75, 100, 50] as const;
const STEP_WAVE_2 = [20, 80, 40, 100, 0, 60] as const;

/**
 * In-memory Modbus RTU virtual amplifier & load simulator.
 * Implements IModbusClient so all UI, polling, curve charts, and packet logs
 * operate identically to a real USB-RS485 connection without hardware.
 */
export class VirtualModbusClient implements IModbusClient {
  private _connected = false;
  private config: DemoSimConfig;
  private dualRegs: number[] = createDefaultDualRegisters();
  private singleRegs: number[] = createDefaultSingleRegisters();
  private activeSlaveId = 1;
  private currentFloatA = 0;
  private currentFloatB = 0;
  private currentFloatSingle = 0;
  private latchedShortA = false;
  private latchedShortB = false;
  private latchedShortSingle = false;
  private lastPhysicsAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private logSeq = 0;
  private onLog?: (entry: ModbusLogEntry) => void;
  private onUnexpectedDisconnect?: () => void;

  constructor(
    onLog?: (entry: ModbusLogEntry) => void,
    onUnexpectedDisconnect?: () => void,
    initialMode: ControllerMode = 'dual'
  ) {
    this.onLog = onLog;
    this.onUnexpectedDisconnect = onUnexpectedDisconnect;
    this.config = createDefaultDemoSimConfig(initialMode);
  }

  public get connected(): boolean {
    return this._connected && this.config.wiring.usbAdapter;
  }

  public getPortLabel(): string {
    return 'Demo 虛擬控制器 (USB-RS485)';
  }

  private emitLog(direction: LogDirection, message: string): void {
    if (!this.onLog) return;
    const now = new Date();
    const timestamp =
      now.toTimeString().slice(0, 8) +
      '.' +
      now.getMilliseconds().toString().padStart(3, '0');
    this.onLog({
      id: ++this.logSeq,
      timestamp,
      direction,
      message,
    });
  }

  public getLatchedShorts(): { a: boolean; b: boolean; single: boolean } {
    return {
      a: this.latchedShortA,
      b: this.latchedShortB,
      single: this.latchedShortSingle,
    };
  }

  public resetDevice(): void {
    this.dualRegs = createDefaultDualRegisters();
    this.singleRegs = createDefaultSingleRegisters();
    this.activeSlaveId = 1;
    this.currentFloatA = 0;
    this.currentFloatB = 0;
    this.currentFloatSingle = 0;
    this.latchedShortA = false;
    this.latchedShortB = false;
    this.latchedShortSingle = false;
    this.lastPhysicsAt = Date.now();
    this.emitLog('INFO', '虛擬控制器已重置為出廠預設值 (Slave ID = 1)');
  }

  public updateConfig(nextConfig: DemoSimConfig): void {
    const prevUsb = this.config.wiring.usbAdapter;
    const prevPower = this.config.wiring.power;
    this.config = {
      ...nextConfig,
      wiring: { ...nextConfig.wiring },
    };

    if (this._connected && prevUsb && !nextConfig.wiring.usbAdapter) {
      this._connected = false;
      this.emitLog('ERR', 'USB-RS485 轉接器已拔除，序列埠讀取串流已關閉');
      this.onUnexpectedDisconnect?.();
    }

    if (prevPower !== nextConfig.wiring.power) {
      this.latchedShortA = false;
      this.latchedShortB = false;
      this.latchedShortSingle = false;
    }

    if (!prevPower && nextConfig.wiring.power) {
      if (this.config.mode === 'dual') {
        this.activeSlaveId = clamp(this.dualRegs[0x000b] || 1, 1, 247);
      } else {
        this.activeSlaveId = 1;
      }
      this.currentFloatA = 0;
      this.currentFloatB = 0;
      this.currentFloatSingle = 0;
      this.lastPhysicsAt = Date.now();
    }

    if (nextConfig.wiring.power) {
      if (nextConfig.mode === 'dual') {
        if (nextConfig.faultA === 'coilShort' && nextConfig.wiring.coilA) {
          this.latchedShortA = true;
        }
        if (
          this.dualRegs[0x0018] !== 0 &&
          nextConfig.faultB === 'coilShort' &&
          nextConfig.wiring.coilB
        ) {
          this.latchedShortB = true;
        }
      } else if (nextConfig.faultA === 'coilShort' && nextConfig.wiring.coil) {
        this.latchedShortSingle = true;
      }
    }
  }

  public async connect(options: SerialConnectOptions): Promise<void> {
    if (!this.config.wiring.usbAdapter) {
      throw new Error(
        '找不到 USB-RS485 轉接器，請先在虛擬接線清單勾選「USB-RS485 插上電腦 USB 孔」。'
      );
    }
    this._connected = true;
    this.lastPhysicsAt = Date.now();
    this.emitLog(
      'INFO',
      `已開啟 Demo 虛擬序列埠 (${options.baudRate} bps, 8N1)`
    );
  }

  public async disconnect(): Promise<void> {
    if (!this._connected) return;
    this._connected = false;
    this.emitLog('INFO', 'Demo 虛擬序列埠已斷開連線');
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private getActiveRegs(): number[] {
    return this.config.mode === 'dual' ? this.dualRegs : this.singleRegs;
  }

  private getEffectiveAnalogs(nowMs: number): { a1: number; a2: number } {
    if (this.config.waveform === 'sine') {
      const t = nowMs / 1000;
      const periodSec = 10;
      const phase = (2 * Math.PI * t) / periodSec;
      return {
        a1: clamp(Math.round(50 + 45 * Math.sin(phase)), 0, 100),
        a2: clamp(Math.round(50 + 45 * Math.sin(phase + Math.PI / 2)), 0, 100),
      };
    }
    if (this.config.waveform === 'step') {
      const idx = Math.floor(nowMs / 2500) % STEP_WAVE_1.length;
      return {
        a1: STEP_WAVE_1[idx],
        a2: STEP_WAVE_2[idx],
      };
    }
    return {
      a1: clamp(this.config.analogInput1Percent, 0, 100),
      a2: clamp(this.config.analogInput2Percent, 0, 100),
    };
  }

  private advanceChannelPhysics(
    dt: number,
    prevCurrentFloat: number,
    params: {
      enabled: boolean;
      coilWired: boolean;
      is4to20mA: boolean;
      signalWired: boolean;
      rawSignalPercent: number;
      fault: DemoFaultMode;
      latchedShort: boolean;
      maxCurrentRaw: number;
      minCurrentRaw: number;
      rampUpRaw: number;
      rampDownRaw: number;
      deadbandPct: number;
    }
  ): {
    nextCurrentFloat: number;
    currentReg: number;
    signalReg: number;
    statusReg: number;
  } {
    if (!params.enabled) {
      return {
        nextCurrentFloat: 0,
        currentReg: 0,
        signalReg: 0,
        statusReg: 0,
      };
    }

    let statusReg = 0;
    let effectiveSignal = params.signalWired
      ? clamp(params.rawSignalPercent, 0, 100)
      : 0;

    if (params.latchedShort || (params.fault === 'coilShort' && params.coilWired)) {
      statusReg = 4;
    } else if (!params.coilWired) {
      statusReg = 3;
    } else if (params.is4to20mA && !params.signalWired) {
      statusReg = 1;
      effectiveSignal = 0;
    } else if (
      params.is4to20mA &&
      params.signalWired &&
      params.fault === 'signalOverload'
    ) {
      statusReg = 2;
      effectiveSignal = 100;
    }

    let targetCurrent = 0;
    if (statusReg === 0 && effectiveSignal > params.deadbandPct) {
      const span = Math.max(1, 100 - params.deadbandPct);
      const ratio = clamp((effectiveSignal - params.deadbandPct) / span, 0, 1);
      targetCurrent =
        params.minCurrentRaw +
        ratio * Math.max(0, params.maxCurrentRaw - params.minCurrentRaw);
    }

    let nextCurrentFloat = prevCurrentFloat;
    const rampScale = Math.max(20, params.maxCurrentRaw);
    if (targetCurrent > prevCurrentFloat) {
      const rampUpSec = Math.max(0.1, params.rampUpRaw * 0.1);
      const maxDelta = (rampScale / rampUpSec) * dt;
      nextCurrentFloat = Math.min(targetCurrent, prevCurrentFloat + maxDelta);
    } else if (targetCurrent < prevCurrentFloat) {
      const rampDownSec = Math.max(0.1, params.rampDownRaw * 0.1);
      const maxDelta = (rampScale / rampDownSec) * dt;
      nextCurrentFloat = Math.max(targetCurrent, prevCurrentFloat - maxDelta);
    }

    if (statusReg !== 0) {
      nextCurrentFloat = 0;
    }

    let currentReg = Math.round(nextCurrentFloat);
    if (nextCurrentFloat > 0.5 && statusReg === 0) {
      const jitter = Math.random() < 0.35 ? (Math.random() < 0.5 ? -1 : 1) : 0;
      currentReg = clamp(currentReg + jitter, 0, Math.max(params.maxCurrentRaw, 300));
    }

    return {
      nextCurrentFloat,
      currentReg,
      signalReg: Math.round(effectiveSignal * 10),
      statusReg,
    };
  }

  private stepPhysics(nowMs: number): void {
    if (!this.config.wiring.power) {
      return;
    }

    const dt =
      this.lastPhysicsAt > 0
        ? clamp((nowMs - this.lastPhysicsAt) / 1000, 0.01, 2.0)
        : 0.5;
    this.lastPhysicsAt = nowMs;

    const { a1, a2 } = this.getEffectiveAnalogs(nowMs);
    const { wiring } = this.config;

    if (this.config.mode === 'dual') {
      const regs = this.dualRegs;

      // Channel A
      if (this.config.faultA === 'coilShort' && wiring.coilA) {
        this.latchedShortA = true;
      }
      const inputASel = regs[0x000e];
      const sig1Type = regs[0x0006];
      const isA4to20 = inputASel === 0 && sig1Type === 2;
      const aSignalWired = inputASel === 0 ? wiring.signal1 : true;
      const aRawSignal = inputASel === 0 ? a1 : regs[0x0009];
      const resA = this.advanceChannelPhysics(dt, this.currentFloatA, {
        enabled: true,
        coilWired: wiring.coilA,
        is4to20mA: isA4to20,
        signalWired: aSignalWired,
        rawSignalPercent: aRawSignal,
        fault: this.config.faultA,
        latchedShort: this.latchedShortA,
        maxCurrentRaw: regs[0x0010],
        minCurrentRaw: regs[0x0011],
        rampUpRaw: regs[0x0012],
        rampDownRaw: regs[0x0013],
        deadbandPct: regs[0x0014],
      });
      this.currentFloatA = resA.nextCurrentFloat;
      regs[0x0000] = resA.currentReg;
      regs[0x0001] = resA.signalReg;
      regs[0x0002] = resA.statusReg;

      // Channel B
      const inputBSel = regs[0x0018];
      const sig2Type = regs[0x0007];
      let bEnabled = true;
      let bIs4to20 = false;
      let bSignalWired = true;
      let bRawSignal = 0;

      switch (inputBSel) {
        case 0:
          bEnabled = false;
          break;
        case 1:
          bIs4to20 = sig1Type === 2;
          bSignalWired = wiring.signal1;
          bRawSignal = a1;
          break;
        case 2:
          bIs4to20 = sig2Type === 2;
          bSignalWired = wiring.signal2;
          bRawSignal = a2;
          break;
        case 3:
          bRawSignal = regs[0x0009];
          break;
        case 4:
          bRawSignal = regs[0x000a];
          break;
        default:
          bEnabled = false;
          break;
      }

      if (bEnabled && this.config.faultB === 'coilShort' && wiring.coilB) {
        this.latchedShortB = true;
      }

      const resB = this.advanceChannelPhysics(dt, this.currentFloatB, {
        enabled: bEnabled,
        coilWired: wiring.coilB,
        is4to20mA: bIs4to20,
        signalWired: bSignalWired,
        rawSignalPercent: bRawSignal,
        fault: this.config.faultB,
        latchedShort: this.latchedShortB,
        maxCurrentRaw: regs[0x001a],
        minCurrentRaw: regs[0x001b],
        rampUpRaw: regs[0x001c],
        rampDownRaw: regs[0x001d],
        deadbandPct: regs[0x001e],
      });
      this.currentFloatB = resB.nextCurrentFloat;
      regs[0x0003] = resB.currentReg;
      regs[0x0004] = resB.signalReg;
      regs[0x0005] = resB.statusReg;
    } else {
      const regs = this.singleRegs;
      if (this.config.faultA === 'coilShort' && wiring.coil) {
        this.latchedShortSingle = true;
      }
      const inputSel = regs[0x0003];
      let is4to20 = false;
      let signalWired = true;
      let rawSignal = 0;

      if (inputSel === 0 || inputSel === 1) {
        signalWired = wiring.voltageSignal;
        rawSignal = a1;
      } else if (inputSel === 2) {
        is4to20 = true;
        signalWired = wiring.currentSignal;
        rawSignal = a1;
      } else if (inputSel === 3) {
        rawSignal = regs[0x0006];
      } else {
        rawSignal = a1;
      }

      const resS = this.advanceChannelPhysics(dt, this.currentFloatSingle, {
        enabled: true,
        coilWired: wiring.coil,
        is4to20mA: is4to20,
        signalWired,
        rawSignalPercent: rawSignal,
        fault: this.config.faultA,
        latchedShort: this.latchedShortSingle,
        maxCurrentRaw: regs[0x0008],
        minCurrentRaw: regs[0x0009],
        rampUpRaw: regs[0x000a],
        rampDownRaw: regs[0x000b],
        deadbandPct: regs[0x000d],
      });
      this.currentFloatSingle = resS.nextCurrentFloat;
      regs[0x0000] = resS.currentReg;
      regs[0x0001] = resS.signalReg;
      regs[0x0002] = resS.statusReg;
    }
  }

  private createException(
    slaveId: number,
    fc: number,
    exceptionCode: number
  ): ModbusExceptionError {
    const exFrame = appendCrc16(
      new Uint8Array([slaveId & 0xff, (fc | 0x80) & 0xff, exceptionCode & 0xff])
    );
    this.emitLog('RX', toHexString(exFrame));
    return new ModbusExceptionError(fc, exceptionCode);
  }

  private async simulateNoResponse(
    request: Uint8Array,
    timeoutMs: number
  ): Promise<never> {
    this.emitLog('TX', toHexString(request));
    await sleep(Math.min(timeoutMs, 320));
    throw new Error(`通訊逾時 (${timeoutMs}ms)`);
  }

  private async simulateReversedBus(request: Uint8Array): Promise<never> {
    this.emitLog('TX', toHexString(request));
    await sleep(25);
    const garbled = new Uint8Array([0xff, 0x7e, 0xaa, 0x00, 0x55]);
    const hex = toHexString(garbled);
    this.emitLog('RX', hex);
    throw new Error(`CRC 校驗失敗（請確認鮑率、設備位址或 RS-485 接線）: ${hex}`);
  }

  public readHoldingRegisters(
    slaveId: number,
    startAddr: number,
    quantity: number,
    timeoutMs = 1000,
    retries = 0
  ): Promise<number[]> {
    return this.enqueue(async () => {
      if (!this.connected) {
        throw new Error('尚未連接序列埠');
      }

      const payload = new Uint8Array([
        slaveId & 0xff,
        0x03,
        (startAddr >>> 8) & 0xff,
        startAddr & 0xff,
        (quantity >>> 8) & 0xff,
        quantity & 0xff,
      ]);
      const request = appendCrc16(payload);

      for (let attempt = 0; attempt <= retries; attempt++) {
        if (!this.connected) {
          throw new Error('尚未連接序列埠');
        }

        if (
          !this.config.wiring.power ||
          !this.config.wiring.rs485 ||
          slaveId !== this.activeSlaveId
        ) {
          try {
            await this.simulateNoResponse(request, timeoutMs);
          } catch (err) {
            if (attempt >= retries || !this.connected) {
              throw err;
            }
            this.emitLog(
              'INFO',
              `通訊逾時或雜訊，自動重試 (${attempt + 1}/${retries})`
            );
            await sleep(30);
            continue;
          }
        }

        if (this.config.rs485Reversed) {
          try {
            await this.simulateReversedBus(request);
          } catch (err) {
            if (attempt >= retries || !this.connected) {
              throw err;
            }
            this.emitLog(
              'INFO',
              `通訊逾時或雜訊，自動重試 (${attempt + 1}/${retries})`
            );
            await sleep(30);
            continue;
          }
        }

        this.emitLog('TX', toHexString(request));
        await sleep(12 + Math.floor(Math.random() * 13));

        const regs = this.getActiveRegs();
        const maxAddr = regs.length - 1;
        if (quantity < 1 || startAddr < 0 || startAddr + quantity - 1 > maxAddr) {
          throw this.createException(slaveId, 0x03, 0x02);
        }

        this.stepPhysics(Date.now());

        const slice = regs.slice(startAddr, startAddr + quantity);
        const respPayload = new Uint8Array(3 + quantity * 2);
        respPayload[0] = slaveId & 0xff;
        respPayload[1] = 0x03;
        respPayload[2] = (quantity * 2) & 0xff;
        slice.forEach((val, idx) => {
          respPayload[3 + idx * 2] = (val >>> 8) & 0xff;
          respPayload[3 + idx * 2 + 1] = val & 0xff;
        });
        const response = appendCrc16(respPayload);
        this.emitLog('RX', toHexString(response));
        return slice;
      }

      throw new Error('讀取失敗');
    });
  }

  public writeSingleRegister(
    slaveId: number,
    addr: number,
    value: number,
    timeoutMs = 1000
  ): Promise<void> {
    return this.enqueue(async () => {
      if (!this.connected) {
        throw new Error('尚未連接序列埠');
      }

      const payload = new Uint8Array([
        slaveId & 0xff,
        0x06,
        (addr >>> 8) & 0xff,
        addr & 0xff,
        (value >>> 8) & 0xff,
        value & 0xff,
      ]);
      const request = appendCrc16(payload);

      if (
        !this.config.wiring.power ||
        !this.config.wiring.rs485 ||
        slaveId !== this.activeSlaveId
      ) {
        await this.simulateNoResponse(request, timeoutMs);
      }

      if (this.config.rs485Reversed) {
        await this.simulateReversedBus(request);
      }

      this.emitLog('TX', toHexString(request));
      await sleep(12 + Math.floor(Math.random() * 13));

      const def = getRegisterDefinition(this.config.mode, addr);
      if (!def) {
        throw this.createException(slaveId, 0x06, 0x02);
      }
      if (def.access !== 'RW') {
        throw this.createException(slaveId, 0x06, 0x01);
      }
      if (def.min !== undefined && value < def.min) {
        throw this.createException(slaveId, 0x06, 0x01);
      }
      if (def.max !== undefined && value > def.max) {
        throw this.createException(slaveId, 0x06, 0x01);
      }
      if (def.isFactoryReset && value !== (def.factoryResetValue ?? 5)) {
        throw this.createException(slaveId, 0x06, 0x01);
      }

      const regs = this.getActiveRegs();
      const currentPairs =
        this.config.mode === 'dual'
          ? [
              { maxAddr: 0x0010, minAddr: 0x0011 },
              { maxAddr: 0x001a, minAddr: 0x001b },
            ]
          : [{ maxAddr: 0x0008, minAddr: 0x0009 }];

      for (const pair of currentPairs) {
        if (addr === pair.maxAddr && value < regs[pair.minAddr] + 10) {
          throw this.createException(slaveId, 0x06, 0x01);
        }
        if (addr === pair.minAddr && regs[pair.maxAddr] < value + 10) {
          throw this.createException(slaveId, 0x06, 0x01);
        }
      }

      if (def.isFactoryReset && value === (def.factoryResetValue ?? 5)) {
        if (this.config.mode === 'dual') {
          this.dualRegs = createDefaultDualRegisters();
          this.currentFloatA = 0;
          this.currentFloatB = 0;
        } else {
          this.singleRegs = createDefaultSingleRegisters();
          this.currentFloatSingle = 0;
        }
      } else {
        regs[addr] = value & 0xffff;
      }

      const echo = appendCrc16(payload);
      this.emitLog('RX', toHexString(echo));
    });
  }
}
