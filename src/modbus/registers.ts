export type ControllerMode = 'dual' | 'single';

export const BAUD_RATES = [4800, 9600, 19200, 38400, 57600] as const;

export const DUAL_STATUS_MAP: Record<number, { label: string; isError: boolean }> = {
  0: { label: '正常', isError: false },
  1: { label: '4~20mA信號開路', isError: true },
  2: { label: '4~20mA信號過載', isError: true },
  3: { label: '線圈開路', isError: true },
  4: { label: '線圈短路', isError: true },
};

export const SINGLE_STATUS_MAP: Record<number, { label: string; isError: boolean }> = {
  0: { label: '正常', isError: false },
  1: { label: '信號斷線', isError: true },
  2: { label: '過載', isError: true },
  3: { label: '線圈開路', isError: true },
  4: { label: '線圈短路', isError: true },
};

export interface MonitorSnapshot {
  currentAMa: number;
  signalAPercent: number;
  statusA: number;
  currentBMa?: number;
  signalBPercent?: number;
  statusB?: number;
  rawRegisters: number[];
  updatedAt: string;
}

export function parseMonitorRegisters(
  mode: ControllerMode,
  registers: number[]
): MonitorSnapshot {
  const now = new Date();
  const updatedAt =
    now.toTimeString().slice(0, 8) +
    '.' +
    now.getMilliseconds().toString().padStart(3, '0');

  if (mode === 'dual') {
    return {
      currentAMa: (registers[0] ?? 0) * 10,
      signalAPercent: (registers[1] ?? 0) / 10,
      statusA: registers[2] ?? 0,
      currentBMa: (registers[3] ?? 0) * 10,
      signalBPercent: (registers[4] ?? 0) / 10,
      statusB: registers[5] ?? 0,
      rawRegisters: registers,
      updatedAt,
    };
  }

  return {
    currentAMa: (registers[0] ?? 0) * 10,
    signalAPercent: (registers[1] ?? 0) / 10,
    statusA: registers[2] ?? 0,
    rawRegisters: registers,
    updatedAt,
  };
}

export const QUICK_WRITE_PRESETS = [
  { label: '0009H 第一組 RS485 信號 (0~1000 = 0~100%)', addr: 0x0009, sampleValue: 500 },
  { label: '000AH 第二組 RS485 信號 (0~1000 = 0~100%)', addr: 0x000a, sampleValue: 500 },
  { label: '000FH A組最大電流 (raw 10=0.1A)', addr: 0x000f, sampleValue: 150 },
  { label: '0010H A組最小電流 (raw 10=0.1A)', addr: 0x0010, sampleValue: 30 },
  { label: '000DH 恢復出廠設置 (謹慎使用!)', addr: 0x000d, sampleValue: 1 },
] as const;
