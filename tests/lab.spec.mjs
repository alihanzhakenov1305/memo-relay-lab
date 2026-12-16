import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { shot } from './shots.mjs';

const vectors = JSON.parse(await readFile(new URL('../fixtures/zip321.json', import.meta.url), 'utf8'));
const U = vectors.addresses.U;
const D01 = vectors.derived.find((x) => x.id === 'D01').uri;
const origin = 'http://127.0.0.1:4178';
const base = process.env.GITHUB_ACTIONS === 'true' ? '/memo-relay-lab/' : '/';
const demoMemo = 'MRL-20261212-A-B';

test('production preview: WASM decodes U, QR is local, and pass is visibly simulated', async ({ page }) => {
  const wasmResponse = page.waitForResponse((r) => r.url().endsWith('.wasm'));
  const res = await page.goto(base);
  await page.getByRole('button', { name: 'Demo Pass' }).click();
  expect(res.ok()).toBe(true);
  const wasm = await wasmResponse;
  expect(wasm.ok()).toBe(true);
  expect(wasm.headers()['content-type']).toContain('application/wasm');
  const headers = res.headers();
  expect(headers['content-security-policy']).toContain("'wasm-unsafe-eval'");
  expect(headers['content-security-policy']).not.toContain("'unsafe-eval'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("font-src 'self'");
  const policy = page.locator('meta[http-equiv="Content-Security-Policy"]');
  await expect(policy).toHaveAttribute(
    'content', headers['content-security-policy'].replace("; frame-ancestors 'none'", ''),
  );
  expect(await policy.evaluate((meta) => meta.matches('script ~ meta, link ~ meta'))).toBe(false);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });
  expect(fonts.map((family) => family.replaceAll('"', ''))).toContain('Inter Variable');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-content-type-options']).toBe('nosniff');
  await expect(page.getByLabel('Orchard-only Testnet address')).toHaveValue(U);
  await expect(page.getByText('Orchard-only · checksum valid', { exact: false })).toBeVisible();
  const qr = page.getByRole('img', { name: 'Local ZIP-321 QR code' });
  await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect.poll(() => qr.evaluate((el) => el.complete && el.naturalWidth)).toBe(224);
  await expect(page.getByText('Simulated Placeholder', { exact: false })).toBeVisible();
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await shot(page, 'v2-match.png');
  await page.getByText('Parsed ZIP-321', { exact: true }).click();
  await expect(page.locator('code.uri')).toHaveText(D01);

  await page.getByRole('button', { name: 'New Live Test' }).click();
  const address = page.getByLabel('Orchard-only Testnet address');
  await expect(address).toBeEmpty();
  await expect(page.getByTestId('verdict')).toHaveText('PENDING');
  await address.fill(U.slice(0, -1) + 'x');
  await expect(page.getByText('INVALID_ADDRESS')).toBeVisible();
  await expect(qr).toHaveCount(0);
  await address.fill(vectors.addresses.S);
  await expect(page.getByText('NOT_ORCHARD_TESTNET')).toBeVisible();
  await address.fill(U);
  await expect(page.getByText('public fixture, do not send', { exact: false })).toBeVisible();
  await expect(page.getByText('I verified this address', { exact: false })).toHaveCount(0);
  await expect(qr).toHaveCount(0);
});

test('mismatch highlights the changed character and downloads only the redacted report', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Demo Pass' }).click();
  await page.getByRole('button', { name: /Simulated Mismatch/ }).click();
  await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
  await expect(page.getByText('MEMO_MISMATCH', { exact: true })).toBeVisible();
  await expect(page.getByTestId('memo-diff').locator('mark')).toHaveText('X');
  await expect(page.getByRole('img', { name: 'Local ZIP-321 QR code' })).toBeVisible();
  await shot(page, 'v2-mismatch.png');
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Redacted Report' }).click();
  const dl = await waiting;
  expect(dl.suggestedFilename()).toBe('memo-relay-redacted.json');
  const body = await readFile(await dl.path(), 'utf8');
  expect(body).not.toContain(U);
  expect(body).not.toContain('zcash:');
  expect(body).not.toContain(demoMemo);
  expect(body).not.toContain('MRL-20261212-A-X');
  expect(body).not.toContain('100000');
  const report = JSON.parse(body);
  expect(report.verdict).toMatchObject({ status: 'MISMATCH', codes: ['MEMO_MISMATCH', 'NO_CONFIRMATION_METADATA'] });
  expect(report.observation).toMatchObject({ source: 'SIMULATED', walletBuild: 'fixture 1.0.0' });
  expect(report.fingerprints.requestMemo).not.toEqual(report.fingerprints.observationMemo);
});

test('imports observation JSON offline, highlights exact amount, detects repeated input', async ({
  page,
  context,
}) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Demo Pass' }).click();
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await expect(page.getByRole('img', { name: 'Local ZIP-321 QR code' })).toBeVisible();
  await context.setOffline(true);
  const file = {
    name: 'offline-simulated.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        schemaVersion: 2,
        source: 'SIMULATED',
        network: 'TESTNET',
        walletBuild: 'fixture 1.0.0',
        amountZatoshi: '100001',
        memo: { encoding: 'WALLET_TEXT', text: demoMemo },
        txid: null,
        output: null,
        chain: null,
      }),
    ),
  };
  const waiting = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import Observation JSON' }).click();
  await (await waiting).setFiles(file);
  await expect(page.getByText('Observation JSON imported locally.')).toBeVisible();
  await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
  await expect(page.getByText('AMOUNT_MISMATCH', { exact: true })).toBeVisible();
  await expect(page.locator('.value-mismatch')).toHaveText('0.00100001 TAZ');
  await page.locator('#observation-file').setInputFiles(file);
  await expect(page.getByTestId('verdict')).toHaveText('DUPLICATE');
  await page
    .locator('#observation-file')
    .setInputFiles({ ...file, buffer: Buffer.from('{"network":"MAINNET"}') });
  await expect(page.getByRole('alert')).toContainText('Invalid observation');
  await expect(page.getByTestId('verdict')).toHaveText('DUPLICATE');
  await context.setOffline(false);
});

test('the complete UI flow attempts zero external requests or same-origin data submissions', async ({
  page,
  context,
}) => {
  const requested = [];
  const unexpected = [];
  const channels = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('websocket', (socket) => channels.push(socket.url()));
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const assetPath = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null;
    requested.push(url.pathname);
    if (
      url.origin !== origin ||
      req.method() !== 'GET' ||
      req.postData() ||
      url.search ||
      (url.pathname !== '/favicon.ico' &&
        (assetPath === null || !/^(?:assets\/[A-Za-z0-9_.-]+\.(?:js|css|wasm|woff2))?$/.test(assetPath)))
    ) {
      unexpected.push({ url: req.url(), method: req.method() });
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(base);
  await page.getByRole('button', { name: 'Demo Pass' }).click();
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await page.getByRole('button', { name: /Simulated Mismatch/ }).click();
  await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Redacted Report' }).click();
  await downloaded;
  await page.getByRole('button', { name: 'New Live Test' }).click();
  await page.getByText('Request details & URI inspector', { exact: true }).click();
  await page.getByRole('textbox', { name: 'ZIP-321 URI', exact: true }).fill(D01 + '&req-unexpected=1');
  await page.getByRole('button', { name: 'Validate and use request' }).click();
  await expect(page.getByRole('alert')).toHaveText('UNKNOWN_REQUIRED_PARAMETER');
  await page.getByRole('textbox', { name: 'ZIP-321 URI', exact: true }).fill(D01);
  await page.getByRole('button', { name: 'Validate and use request' }).click();
  await expect(page.getByLabel('Orchard-only Testnet address')).toHaveValue(U);
  expect(requested.some((p) => p.endsWith('.wasm'))).toBe(true);
  expect(unexpected).toEqual([]);
  expect(channels).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([
    0,
    0,
    '',
  ]);
});
