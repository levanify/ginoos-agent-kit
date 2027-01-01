import { LogOut } from "lucide-react";
import type { Me, Workspace } from "../src/model.ts";
import { Avatar } from "../src/views.tsx";
import { signOut, switchTo } from "./browser.ts";
import { logo } from "./login.tsx";
import { icons, labels, type Page, pages } from "./names.ts";
import { tell } from "./store.ts";

export function Sidebar({
  w,
  me,
  page,
  due,
  shown,
}: {
  w: Workspace;
  me: Me;
  page: Page;
  /** How many follow-ups are due. */
  due: number;
  shown: boolean;
}) {
  return (
    <aside className={shown ? "shown" : ""}>
      {logo}
      {me.organizations.length > 1 ? (
        <select
          aria-label="Organization"
          value={me.organization}
          onChange={(event) => switchTo(event.target.value)}
        >
          {me.organizations.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <small>Workspace</small>
      )}
      {pages.map((each) => {
        const Icon = icons[each];
        return (
          <button
            type="button"
            key={each}
            className={each === page ? "selected" : ""}
            onClick={() => tell({ is: "visit", page: each })}
          >
            <Icon size={18} />
            {labels[each]}
            {each === "tasks" && due > 0 && <em>{due}</em>}
          </button>
        );
      })}
      <div className="identity">
        <Avatar name={w.me.name} />
        <span className="fill">
          <b>{w.me.name}</b>
          <small>{w.me.role}</small>
        </span>
        <button type="button" title="Sign out" onClick={() => void signOut()}>
          <LogOut size={17} />
        </button>
      </div>
    </aside>
  );
}
