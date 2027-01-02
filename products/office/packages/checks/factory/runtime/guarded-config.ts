import { fileURLToPath } from 'node:url'
import type {} from '@agent-kit/testing/vitest'
import { defineConfig, mergeConfig } from 'vitest/config'
import usual from '../closed/run/tests.config.ts'
import { sharedFolder } from './shared-folder.ts'

process.env['OFFICE_TEST_SHARED'] = sharedFolder()

const resolve = (name: string): string => fileURLToPath(import.meta.resolve(name))
export default mergeConfig(
  usual,
  defineConfig({
    test: {
      setupFiles: [resolve('@agent-kit/testing/setup')],
      globalSetup: [resolve('@agent-kit/testing/own-temp')],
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
  }),
)
