/**
 * Tests herméticos en Node: usan los paquetes reales de Arkade y el programa
 * compilado. No hay emulador de Android ni SQLite nativo en esta capa.
 */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }],
  },
  // @arkade-os y sus dependencias publican ESM.
  transformIgnorePatterns: [
    '/node_modules/(?!(?:\\.pnpm/)?(?:@arkade-os|@scure|@noble|@marcbachmann|micro-packed|nostr-tools|light-bolt11-decoder|expo|@expo)/)',
  ],
  setupFiles: ['<rootDir>/test/setup.ts'],
  clearMocks: true,
  maxWorkers: 2,
};
