import type { Observation, Verdict } from '../src/reconcile';
export interface WalletRow {
  action: 'RECEIVE' | 'SEND';
  mined: boolean;
  amountZatoshi: string;
  memoText: string;
}
export interface Criteria {
  walletBuild: string;
  amountZatoshi: string;
  memoText: string;
  allowAmountOnly?: boolean;
}
export interface WatchOptions extends Criteria {
  devtool: string;
  wallet: string;
  server: string;
  out?: string;
}
export type WatchObservation = Observation & Pick<Verdict, 'payload' | 'binding' | 'inclusion'> & {
  source: 'CSV_HINT';
  status: 'PENDING' | 'NEEDS_RECHECK';
};
export function parseWalletCsv(csv: string): WalletRow[];
export function observeRows(rows: WalletRow[], options: Criteria): WatchObservation;
export function collectObservation(options: WatchOptions, run?: (binary: string, args: string[]) => Promise<string>): Promise<WatchObservation>;
export function parseOptions(argv: string[]): WatchOptions | { help: true };
