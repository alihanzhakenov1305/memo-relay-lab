import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWalletCsv, observeRows, collectObservation } from './local-watcher.mjs';

const header = 'Date,Action,Symbol,Volume,Currency,Account,Total,Price,Fee,FeeCurrency,Memo';
const mined = '2026-12-13 00:15:00 +00:00:00';
const code = 'MRL-OFFLINE-DEMO';
const row = ({ date = mined, amount = '  0.00100000 TAZ', memo = code, action = 'RECEIVE', fee = '' } = {}) =>
  [date, action, 'TAZ', amount, 'USD', '481da702-1cdc-439c-bdb3-3e944110ca47 (MRL-B)', '', '', fee, 'TAZ', memo].join(',');
const csv = (...rows) => [header, ...rows, ''].join('\n');
const expected = { amountZatoshi:'100000', memoText:code, walletBuild:'zcash-devtool@8e760fe8' };
const read = (rows, extra) => observeRows(parseWalletCsv(csv(...rows)), { ...expected, ...extra });

test('exact UTF-8 tail keeps whitespace, commas, and literal quotes; BigInt amounts', () => {
  const memo = '  Привет, "TAZ"  ';
  assert.deepEqual(parseWalletCsv(csv(row({memo, fee:'  0.00010000 TAZ'}))), [
    {action:'RECEIVE', mined:true, amountZatoshi:'100000', memoText:memo},
  ]);
  assert.equal(parseWalletCsv(csv(row({amount:'123.45600001 TAZ'})))[0].amountZatoshi, '12345600001');
  assert.throws(() => parseWalletCsv(csv(row({ memo:'foo\nbroken' }))), /CSV_AMBIGUOUS/);
});

test('mined empty cell is unavailable with amount-only opt-in; no memo fields', () => {
  const out = read([row({memo:''})], {allowAmountOnly:true});
  assert.equal(out.status, 'NEEDS_RECHECK');
  assert.equal(out.reason, 'CSV_MEMO_UNAVAILABLE');
  assert.ok(!('memoText' in out) && !('memoEncoding' in out));
});

test('unmined empty cell remains pending and unavailable', () => {
  const out = read([row({date:'',memo:''})], {allowAmountOnly:true});
  assert.equal(out.status, 'PENDING');
  assert.equal(out.reason, 'CSV_MEMO_UNAVAILABLE');
  assert.ok(!('memoText' in out) && !('memoEncoding' in out));
});

test('missing date with text is pending and persists the observed text only', () => {
  const out = read([row({date:''})]);
  assert.equal(out.status, 'PENDING');
  assert.equal(out.memoText, code);
  assert.ok(!('txid' in out) && !('blockHeight' in out) && !('confirmations' in out));
});

test('default ignores nonmatching memo and SEND; exact mined output is confirmed', () => {
  assert.equal(read([row({memo:'other'}),row({action:'SEND'})]).status,'PENDING');
  assert.equal(read([row()]).status,'CONFIRMED');
  assert.equal(read([row()]).reason,'EXACT_CSV_OUTPUT');
});

test('duplicate exact rows count outputs, not invented txids', () => {
  const out = read([row(),row()]);
  assert.equal(out.matchCount,2);
  assert.ok(!('txid' in out));
});

test('mock executable calls exact ordered commands; no CSV accepted on preflight failure', async () => {
  const calls = [];
  const options = { ...expected, devtool:'/offline/mock-binary', wallet:'/offline/B', server:'testnet.example.invalid:443' };
  const run = async (binary,args) => {
    assert.equal(binary,options.devtool);
    calls.push(args);
    return args[3] === 'get-info' ? '{"chain_name":"test","chain_tip_height":4738278}'
      : args[3] === 'list-tx' ? csv(row()) : '';
  };
  const result = await collectObservation(options, run);
  assert.equal(result.status,'CONFIRMED');
  assert.deepEqual(calls, [
    ['wallet','-w',options.wallet,'get-info','-s',options.server],
    ['wallet','-w',options.wallet,'sync','-s',options.server],
    ['wallet','-w',options.wallet,'enhance','-s',options.server],
    ['wallet','-w',options.wallet,'list-tx','--mode','csv'],
  ]);
  const denied = await collectObservation(options, async (b,args) => {
    assert.equal(args[3],'get-info');
    return '{"chain_name":"main","chain_tip_height":4738278}';
  });
  assert.equal(denied.status,'NEEDS_RECHECK');
  assert.equal(denied.reason,'TESTNET_NU8_NOT_OBSERVED');
});
