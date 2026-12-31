import { ChevronDown, Menu, Plus, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { kinds } from "../src/model.ts";
import { singular } from "./names.ts";
import type { Model } from "./model.ts";
import { tell } from "./store.ts";

export function Header({
  model: { query, choosing, pipeline },
  writes,
}: {
  model: Model;
  /** Not somebody who only views. */
  writes: boolean;
}) {
  const finder = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        finder.current?.focus();
      }
    };
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".new")))
        tell({ is: "click elsewhere" });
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
        onClick={() => tell({ is: "open menu" })}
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
          onChange={(event) =>
            tell({ is: "search", query: event.target.value })
          }
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => tell({ is: "search", query: "" })}
          >
            <X size={16} />
          </button>
        ) : (
          <kbd>⌘ K</kbd>
        )}
      </label>
      {writes && (
        <div className="new">
          <button
            type="button"
            className="primary"
            onClick={() => tell({ is: "press New" })}
          >
            <Plus size={17} />
            New
            <ChevronDown size={14} />
          </button>
          {choosing && (
            <div className="dropdown">
              {kinds.map((kind) => (
                <button
                  type="button"
                  key={kind}
                  onClick={() =>
                    tell({
                      ...{ is: "create", kind },
                      draft: kind === "deals" ? { pipeline } : {},
                    })
                  }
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
