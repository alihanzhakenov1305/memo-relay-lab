declare module 'virtual:recording' {
  const value: import('./reconcile').RedactedReport | null;
  export default value;
}
