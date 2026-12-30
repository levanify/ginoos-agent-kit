/** Small helpers for the page. Nothing here knows about video. */

/** The element with this id. Name its class to use more than every element has. */
export function $(id: string): HTMLElement;
export function $<T extends HTMLElement>(id: string, kind: new () => T): T;
export function $(id: string, kind: new () => HTMLElement = HTMLElement) {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw Error(`studio.html has no ${kind.name} #${id}`);
  return el;
}
export const input = (id: string) => $(id, HTMLInputElement);
export const select = (id: string) => $(id, HTMLSelectElement);
export const dialog = (id: string) => $(id, HTMLDialogElement);
export const enable = (id: string, enabled: boolean) => {
  $(id).toggleAttribute("disabled", !enabled);
};

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
export function button(text: string, action: () => unknown, cls?: string) {
  const b = node("button", text, cls);
  b.type = "button";
  b.onclick = () => run(action);
  return b;
}
export function download(name: string, address: string) {
  const a = node("a");
  a.href = address;
  a.download = name;
  a.click();
}

export function say(message: string, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}
export const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
let working = false;
const waiting: (() => unknown)[] = [];
export const busy = () => working;
/** Runs what a click asks for, one at a time, and shows what went wrong. */
export function run(action: () => unknown) {
  if (working) return;
  working = true;
  Promise.resolve()
    .then(action)
    .catch((error) => say(reason(error), true))
    .finally(() => {
      working = false;
      const next = waiting.shift();
      if (next) run(next);
    });
}
/** The same for what must not get lost when something else is running: it waits for its turn. */
export function runNext(action: () => unknown) {
  if (working) waiting.push(action);
  else run(action);
}

export const round = (n: number) => Math.round(n * 1000) / 1000;
export const pad = (n: number) => String(n).padStart(2, "0");
export const timecode = (t: number) =>
  [Math.floor(t / 60), Math.floor(t % 60), Math.floor((t % 1) * 24)].map(pad).join(":");
