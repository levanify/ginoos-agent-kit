import { Store, dbPath } from "./store.js";
import { randomBytes, createHash } from "node:crypto";
process.umask(0o077);
const store = new Store(dbPath());
const [cmd, arg, role] = process.argv.slice(2);
if (cmd === "list")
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
    "Expected list | add NAME [viewer|editor] | rotate ID | revoke ID",
  );
store.db.close();
