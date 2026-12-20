// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Module boundaries (docs/adr/0007-module-boundaries.md). package.json edges are checked by
 * tools/stack-guard; these rules check the import statements themselves.
 */
const SIM_PACKAGES = [
  'core',
  'maps',
  'flight',
  'hands',
  'hit',
  'props',
  'perception',
  'ai-human',
  'ai-fly',
  'replay',
  'sim',
  'net',
];
const simGlobs = SIM_PACKAGES.map((p) => `packages/${p}/src/**/*.ts`);

const MAIN_THREAD_ONLY = [
  'three',
  'three/*',
  'react',
  'react-dom',
  '@hvf/render',
  '@hvf/audio',
  '@hvf/cinematic',
  '@hvf/input',
  '@hvf/web',
];
const NON_DETERMINISTIC_MATH = [
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'exp',
  'expm1',
  'log',
  'log1p',
  'log2',
  'log10',
  'pow',
  'cbrt',
  'hypot',
];

const simRules = {
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          group: MAIN_THREAD_ONLY,
          message:
            'Sim packages run in the worker, Node and the server: no rendering, DOM or input code.',
        },
      ],
    },
  ],
  'no-restricted-globals': [
    'error',
    'window',
    'document',
    'navigator',
    'requestAnimationFrame',
    'localStorage',
    'performance',
  ],
  'no-restricted-properties': [
    'error',
    { object: 'Math', property: 'random', message: 'Use SeededRng from @hvf/core.' },
    { object: 'Date', property: 'now', message: 'The sim counts ticks; it never reads the clock.' },
    ...NON_DETERMINISTIC_MATH.map((property) => ({
      object: 'Math',
      property,
      message: 'Not guaranteed identical across engines. Use @hvf/core dmath (ADR 0004).',
    })),
  ],
  'no-restricted-syntax': [
    'error',
    { selector: "NewExpression[callee.name='Date']", message: 'The sim never reads the clock.' },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  { files: simGlobs, rules: simRules },
  {
    // Fairness by architecture (TDD 3.7): AI sees the opponent only through Perception.
    files: ['packages/ai-human/src/**/*.ts', 'packages/ai-fly/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: MAIN_THREAD_ONLY,
              message: 'Sim packages run in the worker, Node and the server.',
            },
            {
              group: [
                '@hvf/flight',
                '@hvf/hands',
                '@hvf/hit',
                '@hvf/props',
                '@hvf/sim',
                '@hvf/replay',
                '@hvf/net',
                '@hvf/ai-*',
              ],
              message: 'AI may import only @hvf/core and @hvf/perception.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@hvf/*'], message: '@hvf/core depends on nothing.' },
            { group: MAIN_THREAD_ONLY, message: 'No rendering in core.' },
          ],
        },
      ],
    },
  },
  {
    // Tests compare against platform Math and may use the clock.
    files: ['**/*.test.ts'],
    rules: {
      'no-restricted-properties': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['tools/**/*.ts', 'apps/web/e2e/**/*.ts', '*.config.{js,ts}', 'apps/web/*.config.ts'],
    rules: { 'no-console': 'off' },
  },
);
