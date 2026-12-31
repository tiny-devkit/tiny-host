import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: '@tiny-devkit/host-kit',
    include: ['tests/**/*.test.ts'],
  },
})
