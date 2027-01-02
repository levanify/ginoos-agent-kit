import { tests } from "@miso-agent-stack/testing/vitest";

const failures = "packages/server/test/failures/*.test.ts";
const inDocker = "packages/harnesses/test/sandbox/**/*.test.ts";
/**
 * These start the labs' own programs on this machine. On a Mac those may look into the keychain of
 * whoever runs the tests, and a window asks them for it. So there they run only when told to:
 * `pnpm test:sandbox` tests the same programs in Docker, which cannot reach a keychain.
 */
const programs = ["agy", "antigravity", "claude", "codex", "handoff", "live", "siblings"].map(
  (name) => `packages/harnesses/test/${name}.test.ts`,
);
const leaveOut = process.platform === "darwin" && !process.env.HARNESS_TEST_KEYCHAIN;
if (leaveOut) console.log("Leaving out the real harness programs. `pnpm test:sandbox` tests them.");

/** The real servers that `siblings.test.ts` is told of, which may be on the internet. */
const given: Record<string, { url: string }> = JSON.parse(
  process.env.HARNESS_TEST_SIBLINGS ?? "{}",
);

export default tests({
  unit: {
    include: ["{packages,examples}/*/test/**/*.test.ts"],
    exclude: [inDocker, failures, ...(leaveOut ? programs : [])],
    // Which real models or real servers to ask, for whoever wants that.
    keep: ["HARNESS_TEST_LIVE", "HARNESS_TEST_SIBLINGS"],
    allow: Object.values(given).map(({ url }) => new URL(url).hostname),
  },
  sandbox: [inDocker],
  failures: [failures],
});
