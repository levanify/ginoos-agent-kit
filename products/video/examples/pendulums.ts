// Local agent artwork. Feed this H.264 master to the SDK just like camera footage.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";

function paint(frame: number) {
  const context = document.querySelector("canvas")?.getContext("2d");
  if (!context) throw Error("No canvas");
  const c = context; // Known to exist in the functions below too.
  const t = frame / 24,
    tau = 2 * Math.PI,
    elapsed = Math.min(18, Math.max(0, t - 2.15));
  const bg = c.createRadialGradient(580, 340, 0, 600, 360, 756);
  bg.addColorStop(0, "#182b3b");
  bg.addColorStop(1, "#07111f");
  c.fillStyle = bg;
  c.fillRect(0, 0, 1280, 720);
  function text(
    x: number,
    y: number,
    size: number,
    word: string,
    color = "#ecf4ff",
    font = "DejaVu Sans",
    weight = 400,
    align: CanvasTextAlign = "left",
  ) {
    c.fillStyle = color;
    c.font = weight + " " + size + "px '" + font + "'";
    c.textAlign = align;
    c.fillText(word, x, y);
  }
  function line(x: number, y: number, a: number, b: number, color: string, width = 1) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(a, b);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function dot(x: number, y: number, r: number, color: string | CanvasGradient) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    c.fillStyle = color;
    c.fill();
  }
  const gold = "#f9ce83",
    blue = "#59d6ff",
    muted = "#889eb0";
  const midway = Math.abs(elapsed - 9) < 0.6,
    end = elapsed === 18;
  text(69, 55, 16, "M O T I O N   L A B      /      0 1", gold, "DejaVu Sans", 700);
  text(66, 112, 44, "Pendulum waves", "#f3f7fb", "DejaVu Sans", 700);
  text(1210, 58, 15, "TOP VIEW      /      12 PENDULUMS", muted, "DejaVu Sans Mono", 400, "right");
  text(
    1210,
    109,
    32,
    elapsed.toFixed(2).padStart(5, "0") + " s",
    end ? gold : "#dbe6ee",
    "DejaVu Sans Mono",
    400,
    "right",
  );
  line(70, 143, 1210, 143, "#33485a", 2);
  line(70, 143, 70 + (1140 * elapsed) / 18, 143, gold, 3);
  for (let i = 0; i <= 18; i++)
    dot(70 + (1140 * i) / 18, 143, i % 9 === 0 ? 4 : 1.8, i <= elapsed ? gold : "#6b7f8f");
  const position = (i: number, s: number) => 339 - 138 * Math.cos((tau * (12 + i) * s) / 18);
  for (let j = 0; j < 3; j++)
    line(75, 201 + j * 138, 1205, 201 + j * 138, j === 1 ? "#354553" : "#203748");
  for (let i = 0; i < 12; i++) {
    const x = 112 + i * 96,
      y = position(i, elapsed);
    const pick = i === 7;
    const rgb = pick ? "81,195,255" : "255,192,103";
    line(x, 180, x, 498, pick ? "#3a6a84" : "#2d4353", 1.5);
    for (let k = 0; k < 9; k++) line(x - 3, 201 + k * 34.5, x + 3, 201 + k * 34.5, "#4c6474");
    text(x, 537, 17, String(i + 12), pick ? blue : muted, "DejaVu Sans Mono", 400, "center");
    if (t > 2.15 && t < 20.15) {
      for (let k = 30; k > 0; k--) {
        const py = position(i, Math.max(0, elapsed - k / 170));
        dot(x, py, 1 + (30 - k) * 0.29, "rgba(" + rgb + "," + (1 - k / 31) * 0.085 + ")");
      }
    }
    const highlight = pick && t > 14 && t < 17.4;
    if (highlight || midway || end) {
      c.strokeStyle = pick ? blue : gold;
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(x, y, 31 + (highlight ? 2 * Math.sin(t * 6) : 0), 0, tau);
      c.stroke();
    }
    c.shadowBlur = 20;
    c.shadowColor = "#02070b";
    c.shadowOffsetY = 12;
    const g = c.createRadialGradient(x - 9, y - 11, 1, x - 3, y - 5, 32);
    const [light, near, middle, dark, edge] = pick
      ? (["#f3feff", "#7cdeff", "#078cf8", "#034693", "#84ccff"] as const)
      : (["#fffeee", "#ffe3a4", "#edac58", "#874319", "#edc379"] as const);
    g.addColorStop(0, light);
    g.addColorStop(0.22, near);
    g.addColorStop(0.58, middle);
    g.addColorStop(0.87, dark);
    g.addColorStop(1, edge);
    dot(x, y, 23, g);
    c.shadowBlur = 0;
    c.shadowOffsetY = 0;
    c.shadowColor = "transparent";
    dot(x - 8, y - 10, 3.5, "#ffffffb0");
  }
  text(
    640,
    574,
    15,
    "S W I N G S    I N    1 8    S E C O N D S",
    muted,
    "DejaVu Sans",
    400,
    "center",
  );
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  headless: true,
});
const encoder = spawn(
  "ffmpeg",
  [
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    "24",
    "-vcodec",
    "mjpeg",
    "-i",
    "-",
    "-c:v",
    "libx264",
    "-threads",
    "3",
    "-preset",
    "veryfast",
    "-crf",
    "15",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    process.argv[2] || "pendulums.mp4",
  ],
  { stdio: ["pipe", "ignore", "inherit"] },
);
try {
  const page = await browser.newPage();
  await page.setContent('<canvas width="1280" height="720"></canvas>');
  await page.addScriptTag({ content: paint.toString() });
  for (let frame = 0; frame < 516; frame++) {
    const jpeg = await page.evaluate((n) => {
      paint(n); // The one added to the page above.
      return document.querySelector("canvas")?.toDataURL("image/jpeg", 0.965).split(",")[1] ?? "";
    }, frame);
    if (!encoder.stdin.write(Buffer.from(jpeg, "base64"))) await once(encoder.stdin, "drain");
  }
  encoder.stdin.end();
  const [code] = await once(encoder, "close");
  if (code) throw Error("Encoding failed");
} finally {
  await browser.close();
  encoder.kill();
}
