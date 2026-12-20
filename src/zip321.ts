export type AddressValidator = (address: string) => { normalized: string; isTransparent: boolean };
export type Payment = { address: string; amount?: bigint; memo?: Uint8Array; label?: string; message?: string };
export class Zip321Error extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = 'Zip321Error';
  }
}
/** Interoperability notes for inputs that parse, but that some wallets may treat differently. */
export type Zip321Warning = 'NON_LOWERCASE_SCHEME' | 'MULTIPLE_RECIPIENTS';
const reject = (code: string): never => { throw new Zip321Error(code); };
const BASE = 100_000_000n;
export const MAX_ZATOSHI = 21_000_000n * BASE;
const LIMIT = 131_072;
const ADDR = /^[A-Za-z0-9]+$/;
const B64 = /^[A-Za-z0-9_-]*$/;
const QUERY = /^(?:[A-Za-z0-9_.~!$'()*+,;:@-]|%[A-Fa-f0-9]{2})*$/;
const PARAM = /^([A-Za-z][A-Za-z0-9+-]*)(?:\.([1-9][0-9]{0,3}))?$/;
const CONTROL = /[\x00-\x20\x7f-\uffff]/;
const KNOWN = new Set(['address','amount','memo','label','message','req-asset']);
const TYPED = new Set(['address','amount','memo','req-asset']);

export function parseAmount(input: string): bigint {
  if (input.length > LIMIT || !/^[0-9]+(?:\.[0-9]{1,8})?$/.test(input) || /[^0-9.]/.test(input)) return reject('INVALID_AMOUNT');
  const [raw, frac = ''] = input.split('.');
  const whole = raw.replace(/^0+/, '');
  if (whole.length > 8) return reject('AMOUNT_OUT_OF_RANGE');
  const amount = BigInt(whole) * BASE + BigInt(frac.padEnd(8, '0'));
  if (amount > MAX_ZATOSHI) return reject('AMOUNT_OUT_OF_RANGE');
  return amount;
}
export function formatAmount(zatoshi: bigint): string {
  if (zatoshi < 0n || zatoshi > MAX_ZATOSHI) return reject('AMOUNT_OUT_OF_RANGE');
  const fraction = (zatoshi % BASE).toString().padStart(8, '0').replace(/0+$/, '');
  return (zatoshi / BASE).toString() + (fraction ? '.' + fraction : '');
}
export function encodeMemo(bytes: Uint8Array): string {
  if (bytes.length > 512) return reject('MEMO_TOO_LONG');
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeMemo(encoded: string): Uint8Array {
  if (!B64.test(encoded) || /[^A-Za-z0-9_-]/.test(encoded) || encoded.length % 4 === 1) return reject('INVALID_MEMO_BASE64URL');
  if (encoded.length > 683) return reject('MEMO_TOO_LONG');
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  if (bytes.length > 512) return reject('MEMO_TOO_LONG');
  if (encodeMemo(bytes) !== encoded) return reject('INVALID_MEMO_BASE64URL');
  return bytes;
}
export function textToMemo(text: string): Uint8Array {
  if (text.length > 512) return reject('MEMO_TOO_LONG');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 512) return reject('MEMO_TOO_LONG');
  if (memoToText(bytes) !== text) return reject('INVALID_MEMO_UTF8');
  return bytes;
}
export function memoToText(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { return reject('INVALID_MEMO_UTF8'); }
}
const decodeQuery = (s: string): string => {
  try { return decodeURIComponent(s); } catch { return reject('INVALID_QUERY_ENCODING'); }
};
const encodeQuery = (s: string): string => {
  try { return encodeURIComponent(s); } catch { return reject('INVALID_QUERY_ENCODING'); }
};
const checkedAddress = (raw: string, validator: AddressValidator) => {
  if (!ADDR.test(raw) || CONTROL.test(raw)) return reject('INVALID_ADDRESS');
  try { return validator(raw); } catch { return reject('INVALID_ADDRESS'); }
};

export function parseZip321(uri: string, validator: AddressValidator) {
  if (uri.length > LIMIT) return reject('URI_TOO_LONG');
  // RFC 3986 schemes are case-insensitive; QR alphanumeric mode often uppercases them.
  if (!/^zcash:/i.test(uri) || CONTROL.test(uri)) return reject('INVALID_URI');
  const warnings: Zip321Warning[] = uri.startsWith('zcash:') ? [] : ['NON_LOWERCASE_SCHEME'];
  const main = uri.slice(6), question = main.indexOf('?');
  const primary = question === -1 ? main : main.slice(0, question);
  if (primary.startsWith('//')) return reject('HIERARCHICAL_URI');
  if (primary && !ADDR.test(primary)) return reject('INVALID_ADDRESS');
  const groups = new Map<string, Map<string, string>>();
  const put = (index: string, name: string, value: string) => {
    let group = groups.get(index);
    if (!group) { group = new Map(); groups.set(index, group); }
    if (group.has(name)) return reject('DUPLICATE_PARAMETER');
    group.set(name, value);
  };
  if (primary) put('', 'address', primary);
  if (question !== -1) for (const part of main.slice(question + 1).split('&')) {
    // The ABNF's optional zcashparam admits empty query pairs.
    if (part === '') continue;
    const eq = part.indexOf('=');
    const key = eq === -1 ? part : part.slice(0, eq);
    const raw = eq === -1 ? '' : part.slice(eq + 1);
    const bits = PARAM.exec(key);
    if (!bits) return reject('INVALID_PARAMETER');
    const [, name, index = ''] = bits;
    // A known name in another case would be ignored by one wallet and honoured by another.
    const lower = name.toLowerCase();
    if (lower !== name && (KNOWN.has(lower) || lower.startsWith('req-')))
      return reject('AMBIGUOUS_PARAMETER_CASE');
    if (KNOWN.has(name) && eq === -1) return reject('INVALID_PARAMETER');
    if (!TYPED.has(name) && !QUERY.test(raw)) return reject('INVALID_QUERY_ENCODING');
    if (name.startsWith('req-') && !/^req-[A-Za-z][A-Za-z0-9+-]*$/.test(name)) return reject('INVALID_PARAMETER');
    put(index, name, raw);
  }
  if (!groups.size) return reject('MISSING_ADDRESS');
  const payments: Payment[] = [];
  // The empty index is the unsuffixed payment. ZIP-321 permits gaps and arbitrary query order.
  const parameterIndices = [...groups.keys()].sort((a, b) => Number(a) - Number(b));
  for (const index of parameterIndices) {
    const group = groups.get(index)!;
    const raw = group.get('address');
    if (!raw) return reject('MISSING_ADDRESS');
    if (group.has('req-asset') && group.has('amount')) return reject('AMOUNT_ASSET_CONFLICT');
    for (const name of group.keys()) {
      if (name === 'req-asset') {
        if (!B64.test(group.get(name)!)) return reject('INVALID_ASSET_BASE64URL');
        return reject('UNSUPPORTED_ASSET');
      }
      if (name.startsWith('req-')) return reject('UNKNOWN_REQUIRED_PARAMETER');
    }
    const address = checkedAddress(raw, validator);
    const payment: Payment = { address: address.normalized };
    const amount = group.get('amount'), memo = group.get('memo');
    const label = group.get('label'), message = group.get('message');
    if (amount !== undefined) payment.amount = parseAmount(amount);
    if (address.isTransparent && payment.amount === 0n) return reject('ZERO_TRANSPARENT_AMOUNT');
    if (memo !== undefined) {
      if (address.isTransparent) return reject('TRANSPARENT_MEMO');
      payment.memo = decodeMemo(memo);
    }
    if (label !== undefined) payment.label = decodeQuery(label);
    if (message !== undefined) payment.message = decodeQuery(message);
    payments.push(payment);
  }
  if (payments.length > 1) warnings.push('MULTIPLE_RECIPIENTS');
  return { payments, parameterIndices, warnings };
}

export function generateZip321(payment: Payment, validator: AddressValidator): string {
  const address = checkedAddress(payment.address, validator);
  if (address.isTransparent && payment.amount === 0n) return reject('ZERO_TRANSPARENT_AMOUNT');
  const params: string[] = [];
  if (payment.amount !== undefined) params.push('amount=' + formatAmount(payment.amount));
  if (payment.memo !== undefined) {
    if (address.isTransparent) return reject('TRANSPARENT_MEMO');
    params.push('memo=' + encodeMemo(payment.memo));
  }
  if (payment.label !== undefined) params.push('label=' + encodeQuery(payment.label));
  if (payment.message !== undefined) params.push('message=' + encodeQuery(payment.message));
  const uri = 'zcash:' + address.normalized + (params.length ? '?' + params.join('&') : '');
  if (uri.length > LIMIT) return reject('URI_TOO_LONG');
  return uri;
}
