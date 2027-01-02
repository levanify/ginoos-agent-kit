/** The server as it is built, with one organization in it, for the failure tests. They start it as a process of its own. */
import { createHash, randomInt } from "node:crypto";
import { until } from "@miso-agent-stack/testing";
import { ready } from "@miso-agent-stack/testing/program";
import pg from "pg";

const { PORT, DATABASE_URL, CALLERS } = process.env;
const origin = `http://127.0.0.1:${PORT}`;
const OWNER_KEY = "owner-key-for-the-failure-tests";
Object.assign(process.env, {
  ...{ APP_ORIGIN: origin, OWNER_KEY, MASTER_KEY: Buffer.alloc(32, "master").toString("base64") },
  ...{ CREDITS: "on", TRUST_PROXY: "1" },
});
// @ts-expect-error -- it is the built server, which starts when it is read.
await import("../../dist/main.js");
const answers = () =>
  fetch(`${origin}/healthz`).then(
    ({ ok }) => ok,
    () => false,
  );
await until(answers, { what: "the server answers", within: 50_000 });

/** Wrong keys are counted for each address, so each of them has one. */
let addresses = 0;
const from = (who: Record<string, string>) => {
  addresses += 1;
  return { ...who, "x-forwarded-for": `203.0.113.${addresses}` };
};
const bearer = (key: string) => from({ authorization: `Bearer ${key}` });
const project = (id: string, secret = `secret_${id}`) =>
  from({ authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` });
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

const signedIn = await fetch(`${origin}/signin`, {
  ...{ method: "POST", redirect: "manual" },
  // These are counted too, and it starts often on one database.
  headers: { origin, "x-forwarded-for": `10.1.${randomInt(256)}.${randomInt(256)}` },
  body: new URLSearchParams({
    ...{ with: "owner-key", key: OWNER_KEY, name: "Olive", email: "olive@example.com" },
  }),
});
const owner = signedIn.headers
  .getSetCookie()
  .map((cookie) => cookie.split(";")[0])
  .join("; ");

/** The same each time, and also when eight servers do it at once on one database. */
const SEED = `
  INSERT INTO organizations (id, name, created_at, credits)
    VALUES ('org_acme', 'Acme', '2026-01-01T00:00:00.000Z', 1000000000) ON CONFLICT DO NOTHING;
  INSERT INTO memberships (organization_id, person_id, role, joined_at)
    SELECT 'org_acme', id, 'admin', '2026-01-01T00:00:00.000Z' FROM auth_user ON CONFLICT DO NOTHING;
  INSERT INTO projects (id, name, url, resource, scopes, secret_hash, created_at, kind, handle) VALUES
    ('prj_kit', 'Kit', 'https://kit.example.com/', 'https://kit.example.com/mcp', '["read","write"]',
      '${hash("secret_prj_kit")}', '2026-01-01T00:00:00.000Z', 'gateway', NULL),
    ('prj_boards', 'Boards', 'https://boards.example.com/', 'https://boards.example.com/mcp',
      '["read","write"]', '${hash("secret_prj_boards")}', '2026-01-01T00:00:00.000Z', 'work', 'boards')
    ON CONFLICT DO NOTHING;
  INSERT INTO connections (id, person_id, project_id, organization_id, key_hash, name, scopes, created_at, last_used_at)
    SELECT 'con_kit', id, 'prj_kit', 'org_acme', '${hash("aak_kit")}', 'An agent', '["read","write"]',
      '2026-01-01T00:00:00.000Z', NULL FROM auth_user ON CONFLICT DO NOTHING;
  -- That it was used is written down once a minute, and not by whoever uses it next.
  UPDATE connections SET last_used_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
`;
const database = new pg.Client({ connectionString: DATABASE_URL });
await database.connect();
await database.query(SEED);
const { rows } = await database.query("SELECT id FROM auth_user");
await database.end();

const wrongKey = bearer("owner-key-of-another-server-here");
const [kit, boards] = [project("prj_kit"), project("prj_boards")];
const callers = {
  operator: {
    able: bearer(OWNER_KEY),
    without: { "the owner key": wrongKey },
    nobody: kit,
    elsewhere: bearer("owner-key-of-one-more-server"),
    losing: bearer(OWNER_KEY),
  },
  projects: {
    able: kit,
    without: { "its secret": project("prj_kit", "secret_of_another") },
    nobody: wrongKey,
    elsewhere: boards,
    losing: boards,
  },
};
ready({
  origin,
  callers: callers[CALLERS === "operator" ? "operator" : "projects"],
  more: { owner, ownerKey: OWNER_KEY, person: rows[0].id },
});
