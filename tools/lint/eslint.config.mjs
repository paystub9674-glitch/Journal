// npm run lint. 고칠 것이 하나라도 있으면 실패한다. 모양(띄어쓰기, 따옴표)은 보지 않고, 돌려 보기 전에는 모르는 잘못만 찾는다.
import js from '@eslint/js';
import hooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';

const root = new URL('../../', import.meta.url).pathname;
/** 자바스크립트와 타입스크립트에 함께 쓰는 것 */
const both = {
  ...js.configs.recommended.rules,
  'no-eval': 'error',
  'no-new-func': 'error',
  'no-self-compare': 'error',
  'no-template-curly-in-string': 'error',
  'no-unreachable-loop': 'error',
  eqeqeq: ['error', 'smart'],
  // 까닭을 적은 빈 catch만 둔다
  'no-empty': ['error', { allowEmptyCatch: false }],
  // 글자를 가려내는 식에서 제어 문자를 일부러 쓴다
  'no-control-regex': 'off',
  // 이름을 정하지 않은 값(import.meta, 브라우저의 것)은 타입 검사가 본다
  'no-undef': 'off',
  'no-unused-vars': 'off'
};

export default ts.config(
  { ignores: ['**/node_modules/**', '**/dist*/**', 'android/**', 'release/**', 'test-shots/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  { files: ['src/**/*.js', 'extension/**/*.js', 'test/**/*.mjs', 'tools/**/*.mjs'], rules: both },
  {
    files: ['**/*.ts', '**/*.tsx'],
    ignores: ['**/*.d.ts', '**/*.d.mts'],
    languageOptions: { parser: ts.parser, parserOptions: { project: './test/tsconfig.json', tsconfigRootDir: root } },
    plugins: { '@typescript-eslint': ts.plugin, 'react-hooks': hooks },
    rules: {
      ...both,
      // 타입스크립트가 이미 보는 것
      'no-redeclare': 'off',
      'no-dupe-class-members': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // 기다리지 않은 일의 실패는 어디에도 남지 않는다. 일부러 기다리지 않을 때는 void를 붙인다.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-promise-reject-errors': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-for-in-array': 'error',
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/no-array-delete': 'error',
      '@typescript-eslint/no-unsafe-enum-comparison': 'error',
      '@typescript-eslint/require-array-sort-compare': ['error', { ignoreStringArrays: true }],
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }]
      // 쓰지 않는 것: no-non-null-assertion(바로 앞에서 확인한 값에 700곳 넘게 쓴다),
      // require-atomic-updates(걸리는 35곳을 하나씩 보았는데 모두 한 줄로 이어 도는 일이거나 사이에 바뀔 수 없는 값이었다)
    }
  },
  {
    // 시험은 아무 모양이나 만들어 넣어 보아야 한다
    files: ['test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-unsafe-assignment': 'off', '@typescript-eslint/require-array-sort-compare': 'off' }
  },
  { files: ['test/**/*.mjs'], rules: { 'no-new-func': 'off', 'no-useless-assignment': 'off' } }
);
