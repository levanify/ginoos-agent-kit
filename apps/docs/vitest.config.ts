import { tests } from "@miso-agent-stack/testing/vitest";

export default tests({
  unit: ["tests/*.test.ts"],
  // They start commands that ask many websites, one after the other.
  nightly: { include: ["tests/nightly/*.test.ts"], minutes: 20 },
});
