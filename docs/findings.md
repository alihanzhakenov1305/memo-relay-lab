# Differential ZIP-321 & ZIP-302 Parser Audit

**Current results.** Lab agrees with Rust on all 46 fixed vectors. The [eight-parser audit](#6-eight-parser-ecosystem-audit) covers 10,000 generated URIs and F-18 through F-22. The [931 Lab differences](#why-lab-differs-on-931-uris) are unchanged. Sections 1–3 preserve the original baseline.

**Historical baseline.** Memo Relay Lab agreed with Rust on 45 of 46 URIs. The lab rejected one valid uppercase Testnet Unified Address (F-10). On all 22 URIs both accepted, padded memo bytes and decoded text matched.

**Other differences.** `zcash-zip321` matched Rust on acceptance and text. Checkout rejected an arbitrary-data memo that `@z-labs/zip321` decoded as `U+FFFD` (F-06–F-07). `@z-labs/zip321` accepted 17 additional URIs (F-01–F-05). Both Checkout and `@z-labs/zip321` dropped a leading BOM and retained trailing NULs in text (F-08–F-09).

This client-side comparison uses public fixtures and synthetic inputs. Wallet rendering and on-chain delivery are outside scope.

## 1. Scope & Environment

- **Run** — 2026-12-19 UTC, Windows NT 10.0.26300 x64, Node.js 24.13.1, WSL2 with `rustc 1.100.1 (20ddd0171 2026-11-25)`.
- **Corpus** — 13 official examples (`O01`–`O13`), 10 derived cases (`D01`–`D10`), 9 [Stress Pack](../src/stress.ts) cases and 14 adversarial URIs in 10 groups.
- **Provenance** — All 23 [fixture URIs](../fixtures/zip321.json) match the run. All 13 official examples match the [pinned ZIP-321](../fixtures/upstream/zip-0321.rst) after joining wrapped lines. SHA-256 prefixes are `ab554846a9aab630` (JSON) and `0b45f783fadd9b16` (RST).

| Parser | Version or commit | Entry points |
| --- | --- | --- |
| `rust-zip321` (Rust) | `zip321 0.11.0`, `zcash_protocol 0.12.1`, `zcash_address 0.15.1` | `TransactionRequest::from_uri`, `Memo::try_from` |
| `zcash-zip321` | `0.1.1` | `parsePaymentRequest` (default address checks), `memoText` |
| `memo-relay-lab` (Lab) | `2.2.0` at `72d6da9425ac2c5aae912ce3c7075a16d7501580` | [`parseZip321`](../src/zip321.ts), [`classifyMemo`](../src/zip302.ts), bundled WASM validator |
| `shielded-zec-checkout` (Checkout) | `887c6fb2441801351d3709fdcc6206e2fac9a06d` | `parsePaymentURI` |
| `@z-labs/zip321` | `0.1.1` | `parsePaymentUri` |

## 2. Cross-Parser Compatibility Matrix

The first five numeric columns show **accepted / rejected**. Agreement includes shared rejections. Rust's `from_uri` determines acceptance. Its separate `Memo::try_from` result supplies the text baseline. **Text differences** count URIs with any differing payment string (including absent text) among jointly accepted URIs.

| Parser | Total (46) | Official (13) | Derived (10) | Stress (9) | Adversarial (14) | Agreement vs Rust | Acceptance differences | Text differences / both accepted |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `rust-zip321 0.11.0` | 23 / 23 | 2 / 11 | 3 / 7 | 9 / 0 | 9 / 5 | 46 / 46 | 0 | 0 / 23 |
| `zcash-zip321@0.1.1` | 23 / 23 | 2 / 11 | 3 / 7 | 9 / 0 | 9 / 5 | 46 / 46 | 0 | 0 / 23 |
| `memo-relay-lab@2.2.0` | 22 / 24 | 2 / 11 | 3 / 7 | 9 / 0 | 8 / 6 | 45 / 46 | 1 (F-10) | 0 / 22 |
| `shielded-zec-checkout@887c6fb` | 22 / 24 | 2 / 11 | 3 / 7 | 9 / 0 | 8 / 6 | 45 / 46 | 1 (F-06) | 2 / 22 |
| `@z-labs/zip321@0.1.1` | 40 / 6 | 11 / 2 | 8 / 2 | 9 / 0 | 12 / 2 | 29 / 46 | 17 (F-01–F-05) | 3 / 23 |

**All five parsers** preserved bytes and text for the nine stress cases, 511- and 512-byte memos, distinct NFC/NFD forms and CRLF. All rejected duplicate parameters (`O07`, `O08`, `D10`, `EDGE-DUP-AMT`) and nine fractional digits (`D04`, `EDGE-OVER-PREC-AMT`).

**Comparison detail.** For every URI jointly accepted with Rust, amounts and zero-padded memo fields matched across all payments. The harness recovered bytes from encoded memo strings for Checkout and `@z-labs/zip321`. For `O02`, Lab and Checkout used indices `""` and `"1"`. The others used `0` and `1`. Both recipients matched.

## 3. Numbered Findings

### F-01–F-05 — 17 URIs accepted only by `@z-labs/zip321`

[ZIP-321](https://zips.z.cash/zip-0321) defines the URI grammar, per-payment checks and memo limits. The other four parsers rejected all 17 URIs.

| Finding | Vectors | Rule and observation |
| --- | --- | --- |
| **F-01 · Base64URL padding** | `D09` (`QQ==`), `EDGE-B64-PAD` (`YQ==`) | ZIP-321 forbids `=` padding. The parser catches the decoder error and returns the encoded memo without text (`dist/index.js:143–150`). |
| **F-02 · Oversized memo** | `D07`, `EDGE-LEN-513` | The limit is 512 decoded bytes. Both 684-character inputs decode to 513 bytes of `0x41`. The parser returns 513 `A`s. |
| **F-03 · Required parameters** | `D02`, `O13`, `O03` | The parser stores required fields in `params` without interpreting them (`dist/index.js:156–157`). An unknown `req-future` invalidates `D02`. `O13` must be rejected for the same-index `amount` / `req-asset` conflict alone. It also uses invalid Base64URL (`@`, `!`) and targets Sapling. Custom assets require a UA with an Orchard receiver. See `O03` below. |
| **F-04 · Missing recipients** | `O04`, `O05` | Each payment needs an address at its own index. The parser returns two payments for `O04` (index 0 lacks an address) and three for `O05` (index 1 lacks an address). |
| **F-04 · URI syntax** | `O06`, `O09`–`O12` | The parser accepts forbidden `.0` indices and `//` paths. It reads `amount=1%30` as 10 ZEC, keeps `%61mount` as an extra key and accepts a path starting with `%74`. ZIP-321 excludes percent escapes in amounts, names and addresses. |
| **F-05 · Addresses and memos** | `D05`, `D08`, `EDGE-UA-MIXED` | `D05` contains forbidden underscores. `D08` attaches a memo to a transparent recipient, invalidating the URI. Mixed case fails ZIP-316 (F-10). ZIP-321 recommends address validation (**SHOULD**) and requires its URI grammar. |

#### F-03 detail — Why four parsers rejected `O03`

The 535-character URI in [`official[2].uri`](../fixtures/zip321.json#L25-L32) joins [ZIP-321 lines 347–350](../fixtures/upstream/zip-0321.rst#L347-L350). It pairs `address` with `req-asset` and `address.1` with `req-asset.1`. Neither payment has an `amount` parameter.

The specification lists this example as valid. Independent checks found that both addresses fail the Bech32m checksum. `req-asset` has 100 characters (75 bytes). `req-asset.1` has 99 and yields only 74 bytes under permissive Base64URL decoding. The example describes 75 bytes (1 version + 8 amount + 66 asset ID). Acceptance alone cannot establish custom-asset support.

| Parser | Result on the original URI |
| --- | --- |
| Lab | `UNSUPPORTED_ASSET` before address validation. |
| `zcash-zip321` | `INVALID_ADDRESS` on the first address. |
| Checkout | `ADDRESS_INVALID` on the first address. |
| Rust | Query `ParseError` (`Eof`) with input still starting at `address=`. The same error occurs with just the first address. With the valid fixture UA and the first asset alone, the error moves to `&req-asset=`. |
| `@z-labs/zip321` | Two payments, each with an opaque `req-asset` value and no ZEC amount. |

### F-06 and F-07 — Arbitrary data (`EDGE-NON-UTF8`)

`memo=_w` carries one byte, `ff`. ZIP-321 permits it for this shielded recipient. After zero-filling, [ZIP-302](https://zips.z.cash/zip-0302) treats `0xFF` as an arbitrary-data marker with 511 unconstrained bytes. Readers should make no further assumptions about the format.

- **F-06 · URI rejection.** Checkout applies fatal UTF-8 decoding to `ff` (`src/zip321.js:403`) and returns `MEMO_INVALID_UTF8`. The other four accept.
- **F-07 · Text substitution.** `@z-labs/zip321` retains `_w`, but its nonfatal `TextDecoder` returns `U+FFFD` (`dist/index.js:146`). Rust, Lab and `zcash-zip321` return no text. Rust and Lab classify the field as `ARBITRARY`.

### F-08 — Leading BOM (`EDGE-BOM`)

All five preserve the four bytes of `memo=77u_QQ` (`efbbbf41`). **This is a text decoding difference.**

- **Standard.** ZIP-302 requires UTF-8 decoding for this field and gives no BOM-specific display rule. [RFC 3629 §6](https://datatracker.ietf.org/doc/html/rfc3629#section-6) allows initial `U+FEFF` to be text or a signature. It advises against stripping a signature without good reason and allows ignoring it for display.
- **Rust, Lab and `zcash-zip321`** return `[U+FEFF, U+0041]`. `zcash_protocol` uses `str::from_utf8` on the trimmed slice. Both JS decoders set `ignoreBOM: true`.
- **Checkout and `@z-labs/zip321`** return `"A"` (`[U+0041]`). The [WHATWG TextDecoder](https://encoding.spec.whatwg.org/#interface-textdecoder) default (`ignoreBOM: false`) consumes a leading BOM. All five retain the embedded `U+FEFF` in `STRESS-zero-width`.

### F-09 — Trailing NULs (`EDGE-TRAIL-NUL`)

**Bytes.** `memo=QQAA` decodes to `41 00 00` (3 bytes). ZIP-321 adds 509 zeros, yielding `41` followed by 511 zeros. All four JS results retain `QQAA` (`410000`). Rust stores 512 bytes in `MemoBytes`, exposes `41` (1 byte) via `as_slice()` and re-encodes it as `QQ`.

**Text.** For a first byte ≤ `0xF4`, ZIP-302 readers **MUST** remove all trailing zeros before UTF-8 decoding, including the two supplied in the URI. Rust, Lab and `zcash-zip321` return `"A"` (`[U+0041]`). Checkout and `@z-labs/zip321` return `"A\u0000\u0000"` (`[U+0041, U+0000, U+0000]`).

### F-10 — Lab rejects an uppercase Testnet UA (`EDGE-UA-UPPER`)

**Rule.** [BIP-350](https://bips.dev/350/) changes the Bech32 checksum. [ZIP-316](https://zips.z.cash/zip-0316) uses Bech32m with [ZIP-173](https://zips.z.cash/zip-0173) case rules and lifts the 90-character limit. Encoders emit lowercase. Decoders treat all-uppercase input as lowercase, including the human-readable part, and must reject mixed case.

**Observed.** In `@elemental-zcash/zaddr_wasm_parser@0.2.0`, `is_valid_zcash_address()` returned `true` for the lowercase fixture and `false` for its uppercase and mixed-case forms. Lab reports `INVALID_ADDRESS` for both. Rust accepts uppercase and returns lowercase. The other three JS parsers accept and retain uppercase. Only `@z-labs/zip321` accepts mixed case.

**Scope.** During the baseline audit at `72d6da9425ac2c5aae912ce3c7075a16d7501580` (`memo-relay-lab@2.2.0`), `src/`, dependencies and tests remained frozen, so the 45 / 46 matrix above records that baseline behavior faithfully.

**Resolution (resolved in current main, post-2.2.0).** Fixed in [`src/address.ts`](../src/address.ts): all-uppercase Unified Addresses (`U1...`, `UTEST1...`) are now lowercased before decoding with `@elemental-zcash/zaddr_wasm_parser` and verified to decode to `type === 'unified'`, while mixed-case Bech32m UAs remain strictly rejected and Base58 transparent/Sprout addresses (`t1`, `t3`, `tm`, `t2`, `zc`, `zt`) preserve strict case-sensitivity. Covered by unit tests in [`src/address.unit.test.ts`](../src/address.unit.test.ts).

## 4. Reproducibility

A self-contained harness is checked in under [`audit/zip321-diff/`](../audit/zip321-diff/) (root `package.json` runtime dependencies are untouched), with the full 46-URI × 8-implementation output committed in [`audit/zip321-diff/results.json`](../audit/zip321-diff/results.json):

```sh
npm ci
npm --prefix audit/zip321-diff ci --ignore-scripts
npm run audit:zip321
npm run test:zip321
npm run conformance:zip321
```

Our [`zip321_oracle` WASM build](../wasm/zip321-oracle/) reproduced byte-for-byte in two clean directories. [check-paths.py](../wasm/zip321-oracle/check-paths.py) found **0 host paths** in `zip321_oracle_bg.wasm`. Both results apply only to that binary. The third-party `@elemental-zcash/zaddr_wasm_parser` npm package supplies its own upstream WASM for address validation.

The default audit uses [live Rust WASM](../wasm/zip321-oracle/) with no Cargo dependency at runtime. To explicitly use cached Rust output, run `npm run audit:zip321 -- --js-only` (compares the 7 JS parsers live against the committed `rust-zip321` column). The runner compares **every payment by index** (including multi-recipient vector `O02`, payment index `1`), verifies that live `memo-relay-lab` achieves `46 / 46` agreement with `rust-zip321 0.11.0` (with `F-10` resolved vs the historical `2.2.0` `45 / 46` baseline), and confirms `F-01`–`F-09` match `results.json` case-for-case.

- **Vectors:** [`audit/zip321-diff/vectors.json`](../audit/zip321-diff/vectors.json) (13 official, 10 derived, 9 Stress Pack, 14 adversarial in 10 groups = 46 URIs).
- **Isolated JS pins:** [`audit/zip321-diff/package.json`](../audit/zip321-diff/package.json) + `package-lock.json` (`zcash-zip321@0.1.1`, `@z-labs/zip321@0.1.1` and the [three single-payment SDKs](#6-eight-parser-ecosystem-audit)), plus vendored dependency-free `shielded-zec-checkout@887c6fb` under [`audit/zip321-diff/vendor/shielded-zec-checkout/`](../audit/zip321-diff/vendor/shielded-zec-checkout/).
- **Isolated Rust harness:** [`audit/zip321-diff/rust-harness/`](../audit/zip321-diff/rust-harness/) (`Cargo.toml`, `Cargo.lock`, `src/main.rs`) pinning `zip321 = "0.11.0"` and `zcash_protocol = "0.12.1"`.

For reference, the historical manual reconstruction steps were:

1. **Install the JS comparisons.**
   ```sh
   npm install --save-exact zcash-zip321@0.1.1 @z-labs/zip321@0.1.1
   git clone https://github.com/Mgarpy/shielded-zec-checkout.git
   git -C shielded-zec-checkout checkout 887c6fb2441801351d3709fdcc6206e2fac9a06d
   ```

2. **Prepare the Rust runner.** Use the versions in §1. For each `{id, uri}`, capture `from_uri` success or error. For each memo, record `as_array()`, `as_slice()`, `memo_to_base64()` and `Memo::try_from` separately.

3. **Build the inputs.** Use `U = addresses.U` from the JSON fixture, the public Orchard-only Testnet UA.

    - Load all 23 URIs from `fixtures/zip321.json` (`official` + `derived`) verbatim.
    - Encode the nine `STRESS_CASES` memos as unpadded Base64URL of UTF-8. Use `zcash:<U>?amount=0.0001&memo=<value>`.
    - Add 14 edge cases using the same template. For the two amount cases replace the whole query.

   | Edge cases | Input |
   | --- | --- |
   | `EDGE-BOM`, `EDGE-B64-PAD`, `EDGE-NON-UTF8`, `EDGE-TRAIL-NUL` | `77u_QQ`, `YQ==`, `_w`, `QQAA` respectively |
   | `EDGE-LEN-511`, `EDGE-LEN-512`, `EDGE-LEN-513` | `Buffer.alloc(n, 0x41).toString('base64url')` for each length |
   | `EDGE-NFC`, `EDGE-NFD`, `EDGE-CRLF` | `w6k` (`c3a9`), `ZcyB` (`65cc81`), `QQ0KQg` (`410d0a42`) |
   | `EDGE-UA-UPPER`, `EDGE-UA-MIXED` | `QQ` with all of `U` uppercased, then only its first five letters uppercased |
   | `EDGE-DUP-AMT`, `EDGE-OVER-PREC-AMT` | `amount=0.1&amount=0.2`, `amount=0.000000001` |

4. **Run all five entry points** and join by case ID. Compare each payment's address, zatoshi amount, padded memo field and text code points separately. Count each URI once per metric.

### Quick check with Node.js 24

From the isolated directory, export `LAB` as the path to the Lab checkout root. This checks F-01 and F-06–F-09 without the Rust runner.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { parsePaymentUri } from '@z-labs/zip321'
import checkout from './shielded-zec-checkout/src/zip321.js'
const { addresses: { U } } = JSON.parse(readFileSync(process.env.LAB + '/fixtures/zip321.json', 'utf8'))
for (const m of ['YQ==', '_w', '77u_QQ', 'QQAA']) {
  const uri = 'zcash:' + U + '?amount=0.0001&memo=' + m
  const points = s => s == null ? null : Array.from(s, c => c.codePointAt(0).toString(16))
  console.log(m, '@z-labs', points(parsePaymentUri(uri).payments[0].memoText))
  try { console.log(m, 'Checkout', points(checkout.parsePaymentURI(uri).payments[0].memo)) }
  catch (e) { console.log(m, 'Checkout', e.code) }
}
JS
```

## 5. Live WASM conformance follow-up

The original five-parser run at `fff36fc` used `zip321 0.11.0` compiled for `wasm32-unknown-unknown`. All 10,000 distinct Testnet URIs and their five live parser outputs reproduced exactly on a second pass. The comparison found 5,688 URIs with at least one difference. The [runner](../audit/zip321-diff/conformance.mjs) reduced these to 49 parser-specific examples across 20 causes, including previously known behavior. The corpus deliberately overrepresents edge cases. These counts say nothing about frequency in wallet traffic.

| Parser | URIs differing from Rust on any measured field |
| --- | ---: |
| Lab | 931 |
| `zcash-zip321` | 732 |
| Checkout | 2,127 |
| `@z-labs/zip321` | 5,287 |

Use the [public fixtures](../fixtures/zip321.json) for `S` (Sapling) and `T` (transparent). Substitute the address strings literally. The [regression tests](../audit/zip321-diff/regression.test.mjs) include executable reproductions. The [ZIP-321 grammar and semantics](https://zips.z.cash/zip-0321#uri-syntax) determine which behaviors conflict with the specification. The Rust library supplies a comparison point and has its own limitations.

### Why Lab differs on 931 URIs

**732 acceptance differences and 199 classification-only differences.** Each URI appears in one row. The review found no unintended Lab behavior in these cases. On jointly accepted requests, the two parsers agreed on all measured indices, normalized addresses, amounts, raw and padded memo bytes and display text.

| Category | URIs | Lab | Rust `zip321 0.11.0` | Control that restores agreement |
| --- | ---: | --- | --- | --- |
| F-15 · malformed percent escape | 199 | Rejects with `INVALID_QUERY_ENCODING` | Accepts | Encode the literal percent as `%25` |
| F-16 · optional key without value | 200 | Accepts | Rejects | Change `x` to `x=` |
| F-16 · empty query components | 132 | Accepts | Rejects | Remove the empty components |
| F-17 · mixed-case amount key | 201 | Blocks with `AMBIGUOUS_PARAMETER_CASE` | Accepts with the payment amount unset | Change `Amount` to `amount` |
| ZIP-302 · leading `0xF5` | 199 | `PRIVATE_USE` | `Memo::Future` reported as `RESERVED` | Change just the marker to `0xF7` |
| **Total** | **931** | | | |

For each differing URI, the [runner](../audit/zip321-diff/conformance.mjs) checks the observed error or field difference and reparses the control with both implementations. Unexpected Lab differences fail the run. The [snapshot](../audit/zip321-diff/conformance.json) records the counts under `labDifferences`. The controls are additional checks outside the 10,000 inputs.

The [ZIP-302 reader rules](https://zips.z.cash/zip-0302#specification) distinguish `0xF5`, historically used by private agreement, from future formats. Lab's [legacy label](../src/zip302.ts) identifies the marker without interpreting its content. Both implementations preserve the bytes and return no display text. Neither the label nor the classification implies that the memo actually contains private data.

### F-11 through F-14 · Amount, index and encoding findings

| ID | Reduced input | Affected implementation and cause | Observed effect |
| --- | --- | --- | --- |
| F-11 | `zcash:S?amount=21000001` | `@z-labs/zip321` checks decimal syntax without enforcing the [maximum ZEC amount](https://zips.z.cash/zip-0321#zec-transfer-amount). | Also accepts `21000000.00000001`, one zatoshi over the limit. The conversion itself is exact. |
| F-12 | `zcash:?amount.01=1&address.1=T` | `@z-labs/zip321` accepts a zero-prefixed suffix, then converts it to a number. | Associates an invalid `.01` amount with recipient 1. It also interprets `amount.0` as unsuffixed. |
| F-13 | `zcash:S?amount=%31` or `zcash:S?memo=%51Q` | `@z-labs/zip321` calls `decodeURIComponent` on every value before checking its type. | Accepts 100,000,000 zatoshi or memo byte `41`. Percent escapes are permitted in descriptive fields but excluded from these two productions. |
| F-14 | `zcash:S?memo=+w`, `memo=/w` or `memo=A` | `@z-labs/zip321` catches Base64URL decoder failures and keeps the request. | Accepts standard alphabet symbols or an impossible one-character encoding. This extends F-01 beyond padding. |

### F-15 through F-17 · Grammar and implementation evidence

Checked against the [pinned grammar](../fixtures/upstream/zip-0321.rst#L92-L131), [published ZIP-321 syntax](https://zips.z.cash/zip-0321#uri-syntax) and [forward compatibility rules](https://zips.z.cash/zip-0321#forward-compatibility). The [Node tests](../audit/zip321-diff/regression.test.mjs) exercise the distributed WASM and four JS implementations. The [native Rust tests](../audit/zip321-diff/rust-harness/tests/query_semantics.rs) also inspect `label()` and `other_params()`, which the WASM JSON omits.

#### F-15 · Invalid syntax accepted

`zcash:S?label=%` cannot satisfy the grammar. A label value is a sequence of `qchar` values. The only route for a percent sign is `pct-encoded`, which requires two following hexadecimal digits under [RFC 3986 §2.1](https://www.rfc-editor.org/rfc/rfc3986#section-2.1). The generic parameter production uses the same value grammar. ZIP-321 explicitly forbids accepting unparseable syntax.

Rust permits a bare percent in its query scanner and leaves an incomplete escape literal. The native test shows that `label=%` and `label=%25` both produce the label `%`. Lab, Checkout and `zcash-zip321` reject the malformed form. `@z-labs/zip321` throws a native `URIError` in all 199 malformed-escape cases. All five accept the escaped control.

#### F-16 · Valid syntax rejected

- **`zcash:S?x`** matches `otherparam`. The entire equals-and-value suffix is optional. ZIP-321 recommends ignoring unrecognized non-required variables. Rust requires `=` for a parsed pair and accepts `?x=`. `@z-labs/zip321` also rejects the bare flag.
- **`zcash:S?&`** matches two empty `zcashparam` components separated by `&`. The whole alternative list in `zcashparam` is optional. The lead address supplies the payment. Rust accepts a lone `?` but rejects `?&`, `?x=&` and `?&x=`. Checkout also rejects `?&`.

These are compatibility restrictions relative to the grammar. ZIP-321's prohibition on accepting malformed input does not itself require accepting every grammatical URI.

#### F-17 · Amount omitted from the payment despite successful parsing

**Interoperability risk with overlapping grammar alternatives.** ZIP-321 contains no prose requiring case-sensitive parameter names. It cites [RFC 5234 §2.3](https://www.rfc-editor.org/rfc/rfc5234#section-2.3), under which quoted US-ASCII literals match case-insensitively. Consequently the key `Amount` matches the literal `"amount"`, and `Amount=1` matches `amountparam`. This rule concerns literal matching. It does not impose case folding on every extension name.

The same input also matches the generic `otherparam` production. The [forward compatibility prose](../fixtures/upstream/zip-0321.rst#L425-L438) requires parsers to understand `amount` and recommends ignoring unknown optional variables. It gives no explicit precedence or case-normalization rule to resolve that overlap. The typed reading supports 1 ZEC. We report the differing payment interpretation without asserting a categorical MUST-level violation.

For `zcash:S?Amount=1`, native Rust preserves `("Amount", "1")` in `other_params()` while `amount()` is `None`. A caller reading only the typed field sees an unspecified amount. Checkout and `@z-labs/zip321` also return an unspecified amount. `zcash-zip321` returns 100,000,000 zatoshi. [Lab deliberately rejects](../src/zip321.ts) this spelling to avoid choosing between conflicting wallet interpretations. All five return 100,000,000 zatoshi for lowercase `amount=1`.

### Additional reference and display differences

- **Transparent zero.** `zcash:T?amount=0` produced `ZeroValuedTransparentOutput` in Rust. Lab previously accepted this input. Lab now rejects an explicit zero for transparent recipients in both parsing and generation. Checkout and `@z-labs/zip321` still accept it. This is a payment constraint enforced by the reference, separate from the decimal grammar. An unspecified amount and a shielded zero remain allowed.
- **Memo display.** With `zcash:S?memo=9g`, Rust returns raw hex `f6`, false UTF-8 status and ZIP-302 `EMPTY`. Checkout requires UTF-8 and rejects the URI. `@z-labs/zip321` displays a replacement character. Similar behavior occurs for `9Q` (private-use marker), `9gE` (reserved) and `wA` (invalid UTF-8). Lab labels `0xF5` as private use where Rust reports a future format. No bytes changed.
- **Unused bits.** Checkout and `@z-labs/zip321` decode both `memo=QR` and `memo=QQ` as hex `41`. Rust accepts only the canonical second spelling. [RFC 4648 §3.5](https://www.rfc-editor.org/rfc/rfc4648#section-3.5) gives decoders discretion over nonzero unused bits.

All five parsers converted `0.1`, `0.29` and `19.99999999` to exactly 10,000,000, 29,000,000 and 1,999,999,999 zatoshi. The suite observed no rounding errors, recipient substitutions or raw memo byte changes in jointly accepted payments.

## 6. Eight-parser ecosystem audit

The [fixed matrix](../audit/zip321-diff/results.json) adds three published, single-payment npm APIs to the original five parsers. All 368 results match their snapshots, including the 230 results from `fff36fc`. The [full comparison table](../README.md#zip-321-verification) counts each URI once per parser. Rust accepted 23 of 46 fixed requests and 4,590 of 10,000 generated requests.

The [seeded report](../audit/zip321-diff/conformance.json) records 9,600 generated URIs with at least one difference. All 10,000 inputs and eight outputs per input replayed identically. Its 34 causes cover 164 parser, rule and field combinations with 46 distinct reduced URIs. Multiple observations may describe one URI. These counts include unsupported payment shapes, text presentation and parser policy. They measure a deliberately adversarial corpus, not rates of wallet errors.

**How to read the SDK results.** The [adapters](../audit/zip321-diff/parsers.mjs) call the public exports below. A return counts as success for the status comparison, even if the address is empty. No wallet, signing flow or separate SDK validation step was exercised. We compare typed fields as returned and keep the original object in `sdkFields`. An absent raw memo API leaves byte preservation unscored.

| Probe | SIWZ `@siwz/core@0.3.0` · `parseZip321` | Cicero `@cicero-zcash/core@0.1.0` · `parseZip321Uri` | `zcashname-sdk@0.19.0` · `parseZip321Uri` |
| --- | --- | --- | --- |
| O02 · two query recipients, 38-byte memo at index 1 | Throws `INVALID_ADDRESS` | Empty address, `123.456`, no second payment or memo, retains `rawUri` | Empty address, `123.456`, no second payment or memo |
| F-06 · `memo=_w` (hex `ff`) | `U+FFFD` text only | `U+FFFD` text and original URI | `U+FFFD` text and `memoRaw="_w"` |
| F-11 · `amount=21000001` and `amount=21000000.00000001` | Returns both literal strings | Returns both literal strings | Returns both literal strings |
| F-17 · `Amount=1` | No typed amount, `unknown.Amount="1"` | No typed amount, retains `rawUri` | Empty amount string |

Rust preserves `ff` as arbitrary data without display text and rejects both amounts above the ceiling. All three new APIs leave the mixed-case amount unspecified, as Rust does. Lowercase `amount=1` yields 100,000,000 zatoshi in all three. The [F-17 ambiguity](#f-17--amount-omitted-from-the-payment-despite-successful-parsing) still applies.

Use the literal [fixture addresses](../fixtures/zip321.json) for `S` (Sapling), `T` (transparent) and `U` (Unified). The [regressions](../audit/zip321-diff/regression.test.mjs) exercise the examples below.

### F-18 · Indexed payments can disappear from a single-payment result

**Scope limit.** O02 has an empty path and identifies both recipients in the query. Rust returns 123.456 and 0.789 ZEC. SIWZ explicitly rejects that input. Cicero and ZcashName return an object without a usable address. Across 1,548 Rust-accepted query-only cases, the same distinction held.

**Silent omission.** For `zcash:S?amount=1&address.1=T&amount.1=2`, Rust returns two indexed payments. Each new SDK returns a usable first address and 1 ZEC with no second typed payment. SIWZ retains the indexed pair in `unknown`. Cicero preserves it only in the original URI. ZcashName omits it from the returned object entirely. A caller using only the typed payment would miss 2 ZEC destined for T. The generated suite counted 2,052 such index differences each for Cicero and ZcashName and 2,007 for SIWZ. A single-payment client should detect [indexed payments](../fixtures/upstream/zip-0321.rst#L141-L169) before using these fields.

### F-19 · Duplicate amounts select opposite values

`zcash:S?amount=1&amount=99` violates [parameter uniqueness per index](../fixtures/upstream/zip-0321.rst#L160-L169). Rust rejects it with `DuplicateParameter`. SIWZ keeps the last amount (99 ZEC), while Cicero and ZcashName keep the first (1 ZEC). Validating only the extracted amount cannot resolve this conflict.

### F-20 · Unrecognized required extension does not stop extraction

[ZIP-321 forward compatibility](../fixtures/upstream/zip-0321.rst#L425-L438) requires rejection of a URI with an unknown required variable. Rust rejects `zcash:S?req-x=1`. All three SDKs return S. SIWZ exposes `req-x` in `unknown`. Cicero retains the input string and ZcashName omits the flag. None of the three calls signals that the request must be rejected.

### F-21 · Amount normalization changes which strings pass

The [amount grammar](../fixtures/upstream/zip-0321.rst#L281-L299) permits leading whole-number zeros and requires one to eight digits after a decimal point when present. SIWZ rejects `zcash:S?amount=01`, which Rust parses as 1 ZEC. SIWZ trims the fraction before checking precision, returning `1` for `1.` and `0.00000001` for `0.000000010`. A literal `+1` also becomes `1` after query decoding and trimming. Rust rejects all three original spellings. Cicero and ZcashName also expose non-decimal input such as `1e-5` verbatim. Check the original spelling before converting to zatoshis.

### F-22 · Lowercasing hides mixed-case addresses

Uppercase just the first letter of `S` or `U` in `zcash:S` or `zcash:U`. SIWZ lowercases before checking Bech32 or Bech32m, so both mixed-case inputs pass. Rust rejects both. SIWZ rejects the separate altered-checksum controls. [ZIP-321 recommends address validation](../fixtures/upstream/zip-0321.rst#L171-L176), and the [Bech32 case rule](https://zips.z.cash/zip-0173) distinguishes all-uppercase input from mixed case. This is a case-handling difference in the validation path.
