import { type Locale, translate } from '../i18n';
import {
  getLocalizedStatusLabels,
  getRegisterTranslation,
  QUICK_WRITE_PRESET_LABELS_BY_LOCALE,
} from '../i18n/registerTranslations';

export type ControllerMode = 'dual' | 'single';

export type RegisterAccess = 'R' | 'RW';

export type RegisterGroup =
  | 'monitor'
  | 'system'
  | 'channelA'
  | 'channelB'
  | 'pid'
  | 'output';

export interface RegisterDefinition {
  addr: number;
  name: string;
  access: RegisterAccess;
  group: RegisterGroup;
  description: string;
  min?: number;
  max?: number;
  scale?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  requiresPowerCycle?: boolean;
  isControlSignal?: boolean;
  options?: Record<number, string>;
  formatValue?: (raw: number) => string;
  isFactoryReset?: boolean;
  factoryResetValue?: number;
}

export interface QuickWritePreset {
  label: string;
  addr: number;
  sampleValue: number;
}

export const BAUD_RATES = [4800, 9600, 19200, 38400, 57600] as const;

const STATUS_CODE_OPTIONS: Record<number, string> = {
  0: '正常',
  1: '電流控制信號斷路',
  2: '電流控制信號過載',
  3: '線圈開路',
  4: '線圈短路，排除問題後需重開機',
};

const CONTROLLER_STATUS_MAP: Record<number, { label: string; isError: boolean }> = {
  0: { label: '正常', isError: false },
  1: { label: '電流控制信號斷路', isError: true },
  2: { label: '電流控制信號過載', isError: true },
  3: { label: '線圈開路', isError: true },
  4: { label: '線圈短路，排除問題後需重開機', isError: true },
};

export const DUAL_STATUS_MAP = CONTROLLER_STATUS_MAP;
export const SINGLE_STATUS_MAP = CONTROLLER_STATUS_MAP;

const formatCurrentAWithMa = (raw: number): string =>
  `${(raw / 100).toFixed(2)} A (${raw * 10} mA)`;
const formatCurrentA = (raw: number): string => `${(raw / 100).toFixed(2)} A`;
const formatTenthsPercent = (raw: number): string => `${(raw / 10).toFixed(1)} %`;
const formatWholePercent = (raw: number): string => `${raw} %`;
const formatTenthsSeconds = (raw: number): string => `${(raw / 10).toFixed(1)} s`;
const formatFreq10Hz = (raw: number): string => `${raw * 10} Hz`;

const SIGNAL_TYPE_OPTIONS: Record<number, string> = {
  0: '0~10V (預設)',
  1: '0~5V',
  2: '4~20mA',
};

const FEEDBACK_SIGNAL_OPTIONS: Record<number, string> = {
  0: 'off',
  1: '信號1',
  2: '信號2',
};

const BAUD_OPTION_LABELS: Record<number, string> = {
  0: '4800',
  1: '9600',
  2: '19200 (預設)',
  3: '38400',
  4: '57600',
};

function createDualChannelSettings(
  prefix: 'A' | 'B',
  group: 'channelA' | 'channelB',
  baseAddr: number,
  inputOptions: Record<number, string>,
  inputDesc: string
): RegisterDefinition[] {
  return [
    {
      addr: baseAddr,
      name: `${prefix}輸入信號選擇`,
      access: 'RW',
      group,
      description: inputDesc,
      min: 0,
      max: Math.max(...Object.keys(inputOptions).map(Number)),
      options: inputOptions,
    },
    {
      addr: baseAddr + 1,
      name: `${prefix}反饋信號`,
      access: 'RW',
      group,
      description: '0: off；1: 信號1；2: 信號2',
      min: 0,
      max: 2,
      options: FEEDBACK_SIGNAL_OPTIONS,
    },
    {
      addr: baseAddr + 2,
      name: `${prefix}最大電流`,
      access: 'RW',
      group,
      description: '0.20~3.00A，單位 0.01A (例: 300 → 3.00A)',
      min: 20,
      max: 300,
      scale: 0.01,
      step: 0.01,
      decimals: 2,
      unit: 'A',
      formatValue: formatCurrentA,
    },
    {
      addr: baseAddr + 3,
      name: `${prefix}最小電流`,
      access: 'RW',
      group,
      description: '0.00~1.00A，單位 0.01A (例: 100 → 1.00A)',
      min: 0,
      max: 100,
      scale: 0.01,
      step: 0.01,
      decimals: 2,
      unit: 'A',
      formatValue: formatCurrentA,
    },
    {
      addr: baseAddr + 4,
      name: `${prefix}電流上升時間`,
      access: 'RW',
      group,
      description: '0.1~5.0s，單位 0.1s (例: 50 → 5.0s)',
      min: 1,
      max: 50,
      scale: 0.1,
      step: 0.1,
      decimals: 1,
      unit: 's',
      formatValue: formatTenthsSeconds,
    },
    {
      addr: baseAddr + 5,
      name: `${prefix}電流下降時間`,
      access: 'RW',
      group,
      description: '0.1~5.0s，單位 0.1s (例: 10 → 1.0s)',
      min: 1,
      max: 50,
      scale: 0.1,
      step: 0.1,
      decimals: 1,
      unit: 's',
      formatValue: formatTenthsSeconds,
    },
    {
      addr: baseAddr + 6,
      name: `${prefix}指令死區`,
      access: 'RW',
      group,
      description: '0~5%，單位 1% (例: 5 → 5%)',
      min: 0,
      max: 5,
      scale: 1,
      step: 1,
      decimals: 0,
      unit: '%',
      formatValue: formatWholePercent,
    },
    {
      addr: baseAddr + 7,
      name: `${prefix} PWM 頻率`,
      access: 'RW',
      group,
      description: '70~1000Hz，單位 10Hz (例: 35 → 350Hz)',
      min: 7,
      max: 100,
      scale: 10,
      step: 10,
      decimals: 0,
      unit: 'Hz',
      formatValue: formatFreq10Hz,
    },
    {
      addr: baseAddr + 8,
      name: `${prefix} 震顫頻率`,
      access: 'RW',
      group,
      description: '70~500Hz，單位 10Hz (例: 35 → 350Hz)',
      min: 7,
      max: 50,
      scale: 10,
      step: 10,
      decimals: 0,
      unit: 'Hz',
      formatValue: formatFreq10Hz,
    },
    {
      addr: baseAddr + 9,
      name: `${prefix} 震顫幅度`,
      access: 'RW',
      group,
      description: '0~25%，單位 1% (例: 10 → 10%)',
      min: 0,
      max: 25,
      scale: 1,
      step: 1,
      decimals: 0,
      unit: '%',
      formatValue: formatWholePercent,
    },
  ];
}

/** 雙比例控制器 SY-DPCA-P-2 / SY-DPCA-C-2 暫存器表 (0000H ~ 0027H) */
export const DUAL_REGISTERS: readonly RegisterDefinition[] = [
  {
    addr: 0x0000,
    name: 'A組輸出電流',
    access: 'R',
    group: 'monitor',
    description: '單位 0.01A (例: 67 → 0.67A)',
    scale: 0.01,
    decimals: 2,
    unit: 'A',
    formatValue: formatCurrentAWithMa,
  },
  {
    addr: 0x0001,
    name: 'A組目前輸入信號',
    access: 'R',
    group: 'monitor',
    description: '單位 0.1% (例: 356 → 35.6%)',
    scale: 0.1,
    decimals: 1,
    unit: '%',
    formatValue: formatTenthsPercent,
  },
  {
    addr: 0x0002,
    name: 'A組目前狀態',
    access: 'R',
    group: 'monitor',
    description: '0: 正常；1: 電流控制信號斷路；2: 電流控制信號過載；3: 線圈開路；4: 線圈短路',
    options: STATUS_CODE_OPTIONS,
  },
  {
    addr: 0x0003,
    name: 'B組輸出電流',
    access: 'R',
    group: 'monitor',
    description: '單位 0.01A (例: 67 → 0.67A)',
    scale: 0.01,
    decimals: 2,
    unit: 'A',
    formatValue: formatCurrentAWithMa,
  },
  {
    addr: 0x0004,
    name: 'B組目前輸入信號',
    access: 'R',
    group: 'monitor',
    description: '單位 0.1% (例: 356 → 35.6%)',
    scale: 0.1,
    decimals: 1,
    unit: '%',
    formatValue: formatTenthsPercent,
  },
  {
    addr: 0x0005,
    name: 'B組目前狀態',
    access: 'R',
    group: 'monitor',
    description: '0: 正常；1: 電流控制信號斷路；2: 電流控制信號過載；3: 線圈開路；4: 線圈短路',
    options: STATUS_CODE_OPTIONS,
  },
  {
    addr: 0x0006,
    name: '第1信號選擇',
    access: 'RW',
    group: 'system',
    description: '0: 0~10V (預設)；1: 0~5V；2: 4~20mA',
    min: 0,
    max: 2,
    options: SIGNAL_TYPE_OPTIONS,
  },
  {
    addr: 0x0007,
    name: '第2信號選擇',
    access: 'RW',
    group: 'system',
    description: '0: 0~10V (預設)；1: 0~5V；2: 4~20mA',
    min: 0,
    max: 2,
    options: SIGNAL_TYPE_OPTIONS,
  },
  {
    addr: 0x0008,
    name: '面板顯示模式',
    access: 'RW',
    group: 'system',
    description: '0: 顯示A組電流 (預設)；1: 顯示A組輸入信號；2: 顯示B組電流；3: 顯示B組輸入信號；4: 不顯示',
    min: 0,
    max: 4,
    options: {
      0: '顯示A組電流 (預設)',
      1: '顯示A組輸入信號',
      2: '顯示B組電流',
      3: '顯示B組輸入信號',
      4: '不顯示',
    },
  },
  {
    addr: 0x0009,
    name: '485 控制信號(1)',
    access: 'RW',
    group: 'system',
    description: '0~100%，單位 1% (例: 80 → 80%)',
    min: 0,
    max: 100,
    scale: 1,
    step: 1,
    decimals: 0,
    unit: '%',
    isControlSignal: true,
    formatValue: formatWholePercent,
  },
  {
    addr: 0x000a,
    name: '485 控制信號(2)',
    access: 'RW',
    group: 'system',
    description: '0~100%，單位 1% (例: 80 → 80%)',
    min: 0,
    max: 100,
    scale: 1,
    step: 1,
    decimals: 0,
    unit: '%',
    isControlSignal: true,
    formatValue: formatWholePercent,
  },
  {
    addr: 0x000b,
    name: '設備位址調整',
    access: 'RW',
    group: 'system',
    description: '1 (01h) ~ 247 (F7h)（重新送電後變更生效）',
    min: 1,
    max: 247,
    scale: 1,
    step: 1,
    decimals: 0,
    requiresPowerCycle: true,
  },
  {
    addr: 0x000c,
    name: '設備鮑率調整',
    access: 'RW',
    group: 'system',
    description: '0: 4800；1: 9600；2: 19200 (預設)；3: 38400；4: 57600（重新送電後變更生效）',
    min: 0,
    max: 4,
    requiresPowerCycle: true,
    options: BAUD_OPTION_LABELS,
  },
  {
    addr: 0x000d,
    name: '恢復出廠預設',
    access: 'RW',
    group: 'system',
    description: '寫入 5 可重置 0003H~0027H 為預設值（通訊位址及鮑率重新送電後生效）',
    min: 5,
    max: 5,
    isFactoryReset: true,
    factoryResetValue: 5,
  },
  ...createDualChannelSettings(
    'A',
    'channelA',
    0x000e,
    { 0: '信號1', 1: '485(1)' },
    '0: 信號1；1: 485(1)'
  ),
  ...createDualChannelSettings(
    'B',
    'channelB',
    0x0018,
    { 0: '無輸出', 1: '信號1', 2: '信號2', 3: '485(1)', 4: '485(2)' },
    '0: 無輸出；1: 信號1；2: 信號2；3: 485(1)；4: 485(2)'
  ),
  { addr: 0x0022, name: 'A組反饋信號 P', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
  { addr: 0x0023, name: 'A組反饋信號 I', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
  { addr: 0x0024, name: 'A組反饋信號 D', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
  { addr: 0x0025, name: 'B組反饋信號 P', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
  { addr: 0x0026, name: 'B組反饋信號 I', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
  { addr: 0x0027, name: 'B組反饋信號 D', access: 'RW', group: 'pid', description: '0~1000', min: 0, max: 1000, scale: 1, step: 1, decimals: 0 },
];

/** 單比例控制器 SY-DPCA-P-1 / SY-DPCA-C-1 暫存器表 (0000H ~ 000DH) */
export const SINGLE_REGISTERS: readonly RegisterDefinition[] = [
  {
    addr: 0x0000,
    name: '目前輸出電流',
    access: 'R',
    group: 'monitor',
    description: '單位 0.01A (例: 67 → 0.67A)',
    scale: 0.01,
    decimals: 2,
    unit: 'A',
    formatValue: formatCurrentAWithMa,
  },
  {
    addr: 0x0001,
    name: '目前輸入信號',
    access: 'R',
    group: 'monitor',
    description: '單位 0.1% (例: 356 → 35.6%)',
    scale: 0.1,
    decimals: 1,
    unit: '%',
    formatValue: formatTenthsPercent,
  },
  {
    addr: 0x0002,
    name: '目前狀態',
    access: 'R',
    group: 'monitor',
    description: '0: 正常；1: 電流控制信號斷路；2: 電流控制信號過載；3: 線圈開路；4: 線圈短路',
    options: STATUS_CODE_OPTIONS,
  },
  {
    addr: 0x0003,
    name: '輸入信號選擇',
    access: 'RW',
    group: 'system',
    description: '0: 0~10V (預設)；1: 0~5V；2: 4~20mA；3: RS485；4: 面板按鈕',
    min: 0,
    max: 4,
    options: {
      0: '0~10V (預設)',
      1: '0~5V',
      2: '4~20mA',
      3: 'RS485',
      4: '面板按鈕',
    },
  },
  {
    addr: 0x0004,
    name: '致能模式開關',
    access: 'RW',
    group: 'system',
    description: '0: 關閉 (預設)；1: 開啟',
    min: 0,
    max: 1,
    options: {
      0: '關閉 (預設)',
      1: '開啟',
    },
  },
  {
    addr: 0x0005,
    name: '面板顯示模式',
    access: 'RW',
    group: 'system',
    description: '0: 顯示電流 (預設)；1: 顯示輸入信號；2: 不顯示',
    min: 0,
    max: 2,
    options: {
      0: '顯示電流 (預設)',
      1: '顯示輸入信號',
      2: '不顯示',
    },
  },
  {
    addr: 0x0006,
    name: '485 控制信號',
    access: 'RW',
    group: 'system',
    description: '0~100%，單位 1% (例: 80 → 80%)',
    min: 0,
    max: 100,
    scale: 1,
    step: 1,
    decimals: 0,
    unit: '%',
    isControlSignal: true,
    formatValue: formatWholePercent,
  },
  {
    addr: 0x0007,
    name: '恢復出廠預設',
    access: 'RW',
    group: 'system',
    description: '寫入 5 可重置 0003H~000DH 為預設值（通訊位址及鮑率也會重置）',
    min: 5,
    max: 5,
    isFactoryReset: true,
    factoryResetValue: 5,
  },
  {
    addr: 0x0008,
    name: '最大電流',
    access: 'RW',
    group: 'output',
    description: '0.20~3.00A，單位 0.01A (例: 300 → 3.00A)',
    min: 20,
    max: 300,
    scale: 0.01,
    step: 0.01,
    decimals: 2,
    unit: 'A',
    formatValue: formatCurrentA,
  },
  {
    addr: 0x0009,
    name: '最小電流',
    access: 'RW',
    group: 'output',
    description: '0.00~1.00A，單位 0.01A (例: 100 → 1.00A)',
    min: 0,
    max: 100,
    scale: 0.01,
    step: 0.01,
    decimals: 2,
    unit: 'A',
    formatValue: formatCurrentA,
  },
  {
    addr: 0x000a,
    name: '電流上升時間',
    access: 'RW',
    group: 'output',
    description: '0.1~5.0s，單位 0.1s (例: 50 → 5.0s)',
    min: 1,
    max: 50,
    scale: 0.1,
    step: 0.1,
    decimals: 1,
    unit: 's',
    formatValue: formatTenthsSeconds,
  },
  {
    addr: 0x000b,
    name: '電流下降時間',
    access: 'RW',
    group: 'output',
    description: '0.1~5.0s，單位 0.1s (例: 10 → 1.0s)',
    min: 1,
    max: 50,
    scale: 0.1,
    step: 0.1,
    decimals: 1,
    unit: 's',
    formatValue: formatTenthsSeconds,
  },
  {
    addr: 0x000c,
    name: '震顫頻率',
    access: 'RW',
    group: 'output',
    description: '70~350Hz，單位 10Hz (例: 35 → 350Hz)',
    min: 7,
    max: 35,
    scale: 10,
    step: 10,
    decimals: 0,
    unit: 'Hz',
    formatValue: formatFreq10Hz,
  },
  {
    addr: 0x000d,
    name: '指令死區',
    access: 'RW',
    group: 'output',
    description: '0~5%，單位 1% (例: 5 → 5%)',
    min: 0,
    max: 5,
    scale: 1,
    step: 1,
    decimals: 0,
    unit: '%',
    formatValue: formatWholePercent,
  },
];

const REGISTER_MAPS: Record<ControllerMode, Map<number, RegisterDefinition>> = {
  dual: new Map(DUAL_REGISTERS.map((reg) => [reg.addr, reg])),
  single: new Map(SINGLE_REGISTERS.map((reg) => [reg.addr, reg])),
};

export function getRegisters(mode: ControllerMode): readonly RegisterDefinition[] {
  return mode === 'dual' ? DUAL_REGISTERS : SINGLE_REGISTERS;
}

export function getRegisterDefinition(
  mode: ControllerMode,
  addr: number
): RegisterDefinition | undefined {
  return REGISTER_MAPS[mode].get(addr);
}

export function formatRegisterValue(
  def: RegisterDefinition | undefined,
  raw: number,
  locale: Locale = 'zh-TW'
): string {
  if (!def) {
    return translate(locale, 'debug.outOfRange');
  }
  if (def.options) {
    return (
      def.options[raw] ??
      translate(locale, 'params.rowUndefinedOption', { raw })
    );
  }
  if (def.formatValue) {
    return def.formatValue(raw);
  }
  return String(raw);
}

export function localizeRegister(
  def: RegisterDefinition,
  mode: ControllerMode,
  locale: Locale
): RegisterDefinition {
  if (locale === 'zh-TW') return def;
  const entry = getRegisterTranslation(mode, def.addr, locale);
  if (!entry) return def;
  return {
    ...def,
    name: entry.name,
    description: entry.description,
    options: entry.options ?? def.options,
  };
}

export function getLocalizedRegisters(
  mode: ControllerMode,
  locale: Locale
): readonly RegisterDefinition[] {
  const base = getRegisters(mode);
  if (locale === 'zh-TW') return base;
  return base.map((def) => localizeRegister(def, mode, locale));
}

export function getLocalizedRegisterDefinition(
  mode: ControllerMode,
  addr: number,
  locale: Locale
): RegisterDefinition | undefined {
  const def = getRegisterDefinition(mode, addr);
  return def ? localizeRegister(def, mode, locale) : undefined;
}

export function getLocalizedStatusMap(
  locale: Locale
): Record<number, { label: string; isError: boolean }> {
  const labels = getLocalizedStatusLabels(locale);
  return {
    0: { label: labels[0], isError: false },
    1: { label: labels[1], isError: true },
    2: { label: labels[2], isError: true },
    3: { label: labels[3], isError: true },
    4: { label: labels[4], isError: true },
  };
}

export function rawToPhysicalString(def: RegisterDefinition, raw: number): string {
  const scale = def.scale ?? 1;
  const decimals = def.decimals ?? 0;
  return (raw * scale).toFixed(decimals);
}

export function physicalStringToRaw(
  def: RegisterDefinition,
  input: string
): number | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  const scale = def.scale ?? 1;
  return Math.round(num / scale);
}

export function getPhysicalRangeLabel(def: RegisterDefinition): string | null {
  if (def.min === undefined || def.max === undefined) return null;
  const minStr = rawToPhysicalString(def, def.min);
  const maxStr = rawToPhysicalString(def, def.max);
  const unitSuffix = def.unit ? ` ${def.unit}` : '';
  return `${minStr} ~ ${maxStr}${unitSuffix}`;
}

export type DualControlTopology = 'mode1' | 'mode2' | 'mode3';

export function getDualControlTopology(
  inputASel: number | undefined,
  inputBSel: number | undefined
): DualControlTopology {
  if (inputBSel === 0) {
    return 'mode1';
  }
  if (
    (inputASel === 0 && inputBSel === 1) ||
    (inputASel === 1 && inputBSel === 3)
  ) {
    return 'mode3';
  }
  return 'mode2';
}

export type ChannelSignalSource =
  | { kind: 'unknown' }
  | { kind: 'rs485'; controlAddr: number; label: string }
  | { kind: 'analog'; label: string }
  | { kind: 'panel'; label: string }
  | { kind: 'none'; label: string };

function analogTypeLabel(
  raw: number | undefined,
  locale: Locale = 'zh-TW'
): string {
  switch (raw) {
    case 0:
      return '0~10V';
    case 1:
      return '0~5V';
    case 2:
      return '4~20mA';
    default:
      return translate(locale, 'monitor.sourceUnknown');
  }
}

export function getChannelSignalSource(
  mode: ControllerMode,
  channel: 'A' | 'B',
  deviceValues: Record<number, number>
): ChannelSignalSource {
  return getLocalizedChannelSignalSource(mode, channel, deviceValues, 'zh-TW');
}

export function getLocalizedChannelSignalSource(
  mode: ControllerMode,
  channel: 'A' | 'B',
  deviceValues: Record<number, number>,
  locale: Locale
): ChannelSignalSource {
  if (mode === 'dual') {
    if (channel === 'A') {
      const sel = deviceValues[0x000e];
      if (sel === undefined) return { kind: 'unknown' };
      if (sel === 0) {
        return {
          kind: 'analog',
          label: translate(locale, 'monitor.sourceChannel1', {
            type: analogTypeLabel(deviceValues[0x0006], locale),
          }),
        };
      }
      if (sel === 1) {
        return {
          kind: 'rs485',
          controlAddr: 0x0009,
          label: translate(locale, 'monitor.sourceRs485_1'),
        };
      }
      return { kind: 'unknown' };
    }

    const sel = deviceValues[0x0018];
    if (sel === undefined) return { kind: 'unknown' };
    switch (sel) {
      case 0:
        return { kind: 'none', label: translate(locale, 'monitor.sourceNone') };
      case 1:
        return {
          kind: 'analog',
          label: translate(locale, 'monitor.sourceChannel1', {
            type: analogTypeLabel(deviceValues[0x0006], locale),
          }),
        };
      case 2:
        return {
          kind: 'analog',
          label: translate(locale, 'monitor.sourceChannel2', {
            type: analogTypeLabel(deviceValues[0x0007], locale),
          }),
        };
      case 3:
        return {
          kind: 'rs485',
          controlAddr: 0x0009,
          label: translate(locale, 'monitor.sourceRs485_1'),
        };
      case 4:
        return {
          kind: 'rs485',
          controlAddr: 0x000a,
          label: translate(locale, 'monitor.sourceRs485_2'),
        };
      default:
        return { kind: 'unknown' };
    }
  }

  const sel = deviceValues[0x0003];
  if (sel === undefined) return { kind: 'unknown' };
  switch (sel) {
    case 0:
      return {
        kind: 'analog',
        label: translate(locale, 'monitor.sourceSingleAnalog', { type: '0~10V' }),
      };
    case 1:
      return {
        kind: 'analog',
        label: translate(locale, 'monitor.sourceSingleAnalog', { type: '0~5V' }),
      };
    case 2:
      return {
        kind: 'analog',
        label: translate(locale, 'monitor.sourceSingleAnalog', { type: '4~20mA' }),
      };
    case 3:
      return {
        kind: 'rs485',
        controlAddr: 0x0006,
        label: translate(locale, 'monitor.sourceRs485Single'),
      };
    case 4:
      return { kind: 'panel', label: translate(locale, 'monitor.sourcePanel') };
    default:
      return { kind: 'unknown' };
  }
}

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

export const QUICK_WRITE_PRESETS_BY_MODE: Record<
  ControllerMode,
  readonly QuickWritePreset[]
> = {
  dual: [
    { label: '0009H 485 控制信號(1) (0~100%，單位 1%)', addr: 0x0009, sampleValue: 50 },
    { label: '000AH 485 控制信號(2) (0~100%，單位 1%)', addr: 0x000a, sampleValue: 50 },
    { label: '0010H A最大電流 (0.20~3.00A，例 150=1.50A)', addr: 0x0010, sampleValue: 150 },
    { label: '0011H A最小電流 (0.00~1.00A，例 30=0.30A)', addr: 0x0011, sampleValue: 30 },
    { label: '001AH B最大電流 (0.20~3.00A，例 150=1.50A)', addr: 0x001a, sampleValue: 150 },
    { label: '001BH B最小電流 (0.00~1.00A，例 30=0.30A)', addr: 0x001b, sampleValue: 30 },
    { label: '000DH 恢復出廠預設 (寫入 5 重置，謹慎使用!)', addr: 0x000d, sampleValue: 5 },
  ],
  single: [
    { label: '0006H 485 控制信號 (0~100%，單位 1%)', addr: 0x0006, sampleValue: 50 },
    { label: '0003H 輸入信號選擇 (3=RS485)', addr: 0x0003, sampleValue: 3 },
    { label: '0008H 最大電流 (0.20~3.00A，例 150=1.50A)', addr: 0x0008, sampleValue: 150 },
    { label: '0009H 最小電流 (0.00~1.00A，例 30=0.30A)', addr: 0x0009, sampleValue: 30 },
    { label: '000CH 震顫頻率 (70~350Hz，例 25=250Hz)', addr: 0x000c, sampleValue: 25 },
    { label: '000DH 指令死區 (0~5%，單位 1%)', addr: 0x000d, sampleValue: 2 },
    { label: '0007H 恢復出廠預設 (寫入 5 重置，謹慎使用!)', addr: 0x0007, sampleValue: 5 },
  ],
};

export function getLocalizedQuickWritePresets(
  mode: ControllerMode,
  locale: Locale
): readonly QuickWritePreset[] {
  const base = QUICK_WRITE_PRESETS_BY_MODE[mode];
  if (locale === 'zh-TW') return base;
  const labels = QUICK_WRITE_PRESET_LABELS_BY_LOCALE[locale][mode];
  return base.map((preset) => ({
    ...preset,
    label: labels[preset.addr] ?? preset.label,
  }));
}
