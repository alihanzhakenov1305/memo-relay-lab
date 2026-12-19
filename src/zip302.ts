/**
 * ZIP-302 memo interpretation, mirroring librustzcash `Memo::try_from(MemoBytes)`.
 * A ZIP-321 `memo` carries up to 512 bytes; the wallet pads them with zero bytes, and the
 * first byte of the padded field decides how a receiving wallet must display it.
 */
export type MemoKind = 'TEXT' | 'INVALID_TEXT' | 'PRIVATE_USE' | 'EMPTY' | 'ARBITRARY' | 'RESERVED';

export type MemoClass = {
  kind: MemoKind;
  /** Bytes as supplied, before padding. */
  length: number;
  /** For TEXT: the string a conforming wallet shows (trailing zero bytes removed). */
  text?: string;
  /** For TEXT: how many trailing zero bytes a conforming wallet drops. */
  strippedZeros?: number;
};

export const MEMO_KIND_LABEL: Record<MemoKind, string> = {
  TEXT: 'Text (UTF-8)',
  INVALID_TEXT: 'Text marker, invalid UTF-8',
  PRIVATE_USE: 'Legacy / private use (0xF5)',
  EMPTY: 'Empty memo (0xF6)',
  ARBITRARY: 'Arbitrary data (0xFF)',
  RESERVED: 'Future format (0xF7–0xFE or non-zero 0xF6)',
};

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function classifyMemo(bytes: Uint8Array): MemoClass {
  if (bytes.length > 512) throw new Error('MEMO_TOO_LONG');
  const length = bytes.length;
  const first = length ? bytes[0] : 0;
  if (first <= 0xf4) {
    let end = length;
    while (end > 0 && bytes[end - 1] === 0) end--;
    try {
      return { kind: 'TEXT', length, text: utf8.decode(bytes.subarray(0, end)), strippedZeros: length - end };
    } catch {
      return { kind: 'INVALID_TEXT', length };
    }
  }
  if (first === 0xf5) return { kind: 'PRIVATE_USE', length };
  if (first === 0xf6 && bytes.subarray(1).every((octet) => octet === 0)) return { kind: 'EMPTY', length };
  if (first === 0xff) return { kind: 'ARBITRARY', length };
  return { kind: 'RESERVED', length };
}
