-- Read-only ZKool 6.40.1+416 receipt inspection query.
-- Parameters:
--   ?1 = reversed 32-byte transaction ID BLOB (display txid bytes in reverse order)
--
-- Schema notes (contrast with zcash_client_sqlite):
--   - transactions: UNIQUE(account, txid)
--   - notes:        pool=3 corresponds to Ironwood in ZKool 6.40.1+416
--                   (vs output_pool=3 Orchard / 4 Ironwood in zcash_client_sqlite);
--                   scope=0 marks an incoming/external note.
--   - memos:        UNIQUE(tx, pool, vout); memo_bytes is the 512-byte zero-padded ZIP-302 field.
--   - headers:      may omit the mined height row and has no consensus_branch_id column.
--   - outputs:      may be empty (0 rows) in ZKool 6.40.1+416 snapshots.
SELECT
  t.account,
  t.id_tx,
  t.height AS mined_height,
  t.fee AS wallet_fee_zatoshi,
  lower(hex(t.txid)) AS txid_blob_hex,
  n.pool AS note_pool,
  n.scope AS note_scope,
  n.value AS value_zatoshi,
  m.pool AS memo_pool,
  m.vout AS memo_vout,
  length(m.memo_bytes) AS memo_bytes_len,
  lower(hex(m.memo_bytes)) AS memo_bytes_hex,
  m.memo_text,
  h.hash AS header_hash,
  (SELECT COUNT(*) FROM outputs o WHERE o.tx = t.id_tx) AS outputs_rows
FROM transactions t
JOIN notes n
  ON n.tx = t.id_tx
 AND n.pool = 3
 AND n.scope = 0
JOIN memos m
  ON m.tx = t.id_tx
 AND m.pool = n.pool
LEFT JOIN headers h
  ON h.height = t.height
WHERE t.txid = ?1;
