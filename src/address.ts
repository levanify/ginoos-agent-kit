/** Which addresses Kit speaks to, and which it can have itself. */
import { Result } from "effect";

/** Only HTTPS, or HTTP on this computer, and written as a browser would write it. */
export function endpoint(raw: string): Result.Result<string, string> {
  const wrong = Result.fail("Use a canonical HTTPS endpoint, or HTTP on loopback only");
  if (!URL.canParse(raw)) return wrong;
  const { protocol, hostname, username, password, search, hash, href } = new URL(raw);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  const isSafe = protocol === "https:" || (protocol === "http:" && isLoopback);
  if (!isSafe || username || password || search || hash || href !== raw) return wrong;
  return Result.succeed(href);
}
