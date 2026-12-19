-- Read-only ZKool 6.40.1+416 receipt inspection query.
-- Parameters:
--   ?1 = reversed 32-byte transaction ID BLOB (display txid bytes in reverse order)
--   ?2 = ZKool integer account ID (matches UNIQUE(account, txid))
--
-- Schema notes (observed in ZKool 6.40.1+416; contrast with zcash_client_sqlite):
--   - transactions: UNIQUE(account, txid). asset_id references assets(id_asset) for ZSAs
--                   and is NULL for native ZEC/TAZ transfers.
--   - notes:        pool=3 corresponds to Ironwood in ZKool 6.40.1+416
--                   (vs output_pool=3 Orchard / 4 Ironwood in zcash_client_sqlite);
--                   scope=0 marks an incoming/external note;
--                   id_asset is NULL for native ZEC/TAZ (non-NULL for ZSAs).
--   - memos:        UNIQUE(tx, pool, vout); memo_bytes is the 512-byte zero-padded ZIP-302 field.
--                   Strictly joined 1:1 to notes via (tx, account, pool, note = id_note) with
--                   output IS NULL so multi-note transactions cannot produce a Cartesian product.
--   - headers:      PRIMARY KEY(account, height); may omit the mined height row and has no
--                   consensus_branch_id column.
--   - outputs:      may be empty (0 rows) in ZKool 6.40.1+416 snapshots.
--
-- Native-asset filter:
--   Both transactions.asset_id IS NULL and notes.id_asset IS NULL are enforced so non-native
--   ZSA notes/transactions are excluded from native ZEC/TAZ receipt verification.
SELECT
  t.account,
  t.id_tx,
  t.height AS mined_height,
  t.fee AS wallet_fee_zatoshi,
  t.asset_id AS tx_asset_id,
  lower(hex(t.txid)) AS txid_blob_hex,
  n.id_note,
  n.pool AS note_pool,
  n.scope AS note_scope,
  n.id_asset AS note_asset_id,
  n.value AS value_zatoshi,
  m.id_memo,
  m.pool AS memo_pool,
  m.vout AS memo_vout,
  m.note AS memo_note_id,
  m.output AS memo_output_id,
  length(m.memo_bytes) AS memo_bytes_len,
  lower(hex(m.memo_bytes)) AS memo_bytes_hex,
  m.memo_text,
  h.hash AS header_hash,
  (SELECT COUNT(*) FROM outputs o WHERE o.tx = t.id_tx AND o.account = t.account) AS outputs_rows
FROM transactions t
JOIN notes n
  ON n.tx = t.id_tx
 AND n.account = t.account
 AND n.pool = 3
 AND n.scope = 0
 AND n.id_asset IS NULL
JOIN memos m
  ON m.tx = t.id_tx
 AND m.account = t.account
 AND m.pool = n.pool
 AND m.note = n.id_note
 AND m.output IS NULL
LEFT JOIN headers h
  ON h.account = t.account
 AND h.height = t.height
WHERE t.txid = ?1
  AND t.account = ?2
  AND t.asset_id IS NULL;
