/** What a computer or a runner needs to work. Everything else is a setting of somebody, and changes what a test sees. */
const NEEDED =
  /^(PATH|HOME|USER|LOGNAME|SHELL|PWD|TMPDIR|TMP|TEMP|TZ|LANG|LC_.+|TERM|COLORTERM|FORCE_COLOR|NO_COLOR|CI|GITHUB_ACTIONS|RUNNER_TEMP|NODE_(OPTIONS|ENV|PATH|TEST_.+|V8_COVERAGE|EXTRA_CA_CERTS)|SSL_CERT_(FILE|DIR)|TSX_.+|PNPM_HOME|XDG_(RUNTIME_DIR|CACHE_HOME)|DISPLAY|CHROMIUM|PLAYWRIGHT_.+|DOCKER_.+|TEST|TEST_.+|AGENT_KIT_TEST_COPIES|VITEST.*|RUNS|SHARD|UPDATE_.+|SYSTEMROOT|COMSPEC|PATHEXT|WINDIR|USERPROFILE|APPDATA|LOCALAPPDATA)$/i;
/** Vitest keeps what `import.meta.env` says there. */
const OF_VITEST = /^(MODE|DEV|PROD|SSR|BASE_URL)$/;

/**
 * Takes the settings, keys and proxies of this computer away, and the GIT_* of a hook that runs the tests. What is named
 * in `keep` stays, such as a setting for the tests themselves.
 */
export function cleanEnvironment(keep: Iterable<string> = [], env = process.env): void {
  const own = new Set(keep);
  for (const name of Object.keys(env)) {
    const isNeeded = NEEDED.test(name) || (env.VITEST !== undefined && OF_VITEST.test(name));
    if (!isNeeded && !own.has(name)) delete env[name];
  }
}
