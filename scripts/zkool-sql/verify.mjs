import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseObservation, reconcile } from '../../src/reconcile.ts';

// 100% synthetic fixture data — no real wallet DB, real txid, real address, or personal path.
const SYNTHETIC_DISPLAY_TXID = '11' + '22'.repeat(30) + '33';
const SYNTHETIC_REVERSED_TXID = Buffer.from(SYNTHETIC_DISPLAY_TXID, 'hex').reverse();
const SYNTHETIC_MINED_HEIGHT = 4800001;
const SYNTHETIC_VALUE_ZATOSHI = 100000;
const SYNTHETIC_POOL = 3;
const SYNTHETIC_SCOPE = 0;
const SYNTHETIC_VOUT = 1;

// Public stress-pack composition (src/stress.ts: kazakh-cyrillic + emoji-sequences), 133 UTF-8 bytes.
const STRESS_MEMO_TEXT =
  'MRL-ZK01 | Қазақ тілі: ә ғ қ ң ө ұ ү һ і · Сәлем, әлем! | 👩🏽‍💻 🇰🇿 👨‍👩‍👧 ✅';
const memoUtf8 = Buffer.from(STRESS_MEMO_TEXT, 'utf8');
assert.equal(memoUtf8.length, 133, 'Expected 133-byte UTF-8 stress memo');
assert.equal(Array.from(STRESS_MEMO_TEXT).length, 73, 'Expected 73 Unicode code points');

const memoPadded512 = Buffer.alloc(512, 0);
memoUtf8.copy(memoPadded512);

const expectedRaw512Sha256 = createHash('sha256').update(memoPadded512).digest('hex');
const expectedTrimmed133Sha256 = createHash('sha256').update(memoUtf8).digest('hex');

const querySql = readFileSync(new URL('./query.sql', import.meta.url), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'mrl-zkool-synthetic-'));
const dbPath = join(dir, 'zkool-synthetic.db');

try {
  const writer = new DatabaseSync(dbPath);
  writer.exec(`
    CREATE TABLE transactions (
      id_tx INTEGER PRIMARY KEY,
      account INTEGER NOT NULL,
      txid BLOB NOT NULL,
      height INTEGER NOT NULL,
      fee INTEGER NOT NULL,
      UNIQUE(account, txid)
    );
    CREATE TABLE notes (
      id_note INTEGER PRIMARY KEY,
      tx INTEGER NOT NULL,
      pool INTEGER NOT NULL,
      scope INTEGER NOT NULL,
      value INTEGER NOT NULL
    );
    CREATE TABLE memos (
      id_memo INTEGER PRIMARY KEY,
      tx INTEGER NOT NULL,
      pool INTEGER NOT NULL,
      vout INTEGER NOT NULL,
      memo_bytes BLOB NOT NULL,
      memo_text TEXT NOT NULL,
      UNIQUE(tx, pool, vout)
    );
    CREATE TABLE headers (
      height INTEGER PRIMARY KEY,
      hash BLOB NOT NULL
    );
    CREATE TABLE outputs (
      id_output INTEGER PRIMARY KEY,
      tx INTEGER NOT NULL,
      is_change INTEGER NOT NULL
    );
  `);

  writer
    .prepare('INSERT INTO transactions (id_tx, account, txid, height, fee) VALUES (?, ?, ?, ?, ?)')
    .run(1, 1, SYNTHETIC_REVERSED_TXID, SYNTHETIC_MINED_HEIGHT, 2000);
  writer
    .prepare('INSERT INTO notes (id_note, tx, pool, scope, value) VALUES (?, ?, ?, ?, ?)')
    .run(1, 1, SYNTHETIC_POOL, SYNTHETIC_SCOPE, SYNTHETIC_VALUE_ZATOSHI);
  writer
    .prepare(
      'INSERT INTO memos (id_memo, tx, pool, vout, memo_bytes, memo_text) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(1, 1, SYNTHETIC_POOL, SYNTHETIC_VOUT, memoPadded512, STRESS_MEMO_TEXT);
  // Surrounding heights only — intentionally no row for SYNTHETIC_MINED_HEIGHT and no consensus_branch_id.
  writer.prepare('INSERT INTO headers (height, hash) VALUES (?, ?)').run(4800000, Buffer.alloc(32, 0xaa));
  writer.prepare('INSERT INTO headers (height, hash) VALUES (?, ?)').run(4800002, Buffer.alloc(32, 0xbb));
  writer.close();

  const reader = new DatabaseSync(dbPath, { readOnly: true });
  let rows;
  try {
    rows = reader.prepare(querySql).all(SYNTHETIC_REVERSED_TXID);
  } finally {
    reader.close();
  }

  assert.equal(rows.length, 1, 'Expected a unique 1-row structural join');
  const row = rows[0];
  assert.equal(row.txid_blob_hex, SYNTHETIC_REVERSED_TXID.toString('hex'));
  assert.equal(row.mined_height, SYNTHETIC_MINED_HEIGHT);
  assert.equal(row.note_pool, 3);
  assert.equal(row.note_scope, 0);
  assert.equal(row.value_zatoshi, 100000);
  assert.equal(row.memo_pool, 3);
  assert.equal(row.memo_vout, 1);
  assert.equal(row.memo_bytes_len, 512);
  assert.equal(row.memo_text, STRESS_MEMO_TEXT);
  assert.equal(row.header_hash, null, 'Expected no matching headers row');
  assert.equal(row.outputs_rows, 0, 'Expected empty outputs table');

  const observed512 = Buffer.from(row.memo_bytes_hex, 'hex');
  assert.equal(observed512.length, 512);
  assert.ok(observed512.subarray(133).every((byte) => byte === 0), 'Trailing bytes 133..511 must be 0x00');
  const observedRaw512Sha256 = createHash('sha256').update(observed512).digest('hex');
  const observedTrimmed133Sha256 = createHash('sha256').update(observed512.subarray(0, 133)).digest('hex');
  assert.equal(observedRaw512Sha256, expectedRaw512Sha256);
  assert.equal(observedTrimmed133Sha256, expectedTrimmed133Sha256);

  const observation = parseObservation({
    schemaVersion: 2,
    network: 'TESTNET',
    source: 'LOCAL_WALLET_DB',
    walletBuild: 'ZKool 6.40.1+416',
    txid: SYNTHETIC_DISPLAY_TXID,
    output: {
      pool: 'IRONWOOD',
      output_index: row.memo_vout,
      recipient_account_ref: 'synthetic-acct-' + row.account,
      direction: 'INCOMING',
      is_change: false,
    },
    amountZatoshi: String(row.value_zatoshi),
    memo: {
      encoding: 'ZIP302_FIELD',
      base64url: observed512.toString('base64url'),
    },
    chain: null,
    reason: 'NO_CONFIRMATION_METADATA',
  });

  const verdict = reconcile(
    {
      address: 'SYNTHETIC_ORCHARD_TESTNET_ADDR',
      amountZatoshi: BigInt(SYNTHETIC_VALUE_ZATOSHI),
      memo: memoUtf8,
    },
    observation,
  );

  assert.equal(verdict.status, 'NEEDS_RECHECK');
  assert.equal(verdict.payload, 'PAYLOAD_MATCH');
  assert.equal(verdict.binding, 'BOUND');
  assert.equal(verdict.inclusion, 'UNKNOWN');
  assert.equal(verdict.rawBytes, 'RAW_BYTES_MATCH');
  assert.equal(verdict.displayText, 'DISPLAY_TEXT_MATCH');
  assert.ok(verdict.codes.includes('NO_CONFIRMATION_METADATA'));

  console.log(
    [
      'ZKool 6.40.1+416 synthetic read-only SQL verification PASSED',
      `  fixture: synthetic DB (pool=${row.note_pool}, scope=${row.note_scope}, vout=${row.memo_vout}, value=${row.value_zatoshi}, height=${row.mined_height}, headers=miss, outputs=${row.outputs_rows})`,
      `  memo_bytes_512_sha256: ${observedRaw512Sha256}`,
      `  memo_utf8_133_sha256:  ${observedTrimmed133Sha256}`,
      `  verdict: ${verdict.status} (${verdict.payload} · ${verdict.binding} · ${verdict.inclusion} · ${verdict.rawBytes} · ${verdict.displayText}; ${verdict.codes.join(', ')})`,
    ].join('\n'),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
