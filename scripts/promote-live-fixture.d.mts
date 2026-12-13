import type {RedactedReport} from '../src/reconcile'
export function promote(file:string, destination?:string, expectedFile?:string): Promise<RedactedReport>
