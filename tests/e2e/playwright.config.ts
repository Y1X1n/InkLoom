import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

function systemBrowser(): string | undefined {
  if (process.platform !== 'win32') return undefined

  for (const dir of [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA,
  ]) {
    if (!dir) continue
    for (const suffix of [
      'Google/Chrome/Application/chrome.exe',
      'Microsoft/Edge/Application/msedge.exe',
    ]) {
      const binary = join(dir, suffix)
      if (existsSync(binary)) return binary
    }
  }
  return undefined
}

const executablePath = systemBrowser()

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: './.results',
  workers: 1,
  timeout: 45_000,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    headless: true,
    actionTimeout: 8_000,
    navigationTimeout: 20_000,
    launchOptions: executablePath ? { executablePath } : {},
    viewport: { width: 1440, height: 960 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
