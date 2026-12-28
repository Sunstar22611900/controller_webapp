import { type Locale, translate, type TranslationKey } from '../i18n';
import {
  type ControllerMode,
  getLocalizedRegisterDefinition,
  getPhysicalRangeLabel,
} from '../modbus/registers';

export type WizardStepId =
  | 'model'
  | 'connect'
  | 's_signal'
  | 's_limits'
  | 's_ramp'
  | 'd_mode'
  | '5_1g'
  | '5s_1g'
  | '6_1g'
  | '6_1g_sig1'
  | '6_1g_sig2'
  | '7_1g_no_fb'
  | '7_1g_fb'
  | '6_2g_indep'
  | '6_2g_link'
  | '6s_2g'
  | '7_2g_indep'
  | '7s1_2g'
  | '7s2_2g'
  | '8_2g'
  | '8_2g_sig1'
  | '8_2g_sig2'
  | '9_2g_no_a_fb'
  | '9_2g_a_fb'
  | '10_2g'
  | '10_2g_sig1'
  | '10_2g_sig2'
  | '11_2g_no_b_fb'
  | '11_2g_b_fb'
  | 'review';

export type DualCombinedMode = 1 | 2 | 3;

export const WIZARD_ZERO_DEFAULTS: Record<ControllerMode, Record<number, number>> = {
  single: {
    0x0008: 100, // 1.00 A
    0x0009: 0, // 0.00 A
    0x000a: 1, // 0.1 s
    0x000b: 1, // 0.1 s
    0x000d: 2, // 2 %
  },
  dual: {
    0x0010: 100, // 1.00 A
    0x0011: 0, // 0.00 A
    0x0012: 1, // 0.1 s
    0x0013: 1, // 0.1 s
    0x0014: 2, // 2 %
    0x0015: 14, // 140 Hz
    0x001a: 100, // 1.00 A
    0x001b: 0, // 0.00 A
    0x001c: 1, // 0.1 s
    0x001d: 1, // 0.1 s
    0x001e: 2, // 2 %
    0x001f: 14, // 140 Hz
  },
};

const STEP_TITLE_KEYS: Record<WizardStepId, TranslationKey> = {
  model: 'wizard.step.model',
  connect: 'wizard.step.connect',
  s_signal: 'wizard.step.s_signal',
  s_limits: 'wizard.step.s_limits',
  s_ramp: 'wizard.step.s_ramp',
  d_mode: 'wizard.step.d_mode',
  '5_1g': 'wizard.step.5_1g',
  '5s_1g': 'wizard.step.5s_1g',
  '6_1g': 'wizard.step.6_1g',
  '6_1g_sig1': 'wizard.step.6_1g_sig1',
  '6_1g_sig2': 'wizard.step.6_1g_sig2',
  '7_1g_no_fb': 'wizard.step.7_1g_no_fb',
  '7_1g_fb': 'wizard.step.7_1g_fb',
  '6_2g_indep': 'wizard.step.6_2g_indep',
  '6_2g_link': 'wizard.step.6_2g_link',
  '6s_2g': 'wizard.step.6s_2g',
  '7_2g_indep': 'wizard.step.7_2g_indep',
  '7s1_2g': 'wizard.step.7s1_2g',
  '7s2_2g': 'wizard.step.7s2_2g',
  '8_2g': 'wizard.step.8_2g',
  '8_2g_sig1': 'wizard.step.8_2g_sig1',
  '8_2g_sig2': 'wizard.step.8_2g_sig2',
  '9_2g_no_a_fb': 'wizard.step.9_2g_no_a_fb',
  '9_2g_a_fb': 'wizard.step.9_2g_a_fb',
  '10_2g': 'wizard.step.10_2g',
  '10_2g_sig1': 'wizard.step.10_2g_sig1',
  '10_2g_sig2': 'wizard.step.10_2g_sig2',
  '11_2g_no_b_fb': 'wizard.step.11_2g_no_b_fb',
  '11_2g_b_fb': 'wizard.step.11_2g_b_fb',
  review: 'wizard.step.review',
};

const STEP_REGISTERS: Record<WizardStepId, readonly number[]> = {
  model: [],
  connect: [],
  s_signal: [0x0003],
  s_limits: [0x0008, 0x0009, 0x000d],
  s_ramp: [0x000a, 0x000b],
  d_mode: [],
  '5_1g': [0x000e],
  '5s_1g': [0x0006],
  '6_1g': [0x000f],
  '6_1g_sig1': [0x0006],
  '6_1g_sig2': [0x0007],
  '7_1g_no_fb': [0x0010, 0x0011, 0x0012, 0x0013, 0x0014, 0x0015],
  '7_1g_fb': [0x0015],
  '6_2g_indep': [0x000e],
  '6_2g_link': [0x000e],
  '6s_2g': [0x0006],
  '7_2g_indep': [0x0018],
  '7s1_2g': [0x0006],
  '7s2_2g': [0x0007],
  '8_2g': [0x000f],
  '8_2g_sig1': [0x0006],
  '8_2g_sig2': [0x0007],
  '9_2g_no_a_fb': [0x0010, 0x0011, 0x0012, 0x0013, 0x0014, 0x0015],
  '9_2g_a_fb': [0x0015],
  '10_2g': [0x0019],
  '10_2g_sig1': [0x0006],
  '10_2g_sig2': [0x0007],
  '11_2g_no_b_fb': [0x001a, 0x001b, 0x001c, 0x001d, 0x001e, 0x001f],
  '11_2g_b_fb': [0x001f],
  review: [],
};

const COMBO_STEPS = new Set<WizardStepId>([
  's_signal',
  '5_1g',
  '5s_1g',
  '6_1g',
  '6_1g_sig1',
  '6_1g_sig2',
  '6_2g_indep',
  '6_2g_link',
  '6s_2g',
  '7_2g_indep',
  '7s1_2g',
  '7s2_2g',
  '8_2g',
  '8_2g_sig1',
  '8_2g_sig2',
  '10_2g',
  '10_2g_sig1',
  '10_2g_sig2',
]);

const CURVE_STEPS = new Set<WizardStepId>([
  's_limits',
  '7_1g_no_fb',
  '9_2g_no_a_fb',
  '11_2g_no_b_fb',
]);

export function getWizardStepTitle(
  stepId: WizardStepId,
  locale: Locale = 'zh-TW'
): string {
  return translate(locale, STEP_TITLE_KEYS[stepId]);
}

export function getStepRegisterAddrs(stepId: WizardStepId): readonly number[] {
  return STEP_REGISTERS[stepId];
}

export function isComboStep(stepId: WizardStepId): boolean {
  return COMBO_STEPS.has(stepId);
}

export function isCurveStep(stepId: WizardStepId): boolean {
  return CURVE_STEPS.has(stepId);
}

export function isNumericStep(stepId: WizardStepId): boolean {
  return STEP_REGISTERS[stepId].length > 0 && !COMBO_STEPS.has(stepId);
}

export function inferDualCombinedMode(
  params: Record<number, number>
): DualCombinedMode | 0 {
  const inputA = params[0x000e];
  const inputB = params[0x0018];
  if (inputB === undefined) return 0;
  if (inputB === 0) return 1;
  if (
    (inputA === 0 && inputB === 1) ||
    (inputA === 1 && inputB === 3)
  ) {
    return 3;
  }
  return 2;
}

export function getFilteredStepOptions(
  stepId: WizardStepId,
  mode: ControllerMode,
  params: Record<number, number>,
  locale: Locale = 'zh-TW'
): { validEntries: Array<[number, string]>; excludedCount: number } {
  const addr = STEP_REGISTERS[stepId][0];
  if (addr === undefined) {
    return { validEntries: [], excludedCount: 0 };
  }
  const def = getLocalizedRegisterDefinition(mode, addr, locale);
  if (!def?.options) {
    return { validEntries: [], excludedCount: 0 };
  }

  const excluded = new Set<number>();
  if (stepId === '6_1g') {
    if (params[0x000e] === 0) excluded.add(1);
  } else if (stepId === '7_2g_indep') {
    excluded.add(0);
    if (params[0x000e] === 0) excluded.add(1);
    if (params[0x000e] === 1) excluded.add(3);
  } else if (stepId === '8_2g') {
    if (params[0x000e] === 0 || params[0x0018] === 1) excluded.add(1);
    if (params[0x0018] === 2) excluded.add(2);
  } else if (stepId === '10_2g') {
    if (
      params[0x000e] === 0 ||
      params[0x0018] === 1 ||
      params[0x000f] === 1
    ) {
      excluded.add(1);
    }
    if (params[0x0018] === 2 || params[0x000f] === 2) {
      excluded.add(2);
    }
  }

  const allEntries = Object.entries(def.options)
    .map(([k, label]): [number, string] => [Number(k), label])
    .sort((a, b) => a[0] - b[0]);

  const validEntries = allEntries.filter(([key]) => !excluded.has(key));
  return {
    validEntries,
    excludedCount: allEntries.length - validEntries.length,
  };
}

export function getNextWizardStep(
  stepId: WizardStepId,
  mode: ControllerMode,
  combinedMode: DualCombinedMode | 0,
  params: Record<number, number>
): WizardStepId {
  switch (stepId) {
    case 'model':
      return 'connect';
    case 'connect':
      return mode === 'single' ? 's_signal' : 'd_mode';
    case 's_signal':
      return 's_limits';
    case 's_limits':
      return 's_ramp';
    case 's_ramp':
      return 'review';
    case 'd_mode':
      if (combinedMode === 1) return '5_1g';
      if (combinedMode === 3) return '6_2g_link';
      return '6_2g_indep';
    case '5_1g':
      return params[0x000e] === 0 ? '5s_1g' : '6_1g';
    case '5s_1g':
      return '6_1g';
    case '6_1g': {
      const fb = params[0x000f];
      if (fb === 0) return '7_1g_no_fb';
      if (fb === 1) return '6_1g_sig1';
      if (fb === 2) return '6_1g_sig2';
      return '7_1g_fb';
    }
    case '6_1g_sig1':
    case '6_1g_sig2':
      return '7_1g_fb';
    case '7_1g_no_fb':
    case '7_1g_fb':
      return 'review';
    case '6_2g_indep':
      return params[0x000e] === 0 ? '6s_2g' : '7_2g_indep';
    case '6_2g_link':
      return params[0x000e] === 0 ? '6s_2g' : '8_2g';
    case '6s_2g':
      return combinedMode === 3 ? '8_2g' : '7_2g_indep';
    case '7_2g_indep': {
      const inpB = params[0x0018];
      if (inpB === 1) return '7s1_2g';
      if (inpB === 2) return '7s2_2g';
      return '8_2g';
    }
    case '7s1_2g':
    case '7s2_2g':
      return '8_2g';
    case '8_2g': {
      const fbA = params[0x000f];
      if (fbA === 0) return '9_2g_no_a_fb';
      if (fbA === 1) return '8_2g_sig1';
      if (fbA === 2) return '8_2g_sig2';
      return '9_2g_a_fb';
    }
    case '8_2g_sig1':
    case '8_2g_sig2':
      return '9_2g_a_fb';
    case '9_2g_no_a_fb':
    case '9_2g_a_fb':
      return '10_2g';
    case '10_2g': {
      const fbB = params[0x0019];
      if (fbB === 0) return '11_2g_no_b_fb';
      if (fbB === 1) return '10_2g_sig1';
      if (fbB === 2) return '10_2g_sig2';
      return '11_2g_b_fb';
    }
    case '10_2g_sig1':
    case '10_2g_sig2':
      return '11_2g_b_fb';
    case '11_2g_no_b_fb':
    case '11_2g_b_fb':
    case 'review':
      return 'review';
  }
}

export function validateWizardStepInputs(
  stepId: WizardStepId,
  mode: ControllerMode,
  drafts: Record<number, string>,
  params: Record<number, number>,
  locale: Locale = 'zh-TW'
): { parsedRaw: Record<number, number>; errors: Record<number, string> } {
  const addrs = STEP_REGISTERS[stepId];
  const parsedRaw: Record<number, number> = {};
  const errors: Record<number, string> = {};

  for (const addr of addrs) {
    const def = getLocalizedRegisterDefinition(mode, addr, locale);
    if (!def) continue;
    const rawStr = (drafts[addr] ?? '').trim();
    if (rawStr === '') {
      errors[addr] = translate(locale, 'wizard.errEmptyInput');
      continue;
    }

    const num = Number(rawStr);
    if (!Number.isFinite(num)) {
      errors[addr] = translate(locale, 'params.errInvalidNumber');
      continue;
    }

    const scale = def.scale ?? 1;
    const raw = Math.round(num / scale);
    const isStepAligned = Math.abs(num - raw * scale) <= 1e-6;
    const outOfRange =
      (def.min !== undefined && (raw < def.min || num < def.min * scale - 1e-6)) ||
      (def.max !== undefined && (raw > def.max || num > def.max * scale + 1e-6));

    const stepVal = def.step ?? scale;
    const stepLabel = def.unit ? `${stepVal} ${def.unit}` : String(stepVal);
    const rangeLabel = getPhysicalRangeLabel(def);

    if (outOfRange && !isStepAligned) {
      errors[addr] = rangeLabel
        ? translate(locale, 'params.errRangeAndStep', {
            range: rangeLabel,
            step: stepLabel,
          })
        : translate(locale, 'params.errNoRangeAndStep', { step: stepLabel });
      continue;
    }
    if (outOfRange) {
      errors[addr] = rangeLabel
        ? translate(locale, 'params.errOutOfRangeRange', { range: rangeLabel })
        : translate(locale, 'params.errOutOfRangeVal');
      continue;
    }
    if (!isStepAligned) {
      errors[addr] = translate(locale, 'params.errStepUnit', {
        step: stepLabel,
      });
      continue;
    }

    parsedRaw[addr] = raw;
  }

  const pairs =
    mode === 'dual'
      ? [
          { minAddr: 0x0011, maxAddr: 0x0010 },
          { minAddr: 0x001b, maxAddr: 0x001a },
        ]
      : [{ minAddr: 0x0009, maxAddr: 0x0008 }];

  for (const pair of pairs) {
    if (!addrs.includes(pair.minAddr) && !addrs.includes(pair.maxAddr)) continue;
    const minRaw = parsedRaw[pair.minAddr] ?? params[pair.minAddr];
    const maxRaw = parsedRaw[pair.maxAddr] ?? params[pair.maxAddr];
    if (minRaw !== undefined && maxRaw !== undefined && maxRaw - minRaw < 10) {
      const maxAllowedMin = ((maxRaw - 10) / 100).toFixed(2);
      const minAllowedMax = ((minRaw + 10) / 100).toFixed(2);
      if (addrs.includes(pair.minAddr)) {
        errors[pair.minAddr] = translate(locale, 'wizard.errWizardMinGap', {
          limit: maxAllowedMin,
        });
      }
      if (addrs.includes(pair.maxAddr)) {
        errors[pair.maxAddr] = translate(locale, 'wizard.errWizardMaxGap', {
          limit: minAllowedMax,
        });
      }
    }
  }

  return { parsedRaw, errors };
}
