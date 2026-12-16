import { beforeEach, afterEach, it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promote } from '../scripts/promote-live-fixture.mjs';
import { validateRecording } from './recording';
import { replayReport } from './exports';

// Synthetic watcher output only. No test ever writes to the app fixture directory.
const expected = { memoText: 'MRL-PRIVATE', amountZatoshi: '918273645', txid: 'a1'.repeat(32) };
const output = {
  pool: 'ORCHARD',
  output_index: 0,
  recipient_account_ref: 'wallet-B',
  direction: 'INCOMING',
  is_change: false,
};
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
const text = (text: string) => ({ encoding: 'WALLET_TEXT', text });
const base = {
  expected,
  schemaVersion: 2,
  source: 'LOCAL_WALLET_DB',
  network: 'TESTNET',
  walletBuild: 'zcash-devtool@8e760fe8',
  txid: expected.txid,
  output,
  chain,
  memo: text(expected.memoText),
  amountZatoshi: expected.amountZatoshi,
};
let dir: string, source: string, target: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mrl-promotion-'));
  source = join(dir, 'input.json');
  target = join(dir, 'replay.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
it.each([{}, { memo: text('CHANGED') }, { amountZatoshi: '123456789' }])(
  'replays independently compared data %#',
  async (patch) => {
    writeFileSync(source, JSON.stringify({ ...base, ...patch }));
    const report = await promote(source, target);
    const body = readFileSync(target, 'utf8');
    expect(validateRecording(JSON.parse(body))).toEqual(report);
    expect(report.verdict.status).toBe(Object.keys(patch).length ? 'MISMATCH' : 'MATCH');
    expect(report.observation?.source).toBe('RECORDED_TESTNET');
    expect(report.verdict).toMatchObject({ binding: 'BOUND', inclusion: 'CONFIRMED' });
    expect(body).not.toMatch(
      /block_height|blockHeight|tip_height|confirmations|4737005|4737006|RECORDED_TESTNET/,
    );
    expect(body).not.toContain(chain.block_hash);
    expect(body).not.toContain(output.recipient_account_ref);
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
    const saved = JSON.parse(body);
    expect(() => validateRecording({ ...saved, hidden: base.txid })).toThrow();
    expect(() =>
      validateRecording({ ...saved, verdict: { ...report.verdict, status: 'DUPLICATE' } }),
    ).toThrow();
  },
);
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
  { source: 'CSV_HINT', payload: 'PAYLOAD_MATCH', binding: 'BOUND', inclusion: 'CONFIRMED' },
  { source: 'RECORDED_TESTNET' },
  { schemaVersion: 1 },
  { txid: null },
  { expected: { ...expected, txid: undefined } },
  { expected: { ...expected, txid: 'aa'.repeat(32) } },
  { output: null },
  { output: { ...output, is_change: true } },
  { output: { ...output, direction: 'OUTGOING' } },
  { output: { ...output, recipient_account_ref: '' } },
  { chain: null },
  { chain: { ...chain, proof_source: 'LIGHTWALLETD_ONLY' } },
  { chain: { ...chain, block_height: null } },
  { chain: { ...chain, block_hash: null } },
  { chain: { ...chain, consensus_branch_id: '00000000' } },
  { chain: { ...chain, block_height: 4725999 } },
  { chain: { ...chain, confirmations: 0 } },
  { chain: { ...chain, confirmations: 100 } },
  { chain: { ...chain, tip_height: chain.block_height, confirmations: 1 } },
  { amountZatoshi: 234 },
  { expected: undefined },
  { memo: null },
  { memo: text(''), reason: 'AMOUNT_ONLY_CANDIDATE' },
  { memo: null, reason: 'CSV_MEMO_UNAVAILABLE', status: 'NEEDS_RECHECK' },
  { memo: null, reason: 'CSV_MEMO_UNAVAILABLE', status: 'PENDING' },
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
  writeFileSync(source, JSON.stringify({ ...base, memo: text('MRL-PRIVATE ') }));
  const report = await promote(source, target);
  expect(report.verdict.codes).toEqual(['MEMO_MISMATCH', 'MEMO_WHITESPACE_CHANGED']);
  expect(validateRecording(JSON.parse(readFileSync(target, 'utf8')))).toEqual(report);
  const forged = {
    ...JSON.parse(readFileSync(target, 'utf8')),
    verdict: { ...report.verdict, codes: ['MEMO_TRUNCATED'], memoDiff: false, status: 'MATCH' },
  };
  expect(() => validateRecording(forged)).toThrow();
});

it('validates raw padded memo matches and rejects incomplete redacted proofs', async () => {
  const field = Buffer.alloc(512);
  field.write(expected.memoText);
  const memo = { encoding: 'ZIP302_FIELD', base64url: field.toString('base64url') };
  writeFileSync(source, JSON.stringify({ ...base, output: { ...output, pool: 'IRONWOOD' }, memo }));
  const replay = await promote(source, target);
  expect(replay.verdict.rawBytes).toBe('RAW_BYTES_MATCH');
  const saved = JSON.parse(readFileSync(target, 'utf8'));
  for (const patch of [
    { observation: { ...saved.observation, source: 'CSV_HINT' } },
    { observation: { ...saved.observation, confirmationTier: 'SERVER_REPORTED' } },
    { observation: { ...saved.observation, block_height: 4737005 } },
    { fingerprints: { ...saved.fingerprints, txid: null } },
    { verdict: { ...saved.verdict, binding: 'UNBOUND' } },
    { verdict: { ...saved.verdict, inclusion: 'UNKNOWN' } },
  ])
    expect(() => validateRecording({ ...saved, ...patch })).toThrow();
});
