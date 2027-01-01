/** What can go wrong with a service on the network, and a server under the clock of a test. */
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { type AddressInfo, connect, createServer as listen, type Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

export type Fault = "silent" | "half" | "cut" | "busy" | "refused";

/** Answers like `healthy`, except for the faults in `faults`: each is for one request, and the last one stays. */
export async function faulty(healthy: RequestListener) {
  const faults: Fault[] = [];
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    request.resume();
    const fault = faults.shift();
    switch (fault) {
      case "silent":
        return;
      case "half":
        response.writeHead(200, { "content-length": 100 }).write("half");
        return;
      case "cut":
        request.socket.destroy();
        return;
      case "busy":
        response.writeHead(503).end("<Code>SlowDown</Code>");
        return;
      case "refused":
        response.writeHead(403).end("<Code>AccessDenied</Code>");
        return;
      default:
        healthy(request, response);
    }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    faults,
    asked,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** In front of a server at this address, until `silence`. What is open then gets no more answers. */
export async function wire(to: string) {
  const target = new URL(to);
  const open = new Set<Socket>();
  let isSilent = false;
  const front = listen((client) => {
    const server = connect(Number(target.port), target.hostname);
    for (const [one, other] of [
      [client, server],
      [server, client],
    ] as const) {
      open.add(one);
      one.on("error", () => {}).on("close", () => other.destroy());
      one.on("data", (bytes) => isSilent || other.write(bytes));
    }
  }).listen(0, "127.0.0.1");
  await once(front, "listening");
  const { port } = front.address() as AddressInfo;
  return {
    url: Object.assign(new URL(to), { host: `127.0.0.1:${port}` }).href,
    silence: (is: boolean) => {
      isSilent = is;
    },
    close: () => {
      front.close();
      for (const socket of open) socket.destroy();
    },
  };
}

/** Moves the clock of the test until `done` holds. What goes over the network needs a moment of the real one. */
export const moveUntil = Effect.fnUntraced(function* (done: () => boolean, step = "10 seconds") {
  for (let moves = 0; !done(); moves++) {
    if (moves === 100) return yield* Effect.die(new Error("It never happened"));
    yield* Effect.promise(() => sleep(20));
    yield* TestClock.adjust(step as "10 seconds");
  }
});
