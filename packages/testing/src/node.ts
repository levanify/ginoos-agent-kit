/** For Node's own test runner: `node --import @miso-agent-stack/testing/node --test`. */
import { after, afterEach } from "node:test";
import { isMainThread } from "node:worker_threads";
import { guard } from "./guard.ts";
import { blockInternet } from "./internet.ts";

// A worker gets the same `--import`, and has no tests.
if (isMainThread) guard({ afterEach, afterAll: after });
else blockInternet();
