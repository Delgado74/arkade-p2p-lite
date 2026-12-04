import {
  DEFAULT_AUTO_LOCK_SECONDS,
  DEFAULT_SETTINGS,
  normalizeSettings,
} from '../src/lib/settings';

describe('screen lock settings', () => {
  it('is optional and defaults to off', () => {
    expect(DEFAULT_SETTINGS.requireUnlock).toBe(false);
    expect(normalizeSettings({}).requireUnlock).toBe(false);
  });

  it('keeps the 10 minute auto-lock fixed', () => {
    expect(DEFAULT_AUTO_LOCK_SECONDS).toBe(600);
    expect(normalizeSettings({ autoLockSeconds: 30 }).autoLockSeconds).toBe(600);
  });

  it('honours an explicit request to keep the lock', () => {
    expect(normalizeSettings({ requireUnlock: true }).requireUnlock).toBe(true);
  });
});
