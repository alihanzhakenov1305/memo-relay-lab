# Memo Relay Lab v2.1

**Did the memo arrive?** A wallet can parse a payment URI correctly and still show a different amount or memo. Memo Relay Lab compares a single Orchard-only Testnet request with what a second wallet observed. It highlights changed characters and exports a bug report that leaves the payment payload out.

**Zcash Build Day Astana · Category VI · Developer Tools & Infrastructure**

**Evidence status — SIMULATED.** All shipped examples and screenshots are synthetic. The shielded NU8 run is pending. No wallet compatibility result is claimed.

[NU8 ecosystem matrix](docs/nu8-ecosystem-matrix.md) · [Watcher audit](docs/watcher-nu8-audit.md) · [MIT license](LICENSE)

## Run locally

Use Node 24 and npm from the project root. The dependency lockfile is included. The Windows test run used Node 24.13.1 and npm 11.19.0. The project's `.node-version` selects Node 24.24.0.

```sh
npm ci
npm run build
npm run preview
```

Open the printed loopback URL. No wallet, account or coins are needed for the review. Installation can require internet access. Once loaded, the browser workbench runs offline. For development, run `npm run dev` and refresh manually after changes.

## Review in 90 seconds

| Time | Action | Expected result |
| --- | --- | --- |
| 0–15 s | In **Workbench**, choose **Demo Pass**. Open **Parsed ZIP-321** and **Record Run to Matrix**. | **MATCH** for 100000 zatoshi and a 16-byte memo. The source says **SIMULATED**. Never pay a fixture QR. |
| 15–35 s | Choose **Simulated Mismatch**. Expand **Preview Redacted Output**, switch to Markdown and click **Copy GitHub Issue**. Record this run too. | The final B becomes X. **MEMO_MISMATCH** appears even though the URI parses. The clipboard contains the redacted issue. Nothing is posted. |
| 35–50 s | Open **Matrix**. Download the Markdown table or JSON. | Both rows show build, source, verdict, reason and available height. A reload clears the session. |
| 50–75 s | In **ZIP-321 Inspector**, choose **Multiple recipients**, then try checksum, 513-byte memo and padding cases. | The two-recipient example is valid ZIP-321 and blocked by lab policy. The malformed inputs show distinct errors. Inspection never launches a wallet. |
| 75–90 s | Return to **Workbench → Demo Pass**. Drop [the simulated observation](fixtures/observation.simulated.json) on **Import Observation JSON** twice. | The first import reproduces the mismatch. The second yields **DUPLICATE**. |

![Simulated comparison showing the altered memo and report controls](screenshots/v2-mismatch.png)

[Simulated match](screenshots/v2-match.png) · [Read-only inspector](screenshots/v2-inspector.png)

## What the lab checks

- **Request.** The [ZIP-321 parser](src/zip321.ts) uses integer zatoshi throughout. [WASM validation](src/address.ts) checks the Unified Address and compares its normalized encoding to the re-encoded Orchard receiver. The workbench requires one Testnet recipient, a positive amount and a printable ASCII code. The inspector shows protocol validity separately from these rules. Custom assets remain unsupported.
- **Observation.** Enter wallet B's display manually or use the [watcher](scripts/LOCAL-WATCHER.md). Schema v1 expects TESTNET, source, status, walletBuild and schemaVersion 1. Supply the amount as an unsigned zatoshi string. Text uses `memoText` and `WALLET_TEXT`. Bytes use unpadded `memoBase64url` and `RAW_BYTES`.
- **Verdict.** Compare the exact amount and memo bytes without trimming or Unicode normalization. The diff marks additions, deletions and invisible characters. Missing evidence, an explicitly empty manual memo, duplicate rows, unconfirmed outputs and regressed confirmations have distinct handling.
- **Report.** Preview JSON or Markdown before export. A fresh salt is used per JSON download. Matrix rows and GitHub issues omit fingerprints. Free-form build labels are withheld.

## NU8 Testnet and wallet evidence

[ZIP 280](https://zips.z.cash/zip-0280) gives the public Testnet activation height of **4,726,000**. The [Zcash Foundation notice](https://forum.zcashcommunity.com/t/nu8-update/60063) identifies branch **42e13092**. The lab targets [ZIP-316](https://zips.z.cash/zip-0316) Orchard-only receivers and checks [ZIP-321](https://zips.z.cash/zip-0321) payment requests.

The [December 12 ecosystem snapshot](docs/nu8-ecosystem-matrix.md) links to individual Zingo, Zodl and devtool builds and distinguishes published software from tested behavior. The planned CLI is [zcash-devtool 8e760fe8](https://github.com/zcash/zcash-devtool/tree/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce). Its [NU8 integration](https://github.com/zcash/zcash-devtool/pull/282) and the dated server checks do not establish shielded memo delivery.

| Source | What it means |
| --- | --- |
| SIMULATED | Manufactured data for repeatable tests. |
| MANUAL_WALLET | A person transcribed the wallet display. |
| LOCAL_WATCHER | An observation derived from wallet B's local CLI output. |
| RECORDED_TESTNET | Redacted replay of a previously checked Testnet observation. |

### Live evidence checklist

Fill these fields only from the actual run. If the run is blocked, document the blocker and retain the simulated demo. Do not publish private files, a full txid, a raw URI or a live QR here.

| Evidence | Status |
| --- | --- |
| Handoff method, distinguishing URI import, QR scan and manual entry | [FILL_AFTER_LIVE_NU8_RUN] |
| Wallet A and B builds, platform and observation source | [FILL_AFTER_LIVE_NU8_RUN] |
| UTC time, endpoint, network and branch | [FILL_AFTER_LIVE_NU8_RUN] |
| Inclusion check, mined block and confirmations at observation, if available | [FILL_AFTER_LIVE_NU8_RUN] |
| Redacted wallet B screenshot, comparison and report links | [FILL_AFTER_LIVE_NU8_RUN] |
| Verdict, limitations or blocker | [FILL_AFTER_LIVE_NU8_RUN] |

### Run and promote

#### WSL2 setup

1. In Linux x64 under WSL2, install Node 24 and the pinned Linux x64 `zcash-devtool` build. Run `node scripts/check-nu8.mjs` from the project root to check the public Testnet endpoints using curl with HTTP/2. Pick one that reports `test`, branch `42e13092` and a height of at least 4,726,000. A server tip alone cannot establish wallet sync or inclusion. [Build and endpoint details](docs/nu8-ecosystem-matrix.md)
2. Create a private directory outside the checkout in the WSL filesystem. Set `RUN` to that absolute path, `D` to the devtool executable, `BUILD` to `zcash-devtool@8e760fe8` for the pinned build, `B` to the absolute path of the recipient wallet directory, and `S` to the checked server's `host:port`. Set up separate Testnet wallets A and B under `RUN` using `wallet init -n test`. Fund A with TAZ and use `wallet generate-address --pool orchard` for B. [Pinned CLI commands](docs/watcher-nu8-audit.md)
3. In **New Live Test**, verify B's freshly generated address against the wallet and generate a unique test code. Copy the URI and review the recipient, amount and fee in wallet A before confirming payment. The app never signs or broadcasts.
4. Once the payment is mined, expand **Observation → Local watcher command** and run it from the project root in the same WSL shell. The CLI runs get-info, sync, enhance and list-tx. Import `$RUN/observation.json` and verify the selected output against wallet B. [Watcher options](scripts/LOCAL-WATCHER.md)

After verifying the live result, run the following commands from the project root in the same WSL shell.

```sh
npm run promote-live -- "$RUN/observation.json"
npm run build
npm run preview
```

The watcher saves the original expected amount and code separately from the observation. The [promotion script](scripts/promote-live-fixture.mjs) accepts one confirmed, consistent watcher candidate. For an older watcher file lacking criteria, pass a second private JSON file containing the original `amountZatoshi` string and `memoText`. Never reconstruct the expected values from the receipt.

Promotion writes only a redacted `fixtures/recorded-testnet.json`. Rebuilding makes **Recorded Testnet** the primary preset. Review metadata before committing. Removing the fixture and rebuilding restores the simulated default.

**CSV limitation.** The [pinned formatter](https://github.com/zcash/zcash-devtool/blob/8e760fe8bdf0783dbb9d681a2bcd2041dd4e93ce/src/commands/wallet/list_tx.rs#L297-L305) prints a blank cell for multiple memo states. With normal matching, a blank cell cannot match the generated code. In opt-in amount-only mode a unique blank candidate yields `CSV_MEMO_UNAVAILABLE` with no observed memo fields. Dated rows require rechecking, undated rows stay pending. Neither can be promoted. CSV provides display text, no per-output txid, height or confirmation count.

## Threat model

- **Protected data.** Full addresses, URI/QR, full txid, amounts, memo contents and arbitrary notes are excluded from the default exports. Keep unrelated payments out of the test wallet. Treat the original QR and observation as sensitive.
- **Controls.** The browser uses local WASM and QR generation, session memory, a 32 KiB file limit and a heuristic guard for key patterns and seed-like word sequences. No browser RPC, analytics, third-party assets or persistent app storage. The guard can miss unusual encodings or flag ordinary prose. Never enter secrets.
- **Trust boundaries.** The watcher and server checker run separately and can contact network services. Wallet endpoints may see connection metadata. Shell history, OS clipboard, downloaded files, screenshots, extensions and compromised devices remain outside the page's control. Reports may still identify a build or block.
- **Evidence limits.** Provenance is self-reported. A match cannot authenticate a wallet, prove ownership or guarantee finality. Explorers can corroborate inclusion without revealing the decrypted memo. Multiline CSV can be ambiguous. Use isolated accounts and recheck uncertain results.

Serve only `dist/` for static hosting. Apply `dist/_headers` as HTTP headers and serve WASM as application/wasm. Local dev and preview already set CSP, no-referrer, nosniff and no-store.

## Verification

| Command | v2.1 result on Windows |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm test` | 161 Vitest tests passed, 0 skipped |
| `npm run test:e2e` | 19 Playwright tests passed, 0 skipped |
| `node --test scripts/local-watcher.test.mjs` | 7 original audit checks passed separately, 0 skipped |

Install the Chromium shell with `npx playwright install chromium --only-shell` if needed. The suite covers 320, 375 and 1440 px widths, local WASM, keyboard focus, drag-and-drop, redaction, downloads and clipboard. No external browser requests were observed. Wallet tests use synthetic CSV and mock executables. The separate audit checks overlap the Vitest suite.

## Advance work, AI and attribution

- **Pre-event development.** We worked on Memo Relay Lab on December 12–13, 2026. Our first version included the request and observation comparison, the ZIP-321 parser, the watcher and tests. We then added the inspector, compatibility matrix, report previews, memo diffs, import checks and recorded replay workflow. We integrated the NU8 watcher findings and polished the demo before the event.
- **AI assistance.** We used OpenAI Codex and LLM tooling to help scaffold code, generate tests, cross-check sources and draft documentation. Codex also assisted with browser verification and release packaging.
- **Verification status.** Live NU8 Testnet verification is pending. The cases included here use simulated observations and mock wallet output.
- **Attribution.** Kris Nuttycombe and Daira-Emma Hopwood authored ZIP-321, with credit to Francisco Gindre. The pinned specification is MIT-licensed. Nozy’s readiness notes supplied the public decoder fixture. The 23 vectors are reproducible with `node scripts/extract-zip321-fixtures.mjs`. Runtime dependencies include React and React DOM 19.3.1 and qrcode 1.5.4 (MIT), plus @elemental-zcash/zaddr_wasm_parser 0.2.0 (MIT or Apache-2.0). [Pinned specification](fixtures/upstream/zip-0321.rst) · [Nozy’s notes](https://github.com/LEONINE-DAO/Nozy-wallet/blob/master/docs/reference/IRONWOOD_WALLET_READINESS.md) · [Vectors](fixtures/zip321.json) · [Dependency lockfile](package-lock.json)
