// Remembers the last `size` results by key, dropping the least recently used.
export function memo<K, V>(
  size: number,
  compute: (key: K) => V,
): (key: K) => V {
  const seen = new Map<K, V>();
  return (key) => {
    let value = seen.get(key);
    if (value === undefined) value = compute(key);
    else seen.delete(key);
    seen.set(key, value);
    if (seen.size > size) seen.delete(seen.keys().next().value!);
    return value;
  };
}
