import type { ControllerMode } from '../modbus/registers';
import type { Locale } from './types';

export interface RegisterTranslationEntry {
  name: string;
  description: string;
  options?: Record<number, string>;
}

const STATUS_LABELS_BY_LOCALE: Record<Locale, Record<number, string>> = {
  'zh-TW': {
    0: '正常',
    1: '電流控制信號斷路',
    2: '電流控制信號過載',
    3: '線圈開路',
    4: '線圈短路，排除問題後需重開機',
  },
  'zh-CN': {
    0: '正常',
    1: '电流控制信号断路',
    2: '电流控制信号过载',
    3: '线圈开路',
    4: '线圈短路，排除问题后需重启',
  },
  en: {
    0: 'Normal',
    1: 'Current Signal Broken',
    2: 'Overload',
    3: 'Coil Open',
    4: 'Coil Short (Power Cycle Required)',
  },
};

const SIGNAL_TYPE_OPTIONS_BY_LOCALE: Record<Locale, Record<number, string>> = {
  'zh-TW': { 0: '0~10V (預設)', 1: '0~5V', 2: '4~20mA' },
  'zh-CN': { 0: '0~10V (默认)', 1: '0~5V', 2: '4~20mA' },
  en: { 0: '0~10V (Default)', 1: '0~5V', 2: '4~20mA' },
};

const FEEDBACK_OPTIONS_BY_LOCALE: Record<Locale, Record<number, string>> = {
  'zh-TW': { 0: 'off', 1: '信號1', 2: '信號2' },
  'zh-CN': { 0: 'off', 1: '信号1', 2: '信号2' },
  en: { 0: 'Off', 1: 'Command(1)', 2: 'Command(2)' },
};

const BAUD_OPTIONS_BY_LOCALE: Record<Locale, Record<number, string>> = {
  'zh-TW': { 0: '4800', 1: '9600', 2: '19200 (預設)', 3: '38400', 4: '57600' },
  'zh-CN': { 0: '4800', 1: '9600', 2: '19200 (默认)', 3: '38400', 4: '57600' },
  en: { 0: '4800', 1: '9600', 2: '19200 (Default)', 3: '38400', 4: '57600' },
};

function createDualChannelTranslations(
  locale: Locale,
  channel: 'A' | 'B',
  baseAddr: number
): Record<number, RegisterTranslationEntry> {
  if (locale === 'en') {
    const ch = `Coil ${channel}`;
    const fbOpts = FEEDBACK_OPTIONS_BY_LOCALE.en;
    return {
      [baseAddr]:
        channel === 'A'
          ? {
              name: `${ch} Input Selection`,
              description: '0: Command(1); 1: 485 Command(1)',
              options: { 0: 'Command(1)', 1: '485 Command(1)' },
            }
          : {
              name: `${ch} Input Selection`,
              description:
                '0: No Output; 1: Command(1); 2: Command(2); 3: 485 Command(1); 4: 485 Command(2)',
              options: {
                0: 'No Output',
                1: 'Command(1)',
                2: 'Command(2)',
                3: '485 Command(1)',
                4: '485 Command(2)',
              },
            },
      [baseAddr + 1]: {
        name: `${ch} Feedback Command`,
        description: '0: Off; 1: Command(1); 2: Command(2)',
        options: fbOpts,
      },
      [baseAddr + 2]: {
        name: `${ch} Max. Output Current`,
        description: '0.2~3.00A, Unit: 0.01A (e.g., 300 → 3.00A)',
      },
      [baseAddr + 3]: {
        name: `${ch} Min. Output Current`,
        description: '0.0~1.00A, Unit: 0.01A (e.g., 100 → 1.00A)',
      },
      [baseAddr + 4]: {
        name: `${ch} Ramp Up Time`,
        description: '0.1~5.0s, Unit: 0.1s (e.g., 50 → 5.0s)',
      },
      [baseAddr + 5]: {
        name: `${ch} Ramp Down Time`,
        description: '0.1~5.0s, Unit: 0.1s (e.g., 10 → 1.0s)',
      },
      [baseAddr + 6]: {
        name: `${ch} Command Deadband`,
        description: '0~5%, Unit: 1% (e.g., 5 → 5%)',
      },
      [baseAddr + 7]: {
        name: `${ch} PWM Frequency`,
        description: '70~1000Hz, Unit: 10Hz (e.g., 35 → 350Hz)',
      },
      [baseAddr + 8]: {
        name: `${ch} Dither Frequency`,
        description: '70~500Hz, Unit: 10Hz (e.g., 35 → 350Hz)',
      },
      [baseAddr + 9]: {
        name: `${ch} Dither Amplitude`,
        description: '0~25%, Unit: 1% (e.g., 10 → 10%)',
      },
    };
  }

  const isCN = locale === 'zh-CN';
  const signal1 = isCN ? '信号1' : '信號1';
  const signal2 = isCN ? '信号2' : '信號2';
  const noOut = isCN ? '无输出' : '無輸出';
  const fbLabel = isCN ? '反馈信号' : '反饋信號';
  const unit = isCN ? '单位' : '單位';
  const deadband = isCN ? '指令死区' : '指令死區';
  const freq = isCN ? '频率' : '頻率';
  const dither = isCN ? '颤振' : '震顫';

  return {
    [baseAddr]:
      channel === 'A'
        ? {
            name: isCN ? `${channel}输入信号选择` : `${channel}輸入信號選擇`,
            description: `0: ${signal1}；1: 485(1)`,
            options: { 0: signal1, 1: '485(1)' },
          }
        : {
            name: isCN ? `${channel}输入信号选择` : `${channel}輸入信號選擇`,
            description: `0: ${noOut}；1: ${signal1}；2: ${signal2}；3: 485(1)；4: 485(2)`,
            options: {
              0: noOut,
              1: signal1,
              2: signal2,
              3: '485(1)',
              4: '485(2)',
            },
          },
    [baseAddr + 1]: {
      name: `${channel}${fbLabel}`,
      description: `0: off；1: ${signal1}；2: ${signal2}`,
      options: FEEDBACK_OPTIONS_BY_LOCALE[locale],
    },
    [baseAddr + 2]: {
      name: isCN ? `${channel}最大电流` : `${channel}最大電流`,
      description: `0.20~3.00A，${unit} 0.01A (例: 300 → 3.00A)`,
    },
    [baseAddr + 3]: {
      name: isCN ? `${channel}最小电流` : `${channel}最小電流`,
      description: `0.00~1.00A，${unit} 0.01A (例: 100 → 1.00A)`,
    },
    [baseAddr + 4]: {
      name: isCN ? `${channel}电流上升时间` : `${channel}電流上升時間`,
      description: `0.1~5.0s，${unit} 0.1s (例: 50 → 5.0s)`,
    },
    [baseAddr + 5]: {
      name: isCN ? `${channel}电流下降时间` : `${channel}電流下降時間`,
      description: `0.1~5.0s，${unit} 0.1s (例: 10 → 1.0s)`,
    },
    [baseAddr + 6]: {
      name: `${channel}${deadband}`,
      description: `0~5%，${unit} 1% (例: 5 → 5%)`,
    },
    [baseAddr + 7]: {
      name: `${channel} PWM ${freq}`,
      description: `70~1000Hz，${unit} 10Hz (例: 35 → 350Hz)`,
    },
    [baseAddr + 8]: {
      name: `${channel} ${dither}${freq}`,
      description: `70~500Hz，${unit} 10Hz (例: 35 → 350Hz)`,
    },
    [baseAddr + 9]: {
      name: `${channel} ${dither}幅度`,
      description: `0~25%，${unit} 1% (例: 10 → 10%)`,
    },
  };
}

const DUAL_REGISTER_TRANSLATIONS: Record<
  Locale,
  Record<number, RegisterTranslationEntry>
> = {
  'zh-TW': {
    // zh-TW uses base definitions directly as canonical source
  },
  'zh-CN': {
    0x0000: { name: 'A组输出电流', description: '单位 0.01A (例: 67 → 0.67A)' },
    0x0001: { name: 'A组目前输入信号', description: '单位 0.1% (例: 356 → 35.6%)' },
    0x0002: {
      name: 'A组目前状态',
      description: '0: 正常；1: 电流控制信号断路；2: 电流控制信号过载；3: 线圈开路；4: 线圈短路',
      options: STATUS_LABELS_BY_LOCALE['zh-CN'],
    },
    0x0003: { name: 'B组输出电流', description: '单位 0.01A (例: 67 → 0.67A)' },
    0x0004: { name: 'B组目前输入信号', description: '单位 0.1% (例: 356 → 35.6%)' },
    0x0005: {
      name: 'B组目前状态',
      description: '0: 正常；1: 电流控制信号断路；2: 电流控制信号过载；3: 线圈开路；4: 线圈短路',
      options: STATUS_LABELS_BY_LOCALE['zh-CN'],
    },
    0x0006: {
      name: '第1信号选择',
      description: '0: 0~10V (默认)；1: 0~5V；2: 4~20mA',
      options: SIGNAL_TYPE_OPTIONS_BY_LOCALE['zh-CN'],
    },
    0x0007: {
      name: '第2信号选择',
      description: '0: 0~10V (默认)；1: 0~5V；2: 4~20mA',
      options: SIGNAL_TYPE_OPTIONS_BY_LOCALE['zh-CN'],
    },
    0x0008: {
      name: '面板显示模式',
      description:
        '0: 显示A组电流 (默认)；1: 显示A组输入信号；2: 显示B组电流；3: 显示B组输入信号；4: 不显示',
      options: {
        0: '显示A组电流 (默认)',
        1: '显示A组输入信号',
        2: '显示B组电流',
        3: '显示B组输入信号',
        4: '不显示',
      },
    },
    0x0009: { name: '485 控制信号(1)', description: '0~100%，单位 1% (例: 80 → 80%)' },
    0x000a: { name: '485 控制信号(2)', description: '0~100%，单位 1% (例: 80 → 80%)' },
    0x000b: { name: '设备地址调整', description: '1 (01h) ~ 247 (F7h)（重新上电后变更生效）' },
    0x000c: {
      name: '设备波特率调整',
      description: '0: 4800；1: 9600；2: 19200 (默认)；3: 38400；4: 57600（重新上电后变更生效）',
      options: BAUD_OPTIONS_BY_LOCALE['zh-CN'],
    },
    0x000d: {
      name: '恢复出厂预设',
      description: '写入 5 可重置 0003H~0027H 为默认值（通信地址及波特率重新上电后生效）',
    },
    ...createDualChannelTranslations('zh-CN', 'A', 0x000e),
    ...createDualChannelTranslations('zh-CN', 'B', 0x0018),
    0x0022: { name: 'A组反馈信号 P', description: '0~1000' },
    0x0023: { name: 'A组反馈信号 I', description: '0~1000' },
    0x0024: { name: 'A组反馈信号 D', description: '0~1000' },
    0x0025: { name: 'B组反馈信号 P', description: '0~1000' },
    0x0026: { name: 'B组反馈信号 I', description: '0~1000' },
    0x0027: { name: 'B组反馈信号 D', description: '0~1000' },
  },
  en: {
    0x0000: { name: 'Coil A Output Current', description: 'Unit: 0.01A (e.g., 67 → 0.67A)' },
    0x0001: { name: 'Coil A Input Command', description: 'Unit: 0.1% (e.g., 356 → 35.6%)' },
    0x0002: {
      name: 'Coil A Status',
      description: '0: Normal; 1: Current Signal Broken; 2: Overload; 3: Coil Open; 4: Coil Short',
      options: STATUS_LABELS_BY_LOCALE.en,
    },
    0x0003: { name: 'Coil B Output Current', description: 'Unit: 0.01A (e.g., 67 → 0.67A)' },
    0x0004: { name: 'Coil B Input Command', description: 'Unit: 0.1% (e.g., 356 → 35.6%)' },
    0x0005: {
      name: 'Coil B Status',
      description: '0: Normal; 1: Current Signal Broken; 2: Overload; 3: Coil Open; 4: Coil Short',
      options: STATUS_LABELS_BY_LOCALE.en,
    },
    0x0006: {
      name: 'Command(1) Selection',
      description: '0: 0~10V (Default); 1: 0~5V; 2: 4~20mA',
      options: SIGNAL_TYPE_OPTIONS_BY_LOCALE.en,
    },
    0x0007: {
      name: 'Command(2) Selection',
      description: '0: 0~10V (Default); 1: 0~5V; 2: 4~20mA',
      options: SIGNAL_TYPE_OPTIONS_BY_LOCALE.en,
    },
    0x0008: {
      name: 'Panel Display Mode',
      description:
        '0: Coil A Current (Default); 1: Coil A Command; 2: Coil B Current; 3: Coil B Command; 4: No Display',
      options: {
        0: 'Coil A Current (Default)',
        1: 'Coil A Command',
        2: 'Coil B Current',
        3: 'Coil B Command',
        4: 'No Display',
      },
    },
    0x0009: { name: '485 Command(1)', description: '0~100%, Unit: 1% (e.g., 80 → 80%)' },
    0x000a: { name: '485 Command(2)', description: '0~100%, Unit: 1% (e.g., 80 → 80%)' },
    0x000b: { name: 'Device Address', description: '1 (01h) ~ 247 (F7h) (Applied after reboot)' },
    0x000c: {
      name: 'Baud Rate',
      description: '0: 4800; 1: 9600; 2: 19200 (Default); 3: 38400; 4: 57600 (Applied after reboot)',
      options: BAUD_OPTIONS_BY_LOCALE.en,
    },
    0x000d: {
      name: 'Factory Reset',
      description:
        'Write 5 to reset addresses 0003H~0027H (Address and Baud Rate reset after reboot)',
    },
    ...createDualChannelTranslations('en', 'A', 0x000e),
    ...createDualChannelTranslations('en', 'B', 0x0018),
    0x0022: { name: 'FB Command(A) P', description: '0~1000' },
    0x0023: { name: 'FB Command(A) I', description: '0~1000' },
    0x0024: { name: 'FB Command(A) D', description: '0~1000' },
    0x0025: { name: 'FB Command(B) P', description: '0~1000' },
    0x0026: { name: 'FB Command(B) I', description: '0~1000' },
    0x0027: { name: 'FB Command(B) D', description: '0~1000' },
  },
};

const SINGLE_REGISTER_TRANSLATIONS: Record<
  Locale,
  Record<number, RegisterTranslationEntry>
> = {
  'zh-TW': {
    // zh-TW uses base definitions directly as canonical source
  },
  'zh-CN': {
    0x0000: { name: '目前输出电流', description: '单位 0.01A (例: 67 → 0.67A)' },
    0x0001: { name: '目前输入信号', description: '单位 0.1% (例: 356 → 35.6%)' },
    0x0002: {
      name: '目前状态',
      description: '0: 正常；1: 电流控制信号断路；2: 电流控制信号过载；3: 线圈开路；4: 线圈短路',
      options: STATUS_LABELS_BY_LOCALE['zh-CN'],
    },
    0x0003: {
      name: '输入信号选择',
      description: '0: 0~10V (默认)；1: 0~5V；2: 4~20mA；3: RS485；4: 面板按钮',
      options: {
        0: '0~10V (默认)',
        1: '0~5V',
        2: '4~20mA',
        3: 'RS485',
        4: '面板按钮',
      },
    },
    0x0004: {
      name: '使能模式开关',
      description: '0: 关闭 (默认)；1: 开启',
      options: { 0: '关闭 (默认)', 1: '开启' },
    },
    0x0005: {
      name: '面板显示模式',
      description: '0: 显示电流 (默认)；1: 显示输入信号；2: 不显示',
      options: {
        0: '显示电流 (默认)',
        1: '显示输入信号',
        2: '不显示',
      },
    },
    0x0006: { name: '485 控制信号', description: '0~100%，单位 1% (例: 80 → 80%)' },
    0x0007: {
      name: '恢复出厂预设',
      description: '写入 5 可重置 0003H~000DH 为默认值（通信地址及波特率也会重置）',
    },
    0x0008: { name: '最大电流', description: '0.20~3.00A，单位 0.01A (例: 300 → 3.00A)' },
    0x0009: { name: '最小电流', description: '0.00~1.00A，单位 0.01A (例: 100 → 1.00A)' },
    0x000a: { name: '电流上升时间', description: '0.1~5.0s，单位 0.1s (例: 50 → 5.0s)' },
    0x000b: { name: '电流下降时间', description: '0.1~5.0s，单位 0.1s (例: 10 → 1.0s)' },
    0x000c: { name: '颤振频率', description: '70~350Hz，单位 10Hz (例: 35 → 350Hz)' },
    0x000d: { name: '指令死区', description: '0~5%，单位 1% (例: 5 → 5%)' },
  },
  en: {
    0x0000: { name: 'Output Current', description: 'Unit: 0.01A (e.g., 67 → 0.67A)' },
    0x0001: { name: 'Input Signal', description: 'Unit: 0.1% (e.g., 356 → 35.6%)' },
    0x0002: {
      name: 'Device Status',
      description: '0: Normal; 1: Current Signal Broken; 2: Overload; 3: Coil Open; 4: Coil Short',
      options: STATUS_LABELS_BY_LOCALE.en,
    },
    0x0003: {
      name: 'Signal Selection',
      description: '0: 0~10V (Default); 1: 0~5V; 2: 4~20mA; 3: RS485; 4: Panel Control',
      options: {
        0: '0~10V (Default)',
        1: '0~5V',
        2: '4~20mA',
        3: 'RS485',
        4: 'Panel Control',
      },
    },
    0x0004: {
      name: 'Enable Mode',
      description: '0: Disabled (Default); 1: Enabled',
      options: { 0: 'Disabled (Default)', 1: 'Enabled' },
    },
    0x0005: {
      name: 'Display Mode',
      description: '0: Show Current (Default); 1: Show Input Signal; 2: No Display',
      options: {
        0: 'Show Current (Default)',
        1: 'Show Input Signal',
        2: 'No Display',
      },
    },
    0x0006: { name: '485 Control Signal', description: '0~100%, Unit: 1% (e.g., 80 → 80%)' },
    0x0007: {
      name: 'Factory Reset',
      description:
        'Write 5 to reset addresses 0003H~000DH to default values (Device Address and Baud Rate reset)',
    },
    0x0008: { name: 'Max Current Setting', description: '0.2~3.00A, Unit: 0.01A (e.g., 300 → 3.00A)' },
    0x0009: { name: 'Min Current Setting', description: '0~1.00A, Unit: 0.01A (e.g., 100 → 1.00A)' },
    0x000a: { name: 'Current Rise Time', description: '0.1~5.0s, Unit: 0.1s (e.g., 50 → 5.0s)' },
    0x000b: { name: 'Current Fall Time', description: '0.1~5.0s, Unit: 0.1s (e.g., 10 → 1.0s)' },
    0x000c: { name: 'Dither Frequency', description: '70~350Hz, Unit: 10Hz (e.g., 35 → 350Hz)' },
    0x000d: { name: 'Dead Zone Setting', description: '0~5%, Unit: 1% (e.g., 5 → 5%)' },
  },
};

export function getRegisterTranslation(
  mode: ControllerMode,
  addr: number,
  locale: Locale
): RegisterTranslationEntry | undefined {
  if (locale === 'zh-TW') return undefined;
  return mode === 'dual'
    ? DUAL_REGISTER_TRANSLATIONS[locale][addr]
    : SINGLE_REGISTER_TRANSLATIONS[locale][addr];
}

export function getLocalizedStatusLabels(locale: Locale): Record<number, string> {
  return STATUS_LABELS_BY_LOCALE[locale];
}

export const QUICK_WRITE_PRESET_LABELS_BY_LOCALE: Record<
  Locale,
  Record<ControllerMode, Record<number, string>>
> = {
  'zh-TW': {
    dual: {},
    single: {},
  },
  'zh-CN': {
    dual: {
      0x0009: '0009H 485 控制信号(1) (0~100%，单位 1%)',
      0x000a: '000AH 485 控制信号(2) (0~100%，单位 1%)',
      0x0010: '0010H A最大电流 (0.20~3.00A，例 150=1.50A)',
      0x0011: '0011H A最小电流 (0.00~1.00A，例 30=0.30A)',
      0x001a: '001AH B最大电流 (0.20~3.00A，例 150=1.50A)',
      0x001b: '001BH B最小电流 (0.00~1.00A，例 30=0.30A)',
      0x000d: '000DH 恢复出厂预设 (写入 5 重置，谨慎使用!)',
    },
    single: {
      0x0006: '0006H 485 控制信号 (0~100%，单位 1%)',
      0x0003: '0003H 输入信号选择 (3=RS485)',
      0x0008: '0008H 最大电流 (0.20~3.00A，例 150=1.50A)',
      0x0009: '0009H 最小电流 (0.00~1.00A，例 30=0.30A)',
      0x000c: '000CH 颤振频率 (70~350Hz，例 25=250Hz)',
      0x000d: '000DH 指令死区 (0~5%，单位 1%)',
      0x0007: '0007H 恢复出厂预设 (写入 5 重置，谨慎使用!)',
    },
  },
  en: {
    dual: {
      0x0009: '0009H 485 Command(1) (0~100%, Unit 1%)',
      0x000a: '000AH 485 Command(2) (0~100%, Unit 1%)',
      0x0010: '0010H Coil A Max. Output Current (0.20~3.00A, e.g. 150=1.50A)',
      0x0011: '0011H Coil A Min. Output Current (0.00~1.00A, e.g. 30=0.30A)',
      0x001a: '001AH Coil B Max. Output Current (0.20~3.00A, e.g. 150=1.50A)',
      0x001b: '001BH Coil B Min. Output Current (0.00~1.00A, e.g. 30=0.30A)',
      0x000d: '000DH Factory Reset (Write 5 to reset, use with caution!)',
    },
    single: {
      0x0006: '0006H 485 Control Signal (0~100%, Unit 1%)',
      0x0003: '0003H Signal Selection (3=RS485)',
      0x0008: '0008H Max Current Setting (0.20~3.00A, e.g. 150=1.50A)',
      0x0009: '0009H Min Current Setting (0.00~1.00A, e.g. 30=0.30A)',
      0x000c: '000CH Dither Frequency (70~350Hz, e.g. 25=250Hz)',
      0x000d: '000DH Dead Zone Setting (0~5%, Unit 1%)',
      0x0007: '0007H Factory Reset (Write 5 to reset, use with caution!)',
    },
  },
};
