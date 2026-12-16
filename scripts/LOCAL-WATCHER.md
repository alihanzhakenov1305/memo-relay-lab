# Local watcher (Testnet only)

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
