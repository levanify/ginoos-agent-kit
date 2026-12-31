/** Whether an answer is there as a whole, and how long it is. What takes longer is a stream, and somebody still reads it. */
import type { Entry } from "./underway.ts";

/** Not every host has `setImmediate`. */
const soon = () =>
  new Promise<undefined>((resolve) => {
    if (typeof setImmediate === "function") setImmediate(resolve, undefined);
    else setTimeout(resolve, 0);
  });
type Bytes = Uint8Array<ArrayBuffer>;

/**
 * A text or bytes come out of a `Response` as one part, and then it is at its end. What takes longer is a real
 * stream: `read` goes on from where this stopped looking.
 */
async function lookInto(body: ReadableStream<Bytes>, most: number) {
  const reader = body.getReader();
  const parts: Bytes[] = [];
  let next: ReturnType<typeof reader.read> | undefined;
  let ended = false;
  while (parts.length < most) {
    next = reader.read();
    // A stream that breaks says so to whoever reads on.
    const read = await Promise.race([next.catch(() => undefined), soon()]);
    if (read?.done) ended = true;
    if (!read || read.done) break;
    parts.push(read.value);
    next = undefined;
  }
  const read = async () => {
    const part = parts.shift();
    if (part) return part;
    const { done, value } = await (next ?? reader.read());
    next = undefined;
    return done ? undefined : value;
  };
  return { parts, ended, read, cancel: (reason: unknown) => reader.cancel(reason) };
}
const isLive = (headers: Headers) => headers.get("content-type") === "text/event-stream";

/** So that a browser shows how much of a download is left. */
export async function withLength(response: Response): Promise<Response> {
  const { body, headers, status, statusText } = response;
  if (!body || headers.has("content-length") || isLive(headers)) return response;
  const { parts, ended, read, cancel } = await lookInto(body, 2);
  const all = new Headers(headers);
  const length = parts.reduce((sum, { byteLength }) => sum + byteLength, 0);
  if (ended) all.set("content-length", `${length}`);
  const pull = async (controller: ReadableStreamDefaultController<Bytes>) => {
    const part = await read();
    if (part) controller.enqueue(part);
    else controller.close();
  };
  // Nothing is read before somebody wants it.
  const rest = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
  return new Response(rest, { status, statusText, headers: all });
}

/** The same answer. The entry ends when all of it is read, when it breaks or is called off, or when its time is up. */
export async function untilRead(
  response: Response,
  { cut, rest, leave }: Entry,
): Promise<Response> {
  const { body, status, statusText, headers } = response;
  if (!body) {
    leave();
    return response;
  }
  const isStream = headers.has("content-length") || isLive(headers);
  const { parts, ended, read, cancel } = await lookInto(body, isStream ? 0 : 2);
  if (ended) {
    leave();
    return new Response(new Blob(parts), { status, statusText, headers });
  }
  rest();
  let stop = () => {};
  const over = () => {
    cut.removeEventListener("abort", stop);
    leave();
  };
  const counted = new ReadableStream<Bytes>(
    {
      start(controller) {
        stop = () => {
          controller.error(new Error("This was closed before it was done."));
          over();
          cancel("closed").catch(() => {});
        };
        if (cut.aborted) stop();
        else cut.addEventListener("abort", stop);
      },
      async pull(controller) {
        try {
          const part = await read();
          if (cut.aborted) return;
          if (part) return controller.enqueue(part);
          controller.close();
        } catch (error) {
          if (!cut.aborted) controller.error(error);
        }
        over();
      },
      cancel(reason) {
        over();
        return cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(counted, { status, statusText, headers });
}
