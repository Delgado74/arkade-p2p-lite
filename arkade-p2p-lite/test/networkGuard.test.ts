import {
  MainnetBlockedError,
  assertSupportedAddress,
  assertSupportedNetwork,
} from '../src/lib/networkGuard';

describe('network guard', () => {
  it('allows mutinynet', () => {
    expect(() => assertSupportedNetwork('mutinynet')).not.toThrow();
  });

  it('blocks mainnet and unknown networks', () => {
    expect(() => assertSupportedNetwork('bitcoin')).toThrow(MainnetBlockedError);
    expect(() => assertSupportedNetwork('mainnet')).toThrow(MainnetBlockedError);
    expect(() => assertSupportedNetwork('signet')).toThrow();
  });

  it('accepts only tark addresses', () => {
    expect(() => assertSupportedAddress('tark1qexample')).not.toThrow();
    expect(() => assertSupportedAddress('bc1qexample')).toThrow();
    expect(() => assertSupportedAddress('tb1qexample')).toThrow();
  });
});
