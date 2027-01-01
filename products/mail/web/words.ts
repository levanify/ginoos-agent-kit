// How the page writes things.
import type { Address } from "../src/types.ts";

export const addresses = (a: readonly Address[]) => a.map((x) => x.email).join(", ");
/** What a person is told about messages that the provider could not give. */
export const missingText = (count: number) =>
  (count === 1 ? "1 message is" : count + " messages are") +
  " missing. The provider could not give " +
  (count === 1 ? "it" : "them") +
  " yet.";
export const size = (n: number) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? Math.ceil(n / 1024) + " KB"
      : (n / 1048576).toFixed(1) + " MB";
/** What a person wrote into a field of a form. */
export const written = (form: FormData, field: string) => {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
};
export const stamp = (n: number) =>
  new Date(n).toLocaleDateString() === new Date().toLocaleDateString()
    ? new Date(n).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : new Date(n).toLocaleDateString("en-US", { month: "short", day: "numeric" });
