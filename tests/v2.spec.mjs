import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { shot } from './shots.mjs';

const vectors = JSON.parse(await readFile(new URL('../fixtures/zip321.json', import.meta.url), 'utf8'));
const memo = 'MRL-20261212-A-B';
const display = (text) => ({ encoding: 'WALLET_TEXT', text });
const observation = {
  schemaVersion: 2,
  network: 'TESTNET',
  source: 'SIMULATED',
  output: null,
  chain: null,
  walletBuild: 'Zodl 1.0.0',
  amountZatoshi: '100000',
  memo: display('MRL-12-A-B XYZ '),
  txid: 'ab'.repeat(32),
};
const base = process.env.GITHUB_ACTIONS === 'true' ? '/memo-relay-lab/' : '/';
const unexpected = new WeakMap();
const button = (page, name) => page.getByRole('button', { name });
test.beforeEach(async ({ page, context }) => {
  const violations = [];
  unexpected.set(page, violations);
  await page.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.cspViolations.push(event.effectiveDirective);
    });
  });
  page.on('pageerror', (e) => violations.push(e.message));
  page.on('websocket', () => violations.push('socket'));
  await context.route('**/*', async (route) => {
    const r = route.request(),
      url = new URL(r.url()),
      assetPath = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null;
    if (
      url.origin !== 'http://127.0.0.1:4178' ||
      url.search ||
      r.method() !== 'GET' ||
      r.postData() ||
      (url.pathname !== '/favicon.ico' &&
        (assetPath === null || !/^(?:assets\/[a-z0-9_.-]+\.(?:css|js|wasm|woff2))?$/i.test(assetPath)))
    ) {
      violations.push('unexpected request');
      return route.abort();
    }
    return route.continue();
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(base);
  await button(page, 'Demo Pass').click();
});
test.afterEach(async ({ page }) => {
  expect(unexpected.get(page)).toEqual([]);
  expect(await page.evaluate(() => window.cspViolations)).toEqual([]);
  expect(
    await page.evaluate(async () => [
      localStorage.length,
      sessionStorage.length,
      document.cookie,
      (await indexedDB.databases()).length,
      (await navigator.serviceWorker.getRegistrations()).length,
      (await caches.keys()).length,
    ]),
  ).toEqual([0, 0, '', 0, 0, 0]);
});
async function download(page, name) {
  const waiting = page.waitForEvent('download');
  await button(page, name).click();
  return readFile(await (await waiting).path(), 'utf8');
}
async function drop(page, data) {
  await page.locator('.obs-top').evaluate((el, raw) => {
    const dt = new DataTransfer();
    dt.items.add(new File([raw], 'observation.json', { type: 'application/json' }));
    for (const type of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, JSON.stringify(data));
}
async function fits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
for (const width of [1440, 375]) {
  test.describe(width + 'px', () => {
    test.use({
      viewport: { width, height: width === 375 ? 812 : 1050 },
      isMobile: width === 375,
      hasTouch: width === 375,
    });
    test('inspect every preset locally without changing the request', async ({ page }) => {
      await button(page, 'ZIP-321 Inspector').click();
      const panel = page.locator('.inspection');
      await expect(panel).toContainText('100000 zatoshi');
      await expect(panel).toContainText('16 bytes');
      await expect(panel).toContainText('orchard · Orchard-only');
      await expect(panel).toContainText('Allowed format');
      await fits(page);
      if (width === 1440) await shot(page, 'v2-inspector.png');
      await button(page, 'O02 · Multi-Recipient').click();
      await expect(panel).toContainText('✓ Valid');
      await expect(panel).toContainText('Inspection only');
      await expect(panel).toContainText('MULTIPLE_RECIPIENTS');
      await expect(panel.locator('.recipient')).toHaveCount(2);
      await expect(panel).toContainText('12345600000 zatoshi');
      await expect(panel).toContainText('unicode memo');
      await fits(page);
      for (const [name, error] of [
        ['Bad address checksum', 'INVALID_ADDRESS'],
        ['513-byte', 'MEMO_TOO_LONG'],
        ['Transparent with', 'TRANSPARENT_MEMO'],
        ['Unknown required', 'UNKNOWN_REQUIRED_PARAMETER'],
        ['Duplicate parameter', 'DUPLICATE_PARAMETER'],
        ['Base64URL padding', 'INVALID_MEMO_BASE64URL'],
      ]) {
        await button(page, name).click();
        await expect(panel).toContainText(error);
        await expect(panel).toContainText('Invalid');
      }
      await panel.locator('textarea').fill(vectors.derived[5].uri);
      await expect(panel).toContainText('512 bytes');
      await expect(panel).toContainText('Blocked');
      await expect(page.locator('a[href^="zcash:"], .inspection img')).toHaveCount(0);
      await button(page, 'Workbench').click();
      await expect(page.getByTestId('verdict')).toHaveText('MATCH');
      await expect(page.getByLabel('Memo code', { exact: true })).toHaveValue(memo);
    });
    test('drop, compare, preview exact exports, record two rows and clear on reload', async ({ page }) => {
      await fits(page);
      await button(page, 'Record Run to Matrix').click();
      await drop(page, observation);
      await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
      await expect(page.locator('.diff del').first()).toBeVisible();
      await expect(page.locator('.diff mark').last()).toContainText('␠');
      await page.getByText('Preview Redacted Output', { exact: true }).click();
      const pre = page.locator('.report pre');
      await expect(pre).toContainText('MEMO_MISMATCH');
      const preview = await pre.textContent();
      expect(await download(page, 'Download Redacted Report')).toBe(preview);
      await expect(pre).toContainText('MEMO_MISMATCH');
      expect(await pre.textContent()).not.toBe(preview);
      await button(page, /^Markdown$/).click();
      const md = await pre.textContent();
      await button(page, 'Copy GitHub Issue').click();
      await expect(page.getByText('Redacted issue copied.')).toBeVisible();
      expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n')).toBe(md);
      await fits(page);
      await button(page, 'Record Run to Matrix').click();
      await button(page, /^Matrix/).click();
      await expect(page.locator('.log tbody tr')).toHaveCount(2);
      const table = await download(page, 'Redacted Markdown Table');
      const json = await download(page, 'Redacted JSON');
      expect(JSON.parse(json)[1]).toMatchObject({
        walletBuild: 'Zodl 1.0.0',
        source: 'SIMULATED',
        mismatchCode: 'MEMO_MISMATCH, NO_CONFIRMATION_METADATA',
      });
      for (const text of [table, json, preview, md]) {
        expect(text).toContain('SIMULATED');
        for (const s of [
          memo,
          observation.memo.text,
          observation.txid,
          vectors.addresses.U,
          'zcash:',
          '100000',
        ])
          expect(text).not.toContain(s);
      }
      await fits(page);
      await page.reload();
      await button(page, /^Matrix/).click();
      await expect(page.locator('.log')).toContainText('0 runs');
      await expect(
        page.getByRole('link', { name: /published cross-client results/i }),
      ).toHaveAttribute(
        'href',
        'https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/nu8-ecosystem-matrix.md',
      );
      await button(page, 'Workbench').click();
      await expect(
        page.getByRole('link', { name: /Cross-client evidence/i }),
      ).toHaveAttribute(
        'href',
        'https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/nu8-ecosystem-matrix.md',
      );
      await expect(
        page.getByRole('link', { name: /Reproduce parser findings/i }),
      ).toHaveAttribute(
        'href',
        'https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/findings.md',
      );
      await fits(page);
    });
    test('blocks paste, typed keys, leaked files and malformed schemas', async ({ page }) => {
      const input = page.getByLabel('Memo code', { exact: true });
      const secret = 'uviewtest1example';
      await input.fill(secret);
      await expect(page.getByRole('alert')).toContainText('Privacy warning');
      await expect(input).toHaveValue(memo);
      await page.evaluate(() => navigator.clipboard.writeText('test '.repeat(12)));
      await input.selectText();
      await input.press('Control+v');
      await expect(input).toHaveValue(memo);
      await drop(page, { ...observation, unknown: { deep: secret } });
      await expect(page.getByRole('alert')).toContainText('Privacy warning');
      await drop(page, { ...observation, amountZatoshi: 1 });
      await expect(page.getByRole('alert')).toContainText('unsigned integer string');
      await expect(page.getByTestId('verdict')).toHaveText('MATCH');
      await page.locator('#observation-file').setInputFiles({
        name: 'private.json',
        mimeType: 'application/json',
        buffer: Buffer.from('secret-extended-key-example'),
      });
      await expect(page.getByRole('alert')).toContainText('Privacy warning');
      await expect(page.locator('body')).not.toContainText(secret);
    });
    test('watcher command updates exactly and refuses unsafe codes', async ({ page }) => {
      await page.getByText('Local watcher command', { exact: true }).click();
      const code = page.locator('.handoff code');
      await expect(code).toContainText('--amount-zatoshi 100000 --memo ' + memo);
      await page.locator('.request-row input').first().fill('0.00000001');
      await page.getByLabel('Memo code', { exact: true }).fill('MRL-TEST');
      if (!(await code.isVisible())) await page.getByText('Local watcher command', { exact: true }).click();
      await expect(code).toContainText('--amount-zatoshi 1 --memo MRL-TEST');
      await button(page, 'Copy command').click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await code.textContent());
      await expect(code).not.toContainText(vectors.addresses.U);
      await fits(page);
      await page.getByLabel('Memo code', { exact: true }).fill('X;echo');
      await expect(code).toHaveCount(0);
      await expect(page.getByRole('img')).toHaveCount(0);
    });
  });
}
test('empty, missing, non-UTF-8, pending and duplicate observations stay distinct', async ({ page }) => {
  await drop(page, { ...observation, memo: display('') });
  await expect(page.getByTestId('memo-diff')).toContainText('(empty)');
  await drop(page, { ...observation, memo: null });
  await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
  await expect(page.locator('.codes')).toContainText('MEMO_MISSING');
  await drop(page, {
    ...observation,
    txid: null,
    memo: { encoding: 'ZIP302_FIELD', base64url: Buffer.alloc(512, 255).toString('base64url') },
  });
  await expect(page.locator('.comparison')).toContainText('Non-UTF-8');
  await drop(page, { ...observation, status: 'PENDING' });
  await expect(page.getByTestId('verdict')).toHaveText('PENDING');
  await drop(page, { ...observation, matchCount: 2 });
  await expect(page.getByTestId('verdict')).toHaveText('DUPLICATE');
});
// Synthetic ZIP-316 containers with zero-filled receiver bytes. Decoder tests
// only. Never confirm ownership, produce a live QR or use these for payment.
const zeroOrchard =
  'utest176pe5f3x3gh38t9lkyevvh5xjxtyje7fux2ltc8axm3hqnl2ch6ulyr0sc94sgcl96l83fk3esswvd99alrt5karjvrenvk93cfgesnn';
test('blank CSV evidence stays unavailable through the report, then resolves after enhance', async ({
  page,
}) => {
  await button(page, 'New Live Test').click();
  await page.getByLabel('Orchard-only Testnet address').fill(zeroOrchard);
  await page.getByLabel('Memo code', { exact: true }).fill('MRL-FAKE');
  const unavailable = {
    ...observation,
    source: 'CSV_HINT',
    walletBuild: 'zcash-devtool@8e760fe8',
    memo: null,
    txid: null,
    matchCount: 1,
    reason: 'CSV_MEMO_UNAVAILABLE',
    expected: { amountZatoshi: '100000', memoText: 'MRL-FAKE' },
  };
  for (const status of ['PENDING', 'NEEDS_RECHECK']) {
    await drop(page, { ...unavailable, status });
    await expect(page.getByTestId('verdict')).toHaveText(status);
    await expect(page.locator('.observation-data')).toContainText('Memo unavailable');
    await expect(page.locator('.comparison')).toContainText('Not observed');
    await expect(page.locator('.codes')).toContainText('CSV_MEMO_UNAVAILABLE');
    await expect(page.getByTestId('memo-diff')).toHaveCount(0);
  }
  const body = await download(page, 'Download Redacted Report');
  expect(body).not.toContain('MRL-FAKE');
  expect(JSON.parse(body)).toMatchObject({
    verdict: { codes: ['CSV_MEMO_UNAVAILABLE'] },
    observation: { memoEncoding: null },
    fingerprints: { observationMemo: null },
  });
  await drop(page, { ...unavailable, reason: 'EXACT_CSV_OUTPUT', memo: display('MRL-FAKE') });
  await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
  await expect(page.locator('.status-card')).toContainText('PAYLOAD_MATCH · UNBOUND');
});
test('tabs show keyboard focus only and the mismatch preset uses a neutral selection', async ({ page }) => {
  await expect(page.locator('.request-row small').first()).toHaveText('100000 zatoshi');
  await expect(page.locator('.request-row small').last()).toHaveText('16 / 512 bytes · UTF-8');
  await page.getByText('Parsed ZIP-321', { exact: true }).click();
  await expect(page.locator('.inline-actions dt', { hasText: /^zatoshi$/ })).toBeVisible();
  const scenario = button(page, /Simulated Mismatch/);
  await scenario.click();
  await expect(scenario).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(scenario).not.toHaveCSS('color', 'rgb(192, 40, 29)');
  for (const tab of await page.locator('.tabs button').all()) {
    await tab.click();
    await expect(tab).toHaveCSS('outline-style', 'none');
  }
  await page.keyboard.press('Shift+Tab');
  const stress = button(page, 'Stress Pack');
  await expect(stress).toBeFocused();
  await expect(stress).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Shift+Tab');
  const inspector = button(page, 'ZIP-321 Inspector');
  await expect(inspector).toBeFocused();
  await inspector.press('Enter');
  await expect(page.locator('.inspection')).toContainText('100000 zatoshi');
});
const mixed =
  'utest1hjwenp6dvvg9m5vmu40mdh49ka38ljt652g8rlns7mvwhw2yk2zvfchg7537zh6ykpg7rs06998pzmg995lhamtlzsnhfayeq5mvrzavtqlc537utg9k87n8wdy9lfggkfc5z8s4cd3';
test('composite UA shows every known receiver and is blocked by policy', async ({ page }) => {
  await button(page, 'ZIP-321 Inspector').click();
  await page.locator('.inspection textarea').fill('zcash:' + mixed + '?amount=1&memo=QQ');
  await expect(page.locator('.checks')).toContainText('✓ Valid');
  await expect(page.locator('.inspection')).toContainText('NOT_ORCHARD_ONLY');
  await expect(page.locator('.recipient')).toContainText('orchard + p2pkh');
});
for (const width of [1440, 320]) {
  test('manual entry and watcher provenance without a live handoff at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await button(page, 'New Live Test').click();
    await page.getByText('Request details & URI inspector', { exact: true }).click();
    await page
      .getByRole('textbox', { name: 'ZIP-321 URI', exact: true })
      .fill('zcash:' + zeroOrchard + '?amount=1&memo=QQ');
    await button(page, 'Validate and use request').click();
    await expect(page.getByRole('alert')).toContainText('Inspection only');
    await expect(page.getByLabel('Orchard-only Testnet address')).toBeEmpty();
    await button(page, 'New Live Test').click();
    await page.getByLabel('Orchard-only Testnet address').fill(zeroOrchard);
    await page.getByLabel('Memo code', { exact: true }).fill('MRL-FAKE');
    await page.getByText('Enter wallet B data manually').click();
    await page.getByLabel('Wallet build', { exact: true }).fill('Zingo PC 3.0.0');
    await page.getByLabel('Block height', { exact: true }).fill('4737123');
    await page.getByLabel('Confirmations', { exact: true }).fill('31');
    await page.getByLabel('Observed amount (TAZ)').fill('0.001');
    await page.getByLabel('Observed memo').fill('MRL-FAKE');
    await button(page, 'Apply observation').click();
    await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
    await expect(page.locator('.status-card')).toContainText('PAYLOAD_MATCH · UNBOUND');
    await expect(page.locator('.tag')).toHaveText('MANUAL_WALLET');
    await expect(page.locator('.metadata')).toContainText('4,737,123');
    await expect(page.locator('.metadata')).toContainText('31');
    const manualReport = await download(page, 'Download Redacted Report');
    expect(manualReport).not.toMatch(/4737123|blockHeight|confirmations/);
    expect(JSON.parse(manualReport).verdict.inclusion).toBe('UNKNOWN');
    await fits(page);
    await page.getByLabel('Observed amount (TAZ)').fill('1.000000001');
    await button(page, 'Apply observation').click();
    await expect(page.getByRole('alert')).toContainText('INVALID_AMOUNT');
    await expect(page.getByTestId('verdict')).toHaveText('PENDING');
    await expect(page.locator('.empty-observation')).toBeVisible();
    for (const name of ['Download Redacted Report', 'Copy GitHub Issue', 'Record Run to Matrix'])
      await expect(button(page, name)).toBeDisabled();
    await page.getByLabel('Observed amount (TAZ)').fill('0.001');
    await page.getByLabel('Observed memo').fill('');
    await page.getByLabel('Wallet explicitly shows an empty memo').check();
    await button(page, 'Apply observation').click();
    await expect(page.getByTestId('memo-diff')).toContainText('empty');
    await expect(button(page, 'Download Redacted Report')).toBeEnabled();
    await drop(page, { ...observation, source: 'CSV_HINT', memo: display('MRL-FAKE') });
    await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
    await expect(page.locator('.status-card')).toContainText('PAYLOAD_MATCH · UNBOUND');
    await expect(page.locator('.tag')).toHaveText('CSV_HINT');
    await expect(page.getByRole('img')).toHaveCount(0);
    await expect(button(page, 'Copy URI')).toHaveCount(0);
    await fits(page);
  });
}
test('a Unicode memo round-trips through the request, manual entry and verdict', async ({ page }) => {
  await button(page, 'New Live Test').click();
  await page.getByLabel('Orchard-only Testnet address').fill(zeroOrchard);
  const memoField = page.getByLabel('Memo code', { exact: true });
  await memoField.fill('Сәлем 👋');
  await expect(page.locator('.request-row small').last()).toHaveText('15 / 512 bytes · UTF-8');
  await page.getByText('Enter wallet B data manually').click();
  await page.getByLabel('Wallet build', { exact: true }).fill('zingo-pc@3.0.0');
  await page.getByLabel('Observed amount (TAZ)').fill('0.001');
  await page.getByLabel('Observed memo').fill('Сәлем 👋');
  await button(page, 'Apply observation').click();
  await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
  await expect(page.locator('.status-card')).toContainText('PAYLOAD_MATCH · UNBOUND');
  await page.getByText('Local watcher command', { exact: true }).click();
  await expect(page.locator('.handoff')).toContainText('manual entry');
});
test('a normalized Unicode memo is a mismatch with a named likely cause', async ({ page }) => {
  await button(page, 'New Live Test').click();
  await page.getByLabel('Orchard-only Testnet address').fill(zeroOrchard);
  await page.getByLabel('Memo code', { exact: true }).fill('Café MRL');
  await page.getByText('Enter wallet B data manually').click();
  await page.getByLabel('Observed amount (TAZ)').fill('0.001');
  await page.getByLabel('Wallet build', { exact: true }).fill('zingo-pc@3.0.0');
  await page.getByLabel('Observed memo').fill('Café MRL');
  await button(page, 'Apply observation').click();
  await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
  await expect(page.locator('.status-card')).toContainText('PAYLOAD_MISMATCH · UNBOUND');
  await expect(page.locator('.codes')).toContainText('MEMO_UNICODE_NORMALIZED');
  await expect(page.locator('.codes')).toContainText('Unicode normalization');
});
test('the inspector names the ZIP-302 memo type and flags an uppercase scheme', async ({ page }) => {
  await button(page, 'ZIP-321 Inspector').click();
  const area = page.locator('.inspection textarea');
  const U = vectors.addresses.U;
  await area.fill('ZCASH:' + U + '?amount=1&memo=QUIAAA');
  await expect(page.locator('.inspection')).toContainText('NON_LOWERCASE_SCHEME');
  await expect(page.getByTestId('zip302')).toHaveText('Text (UTF-8) · wallets drop 2 trailing zero bytes');
  await area.fill('zcash:' + U + '?amount=1&memo=_w');
  await expect(page.getByTestId('zip302')).toHaveText('Arbitrary data (0xFF)');
  await expect(page.locator('.inspection')).not.toContainText('NON_LOWERCASE_SCHEME');
});
test('the stress pack exports address-free vectors and loads a case into a live test', async ({ page }) => {
  await button(page, 'Stress Pack').click();
  await expect(page.locator('.stress-case')).toHaveCount(9);
  await shot(page, 'v2-stress-pack.png');
  const body = await download(page, 'Download vectors (JSON)');
  const pack = JSON.parse(body);
  expect(pack.cases).toHaveLength(9);
  expect(body).not.toContain(vectors.addresses.U);
  await button(page, 'Use Mixed line breaks in a live test').click();
  await expect(page.getByTestId('verdict')).toHaveText('PENDING');
  await expect(page.locator('.byte-count')).toHaveText('29 / 512 bytes · UTF-8');
  await button(page, 'Stress Pack').click();
  await button(page, 'Use 512-byte maximum in a live test').click();
  await expect(page.locator('.byte-count')).toHaveText('512 / 512 bytes · UTF-8');
  await fits(page);
});

async function prepareLiveObservation(page) {
  await button(page, 'New Live Test').click();
  await page.getByLabel('Orchard-only Testnet address').fill(zeroOrchard);
  await page.getByLabel('Memo code', { exact: true }).fill('MRL-FAKE');
  const chain = {
    proof_source: 'VALIDATING_NODE',
    consensus_branch_id: '42e13092',
    block_height: 4737005,
    block_hash: 'bc'.repeat(32),
    tip_height: 4737006,
    tip_hash: 'de'.repeat(32),
    confirmations: 2,
    checked_at_utc: '2026-12-13T10:00:00Z',
  };
  const input = {
    ...observation,
    source: 'LOCAL_WALLET_DB',
    memo: display('MRL-FAKE'),
    chain,
    output: {
      pool: 'ORCHARD',
      output_index: 0,
      recipient_account_ref: 'B',
      direction: 'INCOMING',
      is_change: false,
    },
  };
  return input;
}

test('Live rejects user-supplied recorded replay provenance', async ({ page }) => {
  const input = await prepareLiveObservation(page);
  await drop(page, { ...input, source: 'RECORDED_TESTNET' });
  await expect(page.getByRole('alert')).toContainText(
    'RECORDED_TESTNET is reserved for the built-in replay loader',
  );
  await expect(page.getByTestId('verdict')).toHaveText('PENDING');
  await expect(page.locator('.observation-data')).toHaveCount(0);
  await expect(button(page, 'Download Redacted Report')).toBeDisabled();
});

test('a rejected import locks the previous match until confirmation or a valid replacement', async ({
  page,
}) => {
  const input = await prepareLiveObservation(page);
  await drop(page, input);
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  const actions = ['Download Redacted Report', 'Copy GitHub Issue', 'Record Run to Matrix'];
  for (const name of actions) await expect(button(page, name)).toBeEnabled();
  await page.getByText('Preview Redacted Output', { exact: true }).click();
  await expect(page.locator('.report pre')).toContainText('PAYLOAD_MATCH');
  await page.locator('#observation-file').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  const banner = page.locator('.comparison .warning');
  await expect(banner).toContainText(
    'The latest import was rejected. The displayed result is from the previous file.',
  );
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await expect(page.locator('.report pre')).toHaveCount(0);
  for (const name of actions) await expect(button(page, name)).toBeDisabled();
  await button(page, 'Allow export of previous result').click();
  await expect(banner).toContainText('Export of the previous result is enabled');
  for (const name of actions) await expect(button(page, name)).toBeEnabled();
  expect(JSON.parse(await download(page, actions[0])).verdict.status).toBe('MATCH');
  await drop(page, { ...input, source: 'RECORDED_TESTNET' });
  await expect(page.getByRole('alert')).toContainText('RECORDED_TESTNET');
  await expect(button(page, 'Allow export of previous result')).toBeVisible();
  for (const name of actions) await expect(button(page, name)).toBeDisabled();
  await drop(page, { ...input, txid: '12'.repeat(32), memo: display('CHANGED') });
  await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
  await expect(banner).toHaveCount(0);
  for (const name of actions) await expect(button(page, name)).toBeEnabled();
  expect(JSON.parse(await download(page, actions[0])).verdict.status).toBe('MISMATCH');
});

test('literal wallet NULs are visible and stale evidence cannot restore a missing output', async ({ page }) => {
  const input = await prepareLiveObservation(page);
  await drop(page, { ...input, memo: display(input.memo.text + '\0') });
  await expect(page.getByTestId('verdict')).toHaveText('MISMATCH');
  await expect(page.getByTestId('memo-diff').locator('mark')).toHaveText('⟨U+0000⟩');
  await expect(page.locator('.status-card')).toContainText('DISPLAY_TEXT_MISMATCH');

  const confirmed = { ...input, output: { ...input.output, output_index: input.output.output_index + 1 } };
  await drop(page, confirmed);
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await drop(page, {
    ...input, status: 'PENDING', reason: 'NO_MATCHING_OUTPUT', matchCount: 0,
    output: null, chain: null, memo: null, amountZatoshi: null,
  });
  await expect(page.locator('.codes')).toContainText('NO_MATCHING_OUTPUT');
  await expect(page.locator('.codes')).toContainText('CONFIRMATION_REGRESSED');
  await drop(page, confirmed);
  await expect(page.locator('.status-card')).toContainText('PAYLOAD_MATCH · BOUND · REGRESSED');
  const report = JSON.parse(await download(page, 'Download Redacted Report'));
  expect(report.verdict).toMatchObject({ status: 'NEEDS_RECHECK', inclusion: 'REGRESSED', notices: [] });
  expect(report.observation.confirmationTier).toBe('REGRESSED');
});

test('same-height reorg and duplicate pending retain their reasons in offline reports', async ({ page }) => {
  const input = await prepareLiveObservation(page);
  const { chain } = input;
  await drop(page, { ...input, source: 'RECORDED_TESTNET' });
  await expect(page.getByRole('alert')).toContainText('Invalid observation');
  await drop(page, input);
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  await expect(page.locator('.status-card')).toContainText('DISPLAY_TEXT_MATCH');
  await expect(page.locator('.status-card')).not.toContainText('RAW_BYTES_MATCH');
  await drop(page, { ...input, chain: { ...chain, block_hash: 'ac'.repeat(32) } });
  await expect(page.locator('.codes')).toContainText('BLOCK_CHANGED');
  await expect(page.locator('.status-card')).toContainText('REGRESSED');
  const second = { ...input, output: { ...input.output, output_index: 1 } };
  await drop(page, second);
  await expect(page.getByTestId('verdict')).toHaveText('MATCH');
  const pending = { ...second, chain: null, status: 'PENDING' };
  await drop(page, pending);
  await expect(page.locator('.codes')).toContainText('CONFIRMATION_REGRESSED');
  await drop(page, pending);
  await expect(page.locator('.codes')).toContainText('DUPLICATE_OBSERVATION');
  const report = JSON.parse(await download(page, 'Download Redacted Report'));
  expect(report.verdict.codes).toContain('CONFIRMATION_REGRESSED');
  expect(report.verdict.notices).toEqual(['DUPLICATE_OBSERVATION']);
});

function expectSimulatedExport(body) {
  expect(body).toContain('SIMULATED');
  expect(body).toContain('PAYLOAD_MATCH');
  expect(body).not.toMatch(
    /RECORDED_TESTNET|LOCAL_WALLET_DB|CSV_HINT|block_?(height|hash)|tip_?(height|hash)|confirmations|checked_at_utc/i,
  );
  expect(body).not.toMatch(/\b473700[57]\b|4,737,00[57]|2026-12-16|Café/);
  for (const value of ['ab', 'cd', 'ef', '89', '12']) expect(body).not.toContain(value.repeat(32));
}

for (const width of [1440, 320]) {
  test('judge diagnostics replay and redact all three cases at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    const nav = page.getByRole('navigation', { name: 'Judge diagnostic replays' });
    await expect(nav).toContainText('simulated');
    const scenarios = [
      ['Unbound CSV Match', 'NEEDS_RECHECK', 'UNBOUND', 'UNKNOWN', 'DISPLAY_TEXT_MATCH'],
      ['Same-Height Reorg', 'NEEDS_RECHECK', 'BOUND', 'REGRESSED', 'BLOCK_CHANGED'],
      ['Short ZIP-302 Padded Memo', 'MATCH', 'UNBOUND', 'UNKNOWN', 'RAW_BYTES_MATCH'],
    ];
    for (const [name, status, binding, inclusion, reason] of scenarios) {
      const choice = nav.getByRole('button', { name });
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.obs-source .tag')).toHaveText('SIMULATED');
      await expect(page.getByTestId('verdict')).toHaveText(status);
      const card = page.locator('.status-card');
      await expect(card).toContainText(['PAYLOAD_MATCH', binding, inclusion].join(' · '));
      await expect(page.locator('.comparison')).toContainText(reason);
      await expect(page.locator('.comparison')).not.toContainText('MEMO_MISMATCH');
      if (name === 'Unbound CSV Match') await expect(card).toContainText('recorded replay are blocked');
      if (name === 'Same-Height Reorg') {
        await expect(card).toContainText('earlier confirmation was withdrawn');
        await expect(page.locator('.metadata')).toContainText('4,737,005');
      }
      if (name === 'Short ZIP-302 Padded Memo') {
        await expect(card).toContainText('DISPLAY_TEXT_MATCH');
        await expect(page.locator('.observation-data')).toContainText('raw bytes');
      }
      await fits(page);
      const json = await download(page, 'Download Redacted Report');
      expectSimulatedExport(json);
      expect(JSON.parse(json).verdict).toMatchObject({ status, binding, inclusion });
      await page.getByText('Preview Redacted Output', { exact: true }).click();
      await button(page, /^Markdown$/).click();
      const issue = await page.locator('.report pre').innerText();
      expectSimulatedExport(issue);
      expect(issue).toContain(reason);
      await button(page, 'Record Run to Matrix').click();
    }
    await button(page, /^Matrix/).click();
    const table = await download(page, 'Redacted Markdown Table');
    const rows = await download(page, 'Redacted JSON');
    for (const body of [table, rows]) {
      expectSimulatedExport(body);
      expect(body).toContain('BLOCK_CHANGED');
      expect(body).toContain('RAW_BYTES_MATCH');
    }
    expect(JSON.parse(rows).map((row) => row.source)).toEqual(Array(3).fill('SIMULATED'));
    await fits(page);
  });
}

test('a rejected import locks a diagnostic replay until a fresh run', async ({ page }) => {
  await button(page, 'Same-Height Reorg').click();
  await drop(page, { ...observation, source: 'RECORDED_TESTNET' });
  await expect(page.locator('.comparison .warning')).toContainText('simulated demo');
  await expect(button(page, 'Download Redacted Report')).toBeDisabled();
  await expect(button(page, 'Record Run to Matrix')).toBeDisabled();
  await button(page, 'Short ZIP-302 Padded Memo').click();
  await expect(page.locator('.warning')).toHaveCount(0);
  const report = JSON.parse(await download(page, 'Download Redacted Report'));
  expect(report.verdict.rawBytes).toBe('RAW_BYTES_MATCH');
  expect(report.verdict.codes).not.toContain('BLOCK_CHANGED');
});

for (const width of [1440, 320]) {
  test('inspect a pasted batch without applying it to the Workbench at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const sample = vectors.derived[0].uri;
    const fields = new URL(sample).searchParams;
    const batch = 'zcash:?memo.10=' + fields.get('memo') + '&address.1=' + zeroOrchard +
      '&address.10=' + vectors.addresses.U + '&amount.1=' + fields.get('amount');
    await button(page, 'ZIP-321 Inspector').click();
    const panel = page.locator('.inspection');
    await page.evaluate((uri) => navigator.clipboard.writeText(uri), batch);
    const uri = panel.locator('textarea');
    await uri.selectText();
    await uri.press('ControlOrMeta+v');
    await expect(panel.locator('.checks')).toContainText('✓ Valid');
    await expect(panel.locator('.checks')).toContainText('Inspection only');
    await expect(panel.getByRole('status')).toContainText('only the first recipient without warning');
    const recipients = panel.locator('.recipient');
    await expect(recipients).toHaveCount(2);
    await expect(recipients.locator('code')).toHaveText(['address.1', 'address.10']);
    await expect(recipients.first()).toContainText(zeroOrchard);
    await expect(recipients.first()).toContainText(observation.amountZatoshi + ' zatoshi');
    await expect(recipients.first()).toContainText('Absent');
    await expect(recipients.last()).toContainText(vectors.addresses.U);
    await expect(recipients.last()).toContainText('Unspecified');
    await expect(recipients.last()).toContainText(memo);
    await fits(page);
    await uri.fill(batch + '&memo.10=');
    await expect(panel).toContainText('DUPLICATE_PARAMETER');
    await expect(recipients).toHaveCount(0);
    await expect(panel.getByRole('status')).toHaveCount(0);
    await button(page, 'Workbench').click();
    await page.getByText('Request details & URI inspector', { exact: true }).click();
    await page.getByRole('textbox', { name: 'ZIP-321 URI', exact: true }).fill(batch);
    await button(page, 'Validate and use request').click();
    await expect(page.getByRole('alert')).toContainText('One wallet B receipt cannot verify a batch');
    await expect(page.getByTestId('verdict')).toHaveText('MATCH');
    await expect(page.getByLabel('Memo code', { exact: true })).toHaveValue(memo);
  });

  test('observation summary keeps status and build tokens intact at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    const input = await prepareLiveObservation(page);
    await drop(page, {
      ...input,
      walletBuild: 'zcash-devtool@8e760fe8',
      output: { ...input.output, pool: 'IRONWOOD' },
      chain: { ...input.chain, proof_source: 'LIGHTWALLETD_ONLY' },
    });
    await expect(page.getByTestId('verdict')).toHaveText('NEEDS_RECHECK');
    await expect(page.locator('.observation-data')).toContainText('Reported output pool: IRONWOOD');
    await expect(page.locator('.verdict-axes')).toContainText('PAYLOAD_MATCH · BOUND · SERVER_REPORTED');
    await page.getByText('How to read the three checks').click();
    const key = page.locator('.verdict-key dl');
    await expect(key).toBeVisible();
    await expect(key.locator('dt')).toHaveText(['Payload', 'Binding', 'Inclusion']);
    await expect(key).toContainText('SERVER_REPORTED from lightwalletd means NEEDS_RECHECK');
    await expect(key).toContainText('NEEDS_RECHECK. CONFIRMED means the file supplies internally consistent');
    await expect(key).toContainText('cannot authenticate its source or query a node');
    expect(await page.locator('.verdict-chip, .verdict-details, .verdict-key dd').evaluateAll(
      (elements) => elements.every((el) => el.scrollWidth <= el.clientWidth),
    )).toBe(true);
    const lines = await page.locator('.metadata dd').evaluateAll((els) =>
      els.map((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return { text: el.textContent, lines: r.getClientRects().length };
      }),
    );
    expect(lines).toEqual([
      { text: 'zcash-devtool@8e760fe8', lines: 1 },
      { text: 'SERVER_REPORTED', lines: 1 },
      { text: '4,737,005', lines: 1 },
      { text: '2', lines: 1 },
    ]);
    await fits(page);
  });
}

test('live Rust ZIP-321 checks indexed bytes and network locally', async ({ page }) => {
  const response = page.waitForResponse(r => /zip321_oracle_bg.*\.wasm$/.test(r.url()));
  await button(page, 'ZIP-321 Inspector').click();
  expect((await response).ok()).toBe(true);
  const panel = page.getByTestId('oracle');
  await expect(panel.locator('summary')).toContainText('Payments match');
  await panel.locator('summary').click();
  const input = page.locator('.inspection textarea');
  await input.fill('zcash:?address.7=' + vectors.addresses.S + '&amount.7=0.29&memo.7=_wA');
  await expect(panel).toContainText('#7 · 29000000 zatoshi · Invalid UTF-8');
  await expect(panel).toContainText('Memo (Base64URL) · _wA');
  await expect(panel.locator('summary')).toContainText('Payments match');
  await page.getByLabel('Reference network').selectOption('mainnet');
  await expect(panel).toContainText('NetworkMismatch');
  await input.fill('zcash:' + vectors.addresses.S + '?amount=1e-5');
  await expect(panel).toContainText('Both rejected');
  await expect(panel).toContainText('ParseError');
});

test('live oracle loads on demand and compares all three Testnet presets', async ({ page }) => {
  const wasm = /zip321_oracle_bg.*\.wasm$/;
  const loads = () => page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => /zip321_oracle_bg.*\.wasm$/.test(r.name)).length);
  expect(await loads()).toBe(0);
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const response = page.waitForResponse(r => wasm.test(r.url()));
  await button(page, 'ZIP-321 Inspector').click();
  const asset = await response;
  expect(asset.status()).toBe(200);
  expect(new URL(asset.url()).pathname.startsWith(base + 'assets/')).toBe(true);
  expect(asset.headers()['content-type']).toContain('application/wasm');
  const oracle = page.getByTestId('oracle');
  await expect(oracle).toContainText('LIVE RUST zip321 0.11.0 WASM (58 kB gzip)');
  await button(page, 'O02 · Multi-Recipient (38B Memo)').click();
  await expect(oracle).toContainText('Payments match · 2 recipients');
  await expect(page.locator('.recipient').nth(1)).toContainText('38 bytes');
  await button(page, 'F-06 · 0xFF Arbitrary Bytes').click();
  await expect(oracle).toContainText('Payments match · 0xFF arbitrary data');
  await expect(page.getByTestId('zip302')).toContainText('Arbitrary data');
  await oracle.locator('summary').click();
  await expect(oracle).toContainText('Memo (Base64URL) · _w');
  await page.getByLabel('Reference network').selectOption('mainnet');
  await expect(oracle).toContainText('NetworkMismatch');
  await page.setViewportSize({ width: 320, height: 900 });
  await button(page, 'F-17 · Ambiguous Amount=1').click();
  await expect(oracle).toContainText('testnet · Lab blocked ambiguous key · Rust accepted with amount unset');
  await expect(page.locator('.inspection')).toContainText('AMBIGUOUS_PARAMETER_CASE');
  await fits(page);
  expect(await loads()).toBe(1);
  expect(errors).toEqual([]);
});
