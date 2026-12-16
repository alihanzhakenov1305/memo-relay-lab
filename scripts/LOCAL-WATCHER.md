# Local watcher (Testnet only)

## Structured wallet B receipt

Use Node 24 or newer from the project root. Sync and enhance a dedicated **Testnet** wallet B, then close it. Verify the network in the wallet first. This offline query assumes the project's Testnet NU8 schedule. Set `TXID` to wallet A's display txid (64 lowercase hex digits), `ACCOUNT_UUID` to B's lowercase account UUID, and `RUN` to a private directory outside the checkout. Set `DB` to B's data.sqlite path and `BUILD` to the wallet build label.

With the sqlite3 CLI on PATH, run this single command with the original request criteria.

```sh
node scripts/local-watcher.mjs --sqlite "$DB" --txid "$TXID" --account-uuid "$ACCOUNT_UUID" --wallet-build "$BUILD" --amount-zatoshi 100000 --memo MRL-EXAMPLE-01 --out "${RUN:?}/observation.json"
```

For Windows PowerShell or CI with a previously exported JSON array, use the same options with `--sqlite-json`. This path requires only Node.

```powershell
node scripts/local-watcher.mjs --sqlite-json "$RUN/rows.json" --txid "$TXID" --account-uuid "$ACCOUNT_UUID" --wallet-build "$BUILD" --amount-zatoshi 100000 --memo MRL-EXAMPLE-01 --out "$RUN/observation.json"
```

Omit both `--amount-zatoshi` and `--memo` to collect a receipt with `NOT_COMPARED`. Import the resulting private file in **New Live Test**. The browser compares it to the current request. Use only fresh test codes on the command line. Arguments may appear in shell history.

### Query and portable rows

The [wallet view definitions](https://docs.rs/crate/zcash_client_sqlite/0.23.0/source/src/wallet/db.rs) expose transaction history per account. The watcher joins `v_tx_outputs` to `v_transactions` on transaction ID and receiving account, then reads mined and tip hashes from `blocks`. The wallet's highest stored block is the local tip. The watcher invokes sqlite3 with `-readonly -json`. To prepare portable rows on a machine with sqlite3, run the same query from the project root in a POSIX shell.

```sh
SQL=$(node --input-type=module -e 'import {receiptQuery} from "./scripts/local-watcher.mjs"; console.log(receiptQuery(process.argv[1],process.argv[2]))' "$TXID" "$ACCOUNT_UUID") || exit 1
sqlite3 -readonly -json "$DB" "$SQL" > "${RUN:?}/rows.json" || exit 1
test -s "$RUN/rows.json" || echo '[]' > "$RUN/rows.json"
```

The UTF-8 file is a JSON array of rows with the following fields. Use `[]` for zero results.

| JSON columns | Representation |
| --- | --- |
| `txid_hex`, `to_account_uuid` | Hex of the original BLOBs. The txid uses database byte order. The UUID has 32 hex digits in UUID order. |
| `from_account_uuid`, `is_change` | SQL null and integer 0 for an incoming non-change output |
| `output_pool`, `output_index`, `value` | Integer 3 (Orchard) or 4 (Ironwood), zero-based index, integer zatoshi |
| `memo_hex` | Hex for 0–512 bytes, or null if unavailable. Empty hex encodes empty text. F6 followed by zero or more NULs encodes the no-memo marker. |
| `mined_height`, `block_hash_hex` | Mined height and database-order block hash, both null for pending receipts |
| `tip_height`, `tip_hash_hex` | Highest stored block height and database-order hash, or null when unavailable |

Both modes check the identifiers, direction, change flag and pool before counting. Zero eligible rows yield `NO_MATCHING_OUTPUT`. Multiple rows yield `AMBIGUOUS` and exit 1. A unique row yields `LOCAL_WALLET_DB` with a bound output. Memo bytes receive right-side NUL padding to 512 bytes. The CLI exits 2 on invalid input, unreadable data or conflicting proof and preserves the previous output file.

### Chain evidence

Wallet-only evidence uses `LIGHTWALLETD_ONLY` and the NU8 branch inferred from the Testnet activation height. A complete mined receipt reaches `SERVER_REPORTED`. Missing tip information leaves `chain` null. The watcher flags pre-activation data as `PRE_NU8`.

For promotion, append `--chain-proof "$RUN/proof.json"` to either receipt command. Supply a private JSON object with `network` equal to `TESTNET`, the matching display `txid`, and a nested `chain` object as specified under [Record a run](#record-a-run). Use display-order lowercase block hashes in the proof. The watcher checks mined height, available wallet hashes, branch and confirmation arithmetic against the supplied node metadata. The operator obtains the metadata from their validating node. The watcher performs no RPCs. With both original criteria supplied, the private receipt includes the sender txid in `expected` for promotion.

## CSV hints

From the project root, run in a macOS, Linux or WSL shell with Node 24 or newer, the NU8 zcash-devtool build, and a dedicated Testnet wallet B that receives the test payment. Close other instances using B's database. Use the amount in **zatoshi**, and only a random demo code as the memo; command arguments may be visible to other processes.

In **Observation → Local watcher command**, the app fills in the exact zatoshi and memo code. `D` is the devtool path, `BUILD` its build label, `B` the wallet directory, `S` the checked server and `RUN` a private directory outside the repo. The watcher imports the local guard in `src/guard.ts`. Keep both files in their original locations. [Live Testnet setup](../README.md#live-testnet-run-macos-linux-or-wsl)

```bash
node scripts/local-watcher.mjs \
  --devtool "$D" --wallet "$B" --server "$S" \
  --wallet-build "$BUILD" \
  --amount-zatoshi 100000 --memo MRL-EXAMPLE-01 \
  --out "${RUN:?}/observation.json"
```

Use **Import Observation JSON** to open the private local result in the app. Do not share this raw file: it can contain the memo shown to wallet B. To share a result, use the application's **Download Redacted Report** instead. The watcher never asks for a seed, identity file or keys, and it neither signs nor broadcasts.

The watcher checks the reported network and chain tip (`test`, height ≥ 4,726,000), then runs `sync → enhance → list-tx --mode csv`. The server tip does not prove B's individual output height. The watcher first counts incoming rows with the requested memo. Two or more give `AMBIGUOUS_CSV_MATCH` even when just one has the requested amount. With one memo match, the watcher compares the amount. When no memo matches, `--allow-amount-only` can report a unique candidate with `NOT_COMPARED`. It omits that row’s unrelated memo.

The CSV lacks transaction IDs, output positions and chain proofs. Every watcher file uses `source: "CSV_HINT"` with null `txid`, `output` and `chain`. A date cannot confirm an output. Undated rows are pending. Command failures, ambiguous matches and dated rows without comparable evidence exit 1. Bad arguments and output-write failures exit 2.

**Blank CSV cells.** Before or after enhancement, the CSV cannot distinguish a missing memo, empty text and non-text memos. With normal matching a blank tail cannot match a generated code. If amount-only matching is explicitly enabled, a unique blank candidate returns `CSV_MEMO_UNAVAILABLE` with no observed memo fields. A dated row needs rechecking and an undated row stays pending. Repeat sync and enhance, then check B. Never promote a blank cell. See the [watcher audit](../docs/watcher-nu8-audit.md).

[Upstream pinned CSV implementation](https://github.com/zcash/zcash-devtool/blob/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce/src/commands/wallet/list_tx.rs) prints the memo verbatim in the final column, without CSV escaping. Commas and quotes in the final column are preserved rather than interpreted. Use an account name without commas and single-line ASCII test memos (the in-app command is only offered for short ASCII codes; record Unicode stress-pack memos by manual entry). Malformed rows are rejected. Because the upstream format has no escaping, a malicious multiline memo can still imitate a valid row; do not monitor untrusted or shared wallets or treat the CSV as independent proof. Watcher tests use only synthesized rows and a mock executable.

## Record a run

The watcher keeps the expected amount and test code in the private file. The browser compares the observation against the current Workbench request. A CSV hint cannot be promoted. Never combine CSV and transaction lists by row position.

For [promotion](../README.md#run-and-promote), obtain a separate v2 observation from wallet B. The CSV watcher does not produce this evidence. Use these fields in the private JSON file.

| Field | Required for promotion |
| --- | --- |
| `schemaVersion`, `network`, `source`, `walletBuild` | `2`, `TESTNET`, `LOCAL_WALLET_DB` and the wallet build label |
| `txid` | 64 lowercase hex characters matching the transaction ID from wallet A |
| `output` | An object with `pool` of `ORCHARD` or `IRONWOOD`, numeric `output_index`, a nonempty `recipient_account_ref` for B, `direction` of `INCOMING` and `is_change` set to false |
| `amountZatoshi` | Unsigned decimal string |
| `memo` | An object with `encoding` of `WALLET_TEXT` and a `text` string, or `ZIP302_FIELD` and an unpadded `base64url` string encoding exactly 512 bytes |
| `chain` | An object with `proof_source` of `VALIDATING_NODE`, `consensus_branch_id` of `42e13092`, `block_height` at or above 4726000, `tip_height`, lowercase 64-hex `block_hash` and `tip_hash`, positive `confirmations` equal to tip height minus block height plus one, and ISO UTC `checked_at_utc` ending in Z |

Keep the original `amountZatoshi`, `memoText` and sender `txid` in a separate private criteria file or in the observation’s `expected` object. Only the built-in loader assigns `RECORDED_TESTNET` after validating the redacted fixture. Keep observations, criteria and wallet databases outside version control and static hosting.
