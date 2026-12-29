// The repository's style, Google's TypeScript style guide
// (https://google.github.io/styleguide/tsguide.html): gts, Google's own
// ESLint and Prettier setup, which formats the code, and rules for what else
// the guide says that a linter can check. tsconfig.base.json's
// isolatedDeclarations types what a module exports.
import gts from 'gts';
import jsdoc from 'eslint-plugin-jsdoc';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import {defineConfig, globalIgnores} from 'eslint/config';
import globals from 'globals';
import sonarjs from 'eslint-plugin-sonarjs';
import unicorn from 'eslint-plugin-unicorn';
import tseslint from 'typescript-eslint';

const TYPESCRIPT = ['**/*.ts', '**/*.tsx', '**/*.mts'];

/** Control statements whose body is a block, unless an `if` fits a line. */
const BRACES = [
  ...[
    'ForStatement',
    'ForInStatement',
    'ForOfStatement',
    'WhileStatement',
    'DoWhileStatement',
  ].map(statement => ({
    selector: `${statement}[body.type!="BlockStatement"]`,
    message: 'A loop body is a block, even of one statement.',
  })),
  {
    selector: 'IfStatement[alternate][consequent.type!="BlockStatement"]',
    message: 'An `if` with an `else` has blocks.',
  },
  {
    selector:
      'IfStatement > IfStatement.alternate[consequent.type!="BlockStatement"]',
    message: 'An `else if` has blocks.',
  },
  {
    selector:
      'IfStatement[alternate.type][alternate.type!="BlockStatement"][alternate.type!="IfStatement"]',
    message: 'An `else` body is a block, even of one statement.',
  },
];

const RESTRICTED = [
  ...BRACES,
  {
    selector: 'ExportDefaultDeclaration',
    message: 'Export by name; a default export is only for what requires one.',
  },
  {
    selector: 'PrivateIdentifier',
    message: 'Use TypeScript `private`, not `#private`.',
  },
  {
    selector: 'TSEnumDeclaration[const=true]',
    message: 'Use a plain `enum`, not a `const enum`.',
  },
  {
    selector: [
      'Program > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression.init',
      'Program > ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression.init',
    ].join(', '),
    message: 'Declare a named top-level function with `function`.',
  },
  {
    selector:
      'TSTypeAliasDeclaration > TSUnionType > :matches(TSNullKeyword, TSUndefinedKeyword)',
    message:
      'Leave `null` and `undefined` out of a type alias; add them where it is used.',
  },
  {
    selector: 'TemplateLiteral > ConditionalExpression',
    message: 'Name the value a condition picks before the template.',
  },
  {
    selector:
      'ObjectExpression > SpreadElement > :matches(ConditionalExpression, LogicalExpression[operator="&&"])',
    message: 'Set an optional property with an `if`, not a conditional spread.',
  },
];

/**
 * What keeps code easy to read, as far as a linter can check it; AGENTS.md
 * says the rest.
 */
const READABLE = {
  'max-depth': ['error', 3],
  'max-lines-per-function': [
    'error',
    {max: 60, skipBlankLines: true, skipComments: true},
  ],
  'max-nested-callbacks': ['error', 3],
  'no-nested-ternary': 'error',
  'sonarjs/cognitive-complexity': ['error', 15],
  'sonarjs/expression-complexity': ['error', {max: 3}],
  'sonarjs/no-nested-template-literals': 'error',
  'unicorn/max-nested-calls': ['error', {max: 3}],
  'unicorn/no-await-expression-member': 'error',
};

/**
 * The web UI's folders, each with the modules of the UI it may not import: a
 * feature knows no other feature, which the app alone puts together, and what
 * the features share knows none of them.
 */
const WEB_FOLDERS = {
  'features/*': {
    regex: String.raw`^\.\./(?!\.\./)|^\.\./\.\./(app|features)/`,
    message: 'A feature knows no other: the app puts them together.',
  },
  api: {
    regex: String.raw`^\.\./(app|features|ui)/`,
    message: 'What calls the gateway knows nothing of what is shown.',
  },
  ui: {
    regex: String.raw`^\.\./(api|app|features)/|^@(connectrpc|sleepymug)/`,
    message: "The UI's parts know nothing of fleet.",
  },
};

export default defineConfig([
  globalIgnores([
    '**/lib/',
    '**/dist/',
    '**/node_modules/',
    '**/src/gen/',
    'test-results/',
  ]),
  ...gts,
  {
    files: ['eslint.config.js', '**/*.mjs'],
    languageOptions: {sourceType: 'module', globals: globals.node},
  },
  {
    files: ['**/*.mts'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: TYPESCRIPT,
    plugins: {jsdoc, sonarjs, unicorn},
    languageOptions: {
      parserOptions: {
        project: ['packages/*/tsconfig*.json', 'e2e/tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-restricted-syntax': ['error', ...RESTRICTED],
      ...READABLE,
      curly: ['error', 'multi-line'],
      'default-case': 'error',
      'default-case-last': 'error',
      eqeqeq: ['error', 'always', {null: 'ignore'}],
      'guard-for-in': 'error',
      'max-len': [
        'error',
        {
          code: 80,
          ignoreUrls: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
          ignoreRegExpLiterals: true,
        },
      ],
      'no-caller': 'error',
      'no-eval': 'error',
      'no-extend-native': 'error',
      'no-new-func': 'error',
      'no-new-wrappers': 'error',
      'no-object-constructor': 'error',
      'one-var': ['error', 'never'],
      // A variable a closure reads before it is set stays a let.
      'prefer-const': ['error', {ignoreReadBeforeAssign: true}],
      '@typescript-eslint/array-type': ['error', {default: 'array-simple'}],
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        {
          assertionStyle: 'as',
          objectLiteralTypeAssertions: 'allow-as-parameter',
        },
      ],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        {accessibility: 'no-public'},
      ],
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: 'default',
          format: ['camelCase'],
          leadingUnderscore: 'forbid',
          trailingUnderscore: 'forbid',
        },
        {selector: 'import', format: ['camelCase', 'PascalCase']},
        {selector: 'import', modifiers: ['namespace'], format: ['camelCase']},
        // A constant, or a value that names a type or component.
        {
          selector: 'variable',
          format: ['camelCase', 'UPPER_CASE', 'PascalCase'],
          leadingUnderscore: 'allow',
        },
        {selector: 'function', format: ['camelCase', 'PascalCase']},
        {
          selector: 'parameter',
          format: ['camelCase'],
          leadingUnderscore: 'allow',
        },
        {
          selector: 'classProperty',
          modifiers: ['static', 'readonly'],
          format: ['camelCase', 'UPPER_CASE'],
        },
        // Node's, as `_read` of a stream.
        {
          selector: 'classMethod',
          modifiers: ['override'],
          format: ['camelCase'],
          leadingUnderscore: 'allow',
        },
        {selector: 'typeLike', format: ['PascalCase']},
        {
          selector: 'interface',
          format: ['PascalCase'],
          custom: {regex: '^I[A-Z]', match: false},
        },
        {selector: 'enumMember', format: ['UPPER_CASE']},
        // Keys are often another's: a header's, an environment variable's, a
        // wire field's.
        {
          selector: [
            'objectLiteralProperty',
            'objectLiteralMethod',
            'typeProperty',
          ],
          format: null,
        },
      ],
      '@typescript-eslint/no-empty-object-type': 'error',
      // node:test's test() is a promise the runner waits for.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            {from: 'package', package: 'node:test', name: ['test', 'suite']},
          ],
        },
      ],
      '@typescript-eslint/no-require-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {argsIgnorePattern: '^_', varsIgnorePattern: '^_'},
      ],
      '@typescript-eslint/no-useless-constructor': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/parameter-properties': [
        'error',
        {prefer: 'parameter-property'},
      ],
      // As only-throw-error: a value of unknown type, such as an abort's
      // reason, passes on.
      '@typescript-eslint/prefer-promise-reject-errors': [
        'error',
        {allowThrowingAny: true, allowThrowingUnknown: true},
      ],
      '@typescript-eslint/prefer-readonly': 'error',
      // Each top-level export but a plugin's name, inject, Config and apply,
      // which the plugin's module tells of.
      'jsdoc/require-jsdoc': [
        'error',
        {
          enableFixer: false,
          require: {FunctionDeclaration: false},
          contexts: [
            ['FunctionDeclaration', '[declaration.id.name!="apply"]'],
            ['ClassDeclaration', ''],
            ['TSInterfaceDeclaration', '[declaration.id.name!="Config"]'],
            ['TSTypeAliasDeclaration', ''],
            ['TSEnumDeclaration', ''],
            [
              'VariableDeclaration',
              ':not([declaration.declarations.0.id.name=/^(name|inject|Config)$/])',
            ],
          ].map(
            ([type, which]) =>
              `Program > ExportNamedDeclaration[declaration.type="${type}"]${which}`,
          ),
        },
      ],
    },
  },
  {
    // A tool's config is its default export.
    files: ['**/*.config.ts'],
    rules: {'no-restricted-syntax': 'off'},
  },
  {
    files: ['packages/fleet-web/src/**/*.{ts,tsx}'],
    extends: [
      reactHooks.configs.flat.recommended,
      jsxA11y.flatConfigs.recommended,
    ],
    languageOptions: {globals: globals.browser},
  },
  ...Object.entries(WEB_FOLDERS).map(([folder, pattern]) => ({
    files: [`packages/fleet-web/src/${folder}/*.{ts,tsx}`],
    ignores: ['**/*.test.*'],
    rules: {'no-restricted-imports': ['error', {patterns: [pattern]}]},
  })),
  {
    files: ['**/*.test.ts', '**/*.test.util.ts', '**/*.test.tsx', 'e2e/**'],
    rules: {
      'jsdoc/require-jsdoc': 'off',
      // A test is as long as what it tells, and asserts on what it awaits.
      'max-lines-per-function': 'off',
      'max-nested-callbacks': 'off',
      'unicorn/max-nested-calls': 'off',
      'unicorn/no-await-expression-member': 'off',
    },
  },
]);
