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

The watcher checks the reported network and chain tip (`test`, height ≥ 4,726,000), then runs `sync → enhance → list-tx --mode csv`. The server tip does not prove B's individual output height. It counts only incoming wallet rows, preferring an exact amount + memo match; a unique memo-only match provides a possible amount mismatch. If the memo itself may have changed, `--allow-amount-only` additionally permits a **unique** amount-only row when the memo correlates to nothing; this can be unrelated on a reused wallet and is labeled as a candidate. Keep accounts isolated and assign a new memo per attempt.

The pinned zcash-devtool CSV lists outputs and omits txid, block height, and confirmation count; these fields are not guessed. A selected row with readable memo text and a wallet-reported mined date is marked `CONFIRMED`, which is a wallet observation, not an independent proof. A row with no date is still pending. Repeated exact rows are counted as duplicates (not asserted to be distinct transactions). An ambiguous result or command failure writes `NEEDS_RECHECK` and exits 1. Bad arguments and output-write failures exit 2.

**Blank CSV cells.** Before or after enhancement, the CSV cannot distinguish a missing memo, empty text and non-text memos. With normal matching a blank tail cannot match a generated code. If amount-only matching is explicitly enabled, a unique blank candidate returns `CSV_MEMO_UNAVAILABLE` with no observed memo fields. A dated row needs rechecking and an undated row stays pending. Repeat sync and enhance, then check B. Never promote a blank cell. See the [watcher audit](../docs/watcher-nu8-audit.md).

[Upstream pinned CSV implementation](https://github.com/zcash/zcash-devtool/blob/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce/src/commands/wallet/list_tx.rs) prints the memo verbatim in the final column, without CSV escaping. Commas and quotes in the final column are preserved rather than interpreted. Use an account name without commas and single-line ASCII test memos (the in-app command is only offered for short ASCII codes; record Unicode stress-pack memos by manual entry). Malformed rows are rejected. Because the upstream format has no escaping, a malicious multiline memo can still imitate a valid row; do not monitor untrusted or shared wallets or treat the CSV as independent proof. Watcher tests use only synthesized rows and a mock executable.

## Record a run

The watcher (v2.1 and later) adds an `expected` object with the original amount string and test code to the **private** output. The browser compares against the current Workbench request. For a replay, verify the selected wallet output and its relation to the request first. Then run `npm run promote-live -- "$RUN/observation.json"` and rebuild. See the [recording guide](../README.md#run-and-promote). Keep observations and wallet databases out of version control and static hosting. The default output is ignored by Git. A custom output path may need its own exclusion.
