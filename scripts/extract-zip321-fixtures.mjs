import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const bytes=readFileSync(new URL('../fixtures/upstream/zip-0321.rst',import.meta.url));
if (createHash('sha256').update(bytes).digest('hex') !== '0b45f783fadd9b1684119de265283e036cb8967c42c436771dae9e3c059a5bd2') throw Error('Wrong ZIP-321 source revision');
const lines=bytes.toString('utf8').split(/\r?\n/);
const spans=[[333,333],[340,340],[347,350],[367,367],[373,373],[379,379],[386,386],[388,388],[394,394],[395,395],[396,396],[403,403],[411,413]];
const official=spans.map(([a,b],i)=>({id:'O'+String(i+1).padStart(2,'0'), lines:[a,b],uri:lines.slice(a-1,b).map(s=>s.trim()).join('')}));
if (official.some(x=>!x.uri.startsWith('zcash:'))) throw Error('ZIP-321 source line mismatch');
const S=official[0].uri.slice(6).split('?')[0], T=official[1].uri.split('=')[1].split('&')[0];
const U='utest1jha9q2fwxjug08svdhza6jgmvvfdqyujqes80kj2gpmjsytcltjsslzpjj5gy8z2958yhdlqn4568jeu5d9fec6yme4rh3g4lqvvkjh8';
const memo=n=>Buffer.alloc(n,0x41).toString('base64url');
const derived=[
  ['D01','zcash:'+U+'?amount=0.001&memo=TVJMLTIwMjYxMjEyLUEtQg'],
  ['D02',official[0].uri+'&req-future=1'], ['D03',official[0].uri+'&future=1'],
  ['D04','zcash:'+S+'?amount=0.000000001'], ['D05','zcash:NOT_A_ZCASH_ADDRESS?amount=1'],
  ['D06','zcash:'+S+'?amount=1&memo='+memo(512)], ['D07','zcash:'+S+'?amount=1&memo='+memo(513)],
  ['D08','zcash:'+T+'?amount=1&memo=QQ'], ['D09','zcash:'+S+'?amount=1&memo=QQ=='], ['D10',official[0].uri+'&memo=QQ'],
].map(([id,uri])=>({id,uri}));
writeFileSync(new URL('../fixtures/zip321.json',import.meta.url),JSON.stringify({source:'https://github.com/zcash/zips/blob/7b9e678ff3eabf8514f9d0e32cfbf11b27e12696/zips/zip-0321.rst#L328-L438',addresses:{S,T,U},official,derived},null,2)+'\n');
