import { appendCrc16, toHexString, verifyCrc16 } from './crc16';

export type LogDirection = 'TX' | 'RX' | 'INFO' | 'ERR';

export interface ModbusLogEntry {
  id: number;
  timestamp: string;
  direction: LogDirection;
  message: string;
}

export interface SerialConnectOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: ParityType;
}

const MAX_RX_BUFFER_BYTES = 4096;
const MIN_INTER_FRAME_MS = 20;

const MODBUS_EXCEPTION_MESSAGES: Record<number, string> = {
  0x01: '參數值超出範圍、位址無效或不支援的功能碼 (0x01)',
  0x02: '非法資料位址 (Illegal Data Address)',
  0x03: '非法資料值 (Illegal Data Value)',
  0x04: '從機設備故障 (Slave Device Failure)',
  0x06: '從機設備忙碌 (Slave Device Busy)',
};

export class ModbusExceptionError extends Error {
  public readonly functionCode: number;
  public readonly exceptionCode: number;

  constructor(functionCode: number, exceptionCode: number) {
    const desc =
      MODBUS_EXCEPTION_MESSAGES[exceptionCode] ??
      `未知異常碼 0x${exceptionCode.toString(16).toUpperCase()}`;
    super(`Modbus 異常回應 (FC=0x${functionCode.toString(16).toUpperCase()}): ${desc}`);
    this.name = 'ModbusExceptionError';
    this.functionCode = functionCode;
    this.exceptionCode = exceptionCode;
  }
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export interface IModbusClient {
  readonly connected: boolean;
  getPortLabel(): string;
  connect(options: SerialConnectOptions): Promise<void>;
  disconnect(): Promise<void>;
  readHoldingRegisters(
    slaveId: number,
    startAddr: number,
    quantity: number,
    timeoutMs?: number,
    retries?: number
  ): Promise<number[]>;
  writeSingleRegister(
    slaveId: number,
    addr: number,
    value: number,
    timeoutMs?: number
  ): Promise<void>;
}

/**
 * Web Serial API Modbus RTU Master (supports FC 0x03 & FC 0x06).
 * Uses an internal FIFO queue to guarantee half-duplex RS-485 requests never overlap,
 * and a persistent background reader so OS/USB-Serial buffers are drained continuously.
 */
export class WebSerialModbusClient implements IModbusClient {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readLoopPromise: Promise<void> | null = null;
  private isDisconnecting = false;
  private rxBuffer: number[] = [];
  private rxNotify: (() => void) | null = null;
  private rxError: Error | null = null;
  private lastBusActivityAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private logSeq = 0;
  private onLog?: (entry: ModbusLogEntry) => void;

  constructor(onLog?: (entry: ModbusLogEntry) => void) {
    this.onLog = onLog;
  }

  public get connected(): boolean {
    return (
      this.port !== null &&
      !this.isDisconnecting &&
      this.port.readable !== null &&
      this.port.writable !== null
    );
  }

  public getPortLabel(): string {
    if (!this.port) return '未連線';
    const info = this.port.getInfo();
    if (info.usbVendorId !== undefined && info.usbProductId !== undefined) {
      const vid = info.usbVendorId.toString(16).toUpperCase().padStart(4, '0');
      const pid = info.usbProductId.toString(16).toUpperCase().padStart(4, '0');
      return `USB Serial (VID:${vid} PID:${pid})`;
    }
    return 'Serial Port (已授權)';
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

  public async connect(options: SerialConnectOptions): Promise<void> {
    if (!isWebSerialSupported()) {
      throw new Error('目前瀏覽器不支援 Web Serial API，請使用桌面版 Chrome 或 Edge。');
    }

    if (this.port || this.readLoopPromise) {
      await this.disconnect();
    }

    const port = await navigator.serial.requestPort();
    await port.open({
      baudRate: options.baudRate,
      dataBits: options.dataBits ?? 8,
      stopBits: options.stopBits ?? 1,
      parity: options.parity ?? 'none',
    });

    this.isDisconnecting = false;
    this.rxBuffer = [];
    this.rxError = null;
    this.rxNotify = null;
    this.lastBusActivityAt = 0;
    this.port = port;
    this.readLoopPromise = this.runReadLoop(port);

    // Drain any stale OS/USB-Serial RX bytes left over before opening the port
    await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
    if (this.isDisconnecting || this.port !== port) {
      return;
    }

    if (this.rxBuffer.length > 0) {
      this.emitLog(
        'INFO',
        `已清除初始序列埠殘留緩衝 (${this.rxBuffer.length} bytes)`
      );
      this.rxBuffer = [];
    }

    this.emitLog(
      'INFO',
      `已開啟 ${this.getPortLabel()} (${options.baudRate} bps, 8N1)`
    );
  }

  public async disconnect(): Promise<void> {
    const port = this.port;
    const reader = this.reader;
    const readLoopPromise = this.readLoopPromise;

    if (!port && !readLoopPromise) return;

    this.isDisconnecting = true;
    this.port = null;
    this.rxNotify?.();

    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors while disconnecting
      }
    }

    if (readLoopPromise) {
      try {
        await readLoopPromise;
      } catch {
        // Ignore read loop errors during disconnect
      }
      this.readLoopPromise = null;
    }

    this.rxBuffer = [];
    this.rxNotify = null;
    this.rxError = null;
    this.lastBusActivityAt = 0;

    if (port) {
      try {
        await port.close();
        this.emitLog('INFO', '序列埠已斷開連線');
      } catch (err) {
        this.emitLog('ERR', `關閉序列埠時發生錯誤: ${String(err)}`);
      }
    }
  }

  private async runReadLoop(port: SerialPort): Promise<void> {
    if (!port.readable) return;
    const reader = port.readable.getReader();
    this.reader = reader;

    try {
      while (!this.isDisconnecting) {
        const { value, done } = await reader.read();
        if (value && value.length > 0) {
          for (let i = 0; i < value.length; i++) {
            this.rxBuffer.push(value[i]);
          }
          if (this.rxBuffer.length > MAX_RX_BUFFER_BYTES) {
            this.rxBuffer.splice(0, this.rxBuffer.length - MAX_RX_BUFFER_BYTES);
          }
          this.rxNotify?.();
        }
        if (done) {
          if (!this.isDisconnecting) {
            this.rxError = new Error('序列埠讀取串流已關閉');
            this.rxNotify?.();
          }
          break;
        }
      }
    } catch (err) {
      if (!this.isDisconnecting) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.rxError = error;
        this.emitLog('ERR', `序列埠讀取錯誤: ${error.message}`);
        this.rxNotify?.();
      }
    } finally {
      reader.releaseLock();
      if (this.reader === reader) {
        this.reader = null;
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Function Code 0x03: Read Holding Registers
   */
  public readHoldingRegisters(
    slaveId: number,
    startAddr: number,
    quantity: number,
    timeoutMs = 1000,
    retries = 0
  ): Promise<number[]> {
    return this.enqueue(async () => {
      const payload = new Uint8Array([
        slaveId & 0xff,
        0x03,
        (startAddr >>> 8) & 0xff,
        startAddr & 0xff,
        (quantity >>> 8) & 0xff,
        quantity & 0xff,
      ]);
      const request = appendCrc16(payload);
      const expectedLength = 5 + quantity * 2;

      let response: Uint8Array | null = null;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          response = await this.transceive(request, slaveId, 0x03, expectedLength, timeoutMs);
          break;
        } catch (err) {
          if (
            err instanceof ModbusExceptionError ||
            attempt >= retries ||
            !this.connected
          ) {
            throw err;
          }
          this.emitLog(
            'INFO',
            `通訊逾時或雜訊，自動重試 (${attempt + 1}/${retries})`
          );
          await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
        }
      }

      if (!response) {
        throw new Error('讀取失敗');
      }

      const byteCount = response[2];
      if (byteCount !== quantity * 2) {
        throw new Error(`回傳位元組數不符：預期 ${quantity * 2}，實際 ${byteCount}`);
      }

      const registers: number[] = [];
      for (let i = 0; i < quantity; i++) {
        const hi = response[3 + i * 2];
        const lo = response[3 + i * 2 + 1];
        registers.push((hi << 8) | lo);
      }
      return registers;
    });
  }

  /**
   * Function Code 0x06: Write Single Register
   */
  public writeSingleRegister(
    slaveId: number,
    addr: number,
    value: number,
    timeoutMs = 1000
  ): Promise<void> {
    return this.enqueue(async () => {
      const payload = new Uint8Array([
        slaveId & 0xff,
        0x06,
        (addr >>> 8) & 0xff,
        addr & 0xff,
        (value >>> 8) & 0xff,
        value & 0xff,
      ]);
      const request = appendCrc16(payload);
      const response = await this.transceive(request, slaveId, 0x06, 8, timeoutMs);

      const echoedAddr = (response[2] << 8) | response[3];
      const echoedVal = (response[4] << 8) | response[5];
      if (echoedAddr !== (addr & 0xffff) || echoedVal !== (value & 0xffff)) {
        throw new Error(
          `寫入回應不一致 (addr=0x${echoedAddr.toString(16)}, val=${echoedVal})`
        );
      }
    });
  }

  private async transceive(
    request: Uint8Array,
    slaveId: number,
    functionCode: number,
    expectedLength: number,
    timeoutMs: number
  ): Promise<Uint8Array> {
    if (!this.port || !this.port.writable || !this.port.readable || this.isDisconnecting) {
      throw new Error('尚未連接序列埠');
    }

    if (this.rxError) {
      throw this.rxError;
    }

    const elapsed = Date.now() - this.lastBusActivityAt;
    if (this.lastBusActivityAt > 0 && elapsed < MIN_INTER_FRAME_MS) {
      await new Promise<void>((resolve) =>
        window.setTimeout(resolve, MIN_INTER_FRAME_MS - elapsed)
      );
      if (!this.port || !this.port.writable || !this.port.readable || this.isDisconnecting) {
        throw new Error('尚未連接序列埠');
      }
    }

    if (this.rxBuffer.length > 0) {
      this.emitLog('INFO', `已清除殘留 RX 緩衝區 (${this.rxBuffer.length} bytes)`);
      this.rxBuffer = [];
    }

    let response: Uint8Array;
    try {
      // Write request
      const writer = this.port.writable.getWriter();
      try {
        this.emitLog('TX', toHexString(request));
        await writer.write(request);
      } finally {
        writer.releaseLock();
      }

      // Read response with sliding-window CRC framing & timeout
      response = await this.readFrame(slaveId, functionCode, expectedLength, timeoutMs);
      this.emitLog('RX', toHexString(response));
    } finally {
      this.lastBusActivityAt = Date.now();
    }

    if (!verifyCrc16(response)) {
      throw new Error(`CRC 校驗失敗: ${toHexString(response)}`);
    }

    if (response[0] !== (slaveId & 0xff)) {
      throw new Error(`Slave ID 不符：預期 ${slaveId}，收到 ${response[0]}`);
    }

    if (response[1] === (functionCode | 0x80)) {
      throw new ModbusExceptionError(functionCode, response[2]);
    }

    if (response[1] !== functionCode) {
      throw new Error(
        `功能碼不符：預期 0x${functionCode.toString(16)}，收到 0x${response[1].toString(16)}`
      );
    }

    return response;
  }

  private tryExtractValidFrame(
    slaveId: number,
    functionCode: number,
    expectedLength: number
  ): Uint8Array | null {
    const targetSlave = slaveId & 0xff;
    const exceptionFc = functionCode | 0x80;

    for (let i = 0; i < this.rxBuffer.length; i++) {
      if (this.rxBuffer[i] !== targetSlave) {
        continue;
      }

      if (i + 5 <= this.rxBuffer.length && this.rxBuffer[i + 1] === exceptionFc) {
        const candidate = new Uint8Array(this.rxBuffer.slice(i, i + 5));
        if (verifyCrc16(candidate)) {
          this.rxBuffer.splice(0, i + 5);
          return candidate;
        }
      }

      if (i + expectedLength <= this.rxBuffer.length && this.rxBuffer[i + 1] === functionCode) {
        const candidate = new Uint8Array(this.rxBuffer.slice(i, i + expectedLength));
        if (verifyCrc16(candidate)) {
          this.rxBuffer.splice(0, i + expectedLength);
          return candidate;
        }
      }
    }

    return null;
  }

  private readFrame(
    slaveId: number,
    functionCode: number,
    expectedLength: number,
    timeoutMs: number
  ): Promise<Uint8Array> {
    const immediate = this.tryExtractValidFrame(slaveId, functionCode, expectedLength);
    if (immediate) {
      return Promise.resolve(immediate);
    }
    if (this.rxError) {
      return Promise.reject(this.rxError);
    }
    if (this.isDisconnecting) {
      return Promise.reject(new Error('序列埠已斷開連線'));
    }

    return new Promise<Uint8Array>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        window.clearTimeout(timer);
        if (this.rxNotify === onUpdate) {
          this.rxNotify = null;
        }
      };

      const onUpdate = () => {
        if (settled) return;

        const frame = this.tryExtractValidFrame(slaveId, functionCode, expectedLength);
        if (frame) {
          settled = true;
          cleanup();
          resolve(frame);
          return;
        }

        if (this.rxError) {
          settled = true;
          cleanup();
          reject(this.rxError);
          return;
        }

        if (this.isDisconnecting) {
          settled = true;
          cleanup();
          reject(new Error('序列埠已斷開連線'));
        }
      };

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();

        if (this.rxBuffer.length > 0) {
          const raw = new Uint8Array(this.rxBuffer);
          this.rxBuffer = [];
          const hex = toHexString(raw);
          this.emitLog('RX', hex);
          reject(
            new Error(`CRC 校驗失敗（請確認鮑率、設備位址或 RS-485 接線）: ${hex}`)
          );
        } else {
          reject(new Error(`通訊逾時 (${timeoutMs}ms)`));
        }
      }, timeoutMs);

      this.rxNotify = onUpdate;
      onUpdate();
    });
  }
}
