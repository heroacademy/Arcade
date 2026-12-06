/* NEON BAY v2 — HUD (minimap, tach, gear, assists, stars, cash) and the car-select showroom. */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp } = NB;

  // drive each car on a flat, empty test strip with the real physics and time it: honest 0-100 km/h numbers
  NB.measure = function (spec) {
    const flat = { groundAt: () => ({ y: 0, nx: 0, ny: 1, nz: 0, mat: 1, grip: 1 }), waterAt: () => null, collidersNear: () => [], colliders: [], bounds: { x0: -1e9, x1: 1e9, z0: -1e9, z1: 1e9 } };
    const v = new NB.Vehicle(spec, flat, null); v.place(0, 0, 0, 0);
    let t = 0, t100 = null, vmax = 0; const dt = 1 / 120;
    for (let k = 0; k < 120 * 3; k++) { v.inp.hb = true; v.step(dt); }        // settle on the springs (handbrake: holding the brake would select reverse)
    v.inp.hb = false; v.inp.thr = 1;
    for (let k = 0; k < 120 * 40; k++) { v.step(dt); t += dt; const kmh = v.vFwd * 3.6; if (t100 === null && kmh >= 100) t100 = t; vmax = Math.max(vmax, kmh); }
    return { t100, vmax };
  };

  NB.HUD = class {
    constructor(G, host) {
      this.G = G; const st = document.createElement("style");
      st.textContent = `
        .nb-hud{position:absolute;inset:0;pointer-events:none;font-family:"Arial Black","Helvetica Neue",Arial,sans-serif;color:#fff;overflow:hidden}
        .nb-o{text-shadow:-2px -2px 0 #000,2px -2px 0 #000,-2px 2px 0 #000,2px 2px 0 #000,0 3px 8px rgba(0,0,0,.6)}
        .nb-stars{position:absolute;right:28px;top:22px;display:flex;gap:4px;font-size:34px;line-height:1}
        .nb-stars span{color:rgba(255,255,255,.18)} .nb-stars span.on{color:#fff}
        .nb-cash{position:absolute;right:28px;top:64px;font-size:30px;color:#8cf28a}
        .nb-map{position:absolute;left:26px;bottom:26px;width:200px;height:200px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 4px rgba(0,0,0,.75),0 6px 20px rgba(0,0,0,.5)}
        .nb-tach{position:absolute;right:22px;bottom:18px;width:230px;height:230px}
        .nb-assist{position:absolute;right:252px;bottom:30px;display:flex;flex-direction:column;gap:6px;font:700 11px ui-monospace,Menlo,monospace;letter-spacing:.12em}
        .nb-assist span{padding:3px 7px;border:2px solid #000;background:rgba(0,0,0,.45)} .nb-assist span.on{background:#2f7df6} .nb-assist span.off{color:#ff8a8a}
        .nb-msgs{position:absolute;left:50%;bottom:120px;transform:translateX(-50%);text-align:center;font-size:26px;line-height:1.3}
        .nb-big{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-size:92px;white-space:nowrap}
        .nb-drift{position:absolute;left:50%;top:18%;transform:translateX(-50%);font-size:30px;color:#ff5fd2;white-space:nowrap}
        .nb-place{position:absolute;left:250px;bottom:34px;font-size:16px;letter-spacing:.08em;opacity:.9}
        .nb-sel{position:absolute;right:0;top:0;bottom:0;width:430px;background:linear-gradient(90deg,rgba(0,0,0,0),rgba(6,4,14,.78) 18%,rgba(6,4,14,.92));pointer-events:none;display:none;padding:54px 40px 0 70px;box-sizing:border-box}
        .nb-sel h2{margin:0;font:900 14px ui-monospace,Menlo,monospace;letter-spacing:.3em;color:#ff5fd2}
        .nb-sel .nm{margin-top:10px;font:900 46px/1 "Arial Black",Arial,sans-serif;font-style:italic;letter-spacing:-.02em}
        .nb-sel .cl{margin-top:6px;font:700 13px ui-monospace,Menlo,monospace;letter-spacing:.2em;color:#b9b4c8;text-transform:uppercase}
        .nb-sel .st{margin-top:26px;display:grid;grid-template-columns:110px 1fr 86px;gap:9px 12px;align-items:center;font:700 12px ui-monospace,Menlo,monospace;letter-spacing:.08em}
        .nb-sel .st i{display:block;height:8px;background:rgba(255,255,255,.12)} .nb-sel .st i b{display:block;height:100%;background:linear-gradient(90deg,#7a5cff,#ff5fd2)}
        .nb-sel .st u{text-decoration:none;text-align:right}
        .nb-sel .dt{margin-top:22px;font:700 12px/1.9 ui-monospace,Menlo,monospace;color:#d9d4e6;letter-spacing:.06em}
        .nb-sel .sw{margin-top:18px;display:flex;gap:8px} .nb-sel .sw span{width:26px;height:26px;border:2px solid rgba(255,255,255,.3)} .nb-sel .sw span.on{border-color:#fff;box-shadow:0 0 0 2px #000}
        .nb-sel .k{position:absolute;left:70px;bottom:40px;font:700 12px/2 ui-monospace,Menlo,monospace;letter-spacing:.12em;color:#fff}
        .nb-sel .k b{display:inline-block;min-width:22px;padding:0 6px;margin-right:6px;border:2px solid #fff;text-align:center}
        .nb-sel .meas{margin-top:8px;font:600 10px ui-monospace,Menlo,monospace;color:#8f889f;letter-spacing:.08em}`;
      host.appendChild(st);
      const root = (this.root = document.createElement("div")); root.className = "nb-hud"; host.appendChild(root);
      root.innerHTML = `<div class="nb-stars nb-o">${"<span>★</span>".repeat(5)}</div><div class="nb-cash nb-o">$0</div>
        <canvas class="nb-map" width="400" height="400"></canvas><div class="nb-place nb-o"></div>
        <canvas class="nb-tach" width="460" height="460"></canvas><div class="nb-assist"><span class="a-tcs">TCS</span><span class="a-abs">ABS</span></div>
        <div class="nb-drift nb-o"></div><div class="nb-msgs nb-o"></div><div class="nb-big nb-o"></div>
        <div class="nb-sel"><h2>CHOOSE YOUR RIDE</h2><div class="nm"></div><div class="cl"></div><div class="st"></div><div class="dt"></div><div class="sw"></div><div class="meas"></div>
        <div class="k"><b>←</b><b>→</b> car &nbsp; <b>↑</b><b>↓</b> colour<br><b>ENTER</b> drive</div></div>`;
      this.q = (s) => root.querySelector(s); this.stars = [...root.querySelectorAll(".nb-stars span")];
      const mm = G.W.minimap(); this.map = mm; this.mc = this.q(".nb-map").getContext("2d"); this.tc = this.q(".nb-tach").getContext("2d");
      this.measured = {};
    }
    showSelect(on) { this.q(".nb-sel").style.display = on ? "block" : "none"; for (const s of [".nb-map", ".nb-tach", ".nb-assist", ".nb-place", ".nb-stars", ".nb-cash"]) this.q(s).style.display = on ? "none" : ""; }
    renderSelect(spec, colorIdx) {
      if (!this.measured[spec.id]) this.measured[spec.id] = NB.measure(spec);
      const m = this.measured[spec.id], hp = Math.round(spec.power * 1.341);
      this.q(".nb-sel .nm").textContent = spec.name; this.q(".nb-sel .cl").textContent = spec.cls + " · " + spec.drive;
      const row = (k, v, max, lbl) => `<span>${k}</span><i><b style="width:${clamp((v / max) * 100, 3, 100)}%"></b></i><u>${lbl}</u>`;
      this.q(".nb-sel .st").innerHTML = row("POWER", hp, 850, hp + " hp") + row("TORQUE", spec.torque, 800, spec.torque + " N·m") + row("WEIGHT", spec.mass, 2700, spec.mass.toLocaleString("en-US") + " kg")
        + row("0-100", m.t100 ? 10 - m.t100 : 0, 8, m.t100 ? m.t100.toFixed(1) + " s" : "—") + row("TOP", m.vmax, 360, Math.round(m.vmax) + " km/h") + row("GRIP", spec.mu, 1.3, spec.mu.toFixed(2) + " μ");
      this.q(".nb-sel .dt").innerHTML = `${spec.gears.length}-speed auto · redline ${spec.redline.toLocaleString("en-US")} rpm<br>weight ${Math.round(spec.wd * 100)}% front · CoM ${spec.comH.toFixed(2)} m · wheelbase ${spec.wb.toFixed(2)} m<br>${spec.cl > 0.2 ? "aero downforce · " : ""}${spec.tcs ? "TCS" : ""} ${spec.abs ? "· ABS" : ""}`;
      this.q(".nb-sel .sw").innerHTML = spec.colors.map((c, k) => `<span style="background:${c}" class="${k === colorIdx ? "on" : ""}"></span>`).join("");
      this.q(".nb-sel .meas").textContent = "0-100 and top speed measured by the physics engine on a flat test strip";
    }
    update() {
      const G = this.G, p = G.player, WS = G.police.WS, MS = G.money, q = this.q;
      this.root.style.display = G.hudOn ? "" : "none"; if (!G.hudOn) return;
      const flash = !WS.seen && WS.stars > 0 ? Math.sin(G.time * 10) > 0 : true;
      this.stars.forEach((s, k) => s.classList.toggle("on", k < WS.stars && flash));
      q(".nb-cash").textContent = "$" + MS.cash.toLocaleString("en-US");
      q(".nb-msgs").innerHTML = MS.msgs.map((m) => `<div style="color:${m.color};opacity:${Math.min(1, m.t * 2)}">${m.text}</div>`).join("");
      const bg = q(".nb-big"); bg.textContent = MS.big ? MS.big.text : ""; bg.style.color = MS.big ? MS.big.color : ""; bg.style.opacity = MS.big ? Math.min(1, MS.big.t * 1.5) : 0;
      q(".nb-drift").textContent = MS.drift > 40 ? "DRIFT  " + (Math.round(MS.drift / 10) * 10).toLocaleString("en-US") : "";
      const bk = G.underground ? null : G.W.blockAt(p.pos.x, p.pos.z) || G.W.blocks.reduce((b, k) => (!b || Math.hypot(k.c[0] - p.pos.x, k.c[1] - p.pos.z) < Math.hypot(b.c[0] - p.pos.x, b.c[1] - p.pos.z) ? k : b), null);
      q(".nb-place").textContent = G.underground ? "P1 · UNDERGROUND PARKING" : G.W.beyondCoast(p.pos.x, p.pos.z) > 0 ? "THE BEACH" : !NB.inPoly(G.W.cityPoly, p.pos.x, p.pos.z) ? "THE HILLS" : bk ? bk.district : "";
      q(".a-tcs").className = "a-tcs " + (p.tcs ? "on" : "off"); q(".a-abs").className = "a-abs " + (p.abs ? "on" : "off");
      // tach
      const c = this.tc, s = p.spec, cx = 230, cy = 230, R = 196, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, A = (r) => a0 + (a1 - a0) * clamp(r / (s.redline * 1.1), 0, 1);
      c.clearRect(0, 0, 460, 460); c.lineCap = "butt";
      c.beginPath(); c.arc(cx, cy, R + 14, 0, 7); c.fillStyle = "rgba(0,0,0,.55)"; c.fill();
      c.lineWidth = 16; c.strokeStyle = "rgba(255,255,255,.14)"; c.beginPath(); c.arc(cx, cy, R, a0, a1); c.stroke();
      c.strokeStyle = "#ff3040"; c.beginPath(); c.arc(cx, cy, R, A(s.redline * 0.9), a1); c.stroke();
      const g = c.createLinearGradient(0, 0, 460, 0); g.addColorStop(0, "#7a5cff"); g.addColorStop(1, "#ff5fd2");
      c.strokeStyle = g; c.beginPath(); c.arc(cx, cy, R, a0, A(p.rpm)); c.stroke();
      c.fillStyle = "#fff"; c.font = "700 20px ui-monospace, Menlo, monospace"; c.textAlign = "center"; c.textBaseline = "middle";
      for (let r = 0; r <= s.redline * 1.1; r += 1000) { const a = A(r); c.fillText(String(r / 1000), cx + Math.cos(a) * (R - 34), cy + Math.sin(a) * (R - 34)); }
      const na = A(p.rpm); c.strokeStyle = "#fff"; c.lineWidth = 6; c.beginPath(); c.moveTo(cx + Math.cos(na) * 40, cy + Math.sin(na) * 40); c.lineTo(cx + Math.cos(na) * (R - 8), cy + Math.sin(na) * (R - 8)); c.stroke();
      c.font = "900 italic 92px Arial Black, Arial"; c.fillText(String(Math.round(Math.abs(p.vFwd) * 3.6)), cx, cy + 6);
      c.font = "700 20px ui-monospace, Menlo, monospace"; c.fillStyle = "rgba(255,255,255,.8)"; c.fillText("KM/H", cx, cy + 66);
      c.font = "900 38px Arial Black, Arial"; c.fillStyle = p.rpm > s.redline * 0.92 ? "#ff3040" : "#ff5fd2"; c.fillText(p.gear < 0 ? "R" : String(p.gear), cx, cy + 116);
      c.fillStyle = "rgba(255,255,255,.15)"; c.fillRect(cx - 70, cy + 150, 140, 10); c.fillStyle = "#7a5cff"; c.fillRect(cx - 70, cy + 150, 140 * (p.nitro ?? 0), 10);
      // minimap, rotated so the camera looks up
      const mc = this.mc, M = this.map, yaw = G.camYaw, rot = -Math.PI / 2 - Math.atan2(Math.cos(yaw), Math.sin(yaw)), zoom = G.mapZoom === 2 ? 0.5 : 1.1;
      mc.setTransform(1, 0, 0, 1, 0, 0); mc.fillStyle = "#1f3f55"; mc.fillRect(0, 0, 400, 400);
      mc.setTransform(zoom, 0, 0, zoom, 200, 200); mc.rotate(rot); mc.translate(-(p.pos.x - M.x0), -(p.pos.z - M.z0)); mc.drawImage(M.canvas, 0, 0);
      const blip = (x, z, r, col) => { mc.beginPath(); mc.arc(x - M.x0, z - M.z0, r / zoom, 0, 7); mc.fillStyle = col; mc.fill(); };
      for (const cp of G.police.cops) blip(cp.pos.x, cp.pos.z, 9, Math.sin(G.time * 12 + cp.pos.x) > 0 ? "#ff2030" : "#2050ff");
      if (G.police.heli.root.visible) blip(G.police.heli.x, G.police.heli.z, 12, Math.sin(G.time * 12) > 0 ? "#ff2030" : "#2050ff");
      mc.setTransform(1, 0, 0, 1, 200, 200); mc.rotate(rot + Math.atan2(Math.cos(p.heading), Math.sin(p.heading)) + Math.PI / 2);
      mc.beginPath(); mc.moveTo(0, -16); mc.lineTo(11, 12); mc.lineTo(0, 6); mc.lineTo(-11, 12); mc.closePath(); mc.fillStyle = "#fff"; mc.fill(); mc.lineWidth = 3; mc.strokeStyle = "#000"; mc.stroke();
      if (WS.stars > 0) { mc.setTransform(1, 0, 0, 1, 0, 0); mc.lineWidth = 14; mc.strokeStyle = Math.sin(G.time * 8) > 0 ? "rgba(255,32,48,.9)" : "rgba(32,80,255,.9)"; mc.beginPath(); mc.arc(200, 200, 196, 0, 7); mc.stroke(); }
    }
  };
})();
