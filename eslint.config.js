// The repository's style, Google's TypeScript style guide
// (https://google.github.io/styleguide/tsguide.html): gts, Google's own
// ESLint and Prettier setup, which formats the code, and rules for what else
// the guide says that a linter can check. tsconfig.base.json's
// isolatedDeclarations types what a module exports.
import gts from 'gts';
import jsdoc from 'eslint-plugin-jsdoc';
import {defineConfig, globalIgnores} from 'eslint/config';
import globals from 'globals';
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
];

export default defineConfig([
  globalIgnores(['**/lib/', '**/node_modules/', '**/src/gen/']),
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
    plugins: {jsdoc},
    languageOptions: {
      parserOptions: {
        project: [
          'packages/*/tsconfig.json',
          'packages/dsh-tau/tsconfig.client.json',
          'services/*/tsconfig.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-restricted-syntax': ['error', ...RESTRICTED],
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
  // A TAU's program, run by node, in no project.
  {
    files: ['examples/**/*.mts'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {parserOptions: {project: false}},
  },
  {
    files: ['**/*.test.ts', '**/*.test.util.ts', '**/*.test.tsx'],
    rules: {'jsdoc/require-jsdoc': 'off'},
  },
]);
