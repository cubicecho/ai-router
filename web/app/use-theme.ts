import { useCallback, useState } from 'react';
import { isDarkFor, THEME_STORAGE_KEY, type Theme, themeOf } from '@/app/theme';

/** The media query that says the system asks for dark. */
const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * The theme this browser chose.
 *
 * @returns It, or the default.
 */
export function storedTheme(): Theme {
  return themeOf(window.localStorage.getItem(THEME_STORAGE_KEY));
}

/**
 * Draws the page in a theme: cubeui's palette is dark under a `.dark` root.
 *
 * @param theme - The theme.
 */
export function applyTheme(theme: Theme): void {
  const prefersDark = window.matchMedia(DARK_QUERY).matches;
  document.documentElement.classList.toggle('dark', isDarkFor(theme, prefersDark));
}

/** Draws the page in the stored theme, and again whenever the system's choice changes. Called once, at boot. */
export function startTheme(): void {
  applyTheme(storedTheme());
  window.matchMedia(DARK_QUERY).addEventListener('change', () => applyTheme(storedTheme()));
}

/**
 * The theme chosen, and a way to choose another.
 *
 * @returns The theme and its setter, which keeps the choice in local storage and redraws the page.
 */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState(storedTheme);
  const choose = useCallback((next: Theme) => {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    applyTheme(next);
    setTheme(next);
  }, []);
  return [theme, choose];
}
