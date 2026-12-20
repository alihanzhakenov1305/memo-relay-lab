# ZIP-321 and ZIP-302 differential audit

Use Node 24 or newer at the repository root.

```sh
npm ci
npm --prefix audit/zip321-diff ci
npm run audit:zip321
npm run test:zip321
npm run conformance:zip321
```

All three commands use the shipped [Rust WASM module](../../wasm/zip321-oracle/) without Cargo, WSL or network access at runtime. The browser's ZIP-321 Inspector loads the same binary from the Vite build. The audit packages remain isolated from the browser and from the root verification pipeline.

## Fixed vectors

[run.mjs](run.mjs) compares every indexed payment in [46 vectors](vectors.json) to [results.json](results.json), including the historical native Rust column. It checks F-01 through F-10, the two payments in O02 and the Lab's 46/46 agreement. The optional `-- --js-only` flag explicitly reuses cached Rust results for this command only.

[parsers.mjs](parsers.mjs) shares the live Lab adapters, `zcash-zip321@0.1.1`, `@z-labs/zip321@0.1.1` and [vendored Checkout](vendor/shielded-zec-checkout/SOURCE.md) at `887c6fb`. The native [rust-harness](rust-harness/) remains available for historical reproduction. Only the fixed-vector comparison trims trailing zero bytes in the Rust column to match its original schema.

## Generated comparisons

[generate.mjs](generate.mjs) uses xorshift32 with default seed `0x3210302`. Each round combines specific mutations with seeded byte payloads, decimal strings, recipient placement, sparse indices, extra payments and parameter permutations. A set enforces 10,000 distinct Testnet URIs. The first round includes simple representatives of each rule.

[conformance.mjs](conformance.mjs) independently checks Rust's JSON fields against the input, then compares acceptance, exceptions, payment indices, normalized addresses, integer amounts, raw and padded memo bytes, display text and explicit classifications where available. The comparison preserves missing versus empty memos. The runner groups observations by cause and records each parser, mutation and differing field. It tries the simplest structured input, removes redundant query pairs and retests each reduction live. Reductions preserve the targeted feature, such as a matching recipient for a padded index. They are local minima within those transformations.

The runner regenerates and replays the entire corpus and checks a digest for each URI and its five outputs. The default seed also checks [conformance.json](conformance.json) for drift in counts, reduced cases and the aggregate digest. Known differences are expected. A successful run verifies reproducibility. See [findings](../../docs/findings.md) for the distinction between reference behavior and specification requirements.

- Explore a different seed with `npm run conformance:zip321 -- --seed=42`. This checks repeatability without comparing to the default snapshot.
- After reviewing intentional changes, refresh the default snapshot with `npm run conformance:zip321 -- --write-results`.
- [regression.test.mjs](regression.test.mjs) pins individual results, including network mismatches and exact memo and amount values.

The `labDifferences` section counts each differing Lab URI once. The runner checks its actual rejection or classification, then changes the triggering feature and requires Lab and Rust to agree on the control. A new unreviewed Lab difference fails the run, including when refreshing the snapshot.

## Optional native cross-check

The [three Rust tests](rust-harness/tests/query_semantics.rs) call `TransactionRequest::from_uri` directly for F-15–F-17. They inspect the decoded label and extension parameters outside the WASM JSON contract. Only this optional command requires Cargo.

```sh
cargo test --locked --manifest-path audit/zip321-diff/rust-harness/Cargo.toml --test query_semantics
```
