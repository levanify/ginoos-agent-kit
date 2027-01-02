import { tmpdir } from 'node:os'

export const sharedFolder = (): string => process.env['OFFICE_TEST_SHARED'] ?? tmpdir()
