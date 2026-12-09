import { ALL_FEATURES_ON } from '../../web/app/features.ts';
import { DEFAULT_THEME, isDarkFor, Theme, themeOf } from '../../web/app/theme.ts';
import { statusLine } from '../../web/shell/status-line.ts';

describe('statusLine', () => {
  const counts = { providers: 3, servers: 1, workersOnline: 2 };

  it('says every count while every part is on', () => {
    expect(statusLine(ALL_FEATURES_ON, counts)).toBe('3 providers · 1 server · 2 workers online');
  });

  it('leaves out the count of a part that is off', () => {
    expect(statusLine({ models: true, tools: false, agents: false }, counts)).toBe('3 providers');
  });

  it('leaves out a count not read yet, and says nothing with none', () => {
    expect(statusLine(ALL_FEATURES_ON, { ...counts, providers: undefined })).toBe('1 server · 2 workers online');
    expect(statusLine(ALL_FEATURES_ON, { providers: undefined, servers: undefined, workersOnline: undefined })).toBe(
      '',
    );
  });
});

describe('theme', () => {
  it('reads a stored choice, and the default for anything else', () => {
    expect(themeOf('light')).toBe(Theme.Light);
    expect(themeOf('system')).toBe(Theme.System);
    expect(themeOf(null)).toBe(DEFAULT_THEME);
    expect(themeOf('sepia')).toBe(DEFAULT_THEME);
  });

  it('follows the system only when asked to', () => {
    expect(isDarkFor(Theme.System, true)).toBe(true);
    expect(isDarkFor(Theme.System, false)).toBe(false);
    expect(isDarkFor(Theme.Light, true)).toBe(false);
    expect(isDarkFor(Theme.Dark, false)).toBe(true);
  });
});
