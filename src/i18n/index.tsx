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

function getInitialLocaleFromUrl(): Locale | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search)
    .get('lang')
    ?.trim()
    .toLowerCase();
  if (!raw) return null;
  if (
    raw === 'zh-tw' ||
    raw === 'zhtw' ||
    raw === 'zh_tw' ||
    raw === 'tw' ||
    raw === 'zh-hant' ||
    raw === 'hant'
  ) {
    return 'zh-TW';
  }
  if (
    raw === 'zh-cn' ||
    raw === 'zhcn' ||
    raw === 'zh_cn' ||
    raw === 'cn' ||
    raw === 'zh-hans' ||
    raw === 'hans'
  ) {
    return 'zh-CN';
  }
  if (
    raw === 'en' ||
    raw === 'en-us' ||
    raw === 'en-gb' ||
    raw === 'english'
  ) {
    return 'en';
  }
  return null;
}

function syncLangQueryParamIfPresent(nextLocale: Locale): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('lang')) return;
  url.searchParams.set('lang', nextLocale);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-TW';
  const urlLocale = getInitialLocaleFromUrl();
  if (urlLocale) return urlLocale;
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
  return 'en';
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
    syncLangQueryParamIfPresent(nextLocale);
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
