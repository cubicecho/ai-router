// The UI's colour theme: light, dark, or whatever the system says. It is this browser's choice, kept in its local
// storage, not the install's.

/** A theme the picker offers. */
export const Theme = {
  System: 'system',
  Light: 'light',
  Dark: 'dark',
} as const;
export type Theme = (typeof Theme)[keyof typeof Theme];

/** The themes in the order the picker lists them, each with its name. */
export const THEME_OPTIONS = [
  { value: Theme.System, label: 'Match the system' },
  { value: Theme.Light, label: 'Light' },
  { value: Theme.Dark, label: 'Dark' },
] as const;

/** Where the choice is kept. */
export const THEME_STORAGE_KEY = 'ai-router.theme';

/** What a browser that never chose sees: the dark theme the app was drawn in first. */
export const DEFAULT_THEME: Theme = Theme.Dark;

/**
 * Reads a stored choice.
 *
 * @param stored - What local storage holds, or null.
 * @returns The theme, or the default for anything that is not one.
 */
export function themeOf(stored: string | null): Theme {
  return Object.values(Theme).find((theme) => theme === stored) ?? DEFAULT_THEME;
}

/**
 * Whether a theme draws dark.
 *
 * @param theme - The theme chosen.
 * @param prefersDark - Whether the system asks for dark.
 * @returns true for dark, or for the system's choice when it is dark.
 */
export function isDarkFor(theme: Theme, prefersDark: boolean): boolean {
  return theme === Theme.Dark || (theme === Theme.System && prefersDark);
}
