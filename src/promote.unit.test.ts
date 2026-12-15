import { beforeEach, afterEach, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promote } from '../scripts/promote-live-fixture.mjs';
import { validateRecording } from './recording';
import { replayReport } from './exports';

// Synthetic watcher output only. No test ever writes to the app fixture directory.
const expected = { memoText: 'MRL-PRIVATE', amountZatoshi: '918273645' };
const base = {
  ...expected,
  expected,
  schemaVersion: 1,
  source: 'LOCAL_WATCHER',
  network: 'TESTNET',
  status: 'CONFIRMED',
  matchCount: 1,
  reason: 'EXACT_CSV_OUTPUT',
  walletBuild: 'zcash-devtool@8e760fe8',
  memoEncoding: 'WALLET_TEXT',
  txid: 'a1'.repeat(32),
};
let dir: string, source: string, target: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mrl-promotion-'));
  source = join(dir, 'input.json');
  target = join(dir, 'replay.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
it.each([
  {},
  { memoText: 'CHANGED', reason: 'AMOUNT_ONLY_CANDIDATE' },
  { amountZatoshi: '123456789', reason: 'MEMO_CANDIDATE' },
])('replays independently compared data %#', async (patch) => {
  writeFileSync(source, JSON.stringify({ ...base, ...patch }));
  const report = await promote(source, target);
  const body = readFileSync(target, 'utf8');
  expect(validateRecording(JSON.parse(body))).toEqual(report);
  expect(report.verdict.status).toBe('reason' in patch ? 'MISMATCH' : 'MATCH');
  expect(report.observation?.source).toBe('RECORDED_TESTNET');
  expect(report.observation?.blockHeight).toBeNull();
  for (const value of [
    expected.memoText,
    expected.amountZatoshi,
    base.txid,
    'CHANGED',
    '123456789',
    'EXACT_CSV_OUTPUT',
  ])
    expect(body).not.toContain(value);
  const replay = await replayReport(report);
  expect(replay.fingerprints.requestMemo).not.toEqual(report.fingerprints.requestMemo);
  expect(replay.fingerprints.requestMemo === replay.fingerprints.observationMemo).toBe(
    !report.verdict.memoDiff,
  );
  expect(() => validateRecording({ ...report, hidden: base.txid })).toThrow();
  expect(() =>
    validateRecording({ ...report, verdict: { ...report.verdict, status: 'DUPLICATE' } }),
  ).toThrow();
});
it('supports independent original criteria from a separate file', async () => {
  const criteria = join(dir, 'expected.json');
  writeFileSync(criteria, JSON.stringify(expected));
  writeFileSync(source, JSON.stringify({ ...base, expected: undefined }));
  expect((await promote(source, target, criteria)).verdict.status).toBe('MATCH');
});
it.each([
  { source: 'SIMULATED' },
  { source: 'MANUAL_WALLET' },
  { network: 'MAINNET' },
  { matchCount: 2 },
  { status: 'PENDING' },
  { blockHeight: 4725999 },
  { confirmations: 0 },
  { amountZatoshi: 234 },
  { expected: undefined },
  { memoText: 'different' },
  { memoText: '', reason: 'AMOUNT_ONLY_CANDIDATE' },
  { memoText: undefined, memoEncoding: undefined, reason: 'CSV_MEMO_UNAVAILABLE', status: 'NEEDS_RECHECK' },
  { memoText: undefined, memoEncoding: undefined, reason: 'CSV_MEMO_UNAVAILABLE', status: 'PENDING' },
  { reason: 'CSV_MEMO_UNAVAILABLE' },
  { secretKey: 'test' },
  { nested: ['uviewtest1example'] },
  { expected: { ...expected, memoText: 'xprvExample' } },
  { reason: 'UNSUPPORTED' },
  { walletBuild: 'fixture 1.0.0' },
  { reason: 'x'.repeat(33000) },
])('refuses inconsistent or private input %#', async (patch) => {
  writeFileSync(source, JSON.stringify({ ...base, ...patch }));
  await expect(promote(source, target)).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
});
it('keeps memo diagnostics through promotion and replay validation', async () => {
  writeFileSync(source, JSON.stringify({ ...base, memoText: 'MRL-PRIVATE ', reason: 'AMOUNT_ONLY_CANDIDATE' }));
  const report = await promote(source, target);
  expect(report.verdict.codes).toEqual(['MEMO_MISMATCH', 'MEMO_WHITESPACE_CHANGED', 'NO_CONFIRMATION_METADATA']);
  expect(validateRecording(JSON.parse(readFileSync(target, 'utf8')))).toEqual(report);
  const forged = { ...report, verdict: { ...report.verdict, codes: ['MEMO_TRUNCATED'], memoDiff: false, status: 'MATCH' } };
  expect(() => validateRecording(forged)).toThrow();
});
