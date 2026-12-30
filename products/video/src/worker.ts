import type { Media, Video } from "./engine.ts";
import type { Lease, Store } from "./store.ts";

export type Renderer = (
  video: Video,
  media: Media[],
  asset: (id: string) => Uint8Array,
) => Promise<Uint8Array>;

/** Renders what the lease is for and saves it. Keeps the lease while it works, and gives it back at the end. */
export async function encode(store: Store, render: Renderer, lease: Lease) {
  const { actor, video, revision } = lease;
  const heartbeat = setInterval(() => store.renew(lease), 15_000);
  heartbeat.unref();
  try {
    const cut = store.past(actor, video, revision);
    const bytes = await render(cut, store.assets(actor, video), (id) => store.asset(actor, video, id));
    store.save(lease, bytes);
    return bytes.length;
  } catch (error) {
    store.fail(lease);
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}
