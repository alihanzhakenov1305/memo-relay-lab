# Memo Relay Lab

**Did the memo arrive?** A wallet can parse a shielded payment request correctly and still show the recipient a different amount or memo. Memo Relay Lab compares the request with wallet B’s receipt, highlights changes and produces a redacted bug report. It separates a payload match from evidence of delivery and chain inclusion.

The browser processes payment data locally. The optional CLI watcher runs separately. The page has no tracking and asks for neither an account nor keys.

**Zcash Build Weekend Kazakhstan · Category VI · Developer Tools & Infrastructure**

[![CI](https://github.com/alihanzhakenov1305/memo-relay-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/alihanzhakenov1305/memo-relay-lab/actions/workflows/ci.yml) · [MIT license](LICENSE) · [NU8 ecosystem matrix](docs/nu8-ecosystem-matrix.md) · [Watcher audit](docs/watcher-nu8-audit.md)

[Open the hosted demo](https://alihanzhakenov1305.github.io/memo-relay-lab/) · [Run this checkout locally](#4-installation)

**Live Testnet NU8 results — `NEEDS_RECHECK`.** Three completed Testnet NU8 Ironwood runs are recorded in the [live verification matrix](#live-verification-and-compatibility-matrix) with exact wallet builds, Unicode details and verification axes. The shipped examples and screenshots are simulated.

## ZIP-321 verification

**Live Rust `zip321 0.11.0` WASM · ~58 kB gzipped.** Open **ZIP-321 Inspector** and click **O02** for two payments and a 38-byte memo, **F-06** for binary `0xFF`, or **F-17** for the ambiguous `Amount=1`. The oracle loads on demand and compares Rust with Lab entirely in your browser. Presets use Testnet.

**Eight live parsers in Node.** The [audit](audit/zip321-diff/) uses the same WASM without Cargo. All **368/368** fixed outputs match their saved results, including the original 230. All **10,000** distinct seeded URIs replayed exactly.

| Parser | Status matches / 46 | Any difference / 46 | Status matches / 10,000 | Any difference / 10,000 |
| --- | ---: | ---: | ---: | ---: |
| Rust `zip321 0.11.0` | 46 | 0 | 10,000 | 0 |
| Memo Relay Lab | 46 | 0 | 9,268 | 931 |
| `zcash-zip321@0.1.1` | 46 | 0 | 9,469 | 732 |
| `shielded-zec-checkout@887c6fb` | 45 | 3 | 8,271 | 2,127 |
| `@z-labs/zip321@0.1.1` | 29 | 20 | 6,101 | 5,287 |
| `@siwz/core@0.3.0` | 34 | 15 | 6,233 | 6,160 |
| `@cicero-zcash/core@0.1.0` | 23 | 27 | 4,590 | 9,424 |
| `zcashname-sdk@0.19.0` | 23 | 27 | 4,590 | 9,424 |

> **Lab vs. `rust-zip321 0.11.0`** — [931 differences](docs/findings.md#why-lab-differs-on-931-uris) = 732 documented acceptance differences (F-15/F-16/F-17) + 199 classification-only distinctions for `0xF5`. We found **0 unintended Lab bugs** and **0 field diffs** on jointly accepted payments.\
> **SDK scope** — `@siwz/core`, `@cicero-zcash/core` and `zcashname-sdk` expose single-payment JS APIs. Their counts combine single-payment limits with [silent field or recipient drops](docs/findings.md#6-eight-parser-ecosystem-audit). The audit did not test full wallet apps.

Status matches include shared rejections. Any difference counts each URI once against Rust across status, exceptions and comparable payment fields. A returned object can have an empty address.

[442 automated checks](#6-testing) · [34 causes and 164 reduced observations](audit/zip321-diff/conformance.json) · [Oracle build and path check](wasm/zip321-oracle/)

Our compiled `zip321_oracle` WASM is byte-reproducible. [check-paths.py](wasm/zip321-oracle/check-paths.py) scans only that binary and found **0 host paths**. The third-party `@elemental-zcash/zaddr_wasm_parser` npm package ships its own upstream WASM.

![Simulated mismatch: the changed memo characters, the verdict and the redacted report controls](screenshots/v2-mismatch.png)

## 1. Team

| Name | Role |
| --- | --- |
| [Alikhan](https://github.com/alihanzhakenov1305) | Lead & primary builder: architecture, Rust zip321 0.11.0 WASM oracle, 8-parser ecosystem audit & 10,000-case conformance suite, live NU8 Testnet verification, UI engineering & reconciliation engine, local watcher, privacy/CSP model, automated test suite (442 checks), CI/CD, demo video production, and submission |
| Adil | Team coordination and demo voiceover generation assistance (non-code) |
| Mukhidin | Early UI styling and visual polish on the initial judge-ready branch |

| Field | Details |
| --- | --- |
| Project | Memo Relay Lab |
| Event | Zcash Build Weekend Kazakhstan, 19–20 December 2026 |
| Category | Category VI: Developer Tools & Infrastructure |
| License | [MIT](LICENSE) |

The buildz.cash submission form provides the final submission commit SHA.

### AI Usage Disclosure

We used OpenAI Codex and other AI tools for the initial implementation, tests,
documentation and source checks. Anthropic Claude Code assisted with the
December 16 parser, watcher and UI changes. During Build Weekend (December 19–20),
we used AI tools to help build the Rust ZIP-321 WASM oracle, audit eight parsers
across 10,000 conformance cases, review verification results and produce the
demo video, including its voiceover. AI output is not evidence of a successful Testnet transfer.

### Development Timeline (Pre-Hackathon vs. Build Weekend Dec 19–20)

- **Pre-Hackathon (December 12–16, 2026):** The baseline at
  `833c1ceb1f08c354ccbd34b452ede487132fbd10` includes the ZIP-321 inspector,
  memo comparison, local watcher, compatibility matrix, redacted reports,
  stress vectors, tests, and CI. Reused code and fixtures are credited under
  Attribution. Any transfer completed before December 19 is pre-event evidence.
- **Build Weekend (December 19–20, 2026, UTC+5):** On December 19, we executed a
  live cross-client NU8 Testnet Ironwood transfer from `zcash-devtool@8e760fe8`
  to a teammate's `ZKool 6.40.1+416` (macOS) wallet carrying a combined Kazakh
  Cyrillic + ZWJ emoji stress memo (133 UTF-8 bytes, 73 code points). The
  recipient's blind UI copy-back matched the expected display text and amount
  byte-for-byte; separately, sender-side read-only `lightwalletd` sync reported
  the transaction mined post-NU8 (`42e13092`). We recorded the redacted result
  and UX note in the compatibility matrix and updated this README while keeping
  application code frozen. Simulated runs and unverified wallet handoffs are
  labeled separately. A follow-up Windows desktop `ZKool 6.40.1+416` receipt
  for the same 133-byte case (`MRL-ZK01`, `0.001 TAZ`, height `4763294`) was
  verified via standalone read-only SQL (not `scripts/local-watcher.mjs`) against
  an unencrypted SQLite copy (`LOCAL_WALLET_DB` · `NEEDS_RECHECK`:
  `BOUND · RAW_BYTES_MATCH`); see
  [`docs/nu8-ecosystem-matrix.md`](docs/nu8-ecosystem-matrix.md). The
  [parser audit](docs/findings.md) covers 46 fixed and 10,000 generated URIs.

## 2. Project Description

### The problem

A shielded memo is the only private message channel between two Zcash users, and exchanges, merchants and apps use it to match payments to orders. But a memo passes through several pieces of software: the wallet that builds the payment request, the wallet that signs it, the wallet that receives it and the screen that shows it. Any of them can quietly change it. Typical changes are trailing spaces being trimmed, line endings rewritten, Unicode normalized, invisible characters dropped, or a long memo cut short. Today a wallet developer finds this out from a confused user.

### What Memo Relay Lab does

1. **Request.** Build a [ZIP-321](https://zips.z.cash/zip-0321) payment request for an Orchard-only Testnet address, with an amount and a memo of up to 512 bytes of any UTF-8 text. The browser generates a shareable URI and QR code locally. Anyone who reads either can see the payment details.
2. **Observation.** Bring back what wallet B actually shows: type it in, drop a JSON file, or use the bundled [local watcher](scripts/LOCAL-WATCHER.md), which reads `zcash-devtool` CSV hints or structured SQLite receipts.
3. **Verdict.** Check the amount in zatoshi and compare the memo. Raw fields are compared after padding both sides to 512 bytes. The lab compares literal wallet text, including any terminal NULs, with the expected ZIP-302 display text after removing padding. The verdict separates payload comparison, output binding and chain inclusion.
4. **Report.** Download a redacted JSON report or copy a GitHub issue in Markdown. Addresses, the URI and QR, the full txid, amounts, memo contents, block and tip coordinates, and confirmation counts are left out by default.

It also includes:

- **ZIP-321 Inspector.** Inspect one payment or a batch in the supported ZIP-321 subset. Each recipient shows its original parameter index, recognized receivers, amount and [ZIP-302](https://zips.z.cash/zip-0302) memo details. Some wallets may process only the first recipient without warning. Review every recipient before sending.
- **Stress Pack.** Nine memos that wallets tend to alter: Kazakh and Cyrillic text, emoji ZWJ sequences, right-to-left text, decomposed accents, zero-width characters, edge whitespace, mixed line breaks and the 512-byte maximum. Load any of them into a live test with one click, or download them as address-free JSON test vectors for a wallet's own unit tests.
- **Compatibility matrix.** Record each run and export a redacted Markdown or JSON table of wallet builds and verdicts.

### Who it is for

- **Wallet developers** (for example Zingo, Zashi/Zodl, Unstoppable, Ywallet, Edge) checking that a release keeps memos intact across NU8.
- **QA and support teams** who need a reproducible bug report that does not leak a customer's payment.
- **Merchants and exchanges** that rely on memos to match payments.

## 3. Zcash Integration

**Receiver and pool.** The Workbench checks for an Orchard-only Testnet Unified Address in the ZIP-321 request. Orchard and Ironwood share the receiver encoding. [ZIP-229](https://zips.z.cash/zip-0229) describes why ordinary transfers between independent wallets use Ironwood. In our A-to-B run, wallet B’s output record identified the Ironwood pool. The address alone cannot establish the output pool or delivery.

| Zcash piece | How the lab uses it | Code |
| --- | --- | --- |
| **ZIP-321** payment requests | Parser and generator for the supported ZIP-321 subset with integer zatoshi math, `memo` as unpadded Base64URL, `req-` parameters, duplicate detection and indexed batch inspection, and a case-insensitive scheme (`ZCASH:` is accepted with a warning). Checked against 13 official + 10 derived vectors. | [`src/zip321.ts`](src/zip321.ts) · [vectors](fixtures/zip321.json) |
| **ZIP-316** Unified Addresses | The bundled WASM decoder checks supported address formats. It does not validate every ZIP-316 receiver type or address version. The workbench requires an **Orchard-only Testnet** receiver and compares the normalized encoding with the re-encoded Orchard receiver. | [`src/address.ts`](src/address.ts) |
| **ZIP-302** memo encoding | Checks text and padding, distinguishes empty and binary memos, and labels legacy `0xF5` separately from future formats. | [`src/zip302.ts`](src/zip302.ts) |
| **NU8** network upgrade | Testnet activation height **4,726,000** ([ZIP 280](https://zips.z.cash/zip-0280)) and branch **42e13092** ([Foundation notice](https://forum.zcashcommunity.com/t/nu8-update/60063)). Observations below the activation height are flagged `PRE_NU8`. | [`src/reconcile.ts`](src/reconcile.ts) |
| **lightwalletd** | [`check-nu8.mjs`](scripts/check-nu8.mjs) calls the read-only `GetLightdInfo` gRPC method on public Testnet servers and checks the chain name, branch ID and height. | [`scripts/check-nu8.mjs`](scripts/check-nu8.mjs) |
| **zcash-devtool** | The watcher runs the non-spending wallet commands `get-info → sync → enhance → list-tx --mode csv` against wallet B and parses the exact CSV byte contract of the pinned revision [8e760fe8](https://github.com/zcash/zcash-devtool/tree/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce). | [`scripts/local-watcher.mjs`](scripts/local-watcher.mjs) · [audit](docs/watcher-nu8-audit.md) |

**Privacy by design.** The browser processes payment data locally. Tests check for external requests and data submissions. A strict Content Security Policy (`default-src 'none'`) restricts resource loading. The app keeps the session in memory and uses no cookies, local storage or session storage. The secret guard is heuristic and can miss sensitive input. Never enter keys or recovery phrases.

Each redacted JSON report uses a fresh salt for its SHA-256 fingerprints. This prevents linking separate exports by matching fingerprints. Shared metadata such as wallet builds and verdicts can still help someone correlate reports.

## 4. Installation

You need **Node.js 24 or newer** (the repository pins 24.24.0 in `.node-version`) and npm. No wallet, account or coins are needed to try the lab.

**Quickstart checks.** To match CI, install the `sqlite3` CLI for the 377th unit test and Playwright Chromium (`npx playwright install chromium`) for browser E2E.\
On Node 24, `npm ci` for the standalone audit may warn `EBADENGINE` for `@cicero-zcash/core`’s transitive dependency `@zucchinifi/dapp-sdk@0.3.0`. The warning is harmless here. The audit passes locally on both CI versions (Node 24 and 26).

**macOS**

```sh
brew install node           # any Node 24+; fnm, nvm or Volta also read .node-version
git clone https://github.com/alihanzhakenov1305/memo-relay-lab.git
cd memo-relay-lab
npm ci
```

**Linux (Debian or Ubuntu)**

```sh
curl -fsSL https://fnm.vercel.app/install | bash   # or any Node 24+ installer
fnm install 24 && fnm use 24
git clone https://github.com/alihanzhakenov1305/memo-relay-lab.git
cd memo-relay-lab
npm ci
```

**Windows:** use WSL2 and follow the Linux steps.

Installation needs internet access. After the page has loaded, the lab works offline.

**For a live Testnet run only**, also build the pinned `zcash-devtool` with a stable [Rust toolchain](https://rustup.rs). If the build asks for `protoc`, install `protobuf` (Homebrew) or `protobuf-compiler` (apt).

```sh
git clone https://github.com/zcash/zcash-devtool.git
cd zcash-devtool
git checkout 8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce
cargo build --release      # binary: target/release/zcash-devtool
```

## 5. Running the Project

```sh
npm run build      # typecheck and production build into dist/
npm run preview    # serves dist/ on a loopback address with the strict headers
```

Open the printed `http://127.0.0.1:…` URL. For local development, use `npm run dev` and refresh the page after changes.

**Static hosting.** Serve only `dist/` and use `application/wasm` for WASM files. The built HTML includes the resource policy for [GitHub Pages](https://github.com/orgs/community/discussions/54257). Preview and hosts that honor `dist/_headers` also send the full CSP, including the [header-only frame-ancestors directive](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors), plus `no-referrer`, `nosniff` and `no-store`.

### Try it in 90 seconds

Under **Judge diagnostics · simulated**, select **Unbound CSV Match** to see why matching text cannot establish inclusion, **Same-Height Reorg** to see `BLOCK_CHANGED` withdraw a confirmation, or **Short ZIP-302 Padded Memo** to compare a five-byte memo with its 512-byte field. Each case runs locally in one click and exports as `SIMULATED`.

| Time | Do this | You should see |
| --- | --- | --- |
| 0–15 s | In **Workbench**, choose **Demo Pass**. Open **Parsed ZIP-321**, then **Record Run to Matrix**. | **MATCH** for 100000 zatoshi and a 16-byte memo, labelled **SIMULATED**. Never pay a fixture QR. |
| 15–35 s | Choose **Simulated Mismatch**. Open **Preview Redacted Output**, switch to Markdown and click **Copy GitHub Issue**. | The last character changes from B to X and **MEMO_MISMATCH** appears even though the URI parses. Your clipboard holds the redacted issue; nothing is posted. |
| 35–50 s | Open **Stress Pack** and choose **Use in live test** on *Decomposed accents*. | The Workbench switches to a live test with that memo and shows its UTF-8 byte count. |
| 50–70 s | In **ZIP-321 Inspector**, try **O02 · Multi-Recipient (38B Memo)**, then the checksum, 513-byte memo and padding cases. | Both recipient entries, a wallet compatibility warning and a distinct error for each malformed input. |
| 70–90 s | Open **Matrix** and download the Markdown table. | Your recorded runs with build, source, verdict and reason. A reload clears the session. |

### Live Testnet run (macOS, Linux or WSL)

1. Run `node scripts/check-nu8.mjs` from the project root. It checks the public Testnet lightwalletd servers using curl with HTTP/2. Pick one that reports `test`, branch `42e13092` and a height of at least 4,726,000. A server tip alone does not prove wallet sync or inclusion. [Build and endpoint details](docs/nu8-ecosystem-matrix.md)
2. Create a private directory outside the checkout. Set `RUN` to its absolute path, `D` to the devtool binary, `BUILD` to `zcash-devtool@8e760fe8`, `B` to the recipient wallet directory and `S` to the checked server's `host:port`. Create separate Testnet wallets A and B under `RUN` with `wallet init -n test`. Fund A with TAZ and create B's address with `wallet generate-address --pool orchard`. [Exact CLI commands](docs/watcher-nu8-audit.md)
3. In **New Live Test**, paste B's fresh address, confirm that you checked it in wallet B, and generate a unique test code. Copy the URI and review the recipient, amount and fee in wallet A before you confirm the payment. The lab never signs or broadcasts.
4. Once the payment is mined, open **Observation → Local watcher command** and run it from the project root. The watcher runs `get-info`, `sync`, `enhance` and `list-tx`. Import `$RUN/observation.json` and check the selected output against wallet B. [Watcher options](scripts/LOCAL-WATCHER.md)

#### Run and promote

The CSV watcher produces a private `CSV_HINT`. A matching memo and amount can establish `PAYLOAD_MATCH` while the output remains `UNBOUND`. CSV files cannot be promoted.

Use the [SQLite receipt workflow](scripts/LOCAL-WATCHER.md#structured-wallet-b-receipt) with wallet A’s txid and B’s account UUID. Both `--sqlite` and `--sqlite-json` produce `LOCAL_WALLET_DB` observations. For a recorded replay, include `--chain-proof` and the original private sender criteria. The lab checks the supplied node metadata locally. It cannot authenticate the wallet or query a node to verify the evidence.

```sh
npm run promote-live -- "$RUN/wallet-b.json" "$RUN/expected.json"
npm run build
npm run preview
```

Use the original `amountZatoshi` string, `memoText` code and wallet A’s lowercase `txid` in `expected.json`. You can also include those three fields in an `expected` object in the private wallet B file and omit the second argument. Never reconstruct criteria from a receipt.

Promotion writes only a redacted `fixtures/recorded-testnet.json`, and rebuilding makes **Recorded Testnet** the first preset. Review the metadata before committing. Delete the fixture and rebuild to return to the simulated default.

### Live verification and compatibility matrix

The read-only SQLite watcher matched one incoming output in wallet B. Without a supplied node proof, the offline watcher infers the NU8 branch label from stored heights and the Testnet activation schedule. Separately, `check-nu8.mjs` calls `GetLightdInfo` to report the lightwalletd endpoint’s view of the chain, branch and tip. Neither check independently proves transaction inclusion.

| Wallet build | Provenance / source | Network / branch | Verdict | Memo encoding | Redaction |
| --- | --- | --- | --- | --- | --- |
| `zcash-devtool@8e760fe8` (pre-event) | `LOCAL_WALLET_DB` (direct read-only `zcash_client_sqlite` inspection, Ironwood shielded pool) | `TESTNET` / `NU8` (`42e13092`) | `NEEDS_RECHECK` (`PAYLOAD_MATCH` · `BOUND` · `SERVER_REPORTED` · `RAW_BYTES_MATCH` · `DISPLAY_TEXT_MATCH`) | `ZIP302_FIELD` | `PER_EXPORT_SALTED_SHA256` |
| `ZKool 6.40.1+416` (macOS, Dec 19) | `MANUAL_WALLET` (blind UI copy-back from `zcash-devtool@8e760fe8` → ZKool, Ironwood shielded pool; 133-byte Kazakh Cyrillic + ZWJ emoji stress memo, 73 code points, post-NU8) | `TESTNET` / `NU8` (`42e13092`) | `NEEDS_RECHECK` (`PAYLOAD_MATCH` · `UNBOUND` · `UNKNOWN` · `NOT_COMPARED` · `DISPLAY_TEXT_MATCH`; `NO_CONFIRMATION_METADATA`) | `WALLET_TEXT` | `REDACTED_MANUAL_RECORD` |
| `ZKool 6.40.1+416` (Windows, Dec 19) | `LOCAL_WALLET_DB` (read-only unencrypted SQLite copy, `zcash-devtool@8e760fe8` → ZKool, `MRL-ZK01`, `0.001 TAZ`, height `4763294`; sender pool `Ironwood`, ZKool `notes.pool=3`/`memos.pool=3`) | `TESTNET` / `NU8` (`42e13092`) | `NEEDS_RECHECK` (`PAYLOAD_MATCH` · `BOUND` · `UNKNOWN` · `RAW_BYTES_MATCH` · `DISPLAY_TEXT_MATCH`; `NO_CONFIRMATION_METADATA`) | `ZIP302_FIELD` | `REDACTED_DB_AUDIT` |

Open **How to read the three checks** in Step 03. For `zcash-devtool@8e760fe8`, the amount, padded memo bytes and display text matched, and `BOUND` links a txid to a specific wallet output by pool and index in the supplied record; `SERVER_REPORTED` stays `NEEDS_RECHECK`.

For `ZKool 6.40.1+416`, two separate facts are recorded without merging them into one verdict:
- **Recipient standalone `MANUAL_WALLET` observation:** Both the displayed amount and the copied UTF-8 display text matched the expected request with zero whitespace, NUL or normalization drift. Only copied UTF-8 display text was checked (not raw 512-byte ZIP-302 bytes), and no output-level binding or chain metadata was exported, so `reconcile` returns `NEEDS_RECHECK` (`PAYLOAD_MATCH` · `UNBOUND` · `UNKNOWN` · `NOT_COMPARED` · `DISPLAY_TEXT_MATCH`; `NO_CONFIRMATION_METADATA`).
- **Separate sender-side check:** Read-only sender-side `lightwalletd` sync (`testnet.zec.rocks:443`, `LIGHTWALLETD_ONLY`) reported the transaction mined post-NU8 (`42e13092`).

Minor Testnet UX quirk observed: ZKool displays ticker `ZEC` instead of `TAZ` on Testnet.

For the Windows desktop `ZKool 6.40.1+416` read-only SQLite evidence table (512-byte and 133-byte SHA-256 matches, structural binding, `headers`/`outputs` limits, pool-ID note, and `kz` flag font fallback), see [`docs/nu8-ecosystem-matrix.md`](docs/nu8-ecosystem-matrix.md). That receipt was verified via standalone read-only SQL — **not** `scripts/local-watcher.mjs` — because ZKool’s SQLite schema (`transactions`, `notes`, `memos`, `headers`, `outputs`) and pool numbering (`notes.pool=3`/`memos.pool=3` vs `zcash_client_sqlite`’s `output_pool=3` Orchard / `4` Ironwood) differ from `zcash_client_sqlite`. Run `npm run test:zkool-sql` to reproduce the query against a synthetic SQLite fixture.

> **Public self-test metadata vs. default redacted exports:** The published Testnet self-test coordinates (`0.001 TAZ` / `100000` zatoshi, mined height `4763294`, `vout=1`, and SHA-256 memo hashes) are **intentionally public self-test control metadata** for reproducibility. They are **not** produced by the app’s default redacted export mode, which strips correlatable coordinates (addresses, URI/QR, full txid, amounts, raw memo contents, block/tip heights, and confirmation counts).

The [eight-parser audit](docs/findings.md#6-eight-parser-ecosystem-audit) compares URI acceptance and decoded memo text.

For an imported observation, `CONFIRMED` means the file supplies internally consistent chain metadata labeled `VALIDATING_NODE`. The offline browser cannot authenticate the wallet or node that produced the file, query a node or independently establish finality.

Keep rechecks for one wallet B account in the same Workbench run. A zero-row SQLite result has no output index or account reference, so it withdraws prior confirmations for that transaction in the current run. Reimporting the old file cannot restore them. A new node check must have a later `checked_at_utc` than the withdrawn snapshot. This timestamp also comes from the file.

## 6. Testing

**442 automated checks passed** on Windows with Node 24. The total includes 420 checks in `verify` and 22 standalone ZIP-321 regressions. Build, SQL, differential comparisons and optional native Rust tests are reported separately.

```sh
# After npm ci
npx playwright install chromium
npm run verify

# Standalone parser checks
npm --prefix audit/zip321-diff ci --ignore-scripts
npm run audit:zip321
npm run test:zip321
npm run conformance:zip321
```

| Command | Scope | Result |
| --- | --- | ---: |
| `npm run verify` | Typecheck, production build, unit (377), watcher (7), Chromium (36) and synthetic [ZKool SQL](scripts/zkool-sql/verify.mjs) verification | 420 passed, build and SQL passed |
| `npm run audit:zip321` | Eight live parsers × 46 fixed URIs, every payment by index | 368/368 matched saved outputs |
| `npm run test:zip321` | Network, memo, index, amount and query regressions | 22 passed |
| `npm run conformance:zip321` | Seeded generation, reduction and replay | 10,000/10,000 reproduced |

[CI](.github/workflows/ci.yml) runs the verification steps on Node 24 and 26. The three ZIP-321 commands run separately from CI and `verify`. The [audit guide](audit/zip321-diff/) also documents three optional native Rust checks for F-15–F-17.

The watcher integration test uses a temporary SQLite database. It runs locally when the `sqlite3` CLI is available. CI and [Pages](.github/workflows/deploy-pages.yml) require the CLI. Tests use synthetic or public data and cannot establish wallet delivery. Refresh screenshots with `npm run screenshots`.

## 7. Project Limitations

- **Live NU8 verification lacks independent validating-node proof.** The [live verification matrix](#live-verification-and-compatibility-matrix) records **three** completed real Testnet NU8 Ironwood runs:
  1. `zcash-devtool@8e760fe8` (pre-event, `LOCAL_WALLET_DB`, `SERVER_REPORTED`),
  2. `zcash-devtool@8e760fe8` → `ZKool 6.40.1+416` on macOS (standalone `MANUAL_WALLET` blind UI copy-back: `PAYLOAD_MATCH` · `UNBOUND` · `UNKNOWN` · `NOT_COMPARED` · `DISPLAY_TEXT_MATCH`, with a separate sender-side `lightwalletd` sync reporting the transaction mined post-NU8), and
  3. `zcash-devtool@8e760fe8` → `ZKool 6.40.1+416` on Windows (`LOCAL_WALLET_DB`: `PAYLOAD_MATCH` · `BOUND` · `UNKNOWN` · `RAW_BYTES_MATCH` · `DISPLAY_TEXT_MATCH`; `NO_CONFIRMATION_METADATA`), verified via standalone read-only SQL rather than `scripts/local-watcher.mjs` because ZKool’s SQLite schema and pool numbering differ from `zcash_client_sqlite`.

  All three remain `NEEDS_RECHECK` because none includes an independent validating-node RPC inclusion proof; the shipped default presets and screenshots remain simulated.
- **One receipt per Workbench run.** One A-to-B receipt cannot verify every payment in a batch. The Workbench requires one Orchard-only Testnet Unified Address. The Inspector can examine multiple recipients and other supported address formats. Custom assets are unsupported.
- **Self-reported evidence.** A MATCH cannot authenticate a wallet, prove ownership or guarantee finality. Observations come from a person or from wallet B's own CLI output. An explorer can confirm inclusion but cannot see the decrypted memo.
- **CSV contract.** `zcash-devtool list-tx --mode csv` prints a blank memo cell for several different memo states and does not escape commas or newlines. The watcher therefore only matches short, single-line ASCII codes. Record Unicode stress-pack memos by manual entry, and use an isolated wallet B.
- **Heuristic privacy guard.** It recognizes common key prefixes and 12-word English BIP-39 phrases. It can miss unusual encodings or phrases in other wordlists, and it may flag ordinary text. Never enter secrets.
- **Outside the page's control.** Shell history, the system clipboard, downloaded files, screenshots, browser extensions and compromised devices. Wallet endpoints may see connection metadata.
- **Dependencies.** Address decoding uses the older `@elemental-zcash/zaddr_wasm_parser` 0.2.0. The receiver list includes only types recognized by this decoder. An unrecognized receiver can be absent from that list.

## 8. Demo & Submission

Watch the demo video submitted with our buildz.cash entry or [try the live demo on GitHub Pages](https://alihanzhakenov1305.github.io/memo-relay-lab/).

- **Screenshots:** [Simulated mismatch](screenshots/v2-mismatch.png) · [Simulated match](screenshots/v2-match.png) · [ZIP-321 inspector](screenshots/v2-inspector.png) · [Stress pack](screenshots/v2-stress-pack.png)

### Attribution

Kris Nuttycombe and Daira-Emma Hopwood wrote ZIP-321, with credit to Francisco Gindre. The pinned specification is MIT-licensed. Nozy's readiness notes supplied the public decoder fixture. The 13 official + 10 derived vectors are reproducible with `node scripts/extract-zip321-fixtures.mjs`. The BIP-39 English wordlist comes from [bitcoin/bips](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt), BIP-39 (MIT). The [Rust WASM oracle](wasm/zip321-oracle/) pins `zip321 0.11.0`. Runtime dependencies are React and React DOM 19.3.1 and qrcode 1.5.4 (MIT), and @elemental-zcash/zaddr_wasm_parser 0.2.0 (MIT or Apache-2.0). The Inter typeface by Rasmus Andersson is bundled from @fontsource-variable/inter 5.3.2 under the SIL Open Font License 1.1 and served from the same origin, so the page looks the same on Windows, Linux and macOS without an external request. [Pinned specification](fixtures/upstream/zip-0321.rst) · [Nozy's notes](https://github.com/LEONINE-DAO/Nozy-wallet/blob/master/docs/reference/IRONWOOD_WALLET_READINESS.md) · [Vectors](fixtures/zip321.json) · [Lockfile](package-lock.json)
