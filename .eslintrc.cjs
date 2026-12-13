module.exports = {
  root: true,
  env: {
    node: true,
    es2020: true,
  },
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2020, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:sonarjs/recommended-legacy',
  ],
  rules: {
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-empty-function': 'off',
  },
  overrides: [
    {
      // .cjs config files use CommonJS - module, require, __dirname etc. - Node globals.
      files: ['*.cjs', '*.config.cjs', '.eslintrc.cjs', 'jest.config.js'],
      parserOptions: { sourceType: 'script' },
    },
    {
      // Test files legitimately use `require` for `jest.isolateModules` +
      // `jest.doMock`-driven module-cache resets. The ESM equivalent
      // (`jest.isolateModulesAsync` + dynamic `import`) needs
      // `--experimental-vm-modules`, an opt-in flag we deliberately do
      // not enable workspace-wide.
      files: ['**/__tests__/**/*.ts', '**/__tests__/**/*.tsx', '**/*.test.ts', '**/*.test.tsx'],
      rules: {
        '@typescript-eslint/no-var-requires': 'off',
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
    {
      // `getSecureRandomBytes` falls back to `Math.random` only when the
      // runtime has no Web Crypto (React Native / Hermes without a
      // polyfill). The bytes back analytics install / session UUIDs,
      // where uniqueness - not cryptographic unpredictability - is the
      // requirement, so a non-crypto RNG is an intentional, documented
      // degradation that keeps the SDK install-and-go.
      files: ['packages/core/src/encoding/random.ts'],
      rules: {
        'sonarjs/pseudo-random': 'off',
      },
    },
    {
      // The `Retry-After` jitter only spreads retries out, so `Math.random` is enough.
      files: ['packages/core/src/network/helpers/throttle.ts'],
      rules: {
        'sonarjs/pseudo-random': 'off',
      },
    },
    {
      // These tests exist to execute our own versioned inline stub
      // text (and the freshly built IIFE bundle) - controlled dynamic
      // execution of first-party artifacts IS the subject under test.
      files: [
        'packages/web-sdk/src/__tests__/snippet.test.ts',
        'packages/web-sdk/src/snippet/__tests__/installGlobalFacade.test.ts',
      ],
      rules: {
        'sonarjs/code-eval': 'off',
      },
    },
  ],
  ignorePatterns: [
    'dist/',
    'node_modules/',
    'coverage/',
    'packages/*/src/__tests__/codegen/keewano-events.generated.ts',
  ],
};
