import {
  normalize_zcash_address,
  is_valid_zcash_address,
  get_zcash_address_type,
  get_address_receivers,
} from '@elemental-zcash/zaddr_wasm_parser';
import { Zip321Error, type AddressValidator } from './zip321';

/** Public Nozy decoder fixture only. Do not send to this address. */
export const ORCHARD_TEST_FIXTURE =
  'utest1jha9q2fwxjug08svdhza6jgmvvfdqyujqes80kj2gpmjsytcltjsslzpjj5gy8z2958yhdlqn4568jeu5d9fec6yme4rh3g4lqvvkjh8';
const keys = ['orchard', 'sapling', 'p2pkh', 'p2sh', 'tex'] as const;
type Receivers = Partial<Record<(typeof keys)[number], string>>;
/** Accept uppercase Unified (Bech32m) and Sapling (Bech32) addresses only as a whole.
 * Base58 transparent/Sprout addresses (`t1`, `t3`, `tm`, `t2`, `zc`, `zt`) remain strictly case-sensitive. */
const ALL_UPPER_BECH32 = /^(?:U(?:TEST)?|ZS|ZTESTSAPLING)1[0-9A-Z]+$/;
function decode(address: string) {
  if (!address || address.length > 4096 || /[^A-Za-z0-9]/.test(address))
    throw new Zip321Error('INVALID_ADDRESS');
  const candidate = ALL_UPPER_BECH32.test(address) ? address.toLowerCase() : address;
  try {
    if (!is_valid_zcash_address(candidate)) throw new Zip321Error('INVALID_ADDRESS');
    const normalized = normalize_zcash_address(candidate);
    if (!normalized || /[^A-Za-z0-9]/.test(normalized)) throw new Zip321Error('INVALID_ADDRESS');
    const type = get_zcash_address_type(normalized);
    if (candidate !== address && type !== (address.startsWith('U') ? 'unified' : 'sapling'))
      throw new Zip321Error('INVALID_ADDRESS');
    return { normalized, type };
  } catch {
    throw new Zip321Error('INVALID_ADDRESS');
  }
}
function decodedReceivers(address: string): Receivers {
  try {
    const value: unknown = get_address_receivers(address);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const fields = value as Record<string, unknown>;
    const out: Receivers = {};
    for (const key of keys) {
      const item = fields[key];
      if (item === undefined || item === null) continue;
      if (typeof item !== 'string' || !item || /[^A-Za-z0-9]/.test(item)) throw new Error();
      out[key] = item;
    }
    return out;
  } catch {
    throw new Zip321Error('UNKNOWN_RECEIVER_SHAPE');
  }
}
/** Address checks for the supported ZIP-321 subset. The bundled decoder covers only known
 * ZIP-316 receiver types and address versions. */
export const validZipAddress: AddressValidator = (address) => {
  const { normalized, type } = decode(address);
  if (type === 'p2sh' || type === 'p2pkh' || type === 'tex') return { normalized, isTransparent: true };
  if (type === 'sapling') return { normalized, isTransparent: false };
  if (type !== 'unified') throw new Zip321Error('UNSUPPORTED_ADDRESS_TYPE');
  const receivers = decodedReceivers(normalized);
  return { normalized, isTransparent: !receivers.sapling && !receivers.orchard };
};
/** Workbench policy requires the decoded Orchard receiver to reproduce the normalized address. */
export function requireOrchardTestnet(address: string): string {
  const { normalized, type } = decode(address);
  if (type !== 'unified' || !normalized.startsWith('utest1')) throw new Zip321Error('NOT_ORCHARD_TESTNET');
  const receivers = decodedReceivers(normalized);
  if (
    receivers.orchard !== normalized ||
    receivers.sapling ||
    receivers.p2pkh ||
    receivers.p2sh ||
    receivers.tex
  ) {
    throw new Zip321Error('NOT_ORCHARD_ONLY');
  }
  return normalized;
}
export function receiverSummary(address: string) {
  const { normalized, type } = decode(address);
  const receivers = type === 'unified' ? decodedReceivers(normalized) : { [type]: normalized };
  return {
    type,
    receivers: Object.keys(receivers),
    orchardOnly:
      type === 'unified' && receivers.orchard === normalized && Object.keys(receivers).length === 1,
  };
}
