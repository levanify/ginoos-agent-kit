import { tests } from "@miso-agent-stack/testing/vitest";

/** How Git signs in and reaches GitHub here. The names have numbers, and one without the next makes Git stop. */
const ofGit = Object.keys(process.env).filter((name) => /^GIT_(CONFIG|SSH|SSL)/.test(name));

export default tests({
  unit: ["test/*.test.ts"],
  // `pnpm test:demo` starts the demo for them, and says with these where it is.
  demo: {
    include: ["test/integration/*.test.ts"],
    keep: ["DEMO_PORT", "DEMO_DATA", "DEMO_PRODUCTS"],
    minutes: 10,
  },
  // They install the products as people do: `SDKS_FROM`, and what a computer behind a proxy needs for that.
  installed: {
    include: ["test/installed/*.test.ts"],
    keep: ["SDKS_FROM", "HTTPS_PROXY", "NO_PROXY", ...ofGit],
    allow: ["github.com", "release-assets.githubusercontent.com"],
    minutes: 60,
  },
});
