import { BIP39_ENGLISH } from './bip39-english.ts';

export const BLOCKED =
  'Privacy warning — possible seed phrase or private/viewing key. Input blocked. Use test data only.';
// Bech32 human-readable parts of Zcash viewing/spending keys, BIP-32 extended keys and labelled secrets.
// Must not follow a letter, so ordinary words that merely contain "uview" are not flagged.
const key =
  /(?:(?<![a-z])(?:uview|uivk)(?:test|regtest)?1|(?<![a-z])zx?views?[a-z]*1|secret-extended-key|secret-spending-key|(?<![a-z])[xtyz]prv|-----BEGIN [\w ]*PRIVATE KEY|(?:private|spending|viewing)[_ -]?key\s*[:=]|(?:mnemonic|seed(?: phrase)?)\s*[:=])/i;
const sensitiveJsonField =
  /"(?:seed(?:[_ -]?(?:phrase|words))?|mnemonic|(?:spending|private|viewing|secret)[_ -]?key|ufvk)"\s*:/i;
const wif = /(?:^|[^a-zA-Z0-9])[5KL9c][1-9A-HJ-NP-Za-km-z]{50,51}(?![a-zA-Z0-9])/;
const SEED_WORDS = 12;
const secretField =
  /^(?:seed(?:phrase|words)?|mnemonic|privatekey|secretkey|spendingkey|viewingkey|ufvk|usk|sk|xprv)$/i;
export const addressPattern =
  /^(?:u(?:test|regtest)?1|z(?:test)?s(?:apling)?1|tex(?:test)?1|t[13m2])[a-z0-9]{24,}$/i;

/**
 * A recovery phrase is at least 12 consecutive BIP-39 words. Numbering and punctuation between
 * words are ignored; ordinary sentences rarely use 12 wordlist entries in a row.
 */
export function looksLikeSeedPhrase(text: string): boolean {
  let run = 0;
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    run = BIP39_ENGLISH.has(word) ? run + 1 : 0;
    if (run >= SEED_WORDS) return true;
  }
  return false;
}

// Conservative pattern check, never derive or validate key material.
export function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{64}$/.test(value);
}

export function looksPrivate(value: string, hashField = false): boolean {
  const s = value.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g, '');
  return (
    key.test(s) ||
    sensitiveJsonField.test(s) ||
    wif.test(s) ||
    looksLikeSeedPhrase(s) ||
    (!(hashField && isHash(value)) && /^(?:0x)?[\da-f]{64}$/i.test(s.replace(/\0+$/, '').trim()))
  );
}

function encodedPrivate(encoded: string): boolean {
  if (encoded.length > 1024) return false;
  try {
    const raw = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    return looksPrivate(
      new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))).replace(/\0+$/, ''),
    );
  } catch {
    return false;
  }
}

export function guardInput(value: string, hashField = false) {
  if (value.length > 131072 || looksPrivate(value, hashField)) throw new Error(BLOCKED);
  if (value.includes('%')) {
    try {
      if (looksPrivate(decodeURIComponent(value))) throw new Error(BLOCKED);
    } catch (e) {
      if (!(e instanceof URIError)) throw e;
    }
  }
  for (const match of value.matchAll(/[?&]memo(?:\.\d+)?=([^&]*)/g)) {
    if (encodedPrivate(match[1])) throw new Error(BLOCKED);
  }
}

export function guardObject(input: unknown) {
  if (typeof input === 'string') return guardInput(input);
  const root = input as Record<string, unknown>;
  const stack = [input];
  while (stack.length) {
    const item = stack.pop();
    if (
      Array.isArray(item) &&
      item.length >= 12 &&
      item.every((word) => typeof word === 'string') &&
      looksPrivate(item.join(' '))
    )
      throw new Error(BLOCKED);
    if (item && typeof item === 'object') {
      for (const [k, v] of Object.entries(item)) {
        if (secretField.test(k.replace(/[\s_-]/g, '')) || looksPrivate(k)) throw new Error(BLOCKED);
        if (typeof v === 'string') {
          const txid =
            k === 'txid' &&
            (item === root ||
              (root.schemaVersion === 2 && root.source === 'LOCAL_WALLET_DB' && item === root.expected));
          const blockHash = item === root.chain && (k === 'block_hash' || k === 'tip_hash');
          guardInput(v, txid || blockHash);
          if ((k === 'memoBase64url' || k === 'base64url') && encodedPrivate(v)) throw new Error(BLOCKED);
        } else if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
}

export function guardJson(raw: string): unknown {
  guardInput(raw);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Invalid observation: choose a complete JSON object.');
  }
  guardObject(value);
  return value;
}

export function safeCode(value: string) {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) && !looksPrivate(value) && !addressPattern.test(value)
  );
}

export function watcherCommand(amount: bigint, memo: string) {
  if (!safeCode(memo) || amount <= 0n) return null;
  return (
    'node scripts/local-watcher.mjs --devtool "$D" --wallet "$B" --wallet-build "$BUILD" --server "$S" --out "${RUN:?}/observation.json" --amount-zatoshi ' +
    amount.toString() +
    ' --memo ' +
    memo
  );
}
