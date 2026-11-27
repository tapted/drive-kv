import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Forbids `.js`, `.ts`, `.tsx`, and `.jsx` extensions on relative imports/exports
 * so all TS/TSX files use clean extensionless bundler-style specifiers.
 */
const forbidCodeExtensionsOnRelativeImports = {
  'no-restricted-syntax': [
    'error',
    {
      selector: 'ImportDeclaration[source.value=/^\\.\\.?\\/.*\\.(js|jsx|ts|tsx)$/]',
      message: 'Omit ".js"/".ts"/".tsx" extensions on relative imports.',
    },
    {
      selector: 'ExportNamedDeclaration[source.value=/^\\.\\.?\\/.*\\.(js|jsx|ts|tsx)$/]',
      message: 'Omit ".js"/".ts"/".tsx" extensions on relative re-exports.',
    },
    {
      selector: 'ExportAllDeclaration[source.value=/^\\.\\.?\\/.*\\.(js|jsx|ts|tsx)$/]',
      message: 'Omit ".js"/".ts"/".tsx" extensions on relative re-exports.',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'examples/*/dist/**',
      'examples/*/node_modules/**',
      'examples/*/test-results/**',
      'examples/*/playwright-report/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.es2022,
      },
    },
    rules: {
      ...forbidCodeExtensionsOnRelativeImports,
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },

  // Core library: must remain 100% framework-agnostic
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              message:
                'Core `src/` must remain framework-agnostic. Put React code under `ui/react/`.',
            },
            {
              name: 'react-dom',
              message:
                'Core `src/` must remain framework-agnostic. Put React code under `ui/react/`.',
            },
          ],
        },
      ],
    },
  },

  // React UI components, hooks, and example apps: enforce React Hooks rules
  {
    files: ['ui/react/**/*.{ts,tsx}', 'examples/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Node config files
  {
    files: ['**/*.config.{js,ts,mjs}', 'eslint.config.js'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },

  prettierConfig,
);
