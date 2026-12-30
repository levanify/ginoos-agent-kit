const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const button = (text, action, cls) => {
  const b = node("button", text, cls);
  b.type = "button";
  b.onclick = () => run(action);
  return b;
};
const round = (n) => Math.round(n * 1000) / 1000;
const pad = (x) => String(x).padStart(2, "0");
const timecode = (t) => [Math.floor(t / 60), Math.floor(t % 60), Math.floor((t % 1) * 24)].map(pad).join(":");
let user,
  v,
  media = [],
  comments = [],
  role,
  player,
  playhead = 0,
  track = "scenes",
  index = 0,
  busy = false,
  dirty = false,
  renderState = "",
  playing = false,
  library = [],
  pending = false;
const editor = () => ["editor", "owner"].includes(role);
const path = () => "/videos/" + v.id;
const duration = () => v.scenes.reduce((sum, s) => sum + s.seconds, 0);
const start = (k, i) =>
  k === "scenes" ? v.scenes.slice(0, i).reduce((n, s) => n + s.seconds, 0) : v[k][i].start;
const selected = () => v?.[track][index];
const pct = (t) => (100 * t) / duration() + "%";
const asset = (s) => media.find((m) => m.id === s.asset);
function say(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    say(e.message, true);
  } finally {
    busy = false;
  }
}
async function api(url, body, headers = {}) {
  const binary = body instanceof File;
  const res = await fetch("/api" + url, {
    method: body ? "POST" : "GET",
    headers: { ...(body && { "Content-Type": binary ? body.type : "application/json" }), ...headers },
    body: binary ? body : JSON.stringify(body),
  });
  if (res.status === 401) {
    location.reload();
    throw Error("Sign in again.");
  }
  const data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error?.message || "Request failed"), { status: res.status });
  return data;
}
function tab(which) {
  for (const b of document.querySelectorAll("[data-tab]")) {
    const active = b.dataset.tab === which;
    b.classList.toggle("active", active);
    $(b.dataset.tab).hidden = !active;
  }
  if (which === "history") historyList().catch((e) => say(e.message, true));
}
for (const b of document.querySelectorAll("[data-tab]")) b.onclick = () => tab(b.dataset.tab);
async function projects() {
  library = (await api("/videos")).videos;
  $("library").replaceChildren(
    new Option("Projects", ""),
    ...library.map((item) => new Option(item.title, item.id)),
  );
  $("library").value = v?.id || "";
}
function stamp(t) {
  playhead = Math.min(Math.max(0, t), duration());
  $("time").textContent = timecode(playhead);
  $("head").style.left = pct(playhead);
}
function seek(t) {
  if (!v) return;
  stamp(Math.min(duration() - 0.001, t));
  if (player?.readyState || player?.duration) player.seek(playhead);
}
function preview() {
  player = document.createElement("hyperframes-player");
  const current = player;
  playing = false;
  $("play").textContent = "▶︎";
  player.addEventListener("ready", () => {
    if (player === current) seek(playhead);
  });
  player.addEventListener("timeupdate", () => {
    if (player === current && playing) stamp(player.currentTime);
  });
  player.addEventListener("error", () => say("Preview unavailable. Reload the cut.", true));
  for (const event of ["play", "pause", "ended"])
    player.addEventListener(event, () => {
      if (current !== player) return;
      playing = event === "play";
      $("play").textContent = playing ? "Ⅱ" : "▶︎";
      if (event === "ended") stamp(duration());
    });
  player.setAttribute("src-carries-runtime", "");
  player.setAttribute("src", "/api" + path() + "/preview?r=" + v.revision);
  $("stage").replaceChildren(player);
}
function toggle() {
  if (!player) return;
  if (playing) player.pause();
  else {
    if (playhead >= duration() - 0.01) seek(0);
    player.play();
  }
}
$("play").onclick = toggle;
$("next").onclick = () => seek(playhead + 1 / 24);
$("prev").onclick = () => seek(playhead - 1 / 24);
function clearDirty() {
  dirty = false;
  $("saved").textContent = "r" + v.revision + " · Saved";
}
function markDirty() {
  dirty = true;
  $("saved").textContent = "Unapplied";
}
function canLeave() {
  return !dirty || confirm("Discard unapplied changes?");
}
addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});
async function load(id, reset = false) {
  const data = await api("/videos/" + id + "/open");
  v = data.project;
  media = data.media;
  comments = data.comments;
  role = data.role;
  if (reset) {
    playhead = 0;
    track = "scenes";
    index = 0;
    $("note").value = "";
    tab("inspector");
  }
  if (!selected()) {
    track = "scenes";
    index = 0;
  }
  history.replaceState(null, "", "#" + v.id);
  $("title").hidden = false;
  $("title").value = v.title;
  $("title").disabled = !editor();
  document.title = v.title + " · Agent Video";
  $("role").textContent = role;
  $("source").disabled = false;
  $("comment").hidden = role === "viewer";
  $("share").replaceChildren();
  if (user.mode !== "me") {
    const share = node("agent-share");
    share.setAttribute("src", "/api" + path() + "/sharing");
    $("share").append(share);
  }
  for (const name of [
    "addCue",
    "importSubs",
    "upload",
    "addText",
    "addShape",
    "addOverlay",
    "duplicate",
    "remove",
    "split",
  ])
    $(name).disabled = !editor();
  $("saveSubs").disabled = !v.subtitles.length;
  clearDirty();
  renderMedia();
  inspector();
  timeline();
  notes();
  preview();
  await projects();
  await checkRender();
  if (!$("history").hidden) await historyList();
  say("Saved to workspace · " + v.scenes.length + " shots");
}
async function create(sample) {
  const body = sample
    ? {
        title: "Orbit studies",
        scenes: [
          { shape: "knot", color: "#ac93ff", background: "#110d25", seconds: 4, turns: 0.5 },
          { shape: "icosahedron", color: "#62e4c5", background: "#092421", seconds: 3, transition: "zoom" },
          { text: "Forms in motion", background: "#2a2050", seconds: 3, transition: "fade" },
        ],
        overlays: [{ text: "01   /   Orbital study", start: 0, seconds: 3.7, size: 36 }],
      }
    : { title: $("projectName").value };
  const org = $("organization").value;
  const result = await api("/videos", body, org ? { "X-Organization": org } : {});
  $("create").close();
  await load(result.id, true);
}
$("new").onclick = $("blank").onclick = () => {
  if (canLeave()) $("create").showModal();
};
$("example").onclick = () => run(() => create(true));
$("cancel").onclick = () => $("create").close();
$("setup").onsubmit = (e) => {
  e.preventDefault();
  run(() => create(false));
};
$("library").onchange = (e) => {
  const id = e.target.value;
  if (id && canLeave()) run(() => load(id, true));
  else e.target.value = v?.id || "";
};
$("reload").onclick = () =>
  run(() => {
    if (v && canLeave()) return load(v.id);
  });
$("source").onclick = () => location.assign("/api" + path() + "/source");
$("title").onchange = (e) =>
  run(() => {
    if (canLeave()) return save({ title: e.target.value });
    e.target.value = v.title;
  });
$("title").onkeydown = (e) => {
  if (e.key === "Enter") e.target.blur();
};
async function save(changes, route = "/edits") {
  const out = await api(path() + route, { revision: v.revision, ...changes });
  await load(out.id);
}
function choose(k, i, move = true) {
  if (!canLeave()) return;
  clearDirty();
  track = k;
  index = i;
  if (move) seek(start(k, i));
  timeline();
  inspector();
  tab("inspector");
}
function renderMedia() {
  $("assets").replaceChildren(
    ...media.map((m) => {
      const video = m.type === "video/mp4";
      const b = button(
        "",
        () =>
          add(video ? "scenes" : "audio", {
            asset: m.id,
            seconds: Math.min(10, Math.floor(m.duration * 1000) / 1000),
          }),
        "asset",
      );
      const label = node("div", m.name);
      label.append(node("small", m.duration.toFixed(2) + " s"));
      b.append(node("i", video ? "▶︎" : "♫"), label, node("span", "＋"));
      b.disabled = !editor();
      if (!editor()) return b;
      const wrap = node("div", undefined, "assetWrap");
      wrap.append(b);
      const clip = () => ({ asset: m.id, seconds: Math.min(10, Math.floor(m.duration * 1000) / 1000) });
      const tools = node("div", undefined, "row");
      if (video) tools.append(button("＋ Layer", () => add("overlays", clip())));
      if (m.hasAudio) {
        if (video) tools.append(button("＋ Audio", () => add("audio", clip())));
        tools.append(
          button("＋ Voiceover", () =>
            add("audio", { asset: m.id, kind: "voiceover", seconds: Math.floor(m.duration * 1000) / 1000 }),
          ),
        );
      }
      wrap.append(tools);
      return wrap;
    }),
  );
}
async function upload(files) {
  if (!editor()) throw Error("Open an editable project first.");
  const id = v.id;
  for (const file of files) {
    say("Importing " + file.name + "…");
    const type = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : file.type;
    const m = await api("/videos/" + id + "/media?name=" + encodeURIComponent(file.name), file, {
      "Content-Type": type,
    });
    media.push(m);
    renderMedia();
  }
  say("Media imported. Select a file to add it to the timeline.");
}
$("upload").onchange = (e) => {
  const files = Array.from(e.target.files);
  e.target.value = "";
  run(() => upload(files));
};
$("drop").ondragover = (e) => e.preventDefault();
$("drop").ondrop = (e) => {
  e.preventDefault();
  run(() => upload(e.dataTransfer.files));
};
async function add(k, s) {
  if (!editor() || !canLeave()) return;
  if (k !== "scenes") {
    s.start = playhead >= duration() - 0.125 ? 0 : round(playhead);
    s.seconds = Math.min(s.seconds, round(duration() - s.start));
  }
  const list = [...v[k], s];
  if (k === "subtitles") {
    list.sort((a, b) => a.start - b.start);
    const next = list[list.indexOf(s) + 1];
    if (next) s.seconds = Math.min(s.seconds, round(next.start - s.start));
    if (
      s.seconds < 0.125 ||
      v.subtitles.some((c) => s.start >= c.start && s.start < c.start + c.seconds - 1e-6)
    )
      throw Error("Move the playhead to a gap between subtitles.");
  }
  await save({ [k]: list });
  choose(k, list.indexOf(s));
}
$("addText").onclick = () =>
  run(() => add("scenes", { text: "New title", seconds: 3, background: "#302659" }));
$("addShape").onclick = () =>
  run(() => add("scenes", { shape: "knot", seconds: 4, color: "#a899ff", background: "#13122a" }));
$("addOverlay").onclick = () => run(() => add("overlays", { text: "New caption", seconds: 2 }));
$("addCue").onclick = () => run(() => add("subtitles", { text: "New subtitle", seconds: 2 }));
$("importSubs").onclick = () => {
  if (canLeave()) $("subtitleFile").click();
};
$("subtitleFile").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  run(async () => {
    if (file.size > 48000) throw Error("Use a subtitle file up to 48 KB.");
    if (v.subtitles.length && !confirm("Replace subtitles for this cut?")) return;
    await save({ text: await file.text() }, "/subtitles");
    choose("subtitles", 0);
  });
};
$("saveSubs").onclick = () =>
  run(async () => {
    const { text } = await api(path() + "/subtitles");
    const a = node("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/x-subrip" }));
    a.download = v.title + ".srt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  });
function inspector() {
  const s = selected(),
    box = $("inspector");
  const form = node("form");
  const draft = { ...s };
  const heading = node(
    "h3",
    { subtitles: "Subtitle", scenes: "Shot", overlays: "Overlay", audio: "Sound" }[track] +
      " " +
      pad(index + 1),
  );
  box.replaceChildren(heading, form);
  function field(key, label, choices) {
    if (!(key in s)) return;
    const wrapper = node("label", label),
      input = node(choices ? "select" : "input");
    if (choices) for (const val of choices) input.append(new Option(val, val));
    else if (["background", "color"].includes(key)) input.type = "color";
    else if (typeof s[key] === "number") {
      input.type = "number";
      input.step = "any";
      input.min = key === "turns" ? -8 : 0;
    } else input.maxLength = track === "subtitles" ? 120 : 80;
    input.name = key;
    input.value = s[key];
    input.disabled = !editor();
    input.required = true;
    input.oninput = () => {
      draft[key] = typeof s[key] === "number" ? input.valueAsNumber : input.value;
      markDirty();
    };
    wrapper.append(input);
    form.append(wrapper);
  }
  function pair(a, b) {
    const before = form.childElementCount;
    a();
    b();
    if (form.childElementCount - before === 2) {
      const row = node("div", undefined, "row");
      row.append(...Array.from(form.children).slice(-2));
      form.append(row);
    }
  }
  if (s.asset) form.append(node("small", asset(s)?.name));
  field("kind", "Audio role", ["music", "voiceover", "effects"]);
  field("text", "Text");
  field("shape", "Geometry", ["knot", "icosahedron", "torus"]);
  pair(
    () => field("start", "Start (s)"),
    () => field("seconds", "Duration (s)"),
  );
  pair(
    () => field("trim", "Source in (s)"),
    () => field("volume", "Volume (0–1)"),
  );
  pair(
    () => field("fadeIn", "Fade in (s)"),
    () => field("fadeOut", "Fade out (s)"),
  );
  pair(
    () => field("color", "Color"),
    () => field("background", "Background"),
  );
  field("turns", "Rotations");
  pair(
    () => field("x", "Left (%)"),
    () => field("y", "Top (%)"),
  );
  pair(
    () => field("width", "Width (%)"),
    () => field("opacity", "Opacity (0–1)"),
  );
  pair(
    () => field("size", "Size (px)"),
    () => field("position", "Placement", ["top", "center", "bottom"]),
  );
  pair(
    () => field("fit", "Framing", ["contain", "cover"]),
    () => field("brightness", "Brightness"),
  );
  field("effect", "Effect", ["none", "noir", "sepia", "vivid", "soft"]);
  field("transition", "Motion", ["cut", "fade", "zoom"]);
  if (editor()) {
    const apply = node("button", "Apply changes", "primary");
    form.append(apply);
    form.onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        const list = v[track].slice();
        list[index] = draft;
        await save({ [track]: list });
      });
    };
  }
}
function timeline() {
  $("length").textContent = timecode(duration());
  const width = +$("zoom").value;
  $("tracks").style.width = width * 100 + "%";
  const ticks = Math.ceil(width * 10);
  $("ruler").replaceChildren(
    ...Array.from({ length: ticks }, (_, i) => {
      const el = node("span", ((duration() * i) / ticks).toFixed(1) + "s");
      el.style.left = (100 * i) / ticks + "%";
      return el;
    }),
  );
  $("names").replaceChildren();
  $("lanes").replaceChildren();
  for (const [k, letter, label] of [
    ["subtitles", "C", "Captions"],
    ["overlays", "L", "Layers"],
    ["scenes", "V", "Picture"],
    ["audio", "A", "Sound"],
  ]) {
    if (k === "subtitles" && !v[k].length) continue;
    const lanes = [];
    for (const [i, s] of v[k].entries()) {
      const at = start(k, i);
      let n = lanes.findIndex((l) => l.end <= at + 0.00001);
      if (n < 0) {
        n = lanes.length;
        lanes.push({ end: 0, el: node("div", undefined, "lane " + k) });
      }
      lanes[n].end = at + s.seconds;
      const b = button("", () => choose(k, i), track === k && index === i ? "sel" : "");
      b.style.left = pct(at);
      b.style.width = pct(s.seconds);
      b.draggable = editor();
      b.ondragstart = (e) => e.dataTransfer.setData("text/plain", JSON.stringify({ k, i }));
      if (k === "scenes") {
        const thumb = node("i", s.shape ? "◇" : s.text ? "T" : "▶︎");
        thumb.style.background = s.background || "#25213d";
        thumb.style.color = s.color || "white";
        b.append(thumb);
      }
      b.title = s.text || s.shape || (s.kind === "voiceover" ? "Voice · " : "") + (asset(s)?.name || "Clip");
      b.append(node("b", b.title), node("small", round(s.seconds) + "s"));
      lanes[n].el.append(b);
    }
    if (!lanes.length) {
      const el = node("div", undefined, "lane " + k);
      el.append(
        node("span", k === "audio" ? "Add music or voice from your media bin" : "Add a text overlay"),
      );
      lanes.push({ el });
    }
    for (const [i, lane] of lanes.entries()) {
      const name = node("div", undefined, k);
      name.append(node("b", letter + (i + 1)), label);
      $("names").append(name);
      lane.el.ondragover = (e) => e.preventDefault();
      lane.el.ondrop = (e) => {
        e.preventDefault();
        const text = e.dataTransfer.getData("text/plain");
        const at = cursor(e);
        run(async () => {
          const moved = JSON.parse(text);
          if (moved.k !== k || !Number.isInteger(moved.i) || !v[k][moved.i] || !canLeave()) return;
          if (k === "scenes") {
            const to = v.scenes.findIndex((s, i) => at < start(k, i) + s.seconds);
            await save(
              { operations: [{ op: "move", index: moved.i, to: to < 0 ? v.scenes.length - 1 : to }] },
              "/cuts",
            );
            choose(k, to < 0 ? v.scenes.length - 1 : to);
          } else {
            const list = v[k].slice(),
              s = list[moved.i];
            list[moved.i] = { ...s, start: round(Math.min(at, duration() - s.seconds)) };
            await save({ [k]: list });
            choose(k, moved.i);
          }
        });
      };
      $("lanes").append(lane.el);
    }
  }
  stamp(playhead);
}
function cursor(e) {
  const rect = $("tracks").getBoundingClientRect();
  return Math.max(0, (duration() * (e.clientX - rect.left)) / rect.width);
}
$("ruler").onpointerdown = (e) => {
  if (v) {
    $("ruler").setPointerCapture(e.pointerId);
    seek(cursor(e));
  }
};
$("ruler").onpointermove = (e) => {
  if (v && e.buttons) seek(cursor(e));
};
$("zoom").oninput = () => v && timeline();
for (const sign of ["In", "Out"])
  $("zoom" + sign).onclick = () => {
    $("zoom").value = +$("zoom").value + (sign === "In" ? 0.5 : -0.5);
    if (v) timeline();
  };
$("split").onclick = () =>
  run(async () => {
    if (!v || !editor() || !canLeave()) return;
    const i = v.scenes.findIndex((s, j) => playhead < start("scenes", j) + s.seconds);
    if (i < 0) throw Error("Position the playhead inside a shot.");
    const at = round(playhead - start("scenes", i));
    if (i < 0 || at < 0.125 || v.scenes[i].seconds - at < 0.125)
      throw Error("Position the playhead inside a shot.");
    await save({ operations: [{ op: "split", index: i, at }] }, "/cuts");
    choose("scenes", i + 1);
  });
for (const action of ["duplicate", "remove"])
  $(action).onclick = () =>
    run(async () => {
      if (!v || !editor() || !canLeave()) return;
      const list = v[track].slice();
      if (action === "duplicate" && track === "subtitles") {
        const s = selected(),
          start = round(s.start + s.seconds),
          end = list[index + 1]?.start ?? duration();
        if (end - start < 0.125) throw Error("Make room after this subtitle before duplicating it.");
        list.splice(index + 1, 0, { ...s, start, seconds: Math.min(s.seconds, round(end - start)) });
      } else if (action === "duplicate") list.splice(index, 0, selected());
      else list.splice(index, 1);
      await save({ [track]: list });
    });
function notes() {
  $("count").textContent = comments.filter((c) => !c.resolved).length || "";
  $("discussion").replaceChildren(
    ...comments.map((c) => {
      const el = node("div", undefined, "note");
      el.append(
        node("small", c.author + " · r" + c.revision + (c.resolved ? " · Resolved" : "")),
        node("p", c.body),
        button(timecode(c.at), () => seek(c.at)),
      );
      if (editor())
        el.append(
          button(c.resolved ? "Reopen" : "Resolve", async () => {
            await api(path() + "/resolve", { comment: c.id, resolved: !c.resolved });
            await refreshNotes();
          }),
        );
      return el;
    }),
  );
}
async function refreshNotes() {
  const id = v.id;
  const data = await api(path() + "/comments");
  if (v.id === id) {
    comments = data.comments;
    notes();
  }
}
$("comment").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    await api(path() + "/comments", { at: round(playhead), revision: v.revision, body: $("note").value });
    $("note").value = "";
    await refreshNotes();
    say("Comment saved");
  });
};
async function historyList() {
  if (!v) return;
  const data = await api(path() + "/history");
  $("history").replaceChildren(
    ...data.versions.map((item) => {
      const el = node("div", undefined, "note");
      el.append(
        node("b", "r" + item.revision + " · " + item.author),
        node("p", new Date(item.updated).toLocaleString()),
      );
      if (editor() && item.revision !== v.revision)
        el.append(
          button("Restore as new revision", () => {
            if (canLeave()) return save({ from: item.revision }, "/restore");
          }),
        );
      return el;
    }),
  );
}
async function checkRender() {
  const id = v.id;
  const state = await api(path() + "/status");
  if (id !== v.id) return;
  if (state.revision !== v.revision) {
    if (dirty || document.activeElement === $("title") || playing || busy) {
      say("New revision available. Reload before editing.", true);
      return;
    }
    return load(id);
  }
  renderState = state.status;
  if (renderState === "ready" && $("status").textContent.startsWith("Rendering"))
    say("Export ready · Download MP4");
  $("export").textContent =
    { ready: "Download MP4", rendering: "Rendering…", failed: "Retry export" }[renderState] || "Export MP4";
  $("export").disabled = renderState === "rendering" || (!editor() && renderState !== "ready");
  if (renderState === "failed") say("Render failed. Check server logs, then retry.", true);
}
$("export").onclick = () =>
  run(async () => {
    if (dirty) throw Error("Apply your changes before exporting.");
    if (renderState === "ready") {
      const a = node("a");
      a.href = "/api" + path() + "/exports/" + v.revision;
      a.download = v.title + ".mp4";
      a.click();
      return;
    }
    await api(path() + "/jobs", { revision: v.revision });
    await checkRender();
    say("Rendering revision " + v.revision);
  });
addEventListener("keydown", (e) => {
  if (
    !v ||
    /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) ||
    e.metaKey ||
    e.ctrlKey ||
    $("create").open
  )
    return;
  if (e.key === " ") {
    e.preventDefault();
    toggle();
  }
  if (e.key.toLowerCase() === "s") $("split").click();
  if (e.key === "ArrowRight") seek(playhead + 1 / 24);
  if (e.key === "ArrowLeft") seek(playhead - 1 / 24);
});
setInterval(async () => {
  if (!v || busy || pending || document.hidden) return;
  pending = true;
  try {
    await checkRender();
    if (!$("comments").hidden) await refreshNotes();
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      location.replace("/studio");
      return;
    }
    say(e.message, true);
  } finally {
    pending = false;
  }
}, 3000);
run(async () => {
  user = await api("/me");
  $("person").textContent = user.name;
  $("organization").replaceChildren(...user.organizations.map((o) => new Option(o.name, o.id)));
  if (!user.organizations.length) $("organization").append(new Option("Personal", ""));
  await projects();
  const id = location.hash.slice(1) || library[0]?.id;
  if (id && /^[a-f0-9-]{36}$/.test(id)) await load(id, true);
  else say("Workspace ready");
});

$("connect").onclick = () =>
  run(async () => {
    const res = await fetch("/connect");
    if (!res.ok || res.redirected) throw Error("Sign in again to connect.");
    const info = await res.json();
    $("endpoint").value = info.address;
    $("keyField").hidden = $("copy").hidden = !info.key;
    $("agentKey").value = info.key || "";
    $("advice").textContent = info.key
      ? "Keep the token private. Anyone with it has agent access to this workspace."
      : "Sign in through the MCP client and select the same organization.";
    $("copy").textContent = "Copy token";
    $("agents").showModal();
  });
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("agentKey").value);
    $("copy").textContent = "Copied";
  } catch {
    $("agentKey").type = "text";
    $("agentKey").select();
  }
};
$("done").onclick = () => $("agents").close();
$("agents").onclose = () => {
  $("agentKey").value = "";
  $("agentKey").type = "password";
};
