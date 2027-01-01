import { antigravity } from "./antigravity.js";
import { claudeCode } from "./claude-code.js";
import { codex } from "./codex.js";
import { copilot } from "./copilot.js";
import { cursor } from "./cursor.js";
import { geminiCli } from "./gemini-cli.js";
import { museCode } from "./muse-code.js";
import type { Host, HostId } from "./types.js";

export const HOSTS: Record<HostId, Host> = {
  "claude-code": claudeCode,
  codex,
  antigravity,
  cursor,
  "gemini-cli": geminiCli,
  copilot,
  "muse-code": museCode,
};
const isHost = (id: string): id is HostId => Object.hasOwn(HOSTS, id);
export const hostFor = (id: string): Host | undefined => (isHost(id) ? HOSTS[id] : undefined);
export * from "./types.js";
