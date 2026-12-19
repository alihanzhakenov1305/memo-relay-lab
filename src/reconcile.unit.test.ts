import { describe, expect, it } from 'vitest'
import {
  buildRedactedReport,
  observationMemoBytes,
  parseObservation,
  reconcile,
  walletVersion,
  memoDiagnostics,
  type Observation,
  type RequestEvidence,
} from './reconcile'
import { githubIssue, matrixMarkdown, matrixRow, replayReport } from './exports'

const request: RequestEvidence = {
  address: 'utest1-PRIVATE-RECEIVER-ADDRESS',
  amountZatoshi: 100_001n,
  memo: new TextEncoder().encode('MRL-PRIVATE-CODE'),
  walletBuild: 'Zingo PC 3.0.0-207',
}
const display = (text: string) => ({ encoding: 'WALLET_TEXT', text }) as const
const field = (bytes: Uint8Array) => {
  const padded = Buffer.alloc(512)
  padded.set(bytes)
  return { encoding: 'ZIP302_FIELD', base64url: padded.toString('base64url') } as const
}
const chain = {
  proof_source: 'VALIDATING_NODE',
  consensus_branch_id: '42e13092',
  block_height: 4_737_005,
  block_hash: 'ab'.repeat(32),
  tip_height: 4_737_006,
  tip_hash: 'cd'.repeat(32),
  confirmations: 2,
  checked_at_utc: '2026-12-14T00:00:00Z',
} as const
const output = {
  pool: 'ORCHARD',
  output_index: 1,
  recipient_account_ref: 'private-B',
  direction: 'INCOMING',
  is_change: false,
} as const
const observation: Observation = {
  schemaVersion: 2,
  source: 'LOCAL_WALLET_DB',
  network: 'TESTNET',
  walletBuild: 'zcash-devtool@8e760fe8',
  amountZatoshi: '100001',
  memo: display('MRL-PRIVATE-CODE'),
  output,
  chain,
  txid: 'b1'.repeat(32),
}

describe('observation schema', () => {
  it('uses a closed validated shape and discards claimed verdicts and private notes', () => {
    const parsed = parseObservation(
      JSON.stringify({
        ...observation,
        seed: 'do not retain',
        uri: 'zcash:secret',
        payload: 'PAYLOAD_MISMATCH',
        binding: 'AMBIGUOUS',
        inclusion: 'PENDING',
      }),
    )
    expect(parsed).toEqual(observation)
    expect(reconcile(request, parsed)).toMatchObject({
      payload: 'PAYLOAD_MATCH',
      binding: 'BOUND',
      inclusion: 'CONFIRMED',
    })
  })

  it.each([
    ['network', 'MAINNET'],
    ['status', 'SETTLED'],
    ['source', 'LIVE_TESTNET'],
    ['source', 'RECORDED_TESTNET'],
    ['source', 'LOCAL_WATCHER'],
    ['amountZatoshi', '010'],
    ['amountZatoshi', 100001],
    ['amountZatoshi', '2100000000000001'],
    ['walletBuild', 'x'.repeat(97)],
    ['txid', 'not a transaction ID'],
    ['txid', 'AB'.repeat(32)],
    ['chain', { ...chain, block_height: 4.73 }],
    ['chain', { ...chain, tip_hash: 'xyz' }],
    ['chain', { ...chain, checked_at_utc: 'yesterday' }],
    ['chain', { ...chain, checked_at_utc: '2026-02-31T12:00:00Z' }],
    ['chain', { ...chain, proof_source: 'EXPLORER' }],
    ['chain', { ...chain, confirmations: -1 }],
    ['output', { ...output, pool: 'SAPLING' }],
    ['output', { ...output, output_index: -1 }],
    ['output', { ...output, direction: 'SEND' }],
    ['output', { ...output, is_change: true }],
    ['schemaVersion', 1],
    ['memo', { encoding: 'RAW_BYTES' }],
    ['memo', display('é'.repeat(257))],
    ['memo', display('\uD800')],
    ['memo', undefined],
    ['chain', undefined],
  ])('rejects invalid %s without echoing its value', (key, value) => {
    expect(() => parseObservation({ ...observation, [key]: value })).toThrow(/Invalid observation:/)
  })

  it('accepts the upper canonical bound and lowercase txid', () => {
    expect(parseObservation({ ...observation, amountZatoshi: '2100000000000000' })).toMatchObject({
      amountZatoshi: '2100000000000000',
      txid: observation.txid,
    })
  })

  it('retains exact Unicode text including a leading BOM and trailing space', () => {
    const text = '\uFEFFé '
    const parsed = parseObservation({ ...observation, memo: display(text) })
    expect(observationMemoBytes(parsed)).toEqual(new TextEncoder().encode(text))
  })

  it('accepts exactly 512 canonical bytes and refuses padded, partial or conflicting representations', () => {
    const memo = field(Uint8Array.of(65))
    expect(observationMemoBytes(parseObservation({ ...observation, memo }))).toEqual(
      Uint8Array.of(65, ...new Uint8Array(511)),
    )
    for (const base64url of ['QQ', memo.base64url + '=', memo.base64url.slice(0, -1) + 'B', 'A'.repeat(684)])
      expect(() => parseObservation({ ...observation, memo: { ...memo, base64url } })).toThrow('memo')
    expect(() => parseObservation({ ...observation, memo: { ...memo, text: 'A' } })).toThrow('memo')
  })
})

describe('reconciliation', () => {
  it('labels display text separately from raw byte matches', () => {
    expect(reconcile(request, observation)).toMatchObject({
      status: 'MATCH',
      codes: [],
      amountDiff: false,
      memoDiff: false,
      rawBytes: 'NOT_COMPARED',
      displayText: 'DISPLAY_TEXT_MATCH',
    })
  })
  it.each(['short', 'trailing\0', 'trailing\0\0', ''])('pads %j to the ZIP-302 field width', (text) => {
    const memo = new TextEncoder().encode(text)
    expect(reconcile({ ...request, memo }, { ...observation, memo: field(memo) })).toMatchObject({
      status: 'MATCH',
      rawBytes: 'RAW_BYTES_MATCH',
      displayText: 'DISPLAY_TEXT_MATCH',
      codes: [],
    })
    expect(
      reconcile({ ...request, memo }, { ...observation, memo: display(text.replace(/\0+$/, '')) }),
    ).toMatchObject({ status: 'MATCH', rawBytes: 'NOT_COMPARED', displayText: 'DISPLAY_TEXT_MATCH' })
  })
  it('distinguishes empty text and 0xF6 no memo', () => {
    expect(
      reconcile({ ...request, memo: new Uint8Array() }, { ...observation, memo: field(Uint8Array.of(0xf6)) }),
    ).toMatchObject({
      payload: 'PAYLOAD_MISMATCH',
      rawBytes: 'RAW_BYTES_MISMATCH',
      displayText: 'NOT_COMPARED',
    })
  })
  it.each([
    ['plain', 'plain\0'],
    ['plain\0', 'plain\0'],
    ['plain\0\0', 'plain\0'],
    ['', '\0\0'],
  ])('compares ZIP-302 display text for %j with literal wallet text %j', async (expected, actual) => {
    const draft = { ...request, memo: new TextEncoder().encode(expected) }
    const receipt = { ...observation, memo: display(actual) }
    const verdict = reconcile(draft, receipt)
    expect(verdict).toMatchObject({
      status: 'MISMATCH',
      payload: 'PAYLOAD_MISMATCH',
      displayText: 'DISPLAY_TEXT_MISMATCH',
      rawBytes: 'NOT_COMPARED',
      memoDiff: true,
      codes: ['MEMO_MISMATCH'],
    })
    const { fingerprints } = await buildRedactedReport(draft, receipt, verdict)
    expect(fingerprints.requestMemo).not.toEqual(fingerprints.observationMemo)
  })
  it('preserves interior NULs and strips only expected field padding for display comparison', async () => {
    const draft = { ...request, memo: Uint8Array.of(65, 0, 66, 0) }
    const receipt = { ...observation, memo: display('A\0B') }
    const verdict = reconcile(draft, receipt)
    expect(verdict.displayText).toBe('DISPLAY_TEXT_MATCH')
    const { fingerprints } = await buildRedactedReport(draft, receipt, verdict)
    expect(fingerprints.requestMemo).toBe(fingerprints.observationMemo)
  })
  it('catches a single nonzero mutation in the last padding byte', () => {
    const bytes = new Uint8Array(512)
    bytes.set(request.memo)
    bytes[511] = 1
    expect(reconcile(request, { ...observation, memo: field(bytes) })).toMatchObject({
      status: 'MISMATCH',
      codes: ['MEMO_MISMATCH'],
      rawBytes: 'RAW_BYTES_MISMATCH',
    })
  })
  it('keeps a CSV match unbound regardless of supplied status, coordinates or verdict', () => {
    const data = parseObservation({
      ...observation,
      source: 'CSV_HINT',
      status: 'CONFIRMED',
      payload: 'PAYLOAD_MATCH',
      binding: 'BOUND',
      inclusion: 'CONFIRMED',
    })
    expect(reconcile(request, data)).toMatchObject({
      status: 'NEEDS_RECHECK',
      payload: 'PAYLOAD_MATCH',
      binding: 'UNBOUND',
      inclusion: 'UNKNOWN',
      codes: ['NO_CONFIRMATION_METADATA'],
    })
    expect(reconcile(request, { ...data, memo: display('unrelated') }).payload).toBe('NOT_COMPARED')
  })
  it('keeps distinct mismatch codes and treats trailing spaces as real differences', () => {
    expect(
      reconcile(request, { ...observation, amountZatoshi: '100000', memo: display('MRL-PRIVATE-CODE ') }),
    ).toMatchObject({
      status: 'MISMATCH',
      codes: ['AMOUNT_MISMATCH', 'MEMO_MISMATCH', 'MEMO_WHITESPACE_CHANGED'],
      amountDiff: true,
      memoDiff: true,
    })
  })
  it('does not treat txid or height as delivery of amount or memo', () => {
    expect(reconcile(request, { ...observation, amountZatoshi: null, memo: null })).toMatchObject({
      status: 'NEEDS_RECHECK',
      payload: 'NOT_COMPARED',
      codes: ['AMOUNT_MISSING', 'MEMO_MISSING'],
    })
  })
  it('distinguishes a deliberate empty memo from missing evidence', () => {
    const empty = { ...request, memo: new Uint8Array() }
    expect(reconcile(empty, { ...observation, memo: display('') }).status).toBe('MATCH')
    expect(reconcile(empty, { ...observation, memo: null }).status).toBe('NEEDS_RECHECK')
  })
  it('handles missing or unconfirmed data without a false pass', () => {
    expect(reconcile(null, observation)).toMatchObject({ status: 'PENDING', codes: ['REQUEST_INVALID'] })
    expect(reconcile(request, null)).toMatchObject({ status: 'PENDING', codes: ['NO_OBSERVATION'] })
    expect(reconcile(request, { ...observation, status: 'PENDING' })).toMatchObject({
      status: 'PENDING',
      inclusion: 'PENDING',
      codes: ['UNCONFIRMED'],
    })
    expect(reconcile(request, { ...observation, status: 'NEEDS_RECHECK' })).toMatchObject({
      status: 'NEEDS_RECHECK',
      codes: ['RECHECK_REQUESTED'],
    })
    expect(
      reconcile(request, { ...observation, chain: { ...chain, proof_source: 'LIGHTWALLETD_ONLY' } }),
    ).toMatchObject({ payload: 'PAYLOAD_MATCH', binding: 'BOUND', inclusion: 'SERVER_REPORTED' })
  })
  it('retains a payload result when the supplied branch fails validation', async () => {
    const input = { ...observation, chain: { ...chain, consensus_branch_id: '00000000' } }
    const verdict = reconcile(request, input)
    expect(verdict).toMatchObject({
      status: 'NEEDS_RECHECK',
      payload: 'PAYLOAD_MATCH',
      binding: 'BOUND',
      inclusion: 'UNKNOWN',
      codes: ['BRANCH_MISMATCH'],
    })
    const report = await buildRedactedReport(request, input, verdict)
    expect(report.observation?.branch).toBe('OTHER')
    expect(matrixRow(report).mismatchCode).toBe('BRANCH_MISMATCH')
  })
  it('distinguishes repeat import from duplicate candidates', () => {
    expect(reconcile(request, observation, observation)).toMatchObject({
      status: 'DUPLICATE',
      notices: ['DUPLICATE_OBSERVATION'],
    })
    expect(reconcile(request, { ...observation, matchCount: 2 })).toMatchObject({
      status: 'DUPLICATE',
      codes: ['DUPLICATE_CANDIDATES'],
    })
    expect(
      reconcile(
        request,
        { ...observation, chain: { ...chain, confirmations: 3, tip_height: 4737007 } },
        observation,
      ).status,
    ).toBe('MATCH')
  })
  it('requires recheck when a mined payment moves, regresses or contradicts NU8', () => {
    expect(reconcile(request, { ...observation, chain: { ...chain, block_height: 4725999 } }).codes).toEqual([
      'PRE_NU8',
    ])
    expect(
      reconcile(
        request,
        { ...observation, chain: { ...chain, block_height: 4737004, confirmations: 3 } },
        observation,
      ),
    ).toMatchObject({ inclusion: 'REGRESSED', codes: ['BLOCK_CHANGED'] })
    expect(
      reconcile(
        request,
        {
          ...observation,
          chain: { ...chain, confirmations: 1, tip_height: chain.block_height, tip_hash: chain.block_hash },
        },
        observation,
      ),
    ).toMatchObject({ inclusion: 'REGRESSED', codes: ['CONFIRMATION_REGRESSED'] })
    expect(reconcile(request, { ...observation, memo: display('changed') }, observation)).toMatchObject({
      status: 'NEEDS_RECHECK',
      codes: ['OBSERVATION_CHANGED', 'MEMO_MISMATCH'],
    })
  })
  it.each([0, 1])('requires a newer node check after a drop from 2 to %i confirmations', (confirmations) => {
    const history = new Map()
    const checked_at_utc = '2026-12-14T00:01:00Z'
    const reduced = confirmations === 0
      ? { block_height: null, block_hash: null }
      : { tip_height: chain.block_height, tip_hash: chain.block_hash }
    const regression = { ...observation, chain: { ...chain, ...reduced, confirmations, checked_at_utc } }
    const recheck = { status: 'NEEDS_RECHECK', inclusion: 'REGRESSED', binding: 'BOUND' }
    expect(reconcile(request, observation, history).status).toBe('MATCH')
    expect(reconcile(request, regression, history)).toMatchObject(recheck)
    expect(reconcile(request, observation, history)).toMatchObject(recheck)
    const tied = { ...observation, chain: { ...chain, checked_at_utc } }
    expect(reconcile(request, tied, history)).toMatchObject(recheck)
    const fresh = { ...observation, chain: { ...chain, checked_at_utc: '2026-12-14T00:01:01Z' } }
    expect(reconcile(request, fresh, history)).toMatchObject({ status: 'MATCH', inclusion: 'CONFIRMED' })
  })
  it('keeps the confirmed block and latest regression time across pending and missing rows', () => {
    const history = new Map()
    reconcile(request, observation, history)
    const pending = { ...chain, block_height: null, block_hash: null, confirmations: 0 }
    for (const checked_at_utc of ['2026-12-14T00:02:00Z', '2026-12-14T00:01:00Z'])
      reconcile(request, { ...observation, chain: { ...pending, checked_at_utc } }, history)
    reconcile(request, { ...observation, output: null, chain: null, matchCount: 0 }, history)
    const stale = { ...observation, chain: { ...chain, checked_at_utc: '2026-12-14T00:01:30Z' } }
    expect(reconcile(request, stale, history).inclusion).toBe('REGRESSED')
    const moved = { ...chain, block_hash: 'ef'.repeat(32), checked_at_utc: '2026-12-14T00:03:00Z' }
    expect(reconcile(request, { ...observation, chain: moved }, history).codes).toEqual(['BLOCK_CHANGED'])
  })
  it('flags a changed recipient account for the same bound output', () => {
    const other = { ...observation, output: { ...output, recipient_account_ref: 'other-B' } }
    expect(reconcile(request, other, observation)).toMatchObject({
      status: 'NEEDS_RECHECK', inclusion: 'REGRESSED', codes: ['OBSERVATION_CHANGED'],
    })
  })
  it('never reports MATCH for a regressed simulation', () => {
    const simulated = { ...observation, source: 'SIMULATED', reason: 'BLOCK_CHANGED' } as const
    expect(reconcile(request, simulated)).toMatchObject({
      status: 'NEEDS_RECHECK', binding: 'UNBOUND', inclusion: 'REGRESSED', payload: 'PAYLOAD_MATCH',
    })
  })
  it('detects a same-height reorg across interleaved outputs and pools', () => {
    const history = new Map()
    reconcile(request, observation, history)
    const moved = { ...observation, chain: { ...chain, block_hash: 'ef'.repeat(32) } }
    for (const patch of [
      { output: { ...output, output_index: 2 } },
      { output: { ...output, pool: 'IRONWOOD' as const } },
      { txid: 'cc'.repeat(32) },
    ])
      expect(reconcile(request, { ...moved, ...patch }, history).inclusion).toBe('CONFIRMED')
    expect(reconcile(request, moved, history)).toMatchObject({
      status: 'NEEDS_RECHECK',
      inclusion: 'REGRESSED',
      codes: ['BLOCK_CHANGED'],
    })
  })
  it('keeps regression as the primary reason after a repeated pending file', () => {
    const history = new Map()
    reconcile(request, observation, history)
    const pending = { ...observation, status: 'PENDING' as const, chain: null }
    const first = reconcile(request, pending, history)
    expect(first.codes[0]).toBe('CONFIRMATION_REGRESSED')
    expect(reconcile(request, pending, history)).toEqual({ ...first, notices: ['DUPLICATE_OBSERVATION'] })
  })
  it('regresses when the block disappears with zero confirmations and no supplied status', () => {
    const history = new Map()
    reconcile(request, observation, history)
    const pending = {
      ...observation,
      chain: { ...chain, block_height: null, block_hash: null, confirmations: 0 },
    }
    expect(reconcile(request, pending, history)).toMatchObject({ inclusion: 'REGRESSED', notices: [] })
    const repeated = reconcile(request, pending, history)
    expect(repeated.codes[0]).toBe('CONFIRMATION_REGRESSED')
    expect(repeated.notices).toEqual(['DUPLICATE_OBSERVATION'])
  })
  it('names zero confirmations and empty watcher results precisely', () => {
    expect(reconcile(request, { ...observation, chain: { ...chain, confirmations: 0 } })).toMatchObject({
      inclusion: 'PENDING',
      codes: ['ZERO_CONFIRMATIONS'],
    })
    expect(reconcile(request, { ...observation, matchCount: 0 }).codes).toEqual(['NO_MATCHING_OUTPUT'])
  })
})

describe('missing output rechecks', () => {
  const missing: Observation = {
    ...observation,
    reason: 'NO_MATCHING_OUTPUT',
    status: 'PENDING',
    matchCount: 0,
    output: null,
    chain: null,
    memo: null,
    amountZatoshi: null,
  }
  const regression = {
    status: 'NEEDS_RECHECK',
    inclusion: 'REGRESSED',
    codes: ['CONFIRMATION_REGRESSED', 'NO_MATCHING_OUTPUT'],
  }
  it('withdraws confirmation and refuses the stale positive until a newer node check', () => {
    const history = new Map()
    expect(reconcile(request, observation, history).inclusion).toBe('CONFIRMED')
    const keys = [...history.keys()]
    expect(reconcile(request, missing, history)).toMatchObject({
      ...regression, payload: 'NOT_COMPARED', binding: 'UNBOUND', notices: [],
    })
    expect([...history.keys()]).toEqual(keys)
    expect(history.get(keys[0]).verdict.inclusion).toBe('REGRESSED')
    expect(reconcile(request, observation, history)).toMatchObject({
      status: 'NEEDS_RECHECK', inclusion: 'REGRESSED', notices: [],
    })
    const checked_at_utc = new Date(Date.parse(chain.checked_at_utc) + 1000).toISOString()
    const fresh = { ...observation, chain: { ...chain, checked_at_utc } }
    expect(reconcile(request, fresh, history)).toMatchObject({ status: 'MATCH', inclusion: 'CONFIRMED' })
  })
  it('keeps a repeated empty result distinct from reimporting a stale positive', () => {
    const history = new Map()
    reconcile(request, observation, history)
    const empty = { ...missing, reason: undefined }
    expect(reconcile(request, empty, history)).toMatchObject(regression)
    expect(reconcile(request, empty, history)).toMatchObject({
      ...regression, notices: ['DUPLICATE_OBSERVATION'],
    })
    const server = { ...observation, chain: { ...chain, proof_source: 'LIGHTWALLETD_ONLY' as const } }
    expect(reconcile(request, server, history)).toMatchObject({
      status: 'NEEDS_RECHECK', inclusion: 'SERVER_REPORTED',
    })
    expect(reconcile(request, observation, history).inclusion).toBe('REGRESSED')
  })
  it('handles a direct previous observation and a reason without a row count', () => {
    expect(reconcile(request, { ...missing, matchCount: undefined }, observation)).toMatchObject(regression)
    expect(reconcile(request, missing)).toMatchObject({ status: 'PENDING', codes: ['NO_MATCHING_OUTPUT'] })
  })
  it('still detects a changed block at the same height after a missing row', () => {
    const history = new Map()
    reconcile(request, observation, history)
    reconcile(request, missing, history)
    const checked_at_utc = new Date(Date.parse(chain.checked_at_utc) + 1000).toISOString()
    const block_hash = chain.block_hash.split('').reverse().join('')
    const moved = { ...observation, chain: { ...chain, checked_at_utc, block_hash } }
    expect(reconcile(request, moved, history)).toMatchObject({
      inclusion: 'REGRESSED', status: 'NEEDS_RECHECK', codes: ['BLOCK_CHANGED'],
    })
  })
  it('does not invalidate a different transaction, account, output or an uncorrelated hint', () => {
    const history = new Map()
    reconcile(request, observation, history)
    for (const patch of [
      { txid: null },
      { txid: chain.block_hash },
      { source: 'CSV_HINT' as const },
      { source: 'SIMULATED' as const },
      { output: { ...output, recipient_account_ref: 'other' } },
      { output: { ...output, output_index: output.output_index + 1 } },
    ]) expect(reconcile(request, { ...missing, ...patch }, history).inclusion).toBe('PENDING')
    expect(reconcile(request, observation, history)).toMatchObject({
      status: 'DUPLICATE', inclusion: 'CONFIRMED',
    })
  })
})

describe('redacted exports', () => {
  it('retains build and evidence type but removes private data from all formats', async () => {
    const report = await buildRedactedReport(request, observation, reconcile(request, observation))
    expect(report.observation).toMatchObject({
      source: 'LOCAL_WALLET_DB',
      walletBuild: observation.walletBuild,
      epoch: 'NU8',
      branch: 'NU8',
      confirmationTier: 'CONFIRMED',
    })
    expect(report.senderWalletBuild).toBe(request.walletBuild)
    expect(report.fingerprints.requestMemo).toMatch(/^[a-f0-9]{64}$/)
    expect(report.fingerprints.requestMemo).toBe(report.fingerprints.observationMemo)
    const row = matrixRow(report)
    const replay = await replayReport({ ...report, observation: { ...report.observation!, ...chain } })
    for (const body of [
      JSON.stringify(report),
      githubIssue(report),
      JSON.stringify(row),
      matrixMarkdown([row]),
      JSON.stringify(replay),
    ]) {
      for (const value of [
        request.address,
        String(request.amountZatoshi),
        observation.txid!,
        'MRL-PRIVATE-CODE',
        output.recipient_account_ref,
        chain.block_hash,
        chain.tip_hash,
        chain.checked_at_utc,
        '4737005',
        '4737006',
      ])
        expect(body).not.toContain(value)
      expect(body).not.toMatch(/"salt"|block_?height|tip_?height|confirmations/i)
    }
  })
  it('withholds compact account UUIDs in both wallet build labels', async () => {
    const recipient_account_ref = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const compact = recipient_account_ref.replaceAll('-', '').toUpperCase()
    const input = { ...observation, output: { ...output, recipient_account_ref }, walletBuild: compact }
    const sender = { ...request, walletBuild: 'Zingo@' + compact }
    const report = await buildRedactedReport(sender, input, reconcile(sender, input))
    expect(report.senderWalletBuild).toBeNull()
    expect(report.observation?.walletBuild).toBeNull()
  })
  it('uses fresh hashes and drops private data smuggled into free-form fields', async () => {
    const input = parseObservation({
      ...observation,
      reason: 'zcash:PRIVATE_URI',
      walletBuild: 'PRIVATE WALLET',
      txid: null,
    })
    const verdict = reconcile(request, input)
    const a = await buildRedactedReport(request, input, verdict)
    const b = await buildRedactedReport(request, input, verdict)
    expect(a.fingerprints.receiver).not.toEqual(b.fingerprints.receiver)
    expect(a.observation?.walletBuild).toBeNull()
    expect(JSON.stringify(a)).not.toMatch(/PRIVATE (?:URI|WALLET)|PRIVATE_URI/)
  })
  it('shows mismatch codes and source for simulations without claiming confirmation', async () => {
    const input: Observation = { ...observation, source: 'SIMULATED', memo: display('different') }
    const report = await buildRedactedReport(request, input, reconcile(request, input))
    expect(report.observation?.source).toBe('SIMULATED')
    expect(report.verdict).toMatchObject({
      status: 'MISMATCH',
      codes: ['MEMO_MISMATCH'],
      inclusion: 'UNKNOWN',
    })
    expect(report.fingerprints.requestMemo).not.toBe(report.fingerprints.observationMemo)
  })
  it.each([
    'SYNC_FAILED',
    'ENHANCE_FAILED',
    'AMBIGUOUS_CSV_MATCH',
    'CSV_MEMO_UNAVAILABLE',
    'NO_MATCHING_OUTPUT',
    'NO_CONFIRMATION_METADATA',
    'BRANCH_MISMATCH',
    'PRE_NU8',
    'BLOCK_CHANGED',
    'CONFIRMATION_REGRESSED',
  ])('preserves %s across JSON, Markdown and Matrix', async (reason) => {
    const input = parseObservation({
      ...observation,
      source: 'CSV_HINT',
      txid: null,
      output: null,
      chain: null,
      reason,
      stdout: 'private stdout',
      status: 'NEEDS_RECHECK',
    })
    const report = await buildRedactedReport(request, input, reconcile(request, input))
    const row = matrixRow(report)
    for (const body of [
      JSON.stringify(report),
      githubIssue(report),
      JSON.stringify(row),
      matrixMarkdown([row]),
    ]) {
      expect(body).toContain(reason)
      expect(body).not.toMatch(/RECHECK_REQUESTED|private stdout/)
    }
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
    const nfd = { ...observation, memo: display('Cafe\u0301 MRL') }
    const verdict = reconcile(nfc, nfd)
    expect(verdict.codes).toEqual(['MEMO_MISMATCH', 'MEMO_UNICODE_NORMALIZED'])
    const issue = githubIssue(await buildRedactedReport(nfc, nfd, verdict))
    expect(issue).toContain('Likely cause')
    expect(issue).not.toContain('Caf')
  })
})
