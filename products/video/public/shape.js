import {
  Color,
  Euler,
  IcosahedronGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  Vector3,
} from "./three.core.js";

// Project the same Three.js mesh at any seek time, including on CPU-only workers.
for (const canvas of document.querySelectorAll("canvas[data-shape]")) {
  const { shape, color, turns, start, duration } = canvas.dataset;
  const geo =
    shape === "knot"
      ? new TorusKnotGeometry(1, 0.27, 96, 12)
      : shape === "torus"
        ? new TorusGeometry(1, 0.38, 24, 52)
        : new IcosahedronGeometry(1.3, 1);
  const mesh = geo.index ? geo.toNonIndexed() : geo;
  const points = mesh.attributes.position;
  const vertices = Array.from({ length: points.count }, (_, i) =>
    new Vector3().fromBufferAttribute(points, i),
  );
  const ctx = canvas.getContext("2d");
  const light = new Vector3(-0.5, 0.7, 0.6).normalize(),
    base = new Color(color);
  function draw(time) {
    const t = Math.min(1, Math.max(0, (time - Number(start)) / Number(duration)));
    const rotation = new Euler(
      0.55 + Math.sin(2 * Math.PI * t) * 0.32,
      t * Number(turns) * 2 * Math.PI + 0.32,
      0.35,
    );
    const faces = [];
    for (let i = 0; i < vertices.length; i += 3) {
      const p = vertices.slice(i, i + 3).map((v) => v.clone().applyEuler(rotation));
      const [a, b, c] = p;
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      if (n.z < 0) continue;
      const diffuse = Math.max(0, n.dot(light));
      const specular = Math.pow(Math.max(0, n.dot(new Vector3(-0.25, 0.35, 0.9).normalize())), 32);
      const fill = base
        .clone()
        .multiplyScalar(0.08 + 0.84 * diffuse)
        .addScalar(specular * 0.68 + 0.02 * (1 - n.z))
        .getStyle();
      faces.push({ p, z: a.z + b.z + c.z, fill });
    }
    ctx.clearRect(0, 0, 1280, 720);
    for (const { p, fill } of faces.sort((a, b) => a.z - b.z)) {
      ctx.beginPath();
      for (const v of p) {
        const scale = (shape === "knot" ? 1070 : 1300) / (6.5 - v.z);
        ctx.lineTo(640 + v.x * scale, 360 - v.y * scale);
      }
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = fill;
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();
    }
  }
  draw(0);
  window.addEventListener("hf-seek", (e) => draw(e.detail.time));
}
