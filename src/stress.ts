import { encodeMemo, textToMemo } from './zip321';
import { classifyMemo } from './zip302';

/**
 * Memos that wallets commonly alter. Each case is plain text, at most 512 bytes, and safe to
 * paste into a ZIP-321 request for your own Testnet wallet. No addresses are included.
 */
export type StressCase = { id: string; title: string; memo: string; checks: string };

export const STRESS_CASES: readonly StressCase[] = [
  {
    id: 'ascii-baseline',
    title: 'ASCII baseline',
    memo: 'MRL-STRESS-BASELINE',
    checks: 'Control case. Every wallet should show it unchanged.',
  },
  {
    id: 'kazakh-cyrillic',
    title: 'Kazakh and Cyrillic',
    memo: 'Қазақ тілі: ә ғ қ ң ө ұ ү һ і · Сәлем, әлем!',
    checks: 'Two-byte UTF-8 letters, including the nine Kazakh-specific ones.',
  },
  {
    id: 'emoji-sequences',
    title: 'Emoji sequences',
    memo: '👩🏽‍💻 🇰🇿 👨‍👩‍👧 ✅',
    checks: 'Four-byte emoji, a skin tone, ZWJ families and a flag. No code point may be split or dropped.',
  },
  {
    id: 'bidi-mixed',
    title: 'Right-to-left mix',
    memo: 'Pay ← שלום مرحبا → 123',
    checks: 'Hebrew and Arabic with Latin and digits. Display order must not change the stored bytes.',
  },
  {
    id: 'nfd-accents',
    title: 'Decomposed accents',
    memo: 'Café · й · ñ',
    checks: 'NFD combining marks. A wallet that normalizes to NFC changes the bytes.',
  },
  {
    id: 'zero-width',
    title: 'Invisible characters',
    memo: 'MRL​-ZW⁠-J‍-BOM﻿-END',
    checks: 'Zero-width space, word joiner, ZWJ and BOM. Invisible, but part of the memo.',
  },
  {
    id: 'edge-whitespace',
    title: 'Edge whitespace',
    memo: '  padded memo\t ',
    checks: 'Leading and trailing spaces and a tab. Trimming is a mismatch.',
  },
  {
    id: 'line-breaks',
    title: 'Mixed line breaks',
    memo: 'line one\r\nline two\nline three',
    checks: 'CRLF and LF in one memo. Rewriting line endings is a mismatch.',
  },
  {
    id: 'max-512-bytes',
    title: '512-byte maximum',
    memo: 'Ж'.repeat(256),
    checks: 'Exactly 512 bytes of two-byte letters, the ZIP-302 limit. Truncation shows up here.',
  },
];

export function stressPack(version: string) {
  return {
    kind: 'MEMO_RELAY_STRESS_PACK',
    version: 1,
    generator: 'Memo Relay Lab ' + version,
    network: 'TESTNET',
    uriTemplate: 'zcash:{ORCHARD_TESTNET_ADDRESS}?amount={TAZ}&memo={memoBase64url}',
    note: 'No addresses are included. Use your own Orchard-only Testnet wallet and compare the exact bytes.',
    cases: STRESS_CASES.map(({ id, title, memo, checks }) => {
      const bytes = textToMemo(memo);
      return {
        id,
        title,
        checks,
        memoText: memo,
        memoBase64url: encodeMemo(bytes),
        bytes: bytes.length,
        codePoints: Array.from(memo).length,
        zip302: classifyMemo(bytes).kind,
      };
    }),
  };
}
