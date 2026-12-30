import { $, dialog, input, run } from "./dom.ts";

/** The dialog that gives the address and the token for an agent. */
$("connect").onclick = () =>
  run(async () => {
    const response = await fetch("/connect");
    if (!response.ok || response.redirected) throw Error("Sign in again to connect.");
    const { address, key }: { address: string; key: string | null } = await response.json();
    input("endpoint").value = address;
    $("keyField").hidden = !key;
    $("copy").hidden = !key;
    input("agentKey").value = key || "";
    $("advice").textContent = key
      ? "Keep the token private. Anyone with it has agent access to this workspace."
      : "Sign in through the MCP client and select the same organization.";
    $("copy").textContent = "Copy token";
    dialog("agents").showModal();
  });
$("copy").onclick = () =>
  run(async () => {
    const key = input("agentKey");
    try {
      await navigator.clipboard.writeText(key.value);
      $("copy").textContent = "Copied";
    } catch {
      key.type = "text";
      key.select();
    }
  });
$("done").onclick = () => dialog("agents").close();
dialog("agents").onclose = () => {
  input("agentKey").value = "";
  input("agentKey").type = "password";
};
