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

const MODBUS_EXCEPTION_MESSAGES: Record<number, string> = {
  0x01: '非法功能碼 (Illegal Function)',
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

/**
 * Web Serial API Modbus RTU Master (supports FC 0x03 & FC 0x06).
 * Uses an internal FIFO queue to guarantee half-duplex RS-485 requests never overlap.
 */
export class WebSerialModbusClient {
  private port: SerialPort | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private logSeq = 0;
  private onLog?: (entry: ModbusLogEntry) => void;

  constructor(onLog?: (entry: ModbusLogEntry) => void) {
    this.onLog = onLog;
  }

  public get connected(): boolean {
    return this.port !== null && this.port.readable !== null && this.port.writable !== null;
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

    if (this.port) {
      await this.disconnect();
    }

    const port = await navigator.serial.requestPort();
    await port.open({
      baudRate: options.baudRate,
      dataBits: options.dataBits ?? 8,
      stopBits: options.stopBits ?? 1,
      parity: options.parity ?? 'none',
    });

    this.port = port;
    this.emitLog(
      'INFO',
      `已開啟 ${this.getPortLabel()} (${options.baudRate} bps, 8N1)`
    );
  }

  public async disconnect(): Promise<void> {
    const port = this.port;
    this.port = null;
    if (!port) return;

    try {
      await port.close();
      this.emitLog('INFO', '序列埠已斷開連線');
    } catch (err) {
      this.emitLog('ERR', `關閉序列埠時發生錯誤: ${String(err)}`);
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
    timeoutMs = 1000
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
      const response = await this.transceive(request, slaveId, 0x03, expectedLength, timeoutMs);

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
    if (!this.port || !this.port.writable || !this.port.readable) {
      throw new Error('尚未連接序列埠');
    }

    // Write request
    const writer = this.port.writable.getWriter();
    try {
      this.emitLog('TX', toHexString(request));
      await writer.write(request);
    } finally {
      writer.releaseLock();
    }

    // Read response with timeout & expected-length framing
    const response = await this.readFrame(slaveId, functionCode, expectedLength, timeoutMs);
    this.emitLog('RX', toHexString(response));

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

  private async readFrame(
    slaveId: number,
    functionCode: number,
    expectedLength: number,
    timeoutMs: number
  ): Promise<Uint8Array> {
    if (!this.port?.readable) {
      throw new Error('序列埠不可讀');
    }

    const reader = this.port.readable.getReader();
    const buffer: number[] = [];
    let timedOut = false;

    const timer = window.setTimeout(() => {
      timedOut = true;
      void reader.cancel();
    }, timeoutMs);

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (value && value.length > 0) {
          for (let i = 0; i < value.length; i++) {
            buffer.push(value[i]);
          }

          // Check for 5-byte Modbus exception frame first
          if (
            buffer.length >= 5 &&
            buffer[0] === (slaveId & 0xff) &&
            buffer[1] === (functionCode | 0x80)
          ) {
            const candidate = new Uint8Array(buffer.slice(0, 5));
            if (verifyCrc16(candidate)) {
              return candidate;
            }
          }

          // Check for normal expected length frame
          if (buffer.length >= expectedLength) {
            return new Uint8Array(buffer.slice(0, expectedLength));
          }
        }

        if (done) {
          break;
        }
      }
    } finally {
      window.clearTimeout(timer);
      reader.releaseLock();
    }

    if (timedOut) {
      const partial = buffer.length > 0 ? ` (已收到 ${buffer.length} bytes: ${toHexString(new Uint8Array(buffer))})` : '';
      throw new Error(`通訊逾時 (${timeoutMs}ms)${partial}`);
    }

    throw new Error(`序列埠提前關閉 (僅收到 ${buffer.length}/${expectedLength} bytes)`);
  }
}
