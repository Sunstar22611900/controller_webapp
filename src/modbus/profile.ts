import { type Locale, translate } from '../i18n';
import {
  type ControllerMode,
  getRegisterDefinition,
  getRegisters,
} from './registers';

export interface ControllerProfile {
  schemaVersion: 1;
  app: 'sunstar-modbus-webapp';
  mode: ControllerMode;
  exportedAt: string;
  slaveId: number;
  registers: Record<string, number>;
}

export interface ParsedProfileResult {
  values: Record<number, number>;
  count: number;
  skipped: number;
}

function formatAddrKey(addr: number): string {
  return `${addr.toString(16).toUpperCase().padStart(4, '0')}H`;
}

function parseAddrKey(key: string): number | null {
  const match = /^(?:0x)?([0-9a-f]{1,4})h?$/i.exec(key.trim());
  if (!match) return null;
  const addr = parseInt(match[1], 16);
  return Number.isNaN(addr) ? null : addr;
}

export function buildControllerProfile(
  mode: ControllerMode,
  values: Record<number, number>,
  slaveId: number
): ControllerProfile {
  const registers: Record<string, number> = {};
  for (const def of getRegisters(mode)) {
    if (def.access !== 'RW' || def.isFactoryReset) continue;
    const raw = values[def.addr];
    if (raw !== undefined) {
      registers[formatAddrKey(def.addr)] = raw;
    }
  }

  return {
    schemaVersion: 1,
    app: 'sunstar-modbus-webapp',
    mode,
    exportedAt: new Date().toISOString(),
    slaveId,
    registers,
  };
}

export function downloadProfileJson(profile: ControllerProfile): void {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `sunstar-${profile.mode}-profile-${stamp}.json`;

  const blob = new Blob([JSON.stringify(profile, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseProfileJson(
  text: string,
  expectedMode: ControllerMode,
  locale: Locale = 'zh-TW'
): ParsedProfileResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(translate(locale, 'profile.errParseJson'));
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(translate(locale, 'profile.errRootObject'));
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.mode !== 'dual' && obj.mode !== 'single') {
    throw new Error(translate(locale, 'profile.errMissingMode'));
  }

  if (obj.mode !== expectedMode) {
    const actualLabel = translate(
      locale,
      obj.mode === 'dual' ? 'profile.modeDualName' : 'profile.modeSingleName'
    );
    const expectedLabel = translate(
      locale,
      expectedMode === 'dual' ? 'profile.modeDualName' : 'profile.modeSingleName'
    );
    throw new Error(
      translate(locale, 'profile.errModeMismatch', {
        actual: actualLabel,
        expected: expectedLabel,
      })
    );
  }

  if (
    typeof obj.registers !== 'object' ||
    obj.registers === null ||
    Array.isArray(obj.registers)
  ) {
    throw new Error(translate(locale, 'profile.errMissingRegisters'));
  }

  const values: Record<number, number> = {};
  let count = 0;
  let skipped = 0;

  for (const [key, rawVal] of Object.entries(obj.registers as Record<string, unknown>)) {
    const addr = parseAddrKey(key);
    if (addr === null || typeof rawVal !== 'number' || !Number.isInteger(rawVal)) {
      skipped += 1;
      continue;
    }

    const def = getRegisterDefinition(expectedMode, addr);
    if (!def || def.access !== 'RW' || def.isFactoryReset) {
      skipped += 1;
      continue;
    }

    if (rawVal < 0 || rawVal > 65535) {
      skipped += 1;
      continue;
    }
    if (def.min !== undefined && rawVal < def.min) {
      skipped += 1;
      continue;
    }
    if (def.max !== undefined && rawVal > def.max) {
      skipped += 1;
      continue;
    }

    values[addr] = rawVal;
    count += 1;
  }

  if (count === 0) {
    throw new Error(translate(locale, 'profile.errNoValidParams'));
  }

  return { values, count, skipped };
}
