import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { collectObservation, observeRows, parseOptions, parseWalletCsv } from '../scripts/local-watcher.mjs';
import { promote } from '../scripts/promote-live-fixture.mjs';
import { comparePayload, parseObservation } from './reconcile';

const HEADER = 'Date,Action,Symbol,Volume,Currency,Account,Total,Price,Fee,FeeCurrency,Memo';
const UUID = 'fc99a228-5689-4d31-9310-35ca0ea0704f';
const CODE = 'MRL-20261212-A-B';
const row = ({
  action = 'RECEIVE',
  volume = '  0.00100000 TAZ',
  memo = CODE,
  date = '2026-12-12 09:05:52 +00:00:00',
  name = 'Team Test B',
  fee = '  0.00010000 TAZ',
} = {}) => [date, action, 'TAZ', volume, 'USD', UUID + ' (' + name + ')', '', '', fee, 'TAZ', memo].join(',');
const csv = (...rows: string[]) => [HEADER, ...rows, ''].join('\r\n');
const criteria = { walletBuild: '8e760fe8', memoText: CODE, amountZatoshi: '100000' };
const options = {
  ...criteria,
  devtool: '/tool path/zcash-devtool',
  wallet: '/wallet path/B',
  server: 'zecrocks',
};

describe('local watcher: pinned devtool output', () => {
  test.each([
    ['2026-12-13 00:15:00 +00:00:00', 'NEEDS_RECHECK'],
    ['', 'PENDING'],
  ])('blank memo with date %j remains unavailable', (date, status) => {
    const rows = parseWalletCsv(csv(row({ date, memo: '', fee: '' })));
    expect(observeRows(rows, criteria)).toMatchObject({ status: 'PENDING', reason: 'NO_MATCHING_OUTPUT' });
    const out = observeRows(rows, { ...criteria, allowAmountOnly: true });
    expect(out).toMatchObject({
      status,
      reason: 'CSV_MEMO_UNAVAILABLE',
      matchCount: 1,
      amountZatoshi: '100000',
    });
    expect(out).not.toHaveProperty('memoText');
    expect(out).not.toHaveProperty('memoEncoding');
    const request = { amountZatoshi: 100000n, memo: new TextEncoder().encode(CODE) };
    expect(comparePayload(request, out)).toMatchObject({
      status,
      codes: ['CSV_MEMO_UNAVAILABLE'],
      memoDiff: false,
    });
  });
  test('the CSV tail is literal, including whitespace-only text and an unknown fee', () => {
    const rows = parseWalletCsv('\uFEFF' + csv(row({ memo: '  ', fee: '' })).replaceAll('\r\n', '\n'));
    expect(observeRows(rows, { ...criteria, allowAmountOnly: true })).toMatchObject({
      status: 'NEEDS_RECHECK',
      memo: null,
      payload: 'NOT_COMPARED',
      reason: 'AMOUNT_ONLY_CANDIDATE',
    });
    expect(rows[0].memoText).toBe('  ');
    expect(parseWalletCsv(csv(row({ volume: '123.45600001 TAZ', fee: '' })))[0].amountZatoshi).toBe(
      '12345600001',
    );
  });
  test('a later enhanced row takes priority over a blank amount-only candidate', () => {
    const rows = parseWalletCsv(csv(row({ memo: '' }), row()));
    expect(observeRows(rows, { ...criteria, allowAmountOnly: true })).toMatchObject({
      status: 'NEEDS_RECHECK',
      reason: 'EXACT_CSV_OUTPUT',
      memo: { encoding: 'WALLET_TEXT', text: CODE },
      matchCount: 1,
    });
  });
  test('failed enhancement stops before list-tx and yields no partial memo', async () => {
    const runner = vi.fn(async (_binary: string, args: string[]) => {
      if (args[3] === 'get-info') return '{"chain_name":"test","chain_tip_height":4738278}';
      if (args[3] === 'enhance') throw Error('enhance failed');
      return csv(row());
    });
    const result = await collectObservation(options, runner);
    expect(runner.mock.calls.map(([, args]) => args[3])).toEqual(['get-info', 'sync', 'enhance']);
    expect(result).toMatchObject({ status: 'NEEDS_RECHECK', reason: 'ENHANCE_FAILED' });
    expect(result).not.toHaveProperty('memoText');
  });
  test('blank CSV is unknown while explicit manual empty text stays empty', () => {
    const blank = {
      ...observeRows(parseWalletCsv(csv(row())), criteria),
      reason: 'AMOUNT_ONLY_CANDIDATE',
      memo: { encoding: 'WALLET_TEXT', text: '' },
    };
    expect(parseObservation(blank)).toMatchObject({ reason: 'CSV_MEMO_UNAVAILABLE', memo: null });
    expect(parseObservation({ ...blank, source: 'MANUAL_WALLET' }).memo).toEqual(blank.memo);
  });
  test('maps unsigned padded TAZ without floating point and keeps free-text tail exact', () => {
    const memo = '  A, "B", Ж  ';
    expect(parseWalletCsv(csv(row({ memo })))).toEqual([
      { action: 'RECEIVE', mined: true, amountZatoshi: '100000', memoText: memo },
    ]);
    expect(parseWalletCsv(csv(row({ volume: '20999999.99999999 TAZ' })))[0].amountZatoshi).toBe(
      '2099999999999999',
    );
  });
  test('refuses unspecified or malformed formats without echoing private input', () => {
    expect(() => parseWalletCsv('other header\nseed words')).toThrow('CSV_HEADER');
    expect(() => parseWalletCsv(csv(row({ memo: 'multi\nline' })))).toThrow('CSV_AMBIGUOUS');
    expect(() => parseWalletCsv(csv(row({ name: 'A, B' })))).toThrow('CSV_AMBIGUOUS');
    expect(() => parseWalletCsv(csv(row({ volume: '0.001000001 TAZ' })))).toThrow('CSV_AMOUNT');
    expect(() => parseWalletCsv(csv(row().replaceAll('TAZ', 'ZEC')))).toThrow('CSV_NOT_TESTNET');
  });
  test('filters SEND and returns pending for not-yet-mined or missing incoming rows', () => {
    expect(observeRows(parseWalletCsv(csv(row({ action: 'SEND' }))), criteria)).toMatchObject({
      status: 'PENDING',
      matchCount: 0,
      reason: 'NO_MATCHING_OUTPUT',
    });
    expect(observeRows(parseWalletCsv(csv(row({ date: '' }))), criteria)).toMatchObject({
      status: 'PENDING',
      matchCount: 1,
      memo: { encoding: 'WALLET_TEXT', text: CODE },
    });
  });
  test('counts repeated matching rows but never invents height, confirmations or txid', () => {
    const result = observeRows(parseWalletCsv(csv(row(), row())), criteria);
    expect(result).toMatchObject({
      schemaVersion: 2,
      source: 'CSV_HINT',
      network: 'TESTNET',
      walletBuild: '8e760fe8',
      status: 'NEEDS_RECHECK',
      amountZatoshi: null,
      memo: null,
      matchCount: 2,
      txid: null,
      output: null,
      chain: null,
      reason: 'AMBIGUOUS_CSV_MATCH',
      binding: 'AMBIGUOUS',
    });
  });
  test.each([true, false])('checks memo ambiguity before ranking amounts, exact first = %s', (first) => {
    const pair = [row(), row({ volume: '  0.00200000 TAZ', date: '2026-12-13 09:05:52 +00:00:00' })];
    const out = observeRows(parseWalletCsv(csv(...(first ? pair : pair.reverse()))), criteria);
    expect(out).toMatchObject({ binding: 'AMBIGUOUS', reason: 'AMBIGUOUS_CSV_MATCH', matchCount: 2 });
    expect(
      comparePayload({ amountZatoshi: 100000n, memo: new TextEncoder().encode(CODE) }, out),
    ).toMatchObject({ binding: 'AMBIGUOUS', payload: 'NOT_COMPARED', codes: ['AMBIGUOUS_CSV_MATCH'] });
  });
  test('returns a memo-correlated wrong amount or explicit unique amount-only candidate', () => {
    expect(observeRows(parseWalletCsv(csv(row({ volume: '  0.00200000 TAZ' }))), criteria)).toMatchObject({
      status: 'NEEDS_RECHECK',
      amountZatoshi: '200000',
      payload: 'PAYLOAD_MISMATCH',
      reason: 'MEMO_CANDIDATE',
    });
    const rows = parseWalletCsv(csv(row({ memo: 'changed' })));
    expect(observeRows(rows, criteria).status).toBe('PENDING');
    expect(observeRows(rows, { ...criteria, allowAmountOnly: true })).toMatchObject({
      status: 'NEEDS_RECHECK',
      memo: null,
      payload: 'NOT_COMPARED',
      reason: 'AMOUNT_ONLY_CANDIDATE',
    });
    const hint = observeRows(rows, { ...criteria, allowAmountOnly: true });
    expect(
      comparePayload({ amountZatoshi: 100000n, memo: new TextEncoder().encode(CODE) }, hint),
    ).toMatchObject({ payload: 'NOT_COMPARED', memoDiff: false, binding: 'UNBOUND' });
    expect(JSON.stringify(hint)).not.toContain('changed');
    expect(observeRows([...rows, ...rows], { ...criteria, allowAmountOnly: true })).toMatchObject({
      status: 'NEEDS_RECHECK',
      reason: 'AMBIGUOUS_CSV_MATCH',
    });
  });
  test('performs preflight, sync, enhance, CSV in order and rejects a non-Testnet response', async () => {
    const runner = vi.fn(async (_: string, args: string[]) =>
      args[3] === 'get-info'
        ? '{"chain_name":"test","chain_tip_height":4726000}'
        : args[3] === 'list-tx'
          ? csv(row())
          : '',
    );
    expect(await collectObservation(options, runner)).toMatchObject({ status: 'NEEDS_RECHECK' });
    expect(runner.mock.calls.map(([, args]) => args.slice(3))).toEqual([
      ['get-info', '-s', 'zecrocks'],
      ['sync', '-s', 'zecrocks'],
      ['enhance', '-s', 'zecrocks'],
      ['list-tx', '--mode', 'csv'],
    ]);
    const wrongNet = vi.fn(async () => '{"chain_name":"main","chain_tip_height":4726001}');
    expect(await collectObservation(options, wrongNet)).toMatchObject({
      status: 'NEEDS_RECHECK',
      reason: 'TESTNET_NU8_NOT_OBSERVED',
    });
    expect(wrongNet).toHaveBeenCalledTimes(1);
  });
  test.each([
    [4725999, '42e13092', 'PRE_NU8'],
    [4726000, 'ffffffff', 'BRANCH_MISMATCH'],
  ])('preserves the preflight failure at %s', async (chain_tip_height, consensus_branch_id, reason) => {
    const run = vi.fn(async () =>
      JSON.stringify({ chain_name: 'test', chain_tip_height, consensus_branch_id }),
    );
    const data = await collectObservation(options, run);
    expect(data.reason).toBe(reason);
    expect(run).toHaveBeenCalledTimes(1);
    expect(
      comparePayload({ amountZatoshi: 100000n, memo: new TextEncoder().encode(CODE) }, data).codes,
    ).toContain(reason);
  });
  test('reports CLI failure without forwarding a tool error or subprocess output', async () => {
    const runner = vi.fn(async (_: string, args: string[]) => {
      if (args[3] === 'get-info') return '{"chain_name":"test","chain_tip_height":4726001}';
      throw Error('secret from stderr');
    });
    const result = await collectObservation(options, runner);
    expect(result).toMatchObject({ status: 'NEEDS_RECHECK', reason: 'SYNC_FAILED' });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(runner).toHaveBeenCalledTimes(2);
    expect(() => parseOptions(['--secret', 'seed'])).toThrow('INVALID_OPTIONS');
  });
  test('runs real watcher CLI with a mock binary and refuses to promote an unbound payload match', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mrl-watcher-'));
    try {
      const fake = join(dir, 'mock devtool.mjs');
      const output = join(dir, 'observation.json');
      const log = join(dir, 'commands.jsonl');
      // Windows starts the mock through Node's preload instead of a shebang.
      const windows = process.platform === 'win32';
      const body = [
        "import { appendFileSync, writeFileSync } from 'node:fs';",
        windows ? "if (process.argv[1]?.endsWith('wallet')) {" : '{',
        windows ? 'const argv = process.argv.slice(1);' : 'const argv = process.argv.slice(2);',
        'const command = argv[3];',
        'appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(argv.slice(3)) + "\\n");',
        "if (command === 'get-info') writeFileSync(1, JSON.stringify({chain_name: 'test', chain_tip_height: 4726000}));",
        "if (command === 'list-tx') writeFileSync(1, " + JSON.stringify(csv(row())) + ');',
        "process.exit(command === 'send' ? 90 : 0);",
        '}',
      ].join('\n');
      writeFileSync(fake, '#!' + process.execPath + '\n' + body, { mode: 0o700 });
      execFileSync(
        process.execPath,
        [
          resolve('scripts/local-watcher.mjs'),
          '--devtool',
          windows ? process.execPath : fake,
          '--wallet',
          join(dir, 'Wallet B'),
          '--wallet-build',
          criteria.walletBuild,
          '--amount-zatoshi',
          criteria.amountZatoshi,
          '--memo',
          CODE,
          '--out',
          output,
        ],
        windows
          ? { env: { ...process.env, NODE_OPTIONS: '--import="' + pathToFileURL(fake).href + '"' } }
          : {},
      );
      expect(
        readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)[0]),
      ).toEqual(['get-info', 'sync', 'enhance', 'list-tx']);
      expect(JSON.parse(readFileSync(output, 'utf8'))).toMatchObject({
        status: 'NEEDS_RECHECK',
        matchCount: 1,
        memo: { encoding: 'WALLET_TEXT', text: CODE },
        expected: { amountZatoshi: '100000', memoText: CODE },
      });
      if (!windows) expect(statSync(output).mode & 0o777).toBe(0o600);
      const target = join(dir, 'replay.json');
      const data = JSON.parse(readFileSync(output, 'utf8'));
      expect(data).toMatchObject({ payload: 'PAYLOAD_MATCH', binding: 'UNBOUND', inclusion: 'UNKNOWN' });
      await expect(promote(output, target)).rejects.toThrow('bound wallet B');
      expect(() => statSync(target)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
