/* NEON BAY v2 — vehicle dynamics + car models.

   Each car is a 3D rigid body (mass, inertia tensor, gyroscopic term) held up by four raycast suspension
   struts (spring, damper, bump stop, anti-roll bars). Tyres use Pacejka "magic formula" curves for
   longitudinal slip and slip angle, a friction ellipse for combined grip, load sensitivity and a relaxation
   length. Every wheel has its own spin (integrated implicitly so it stays stable), so burnouts, lock-ups
   and wheelspin are real. Engine torque curve + rev limiter, automatic gearbox with a slipping launch
   clutch, RWD/FWD/AWD split, ABS and traction control, aero drag + downforce, rolling resistance.
   Collisions resolve with impulses at the actual contact point (linear + angular), so a glancing hit
   spins the car. Body corners collide with the ground, so rollovers and landings work.
   Body frame: +z forward, +y up, +x left; the origin is the centre of mass.                        */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp, lerp, sstep } = NB;
  const G = 9.81, RHO = 1.225;
  // dry-asphalt shapes: Fx peaks at ~12% slip and a locked wheel keeps 78% of it; Fy peaks at ~8 deg and a full slide keeps ~80%
  const MFx = (s) => Math.sin(1.54 * Math.atan(19.5 * s - 0.6 * (19.5 * s - Math.atan(19.5 * s))));
  const MFy = (a) => Math.sin(1.48 * Math.atan(13 * a - 0.05 * (13 * a - Math.atan(13 * a))));
  const V = () => new T.Vector3();
  const tA = V(), tB = V(), tC = V(), tD = V(), tE = V(), tF = V(), tQ = new T.Quaternion();

  // ================================================================== car models
  const PROFILES = {
    hyper: { body: [[-2.3, 0.26], [2.2, 0.26], [2.33, 0.4], [2.2, 0.6], [0.9, 0.78], [-1.9, 0.9], [-2.32, 0.84], [-2.35, 0.5]], cab: [[-1.4, 0.86], [-0.4, 1.13], [0.45, 1.13], [1.3, 0.74]] },
    muscle: { body: [[-2.4, 0.32], [2.35, 0.32], [2.42, 0.55], [2.38, 0.82], [1.1, 0.92], [-1.95, 0.96], [-2.38, 0.9], [-2.45, 0.6]], cab: [[-1.9, 0.95], [-0.55, 1.36], [0.35, 1.37], [1.15, 0.92]] },
    coupe: { body: [[-2.2, 0.3], [2.13, 0.3], [2.25, 0.46], [2.19, 0.68], [0.98, 0.88], [-1.52, 0.97], [-2.13, 0.92], [-2.25, 0.58]], cab: [[-1.82, 0.93], [-0.7, 1.26], [0.22, 1.27], [1.06, 0.89]] },
    hatch: { body: [[-2.1, 0.34], [2.05, 0.34], [2.13, 0.55], [2.05, 0.84], [1.2, 0.98], [-2.05, 1.0], [-2.12, 0.6]], cab: [[-2.0, 0.98], [-1.85, 1.45], [0.35, 1.47], [1.25, 0.97]] },
    sedan: { body: [[-2.45, 0.32], [2.38, 0.32], [2.48, 0.52], [2.4, 0.8], [1.35, 0.92], [-1.98, 0.98], [-2.45, 0.9], [-2.5, 0.58]], cab: [[-2.03, 0.96], [-1.25, 1.46], [0.57, 1.47], [1.42, 0.93]] },
    suv: { body: [[-2.45, 0.42], [2.4, 0.42], [2.48, 0.7], [2.4, 1.07], [1.5, 1.14], [-2.45, 1.14], [-2.5, 0.76]], cab: [[-2.36, 1.12], [-2.22, 1.84], [0.92, 1.86], [1.62, 1.14]] },
    van: { body: [[-2.7, 0.42], [2.7, 0.42], [2.74, 0.8], [2.65, 1.12], [2.12, 1.28], [-2.7, 1.28]], cab: [[-2.7, 1.22], [-2.7, 2.35], [1.45, 2.35], [2.16, 1.28]] },
  };
  PROFILES.taxi = PROFILES.sedan; PROFILES.police = PROFILES.sedan;
  const geoCache = {};
  const paintCache = new Map();
  const paint = (hex) => { if (!paintCache.has(hex)) paintCache.set(hex, new T.MeshPhysicalMaterial({ color: hex, metalness: 0.5, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.35 })); return paintCache.get(hex); };
  NB.paint = paint;
  const glassMat = new T.MeshPhysicalMaterial({ color: 0x06090d, metalness: 0.9, roughness: 0.05, envMapIntensity: 1.4 });
  const wheelMat = new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.42 });
  const trimMat = new T.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.5, metalness: 0.3 });
  const plateMat = new T.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.5 });
  const headMat = new T.MeshBasicMaterial({ color: 0xe8f0ff, toneMapped: false });
  const tailMat = new T.MeshBasicMaterial({ color: 0xff1a1a, toneMapped: false });
  const brakeMat = new T.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }); brakeMat.color.setRGB(3.2, 0.05, 0.05);
  const revMat = new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }); revMat.color.setRGB(2.2, 2.2, 2.2);
  NB.carGlow = [{ m: headMat, day: 1.2, night: 2.4, hex: 0xe8f0ff }, { m: tailMat, day: 1.0, night: 2.4, hex: 0xff1a1a }];
  const glowTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d");
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,0.4)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })();
  NB.glowTex = glowTex;

  function carGeos(kind, L, Wd) {
    const key = kind + L + Wd; if (geoCache[key]) return geoCache[key];
    const pr = PROFILES[kind], sx = L / 4.6;
    const ext = (pts, width) => {
      const s = new T.Shape(); pts.forEach(([x, y], n) => (n ? s.lineTo(x * sx, y) : s.moveTo(x * sx, y))); s.closePath();
      const g = new T.ExtrudeGeometry(s, { depth: width - 0.2, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.07, bevelSegments: 3, steps: 1, curveSegments: 4 });
      g.translate(0, 0, -(width - 0.2) / 2); g.rotateY(-Math.PI / 2); g.computeVertexNormals(); return g;
    };
    const body = ext(pr.body, Wd), cab = ext(pr.cab, Wd * 0.84);
    const front = (Math.max(...pr.body.map((p) => p[0])) * sx), rear = (Math.min(...pr.body.map((p) => p[0])) * sx);
    const hy = kind === "hyper" ? 0.5 : kind === "suv" || kind === "van" ? 0.9 : kind === "hatch" ? 0.72 : 0.66;
    const cabTop = Math.max(...pr.cab.map((p) => p[1]));
    const heads = NB.mergeGeos([-1, 1].map((s) => ({ g: new T.BoxGeometry(0.44, 0.12, 0.12), m: NB.M4(s * (Wd / 2 - 0.36), hy, front + 0.1) })));
    const tails = NB.mergeGeos([-1, 1].map((s) => ({ g: new T.BoxGeometry(0.5, 0.1, 0.1), m: NB.M4(s * (Wd / 2 - 0.35), hy + 0.12, rear - 0.11) })).concat([{ g: new T.BoxGeometry(Wd * 0.46, 0.04, 0.1), m: NB.M4(0, hy + 0.12, rear - 0.11) }]));
    const clr = kind === "suv" || kind === "van" ? 0.42 : kind === "hyper" ? 0.22 : 0.3;
    const trimParts = [
      { g: new T.BoxGeometry(Wd * 0.5, 0.15, 0.08), m: NB.M4(0, hy - 0.13, front + 0.09) },
      { g: new T.BoxGeometry(Wd + 0.08, 0.13, L * 0.7), m: NB.M4(0, clr + 0.02, 0) },
      { g: new T.BoxGeometry(Wd * 0.8, 0.16, 0.12), m: NB.M4(0, clr + 0.05, rear - 0.06) },
      { g: new T.BoxGeometry(0.1, 0.1, 0.22), m: NB.M4(Wd / 2 + 0.06, pr.cab[0][1] + 0.12, pr.cab[3][0] * sx - 0.25) },
      { g: new T.BoxGeometry(0.1, 0.1, 0.22), m: NB.M4(-Wd / 2 - 0.06, pr.cab[0][1] + 0.12, pr.cab[3][0] * sx - 0.25) },
    ];
    for (const s of [-1, 1]) trimParts.push({ g: new T.CylinderGeometry(0.06, 0.06, 0.18, 8), m: NB.M4(s * 0.4, clr + 0.12, rear - 0.1, 0, 1, 1, 1, Math.PI / 2) });
    if (kind === "hyper" || kind === "coupe") trimParts.push({ g: new T.BoxGeometry(Wd * 0.86, 0.05, 0.32), m: NB.M4(0, kind === "hyper" ? 1.0 : 1.12, rear + 0.22) }, { g: new T.BoxGeometry(0.06, 0.22, 0.16), m: NB.M4(0.6, kind === "hyper" ? 0.88 : 1.0, rear + 0.22) }, { g: new T.BoxGeometry(0.06, 0.22, 0.16), m: NB.M4(-0.6, kind === "hyper" ? 0.88 : 1.0, rear + 0.22) });
    if (kind === "muscle") trimParts.push({ g: new T.BoxGeometry(0.7, 0.08, 1.2), m: NB.M4(0, 0.95, 1.4) });
    const plates = NB.mergeGeos([{ g: new T.BoxGeometry(0.52, 0.12, 0.03), m: NB.M4(0, hy - 0.16, rear - 0.14) }, { g: new T.BoxGeometry(0.52, 0.12, 0.03), m: NB.M4(0, hy - 0.3, front + 0.14) }]);
    return (geoCache[key] = { body, cab, heads, tails, trim: NB.mergeGeos(trimParts), plates, cabTop, front, rear });
  }
  const wheelGeoCache = {};
  function wheelGeo(R, Wt) {
    const k = R + "," + Wt; if (wheelGeoCache[k]) return wheelGeoCache[k];
    return (wheelGeoCache[k] = NB.mergeGeos([
      { g: new T.CylinderGeometry(R, R, Wt, 22), m: NB.M4(0, 0, 0, 0, 1, 1, 1, 0, Math.PI / 2), c: new T.Color(0x0c0c0c) },
      { g: new T.CylinderGeometry(R * 0.64, R * 0.64, Wt + 0.015, 12), m: NB.M4(0, 0, 0, 0, 1, 1, 1, 0, Math.PI / 2), c: new T.Color(0xb8bcc2) },
      ...[0, 1, 2, 3, 4].map((i) => ({ g: new T.BoxGeometry(Wt + 0.02, R * 1.1, 0.06), m: NB.M4(0, 0, 0, 0, 1, 1, 1, (i / 5) * Math.PI), c: new T.Color(0x8a8e94) })),
    ]));
  }
  // model: root at the COM (moved by physics); body offset so the model's ground plane sits comH below
  NB.makeCarModel = function (spec, hex, o = {}) {
    const kind = o.body || spec.body, L = spec.len, Wd = spec.wid, g = carGeos(kind, L, Wd);
    const root = new T.Group(), body = new T.Group(); body.position.y = -spec.comH; root.add(body);
    const pm = kind === "police" || spec.police ? paint("#101114") : paint(hex);
    const add = (geo, mat, par = body) => { const m = new T.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; par.add(m); return m; };
    add(g.body, pm); add(g.cab, kind === "van" ? pm : glassMat); add(g.trim, trimMat); add(g.plates, plateMat); add(g.heads, headMat);
    const tail = add(g.tails, tailMat);
    if (kind === "van") add(new T.BoxGeometry(Wd * 0.8, 0.72, 0.05).translate(0, 1.76, g.front - 0.62), glassMat);
    let siren = null;
    if (spec.police || kind === "police") {
      add(new T.BoxGeometry(Wd + 0.02, 0.36, 1.9).translate(0, 0.62, 0.1), paint("#f2f2f2"));
      const bar = new T.Group(); bar.position.set(0, g.cabTop + 0.1, -0.2); body.add(bar);
      const red = new T.MeshBasicMaterial({ color: 0xff1020, toneMapped: false }), blue = new T.MeshBasicMaterial({ color: 0x1040ff, toneMapped: false });
      const a = new T.Mesh(new T.BoxGeometry(0.66, 0.2, 0.36), red), b = new T.Mesh(new T.BoxGeometry(0.66, 0.2, 0.36), blue); a.position.x = 0.34; b.position.x = -0.34; bar.add(a, b); siren = { red, blue };
    }
    if (kind === "taxi") { const s = new T.Mesh(new T.BoxGeometry(0.7, 0.22, 0.28), new T.MeshBasicMaterial({ color: 0xffd23a, toneMapped: false })); s.position.set(0, g.cabTop + 0.14, -0.3); body.add(s); }
    const wg = wheelGeo(spec.tireR, kind === "hyper" ? 0.32 : 0.27);
    const wheels = [0, 1, 2, 3].map(() => { const piv = new T.Group(); root.add(piv); const spin = new T.Group(); piv.add(spin); add(wg, wheelMat, spin); return { piv, spin }; });
    let glow = null;
    if (o.underglow) { glow = new T.Mesh(new T.PlaneGeometry(Wd + 1.8, L + 1.6), new T.MeshBasicMaterial({ map: glowTex, color: o.underglow, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false })); glow.rotation.x = -Math.PI / 2; glow.position.y = 0.06; body.add(glow); }
    return { root, body, wheels, tail, siren, glow, kind, hex };
  };

  // ================================================================== the vehicle
  NB.Vehicle = class {
    constructor(spec, W, model) {
      const s = (this.spec = spec); this.W = W; this.model = model;
      this.m = s.mass;
      this.I = new T.Vector3((s.mass / 12) * (s.hgt ** 2 + s.len ** 2) * 1.1, (s.mass / 12) * (s.wid ** 2 + s.len ** 2) * 1.15, (s.mass / 12) * (s.wid ** 2 + s.hgt ** 2) * 1.05);
      this.pos = V(); this.vel = V(); this.q = new T.Quaternion(); this.w = V();
      const a = s.wb * (1 - s.wd), b = s.wb * s.wd;
      this.wheels = [[1, a, true], [-1, a, true], [1, -b, false], [-1, -b, false]].map(([side, z, front]) => {
        const share = (front ? s.wd : 1 - s.wd) / 2, staticComp = (s.mass * G * share) / s.susK;
        const driven = s.drive === "AWD" || (s.drive === "FWD" ? front : !front);
        return { side, front, driven, x: side * s.track / 2, z, yM: -s.comH + s.tireR + (s.rest - staticComp), comp: staticComp, Fs: 0, omega: 0, alpha: 0, sr: 0, spin: 0, contact: false, len: s.rest - staticComp, Fz0: s.mass * G * share, gq: null, mat: 1 };
      });
      this.gear = 1; this.rpm = s.idle; this.shiftT = 0; this.revT = 0; this.steer = 0;
      this.inp = { thr: 0, brk: 0, st: 0, hb: false, nitro: false };
      this.tcs = s.tcs; this.abs = s.abs; this.nitro = 1; this.nitroOn = false;
      this.events = []; this.submerged = 0; this.sleep = 0; this.airT = 0; this.speed = 0; this.vFwd = 0; this.slip = 0; this.onGround = false;
      this.hl = s.len / 2; this.hw = s.wid / 2; this.throttle = 0; this.braking = false;
    }
    place(x, z, heading, speed = 0, yHint = 1e9) {
      const W = this.W, y = W.groundAt(x, z, yHint).y;
      this.pos.set(x, y + this.spec.comH + 0.05, z); this.q.setFromAxisAngle(new T.Vector3(0, 1, 0), heading);
      this.vel.set(Math.sin(heading) * speed, 0, Math.cos(heading) * speed); this.w.set(0, 0, 0);
      this.wheels.forEach((wh) => (wh.omega = speed / this.spec.tireR)); this.gear = speed > 1 ? this.bestGear(speed) : 1; this.sleep = 0;
    }
    bestGear(v) { const s = this.spec; for (let g = 1; g <= s.gears.length; g++) { const rpm = (v / s.tireR) * s.gears[g - 1] * s.final * 9.549; if (rpm < s.redline * 0.8) return g; } return s.gears.length; }
    get heading() { tA.set(0, 0, 1).applyQuaternion(this.q); return Math.atan2(tA.x, tA.z); }
    get x() { return this.pos.x; } get z() { return this.pos.z; }
    torqueAt(rpm) { const s = this.spec; const shape = 0.62 + 0.38 * sstep(s.idle, s.peak * 0.72, rpm) - 0.12 * sstep(s.peak, s.redline, rpm); return Math.min(s.torque * shape, (s.power * 1000) / Math.max(1, (rpm * Math.PI) / 30)); }

    step(dt) {
      const s = this.spec, W = this.W, m = this.m, q = this.q, pos = this.pos, vel = this.vel, w = this.w;
      if (this.sleep > 1.5) { return; }
      const ax = tA.set(1, 0, 0).applyQuaternion(q).clone(), ay = tB.set(0, 1, 0).applyQuaternion(q).clone(), az = tC.set(0, 0, 1).applyQuaternion(q).clone();
      const F = new T.Vector3(0, -m * G, 0), Tq = V();
      const speed = vel.length(), vFwd = vel.dot(az);
      this.speed = speed; this.vFwd = vFwd;
      // ---- controls: reverse by holding brake at a standstill
      const inp = this.inp;
      if (this.gear > 0 && inp.brk > 0.5 && inp.thr < 0.1 && vFwd < 0.8) { this.revT += dt; if (this.revT > 0.35) { this.gear = -1; this.revT = 0; } } else if (this.gear > 0) this.revT = 0;
      if (this.gear < 0 && inp.thr > 0.1 && vFwd > -0.8) this.gear = 1;
      let thr = this.gear < 0 ? inp.brk : inp.thr, brk = this.gear < 0 ? inp.thr : inp.brk;
      // ---- steering: rate-limited, and at speed capped near what the tyres can use (limit-corner angle wb/R + peak slip angle),
      //      the way a driver's hands would; a keyboard tap past that only scrubs the front tyres
      const maxA = Math.min(s.steerMax, (s.wb * s.mu * G) / Math.max(speed * speed, 1) + 0.16);
      let target = inp.st * maxA;
      if (Math.abs(inp.st) < 0.05 && vFwd > 4 && this.onGround) {
        // hands off: caster self-aligns the front wheels with the front axle's travel, which is what catches a slide in a real car
        const fa = tD.copy(w).cross(tE.copy(az).multiplyScalar(s.wb * (1 - s.wd))).add(vel);
        target = clamp(Math.atan2(fa.dot(ax), Math.max(fa.dot(az), 1)), -0.3, 0.3);
      }
      const rate = Math.abs(target) > Math.abs(this.steer) ? 2.6 : 3.6;
      this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
      // ---- engine + gearbox
      const driven = this.wheels.filter((wh) => wh.driven);
      const wAvg = driven.reduce((a, wh) => a + wh.omega, 0) / driven.length;
      const ratio = this.gear > 0 ? s.gears[this.gear - 1] * s.final : -3.3 * s.final;
      const rpmW = Math.abs(wAvg * ratio) * 9.549;
      const launch = s.peak * 0.62;
      let rpmT = Math.max(s.idle, rpmW);
      if (rpmW < launch && thr > 0) rpmT = Math.max(rpmT, s.idle + thr * (launch - s.idle));        // slipping clutch
      this.rpm += (Math.min(rpmT, s.redline * 1.02) - this.rpm) * Math.min(1, dt * 14);
      if (this.shiftT > 0) this.shiftT -= dt;
      else if (this.gear > 0 && driven.some((wh) => wh.contact)) {      // like a real TCU, no shifting on unloaded (airborne) drive wheels
        if (this.rpm > s.redline * 0.93 && this.gear < s.gears.length && rpmW > s.redline * 0.85) { this.gear++; this.shiftT = s.shiftTime; }
        else if (this.gear > 1) { const down = Math.abs(wAvg * s.gears[this.gear - 2] * s.final) * 9.549; if (down < s.redline * 0.72 && this.rpm < s.redline * (thr > 0.5 ? 0.5 : 0.35)) { this.gear--; this.shiftT = s.shiftTime * 0.6; } }
      }
      let thrEff = this.shiftT > 0 ? thr * 0.3 : thr;
      // traction control: trim throttle when a driven wheel spins up
      if (this.tcs) { const sg = this.gear < 0 ? -1 : 1, sp = Math.max(...driven.map((wh) => wh.sr * sg)); if (sp > 0.1) thrEff *= clamp(1 - (sp - 0.1) * 5, 0.2, 1); }
      this.nitroOn = inp.nitro && this.nitro > 0 && thr > 0.5 && this.gear > 0;
      let Te = this.rpm > s.redline ? 0 : this.torqueAt(this.rpm) * thrEff * (this.nitroOn ? 1.45 : 1);
      if (thr < 0.05 && this.gear > 0) Te -= s.torque * 0.14 * (this.rpm / s.redline) * sstep(s.idle * 1.1, s.idle * 1.8, rpmW) * Math.sign(wAvg || 1);   // engine braking, only while rolling
      const Tw = Te * ratio * s.efficiency;
      const fShare = s.drive === "AWD" ? s.frontShare ?? 0.4 : s.drive === "FWD" ? 1 : 0;
      driven.forEach((wh) => (wh.driveT = (Tw * (wh.front ? fShare : 1 - fShare)) / 2));
      this.wheels.forEach((wh) => { if (!wh.driven) wh.driveT = 0; });
      if (this.nitroOn) this.nitro = Math.max(0, this.nitro - dt / 3.5); else this.nitro = Math.min(1, this.nitro + dt / 16);
      this.throttle = thr; this.braking = brk > 0.1 && vFwd > 0.5;

      // ---- pass 1: suspension
      const up = Math.max(0.3, ay.y);
      for (const wh of this.wheels) {
        const mw = tD.set(wh.x, wh.yM, wh.z).applyQuaternion(q).add(pos);
        wh.mx = mw.x; wh.my = mw.y; wh.mz = mw.z;
        const gq = W.groundAt(mw.x, mw.z, mw.y);
        const roll = clamp((Math.max(this.speed, 4) * dt) / 0.22, 0, 1);
        wh.gy = wh.gy === undefined || gq.y < wh.gy - 0.6 || gq.y > wh.gy + 0.6 ? gq.y : wh.gy + (gq.y - wh.gy) * roll;
        wh.nx = gq.nx; wh.ny = gq.ny; wh.nz = gq.nz; wh.grip = gq.grip; wh.mat = gq.mat;
        const len = (mw.y - wh.gy) / up - s.tireR;
        if (len < s.rest + 0.02) {
          // damper shaft speed = the body's velocity at the strut into the road surface (along its normal): zero on a steady slope,
          // and a curb step is taken by the tyre, not the damper; digressive past 1 m/s
          const vp = tF.copy(w).cross(tE.set(wh.mx - pos.x, wh.my - pos.y, wh.mz - pos.z)).add(vel);
          const comp = s.rest - len, cv = clamp(-(vp.x * wh.nx + vp.y * wh.ny + vp.z * wh.nz), -6, 6), av = Math.abs(cv); wh.comp = comp; wh.len = Math.max(s.rest - s.travel, len);
          let Fs = s.susK * comp + s.susC * (av < 1 ? cv : Math.sign(cv) * (1 + (av - 1) * 0.55));
          if (comp > s.travel) Fs += s.susK * 12 * (comp - s.travel) * (cv > 0 ? 1 : 0.25) + s.susC * 3 * Math.max(0, cv);   // rubber bump stop: most of the energy stays in it
          wh.Fs = Fs; wh.contact = true;
        } else { wh.contact = false; wh.Fs = 0; wh.comp = lerp(wh.comp, 0, dt * 10); wh.len = Math.min(s.rest, lerp(wh.len, s.rest, dt * 10)); }
      }
      // ---- pass 2: anti-roll bars
      for (const [l, r] of [[0, 1], [2, 3]]) { const L = this.wheels[l], Rw = this.wheels[r]; if (L.contact && Rw.contact) { const f = s.arb * (L.comp - Rw.comp); L.Fs += f; Rw.Fs -= f; } }
      // ---- pass 3: tyres
      let slipSum = 0; this.onGround = false;
      for (const wh of this.wheels) {
        const Fz = clamp(wh.Fs, 0, m * G * 2.2);
        const brakeT = (wh.front ? s.brake : s.brake * 0.62) * brk + (!wh.front && inp.hb ? 4200 : 0);
        if (!wh.contact || Fz <= 0) {
          // airborne wheel: engine and brakes act on its inertia only
          wh.omega += ((wh.driveT || 0) / s.wheelI) * dt; const bi = (brakeT * dt) / s.wheelI; wh.omega = Math.abs(wh.omega) <= bi ? 0 : wh.omega - Math.sign(wh.omega) * bi; wh.omega *= 1 - dt * 0.3; wh.sr = 0;
          if (wh.driven) { const wMax = s.redline / (Math.abs(ratio) * 9.549); if (Math.abs(wh.omega) > wMax) wh.omega = Math.sign(wh.omega) * wMax; }      // rev limiter holds a free-spinning wheel
          continue;
        }
        this.onGround = true;
        const n = tD.set(wh.nx, wh.ny, wh.nz);
        const d = wh.front ? this.steer : 0;
        const wf = tE.copy(az).multiplyScalar(Math.cos(d)).addScaledVector(ax, Math.sin(d));
        wf.addScaledVector(n, -wf.dot(n)).normalize();
        const wl = new T.Vector3().crossVectors(n, wf).normalize();
        const cp = new T.Vector3(wh.mx, wh.gy, wh.mz), r = cp.clone().sub(pos);
        const vc = new T.Vector3().crossVectors(w, r).add(vel);
        const vL = vc.dot(wf), vS = vc.dot(wl), vAbs = Math.hypot(vL, vS);
        const mu = s.mu * wh.grip * clamp(1 - 0.1 * (Fz / wh.Fz0 - 1), 0.72, 1.12);
        // lateral slip angle, with relaxation length
        const al = Math.atan2(vS, Math.max(Math.abs(vL), 1.0));
        wh.alpha += (al - wh.alpha) * Math.min(1, (vAbs * dt) / 0.3 + dt * 6);
        // combined slip: both forces come from one slip vector normalised by each curve's peak (similarity method),
        // so a locked or spinning wheel loses its side grip - that is what swings the tail out on a handbrake turn
        const syN = wh.alpha / 0.141;
        const combX = (sr) => { const sxN = sr / 0.119, sN = Math.max(1e-6, Math.hypot(sxN, syN)); return (MFx(sN * 0.119) * sxN) / sN; };
        // longitudinal: implicit spin update, then brakes (which may lock the wheel)
        const den = Math.max(Math.abs(vL), 2.5), R = s.tireR;
        let sr = (wh.omega * R - vL) / den;
        const Fx0 = combX(sr) * mu * Fz, k = (mu * Fz * 30) / (1 + (14 * sr) ** 2), dF = (k * R) / den;
        let om = (s.wheelI * wh.omega + dt * ((wh.driveT || 0) - R * Fx0 + R * dF * wh.omega)) / (s.wheelI + dt * R * dF);
        const bImp = (brakeT * dt) / s.wheelI;
        if (this.abs && !inp.hb && bImp > 0 && Math.abs(vL) > 2) {
          // ABS: modulate the brake so the wheel never turns slower than 10% slip (just short of the peak); a wheel that is already locked gets released
          const omT = (vL * 0.9) / R;
          om = vL > 0 ? (om > omT ? Math.max(omT, om - bImp) : om) : (om < omT ? Math.min(omT, om + bImp) : om);
        } else if (Math.abs(om) <= bImp) om = 0; else om -= Math.sign(om) * bImp;
        wh.omega = om; sr = (om * R - vL) / den; wh.sr = sr;
        const sxN = sr / 0.119, sN = Math.max(1e-6, Math.hypot(sxN, syN));
        let Fx = ((MFx(sN * 0.119) * sxN) / sN) * mu * Fz;
        let Fy = -((MFy(sN * 0.141) * syN) / sN) * mu * Fz;
        // blended into a damper at crawling speed
        const lowK = 1 - sstep(0.6, 3, vAbs);
        if (lowK > 0) {
          Fy = lerp(Fy, clamp(-vS * (m / 4) * 16, -mu * Fz, mu * Fz), lowK);
          if ((brk > 0.1 || inp.hb) && Math.abs(vL) < 1.2 && thr < 0.1) Fx = lerp(Fx, clamp(-vL * (m / 4) * 16, -mu * Fz, mu * Fz), lowK);
        }
        const mag = Math.hypot(Fx, Fy), lim = mu * Fz * 1.02;
        if (mag > lim) { Fx *= lim / mag; Fy *= lim / mag; }
        slipSum += Math.abs(wh.alpha) * (vAbs > 5 ? 1 : 0) + Math.max(0, Math.abs(sr) - 0.2);
        const Fw = new T.Vector3().addScaledVector(wf, Fx).addScaledVector(wl, Fy).addScaledVector(ay, wh.Fs > 0 ? wh.Fs : 0);
        F.add(Fw); Tq.add(new T.Vector3().crossVectors(r, Fw));
        wh.fx = Fx; wh.fy = Fy; wh.fz = Fz;
      }
      this.slip = slipSum / 4;
      this.airT = this.onGround ? 0 : this.airT + dt;
      // ---- aero + rolling resistance
      F.addScaledVector(vel, -0.5 * RHO * s.cd * s.area * speed);
      if (vFwd > 0) F.addScaledVector(ay, -0.5 * RHO * s.cl * s.area * vFwd * vFwd);
      if (this.onGround && Math.abs(vFwd) > 0.2) F.addScaledVector(az, -Math.sign(vFwd) * 0.012 * m * G);
      // ---- water
      const wl = W.waterAt(pos.x, pos.z);
      if (wl !== null && pos.y < wl + 0.3) { this.submerged += dt; F.addScaledVector(vel, -m * 2.4); F.y += m * G * clamp((wl + 0.3 - pos.y) * 1.1, 0, 0.9); w.multiplyScalar(1 - dt * 2); } else this.submerged = 0;
      // ---- integrate (semi-implicit Euler; Euler's equations in the body frame)
      vel.addScaledVector(F, dt / m); pos.addScaledVector(vel, dt);
      const qi = tQ.copy(q).invert();
      const wb = w.clone().applyQuaternion(qi), tb = Tq.applyQuaternion(qi), I = this.I;
      const Iw = new T.Vector3(I.x * wb.x, I.y * wb.y, I.z * wb.z), gyro = new T.Vector3().crossVectors(wb, Iw);
      wb.x += ((tb.x - gyro.x) / I.x) * dt; wb.y += ((tb.y - gyro.y) / I.y) * dt; wb.z += ((tb.z - gyro.z) / I.z) * dt;
      w.copy(wb.applyQuaternion(q)).multiplyScalar(1 - dt * 0.05);
      const dq = new T.Quaternion(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 0).multiply(q);
      q.set(q.x + dq.x, q.y + dq.y, q.z + dq.z, q.w + dq.w).normalize();
      // ---- body vs ground (roll-overs, belly landings)
      this.bodyGround(dt);
      if (!Number.isFinite(pos.x + pos.y + pos.z + vel.x + vel.y + vel.z + q.x + q.y + q.z + q.w + w.x + w.y + w.z)) {
        if (!NB.nanWarned) { NB.nanWarned = true; console.warn("vehicle state went non-finite; restored", this.spec.id); }
        if (this.good) { pos.copy(this.good.pos); q.copy(this.good.q); } vel.set(0, 0, 0); w.set(0, 0, 0); this.wheels.forEach((wh) => { wh.omega = 0; wh.alpha = 0; });
      } else { if (!this.good) this.good = { pos: new T.Vector3(), q: new T.Quaternion() }; this.good.pos.copy(pos); this.good.q.copy(q); }
      // ---- world clamp
      const B = W.bounds; if (pos.x < B.x0 || pos.x > B.x1 || pos.z < B.z0 || pos.z > B.z1) { pos.x = clamp(pos.x, B.x0, B.x1); pos.z = clamp(pos.z, B.z0, B.z1); vel.multiplyScalar(0.3); }
      // ---- sleep when parked (wrecks)
      if (this.canSleep && speed < 0.25 && w.length() < 0.15 && thr < 0.05) this.sleep += dt; else this.sleep = 0;
    }
    bodyGround() {
      const s = this.spec, q = this.q, pos = this.pos;
      const yB = -s.comH + 0.28, yT = s.hgt - s.comH;
      for (const [x, y, z] of [[1, yB, 1], [-1, yB, 1], [1, yB, -1], [-1, yB, -1], [1, yT, 1], [-1, yT, 1], [1, yT, -1], [-1, yT, -1]]) {
        const c = tD.set(x * s.wid * 0.5, y, z * s.len * 0.48).applyQuaternion(q).add(pos);
        const g = this.W.groundAt(c.x, c.z, c.y, 0.35);
        if (c.y < g.y) this.impulse(new T.Vector3(g.nx, g.ny, g.nz), c.clone(), g.y - c.y, 0.2, 0.55);
      }
    }
    // push out along n by depth at world point p, then an impulse with restitution e and friction mu (static world)
    impulse(n, p, depth, e = 0.25, muF = 0.45) {
      this.pos.addScaledVector(n, depth * 0.9);
      const r = p.clone().sub(this.pos), v = new T.Vector3().crossVectors(this.w, r).add(this.vel), vn = v.dot(n);
      if (vn >= 0) return 0;
      const k = this.invMassAlong(n, r), j = (-(1 + e) * vn) / k;
      this.applyImpulse(n.clone().multiplyScalar(j), r);
      const vt = v.clone().addScaledVector(n, -vn), vtl = vt.length();
      if (vtl > 1e-3) { const t = vt.divideScalar(vtl), kt = this.invMassAlong(t, r), jt = Math.min(vtl / kt, muF * j); this.applyImpulse(t.multiplyScalar(-jt), r); }
      return -vn;
    }
    invWorldI(v) { const qi = tQ.copy(this.q).invert(); const b = v.clone().applyQuaternion(qi); b.set(b.x / this.I.x, b.y / this.I.y, b.z / this.I.z); return b.applyQuaternion(this.q); }
    invMassAlong(n, r) { const rn = new T.Vector3().crossVectors(r, n); return 1 / this.m + new T.Vector3().crossVectors(this.invWorldI(rn), r).dot(n); }
    applyImpulse(J, r) { this.vel.addScaledVector(J, 1 / this.m); this.w.add(this.invWorldI(new T.Vector3().crossVectors(r, J))); this.sleep = 0; }
    // footprint used for 2D collision tests
    obb() { tA.set(0, 0, 1).applyQuaternion(this.q); const h = Math.atan2(tA.x, tA.z); return { x: this.pos.x, z: this.pos.z, h, hl: this.hl, hw: this.hw }; }
    yRange() { return [this.pos.y - this.spec.comH + 0.2, this.pos.y + this.spec.hgt - this.spec.comH]; }
    // collide with static oriented boxes of the world
    collideWorld() {
      const W = this.W, o = this.obb(), [y0, y1] = this.yRange();
      for (const k of W.collidersNear(o.x, o.z)) {
        const c = W.colliders[k]; if (y1 < c.y0 || y0 > c.y1) continue;
        const r = NB.sat(o, c); if (!r) continue;
        const p = NB.contactPoint(o, c, r.n, this.pos.y);
        const v = this.impulse(new T.Vector3(r.n[0], 0, r.n[1]), p, r.d, 0.18, 0.35);
        if (v > 2.5) this.events.push({ type: c.kind === "building" || c.kind === "wall" || c.kind === "pillar" || c.kind === "rail" ? "wall" : "prop", x: p.x, y: p.y, z: p.z, v });
      }
    }
    // update the visual model
    sync(dt) {
      const md = this.model, s = this.spec; if (!md) return;
      md.root.position.copy(this.pos); md.root.quaternion.copy(this.q);
      this.wheels.forEach((wh, i) => {
        const v = md.wheels[i]; v.piv.position.set(wh.x, wh.yM - wh.len, wh.z); v.piv.rotation.set(0, wh.front ? this.steer : 0, 0);
        wh.spin += wh.omega * dt; v.spin.rotation.x = wh.spin;
      });
      if (md.tail) md.tail.material = this.gear < 0 ? revMat : this.braking ? brakeMat : tailMat;
    }
  };

  // ================================================================== shared collision helpers
  NB.sat = function (a, b) {
    const axes = [[Math.sin(a.h), Math.cos(a.h)], [Math.cos(a.h), -Math.sin(a.h)], [Math.sin(b.h), Math.cos(b.h)], [Math.cos(b.h), -Math.sin(b.h)]];
    const dx = a.x - b.x, dz = a.z - b.z; let best = 1e9, bn = null;
    for (const [nx, nz] of axes) {
      const ra = a.hl * Math.abs(Math.sin(a.h) * nx + Math.cos(a.h) * nz) + a.hw * Math.abs(Math.cos(a.h) * nx - Math.sin(a.h) * nz);
      const rb = b.hl * Math.abs(Math.sin(b.h) * nx + Math.cos(b.h) * nz) + b.hw * Math.abs(Math.cos(b.h) * nx - Math.sin(b.h) * nz);
      const d = dx * nx + dz * nz, o = ra + rb - Math.abs(d);
      if (o <= 0) return null;
      if (o < best) { best = o; bn = d < 0 ? [-nx, -nz] : [nx, nz]; }
    }
    return bn ? { n: bn, d: best } : null;
  };
  const corners = (o) => { const f = [Math.sin(o.h), Math.cos(o.h)], r = [Math.cos(o.h), -Math.sin(o.h)]; return [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => [o.x + f[0] * o.hl * a + r[0] * o.hw * b, o.z + f[1] * o.hl * a + r[1] * o.hw * b]); };
  const inside = (o, p, m = 0) => { const dx = p[0] - o.x, dz = p[1] - o.z; return Math.abs(dx * Math.sin(o.h) + dz * Math.cos(o.h)) <= o.hl + m && Math.abs(dx * Math.cos(o.h) - dz * Math.sin(o.h)) <= o.hw + m; };
  // the contact point: the deepest corner of `a` inside `b`, else a corner of `b` inside `a`, else the midpoint
  NB.contactPoint = function (a, b, n, y) {
    let best = null, bd = 1e9;
    for (const p of corners(a)) if (inside(b, p, 0.05)) { const d = p[0] * n[0] + p[1] * n[1]; if (d < bd) { bd = d; best = p; } }
    if (!best) for (const p of corners(b)) if (inside(a, p, 0.05)) { best = p; break; }
    if (!best) best = [(a.x + b.x) / 2, (a.z + b.z) / 2];
    return new T.Vector3(best[0], y, best[1]);
  };
  // two dynamic vehicles
  NB.collideVehicles = function (A, B) {
    const oa = A.obb(), ob = B.obb(); if ((oa.x - ob.x) ** 2 + (oa.z - ob.z) ** 2 > 64) return 0;
    const [a0, a1] = A.yRange(), [b0, b1] = B.yRange(); if (a1 < b0 || b1 < a0) return 0;
    const r = NB.sat(oa, ob); if (!r) return 0;
    const n = new T.Vector3(r.n[0], 0, r.n[1]), p = NB.contactPoint(oa, ob, r.n, (A.pos.y + B.pos.y) / 2);
    const tot = A.m + B.m; A.pos.addScaledVector(n, (r.d * B.m) / tot); B.pos.addScaledVector(n, (-r.d * A.m) / tot);
    const ra = p.clone().sub(A.pos), rb = p.clone().sub(B.pos);
    const va = new T.Vector3().crossVectors(A.w, ra).add(A.vel), vb = new T.Vector3().crossVectors(B.w, rb).add(B.vel), rv = va.sub(vb), vn = rv.dot(n);
    if (vn >= 0) return 0;
    const k = A.invMassAlong(n, ra) + B.invMassAlong(n, rb), j = (-(1 + 0.3) * vn) / k, J = n.clone().multiplyScalar(j);
    A.applyImpulse(J, ra); B.applyImpulse(J.clone().negate(), rb);
    const vt = rv.clone().addScaledVector(n, -vn), vtl = vt.length();
    if (vtl > 1e-3) { const t = vt.divideScalar(vtl), kt = A.invMassAlong(t, ra) + B.invMassAlong(t, rb), jt = Math.min(vtl / kt, 0.4 * j); A.applyImpulse(t.clone().multiplyScalar(-jt), ra); B.applyImpulse(t.clone().multiplyScalar(jt), rb); }
    return -vn;
  };
})();
