import { defineConfig } from '@playwright/test';
const executablePath = process.env.CHROMIUM_EXECUTABLE;
const base = process.env.GITHUB_ACTIONS === 'true' ? '/memo-relay-lab/' : '/';
export default defineConfig({
  testDir: './tests',
  use: {
    headless: true,
    viewport: { width: 1440, height: 1050 },
    baseURL: 'http://127.0.0.1:4178' + base,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4178 --strictPort',
    url: 'http://127.0.0.1:4178' + base,
  },
});
