/* NEON BAY v2 — traffic on the street graph, pedestrians on the sidewalks, knock-over street furniture.
   Traffic is kinematic (cheap) while it drives by the rules; anything that hits it turns it into a full
   NB.Vehicle, so every crash is simulated with real masses and inertia.                              */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp, lerp, sstep } = NB;
  const KINDS = ["sedan", "sedan", "sedan", "suv", "suv", "hatch", "hatch", "taxi", "van", "coupe"];
  const COLORS = ["#f1f1ee", "#141518", "#9ea3a8", "#5d636b", "#1f2f5a", "#8c1c1c", "#5b1a2a", "#2aa6a0", "#e8d9b5", "#3b6b8a", "#c9c2b5", "#101010"];

  NB.Traffic = class {
    constructor(W, scene, rng) {
      this.W = W; this.scene = scene; this.rng = rng; this.cars = []; this.time = 0;
      this.R = (a, b) => a + rng() * (b - a);
      // pedestrians
      this.walks = W.blocks.filter((b) => b.type !== "riverpark" && b.curb).map((b) => { const p = NB.insetConvex(b.curb, 1.75); if (!p) return null;
        let L = 0; const seg = p.map((a, k) => { const q = p[(k + 1) % p.length], l = Math.hypot(q[0] - a[0], q[1] - a[1]); const o = { a, q, l, s: L }; L += l; return o; }); return { b, seg, L }; }).filter(Boolean);
      this.peds = [];
      const N = 120, geo = {
        torso: NB.mergeGeos([{ g: new T.BoxGeometry(0.46, 0.6, 0.26), m: NB.M4(0, 1.12, 0) }, { g: new T.BoxGeometry(0.11, 0.58, 0.13), m: NB.M4(0.3, 1.1, 0) }, { g: new T.BoxGeometry(0.11, 0.58, 0.13), m: NB.M4(-0.3, 1.1, 0) }]),
        head: new T.SphereGeometry(0.13, 10, 8).translate(0, 1.58, 0), leg: new T.BoxGeometry(0.16, 0.8, 0.19).translate(0, -0.4, 0) };
      const mat = new T.MeshStandardMaterial({ roughness: 0.8 });
      this.pm = {}; for (const k of ["torso", "head", "legL", "legR"]) { const m = new T.InstancedMesh(k.startsWith("leg") ? geo.leg : geo[k], mat, N); m.frustumCulled = false; m.castShadow = true; scene.add(m); this.pm[k] = m; }
      const SKIN = ["#f1c7a5", "#d9a47c", "#a8704a", "#7a4a2c", "#5a3520", "#f5d6bd"], SHIRT = ["#ffffff", "#ff5f8f", "#39c6ff", "#ffe066", "#7dff9a", "#222222", "#ff9b54", "#9f7aea", "#e0e0e0", "#2a6fdb"], PANTS = ["#1c2a4a", "#2b2b2b", "#d8cfb8", "#3b5b3b", "#6b6b6b", "#1f1f1f"];
      const pick = (a) => a[Math.floor(rng() * a.length)];
      for (let n = 0; n < N; n++) { const pd = { n }; this.peds.push(pd);
        this.pm.torso.setColorAt(n, new T.Color(pick(SHIRT))); this.pm.head.setColorAt(n, new T.Color(pick(SKIN))); const pc = new T.Color(pick(PANTS)); this.pm.legL.setColorAt(n, pc); this.pm.legR.setColorAt(n, pc); }
      // knockables grid
      this.KG = 24; this.kgrid = new Map();
      W.knockables.forEach((k, n) => { const key = Math.floor(k.x / this.KG) * 7919 + Math.floor(k.z / this.KG); if (!this.kgrid.has(key)) this.kgrid.set(key, []); this.kgrid.get(key).push(n); });
    }
    // ---------------------------------------------------------------- kinematic cars
    makeModel(kind, hex) { const spec = NB.TRAFFIC_SPEC[kind]; const md = NB.makeCarModel(spec, hex, { body: kind }); this.scene.add(md.root); return { spec, md }; }
    spawn(near, rmin, rmax, all) {
      const W = this.W, R = this.R;
      for (let tries = 0; tries < 40; tries++) {
        const e = W.liveEdges[Math.floor(this.rng() * W.liveEdges.length)];
        const dir = this.rng() < 0.5 ? 1 : -1, lane = Math.floor(this.rng() * e.lanes);
        const sEnd = e.len - (dir > 0 ? e.set[1] : e.set[0]), sStart = dir > 0 ? e.set[0] : e.set[1];
        if (sEnd - sStart < 10) continue;
        const s = R(sStart + 2, sEnd - 6), [x, y, z, h] = W.lanePos(e, dir, s, e.laneOff[lane]);
        const d = Math.hypot(x - near.x, z - near.z); if (d < rmin || d > rmax) continue;
        if (all.some((o) => Math.hypot(o.pos.x - x, o.pos.z - z) < 11)) continue;
        const kind = KINDS[Math.floor(this.rng() * KINDS.length)], { spec, md } = this.makeModel(kind, kind === "taxi" ? "#ffcc1a" : COLORS[Math.floor(this.rng() * COLORS.length)]);
        const c = { kin: true, mode: "lane", kind, spec, model: md, e, dir, lane, off: e.laneOff[lane], offT: e.laneOff[lane], s, v: R(7, 11), cruise: e.limit * R(0.8, 1.05), pos: new T.Vector3(x, y + spec.comH, z), h, pitch: 0, hl: spec.len / 2, hw: spec.wid / 2 };
        this.chooseNext(c); this.cars.push(c); this.pose(c, 0); return c;
      }
      return null;
    }
    addParked(x, z, h) {
      const kind = ["sedan", "suv", "hatch", "coupe"][Math.floor(this.rng() * 4)], { spec, md } = this.makeModel(kind, COLORS[Math.floor(this.rng() * COLORS.length)]);
      const y = this.W.groundAt(x, z, 1e9).y;
      const c = { kin: true, mode: "parked", kind, spec, model: md, pos: new T.Vector3(x, y + spec.comH, z), h, pitch: 0, v: 0, hl: spec.len / 2, hw: spec.wid / 2, parked: true };
      this.cars.push(c); this.pose(c, 0); return c;
    }
    endNode(c) { return c.dir > 0 ? c.e.b : c.e.a; }
    chooseNext(c) {
      const W = this.W, ni = this.endNode(c), n = W.nodes[ni];
      const inDx = c.e.ux * c.dir, inDz = c.e.uz * c.dir;
      const opts = n.live.filter((ei) => ei !== c.e.id).map((ei) => { const e = W.edges[ei], dir = e.a === ni ? 1 : -1, ox = e.ux * dir, oz = e.uz * dir;
        const turn = Math.atan2(inDx * oz - inDz * ox, inDx * ox + inDz * oz);            // x east, z south: + = right turn, - = left
        return { e, dir, turn, w: Math.abs(turn) < 0.5 ? 3 : 1.4 }; });
      if (!opts.length) { c.next = { e: c.e, dir: -c.dir, turn: Math.PI }; c.offT = c.e.laneOff[0]; return; }
      let r = this.rng() * opts.reduce((a, o) => a + o.w, 0), ch = opts[0];
      for (const o of opts) { r -= o.w; if (r <= 0) { ch = o; break; } }
      c.next = ch;
      const lanes = c.e.laneOff;
      c.offT = ch.turn > 0.5 ? lanes[lanes.length - 1] : ch.turn < -0.5 ? lanes[0] : c.off;       // right turns from the kerb lane, left from the inner
    }
    leader(c, fx, fz, all) {
      let best = 99;
      for (const o of all) { if (o === c) continue; const rx = o.pos.x - c.pos.x, rz = o.pos.z - c.pos.z; if (rx * rx + rz * rz > 1600 || Math.abs(o.pos.y - c.pos.y) > 3) continue;
        const a = rx * fx + rz * fz, l = Math.abs(-rx * fz + rz * fx); if (a > 0 && a < best && l < 2.1 + (o.hw || 1) * 0.4) best = a; }
      for (const pd of this.peds) { if (pd.mode === "down" || !pd.x) continue; const rx = pd.x - c.pos.x, rz = pd.z - c.pos.z, a = rx * fx + rz * fz; if (a > 0 && a < 14 && a < best && Math.abs(-rx * fz + rz * fx) < 2.2) best = a; }
      return best;
    }
    stepCar(c, dt, all) {
      const W = this.W;
      if (c.mode === "lane") {
        const e = c.e, sEnd = e.len - (c.dir > 0 ? e.set[1] : e.set[0]), stopS = sEnd - 5.6;
        let vDes = c.cruise;
        const sg = W.signal(this.endNode(c), e.id, this.time);
        if (sg !== 0 && c.s < stopS + 0.4) { const dist = stopS - c.s; if (!(sg === 1 && dist < 7)) vDes = Math.min(vDes, Math.sqrt(Math.max(0, 9 * (dist - 0.3)))); }
        if (c.next && Math.abs(c.next.turn) > 0.5) vDes = Math.min(vDes, Math.max(6.5, Math.sqrt(Math.max(0, 2 * 3.5 * (sEnd - c.s))) + 6.5));
        const hx = Math.sin(c.h), hz = Math.cos(c.h), lead = this.leader(c, hx, hz, all);
        if (lead < 40) vDes = Math.min(vDes, Math.max(0, (lead - 7) * 0.95));
        c.v += clamp(vDes - c.v, -10 * dt, 3.0 * dt); c.v = Math.max(0, c.v);
        c.off += clamp(c.offT - c.off, -1.4 * dt, 1.4 * dt);
        c.s += c.v * dt;
        const [x, y, z, h] = W.lanePos(e, c.dir, Math.min(c.s, e.len), c.off);
        const [, y2] = W.lanePos(e, c.dir, Math.min(c.s + 2, e.len), c.off);
        c.pos.set(x, y + c.spec.comH, z); c.h = h; c.pitch = -Math.atan2(y2 - y, 2);
        if (c.s >= sEnd) this.startTurn(c);
      } else if (c.mode === "turn") {
        const t = c.u, fx = 2 * (1 - t) * (c.p1[0] - c.p0[0]) + 2 * t * (c.p2[0] - c.p1[0]), fz = 2 * (1 - t) * (c.p1[1] - c.p0[1]) + 2 * t * (c.p2[1] - c.p1[1]), fl = Math.hypot(fx, fz) || 1;
        let vDes = Math.abs(c.next.turn) < 0.5 ? c.cruise : 6.5;
        const lead = this.leader(c, fx / fl, fz / fl, all); if (lead < 30) vDes = Math.min(vDes, Math.max(0, (lead - 6.5) * 0.9));
        c.v += clamp(vDes - c.v, -10 * dt, 3 * dt); c.v = Math.max(0, c.v); c.u += (c.v * dt) / c.tl;
        if (c.u >= 1) { const nx = c.next; c.e = nx.e; c.dir = nx.dir; c.s = c.dir > 0 ? nx.e.set[0] : nx.e.set[1]; c.lane = Math.max(0, nx.e.laneOff.indexOf(c.nOff)); c.off = c.nOff; c.offT = c.nOff; c.mode = "lane"; this.chooseNext(c); }
        else { const u = c.u, a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, q = u * u; c.pos.set(a * c.p0[0] + b * c.p1[0] + q * c.p2[0], lerp(c.y0, c.y1, u) + c.spec.comH, a * c.p0[1] + b * c.p1[1] + q * c.p2[1]); c.h = Math.atan2(fx, fz); c.pitch = 0; }
      }
    }
    startTurn(c) {
      const W = this.W, nx = c.next, lanes = nx.e.laneOff;
      const nOff = nx.turn > 0.5 ? lanes[lanes.length - 1] : nx.turn < -0.5 ? lanes[0] : lanes[Math.min(lanes.length - 1, c.e.laneOff.indexOf(c.offT) >= 0 ? c.e.laneOff.indexOf(c.offT) : 0)];
      const [x0, y0, z0, h0] = W.lanePos(c.e, c.dir, c.e.len - (c.dir > 0 ? c.e.set[1] : c.e.set[0]), c.off);
      const sN = nx.dir > 0 ? nx.e.set[0] : nx.e.set[1], [x2, y2, z2, h2] = W.lanePos(nx.e, nx.dir, sN, nOff);
      const d0 = [Math.sin(h0), Math.cos(h0)], d2 = [Math.sin(h2), Math.cos(h2)], den = d0[0] * d2[1] - d0[1] * d2[0];
      let p1 = [(x0 + x2) / 2, (z0 + z2) / 2];
      if (Math.abs(den) > 0.15) { const t = ((x2 - x0) * d2[1] - (z2 - z0) * d2[0]) / den; if (t > 0 && t < 40) p1 = [x0 + d0[0] * t, z0 + d0[1] * t]; }
      let len = 0, px = x0, pz = z0; for (let u = 1; u <= 8; u++) { const t = u / 8, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, q = t * t, qx = a * x0 + b * p1[0] + q * x2, qz = a * z0 + b * p1[1] + q * z2; len += Math.hypot(qx - px, qz - pz); px = qx; pz = qz; }
      Object.assign(c, { mode: "turn", p0: [x0, z0], p1, p2: [x2, z2], y0, y1: y2, tl: Math.max(1, len), u: 0, nOff });
    }
    pose(c, dt) {
      const md = c.model; md.root.position.copy(c.pos); md.root.quaternion.setFromEuler(new T.Euler(c.pitch, c.h, 0, "YXZ"));
      const s = c.spec, a = s.wb * (1 - s.wd), b = s.wb * s.wd;
      md.wheels.forEach((w, i) => { const front = i < 2, side = i % 2 === 0 ? 1 : -1; w.piv.position.set(side * s.track / 2, -s.comH + s.tireR, front ? a : -b); w.spin.rotation.x += ((c.v || 0) * dt) / s.tireR; });
      md.tail.material = md.tail.material;
    }
    // turn a kinematic car into a simulated one (it just got hit)
    wake(c) {
      const veh = new NB.Vehicle(c.spec, this.W, c.model);
      veh.pos.copy(c.pos); veh.q.setFromEuler(new T.Euler(c.pitch, c.h, 0, "YXZ"));
      const v = c.v || 0; veh.vel.set(Math.sin(c.h) * v, 0, Math.cos(c.h) * v); veh.wheels.forEach((w) => (w.omega = v / c.spec.tireR));
      veh.inp.brk = 0.45; veh.canSleep = true; veh.traffic = true; veh.hazard = true;
      c.dead = true; return veh;
    }
    removeFar(near, r) { for (const c of this.cars) if (!c.parked && Math.hypot(c.pos.x - near.x, c.pos.z - near.z) > r) { this.scene.remove(c.model.root); c.dead = true; } this.cars = this.cars.filter((c) => !c.dead); }
    update(dt, all) { this.time += dt; for (const c of this.cars) if (!c.dead && !c.parked) this.stepCar(c, dt, all); for (const c of this.cars) if (!c.dead) this.pose(c, dt); }

    // ---------------------------------------------------------------- pedestrians
    walkPos(wk, t) { t = ((t % wk.L) + wk.L) % wk.L; for (const s of wk.seg) if (t <= s.s + s.l) { const u = (t - s.s) / s.l; return [lerp(s.a[0], s.q[0], u), lerp(s.a[1], s.q[1], u), (s.q[0] - s.a[0]) / s.l, (s.q[1] - s.a[1]) / s.l]; } const s = wk.seg[0]; return [s.a[0], s.a[1], 1, 0]; }
    spawnPed(pd, near, rmin, rmax) {
      for (let tries = 0; tries < 30; tries++) { const wk = this.walks[Math.floor(this.rng() * this.walks.length)], t = this.R(0, wk.L), [x, z] = this.walkPos(wk, t);
        const d = Math.hypot(x - near.x, z - near.z); if (d < rmin || d > rmax) continue;
        Object.assign(pd, { wk, t, dir: this.rng() < 0.5 ? 1 : -1, spd: this.R(1.1, 1.7), mode: "walk", x, z, y: this.W.terrainY(x, z) + this.W.CURB_H, vx: 0, vz: 0, vy: 0, yaw: 0, ph: this.R(0, 6), tx: 0, tz: 0, timer: 0 }); return true; }
      return false;
    }
    updatePeds(dt, dyn, player, onHit) {
      const W = this.W;
      for (const pd of this.peds) {
        if (!pd.wk) { this.spawnPed(pd, player.pos, 0, 240); continue; }
        if (pd.mode === "walk" || pd.mode === "return") {
          for (const v of dyn) { const rx = pd.x - v.pos.x, rz = pd.z - v.pos.z, d2 = rx * rx + rz * rz, sp = Math.hypot(v.vel.x, v.vel.z);
            if (d2 < 120 && sp > 6 && rx * v.vel.x + rz * v.vel.z > 0) { const dd = Math.sqrt(d2) || 1, side = Math.sign(-rx * v.vel.z + rz * v.vel.x) || 1; pd.mode = "flee"; pd.timer = 1.8;
              pd.vx = (-v.vel.z / sp) * side * 5.2 + (rx / dd) * 2; pd.vz = (v.vel.x / sp) * side * 5.2 + (rz / dd) * 2; break; } }
        }
        if (pd.mode !== "fly" && pd.mode !== "down") {
          for (const v of dyn) { const sp = Math.hypot(v.vel.x, v.vel.z); if (sp < 3) continue; const rx = pd.x - v.pos.x, rz = pd.z - v.pos.z; if (rx * rx + rz * rz > 16 || Math.abs(pd.y - v.pos.y) > 2.5) continue;
            const o = v.obb(); if (Math.abs(rx * Math.sin(o.h) + rz * Math.cos(o.h)) < o.hl + 0.3 && Math.abs(rx * Math.cos(o.h) - rz * Math.sin(o.h)) < o.hw + 0.3) {
              pd.mode = "fly"; pd.vx = v.vel.x * 0.85 + rx; pd.vz = v.vel.z * 0.85 + rz; pd.vy = 3 + sp * 0.18; pd.y += 0.3; pd.wx = this.R(-6, 6); pd.wz = this.R(-6, 6); pd.tx = pd.tz = 0;
              v.vel.multiplyScalar(0.97); onHit(pd, v, sp); break; } }
        }
        if (pd.mode === "walk" || pd.mode === "return") {
          pd.t += pd.dir * pd.spd * dt; const [x, z, fx, fz] = this.walkPos(pd.wk, pd.t);
          if (pd.mode === "return") { pd.x = lerp(pd.x, x, Math.min(1, dt * 1.5)); pd.z = lerp(pd.z, z, Math.min(1, dt * 1.5)); if (Math.hypot(pd.x - x, pd.z - z) < 0.3) pd.mode = "walk"; } else { pd.x = x; pd.z = z; }
          pd.y = W.terrainY(pd.x, pd.z) + W.CURB_H; pd.yaw = Math.atan2(fx * pd.dir, fz * pd.dir); pd.ph += pd.spd * dt * 4.2;
        } else if (pd.mode === "flee") {
          pd.timer -= dt; pd.x += pd.vx * dt; pd.z += pd.vz * dt; pd.y = W.groundAt(pd.x, pd.z, pd.y + 1).y; pd.yaw = Math.atan2(pd.vx, pd.vz); pd.ph += dt * 13;
          if (pd.timer <= 0) { pd.mode = "return"; let bt = pd.t, bd = 1e9; for (let s = 0; s < pd.wk.L; s += 2) { const [x, z] = this.walkPos(pd.wk, s), d = (x - pd.x) ** 2 + (z - pd.z) ** 2; if (d < bd) { bd = d; bt = s; } } pd.t = bt; }
        } else if (pd.mode === "fly") {
          pd.vy -= 18 * dt; pd.x += pd.vx * dt; pd.z += pd.vz * dt; pd.y += pd.vy * dt; pd.tx += pd.wx * dt; pd.tz += pd.wz * dt;
          const gy = W.groundAt(pd.x, pd.z, pd.y + 1).y;
          if (pd.y <= gy) { pd.y = gy; if (pd.vy < -4) { pd.vy *= -0.3; pd.vx *= 0.5; pd.vz *= 0.5; } else { pd.mode = "down"; pd.timer = 25; pd.vx = pd.vz = pd.vy = 0; } }
        } else if (pd.mode === "down") { pd.timer -= dt; if (pd.timer < 0) this.spawnPed(pd, player.pos, 110, 220); }
        if (pd.mode !== "fly" && Math.hypot(pd.x - player.pos.x, pd.z - player.pos.z) > 250) this.spawnPed(pd, player.pos, 90, 210);
      }
      const base = new T.Matrix4(), part = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), one = new T.Vector3(1, 1, 1), m = new T.Matrix4();
      this.peds.forEach((pd, n) => {
        if (!pd.wk) { m.makeScale(0, 0, 0); for (const k in this.pm) this.pm[k].setMatrixAt(n, m); return; }
        if (pd.mode === "down") e.set(-Math.PI / 2, pd.yaw, 0, "YXZ"); else if (pd.mode === "fly") e.set(pd.tx, pd.yaw, pd.tz, "YXZ"); else e.set(0, pd.yaw, 0);
        base.compose(v.set(pd.x, pd.y + (pd.mode === "down" ? 0.15 : 0), pd.z), q.setFromEuler(e), one);
        this.pm.torso.setMatrixAt(n, base); this.pm.head.setMatrixAt(n, base);
        const swing = pd.mode === "walk" || pd.mode === "return" ? Math.sin(pd.ph) * 0.5 : pd.mode === "flee" ? Math.sin(pd.ph) * 0.9 : 0.3;
        for (const [key, sx, sg] of [["legL", 0.11, 1], ["legR", -0.11, -1]]) { part.compose(v.set(sx, 0.82, 0), q.setFromEuler(e.set(swing * sg, 0, 0)), one); this.pm[key].setMatrixAt(n, m.multiplyMatrices(base, part)); }
      });
      for (const k in this.pm) { this.pm[k].instanceMatrix.needsUpdate = true; if (this.pm[k].instanceColor) this.pm[k].instanceColor.needsUpdate = true; }
    }

    // ---------------------------------------------------------------- lamp posts + signals fall when hit
    updateKnock(dt, dyn, onHit) {
      const W = this.W, KG = this.KG; let moved = false;
      for (const v of dyn) {
        const sp = Math.hypot(v.vel.x, v.vel.z); if (sp < 4) continue; const o = v.obb();
        for (let gx = Math.floor(o.x / KG) - 1; gx <= Math.floor(o.x / KG) + 1; gx++) for (let gz = Math.floor(o.z / KG) - 1; gz <= Math.floor(o.z / KG) + 1; gz++) {
          const l = this.kgrid.get(gx * 7919 + gz); if (!l) continue;
          for (const n of l) { const it = W.knockables[n]; if (it.fall > 0 || Math.abs(it.y - v.pos.y) > 3) continue; const rx = it.x - o.x, rz = it.z - o.z;
            if (Math.abs(rx * Math.sin(o.h) + rz * Math.cos(o.h)) < o.hl + 0.2 && Math.abs(rx * Math.cos(o.h) - rz * Math.sin(o.h)) < o.hw + 0.2) {
              it.fall = 0.01; it.fx = v.vel.x / sp; it.fz = v.vel.z / sp; it.fv = 0.5 + sp * 0.05; v.vel.multiplyScalar(0.86);
              if (it.kind === 0 && W.darkenLamp) W.darkenLamp(it);
              onHit(it, v, sp); } }
        }
      }
      for (const it of W.knockables) if (it.fall > 0 && it.fall < 1.45) { it.fv += dt * 3.5; it.fall = Math.min(1.45, it.fall + it.fv * dt); moved = true; }
      if (moved) W.placeKnockables(false);
    }
  };
})();
