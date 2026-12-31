const kept = new WeakSet<Uint8Array>();
/** A copy that belongs to this package, so nobody makes a second one of a large file. */
export function keep(bytes: Uint8Array): Uint8Array {
  if (kept.has(bytes)) return bytes;
  // That of a Buffer would only be another view of the same bytes.
  const copy = Uint8Array.prototype.slice.call(bytes);
  kept.add(copy);
  return copy;
}
