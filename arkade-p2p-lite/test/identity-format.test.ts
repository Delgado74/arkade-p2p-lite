import { shortKey } from '../src/lib/identity/format';

describe('shortKey', () => {
  it('shortens a 32-byte public key to both edges', () => {
    const key =
      'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12';
    expect(shortKey(key)).toBe('ab12cd34…ef56ab12');
  });

  it('normalizes case and surrounding spaces before shortening', () => {
    const key = '  AB12CD34EF56AB12CD34EF56AB12CD34EF56AB12CD34EF56AB12CD34EF56AB12  ';
    expect(shortKey(key)).toBe('ab12cd34…ef56ab12');
  });

  it('leaves short values untouched', () => {
    expect(shortKey('abc123')).toBe('abc123');
    expect(shortKey('')).toBe('');
  });

  it('does not add an ellipsis when the value fits exactly', () => {
    expect(shortKey('ab12cd34ef56ab1', 8)).toBe('ab12cd34ef56ab1');
  });

  it('accepts a custom edge size', () => {
    const key = '0123456789abcdef0123456789abcdef';
    expect(shortKey(key, 4)).toBe('0123…cdef');
  });
});
