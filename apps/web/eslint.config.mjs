import { defineConfig, globalIgnores } from 'eslint/config';
import nextTypescript from 'eslint-config-next/typescript';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    // The mock must never reach the real site.
    files: ['src/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['**/mock/**', '**/cypress/**'] }] },
  },
  globalIgnores(['.next/**', 'next-env.d.ts', 'src/api/schema.d.ts', 'cypress/screenshots/**']),
]);
