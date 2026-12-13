import { test, expect } from '@playwright/test';
import { createServer } from 'vite';

test('development mode runs with local assets and no socket client', async ({ page }) => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
  try {
    await server.listen();
    const base = server.resolvedUrls.local[0];
    const errors = [];
    page.on('websocket', () => errors.push('socket'));
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (req) => {
      if (!req.url().startsWith(base) || req.method() !== 'GET' || req.url().includes('/@vite/client'))
        errors.push('unexpected request');
    });
    const response = await page.goto(base);
    expect(response.headers()['content-security-policy']).toContain("form-action 'none'");
    await page.getByRole('button', { name: 'Demo Pass' }).click();
    await expect(page.getByTestId('verdict')).toHaveText('MATCH');
    await expect(page.getByRole('img')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});
