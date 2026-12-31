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
  b.onclick = () => action();
  return b;
}
export function download(name: string, address: string) {
  const a = node("a");
  a.href = address;
  a.download = name;
  a.click();
}

/** Leaves a field alone that has this value, because somebody may be typing in it. */
export const fill = (field: { value: string }, value: string) => {
  if (field.value !== value) field.value = value;
};
export const pad = (n: number) => String(n).padStart(2, "0");
export const timecode = (t: number) =>
  [Math.floor(t / 60), Math.floor(t % 60), Math.floor((t % 1) * 24)].map(pad).join(":");
