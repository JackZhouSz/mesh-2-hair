import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { en } from './en';
import { ru } from './ru';
import type { CameraViewKey, Locale, TranslationCatalog } from './types';

const STORAGE_KEY = 'mesh2hair.locale';

// Russian ('ru') is temporarily disabled; add 'ru' back to ENABLED_LOCALES to re-enable the language switcher.
export const ENABLED_LOCALES: readonly Locale[] = ['en'];

const CATALOGS: Record<Locale, TranslationCatalog> = {
  en,
  ru,
};

function getInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) as Locale | null;
    if (saved && ENABLED_LOCALES.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return 'en';
}

interface I18nContextValue {
  locale: Locale;
  enabledLocales: readonly Locale[];
  setLocale: (next: Locale) => void;
  t: TranslationCatalog;
  formatNumber: (value: number) => string;
  formatCameraViewLabel: (
    viewKey: CameraViewKey,
    projection: 'perspective' | 'orthographic'
  ) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Ignore storage write errors
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    if (!ENABLED_LOCALES.includes(next)) return;
    setLocaleState(next);
  }, []);

  const t = CATALOGS[locale];

  const formatNumber = useCallback(
    (value: number) =>
      Math.round(value).toLocaleString(locale === 'ru' ? 'ru-RU' : 'en-US'),
    [locale]
  );

  const formatCameraViewLabel = useCallback(
    (viewKey: CameraViewKey, projection: 'perspective' | 'orthographic') => {
      const base = t.cameraViews[viewKey];
      if (viewKey === 'perspective' || viewKey === 'ortho') {
        return base;
      }
      return projection === 'orthographic'
        ? `${base} (${t.cameraViews.ortho})`
        : base;
    },
    [t]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      enabledLocales: ENABLED_LOCALES,
      setLocale,
      t,
      formatNumber,
      formatCameraViewLabel,
    }),
    [locale, setLocale, t, formatNumber, formatCameraViewLabel]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside <I18nProvider>');
  }
  return ctx;
}
