import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  applyStudioThemeToDocument,
  readStoredStudioTheme,
  STUDIO_THEME_STORAGE_KEY,
  type StudioThemeMode,
} from '../theme/studioTokens';

interface ThemeContextValue {
  theme: StudioThemeMode;
  isDark: boolean;
  setTheme: (next: StudioThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const ThemeContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<StudioThemeMode>(() => {
    const initial = readStoredStudioTheme();
    applyStudioThemeToDocument(initial);
    return initial;
  });

  useEffect(() => {
    applyStudioThemeToDocument(theme);
    try {
      window.localStorage.setItem(STUDIO_THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [theme]);

  // Cross-tab theme synchronisation
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STUDIO_THEME_STORAGE_KEY && (e.newValue === 'dark' || e.newValue === 'light')) {
        setThemeState(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setTheme = useCallback((next: StudioThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isDark: theme === 'dark',
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useStudioTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useStudioTheme must be used inside ThemeContextProvider');
  }
  return ctx;
}
