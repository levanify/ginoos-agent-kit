"use strict";
const work = document.getElementById("work"),
  statusLine = document.getElementById("status"),
  heading = document.querySelector("h1");
const node = (tag, text, klass) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = String(text);
  if (klass) n.className = klass;
  return n;
};
const row = (...parts) => {
  const r = node("div", null, "row");
  r.append(...parts);
  return r;
};
const button = (text, click, klass) => {
  const b = node("button", text, klass);
  b.onclick = () => run(click);
  return b;
};
/** An answer written for the agent: without what only the agent needs, and with `act(id)` in place of each id. */
function answer(content, ids, act) {
  const text = content.replace(/^<agent-\w+>\n.*\n/, "").replace(/\n?<\/agent-\w+>\s*$/, "");
  const shown = node("pre");
  if (resultIds !== undefined) {
    const present = new Set(resultIds.filter((id) => typeof id === "string" && id.length <= 180));
    const seen = new Set();
    const words = text.split(/([a-zA-Z0-9_]+(?:#\d+)?)/g);
    for (const word of words) {
      if (!present.has(word)) {
        shown.append(word);
        continue;
      }
      shown.append(...act(word));
      seen.add(word);
    }
    for (const id of present) if (!seen.has(id)) shown.append(" ", ...act(id));
    return shown;
  }
  let from = 0;
  for (const found of text.matchAll(ids)) {
    shown.append(text.slice(from, found.index), ...act(found[0]));
    from = found.index + found[0].length;
  }
  shown.append(text.slice(from));
  return shown;
}
const link = (text, id, click) => {
  const b = button(text, click, "link");
  b.setAttribute("aria-label", `${text} ${id}`);
  return b;
};
function input(label, value = "") {
  const i = node("input");
  i.value = value;
  i.placeholder = label;
  i.setAttribute("aria-label", label);
  return i;
}
const select = (label, entries, id, change) => {
  const s = node("select");
  s.setAttribute("aria-label", label);
  for (const option of entries) s.add(new Option(option.name, option.id, false, option.id === id));
  s.onchange = () => run(() => change(s.value));
  return s;
};
function say(message, error = false) {
  statusLine.textContent = message;
  statusLine.dataset.alert = error ? "yes" : "no";
}
let resultIds,
  writable = false,
  brainId,
  serial = 0,
  active = true,
  busy = false,
  dirty = false,
  loaded = false,
  blank = true,
  /** The last answer failed, so the next good one is drawn even if nothing changed: the warning has to go. */
  stale = false,
  checking = false,
  args = {},
  host = {},
  reload,
  receive,
  emptied,
  attempt,
  timer;
const pending = new Map();
/** What the names of the tools begin with where this is shown. Without Kit nothing. */
const prefix = document.querySelector('meta[name="agent-kit-tools"]')?.content ?? "";
/**
 * What went wrong with a request:
 * `refused`, the product said no and did nothing. `harmless` when that is about the request and not about access.
 * `unconfirmed`, nobody knows whether it was done.
 * `denied`, no answer from Kit. Access may be gone, so what is shown has to go too.
 */
const problem = (kind, message, harmless = false) =>
  Object.assign(Error(message), { kind, harmless });
/** Empties the panel, and hands back text that was not saved: it is the person's own. */
function clear() {
  const giveBack = unsaved();
  resultIds = [];
  brainId = undefined;
  writable = false;
  blank = true;
  work.replaceChildren();
  emptied?.();
  giveBack();
}
function unsaved() {
  const text = dirty && work.querySelector("[data-draft]")?.value;
  dirty = false;
  return () => {
    if (text) work.append(node("p", `Not saved: ${text}`));
  };
}
/** Shows the panel anew. */
function draw(...parts) {
  blank = false;
  stale = false;
  work.replaceChildren(...parts);
}
/** A field whose text would be missed. */
function draft(label, value) {
  const i = input(label, value);
  i.dataset.draft = "";
  i.addEventListener("input", () => (dirty = true));
  return i;
}
const post = (message) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(problem("unconfirmed", "No reply yet. Check the latest state before retrying."));
    }, 30000);
    pending.set(id, (message) => {
      clearTimeout(timeout);
      if (message.error)
        reject(problem("denied", "Connection unavailable. Check access and reopen."));
      else resolve(message.result);
    });
    post({ id, method, params });
  });
}
async function send(name, params) {
  const result = await request("tools/call", { name: prefix + name, arguments: params });
  if (!active) throw Error("Panel closed");
  return { result, text: unpack(result) };
}
function unpack(result) {
  const { kit, brain } = result._meta ?? {};
  const data = result.structuredContent;
  if (data?.contractVersion === 1) {
    const sources = Array.isArray(data.sources) ? data.sources : [];
    resultIds = [
      data.sourceId,
      ...sources.map((x) => x.sourceId),
      ...(Array.isArray(data.claims) ? data.claims : []),
    ]
      .filter(Boolean)
      .slice(0, 50);
  } else if (data?.personal === true)
    resultIds = Array.isArray(data.ids) ? data.ids.slice(0, 50) : [];
  else resultIds = undefined;
  if (kit?.writable !== undefined) writable = kit.writable === true;
  if (brain?.id) brainId = brain.id;
  const text = result.content?.find((c) => c.type === "text")?.text || "";
  if (result.isError)
    throw problem(
      kit?.unconfirmed ? "unconfirmed" : "refused",
      text || "Unable to open this item.",
      kit?.refused === "request",
    );
  return text;
}
/** Reads. Whatever was shown goes when access to it may be gone. */
async function look(name, params) {
  try {
    return await send(name, params);
  } catch (e) {
    if (e.kind === "denied" || (e.kind === "refused" && !e.harmless)) clear();
    throw e;
  }
}
async function tool(name, params) {
  try {
    return (await look(name, params)).text;
  } catch (e) {
    stale = true;
    throw e;
  }
}
const data = async (name, params) => JSON.parse(await tool(name, params));
/**
 * Writes. What people typed stays, and `check` reads again to find out whether they may still see the rest.
 */
async function change(name, params, check) {
  try {
    return (await send(name, params)).text;
  } catch (e) {
    if (e.kind !== "unconfirmed") await check();
    throw e;
  }
}
/** For products that know a change by its ID: the same change sent again keeps it, so it is made once. */
async function edit(name, params, check) {
  const key = JSON.stringify([name, params]);
  if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
  const text = await change(name, { ...params, changeId: attempt.id }, check);
  attempt = undefined;
  return JSON.parse(text);
}
function context(selection) {
  if (host.updateModelContext)
    request("ui/update-model-context", {
      content: [{ type: "text", text: JSON.stringify(selection) }],
    }).catch(() => {});
}
async function run(fn) {
  if (!active || busy) return;
  busy = true;
  work.inert = true;
  try {
    await fn();
  } catch (e) {
    say(e.message || "Could not load this item.", true);
  } finally {
    busy = false;
    work.inert = false;
  }
}
const soon = 5500,
  seldom = 30000;
/**
 * `read` runs also while somebody types, because access can end then. `show` waits until they are done.
 * A chat keeps many panels, and some apps take their calls one at a time. So one that nobody uses
 * and where nothing changes asks less and less, and one that is out of sight does not ask.
 */
function watch(read, show) {
  let last,
    pause = soon,
    seen = true;
  const next = (time) => {
    pause = time;
    clearTimeout(timer);
    if (active) timer = setTimeout(() => void check(), time + Math.floor(Math.random() * 300));
  };
  async function check() {
    if (document.hidden || !seen) return;
    let same = false;
    const again = async () => {
      const now = await read(),
        text = JSON.stringify(now);
      same = text === last;
      last = text;
      return now;
    };
    if (!busy && !checking) {
      if (!dirty && !work.contains(document.activeElement))
        await run(async () => show(await again()));
      else {
        checking = true;
        try {
          await again();
        } catch (e) {
          if (active) say(e.message, true);
        } finally {
          checking = false;
        }
      }
    }
    next(same ? Math.min(pause * 2, seldom) : soon);
  }
  const wake = () => {
    pause = soon;
    clearTimeout(timer);
    if (active) void check();
  };
  new IntersectionObserver((entries) => {
    const was = seen;
    seen = entries.at(-1).isIntersecting;
    if (seen && !was) wake();
  }).observe(document.documentElement);
  document.addEventListener("visibilitychange", wake);
  for (const use of ["pointerdown", "keydown"])
    document.addEventListener(use, () => {
      if (pause > soon) next(soon);
    });
  next(soon);
}
/** `onEmpty` puts back what holds nothing of the product, such as a search field. */
function boot(onOpen, onReload, onEmpty) {
  receive = onOpen;
  reload = onReload;
  emptied = onEmpty;
  document.querySelector("#refresh").onclick = () =>
    run(async () => {
      const giveBack = unsaved();
      await reload();
      giveBack();
    });
  addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.jsonrpc !== "2.0" || !active) return;
    const m = event.data;
    if (!m.method) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    } else if (m.method === "ui/notifications/tool-input" && !loaded)
      args = m.params?.arguments || {};
    else if (m.method === "ui/notifications/tool-result" && !loaded) {
      loaded = true;
      void run(() => receive(unpack(m.params)));
    } else if (m.method === "ui/notifications/host-context-changed") applyTheme(m.params);
    else if (m.method === "ui/resource-teardown") {
      active = false;
      clearTimeout(timer);
      for (const reject of pending.values()) reject({ error: true });
      pending.clear();
      resultIds = [];
      brainId = undefined;
      args = {};
      writable = false;
      work.replaceChildren();
      heading.textContent = "";
      say("");
      post({ id: m.id, result: {} });
    }
  });
  function applyTheme(info) {
    if (["light", "dark"].includes(info?.theme))
      document.documentElement.style.colorScheme = info.theme;
  }
  request("ui/initialize", {
    appInfo: { name: document.title, version: "1" },
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  })
    .then((info) => {
      host = info.hostCapabilities || {};
      applyTheme(info.hostContext);
      post({ method: "ui/notifications/initialized" });
      new ResizeObserver(() =>
        post({
          method: "ui/notifications/size-changed",
          params: { height: document.documentElement.offsetHeight },
        }),
      ).observe(document.documentElement);
    })
    .catch(() => say("Open in a compatible chat.", true));
}
