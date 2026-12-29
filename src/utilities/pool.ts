/**
 * Runs `task` over `items` with at most `size` at a time and returns the results in the order of `items`.
 * Every worker gets its own resource from `open`, which is always closed, also after an error.
 */
export async function runPool<T, R, W>(
  items: readonly T[],
  size: number,
  worker: { open: () => Promise<W>; close: (resource: W) => Promise<void> },
  task: (item: T, resource: W) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async (): Promise<void> => {
    const resource = await worker.open();
    try {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index] as T, resource);
      }
    } finally {
      await worker.close(resource);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(size, items.length)) }, run));
  return results;
}
