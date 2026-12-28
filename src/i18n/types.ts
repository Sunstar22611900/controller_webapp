export type Locale = 'zh-TW' | 'zh-CN' | 'en';

export type TranslationParams = Record<string, string | number>;

export const LOCALE_STORAGE_KEY = 'sunstar-modbus-webapp:locale:v1';

export const LOCALE_OPTIONS: readonly {
  locale: Locale;
  shortLabel: string;
  label: string;
  htmlLang: string;
}[] = [
  { locale: 'zh-TW', shortLabel: '繁中', label: '繁體中文', htmlLang: 'zh-Hant' },
  { locale: 'zh-CN', shortLabel: '简中', label: '简体中文', htmlLang: 'zh-Hans' },
  { locale: 'en', shortLabel: 'EN', label: 'English', htmlLang: 'en' },
];
