/** A way to a server on which answers can stop, as when a cable is cut: nobody says that the connection is gone. */
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";

export async function startSilent(url: string) {
  const { hostname, port } = new URL(url);
  const sockets = new Set<Socket>();
  let after: RegExp | undefined;
  let fell = Promise.withResolvers<void>();
  const listener = createServer({ noDelay: true }, (client) => {
    const server = connect(Number(port), hostname);
    let isSilent = false;
    for (const socket of [client, server])
      sockets.add(socket.on("error", () => {}).on("close", () => sockets.delete(socket)));
    client.on("data", (part: Buffer) => {
      if (isSilent) return;
      server.write(part);
      if (!after?.test(String(part))) return;
      after = undefined;
      isSilent = true;
      fell.resolve();
    });
    server.on("data", (part: Buffer) => {
      if (!isSilent) client.write(part);
    });
    client.on("close", () => server.destroy());
  });
  await once(listener.listen(0, "127.0.0.1"), "listening");
  const own = (listener.address() as AddressInfo).port;
  return {
    url: Object.assign(new URL(url), { host: `127.0.0.1:${own}` }).href,
    /** The next connection that asks this still passes it on, and nothing more in either direction. The others go on. */
    after(asked: RegExp): Promise<void> {
      fell = Promise.withResolvers();
      after = asked;
      return fell.promise;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => listener.close(done));
    },
  };
}
