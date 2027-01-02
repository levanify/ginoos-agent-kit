/** Another program, which workflows and hooks send to. What is for /silent never gets an answer. */
import { once } from "node:events";
import { createServer } from "node:http";

/** What it was sent. */
export const heard: string[] = [];
const server = createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += String(part);
  if (request.url === "/silent") return;
  heard.push(body);
  response.statusCode = request.url === "/broken" ? 500 : 200;
  response.end();
}).listen(0);
await once(server, "listening");
server.unref();
const address = server.address();
export const port = typeof address === "object" ? address?.port : undefined;

const numbers = new Map<string, number>();
/** Another number for each text, and always the same for one. */
export function numberOf(text: string): number {
  const nth = numbers.get(text) ?? numbers.size;
  numbers.set(text, nth);
  return nth;
}
/** Another address of that program for each text, so that a list of hosts shows which of them it is about. */
export const hostOf = (text: string) => `127.0.1.${(numberOf(text) % 250) + 1}:${port}`;
