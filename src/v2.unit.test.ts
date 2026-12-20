import { it, expect, describe } from 'vitest';
import { checkPolicy, inspect, oraclePresets, presets } from './inspector';
import { guardInput, guardJson, BLOCKED, watcherCommand } from './guard';
import { visible, memoDiff } from './diff';
import { githubIssue, matrixRow, matrixMarkdown } from './exports';
import { buildRedactedReport, reconcile, OBSERVATION_SOURCES, type Observation } from './reconcile';
import { parseOptions } from '../scripts/local-watcher.mjs';
import vectors from '../fixtures/zip321.json';

const { U, S, T } = vectors.addresses;
function validate(address: string) {
  if (![U, S, T].includes(address)) throw Error();
  return { normalized: address, isTransparent: address === T };
}
function orchard(address: string) {
  if (address !== U) throw Error();
  return address;
}
describe('protocol vs policy', () => {
  const outcomes = {
    'Orchard-only Testnet': [null, null],
    'O02 · Multi-Recipient (38B Memo)': [null, 'MULTIPLE_RECIPIENTS'],
    'F-06 · 0xFF Arbitrary Bytes': [null, 'INVALID_MEMO_UTF8'],
    'F-17 · Ambiguous Amount=1': ['AMBIGUOUS_PARAMETER_CASE', 'INVALID_REQUEST'],
    'Bad address checksum': ['INVALID_ADDRESS', 'INVALID_REQUEST'],
    '513-byte memo': ['MEMO_TOO_LONG', 'INVALID_REQUEST'],
    'Transparent with memo': ['TRANSPARENT_MEMO', 'INVALID_REQUEST'],
    'Unknown required field': ['UNKNOWN_REQUIRED_PARAMETER', 'INVALID_REQUEST'],
    'Duplicate parameter': ['DUPLICATE_PARAMETER', 'INVALID_REQUEST'],
    'Base64URL padding': ['INVALID_MEMO_BASE64URL', 'INVALID_REQUEST'],
  };
  it.each([...oraclePresets, ...presets])('%s', (name, uri) => {
    const result = inspect(uri, validate, orchard);
    expect([result.error, result.policy]).toEqual(outcomes[name]);
    if (name === 'Orchard-only Testnet') expect(result.payments[0].amount).toBe(100000n);
    if (name.startsWith('O02')) expect(result.payments).toHaveLength(2);
  });
  it.each([
    ['', 'POSITIVE_AMOUNT_REQUIRED'],
    ['?amount=0', 'POSITIVE_AMOUNT_REQUIRED'],
    ['?amount=1', 'MEMO_REQUIRED'],
    ['?amount=1&memo=_w', 'INVALID_MEMO_UTF8'],
    ['?amount=1&memo=w6k', null],
    ['?amount=1&memo=8J-SmyDQn9GA0LjQstC10YI', null],
  ])('valid URI blocked %s', (query, policy) => {
    expect(inspect('zcash:' + U + query, validate, orchard)).toMatchObject({ error: null, policy });
  });
  it('requires a decoded receiver even for a nonzero amount', () => {
    expect(checkPolicy([{ address: S, amount: 1n, memo: Uint8Array.of(65) }], orchard)).toBe(
      'UNSUPPORTED_RECEIVER',
    );
  });
});
describe('guard', () => {
  const privateText = 'uviewtest1' + 'q'.repeat(50);
  const encoded = Buffer.from(privateText).toString('base64url');
  it.each([
    'uview1example',
    privateText,
    'secret-extended-key-test1example',
    'xprvExample',
    'K' + 'A'.repeat(51),
    'abandon '.repeat(12),
    'sample\n'.repeat(24),
    'word, '.repeat(12),
    'a1'.repeat(32),
    '-----BEGIN PRIVATE KEY-----',
    'zcash:' + U + '?memo=' + encoded,
    'zcash:' + U + '?label=u%76iewtest1abc',
  ])('blocks without reflecting input %#', (value) => {
    expect(() => guardInput(value)).toThrow(BLOCKED);
  });
  it.each([
    { ignored: Array(12).fill('test') },
    { seed: 'x' },
    { ignored: { spending_key: 'x' } },
    { memoBase64url: encoded },
    { memoText: privateText },
  ])('scans unknown and encoded fields %#', (input) => {
    expect(() => guardJson(JSON.stringify(input))).toThrow(BLOCKED);
  });
  it('handles escaped JSON and allows transaction ids', () => {
    expect(() => guardJson('{"ignored":"\\u0075viewtest1sample"}')).toThrow(BLOCKED);
    const txid = 'a1'.repeat(32);
    expect(guardJson(JSON.stringify({ txid }))).toEqual({ txid });
  });
  it('limits hash exceptions to validated root txid and chain hash paths', () => {
    const hash = 'ab'.repeat(32);
    const chain = { block_hash: hash, tip_hash: hash };
    expect(guardJson(JSON.stringify({ txid: hash, chain }))).toEqual({ txid: hash, chain });
    const field = Buffer.alloc(512);
    field.write(hash);
    for (const data of [
      hash,
      { memo: { text: hash + '\0' } },
      { txid: hash.toUpperCase() },
      { txid: '0x' + hash },
      { extra: { txid: hash } },
      { extra: { chain } },
      { block_hash: hash },
      { chain: { txid: hash } },
      { memo: { text: hash } },
      { memo: { base64url: field.toString('base64url') } },
      { output: { recipient_account_ref: hash } },
      { ignored: [hash] },
      { chain: { tip_hash: privateText } },
    ])
      expect(() => guardJson(JSON.stringify(data))).toThrow(BLOCKED);
  });
  it('prefills exact bigints and no receiver', () => {
    const command = watcherCommand(2099999999999999n, 'MRL-01');
    expect(command).toContain('--amount-zatoshi 2099999999999999 --memo MRL-01');
    expect(command).not.toContain(U);
  });
  it.each([U, T, S, privateText, 'A;echo', '$(echo)', '--flag', 'a b', 'a'.repeat(65)])(
    'rejects unsafe command inputs %#',
    (value) => {
      expect(watcherCommand(100n, value)).toBeNull();
      expect(() =>
        parseOptions([
          '--devtool',
          'D',
          '--wallet',
          'B',
          '--wallet-build',
          'Zodl 1.2.3',
          '--amount-zatoshi',
          '100',
          '--memo',
          value,
        ]),
      ).toThrow();
    },
  );
});
describe('diff', () => {
  it.each([
    ['abcd', 'aXYZbQcd'],
    ['aXYZbQcd', 'abcd'],
    ['abc', ''],
    ['', 'abc'],
    ['A b', 'A\tb '],
    ['é', 'e\u0301'],
    ['🧪🚲', '🧪A🚲'],
    ['a'.repeat(512), 'b'.repeat(512)],
  ])('reconstructs both sides %#', (a, b) => {
    const edits = memoDiff(a, b);
    expect(
      edits
        .filter((e) => e.kind !== 'insert')
        .map((e) => e.value)
        .join(''),
    ).toBe(a);
    expect(
      edits
        .filter((e) => e.kind !== 'delete')
        .map((e) => e.value)
        .join(''),
    ).toBe(b);
  });
  it('preserves common interiors and marks hidden bytes', () => {
    expect(
      memoDiff('a12b34c', 'abc')
        .filter((e) => e.kind === 'delete')
        .map((e) => e.value),
    ).toEqual(['12', '34']);
    expect(visible(' \n\t\u200b\u0301')).toBe('␠↵⇥⟨U+200B⟩⟨U+0301⟩');
  });
});
describe('closed exports', () => {
  const request = { address: U, amountZatoshi: 123456789n, memo: new TextEncoder().encode('PRIVATE-CODE') };
  const obs: Observation = {
    schemaVersion: 2,
    network: 'TESTNET',
    source: 'SIMULATED',
    walletBuild: 'Zodl 1.2.3',
    memo: { encoding: 'WALLET_TEXT', text: 'OTHER-CODE' },
    output: null,
    chain: null,
    amountZatoshi: '987654321',
    txid: 'ee'.repeat(32),
  };
  it.each(OBSERVATION_SOURCES)('redacts issue + matrix for %s', async (source) => {
    const input = { ...obs, source };
    const report = await buildRedactedReport(request, input, reconcile(request, input));
    const row = matrixRow(report);
    const code = source === 'CSV_HINT' ? 'AMOUNT_ONLY_CANDIDATE' : 'MEMO_MISMATCH';
    expect(row).toMatchObject({
      source,
      walletBuild: obs.walletBuild,
      verdict: source === 'SIMULATED' ? 'MISMATCH' : 'NEEDS_RECHECK',
      confirmationTier: 'UNKNOWN',
    });
    expect(row.mismatchCode).toContain('NO_CONFIRMATION_METADATA');
    for (const text of [githubIssue(report), matrixMarkdown([row]), JSON.stringify([row])]) {
      expect(text).toContain(source);
      expect(text).toContain(code);
      for (const secret of [U, 'zcash:', obs.txid!, '123456789', '987654321', 'PRIVATE-CODE', 'OTHER-CODE'])
        expect(text).not.toContain(secret);
    }
  });
  it.each([
    'Zodl 1.2.3 | leak',
    'Zingo 1.2.3-PRIVATE-CODE',
    '[link](https://example.org)',
    'Zodl 1.2.3-deadbeef',
  ])('withholds untrusted builds %#', async (walletBuild) => {
    const input: Observation = {
      ...obs,
      walletBuild,
      memo: {
        encoding: 'ZIP302_FIELD',
        base64url: Buffer.from('deadbeef'.padEnd(512, '\0')).toString('base64url'),
      },
    };
    const report = await buildRedactedReport(request, input, reconcile(request, input));
    expect(matrixRow(report).walletBuild).toBeNull();
    expect(githubIssue(report)).not.toContain(walletBuild);
  });
});

describe('recovery phrase and key detection', () => {
  const twelve = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
  it.each([
    twelve,
    twelve.toUpperCase(),
    twelve
      .split(' ')
      .map((w, i) => i + 1 + '. ' + w)
      .join('\n'),
    'my_uviewtest1abc',
    'key=zxviewtestsapling1abc',
    'uivktest1abc',
  ])('blocks %#', (value) => {
    expect(() => guardInput(value)).toThrow(BLOCKED);
  });
  it.each([
    'please send the test payment to wallet b and check the memo text now',
    'привет это обычное сообщение для проверки работы кошелька и памяти мемо поля тест',
    'Сәлем! Бұл қазақша тест хабарламасы, ол он екі сөзден көп болуы мүмкін ғой иә',
    twelve.split(' ').slice(0, 11).join(' '),
    'menuview open',
    'preview the build',
  ])('allows ordinary text %#', (value) => {
    expect(() => guardInput(value)).not.toThrow();
  });
});
