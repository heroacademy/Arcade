/* NEON BAY v2 — wanted level, police AI (real vehicles on A* routes), helicopter. */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp, lerp, sstep, angDiff, lerpAng } = NB;
  const WT = [0, 25, 80, 170, 290, 430];

  NB.Police = class {
    constructor(G) {
      this.G = G; this.W = G.W; this.cops = [];
      this.WS = { heat: 0, stars: 0, evade: 0, seen: false, bust: 0, busted: 0 };
      this.spawnT = 0; this.copMin = 80; this.copMax = 160;
      // helicopter (visual + searchlight)
      const h = (this.heli = { on: false, x: 0, y: 60, z: 0, h: 0, sx: 0, sz: 0, root: new T.Group() }), scene = G.scene;
      const hb = new T.MeshPhysicalMaterial({ color: 0x1b2433, metalness: 0.5, roughness: 0.35, clearcoat: 1 }), wh = NB.paint("#e9ecef"), trim = new T.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.5 });
      const add = (g, m, x = 0, y = 0, z = 0, par = h.root) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; par.add(o); return o; };
      add(new T.CapsuleGeometry(1.1, 2.4, 6, 12).rotateX(Math.PI / 2), hb); add(new T.BoxGeometry(0.5, 0.5, 5.2), wh, 0, 0.25, -3.8); add(new T.BoxGeometry(0.1, 1.3, 0.8), wh, 0.25, 0.8, -6.2);
      for (const s of [-1, 1]) add(new T.BoxGeometry(0.1, 0.1, 3.2), trim, s * 0.9, -1.35, 0.2);
      h.rotor = new T.Group(); h.rotor.position.y = 1.35; h.root.add(h.rotor); add(new T.BoxGeometry(11, 0.06, 0.32), trim, 0, 0, 0, h.rotor); add(new T.BoxGeometry(0.32, 0.06, 11), trim, 0, 0, 0, h.rotor);
      h.tail = new T.Group(); h.tail.position.set(0.35, 0.8, -6.2); h.root.add(h.tail); add(new T.BoxGeometry(0.05, 2.2, 0.18), trim, 0, 0, 0, h.tail);
      h.nav = [add(new T.SphereGeometry(0.12, 6, 5), new T.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }), -1.1, -0.3, 0.6), add(new T.SphereGeometry(0.12, 6, 5), new T.MeshBasicMaterial({ color: 0x20ff40, toneMapped: false }), 1.1, -0.3, 0.6)];
      h.beam = new T.Mesh(new T.CylinderGeometry(0.35, 1, 1, 24, 1, true).translate(0, -0.5, 0), new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, uniforms: { uI: { value: 0 } },
        vertexShader: "varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); vN = normalize(normalMatrix*normal); gl_Position = projectionMatrix*mv; }",
        fragmentShader: "varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform float uI; void main(){ float e = pow(abs(dot(vN, vV)), 1.5); gl_FragColor = vec4(vec3(0.75,0.85,1.0) * e * (0.25 + 0.75*vUv.y) * uI * 0.1, 1.0); }" }));
      h.beam.frustumCulled = false; h.beam.visible = false; h.root.visible = false; scene.add(h.beam, h.root);
    }
    addHeat(v) { this.WS.heat = Math.min(600, this.WS.heat + v); }
    setWanted(n) { this.WS.heat = n > 0 ? WT[n] + 1 : 0; this.WS.evade = 0; }
    nearest(p) { let d = 1e9, c = null; for (const o of this.cops) if (o.alive && !o.lost) { const dd = Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z); if (dd < d) { d = dd; c = o; } } return [d, c]; }
    spawn(p, rmin, rmax) {
      const W = this.W;
      for (let tries = 0; tries < 60; tries++) {
        const e = W.liveEdges[Math.floor(Math.random() * W.liveEdges.length)], s = e.len / 2;
        const [x, , z] = W.lanePos(e, 1, s, 0), d = Math.hypot(x - p.pos.x, z - p.pos.z); if (d < rmin || d > rmax) continue;
        const dir = e.ux * (p.pos.x - x) + e.uz * (p.pos.z - z) >= 0 ? 1 : -1;
        return this.spawnAt(x, z, Math.atan2(e.ux * dir, e.uz * dir), 12);
      }
      return null;
    }
    spawnAt(x, z, h, v) {
      const spec = NB.CARS.find((c) => c.id === "interceptor"), md = NB.makeCarModel(spec, "#101114"); this.G.scene.add(md.root);
      const c = new NB.Vehicle(spec, this.W, md); c.place(x, z, h, v); c.cop = true; c.alive = true; c.stuck = 0; c.path = null; c.pathT = 0; c.revT = 0;
      this.cops.push(c); this.G.dynamic.push(c); return c;
    }
    ai(c, p, dt) {
      const W = this.W, dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z, d = Math.hypot(dx, dz);
      let tx, tz;
      const los = d < 75 && W.clearLine(c.pos.x, c.pos.z, p.pos.x, p.pos.z, c.pos.y + 1);
      if (los) { tx = p.pos.x + p.vel.x * 0.5; tz = p.pos.z + p.vel.z * 0.5; c.path = null; }
      else {
        c.pathT -= dt;
        if (!c.path || c.pathT <= 0 || c.pi >= c.path.length) { c.path = W.astar(W.nearestNode(c.pos.x, c.pos.z), W.nearestNode(p.pos.x, p.pos.z)); c.pi = 0; c.pathT = 3; }
        while (c.pi < c.path.length - 1 && Math.hypot(W.nodes[c.path[c.pi]].x - c.pos.x, W.nodes[c.path[c.pi]].z - c.pos.z) < 13) c.pi++;
        const n = W.nodes[c.path[Math.min(c.pi, c.path.length - 1)]]; tx = n.x; tz = n.z;
      }
      const hd = c.heading, des = Math.atan2(tx - c.pos.x, tz - c.pos.z), err = angDiff(hd, des), ae = Math.abs(err);
      const inp = c.inp; inp.nitro = false; inp.hb = false;
      let vT = clamp(44 - ae * 40, 9, 44);
      if (los && d < 18) vT = Math.hypot(p.vel.x, p.vel.z) * 0.95 + (d - 7) * 1.4;
      inp.st = clamp(err * 2.4, -1, 1);
      inp.thr = c.vFwd < vT ? 1 : 0; inp.brk = c.vFwd > vT + 3 ? 1 : 0;
      // stuck against something: back out
      if (Math.abs(c.vFwd) < 1 && inp.thr) c.stuck += dt; else c.stuck = Math.max(0, c.stuck - dt * 2);
      if (c.stuck > 1.4 || c.revT > 0) { if (c.revT <= 0) c.revT = 1.6; c.revT -= dt; inp.thr = 0; inp.brk = 1; inp.st = -Math.sign(err); if (c.revT <= 0) c.stuck = 0; }
      c.farStuck = d > 170 && Math.abs(c.vFwd) < 1 ? (c.farStuck || 0) + dt : 0;
    }
    update(dt, p) {
      const WS = this.WS, G = this.G;
      for (const c of this.cops) if (c.alive && !c.lost) this.ai(c, p, dt); else if (c.alive) { c.inp.thr = 0; c.inp.brk = 0.6; c.inp.st = 0; }
      WS.stars = WT.filter((t, k) => k > 0 && WS.heat >= t).length;
      const [cd] = this.nearest(p), hs = this.heli.on && Math.hypot(this.heli.sx - p.pos.x, this.heli.sz - p.pos.z) < 22;
      WS.seen = cd < 95 || hs;
      if (WS.stars > 0) { WS.evade = WS.seen ? 0 : WS.evade + dt; if (WS.evade > 11) { WS.heat = 0; WS.stars = 0; G.toast("LOST THEM", "#7dff9a", true); this.cops.forEach((c) => (c.lost = true)); } }
      this.spawnT -= dt;
      if (this.spawnT <= 0) { this.spawnT = 0.8; const want = [0, 2, 3, 5, 6, 8][WS.stars]; if (this.cops.filter((c) => c.alive && !c.lost).length < want) this.spawn(p, this.copMin, this.copMax);
        for (const c of this.cops) if (c.alive && (Math.hypot(c.pos.x - p.pos.x, c.pos.z - p.pos.z) > 320 || c.farStuck > 4 || (c.lost && Math.hypot(c.pos.x - p.pos.x, c.pos.z - p.pos.z) > 150))) { G.removeVehicle(c); c.alive = false; }
        this.cops = this.cops.filter((c) => c.alive); }
      if (WS.stars > 0 && p.speed < 2.5 && cd < 8.5 && !G.autopilot) WS.bust += dt; else WS.bust = Math.max(0, WS.bust - dt);
      if (WS.bust > 2.6 && WS.busted <= 0) { WS.busted = 4; const lost = Math.round(G.money.cash * 0.1); G.money.cash -= lost; G.toast("BUSTED", "#ff3040", true, 3.6); }
      if (WS.busted > 0) { WS.busted -= dt; if (WS.busted <= 0) { WS.heat = 0; WS.stars = 0; WS.bust = 0; this.cops.forEach((c) => { G.removeVehicle(c); c.alive = false; }); this.cops = []; G.respawn(); } }
      this.updateHeli(dt, p);
    }
    updateHeli(dt, p) {
      const h = this.heli, U = NB.U, G = this.G;
      h.on = this.WS.stars >= 3 || (G.forceHeli && this.WS.stars > 0);
      if (h.on) {
        if (!h.root.visible) { h.root.visible = true; h.x = p.pos.x - 150; h.z = p.pos.z - 150; h.y = p.pos.y + 70; h.sx = p.pos.x; h.sz = p.pos.z; }
        const tx = p.pos.x + Math.sin(G.time * 0.25) * 28, tz = p.pos.z + Math.cos(G.time * 0.25) * 28, ty = p.pos.y + 46, dx = tx - h.x, dz = tz - h.z, d = Math.hypot(dx, dz), sp = Math.min(34, d * 0.9);
        if (d > 0.1) { h.x += (dx / d) * sp * dt; h.z += (dz / d) * sp * dt; h.h = lerpAng(h.h, Math.atan2(dx, dz), dt * 1.5); }
        h.y = lerp(h.y, ty, dt * 0.8); const lag = 1 - Math.exp(-dt * 2.2); h.sx = lerp(h.sx, p.pos.x + p.vel.x * 0.2, lag); h.sz = lerp(h.sz, p.pos.z + p.vel.z * 0.2, lag);
      } else if (h.root.visible) { h.y += dt * 12; h.x += dt * 40; if (h.y > p.pos.y + 150) h.root.visible = false; }
      h.root.position.set(h.x, h.y, h.z); h.root.rotation.set(0.12, h.h, Math.sin(G.time * 0.7) * 0.05); h.rotor.rotation.y += dt * 38; h.tail.rotation.x += dt * 50;
      h.nav.forEach((n, k) => (n.visible = Math.sin(G.time * 6 + k * 3) > 0.4));
      h.beam.visible = h.on && h.root.visible && !G.underground;
      if (h.beam.visible) {
        const gy = this.W.groundAt(h.sx, h.sz, p.pos.y + 3).y, from = new T.Vector3(h.x, h.y - 1.2, h.z), to = new T.Vector3(h.sx, gy, h.sz), dir = to.clone().sub(from), len = dir.length();
        h.beam.position.copy(from); h.beam.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), dir.clone().normalize()); h.beam.scale.set(len * 0.13, len, len * 0.13);
        const cp = G.camera.position, ax = dir.normalize(), rel = cp.clone().sub(from), along = rel.dot(ax), rad = Math.max(0.35, along * 0.13), off = rel.clone().addScaledVector(ax, -along).length();
        h.beam.material.uniforms.uI.value = (0.4 + U.uNight.value) * sstep(rad * 1.5, rad * 4.0, off);
        U.uSpot.value.set(h.sx, 0, h.sz, len * 0.1 + 1.5); U.uSpotI.value = 0.12 + U.uNight.value * 0.8;
      } else U.uSpotI.value = 0;
    }
  };
})();
