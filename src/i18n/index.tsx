import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { TRANSLATIONS, type TranslationKey } from './translations';
import {
  type Locale,
  LOCALE_OPTIONS,
  LOCALE_STORAGE_KEY,
  type TranslationParams,
} from './types';

export { LOCALE_OPTIONS };
export type { Locale, TranslationKey, TranslationParams };

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-TW';
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'zh-TW' || saved === 'zh-CN' || saved === 'en') {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }

  const navLang = (typeof navigator !== 'undefined' ? navigator.language : '').toLowerCase();
  if (navLang.startsWith('zh')) {
    if (
      navLang.includes('cn') ||
      navLang.includes('sg') ||
      navLang.includes('hans')
    ) {
      return 'zh-CN';
    }
    return 'zh-TW';
  }
  if (navLang.startsWith('en')) {
    return 'en';
  }
  return 'zh-TW';
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = TRANSLATIONS[locale];
  let template: string = dict[key] ?? TRANSLATIONS['zh-TW'][key] ?? key;
  if (!params) return template;

  for (const [paramKey, paramValue] of Object.entries(params)) {
    template = template.replaceAll(`{${paramKey}}`, String(paramValue));
  }
  return template;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  const setLocale = useCallback((nextLocale: Locale) => {
    setLocaleState(nextLocale);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, nextLocale);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    const meta = LOCALE_OPTIONS.find((opt) => opt.locale === locale);
    if (meta && typeof document !== 'undefined') {
      document.documentElement.lang = meta.htmlLang;
      document.title = translate(locale, 'app.docTitle');
    }
  }, [locale]);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(locale, key, params),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t }),
    [locale, setLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
