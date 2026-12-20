# ZIP-321 reference parser

This Rust crate wraps `zip321 0.11.0` with the same protocol and address versions as the [native audit](../../audit/zip321-diff/rust-harness/). It contains URI parsing, address checks and memo decoding only. The generated web bindings and binary in `pkg/` work in both Node and Vite.

```js
import init, { parse_zip321 } from './pkg/zip321_oracle.js';
await init();
const result = JSON.parse(parse_zip321(uri, 'testnet'));
```

Use `initSync({ module: bytes })` in Node, as in [parsers.mjs](../../audit/zip321-diff/parsers.mjs). The second argument is `'testnet'` or `'mainnet'`. The wrapper checks every decoded address against that network after `TransactionRequest::from_uri` succeeds.

- The JSON string contains `accepted`, `errorKind`, `error` and an ordered `payments` array. Rejections have no partial payments. Rust collapses many syntax failures to `ParseError`. Diagnostics can include user input and should stay local.
- Each payment contains its numeric `index`, canonical `address` and `amountZatoshi` as an exact decimal integer string. Unspecified amounts are null.
- `memoEncoded` is the received Base64URL value. `memoHex` preserves explicit zero bytes before protocol padding. `utf8Valid` checks that byte sequence. `zip302Kind` and `displayText` follow Rust's padded memo classification. An absent memo has null fields, while an explicit empty memo has empty strings for its bytes.

## Rebuild from the repository root

The checked-in build used Rust 1.100.1, the locked Cargo dependencies and wasm-bindgen CLI 0.2.130. Run these commands in a POSIX shell with Cargo on PATH.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
sh wasm/zip321-oracle/build.sh
npm run audit:zip321
npm run test:zip321
npm run conformance:zip321
```

Vite resolves the generated module-relative URL, fingerprints the binary and serves it from the configured base path. The Inspector's network choice affects only the reference check. No URI is sent to a server.
