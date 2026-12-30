import { ChevronDown, Menu, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Kind, kinds } from "../src/client.ts";
import { singular } from "./names.ts";

export function Header({
  query,
  search,
  openMenu,
  create,
}: {
  query: string;
  search: (query: string) => void;
  openMenu: () => void;
  /** Not there for somebody who only views. */
  create: ((kind: Kind) => void) | undefined;
}) {
  const finder = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        finder.current?.focus();
      }
    };
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".new")))
        setOpen(false);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("click", click);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("click", click);
    };
  }, []);
  return (
    <header>
      <button
        type="button"
        className="mobile"
        onClick={openMenu}
        aria-label="Navigation"
      >
        <Menu />
      </button>
      <label className="search">
        <Search size={18} />
        <input
          ref={finder}
          placeholder="Search your workspace"
          value={query}
          onChange={(event) => search(event.target.value)}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => search("")}
          >
            <X size={16} />
          </button>
        ) : (
          <kbd>⌘ K</kbd>
        )}
      </label>
      {create && (
        <div className="new">
          <button
            type="button"
            className="primary"
            onClick={() => setOpen(!open)}
          >
            <Plus size={17} />
            New
            <ChevronDown size={14} />
          </button>
          {open && (
            <div className="dropdown">
              {kinds.map((kind) => (
                <button
                  type="button"
                  key={kind}
                  onClick={() => {
                    setOpen(false);
                    create(kind);
                  }}
                >
                  {singular[kind]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </header>
  );
}
