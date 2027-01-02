import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {} from '@miso-agent-stack/testing/vitest'
import { defineConfig } from 'vitest/config'
import { sharedFolder } from './shared-folder.ts'

process.env['OFFICE_TEST_SHARED'] = sharedFolder()
const resolve = (name: string): string => fileURLToPath(import.meta.resolve(name))

export default defineConfig({
  root: process.cwd(),
  cacheDir: join(tmpdir(), 'agent-office-tests'),
  test: {
    cache: false,
    include: ['packages/*/src/**/*.{test,cases}.{ts,tsx}', 'app/src/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**'],
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    teardownTimeout: 30_000,
    setupFiles: [resolve('@miso-agent-stack/testing/setup')],
    globalSetup: [resolve('@miso-agent-stack/testing/own-temp')],
    provide: {
      surroundings: {
        keep: [
          'OFFICE_TEST_DATABASE',
          'OFFICE_TEST_CONTAINER',
          'OFFICE_TEST_SHARED',
          'NODE_COMPILE_CACHE',
          'OFFICE_PICTURES',
          'OFFICE_OOXML_OUTPUT',
          'PICTURES',
          'PAIRS',
          'TASKS',
          'ZONE',
          'LINK_SEEDS',
          'LINK_STEPS',
          'N15_SAFARI_PORT',
        ],
      },
    },
  },
})
