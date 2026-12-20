import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { observeSqliteRows, parseOptions, receiptQuery } from '../scripts/local-watcher.mjs';
import { promote } from '../scripts/promote-live-fixture.mjs';
import { guardJson } from './guard';
import { comparePayload, observationMemoBytes, parseObservation } from './reconcile';

const txid = '01' + 'aa'.repeat(30) + 'ef';
const blob = 'EF' + 'AA'.repeat(30) + '01';
const accountUuid = 'fc99a228-5689-4d31-9310-35ca0ea0704f';
const account = accountUuid.replaceAll('-', '');
const options = {
  txid,
  accountUuid,
  walletBuild: 'zcash-devtool@8e760fe8',
  memoText: 'MRL-01',
  amountZatoshi: '100000',
};
const row = {
  txid_hex: blob,
  to_account_uuid: account.toUpperCase(),
  from_account_uuid: null,
  is_change: 0,
  output_pool: 3,
  output_index: 5,
  value: 100000,
  memo_hex: Buffer.from(options.memoText).toString('hex'),
  mined_height: 4737005,
  block_hash_hex: 'FE' + '02'.repeat(31),
  tip_height: 4737007,
  tip_hash_hex: 'AB'.repeat(32),
};
const proof = {
  network: 'TESTNET',
  txid,
  chain: {
    proof_source: 'VALIDATING_NODE',
    consensus_branch_id: '42e13092',
    block_height: row.mined_height,
    block_hash: '02'.repeat(31) + 'fe',
    tip_height: row.tip_height,
    tip_hash: row.tip_hash_hex.toLowerCase(),
    confirmations: 3,
    checked_at_utc: '2026-12-16T01:23:45Z',
  },
};
const args = ['--txid', txid, '--account-uuid', accountUuid, '--wallet-build', options.walletBuild];
const cli = resolve('scripts/local-watcher.mjs');

describe('SQLite receipt selection', () => {
  it('reverses display txid bytes only and joins the receiving account', () => {
    const sql = receiptQuery(txid, accountUuid);
    expect(sql).toContain("o.txid = X'" + blob.toLowerCase() + "'");
    expect(sql).toContain("o.to_account_uuid = X'" + account + "'");
    expect(sql).toContain('t.account_uuid = o.to_account_uuid');
    expect(sql).toContain('o.from_account_uuid IS NULL');
    expect(sql).toContain('o.is_change = 0');
    expect(sql).toContain('o.output_pool IN (3, 4)');
    expect(receiptQuery(txid, account)).toBe(sql);
  });

  it.each([
    [txid.toUpperCase(), account],
    [txid.slice(1), account],
    ['0'.repeat(63) + "'", account],
    [txid, account.toUpperCase()],
    [txid, account + '-'],
    [txid, 'z'.repeat(32)],
    [txid, account.slice(1)],
    [txid + "' OR 1=1", account],
    [txid, account + "' OR 1=1"],
  ])('rejects invalid identifiers before query construction %#', (id, uuid) => {
    expect(() => receiptQuery(id, uuid)).toThrow();
    expect(() =>
      parseOptions(['--sqlite', 'db', '--txid', id, '--account-uuid', uuid, '--wallet-build', 'test']),
    ).toThrow();
  });

  it.each([
    ['--sqlite-json', 'rows.json'],
    ['--wallet', 'B'],
    ['--memo', 'unpaired'],
    ['--amount-zatoshi', '1'],
    ['--allow-amount-only'],
    ['--out', 'db'],
    ['--chain-proof', txid],
  ])('rejects incompatible options %#', (...extra) => {
    expect(() => parseOptions([...args, '--sqlite', 'db', ...extra])).toThrow();
  });

  it.each([
    [3, 'ORCHARD'],
    [4, 'IRONWOOD'],
  ] as const)('maps pool %i and wallet metadata', (output_pool, pool) => {
    const data = observeSqliteRows([{ ...row, output_pool }], options);
    expect(data).toMatchObject({
      schemaVersion: 2,
      network: 'TESTNET',
      source: 'LOCAL_WALLET_DB',
      txid,
      amountZatoshi: '100000',
      output: {
        pool,
        output_index: 5,
        recipient_account_ref: account,
        direction: 'INCOMING',
        is_change: false,
      },
      chain: { ...proof.chain, proof_source: 'LIGHTWALLETD_ONLY', checked_at_utc: expect.any(String) },
      payload: 'PAYLOAD_MATCH',
      binding: 'BOUND',
      inclusion: 'SERVER_REPORTED',
    });
    expect(parseObservation(guardJson(JSON.stringify(data))).chain).toEqual(data.chain);
  });

  it('ignores unrelated, outgoing, change and unsupported rows before counting', () => {
    const ignored = [
      { txid_hex: txid },
      { to_account_uuid: 'ff'.repeat(16) },
      { from_account_uuid: account },
      { is_change: 1 },
      { output_pool: 2 },
    ].map((patch) => ({ ...row, ...patch }));
    for (const rows of [[], ignored]) {
      expect(observeSqliteRows(rows, options)).toMatchObject({
        matchCount: 0,
        reason: 'NO_MATCHING_OUTPUT',
        output: null,
        binding: 'UNBOUND',
        inclusion: 'PENDING',
      });
    }
    expect(observeSqliteRows([...ignored, row], options).matchCount).toBe(1);
  });
  it('never ranks multiple outputs by amount or memo', () => {
    const data = observeSqliteRows(
      [row, { ...row, output_index: 6, value: 123, memo_hex: 'F6' }],
      options,
      proof,
    );
    expect(data).toMatchObject({
      binding: 'AMBIGUOUS',
      matchCount: 2,
      output: null,
      chain: null,
      memo: null,
      payload: 'NOT_COMPARED',
    });
    expect(comparePayload(null, data).codes).toEqual(['DUPLICATE_CANDIDATES']);
  });
  it('keeps SQL NULL, empty text and the compact or padded no-memo marker distinct', () => {
    const read = (memo_hex: string | null) => observeSqliteRows([{ ...row, memo_hex }], options);
    expect(read(null)).toMatchObject({ memo: null, payload: 'NOT_COMPARED' });
    const empty = read('');
    expect(observationMemoBytes(empty)).toEqual(new Uint8Array(512));
    const marker = read('F6');
    expect(marker.memo).toEqual(read('f6' + '00'.repeat(511)).memo);
    expect(marker.memo).not.toEqual(empty.memo);
    expect(observationMemoBytes(marker)?.[0]).toBe(246);
  });
  it('pads short UTF-8 without losing embedded zeros or altering a full binary field', () => {
    for (const bytes of [Buffer.from('Ж\0🧪'), Buffer.alloc(512, 255)]) {
      const data = observeSqliteRows([{ ...row, memo_hex: bytes.toString('hex') }], options);
      const field = Buffer.alloc(512);
      field.set(bytes);
      expect(data.memo).toEqual({ encoding: 'ZIP302_FIELD', base64url: field.toString('base64url') });
    }
  });
  it.each([
    { memo_hex: 'F' },
    { memo_hex: 'gg' },
    { memo_hex: '00'.repeat(513) },
    { memo_hex: undefined },
    { memo_hex: Buffer.from('uviewtest1example').toString('hex') },
    { txid_hex: 'xyz' },
    { output_index: -1 },
    { value: 1.5 },
    { value: -1 },
    { value: 2100000000000001 },
    { tip_height: row.mined_height - 1 },
    { from_account_uuid: undefined },
    { is_change: '0' },
    { block_hash_hex: 'abcd' },
  ])('rejects malformed or private data %#', (patch) => {
    expect(() => observeSqliteRows([{ ...row, ...patch }], options)).toThrow();
  });
  it('reports pending, missing metadata, and pre-NU8 evidence conservatively', () => {
    expect(observeSqliteRows([{ ...row, mined_height: null, block_hash_hex: null }], options)).toMatchObject({
      inclusion: 'PENDING',
      chain: { confirmations: 0, block_height: null },
    });
    expect(observeSqliteRows([{ ...row, tip_height: null, tip_hash_hex: null }], options)).toMatchObject({
      inclusion: 'UNKNOWN',
      chain: null,
    });
    expect(observeSqliteRows([{ ...row, mined_height: 4725999 }], options)).toMatchObject({
      reason: 'PRE_NU8',
      inclusion: 'UNKNOWN',
    });
  });
  it.each([
    null,
    { ...proof, network: 'MAINNET' },
    { ...proof, txid: blob.toLowerCase() },
    ...[
      { block_height: 4737006 },
      { block_hash: '00'.repeat(32) },
      { tip_hash: '00'.repeat(32) },
      { proof_source: 'LIGHTWALLETD_ONLY' },
      { confirmations: 9 },
      { consensus_branch_id: 'deadbeef' },
    ].map((patch) => ({ ...proof, chain: { ...proof.chain, ...patch } })),
  ])('rejects inconsistent node proof %#', (candidate) => {
    expect(() => observeSqliteRows([row], options, candidate)).toThrow();
  });
});

describe('SQLite watcher CLI', { timeout: 15_000 }, () => {
  let dir: string, out: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mrl receipt '));
    out = join(dir, 'observation.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...flags: string[]) =>
    execFileSync(process.execPath, [cli, ...args, '--out', out, ...flags], { encoding: 'utf8' });
  it('imports a JSON result without a binary, preserves sender criteria and promotes only with proof', async () => {
    const file = join(dir, 'rows.json'),
      node = join(dir, 'proof.json'),
      target = join(dir, 'fixture.json');
    writeFileSync(file, JSON.stringify([row]));
    writeFileSync(node, JSON.stringify(proof));
    run('--sqlite-json', file);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({
      payload: 'NOT_COMPARED',
      binding: 'BOUND',
      inclusion: 'SERVER_REPORTED',
    });
    await expect(promote(out, target)).rejects.toThrow();
    const log = run(
      '--sqlite-json',
      file,
      '--chain-proof',
      node,
      '--amount-zatoshi',
      '100000',
      '--memo',
      'MRL-01',
    );
    expect(log).not.toContain(txid);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({
      expected: { txid },
      inclusion: 'CONFIRMED',
    });
    expect((await promote(out, target)).verdict.status).toBe('MATCH');
  });
  it('keeps the previous artifact intact on invalid input and withholds private output', () => {
    const file = join(dir, 'bad.json');
    writeFileSync(file, 'private text');
    writeFileSync(out, 'previous');
    const result = spawnSync(process.execPath, [cli, ...args, '--sqlite-json', file, '--out', out], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(result.stderr).not.toContain('private text');
    expect(result.stderr).not.toContain(dir);
    expect(readFileSync(out, 'utf8')).toBe('previous');
  });

  // Both GitHub workflows require the CLI. Never drop this test from the CI suite.
  if (process.env.GITHUB_ACTIONS === 'true' || spawnSync('sqlite3', ['-version']).status === 0) {
    it('reads a real SQLite database in read-only mode and reproduces the JSON result', () => {
      const db = join(dir, 'wallet B.sqlite');
      execFileSync('sqlite3', [
        db,
        `
        CREATE TABLE blocks(height INTEGER PRIMARY KEY, hash BLOB);
        INSERT INTO blocks VALUES(4737005,X'${row.block_hash_hex}'),(4737007,X'${row.tip_hash_hex}');
        CREATE VIEW v_transactions AS SELECT X'${blob}' txid, X'${account}' account_uuid, 4737005 mined_height
          UNION ALL SELECT X'${blob}', zeroblob(16), 4737005;
        CREATE TABLE outputs(txid,to_account_uuid,from_account_uuid,is_change,output_pool,output_index,value,memo);
        CREATE VIEW v_tx_outputs AS SELECT * FROM outputs;
        INSERT INTO outputs VALUES(X'${blob}', X'${account}', NULL, 0, 3, 5, 100000, X'${row.memo_hex}');
      `,
      ]);
      const before = readFileSync(db);
      const sql = receiptQuery(txid, accountUuid);
      const raw = execFileSync('sqlite3', ['-readonly', '-json', db, sql], { encoding: 'utf8' });
      expect(JSON.parse(raw)).toEqual([{ ...row, memo_hex: row.memo_hex.toUpperCase() }]);
      run('--sqlite', db);
      expect(readFileSync(db)).toEqual(before);
      expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({
        binding: 'BOUND',
        inclusion: 'SERVER_REPORTED',
        matchCount: 1,
      });
      execFileSync('sqlite3', [db, 'DELETE FROM outputs']);
      run('--sqlite', db);
      expect(JSON.parse(readFileSync(out, 'utf8')).reason).toBe('NO_MATCHING_OUTPUT');
    });
  }
});
