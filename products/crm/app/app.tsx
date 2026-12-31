import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import { Dialog } from "./dialog.tsx";
import { Header } from "./header.tsx";
import { ImportPeople } from "./import-people.tsx";
import { Outside } from "./login.tsx";
import { Modal } from "./modal.tsx";
import { withoutNames } from "./names.ts";
import { PageOf } from "./pages.tsx";
import { Sidebar } from "./sidebar.tsx";
import { alertIn, alertOf } from "./state.ts";
import { numbers, page, tell, workspace } from "./store.ts";

const EVERY = 20_000;

/** Asks for everything when it opens, when somebody comes back to the page, and when some time has passed. */
export function App() {
  useEffect(() => {
    const sync = () => {
      if (!document.hidden) tell({ is: "sync" });
    };
    sync();
    const timer = setInterval(sync, EVERY);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, []);
  const { loaded, failure } = useAtomValue(page);
  if (loaded) return <Desk />;
  return (
    <Outside
      asksToken={failure?.code === "unauthorized"}
      message={failure?.message ?? ""}
    />
  );
}

/** What one member works on. Somebody else gets their own, because the page is opened again for them. */
function Desk() {
  const model = useAtomValue(page);
  const w = useAtomValue(workspace);
  const outlook = useAtomValue(numbers);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") tell({ is: "escape" });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!model.loaded || !w || !outlook) return null;
  const { ended, dialog, menu, notice } = model;
  const { me } = model.loaded;
  const said = alertOf(model);
  return (
    <div className="shell">
      {!ended && (
        <Sidebar
          w={w}
          me={me}
          page={model.page}
          due={outlook.due.length}
          shown={menu}
        />
      )}
      {!ended && menu && (
        <button
          type="button"
          className="scrim"
          aria-label="Close navigation"
          onClick={() => tell({ is: "close menu" })}
        />
      )}
      {!ended && (
        <main>
          <Header model={model} writes={w.me.role === "editor"} />
          <article>
            {said && <p role="alert">{said}</p>}
            <PageOf model={model} w={w} outlook={outlook} />
          </article>
        </main>
      )}
      {notice && <div role="status">{notice}</div>}
      {dialog && (
        <Modal ended={ended} name={w.me.name}>
          {dialog.mode === "import" ? (
            <ImportPeople
              dialog={dialog}
              ended={ended}
              busy={model.saving !== undefined}
              error={alertIn(model, dialog)}
            />
          ) : (
            <Dialog
              // Its fields belong to it, and not to the next one.
              key={dialog.id}
              w={ended ? withoutNames(w) : w}
              dialog={dialog}
              busy={model.saving !== undefined}
              error={alertIn(model, dialog)}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
