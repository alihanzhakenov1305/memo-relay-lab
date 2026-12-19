# Differential ZIP-321 & ZIP-302 Parser Audit Harness

Self-contained harness reproducing the 46-URI × 5-implementation comparison documented in [`docs/findings.md`](../../docs/findings.md). Root `package.json` runtime dependencies are untouched.

## Layout

- `vectors.json` — All 46 URIs (13 official ZIP-321, 10 derived, 9 Stress Pack, 14 adversarial in 10 groups) with expected acceptance and `F-01`–`F-10` tags.
- `package.json` / `package-lock.json` — Isolated npm pins for `zcash-zip321@0.1.1` and `@z-labs/zip321@0.1.1`.
- `vendor/shielded-zec-checkout/` — Dependency-free `src/zip321.js` vendored verbatim from commit `887c6fb2441801351d3709fdcc6206e2fac9a06d` (MIT; see `LICENSE` and `SOURCE.md`).
- `rust-harness/` — Isolated Cargo crate (`Cargo.toml`, `Cargo.lock`, `src/main.rs`) pinning `zip321 = "0.11.0"` and `zcash_protocol = "0.12.1"`.
- `results.json` — Committed full per-case matrix (46 vectors × 5 implementations).
- `run.mjs` — Executes the live `memo-relay-lab` parser, the 3 pinned JS parsers, and `rust-zip321 0.11.0`, verifies `F-01`–`F-10`, confirms current `memo-relay-lab` achieves `46 / 46` (with `F-10` resolved vs the historical `2.2.0` `45 / 46` baseline), and fails non-zero on any drift from `results.json`.

## Reproduce

From the repository root:

```sh
npm ci
npm --prefix audit/zip321-diff ci
npm run audit:zip321
```

Without a Rust toolchain (uses the committed `rust-zip321` column from `results.json`):

```sh
npm run audit:zip321 -- --js-only
```

Note: `npm run audit:zip321` is standalone and is **not** part of `npm run verify` or CI.
