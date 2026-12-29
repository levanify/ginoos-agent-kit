window.attachPanel = ({ html, args, result }) => {
  const frame = document.querySelector("iframe");
  window.messages = [];
  const post = (data) =>
    frame.contentWindow.postMessage({ jsonrpc: "2.0", ...data }, "*");
  window.addEventListener("message", async (e) => {
    if (e.source !== frame.contentWindow || e.data?.jsonrpc !== "2.0") return;
    const { method, id, params } = e.data;
    if (method === "ui/initialize")
      post({
        id,
        result: {
          protocolVersion: "2026-01-26",
          hostInfo: { name: "Kit test", version: "1" },
          hostCapabilities: { serverTools: {}, message: {} },
          hostContext: {
            displayMode: "fullscreen",
            availableDisplayModes: ["inline", "fullscreen"],
            theme: "light",
          },
        },
      });
    else if (method === "ui/notifications/initialized") {
      post({
        method: "ui/notifications/tool-input",
        params: { arguments: args },
      });
      post({ method: "ui/notifications/tool-result", params: result });
    } else if (method === "tools/call") {
      const result = await window.runTool(params);
      post(
        result === "lost"
          ? { id, error: { code: -32000, message: "Not delivered" } }
          : { id, result },
      );
    } else if (method === "ui/notifications/size-changed") {
      // As a chat that shows the panel between two messages.
      if (frame.dataset.fits) frame.style.height = params.height + "px";
    } else if (id !== undefined) {
      if (method === "ui/message") window.messages.push(params.content[0].text);
      post({ id, result: {} });
    }
  });
  frame.srcdoc = html;
};
