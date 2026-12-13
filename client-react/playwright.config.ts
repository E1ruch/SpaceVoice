import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:3000'
export default defineConfig({
  testDir: 'tests',
  use: { baseURL, channel: process.env.CI ? undefined : 'chrome' },
  webServer: {
    command: 'npm run dev',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
