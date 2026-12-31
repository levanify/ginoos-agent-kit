/** Says how long an answer is, where that is known without waiting, so that a browser shows how much of a download is left. */

const soon = () => new Promise<undefined>((resolve) => setImmediate(resolve, undefined));

/**
 * A text or bytes come out of a `Response` as one part, and then it is at its end. What takes longer is a real
 * stream: it goes on from where this stopped looking.
 */
export async function withLength(response: Response): Promise<Response> {
  const { body, headers, status, statusText } = response;
  if (!body || headers.has("content-length") || headers.get("content-type") === "text/event-stream")
    return response;
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let next: ReturnType<typeof reader.read> | undefined;
  let ended = false;
  while (parts.length < 2) {
    next = reader.read();
    // A stream that breaks says so to whoever reads on.
    const read = await Promise.race([next.catch(() => undefined), soon()]);
    if (read?.done) ended = true;
    if (!read || read.done) break;
    parts.push(read.value);
    next = undefined;
  }
  const rest = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const part = parts.shift();
        if (part) return controller.enqueue(part);
        const { done, value } = await (next ?? reader.read());
        next = undefined;
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Nothing is read before somebody wants it.
    { highWaterMark: 0 },
  );
  const all = new Headers(headers);
  const length = parts.reduce((sum, { byteLength }) => sum + byteLength, 0);
  if (ended) all.set("content-length", `${length}`);
  return new Response(rest, { status, statusText, headers: all });
}
