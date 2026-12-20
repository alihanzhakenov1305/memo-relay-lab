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
  }[];
};

type Inspection = ReturnType<typeof inspect>;

function comparison(ref: Reference, lab: Inspection) {
  if (!ref.accepted) return lab.error ? 'Both rejected' : 'Rust rejected';
  if (lab.error) return 'Only Rust accepted';
  const equal = lab.payments.length === ref.payments.length && ref.payments.every((p, i) => {
    const local = lab.payments[i];
    return p.index === Number(lab.parameterIndices[i]) && p.address === local.address &&
      p.amountZatoshi === (local.amount?.toString() ?? null) &&
      p.memoEncoded === (local.memo ? encodeMemo(local.memo) : null);
  });
  return equal ? 'Payments match' : 'Payments differ';
}

export function OracleCheck({ uri, lab }: { uri: string; lab: Inspection }) {
  const [network, setNetwork] = useState<'testnet' | 'mainnet'>('testnet');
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
        Rust ZIP-321 · {network} · {ref ? comparison(ref, lab) : status === 'ready' ? 'Unavailable' : status}
      </summary>
      <label className="field">
        Reference network
        <select value={network} onChange={(e) => setNetwork(e.target.value === 'mainnet' ? 'mainnet' : 'testnet')}>
          <option value="testnet">Testnet</option>
          <option value="mainnet">Mainnet</option>
        </select>
      </label>
      <p className="field-note">zip321 0.11.0 checks each index, address, amount and raw memo locally.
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
