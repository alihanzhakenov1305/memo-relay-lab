import { useEffect, useMemo, useState } from 'react';
import init, { parse_zip321 } from '../wasm/zip321-oracle/pkg/zip321_oracle.js';
import { encodeMemo } from './zip321';
import type { inspect } from './inspector';

type Reference = {
  accepted: boolean;
  errorKind: string | null;
  payments: {
    index: number;
    address: string;
    amountZatoshi: string | null;
    memoEncoded: string | null;
    utf8Valid: boolean | null;
    zip302Kind: string | null;
  }[];
};

type Inspection = ReturnType<typeof inspect>;

function comparison(ref: Reference, lab: Inspection) {
  if (!ref.accepted) return lab.error ? 'Both rejected' : 'Rust rejected';
  if (lab.error) {
    if (lab.error === 'AMBIGUOUS_PARAMETER_CASE' && ref.payments.length === 1 && ref.payments[0].amountZatoshi === null)
      return 'Lab blocked ambiguous key · Rust accepted with amount unset';
    return 'Only Rust accepted';
  }
  const equal = lab.payments.length === ref.payments.length && ref.payments.every((p, i) => {
    const local = lab.payments[i];
    return p.index === Number(lab.parameterIndices[i]) && p.address === local.address &&
      p.amountZatoshi === (local.amount?.toString() ?? null) &&
      p.memoEncoded === (local.memo ? encodeMemo(local.memo) : null);
  });
  if (!equal) return 'Payments differ';
  const count = ref.payments.length;
  if (count > 1) return 'Payments match · ' + count + ' recipients';
  if (ref.payments[0]?.zip302Kind === 'ARBITRARY') return 'Payments match · 0xFF arbitrary data';
  return 'Payments match';
}

type Network = 'testnet' | 'mainnet';

export function OracleCheck({ uri, lab, network, setNetwork }: {
  uri: string;
  lab: Inspection;
  network: Network;
  setNetwork: (value: Network) => void;
}) {
  const [status, setStatus] = useState('Loading…');
  useEffect(() => {
    void init().then(() => setStatus('ready'), () => setStatus('Unavailable'));
  }, []);
  const ref = useMemo(() => {
    if (status !== 'ready') return null;
    try {
      return JSON.parse(parse_zip321(uri, network)) as Reference;
    } catch {
      return null;
    }
  }, [uri, network, status]);

  return (
    <details className="oracle-check" data-testid="oracle">
      <summary>
        {ref && <span className="oracle-badge">LIVE RUST zip321 0.11.0 WASM (58 kB gzip)</span>}
        <span className="oracle-result" aria-live="polite">
          {network} · {ref ? comparison(ref, lab) : status === 'ready' ? 'Unavailable' : status}
        </span>
      </summary>
      <label className="field">
        Reference network
        <select value={network} onChange={(e) => setNetwork(e.target.value === 'mainnet' ? 'mainnet' : 'testnet')}>
          <option value="testnet">Testnet</option>
          <option value="mainnet">Mainnet</option>
        </select>
      </label>
      <p className="field-note">Compare indices, addresses, amounts and raw memos locally. The 58 kB size is gzipped.
        The network choice applies only to this reference.</p>
      {ref?.errorKind && <p className="field-note">{ref.errorKind}</p>}
      {ref?.payments.map((p) => (
        <p className="field-note" key={p.index}>
          #{p.index} · {p.amountZatoshi === null ? 'Unspecified amount' : p.amountZatoshi + ' zatoshi'} ·{' '}
          {p.utf8Valid === null ? 'No memo' : p.utf8Valid ? 'Valid UTF-8' : 'Invalid UTF-8'}
          <br />{p.address}
          {p.memoEncoded !== null && <><br />Memo (Base64URL) · {p.memoEncoded || '(empty)'}</>}
        </p>
      ))}
    </details>
  );
}
