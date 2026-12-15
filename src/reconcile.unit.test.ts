import { describe, expect, it } from 'vitest'
import {
  buildRedactedReport, observationMemoBytes, parseObservation, reconcile, walletVersion,
  memoDiagnostics, type Observation, type RequestEvidence,
} from './reconcile'
import { githubIssue } from './exports'

const request: RequestEvidence = {
  address: 'utest1-PRIVATE-RECEIVER-ADDRESS',
  amountZatoshi: 100_001n,
  memo: new TextEncoder().encode('MRL-PRIVATE-CODE'),
  walletBuild: 'Zingo PC 3.0.0-207',
}
const observation: Observation = {
  schemaVersion: 1,
  source: 'LOCAL_WATCHER',
  network: 'TESTNET',
  walletBuild: 'zcash-devtool@8e760fe8',
  status: 'CONFIRMED',
  amountZatoshi: '100001',
  memoText: 'MRL-PRIVATE-CODE',
  memoEncoding: 'WALLET_TEXT',
  blockHeight: 4_737_005,
  confirmations: 2,
  txid: 'b1'.repeat(32),
}

describe('observation schema', () => {
  it('uses a closed validated shape and preserves provenance', () => {
    const parsed = parseObservation(JSON.stringify({ ...observation, seed: 'do not retain', uri: 'zcash:secret' }))
    expect(parsed).toEqual(observation)
    expect(Object.keys(parsed)).not.toContain('seed')
  })

  it.each([
    ['network', 'MAINNET'], ['status', 'SETTLED'], ['source', 'LIVE_TESTNET'],
    ['amountZatoshi', '010'], ['amountZatoshi', 100001], ['amountZatoshi', '2100000000000001'],
    ['walletBuild', 'x'.repeat(97)], ['txid', 'not a transaction ID'], ['blockHeight', 4.73],
    ['schemaVersion', 2], ['memoEncoding', 'RAW_BYTES'], ['memoText', 'é'.repeat(257)],
    ['memoText', '\uD800'],
  ])('rejects invalid %s without echoing its value', (field, value) => {
    expect(() => parseObservation({ ...observation, [field]: value })).toThrow(/Invalid observation:/)
  })

  it('accepts the upper canonical bound and normalizes txid case', () => {
    expect(parseObservation({ ...observation, amountZatoshi: '2100000000000000', txid: observation.txid?.toUpperCase() }))
      .toMatchObject({ amountZatoshi: '2100000000000000', txid: observation.txid })
  })

  it('retains exact Unicode text including a leading BOM and trailing space', () => {
    const text = '\uFEFFé '
    const parsed = parseObservation({ ...observation, memoText: text })
    expect(observationMemoBytes(parsed)).toEqual(new TextEncoder().encode(text))
  })

  it('accepts canonical raw bytes and refuses padded or noncanonical bytes', () => {
    const raw = { ...observation, memoText: undefined, memoEncoding: 'RAW_BYTES' }
    expect(observationMemoBytes(parseObservation({ ...raw, memoBase64url: 'QQ' }))).toEqual(Uint8Array.of(65))
    expect(() => parseObservation({ ...raw, memoBase64url: 'QQ==' })).toThrow('memoBase64url')
    expect(() => parseObservation({ ...raw, memoBase64url: 'QR' })).toThrow('memoBase64url')
    expect(() => parseObservation({ ...raw, memoText: 'A', memoBase64url: 'QQ' })).toThrow('memo representation')
  })
})

describe('reconciliation', () => {
  it('matches amounts and memo bytes, including an independently sourced wallet observation', () => {
    expect(reconcile(request, observation)).toEqual({ status: 'MATCH', codes: [], amountDiff: false, memoDiff: false })
    expect(reconcile(request, {
      ...observation, memoText: undefined, memoEncoding: 'RAW_BYTES',
      memoBase64url: 'TVJMLVBSSVZBVEUtQ09ERQ',
    }).status).toBe('MATCH')
  })

  it('flags absent chain metadata without forging it', () => {
    expect(reconcile(request, { ...observation, blockHeight: undefined, confirmations: undefined, txid: undefined }))
      .toMatchObject({ status: 'MATCH', codes: ['NO_CONFIRMATION_METADATA'] })
  })

  it('keeps distinct mismatch codes and treats trailing text as real differences', () => {
    expect(reconcile(request, { ...observation, amountZatoshi: '100000', memoText: observation.memoText + ' ' }))
      .toEqual({
        status: 'MISMATCH',
        codes: ['AMOUNT_MISMATCH', 'MEMO_MISMATCH', 'MEMO_WHITESPACE_CHANGED'],
        amountDiff: true,
        memoDiff: true,
      })
  })

  it('does not treat txid or height as delivery of amount or memo', () => {
    expect(reconcile(request, { ...observation, amountZatoshi: undefined, memoText: undefined }))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['AMOUNT_MISSING', 'MEMO_MISSING'] })
  })

  it('distinguishes a deliberate empty memo from missing evidence', () => {
    expect(reconcile({ ...request, memo: new Uint8Array() }, { ...observation, memoText: '' }).status).toBe('MATCH')
    expect(reconcile({ ...request, memo: new Uint8Array() }, { ...observation, memoText: undefined }).status).toBe('NEEDS_RECHECK')
  })

  it('handles missing or unconfirmed data without a false pass', () => {
    expect(reconcile(null, observation)).toMatchObject({ status: 'PENDING', codes: ['REQUEST_INVALID'] })
    expect(reconcile(request, null)).toMatchObject({ status: 'PENDING', codes: ['NO_OBSERVATION'] })
    expect(reconcile(request, { ...observation, status: 'PENDING' })).toMatchObject({ status: 'PENDING', codes: ['UNCONFIRMED'] })
    expect(reconcile(request, { ...observation, status: 'NEEDS_RECHECK' })).toMatchObject({
      status: 'NEEDS_RECHECK', codes: ['RECHECK_REQUESTED'],
    })
  })

  it('distinguishes repeat import from duplicate candidates', () => {
    expect(reconcile(request, observation, { ...observation, reason: 'different note, same evidence' }))
      .toMatchObject({ status: 'DUPLICATE', codes: ['DUPLICATE_OBSERVATION'] })
    expect(reconcile(request, { ...observation, matchCount: 2, status: 'NEEDS_RECHECK' }))
      .toMatchObject({ status: 'DUPLICATE', codes: ['DUPLICATE_CANDIDATES'] })
    expect(reconcile(request, { ...observation, confirmations: 3 }, observation).status).toBe('MATCH')
  })

  it('requires recheck when a mined payment moves, regresses or contradicts NU8', () => {
    expect(reconcile(request, { ...observation, blockHeight: 4_725_999 }))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['PRE_NU8'] })
    expect(reconcile(request, { ...observation, blockHeight: 4_737_006 }, observation))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['BLOCK_CHANGED'] })
    expect(reconcile(request, { ...observation, confirmations: 1 }, observation))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['CONFIRMATION_REGRESSED'] })
    expect(reconcile(request, { ...observation, memoText: 'changed' }, observation))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['OBSERVATION_CHANGED'] })
  })
})

describe('redacted JSON', () => {
  it('retains build versions and evidence type but not address, txid, exact amount or memo', async () => {
    const report = await buildRedactedReport(request, observation, reconcile(request, observation))
    expect(report.observation).toMatchObject({ source: 'LOCAL_WATCHER', walletBuild: observation.walletBuild })
    expect(report.senderWalletBuild).toBe(request.walletBuild)
    expect(report.fingerprints.requestMemo).toMatch(/^[a-f0-9]{64}$/)
    expect(report.fingerprints.requestMemo).toBe(report.fingerprints.observationMemo)
    const json = JSON.stringify(report)
    for (const privateValue of [request.address, String(request.amountZatoshi), observation.txid!, observation.memoText!]) {
      expect(json).not.toContain(privateValue)
    }
    expect(json).not.toContain('"salt"')
  })

  it('uses fresh per-export hashes and drops private data smuggled into free-form fields', async () => {
    const input = { ...observation, reason: 'zcash:PRIVATE_URI', walletBuild: 'PRIVATE WALLET', txid: undefined }
    const verdict = reconcile(request, input)
    const a = await buildRedactedReport(request, input, verdict)
    const b = await buildRedactedReport(request, input, verdict)
    expect(a.fingerprints.receiver).not.toEqual(b.fingerprints.receiver)
    expect(a.observation?.walletBuild).toBeNull()
    expect(JSON.stringify(a)).not.toMatch(/PRIVATE (?:URI|WALLET)|PRIVATE_URI/)
  })

  it('shows mismatch codes and source for simulations without disguising them as Testnet evidence', async () => {
    const input: Observation = { ...observation, source: 'SIMULATED', memoText: 'different' }
    const report = await buildRedactedReport(request, input, reconcile(request, input))
    expect(report.observation?.source).toBe('SIMULATED')
    expect(report.verdict).toMatchObject({ status: 'MISMATCH', codes: ['MEMO_MISMATCH'], memoDiff: true })
    expect(report.fingerprints.requestMemo).not.toBe(report.fingerprints.observationMemo)
  })
})

describe('confirmation edge cases', () => {
  it('names zero confirmations and empty watcher results precisely', () => {
    expect(reconcile(request, { ...observation, txid: undefined, confirmations: 0 }))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['ZERO_CONFIRMATIONS'] })
    expect(reconcile(request, { ...observation, txid: undefined, matchCount: 0 }))
      .toMatchObject({ status: 'NEEDS_RECHECK', codes: ['NO_MATCHING_OUTPUT'] })
  })
})

describe('wallet build labels', () => {
  it.each([
    'zingo-pc@3.0.0',
    'Zingo PC 3.0.0-207',
    'zingo-mobile 3.1.0-325',
    'zcash-devtool@8e760fe8',
    'Unstoppable 0.42.1',
    'zodl 3.22.0-4021',
  ])('keeps the public build label %s', (label) => {
    expect(walletVersion(label, [])).toBe(label)
  })
  it('still withholds a label that contains request data', () => {
    expect(walletVersion('zingo-pc@3.0.0', ['3.0.0'])).toBeNull()
  })
})

describe('observation file limits', () => {
  it('explains oversized and malformed files', () => {
    expect(() => parseObservation('x'.repeat(40_000))).toThrow('exceeds 32 KB')
    expect(() => parseObservation('{')).toThrow('not valid JSON')
  })
})

describe('memo mismatch diagnostics', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  it.each([
    ['MRL-CODE-1234', 'MRL-CODE', ['MEMO_TRUNCATED']],
    ['MRL\0\0', 'MRL', ['MEMO_TRAILING_ZEROS_STRIPPED']],
    ['  MRL ', 'MRL', ['MEMO_WHITESPACE_CHANGED']],
    ['MRL ', 'MRL', ['MEMO_WHITESPACE_CHANGED']],
    ['a\r\nb', 'a\nb', ['MEMO_LINE_ENDINGS_CHANGED']],
    ['Сәлем\u200b', 'Сәлем', ['MEMO_INVISIBLE_CHARS_CHANGED']],
    ['Caf\u00e9', 'Cafe\u0301', ['MEMO_UNICODE_NORMALIZED']],
    ['MRL-A', 'MRL-B', []],
    ['same', 'same', []],
  ])('%j vs %j', (expected, observed, codes) => {
    expect(memoDiagnostics(enc(expected), enc(observed))).toEqual(codes)
  })
  it('flows into the verdict and the GitHub issue without memo content', async () => {
    const nfc = { ...request, memo: enc('Caf\u00e9 MRL') }
    const nfd = { ...observation, memoText: 'Cafe\u0301 MRL' }
    const verdict = reconcile(nfc, nfd)
    expect(verdict.codes).toEqual(['MEMO_MISMATCH', 'MEMO_UNICODE_NORMALIZED'])
    const issue = githubIssue(await buildRedactedReport(nfc, nfd, verdict))
    expect(issue).toContain('Likely cause')
    expect(issue).not.toContain('Caf')
  })
})
