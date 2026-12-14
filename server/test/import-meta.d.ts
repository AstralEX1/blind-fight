// test/sealed-match.ts imports game/src/flow/model.ts, which (since S6) reaches game/src/league/rated.ts.
// That file uses Vite's import.meta.glob. The server typecheck has no Vite client types, so declare the one member.
interface ImportMeta {
  glob(pattern: string): Record<string, () => Promise<unknown>>;
}
