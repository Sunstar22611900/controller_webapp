import { type ControllerMode, getDualControlTopology } from './registers';
import {
  type PanelDeviceSnapshot,
  type SingleInternalComm,
  type VirtualModbusClient,
} from './virtualModbusClient';

export interface DigitCell {
  char: string;
  dp: boolean;
}

export interface SevenSegSegments {
  a: boolean;
  b: boolean;
  c: boolean;
  d: boolean;
  e: boolean;
  f: boolean;
  g: boolean;
}

const seg = (
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
  g: number
): SevenSegSegments => ({
  a: a === 1,
  b: b === 1,
  c: c === 1,
  d: d === 1,
  e: e === 1,
  f: f === 1,
  g: g === 1,
});

export const SEVEN_SEG_MAP: Record<string, SevenSegSegments> = {
  '0': seg(1, 1, 1, 1, 1, 1, 0),
  '1': seg(0, 1, 1, 0, 0, 0, 0),
  '2': seg(1, 1, 0, 1, 1, 0, 1),
  '3': seg(1, 1, 1, 1, 0, 0, 1),
  '4': seg(0, 1, 1, 0, 0, 1, 1),
  '5': seg(1, 0, 1, 1, 0, 1, 1),
  '6': seg(1, 0, 1, 1, 1, 1, 1),
  '7': seg(1, 1, 1, 0, 0, 0, 0),
  '8': seg(1, 1, 1, 1, 1, 1, 1),
  '9': seg(1, 1, 1, 1, 0, 1, 1),
  A: seg(1, 1, 1, 0, 1, 1, 1),
  b: seg(0, 0, 1, 1, 1, 1, 1),
  C: seg(1, 0, 0, 1, 1, 1, 0),
  c: seg(0, 0, 0, 1, 1, 0, 1),
  d: seg(0, 1, 1, 1, 1, 0, 1),
  E: seg(1, 0, 0, 1, 1, 1, 1),
  F: seg(1, 0, 0, 0, 1, 1, 1),
  H: seg(0, 1, 1, 0, 1, 1, 1),
  I: seg(0, 1, 1, 0, 0, 0, 0),
  L: seg(0, 0, 0, 1, 1, 1, 0),
  n: seg(0, 0, 1, 0, 1, 0, 1),
  o: seg(0, 0, 1, 1, 1, 0, 1),
  P: seg(1, 1, 0, 0, 1, 1, 1),
  r: seg(0, 0, 0, 0, 1, 0, 1),
  S: seg(1, 0, 1, 1, 0, 1, 1),
  t: seg(0, 0, 0, 1, 1, 1, 1),
  U: seg(0, 1, 1, 1, 1, 1, 0),
  '-': seg(0, 0, 0, 0, 0, 0, 1),
  ' ': seg(0, 0, 0, 0, 0, 0, 0),
};

export function parseSevenSegText(
  text: string
): [DigitCell, DigitCell, DigitCell] {
  const cells: DigitCell[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '.') {
      if (cells.length > 0) {
        cells[cells.length - 1].dp = true;
      } else {
        cells.push({ char: ' ', dp: true });
      }
    } else {
      cells.push({ char: ch, dp: false });
    }
  }
  while (cells.length < 3) {
    cells.unshift({ char: ' ', dp: false });
  }
  const tail = cells.slice(-3);
  return [tail[0], tail[1], tail[2]];
}

export function formatThreeDigitFloat(val: number): string {
  const clamped = Math.max(0, val);
  return clamped >= 9.995 ? clamped.toFixed(1) : clamped.toFixed(2);
}

function formatAnalogInputSevenSeg(
  signalType: number,
  pctTenths: number
): string {
  const ratio = Math.max(0, Math.min(1, pctTenths / 1000));
  if (signalType === 0) {
    return formatThreeDigitFloat(ratio * 10);
  }
  if (signalType === 1) {
    return (ratio * 5).toFixed(2);
  }
  return formatThreeDigitFloat(4 + ratio * 16);
}

export function computeNormalSevenSeg(
  snapshot: PanelDeviceSnapshot,
  pctPreviewActive: boolean
): string {
  if (!snapshot.powered) return '   ';

  const regs = snapshot.ramRegs;
  if (snapshot.mode === 'single') {
    const status = regs[0x0002] ?? 0;
    if (status === 4) return 'E31';
    if (status === 3) return 'E30';
    if (status === 2) return 'E11';
    if (status === 1) return 'E10';
    if (status === 5) return 'E80';

    const pds = regs[0x0005] ?? 0;
    const pai = regs[0x0003] ?? 0;
    if (pds === 0 && pai === 4 && pctPreviewActive) {
      return String(regs[0x0006] ?? 0).padStart(3, ' ');
    }
    if (pds === 0) {
      return ((regs[0x0000] ?? 0) / 100).toFixed(2);
    }
    if (pds === 1) {
      const sigTenths = regs[0x0001] ?? 0;
      if (pai === 0 || pai === 1 || pai === 2) {
        return formatAnalogInputSevenSeg(pai, sigTenths);
      }
      return String(Math.round(sigTenths / 10)).padStart(3, ' ');
    }
    return '   ';
  }

  // Dual mode fault priority: E13 > E23 > E12 > E22 > E11 > E21 > E10 > E20
  const statusA = regs[0x0002] ?? 0;
  const statusB = regs[0x0005] ?? 0;
  if (statusA === 4) return 'E13';
  if (statusB === 4) return 'E23';
  if (statusA === 3) return 'E12';
  if (statusB === 3) return 'E22';
  if (statusA === 2) return 'E11';
  if (statusB === 2) return 'E21';
  if (statusA === 1) return 'E10';
  if (statusB === 1) return 'E20';

  const pds = regs[0x0008] ?? 0;
  if (pds === 0) {
    return ((regs[0x0000] ?? 0) / 100).toFixed(2);
  }
  if (pds === 1) {
    const aIn = regs[0x000e] ?? 0;
    const sigTenths = regs[0x0001] ?? 0;
    if (aIn === 0) {
      return formatAnalogInputSevenSeg(regs[0x0006] ?? 0, sigTenths);
    }
    return String(Math.round(sigTenths / 10)).padStart(3, '0');
  }
  if (pds === 2) {
    return ((regs[0x0003] ?? 0) / 100).toFixed(2);
  }
  if (pds === 3) {
    const bIn = regs[0x0018] ?? 0;
    const sigTenths = regs[0x0004] ?? 0;
    if (bIn === 0) return '000';
    if (bIn === 1) {
      return formatAnalogInputSevenSeg(regs[0x0006] ?? 0, sigTenths);
    }
    if (bIn === 2) {
      return formatAnalogInputSevenSeg(regs[0x0007] ?? 0, sigTenths);
    }
    return String(Math.round(sigTenths / 10)).padStart(3, '0');
  }
  return '   ';
}

export type PanelLedColor = 'off' | 'yellow' | 'green' | 'red';

export interface PanelLedState {
  color: PanelLedColor;
  blink: boolean;
  labelKey:
    | 'demo.panelLedOff'
    | 'demo.panelLedMode1'
    | 'demo.panelLedMode2'
    | 'demo.panelLedMode3'
    | 'demo.panelLedOk'
    | 'demo.panelLedFault'
    | 'demo.panelLedSingleOff'
    | 'demo.panelLedEnWait'
    | 'demo.panelLedEnActive';
}

export function computeLedState(snapshot: PanelDeviceSnapshot): PanelLedState {
  if (!snapshot.powered) {
    return { color: 'off', blink: false, labelKey: 'demo.panelLedOff' };
  }

  if (snapshot.mode === 'dual') {
    const topo = getDualControlTopology(
      snapshot.ramRegs[0x000e],
      snapshot.ramRegs[0x0018]
    );
    if (topo === 'mode1') {
      return { color: 'yellow', blink: false, labelKey: 'demo.panelLedMode1' };
    }
    if (topo === 'mode3') {
      return { color: 'red', blink: false, labelKey: 'demo.panelLedMode3' };
    }
    return { color: 'green', blink: false, labelKey: 'demo.panelLedMode2' };
  }

  const peaEnabled = (snapshot.ramRegs[0x0004] ?? 0) === 1;
  if (peaEnabled && snapshot.singleEnGrounded) {
    return { color: 'green', blink: false, labelKey: 'demo.panelLedEnActive' };
  }
  if (peaEnabled && !snapshot.singleEnGrounded) {
    return { color: 'off', blink: false, labelKey: 'demo.panelLedEnWait' };
  }
  return { color: 'off', blink: false, labelKey: 'demo.panelLedSingleOff' };
}

export type PanelMenuGroup = 'general' | 'pid';

export type PanelParamKind =
  | 'register'
  | 'singleSlave'
  | 'singleBaud'
  | 'actionSave'
  | 'actionReset'
  | 'actionClear';

export interface PanelParamDescriptor {
  code: string;
  menuGroup: PanelMenuGroup;
  kind: PanelParamKind;
  addr?: number;
  min: number;
  max: number;
  step?: number;
  getBounds?: (regs: readonly number[]) => { min: number; max: number };
  formatDisplay: (raw: number) => string;
}

const formatHundredths = (raw: number): string => (raw / 100).toFixed(2);
const formatTenths = (raw: number): string => (raw / 10).toFixed(1);
const formatInt = (raw: number): string => String(raw);
const formatSlave3 = (raw: number): string => String(raw).padStart(3, '0');
const formatFreq10 = (raw: number): string => {
  const hz = raw * 10;
  return hz >= 1000 ? 'A00' : String(hz);
};
const formatPidValue = (raw: number): string =>
  raw >= 1000 ? 'A00' : String(raw);

const BAUD_DISPLAY: Record<number, string> = {
  0: '4.8',
  1: '9.6',
  2: '19.2',
  3: '38.4',
  4: '57.6',
};
const formatBaud = (raw: number): string => BAUD_DISPLAY[raw] ?? '19.2';

const SINGLE_PAI_DISPLAY: Record<number, string> = {
  0: '10',
  1: '5',
  2: '420',
  3: '485',
  4: 'PCt',
};

const DUAL_SIG_DISPLAY: Record<number, string> = {
  0: '10',
  1: '5',
  2: '420',
};

const DUAL_AIN_DISPLAY: Record<number, string> = {
  0: 'PA1',
  1: '481',
};

const DUAL_BIN_DISPLAY: Record<number, string> = {
  0: 'oFF',
  1: 'PA1',
  2: 'PA2',
  3: '481',
  4: '482',
};

export const SINGLE_PANEL_MENU: readonly PanelParamDescriptor[] = [
  {
    code: 'PIH',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0008,
    min: 20,
    max: 300,
    getBounds: (regs) => ({ min: Math.max(20, (regs[0x0009] ?? 0) + 10), max: 300 }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'PIL',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0009,
    min: 0,
    max: 100,
    getBounds: (regs) => ({ min: 0, max: Math.min(100, (regs[0x0008] ?? 100) - 10) }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'PrU',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000a,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'Prd',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000b,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'PEA',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0004,
    min: 0,
    max: 1,
    formatDisplay: formatInt,
  },
  {
    code: 'PAI',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0003,
    min: 0,
    max: 4,
    formatDisplay: (raw) => SINGLE_PAI_DISPLAY[raw] ?? String(raw),
  },
  {
    code: 'PdF',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000c,
    min: 7,
    max: 35,
    formatDisplay: formatFreq10,
  },
  {
    code: 'Pcd',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000d,
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'PdS',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0005,
    min: 0,
    max: 2,
    formatDisplay: formatInt,
  },
  {
    code: 'PSA',
    menuGroup: 'general',
    kind: 'actionSave',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'PrF',
    menuGroup: 'general',
    kind: 'actionReset',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'PcL',
    menuGroup: 'general',
    kind: 'actionClear',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'Adr',
    menuGroup: 'general',
    kind: 'singleSlave',
    min: 1,
    max: 247,
    formatDisplay: formatSlave3,
  },
  {
    code: 'bdr',
    menuGroup: 'general',
    kind: 'singleBaud',
    min: 0,
    max: 4,
    formatDisplay: formatBaud,
  },
];

export const DUAL_PANEL_MENU: readonly PanelParamDescriptor[] = [
  {
    code: 'AIH',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0010,
    min: 20,
    max: 300,
    getBounds: (regs) => ({ min: Math.max(20, (regs[0x0011] ?? 0) + 10), max: 300 }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'AIL',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0011,
    min: 0,
    max: 100,
    getBounds: (regs) => ({ min: 0, max: Math.min(100, (regs[0x0010] ?? 100) - 10) }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'ArU',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0012,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'Ard',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0013,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'Acd',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0014,
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'AIn',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000e,
    min: 0,
    max: 1,
    formatDisplay: (raw) => DUAL_AIN_DISPLAY[raw] ?? String(raw),
  },
  {
    code: 'APF',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0015,
    min: 7,
    max: 100,
    formatDisplay: formatFreq10,
  },
  {
    code: 'AdF',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0016,
    min: 7,
    max: 50,
    formatDisplay: formatFreq10,
  },
  {
    code: 'AdA',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0017,
    min: 0,
    max: 25,
    formatDisplay: formatInt,
  },
  {
    code: 'bIH',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001a,
    min: 20,
    max: 300,
    getBounds: (regs) => ({ min: Math.max(20, (regs[0x001b] ?? 0) + 10), max: 300 }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'bIL',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001b,
    min: 0,
    max: 100,
    getBounds: (regs) => ({ min: 0, max: Math.min(100, (regs[0x001a] ?? 100) - 10) }),
    formatDisplay: formatHundredths,
  },
  {
    code: 'brU',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001c,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'brd',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001d,
    min: 1,
    max: 50,
    formatDisplay: formatTenths,
  },
  {
    code: 'bcd',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001e,
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'bIn',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0018,
    min: 0,
    max: 4,
    formatDisplay: (raw) => DUAL_BIN_DISPLAY[raw] ?? String(raw),
  },
  {
    code: 'bPF',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x001f,
    min: 7,
    max: 100,
    formatDisplay: formatFreq10,
  },
  {
    code: 'bdF',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0020,
    min: 7,
    max: 50,
    formatDisplay: formatFreq10,
  },
  {
    code: 'bdA',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0021,
    min: 0,
    max: 25,
    formatDisplay: formatInt,
  },
  {
    code: 'PA1',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0006,
    min: 0,
    max: 2,
    formatDisplay: (raw) => DUAL_SIG_DISPLAY[raw] ?? String(raw),
  },
  {
    code: 'PA2',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0007,
    min: 0,
    max: 2,
    formatDisplay: (raw) => DUAL_SIG_DISPLAY[raw] ?? String(raw),
  },
  {
    code: 'PdS',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x0008,
    min: 0,
    max: 4,
    formatDisplay: formatInt,
  },
  {
    code: 'PSA',
    menuGroup: 'general',
    kind: 'actionSave',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'PrF',
    menuGroup: 'general',
    kind: 'actionReset',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'PcL',
    menuGroup: 'general',
    kind: 'actionClear',
    min: 0,
    max: 5,
    formatDisplay: formatInt,
  },
  {
    code: 'Adr',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000b,
    min: 1,
    max: 247,
    formatDisplay: formatSlave3,
  },
  {
    code: 'bdr',
    menuGroup: 'general',
    kind: 'register',
    addr: 0x000c,
    min: 0,
    max: 4,
    formatDisplay: formatBaud,
  },
];

export const DUAL_PID_MENU: readonly PanelParamDescriptor[] = [
  {
    code: 'P-1',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0022,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
  {
    code: '1-1',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0023,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
  {
    code: 'd-1',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0024,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
  {
    code: 'P-2',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0025,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
  {
    code: '1-2',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0026,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
  {
    code: 'd-2',
    menuGroup: 'pid',
    kind: 'register',
    addr: 0x0027,
    min: 0,
    max: 1000,
    formatDisplay: formatPidValue,
  },
];

export function getMenuDescriptors(
  mode: ControllerMode,
  menuGroup: PanelMenuGroup
): readonly PanelParamDescriptor[] {
  if (mode === 'single') return SINGLE_PANEL_MENU;
  return menuGroup === 'pid' ? DUAL_PID_MENU : DUAL_PANEL_MENU;
}

export type PanelScreenMode = 'off' | 'normal' | 'paramSelect' | 'valueEdit';

export interface PanelState {
  screen: PanelScreenMode;
  menuGroup: PanelMenuGroup;
  selectedIndex: number;
  lastGeneralIndex: number;
  draftValue: number;
  pctPreviewUntilMs: number;
  lastActivityMs: number;
}

export type PanelEvent =
  | { type: 'POWER_CHANGED'; powered: boolean; nowMs: number }
  | { type: 'MODE_CHANGED'; powered: boolean; nowMs: number }
  | { type: 'SET_SHORT'; nowMs: number }
  | { type: 'SET_HOLD_2S'; nowMs: number }
  | { type: 'UP_STEP'; nowMs: number; repeatStep?: number }
  | { type: 'DOWN_STEP'; nowMs: number; repeatStep?: number }
  | { type: 'UP_HOLD_2S'; nowMs: number }
  | { type: 'TICK'; nowMs: number };

const MENU_IDLE_TIMEOUT_MS = 60_000;
const PCT_PREVIEW_MS = 3_000;

export function createInitialPanelState(
  powered: boolean,
  nowMs: number
): PanelState {
  return {
    screen: powered ? 'normal' : 'off',
    menuGroup: 'general',
    selectedIndex: 0,
    lastGeneralIndex: 0,
    draftValue: 0,
    pctPreviewUntilMs: 0,
    lastActivityMs: nowMs,
  };
}

function getBoundsForParam(
  desc: PanelParamDescriptor,
  regs: readonly number[]
): { min: number; max: number } {
  return desc.getBounds ? desc.getBounds(regs) : { min: desc.min, max: desc.max };
}

function readParamValue(
  desc: PanelParamDescriptor,
  regs: readonly number[],
  singleComm: SingleInternalComm
): number {
  if (desc.kind === 'register' && desc.addr !== undefined) {
    return regs[desc.addr] ?? desc.min;
  }
  if (desc.kind === 'singleSlave') return singleComm.slaveId;
  if (desc.kind === 'singleBaud') return singleComm.baudCode;
  return 0;
}

function stepWrapped(
  current: number,
  delta: number,
  min: number,
  max: number
): number {
  const span = max - min + 1;
  if (span <= 0) return min;
  const offset = (((current - min + delta) % span) + span) % span;
  return min + offset;
}

export function reducePanelEvent(
  state: PanelState,
  event: PanelEvent,
  snapshot: PanelDeviceSnapshot,
  client: VirtualModbusClient
): PanelState {
  if (event.type === 'POWER_CHANGED' || event.type === 'MODE_CHANGED') {
    return createInitialPanelState(event.powered, event.nowMs);
  }

  if (!snapshot.powered || state.screen === 'off') {
    return { ...state, screen: 'off' };
  }

  if (event.type === 'TICK') {
    if (
      (state.screen === 'paramSelect' || state.screen === 'valueEdit') &&
      event.nowMs - state.lastActivityMs >= MENU_IDLE_TIMEOUT_MS
    ) {
      return {
        ...state,
        screen: 'normal',
        menuGroup: 'general',
      };
    }
    return state;
  }

  const list = getMenuDescriptors(snapshot.mode, state.menuGroup);
  const currentDesc = list[state.selectedIndex] ?? list[0];

  if (state.screen === 'normal') {
    if (event.type === 'SET_HOLD_2S') {
      const targetList = getMenuDescriptors(snapshot.mode, 'general');
      const idx = Math.max(
        0,
        Math.min(targetList.length - 1, state.lastGeneralIndex)
      );
      return {
        ...state,
        screen: 'paramSelect',
        menuGroup: 'general',
        selectedIndex: idx,
        lastGeneralIndex: idx,
        lastActivityMs: event.nowMs,
      };
    }

    if (
      (event.type === 'UP_STEP' || event.type === 'DOWN_STEP') &&
      snapshot.mode === 'single' &&
      (snapshot.ramRegs[0x0003] ?? 0) === 4
    ) {
      const step = event.repeatStep ?? 1;
      const delta = event.type === 'UP_STEP' ? step : -step;
      const cur = snapshot.ramRegs[0x0006] ?? 0;
      const next = Math.max(0, Math.min(100, cur + delta));
      if (next !== cur) {
        client.panelWriteRegister(0x0006, next);
      }
      return {
        ...state,
        pctPreviewUntilMs:
          (snapshot.ramRegs[0x0005] ?? 0) === 0
            ? event.nowMs + PCT_PREVIEW_MS
            : state.pctPreviewUntilMs,
      };
    }

    return state;
  }

  if (state.screen === 'paramSelect') {
    if (event.type === 'SET_HOLD_2S') {
      return {
        ...state,
        screen: 'normal',
        menuGroup: 'general',
        lastActivityMs: event.nowMs,
      };
    }

    if (event.type === 'UP_HOLD_2S' && snapshot.mode === 'dual') {
      const nextGroup: PanelMenuGroup =
        state.menuGroup === 'general' ? 'pid' : 'general';
      const nextIndex = nextGroup === 'general' ? state.lastGeneralIndex : 0;
      return {
        ...state,
        menuGroup: nextGroup,
        selectedIndex: nextIndex,
        lastActivityMs: event.nowMs,
      };
    }

    if (event.type === 'UP_STEP' || event.type === 'DOWN_STEP') {
      const delta = event.type === 'UP_STEP' ? 1 : -1;
      const nextIdx =
        (((state.selectedIndex + delta) % list.length) + list.length) %
        list.length;
      return {
        ...state,
        selectedIndex: nextIdx,
        lastGeneralIndex:
          state.menuGroup === 'general' ? nextIdx : state.lastGeneralIndex,
        lastActivityMs: event.nowMs,
      };
    }

    if (event.type === 'SET_SHORT' && currentDesc) {
      const bounds = getBoundsForParam(currentDesc, snapshot.ramRegs);
      const raw = readParamValue(
        currentDesc,
        snapshot.ramRegs,
        snapshot.singleComm
      );
      const clamped = Math.max(bounds.min, Math.min(bounds.max, raw));
      return {
        ...state,
        screen: 'valueEdit',
        draftValue: clamped,
        lastActivityMs: event.nowMs,
      };
    }

    return state;
  }

  // state.screen === 'valueEdit'
  if (event.type === 'SET_HOLD_2S') {
    return {
      ...state,
      screen: 'normal',
      menuGroup: 'general',
      lastActivityMs: event.nowMs,
    };
  }

  if (!currentDesc) return state;
  const bounds = getBoundsForParam(currentDesc, snapshot.ramRegs);
  const isActionItem =
    currentDesc.kind === 'actionSave' ||
    currentDesc.kind === 'actionReset' ||
    currentDesc.kind === 'actionClear';

  if (event.type === 'UP_STEP' || event.type === 'DOWN_STEP') {
    if (isActionItem) {
      const delta = event.type === 'UP_STEP' ? 1 : -1;
      const nextVal = Math.max(0, Math.min(5, state.draftValue + delta));
      if (nextVal === 5) {
        if (currentDesc.kind === 'actionSave') {
          client.panelSaveToFlash();
          return {
            ...state,
            screen: 'normal',
            menuGroup: 'general',
            lastActivityMs: event.nowMs,
          };
        }
        if (currentDesc.kind === 'actionReset') {
          client.panelFactoryReset();
          return {
            ...state,
            screen: 'normal',
            menuGroup: 'general',
            lastGeneralIndex: 0,
            selectedIndex: 0,
            lastActivityMs: event.nowMs,
          };
        }
        client.panelClearFaults();
        return {
          ...state,
          screen: 'normal',
          menuGroup: 'general',
          lastActivityMs: event.nowMs,
        };
      }
      return {
        ...state,
        draftValue: nextVal,
        lastActivityMs: event.nowMs,
      };
    }

    const baseStep = currentDesc.step ?? 1;
    const mult = event.repeatStep ?? 1;
    const delta =
      (event.type === 'UP_STEP' ? 1 : -1) * baseStep * mult;
    return {
      ...state,
      draftValue: stepWrapped(state.draftValue, delta, bounds.min, bounds.max),
      lastActivityMs: event.nowMs,
    };
  }

  if (event.type === 'SET_SHORT') {
    const val = Math.max(bounds.min, Math.min(bounds.max, state.draftValue));
    if (isActionItem) {
      return { ...state, screen: 'paramSelect', lastActivityMs: event.nowMs };
    }

    if (currentDesc.kind === 'register' && currentDesc.addr !== undefined) {
      client.panelWriteRegister(currentDesc.addr, val);
    } else if (currentDesc.kind === 'singleSlave') {
      client.panelWriteSingleComm({ slaveId: val });
    } else if (currentDesc.kind === 'singleBaud') {
      client.panelWriteSingleComm({ baudCode: val });
    }

    return {
      ...state,
      screen: 'paramSelect',
      lastActivityMs: event.nowMs,
    };
  }

  return state;
}

export function getActiveSevenSegText(
  state: PanelState,
  snapshot: PanelDeviceSnapshot,
  nowMs: number
): string {
  if (!snapshot.powered || state.screen === 'off') return '   ';
  if (state.screen === 'paramSelect') {
    const list = getMenuDescriptors(snapshot.mode, state.menuGroup);
    return list[state.selectedIndex]?.code ?? '---';
  }
  if (state.screen === 'valueEdit') {
    const list = getMenuDescriptors(snapshot.mode, state.menuGroup);
    const desc = list[state.selectedIndex];
    return desc ? desc.formatDisplay(state.draftValue) : '---';
  }
  const pctPreviewActive = nowMs < state.pctPreviewUntilMs;
  return computeNormalSevenSeg(snapshot, pctPreviewActive);
}
