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
export interface WatchObservation {
  schemaVersion: 1;
  source: 'LOCAL_WATCHER';
  network: 'TESTNET';
  walletBuild: string;
  status: 'CONFIRMED' | 'PENDING' | 'NEEDS_RECHECK';
  amountZatoshi?: string;
  memoText?: string;
  memoEncoding?: 'WALLET_TEXT';
  matchCount?: number;
  reason: string;
}
export function parseWalletCsv(csv: string): WalletRow[];
export function observeRows(rows: WalletRow[], options: Criteria): WatchObservation;
export function collectObservation(options: WatchOptions, run?: (binary: string, args: string[]) => Promise<string>): Promise<WatchObservation>;
export function parseOptions(argv: string[]): WatchOptions | { help: true };
