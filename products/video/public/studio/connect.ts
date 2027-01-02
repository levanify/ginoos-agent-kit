/** The dialog that gives the address and the token for an agent. */
import { bodyOf } from "./api.ts";
import { $, dialog, input } from "./dom.ts";

export async function connectAgent() {
  const response = await fetch("/connect");
  if (!response.ok || response.redirected) throw Error("Sign in again to connect.");
  const { address, key } = await bodyOf<{ address: string; key: string | null }>(response);
  input("endpoint").value = address;
  $("keyField").hidden = !key;
  $("copy").hidden = !key;
  input("agentKey").value = key || "";
  $("advice").textContent = key
    ? "Keep the token private. Anyone with it has agent access to this workspace."
    : "Sign in through the MCP client and select the same organization.";
  $("copy").textContent = "Copy token";
  dialog("agents").showModal();
}
$("copy").onclick = () => {
  const key = input("agentKey");
  navigator.clipboard.writeText(key.value).then(
    () => {
      $("copy").textContent = "Copied";
    },
    () => {
      key.type = "text";
      key.select();
    },
  );
};
$("done").onclick = () => dialog("agents").close();
dialog("agents").onclose = () => {
  input("agentKey").value = "";
  input("agentKey").type = "password";
};
