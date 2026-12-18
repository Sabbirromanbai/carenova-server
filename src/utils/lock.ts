// Keyed in-process mutex: serializes slot create/edit and booking per
// doctor+date so concurrent requests cannot both pass the overlap check.
// (Single Render instance; DB unique indexes remain the cross-instance guard.)
const chains = new Map<string, Promise<unknown>>();
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  chains.set(key, prev.then(() => gate));
  await prev.catch(() => {});
  try { return await fn(); } finally { release(); }
}
