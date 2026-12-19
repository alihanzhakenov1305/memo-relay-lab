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

const pad512 = (text) => {
  const buf = Buffer.alloc(512, 0);
  Buffer.from(text, 'utf8').copy(buf);
  return buf;
};
const memoPadded512 = pad512(STRESS_MEMO_TEXT);
const expectedRaw512Sha256 = createHash('sha256').update(memoPadded512).digest('hex');
const expectedTrimmed133Sha256 = createHash('sha256').update(memoUtf8).digest('hex');

const SCHEMA_SQL = `
  CREATE TABLE transactions (
    id_tx INTEGER PRIMARY KEY,
    txid BLOB NOT NULL,
    height INTEGER NOT NULL,
    account INTEGER NOT NULL,
    fee INTEGER NOT NULL DEFAULT 0,
    asset_id INTEGER,
    UNIQUE(account, txid)
  );
  CREATE TABLE notes (
    id_note INTEGER PRIMARY KEY,
    height INTEGER NOT NULL,
    account INTEGER NOT NULL,
    pool INTEGER NOT NULL,
    scope INTEGER,
    nullifier BLOB NOT NULL,
    tx INTEGER NOT NULL,
    value INTEGER NOT NULL,
    id_asset INTEGER,
    UNIQUE(account, nullifier)
  );
  CREATE TABLE memos (
    id_memo INTEGER PRIMARY KEY,
    account INTEGER NOT NULL,
    height INTEGER NOT NULL,
    tx INTEGER NOT NULL,
    pool INTEGER NOT NULL,
    vout INTEGER NOT NULL,
    note INTEGER,
    output INTEGER,
    memo_text TEXT,
    memo_bytes BLOB NOT NULL,
    UNIQUE(tx, pool, vout)
  );
  CREATE TABLE headers (
    account INTEGER NOT NULL,
    height INTEGER NOT NULL,
    hash BLOB NOT NULL,
    time INTEGER NOT NULL,
    PRIMARY KEY(account, height)
  );
  CREATE TABLE outputs (
    id_output INTEGER PRIMARY KEY,
    account INTEGER NOT NULL,
    height INTEGER NOT NULL,
    tx INTEGER NOT NULL,
    pool INTEGER NOT NULL,
    vout INTEGER NOT NULL,
    value INTEGER NOT NULL,
    address TEXT NOT NULL,
    UNIQUE(tx, pool, vout)
  );
`;

const querySql = readFileSync(new URL('./query.sql', import.meta.url), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'mrl-zkool-synthetic-'));

try {
  // Check A: single incoming native-asset note fixture.
  const singleDbPath = join(dir, 'zkool-single-synthetic.db');
  const writerA = new DatabaseSync(singleDbPath);
  writerA.exec(SCHEMA_SQL);
  writerA
    .prepare('INSERT INTO transactions (id_tx, txid, height, account, fee, asset_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(1, SYNTHETIC_REVERSED_TXID, SYNTHETIC_MINED_HEIGHT, 1, 2000, null);
  writerA
    .prepare(
      'INSERT INTO notes (id_note, height, account, pool, scope, nullifier, tx, value, id_asset) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(1, SYNTHETIC_MINED_HEIGHT, 1, SYNTHETIC_POOL, SYNTHETIC_SCOPE, Buffer.alloc(32, 0x01), 1, SYNTHETIC_VALUE_ZATOSHI, null);
  writerA
    .prepare(
      'INSERT INTO memos (id_memo, account, height, tx, pool, vout, note, output, memo_text, memo_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(1, 1, SYNTHETIC_MINED_HEIGHT, 1, SYNTHETIC_POOL, SYNTHETIC_VOUT, 1, null, STRESS_MEMO_TEXT, memoPadded512);
  // Surrounding heights only — intentionally no row for SYNTHETIC_MINED_HEIGHT and no consensus_branch_id.
  writerA
    .prepare('INSERT INTO headers (account, height, hash, time) VALUES (?, ?, ?, ?)')
    .run(1, 4800000, Buffer.alloc(32, 0xaa), 1797706000);
  writerA
    .prepare('INSERT INTO headers (account, height, hash, time) VALUES (?, ?, ?, ?)')
    .run(1, 4800002, Buffer.alloc(32, 0xbb), 1797706600);
  writerA.close();

  const readerA = new DatabaseSync(singleDbPath, { readOnly: true });
  let singleRows;
  try {
    singleRows = readerA.prepare(querySql).all(SYNTHETIC_REVERSED_TXID, 1);
  } finally {
    readerA.close();
  }

  assert.equal(singleRows.length, 1, 'Single-note fixture must return exactly 1 row');
  const row = singleRows[0];
  assert.equal(row.account, 1);
  assert.equal(row.tx_asset_id, null);
  assert.equal(row.id_note, 1);
  assert.equal(row.note_asset_id, null);
  assert.equal(row.memo_note_id, 1);
  assert.equal(row.memo_output_id, null);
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

  // Check B: two incoming native notes in the SAME tx & SAME pool + distractors.
  // Must return EXACTLY 2 strictly 1:1 paired rows (NOT 4 Cartesian rows or distractor leaks).
  const multiDbPath = join(dir, 'zkool-multi-note-synthetic.db');
  const writerB = new DatabaseSync(multiDbPath);
  writerB.exec(SCHEMA_SQL);
  const insertTx = writerB.prepare(
    'INSERT INTO transactions (id_tx, txid, height, account, fee, asset_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insertNote = writerB.prepare(
    'INSERT INTO notes (id_note, height, account, pool, scope, nullifier, tx, value, id_asset) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertMemo = writerB.prepare(
    'INSERT INTO memos (id_memo, account, height, tx, pool, vout, note, output, memo_text, memo_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );

  // Target tx on account=1 (native ZEC/TAZ, asset_id=NULL)
  insertTx.run(1, SYNTHETIC_REVERSED_TXID, SYNTHETIC_MINED_HEIGHT, 1, 2000, null);
  // Two native incoming notes in the same tx and pool=3
  insertNote.run(1, SYNTHETIC_MINED_HEIGHT, 1, 3, 0, Buffer.alloc(32, 0x11), 1, 100000, null);
  insertNote.run(2, SYNTHETIC_MINED_HEIGHT, 1, 3, 0, Buffer.alloc(32, 0x22), 1, 250000, null);
  insertMemo.run(1, 1, SYNTHETIC_MINED_HEIGHT, 1, 3, 1, 1, null, 'MRL-NOTE-1', pad512('MRL-NOTE-1'));
  insertMemo.run(2, 1, SYNTHETIC_MINED_HEIGHT, 1, 3, 2, 2, null, 'MRL-NOTE-2', pad512('MRL-NOTE-2'));
  // Distractor 1: non-native ZSA note (id_asset=7) in same tx/pool/account
  insertNote.run(3, SYNTHETIC_MINED_HEIGHT, 1, 3, 0, Buffer.alloc(32, 0x33), 1, 500, 7);
  insertMemo.run(3, 1, SYNTHETIC_MINED_HEIGHT, 1, 3, 3, 3, null, 'ZSA-DISTRACTOR', pad512('ZSA-DISTRACTOR'));
  // Distractor 2: outgoing/non-null output memo row on same tx/pool/note
  insertMemo.run(4, 1, SYNTHETIC_MINED_HEIGHT, 1, 3, 4, 1, 99, 'OUTPUT-DISTRACTOR', pad512('OUTPUT-DISTRACTOR'));
  // Distractor 3: different account (account=2) with same txid, plus cross-account note on tx=1
  insertTx.run(2, SYNTHETIC_REVERSED_TXID, SYNTHETIC_MINED_HEIGHT, 2, 2000, null);
  insertNote.run(4, SYNTHETIC_MINED_HEIGHT, 2, 3, 0, Buffer.alloc(32, 0x44), 2, 999999, null);
  insertMemo.run(5, 2, SYNTHETIC_MINED_HEIGHT, 2, 3, 5, 4, null, 'OTHER-ACCT-DISTRACTOR', pad512('OTHER-ACCT-DISTRACTOR'));
  insertNote.run(6, SYNTHETIC_MINED_HEIGHT, 2, 3, 0, Buffer.alloc(32, 0x66), 1, 888888, null);
  insertMemo.run(7, 2, SYNTHETIC_MINED_HEIGHT, 1, 3, 6, 6, null, 'CROSS-ACCT-NOTE-DISTRACTOR', pad512('CROSS-ACCT-NOTE-DISTRACTOR'));
  // Distractor 4: same account, non-null tx asset_id (ZSA transaction)
  const zsaTxid = Buffer.alloc(32, 0x55);
  insertTx.run(3, zsaTxid, SYNTHETIC_MINED_HEIGHT, 1, 2000, 7);
  insertNote.run(5, SYNTHETIC_MINED_HEIGHT, 1, 3, 0, Buffer.alloc(32, 0x55), 3, 777, null);
  insertMemo.run(6, 1, SYNTHETIC_MINED_HEIGHT, 3, 3, 1, 5, null, 'ZSA-TX-DISTRACTOR', pad512('ZSA-TX-DISTRACTOR'));
  writerB.close();

  const readerB = new DatabaseSync(multiDbPath, { readOnly: true });
  let multiRows;
  let zsaTxRows;
  try {
    multiRows = readerB.prepare(querySql).all(SYNTHETIC_REVERSED_TXID, 1);
    zsaTxRows = readerB.prepare(querySql).all(zsaTxid, 1);
  } finally {
    readerB.close();
  }

  assert.equal(multiRows.length, 2, 'Two-note same-tx same-pool fixture must return exactly 2 rows (no Cartesian product)');
  const byNote = new Map(multiRows.map((r) => [r.id_note, r]));
  assert.deepEqual([...byNote.keys()].sort(), [1, 2]);
  assert.equal(byNote.get(1).memo_note_id, 1);
  assert.equal(byNote.get(1).memo_vout, 1);
  assert.equal(byNote.get(1).value_zatoshi, 100000);
  assert.equal(byNote.get(1).memo_text, 'MRL-NOTE-1');
  assert.equal(byNote.get(2).memo_note_id, 2);
  assert.equal(byNote.get(2).memo_vout, 2);
  assert.equal(byNote.get(2).value_zatoshi, 250000);
  assert.equal(byNote.get(2).memo_text, 'MRL-NOTE-2');
  assert.equal(zsaTxRows.length, 0, 'Non-native transaction (asset_id IS NOT NULL) must be excluded');

  console.log(
    [
      'ZKool 6.40.1+416 synthetic read-only SQL verification PASSED',
      `  single-note: 1 row (account=${row.account}, pool=${row.note_pool}, scope=${row.note_scope}, id_note=${row.id_note}, memo.note=${row.memo_note_id}, memo.output=null, asset_id=null, vout=${row.memo_vout}, value=${row.value_zatoshi}, height=${row.mined_height}, headers=miss, outputs=${row.outputs_rows})`,
      `  memo_bytes_512_sha256: ${observedRaw512Sha256}`,
      `  memo_utf8_133_sha256:  ${observedTrimmed133Sha256}`,
      `  verdict: ${verdict.status} (${verdict.payload} · ${verdict.binding} · ${verdict.inclusion} · ${verdict.rawBytes} · ${verdict.displayText}; ${verdict.codes.join(', ')})`,
      '  multi-note:  2 rows (1:1 note-to-memo paired, NOT 4; ZSA/other-account/output!=null distractors excluded)',
    ].join('\n'),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
