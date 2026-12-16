# Watcher audit for NU8: zcash-devtool 8e760fe8

**Source:** [full GitHub SHA `8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce`](https://github.com/zcash/zcash-devtool/tree/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce). We reviewed the source at exactly this commit and the file shipped with v1. Network access was read-only: we did not run a live transaction, a faucet request or the full real-wallet flow for this audit.

## 1. Exact CLI

Below, `D` is the binary, `A` and `B` are separate wallet directories, and `S` is one checked Testnet `host:port`. Create the directories first (`umask 077; mkdir -m 700 "$A" "$B"`): `init` creates the identity file but not its parent directory. When asked for a mnemonic, press Enter on an empty line to create a new test wallet. Never put an identity or seed on the command line, in chat or in a recording; only the **path** to the identity file is passed.

| Action | Command | What is established |
|---|---|---|
| Create A | `"$D" wallet -w "$A" init -n test --name MRL-A -i "$A/identity.txt" -s "$S"` | Pass `-n test` explicitly. Same for B, with its own identity. [Arguments](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/init.rs#L21-L53) · [prompt and file](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/init.rs#L93-L152). |
| Orchard-only Testnet Unified Address | `"$D" wallet -w "$B" generate-address --pool orchard` | The command selects the Orchard receiver for the request. Check the complete address in wallet B. The prefix alone cannot establish the receiver set. [Implementation](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/gen_addr.rs#L32-L112). |
| Preferred transfer via URI | `"$D" wallet -w "$A" pay -i "$A/identity.txt" --payment-uri "$URI" -s "$S"` | The CLI parses ZIP-321 and asks for confirmation. Type `y` only after checking B, the amount and the fee. Do not use `--disable-confirmation`. [pay](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/pay.rs#L19-L85) · [confirmation](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/send.rs#L245-L252). |
| Transfer with an explicit memo (an alternative, not a step after `pay`) | `"$D" wallet -w "$A" send -i "$A/identity.txt" --address "$B_UA" --value 100000 --memo "$MEMO" -s "$S"` | `--value` is in zatoshi and `--memo` is plain UTF-8 text, not Base64URL. This command has **no confirmation prompt**, which is why the runbook uses `pay`. [Flags and source](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/send.rs). |
| Scan B | `"$D" wallet -w "$B" sync -s "$S"` | Scans compact blocks. This does not retrieve memo text. [sync](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/sync.rs). |
| Retrieve memos | `"$D" wallet -w "$B" enhance -s "$S"` | Fetches the full transaction for each enhancement request, decrypts it and stores it in the database. [enhance](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/enhance.rs#L117-L136). |
| Read B | `"$D" wallet -w "$B" list-tx --mode csv` | Reads the local database, without `-s`. For a manual look: `"$D" wallet -w "$B" list-tx`. [list_tx](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs). |

`get-info -s "$S"` shows `server_uri`, `chain_name` and `chain_tip_height`. The separate `check-nu8.mjs` probe calls `GetLightdInfo` for the lightwalletd endpoint’s reported branch ID, network and tip. Without a supplied node proof, the offline SQLite watcher infers the NU8 label (`42e13092`) from wallet heights and the Testnet activation schedule. Neither a branch label nor a rising tip establishes inclusion or wallet sync.

**Receiver and receipt.** The Orchard receiver encoding alone cannot identify the output pool. [ZIP-229](https://zips.z.cash/zip-0229) explains the routing of ordinary transfers between independent wallets. In the [later A-to-B run](../README.md#live-verification-and-compatibility-matrix), the [SQLite watcher](../scripts/LOCAL-WATCHER.md#structured-wallet-b-receipt) read an Ironwood output and its index from wallet B. CSV rows lack that binding. The run remains `NEEDS_RECHECK` because inclusion was `SERVER_REPORTED`.

## 2. CSV byte contract

Exact header from the [Rust source](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L112-L124):

```text
Date,Action,Symbol,Volume,Currency,Account,Total,Price,Fee,FeeCurrency,Memo
```

| # | Column | Actual value |
|---|---|---|
| 1 | Date | From the local `block_time`. Format `YYYY-MM-DD HH:mm:ss +00:00:00` for UTC; empty before the first separator when there is no `block_time`. This is not a mempool sighting and not a confirmation count. |
| 2 | Action | `RECEIVE` or `SEND`. Change and internal wallet transfers are skipped. |
| 3 | Symbol | `TAZ` on Testnet. |
| 4 | Volume | The exact output value: integer part with a minimum width of 3, exactly 8 decimals, a space and the ticker. For example `  0.00100000 TAZ`, with two leading spaces. |
| 5 | Currency | Always `USD`; not an exchange rate. |
| 6 | Account | A UUID with an optional ` (name)` suffix. The name is not escaped; use `MRL-B`, with no comma or newline. |
| 7 | Total | Empty. |
| 8 | Price | Empty. |
| 9 | Fee | Empty when unknown, otherwise formatted like Volume. |
| 10 | FeeCurrency | `TAZ` on Testnet, even when Fee is empty. |
| 11 | Memo | `Memo::Text` through `to_string()`, as is, with no quoting or escaping. `None`, `Memo::Empty`, `Memo::Future` and `Memo::Arbitrary` all print the same way: an empty field. |

[Row printing and skipped outputs](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L274-L324) · [amount format](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/ui.rs#L8-L34) · [memo decoding](https://github.com/zcash/zcash-devtool/blob/8e760fe8/src/commands/wallet/list_tx.rs#L213-L232) · [pinned librustzcash](https://github.com/zcash/librustzcash/blob/5cb957bc6fef32b598d94a0736d990c6788935c6/components/zcash_protocol/src/memo.rs#L213-L225).

- This is **not RFC 4180**. Treat exactly the first ten commas as separators; keep every remaining comma, quote and space as part of the memo. Multi-line text has no safe delimiter: an ordinary extra line is rejected, but a crafted line could imitate an output. Use only an isolated wallet B and a single-line, one-time test code.
- **Binary is not the same as empty.** The format cannot recover the bytes of an `Arbitrary` or `Future` memo at all. Invalid UTF-8 in a memo that declares itself text can crash the program: the watcher never accepts partial output from a non-zero exit.
- The CSV holds no txid, block height or confirmation count. A separate `list-tx --json` returns txid and height without tying them to a specific output row, so the two outputs must never be joined by position. One transaction can produce several rows. A mined date provides a CSV hint. It cannot establish canonical inclusion.

## 3. Comparison with v1 and the fix

v1 matched on the header, the column order, ten commas plus a tail, conversion to zatoshi with `BigInt`, the `get-info / sync / enhance / list-tx --mode csv` sequence and the `RECEIVE` filter. The v1 problem: in `--allow-amount-only` mode an empty tail could become `memoText: ""` with `memoEncoding: "WALLET_TEXT"`, so a mined row looked like a confirmed memo that had been read. The CSV cannot tell those cases apart.

**Observation v2** in [local-watcher.mjs](../scripts/local-watcher.mjs) labels every CSV observation `CSV_HINT`. An unavailable memo sets `memo` to null and reports `CSV_MEMO_UNAVAILABLE`. The watcher counts all received rows with the same memo before comparing amounts. A repeated memo gives `AMBIGUOUS_CSV_MATCH`, and amount-only hints remain `NOT_COMPARED`. [Promotion](../scripts/LOCAL-WATCHER.md#record-a-run) requires separate wallet B and validating-node evidence plus the original sender criteria.

Parser and mock-CLI run: `npm run test:watcher` (or `node --test scripts/local-watcher.test.mjs`) from the project root. These are regression tests over synthetic rows and command order. They do not prove real signing, delivery or node behaviour on any operating system.
