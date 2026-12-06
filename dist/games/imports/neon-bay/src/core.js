/* NEON BAY v2 — core: math, noise, geometry helpers, car specs. Loads first; everything hangs off window.NB. */
"use strict";
(function () {
  const T = window.THREE;
  const NB = (window.NB = window.NB || {});
  NB.T = T;

  // ---------------------------------------------------------------- scalar helpers
  NB.mulberry32 = function (a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  NB.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  NB.lerp = (a, b, t) => a + (b - a) * t;
  NB.sstep = (a, b, x) => { const t = NB.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  NB.angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
  NB.lerpAng = (a, b, t) => a + NB.angDiff(a, b) * t;

  // deterministic 2D value noise + fbm (terrain)
  NB.makeNoise = function (seed) {
    const r = NB.mulberry32(seed), P = new Uint8Array(512), V = new Float32Array(256);
    for (let i = 0; i < 256; i++) { P[i] = i; V[i] = r() * 2 - 1; }
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = P[i]; P[i] = P[j]; P[j] = t; }
    for (let i = 0; i < 256; i++) P[i + 256] = P[i];
    const h = (x, z) => V[P[(P[x & 255] + z) & 511]];
    const n = (x, z) => {
      const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
      return NB.lerp(NB.lerp(h(xi, zi), h(xi + 1, zi), u), NB.lerp(h(xi, zi + 1), h(xi + 1, zi + 1), u), v);
    };
    const fbm = (x, z, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * n(x * f, z * f); f *= 2.03; a *= 0.5; } return s; };
    return { n, fbm };
  };

  // ---------------------------------------------------------------- polygons (xz, arrays of [x, z])
  NB.polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], w = p[(i + 1) % p.length]; a += q[0] * w[1] - w[0] * q[1]; } return a / 2; };
  NB.polyCentroid = (p) => {
    let a = 0, cx = 0, cz = 0;
    for (let i = 0; i < p.length; i++) { const q = p[i], w = p[(i + 1) % p.length], c = q[0] * w[1] - w[0] * q[1]; a += c; cx += (q[0] + w[0]) * c; cz += (q[1] + w[1]) * c; }
    if (Math.abs(a) < 1e-9) { let x = 0, z = 0; p.forEach((q) => { x += q[0]; z += q[1]; }); return [x / p.length, z / p.length]; }
    return [cx / (3 * a), cz / (3 * a)];
  };
  NB.inPoly = (p, x, z) => {
    let c = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = p[i], b = p[j];
      if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  // Sutherland–Hodgman clip of polygon `p` against convex polygon `c` (both CCW)
  NB.clipConvex = (p, c) => {
    let out = p;
    for (let i = 0; i < c.length && out.length; i++) {
      const a = c[i], b = c[(i + 1) % c.length], inp = out; out = [];
      const side = (q) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
      for (let k = 0; k < inp.length; k++) {
        const P0 = inp[k], P1 = inp[(k + 1) % inp.length], s0 = side(P0), s1 = side(P1);
        if (s0 >= 0) out.push(P0);
        if ((s0 >= 0) !== (s1 >= 0)) { const t = s0 / (s0 - s1); out.push([P0[0] + (P1[0] - P0[0]) * t, P0[1] + (P1[1] - P0[1]) * t]); }
      }
    }
    return out;
  };
  // inset a convex CCW polygon; d[i] is the inset of edge i (p[i] -> p[i+1])
  NB.insetConvex = (p, d) => {
    const n = p.length, lines = [];
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L, nz = dx / L;          // inward normal for CCW (x right, z down is still consistent with area sign)
      const k = typeof d === "number" ? d : d[i];
      lines.push({ x: a[0] + nx * k, z: a[1] + nz * k, dx, dz });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const A = lines[(i + n - 1) % n], B = lines[i], den = A.dx * B.dz - A.dz * B.dx;
      if (Math.abs(den) < 1e-6) { out.push([B.x, B.z]); continue; }
      const t = ((B.x - A.x) * B.dz - (B.z - A.z) * B.dx) / den;
      out.push([A.x + A.dx * t, A.z + A.dz * t]);
    }
    // an inset that flipped any edge collapsed the polygon
    for (let i = 0; i < n; i++) {
      const a = out[i], b = out[(i + 1) % n], o = p[(i + 1) % n], q = p[i];
      if ((b[0] - a[0]) * (o[0] - q[0]) + (b[1] - a[1]) * (o[1] - q[1]) <= 0) return null;
    }
    return NB.polyArea(out) > 4 ? out : null;
  };
  NB.segDist = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = NB.clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1), qx = ax + dx * t, qz = az + dz * t;
    return [Math.hypot(px - qx, pz - qz), t];
  };
  NB.segHit = (a, b, c, d) => {
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1], den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r0 * t, a[1] + r1 * t, t, u] : null;
  };

  // ---------------------------------------------------------------- geometry
  NB.M4 = (x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) =>
    new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
  NB.mergeGeos = function (parts) {
    let n = 0;
    const gs = parts.map((p) => { const g = p.g.index ? p.g.toNonIndexed() : p.g.clone(); if (!g.attributes.normal) g.computeVertexNormals(); if (p.m) g.applyMatrix4(p.m); n += g.attributes.position.count; return g; });
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    let o = 0;
    gs.forEach((g, k) => {
      const c = parts[k].c || new T.Color(1, 1, 1), cnt = g.attributes.position.count;
      pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
      for (let i = 0; i < cnt; i++) { col[(o + i) * 3] = c.r; col[(o + i) * 3 + 1] = c.g; col[(o + i) * 3 + 2] = c.b; }
      o += cnt; g.dispose();
    });
    const out = new T.BufferGeometry();
    out.setAttribute("position", new T.BufferAttribute(pos, 3)); out.setAttribute("normal", new T.BufferAttribute(nor, 3));
    out.setAttribute("color", new T.BufferAttribute(col, 3)); out.setAttribute("uv", new T.BufferAttribute(uv, 2));
    out.computeBoundingSphere(); return out;
  };
  // a mesh builder for procedural strips / fans: push quads and tris in world space
  NB.Builder = class {
    constructor(extra = []) { this.p = []; this.n = []; this.uv = []; this.idx = []; this.ex = {}; extra.forEach((e) => (this.ex[e[0]] = { size: e[1], a: [] })); }
    v(x, y, z, u = 0, w = 0, nx = 0, ny = 1, nz = 0, ex = {}) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, w); for (const k in this.ex) { const e = this.ex[k], val = ex[k]; if (e.size === 1) e.a.push(val || 0); else for (let i = 0; i < e.size; i++) e.a.push(val ? val[i] : 0); } return this.p.length / 3 - 1; }
    tri(a, b, c) { this.idx.push(a, b, c); }
    quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
    geo(computeNormals = false) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(this.p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(this.n, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(this.uv, 2));
      for (const k in this.ex) g.setAttribute(k, new T.Float32BufferAttribute(this.ex[k].a, this.ex[k].size));
      g.setIndex(this.p.length / 3 > 65535 ? new T.Uint32BufferAttribute(this.idx, 1) : new T.Uint16BufferAttribute(this.idx, 1));
      if (computeNormals) g.computeVertexNormals();
      g.computeBoundingSphere(); return g;
    }
  };

  NB.GLSL_NOISE = `
    float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
    float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
      return mix(mix(h21(i), h21(i+vec2(1.0,0.0)), u.x), mix(h21(i+vec2(0.0,1.0)), h21(i+vec2(1.0,1.0)), u.x), u.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a*vnoise(p); p *= 2.03; a *= 0.5; } return s; }`;

  // ---------------------------------------------------------------- cars
  // Real-world-style numbers. Body frame: +z forward, +y up, +x left. COM at the origin.
  // power in kW, torque in N·m, masses in kg, lengths in m, susK N/m per wheel, susC N·s/m.
  const base = { tireR: 0.34, rest: 0.3, travel: 0.24, brakeBias: 0.64, cd: 0.34, area: 2.0, cl: 0.0, tcs: true, abs: true, idle: 900, efficiency: 0.88, shiftTime: 0.14, wheelI: 1.3, steerMax: 0.6 };
  NB.CARS = [
    { ...base, id: "vortex", name: "VORTEX GT", cls: "Hypercar", body: "hyper", mass: 1450, len: 4.62, wid: 2.04, hgt: 1.14, wb: 2.72, track: 1.74, comH: 0.44, wd: 0.43,
      drive: "AWD", frontShare: 0.3, power: 610, torque: 800, redline: 8400, peak: 6600, gears: [3.13, 2.12, 1.62, 1.29, 1.05, 0.87, 0.73], final: 3.44, mu: 1.28,
      brake: 3600, cd: 0.34, area: 1.95, cl: 0.95, susK: 64000, susC: 5200, arb: 26000, rest: 0.22, travel: 0.16, colors: ["#ff2d7a", "#101014", "#f4f4f0", "#1f6bff", "#ffd21a"] },
    { ...base, id: "stallion", name: "STALLION 5.0", cls: "Muscle", body: "muscle", shiftTime: 0.2, mass: 1720, len: 4.8, wid: 1.92, hgt: 1.38, wb: 2.72, track: 1.6, comH: 0.52, wd: 0.54,
      drive: "RWD", power: 343, torque: 570, redline: 7200, peak: 5600, gears: [3.66, 2.43, 1.69, 1.32, 1.0, 0.65], final: 3.55, mu: 1.03,
      brake: 2900, cd: 0.36, area: 2.2, cl: 0.05, susK: 46000, susC: 3900, arb: 14000, colors: ["#d11f2a", "#101014", "#f2a900", "#2a6fdb", "#e8e6df"] },
    { ...base, id: "kaze", name: "KAZE RS", cls: "Tuner coupe", body: "coupe", mass: 1320, len: 4.45, wid: 1.8, hgt: 1.3, wb: 2.57, track: 1.52, comH: 0.47, wd: 0.52,
      drive: "RWD", power: 235, torque: 400, redline: 8000, peak: 6400, gears: [3.63, 2.19, 1.54, 1.21, 1.0, 0.8], final: 4.1, mu: 1.08,
      brake: 2500, cd: 0.3, area: 1.9, cl: 0.25, susK: 50000, susC: 3900, arb: 17000, colors: ["#f4f4f0", "#ff7a1a", "#39c6ff", "#9b59ff", "#101014"] },
    { ...base, id: "hatch", name: "HATCH R", cls: "Hot hatch", body: "hatch", mass: 1290, len: 4.26, wid: 1.8, hgt: 1.45, wb: 2.63, track: 1.54, comH: 0.52, wd: 0.62,
      drive: "FWD", power: 180, torque: 370, redline: 6800, peak: 5200, gears: [3.46, 2.05, 1.37, 1.03, 0.85, 0.72], final: 3.94, mu: 1.02,
      brake: 2300, cd: 0.32, area: 2.15, cl: 0.0, susK: 42000, susC: 3500, arb: 16000, colors: ["#e62020", "#f4f4f0", "#1a1a1d", "#2aa6a0", "#ffcc1a"] },
    { ...base, id: "titan", name: "TITAN", cls: "Performance SUV", body: "suv", mass: 2250, len: 4.95, wid: 2.0, hgt: 1.75, wb: 2.95, track: 1.68, comH: 0.72, wd: 0.52,
      drive: "AWD", frontShare: 0.4, power: 405, torque: 700, redline: 6700, peak: 5000, gears: [4.71, 3.14, 2.11, 1.67, 1.29, 1.0, 0.84, 0.67], final: 3.2, mu: 1.0,
      brake: 3900, cd: 0.36, area: 2.8, cl: 0.0, susK: 72000, susC: 6200, arb: 30000, tireR: 0.37, rest: 0.34, travel: 0.3, colors: ["#2b2f36", "#f4f4f0", "#6b1d1d", "#1f3f5a", "#8a8d91"] },
    { ...base, id: "interceptor", name: "INTERCEPTOR", cls: "Police sedan", body: "sedan", police: true, mass: 1860, len: 4.95, wid: 1.92, hgt: 1.48, wb: 2.95, track: 1.62, comH: 0.55, wd: 0.54,
      drive: "AWD", frontShare: 0.35, power: 300, torque: 560, redline: 6800, peak: 5200, gears: [4.7, 3.13, 2.1, 1.67, 1.29, 1.0, 0.84, 0.67], final: 3.15, mu: 1.02,
      brake: 3300, cd: 0.33, area: 2.3, cl: 0.0, susK: 56000, susC: 4700, arb: 21000, colors: ["#101114"] },
    { ...base, id: "hauler", name: "HAULER", cls: "Box van", body: "van", shiftTime: 0.35, mass: 2650, len: 5.4, wid: 2.05, hgt: 2.45, wb: 3.4, track: 1.72, comH: 0.95, wd: 0.5,
      drive: "RWD", power: 130, torque: 390, redline: 5400, peak: 3800, gears: [3.8, 2.3, 1.5, 1.0, 0.8], final: 3.9, mu: 0.95,
      brake: 3600, cd: 0.45, area: 4.6, cl: 0.0, susK: 80000, susC: 6400, arb: 22000, tireR: 0.36, rest: 0.32, travel: 0.28, colors: ["#f4f4f0", "#1f3f5a", "#c9a227", "#2a6b3a"] },
  ];
  // traffic uses lighter, generic specs (only simulated when something hits them)
  NB.TRAFFIC_SPEC = {
    sedan: { ...NB.CARS[5], police: false, id: "t_sedan", power: 150, torque: 300, mass: 1480, susK: 42000, susC: 3600, arb: 12000 },
    hatch: { ...NB.CARS[3], id: "t_hatch", power: 90, torque: 180, mass: 1180 },
    suv: { ...NB.CARS[4], id: "t_suv", power: 190, torque: 380, mass: 2050 },
    van: { ...NB.CARS[6], id: "t_van" },
    coupe: { ...NB.CARS[2], id: "t_coupe", power: 160, mass: 1350 },
    taxi: { ...NB.CARS[5], police: false, id: "t_taxi", power: 140, torque: 290, mass: 1500 },
  };
})();
