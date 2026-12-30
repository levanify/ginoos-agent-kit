import { bind, link, settings } from "./access.js";
import { Store, dbPath } from "./store.js";
import { randomBytes, createHash } from "node:crypto";
process.umask(0o077);
const store = new Store(dbPath());
const [cmd, arg, role] = process.argv.slice(2);
if (cmd === "provision" && arg && role) {
  const config = settings(process.env);
  if (!config) throw Error("Supply the organization and project registration");
  store.db.exec("BEGIN IMMEDIATE");
  try {
    if (store.db.prepare("SELECT 1 FROM members LIMIT 1").get())
      throw Error("Use link for an existing workspace");
    bind(store.db, config.binding);
    const member = store.add(role, "editor");
    link(store.db, arg, member.id);
    store.db.exec("COMMIT");
    console.log(JSON.stringify({ id: member.id }));
  } catch (error) {
    store.db.exec("ROLLBACK");
    throw error;
  }
} else if (cmd === "bind") {
  const config = settings(process.env);
  if (!config)
    throw Error("Set CRM_ACCESS_ORGANIZATION and Agent Access settings");
  bind(store.db, config.binding);
} else if (cmd === "link" && arg && role) link(store.db, arg, role);
else if (cmd === "unlink" && arg)
  store.db.prepare("DELETE FROM kit_people WHERE person=?").run(arg);
else if (cmd === "list")
  console.table(
    store.db
      .prepare("SELECT id,name,role,token IS NOT NULL AS active FROM members")
      .all(),
  );
else if (cmd === "add" && arg)
  console.log(store.add(arg, role as "editor" | "viewer" | undefined));
else if ((cmd === "revoke" || cmd === "rotate") && arg) {
  const token = randomBytes(32).toString("hex");
  if (
    !store.db
      .prepare("UPDATE members SET token=? WHERE id=?")
      .run(
        cmd === "rotate"
          ? createHash("sha256").update(token).digest("hex")
          : null,
        arg,
      ).changes
  )
    throw Error("Unknown member");
  console.log(cmd === "rotate" ? token : "Revoked");
} else
  throw Error(
    "Expected bind | provision ACCESS_PERSON NAME | link ACCESS_PERSON MEMBER_ID | unlink ACCESS_PERSON | list | add NAME [viewer|editor] | rotate ID | revoke ID",
  );
store.db.close();
