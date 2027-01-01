import { RegistryContext } from "@effect/atom-react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { registry } from "./store.ts";
import "./style.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <RegistryContext.Provider value={registry}>
      <App />
    </RegistryContext.Provider>,
  );
