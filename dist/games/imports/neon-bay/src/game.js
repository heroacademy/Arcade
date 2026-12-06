/* NEON BAY v2 — the game: renderer, sky, post, physics loop, crashes, effects, camera, input, car select. */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp, lerp, sstep, angDiff, lerpAng } = NB;

  NB.create = function (canvas, opts = {}) {
    let W_ = opts.w || 1280, H_ = opts.h || 720;
    const U = NB.U, G = { time: 0, tod: opts.tod ?? 0.74, hudOn: true, mapZoom: 1, dynamic: [], camYaw: 0, underground: false, menu: false };
    // ---------------------------------------------------------------- renderer
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: true });
    renderer.setPixelRatio(opts.dpr || Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(W_, H_, false);
    if (opts.cssSize !== false) { canvas.style.width = W_ + "px"; canvas.style.height = H_ + "px"; }
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(62, W_ / H_, 0.2, 5000);
    scene.fog = new T.FogExp2(0xc98a78, 0.0009);
    Object.assign(G, { renderer, scene, camera });
    // ---------------------------------------------------------------- sky + reflections
    const skyMat = new T.ShaderMaterial({
      uniforms: { sunDir: U.uSunDir, uNight: U.uNight, uDusk: U.uDusk, uTime: U.uTime }, side: T.BackSide, depthWrite: false, fog: false,
      vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position = p.xyww; }",
      fragmentShader: NB.GLSL_NOISE + `varying vec3 vD; uniform vec3 sunDir; uniform float uNight, uDusk, uTime;
        void main(){
          vec3 d = normalize(vD); float h = d.y, sd = max(dot(d, sunDir), 0.0);
          float az = clamp(dot(normalize(d.xz + 1e-5), normalize(sunDir.xz + 1e-5)) * 0.5 + 0.5, 0.0, 1.0);
          vec3 zen = mix(mix(vec3(0.09,0.22,0.52), vec3(0.11,0.07,0.24), uDusk), vec3(0.004,0.006,0.02), uNight);
          vec3 hor = mix(mix(vec3(0.52,0.66,0.84), mix(vec3(0.62,0.3,0.5), vec3(1.25,0.44,0.15), pow(az, 2.2)), uDusk), vec3(0.035,0.04,0.085), uNight);
          vec3 c = mix(hor, zen, pow(clamp(h, 0.0, 1.0), 0.42));
          if (h < 0.0) c = mix(hor, hor*0.3, clamp(-h*5.0, 0.0, 1.0));
          float day = 1.0 - uNight;
          c += vec3(1.0,0.5,0.22) * pow(sd, 5.0) * (0.2 + 1.0*uDusk) * day + vec3(1.0,0.72,0.42) * pow(sd, 60.0) * 1.6 * day + vec3(1.0,0.88,0.7) * smoothstep(0.9992, 0.9997, sd) * 14.0 * day;
          if (h > 0.0) { vec2 uv = d.xz / (h + 0.1) * 1.1 + vec2(uTime*0.003, 0.0); float n = fbm(uv*vec2(1.0, 3.4));
            float cl = smoothstep(0.5, 0.82, n) * smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.55, 0.95, h));
            vec3 lit = mix(vec3(1.15,0.55,0.42), vec3(1.0,0.95,0.92), 1.0-uDusk) * (0.45 + 1.4*pow(sd, 3.0));
            c = mix(c, mix(lit * day + vec3(0.03,0.035,0.06)*uNight, hor, 0.25), cl * 0.8); }
          if (uNight > 0.01 && h > 0.02) { vec3 q = d*260.0; vec3 id = floor(q); float s = h21(id.xy + id.z*7.13);
            c += vec3(0.85,0.9,1.0) * step(0.9972, s) * (1.0 - smoothstep(0.1, 0.5, length(fract(q)-0.5))) * uNight * 1.6; }
          c = max(c, vec3(0.0)); if (any(isnan(c))) c = vec3(0.0);
          gl_FragColor = vec4(c, 1.0); }` });
    const sky = new T.Mesh(new T.SphereGeometry(4000, 48, 24), skyMat); sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);
    const pmrem = new T.PMREMGenerator(renderer), envScene = new T.Scene(); envScene.add(new T.Mesh(new T.SphereGeometry(100, 48, 24), skyMat));
    envScene.add(new T.Mesh(new T.CylinderGeometry(80, 80, 40, 64, 1, true).translate(0, 8, 0), new T.ShaderMaterial({ side: T.BackSide, uniforms: { uNight: U.uNight, uDusk: U.uDusk },
      vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: NB.GLSL_NOISE + `varying vec3 vP; uniform float uNight, uDusk; void main(){ float a = atan(vP.z, vP.x) * 40.0, y = vP.y;
        if (y > 6.0 + 22.0 * pow(vnoise(vec2(floor(a*0.6)*1.7, 0.0)), 2.0)) discard;
        vec2 cell = vec2(a * 3.0, y * 1.2); float lit = step(0.55, h21(floor(cell))) * step(0.3, fract(cell.x)) * step(0.35, fract(cell.y));
        vec3 neon = mix(vec3(1.0,0.2,0.6), vec3(0.2,0.9,1.0), step(0.5, h21(vec2(floor(a*0.3), 3.0))));
        gl_FragColor = vec4(mix(vec3(0.16,0.13,0.14), vec3(0.3,0.2,0.18), uDusk) * (1.0 - uNight*0.9) + (vec3(1.0,0.72,0.45) * lit * 0.8 + neon * step(0.93, h21(vec2(floor(a*0.5), floor(y*0.3)))) * 1.1) * uNight, 1.0); }` })));
    const envGround = new T.Mesh(new T.CircleGeometry(100, 32).rotateX(-Math.PI / 2).translate(0, -3, 0), new T.MeshBasicMaterial({ color: 0x0c0b0d })); envScene.add(envGround);
    let envRT = null, envTod = -9; const updateEnv = () => { const o = envRT; envRT = pmrem.fromScene(envScene, 0.02, 0.1, 400); scene.environment = envRT.texture; if (o) o.dispose(); };
    const hemi = new T.HemisphereLight(0xbfd4ff, 0x3b2b24, 0.5); scene.add(hemi);
    const sun = new T.DirectionalLight(0xffd2a8, 3.0); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.06;
    { const c = sun.shadow.camera; c.left = -120; c.right = 120; c.top = 120; c.bottom = -120; c.near = 5; c.far = 1500; } scene.add(sun, sun.target);

    // ---------------------------------------------------------------- world, traffic, police
    const rng = NB.mulberry32(opts.seed || 20260930);
    const W = NB.buildWorld(scene, { seed: opts.seed || 20260930 }); G.W = W;
    const glowMats = W.glowMats.concat(NB.carGlow);
    const traffic = new NB.Traffic(W, scene, rng); G.traffic = traffic;
    G.money = { cash: 2500, drift: 0, driftT: 0, msgs: [], big: null };
    G.toast = (text, color = "#fff", big = false, dur = 2.2) => { if (big) G.money.big = { text, color, t: dur }; else G.money.msgs.push({ text, color, t: dur }); };
    const police = new NB.Police(G); G.police = police;

    // ---------------------------------------------------------------- player
    const start = (() => { // on Ocean Drive, facing the city, a short walk from the pier
      const coast = W.liveEdges.filter((e) => e.boundary && !e.bridge && W.beyondCoast((W.nodes[e.a].x + W.nodes[e.b].x) / 2, (W.nodes[e.a].z + W.nodes[e.b].z) / 2) > -40);
      const clear = coast.filter((e) => e.len - e.set[0] - e.set[1] > 30);   // a real stretch of lane, not an intersection stub
      const e = (clear.length ? clear : coast).sort((a, b) => Math.abs((W.nodes[a.a].z + W.nodes[a.b].z) / 2 - W.pier.z) - Math.abs((W.nodes[b.a].z + W.nodes[b.b].z) / 2 - W.pier.z))[0];
      const [x, , z, h] = W.lanePos(e, 1, e.len * 0.5, e.laneOff[e.lanes - 1]); return { x, z, h, e };
    })();
    G.start = start;
    let player = null, playerSpec = NB.CARS[0], playerColor = 0, flames = [];
    G.selectCar = (idx, color = 0, keepPose = true) => {
      const spec = NB.CARS[(idx + NB.CARS.length) % NB.CARS.length], hex = spec.colors[(color + spec.colors.length) % spec.colors.length];
      const pose = player && keepPose ? { x: player.pos.x, z: player.pos.z, h: player.heading, v: player.vFwd } : { x: start.x, z: start.z, h: start.h, v: 0 };
      if (player) { G.removeVehicle(player); }
      const md = NB.makeCarModel(spec, hex, { underglow: spec.id === "vortex" || spec.id === "kaze" ? 0xff2d95 : null }); scene.add(md.root);
      flames = [-1, 1].map((s) => { const f = new T.Sprite(new T.SpriteMaterial({ map: NB.glowTex, color: 0x7a5cff, blending: T.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false })); f.position.set(s * 0.4, -spec.comH + 0.4, -spec.len / 2 - 0.3); f.visible = false; md.root.add(f); return f; });
      player = new NB.Vehicle(spec, W, md); player.place(pose.x, pose.z, pose.h, pose.v); player.isPlayer = true;
      G.dynamic.push(player); playerSpec = spec; playerColor = color; G.player = player; G.specIndex = NB.CARS.indexOf(spec); G.colorIndex = color;
      return player;
    };
    G.removeVehicle = (v) => { if (v.model) scene.remove(v.model.root); G.dynamic = G.dynamic.filter((d) => d !== v); v.alive = false; };
    G.selectCar(0, 0, false);
    // parked cars: lots + garages
    W.parked.slice(0, 40).forEach((p) => traffic.addParked(p.x, p.z, p.h));
    W.garages.forEach((g) => { for (let k = 0; k < 7; k++) { const u = -g.W / 2 + 14 + k * 2.8 * 2, v = k % 2 ? 4.2 : g.D - 4.2; if (u > g.W / 2 - 2) continue; const [x, z] = W.gWorld(g, u, v); const c = traffic.addParked(x, z, Math.atan2(g.nx, g.nz) + (k % 2 ? Math.PI : 0)); c.pos.y = g.floor + c.spec.comH; traffic.pose(c, 0); } });
    for (let n = 0; n < 60; n++) traffic.spawn(player.pos, 20, 240, traffic.cars.concat(G.dynamic));

    // ---------------------------------------------------------------- effects
    function makePool(n, mat) { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute("aS", new T.BufferAttribute(new Float32Array(n), 1)); g.setAttribute("aA", new T.BufferAttribute(new Float32Array(n), 1)); const pts = new T.Points(g, mat); pts.frustumCulled = false; scene.add(pts); return { n, g, p: [], k: 0 }; }
    const ptsVS = "attribute float aS; attribute float aA; varying float vA; uniform float uScale; void main(){ vA = aA; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = aS * uScale / -mv.z; gl_Position = projectionMatrix*mv; }";
    const smokeMat = new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uC: { value: new T.Color(0.8, 0.8, 0.82) }, uScale: { value: H_ * 0.5 } }, vertexShader: ptsVS, fragmentShader: "varying float vA; uniform vec3 uC; void main(){ gl_FragColor = vec4(uC, smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * vA); }" });
    const sparkMat = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uScale: { value: H_ * 0.5 } }, vertexShader: ptsVS, fragmentShader: "varying float vA; void main(){ gl_FragColor = vec4(vec3(1.0,0.62,0.2)*smoothstep(0.5,0.0,length(gl_PointCoord - 0.5))*vA*2.5, 1.0); }" });
    const smoke = makePool(800, smokeMat), sparks = makePool(400, sparkMat), splash = makePool(300, smokeMat);
    const emit = (P, x, y, z, vx, vy, vz, life, size) => { const q = { x, y, z, vx, vy, vz, life, max: life, size }; if (P.p.length < P.n) P.p.push(q); else { P.p[P.k] = q; P.k = (P.k + 1) % P.n; } };
    const stepPool = (P, dt, grav, grow) => { const pos = P.g.attributes.position.array, s = P.g.attributes.aS.array, a = P.g.attributes.aA.array;
      P.p.forEach((q, i) => { q.life -= dt; q.vy -= grav * dt; q.vx *= 1 - dt * 1.5; q.vz *= 1 - dt * 1.5; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; const t = Math.max(0, q.life / q.max);
        pos[i * 3] = q.x; pos[i * 3 + 1] = q.y; pos[i * 3 + 2] = q.z; s[i] = q.size * (grow ? 1 + (1 - t) * 3 : t); a[i] = grow ? t * t * 0.5 : t; });
      P.g.setDrawRange(0, P.p.length); P.g.attributes.position.needsUpdate = P.g.attributes.aS.needsUpdate = P.g.attributes.aA.needsUpdate = true; };
    const SKID_N = 4000, skidMesh = new T.InstancedMesh(new T.PlaneGeometry(0.26, 0.5).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), SKID_N);
    skidMesh.count = 0; skidMesh.frustumCulled = false; scene.add(skidMesh); let skidK = 0;
    const tmpM = new T.Matrix4(), tmpV = new T.Vector3(), tmpQ = new T.Quaternion(), one = new T.Vector3(1, 1, 1);
    const skidS = new T.Vector3(1, 1, 1);
    const skid = (x, y, z, h, len) => { tmpM.compose(tmpV.set(x, y + 0.03, z), tmpQ.setFromEuler(new T.Euler(0, h, 0)), skidS.set(1, 1, (len / 0.5) * 1.04)); skidMesh.setMatrixAt(skidK, tmpM); skidK = (skidK + 1) % SKID_N; skidMesh.count = Math.max(skidMesh.count, skidK); skidMesh.instanceMatrix.needsUpdate = true; };

    // ---------------------------------------------------------------- time of day
    G.setTime = (tod) => {
      G.tod = ((tod % 1) + 1) % 1;
      const a = (G.tod - 0.25) * Math.PI * 2, sd = new T.Vector3(Math.cos(a), Math.sin(a), 0.28).normalize(); U.uSunDir.value.copy(sd);
      const night = 1 - sstep(-0.14, 0.06, sd.y), dusk = sstep(0.5, 0.0, Math.abs(sd.y)) * sstep(-0.22, 0.0, sd.y); U.uNight.value = night; U.uDusk.value = dusk;
      const moon = sd.y < 0;
      sun.intensity = moon ? 0.16 * sstep(0.0, 0.3, -sd.y) : 3.6 * sstep(-0.02, 0.16, sd.y) * (1 + 0.45 * dusk);
      sun.color.set(moon ? 0x8aa4ff : 0xffffff).lerp(new T.Color(0xff9a5a), moon ? 0 : dusk * 0.85); sun.userData.dir = moon ? sd.clone().negate() : sd.clone();
      hemi.intensity = 0.06 + 0.38 * (1 - night); hemi.color.set(0xbfd4ff).lerp(new T.Color(0xffb3a0), dusk * 0.5);
      scene.environmentIntensity = (0.38 + 0.54 * (1 - night)) * (1 - 0.3 * dusk); renderer.toneMappingExposure = 1.0 + 0.05 * night;
      envGround.material.color.setRGB(lerp(0.09, 0.03, night), lerp(0.085, 0.025, night), lerp(0.08, 0.03, night));
      const fogC = new T.Color().setRGB(lerp(lerp(0.52, 0.85, dusk), 0.035, night), lerp(lerp(0.64, 0.45, dusk), 0.04, night), lerp(lerp(0.8, 0.5, dusk), 0.085, night)).lerp(new T.Color(0.42, 0.4, 0.46), 0.35 * (1 - night));
      scene.fog.color.copy(fogC); scene.fog.density = 0.00038 + 0.0004 * night + 0.00015 * dusk;
      glowMats.forEach((g) => { const k = lerp(g.day, g.night, night); if (g.hex) g.m.color.set(g.hex).multiplyScalar(k); else g.m.color.setScalar(k); });
      smokeMat.uniforms.uC.value.setScalar(0.3 + 0.55 * (1 - night));
      if (Math.abs(G.tod - envTod) > 0.006) { envTod = G.tod; updateEnv(); }
    };
    G.setTime(G.tod);

    // ---------------------------------------------------------------- post
    const composer = new T.EffectComposer(renderer); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(W_, H_);
    composer.addPass(new T.RenderPass(scene, camera));
    composer.addPass(new T.ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0,0.0,0.0,1.0); gl_FragColor = vec4(min(c.rgb, vec3(64.0)), c.a); }" }));
    const bloom = new T.UnrealBloomPass(new T.Vector2(W_, H_), 0.55, 0.55, 0.82); composer.addPass(bloom);
    composer.addPass(new T.OutputPass());
    const grade = new T.ShaderPass({ uniforms: { tDiffuse: { value: null }, uWanted: { value: 0 }, uTime: { value: 0 }, uBust: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `uniform sampler2D tDiffuse; uniform float uWanted, uTime, uBust; varying vec2 vUv;
        void main(){ vec4 c = texture2D(tDiffuse, vUv); float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
          c.rgb = mix(vec3(lum), c.rgb, 1.12); c.rgb = mix(c.rgb, c.rgb*c.rgb*(3.0 - 2.0*c.rgb), 0.22);
          c.rgb += vec3(-0.012, 0.004, 0.022) * (1.0 - smoothstep(0.0, 0.45, lum)); c.rgb *= mix(vec3(1.0), vec3(1.05, 0.99, 0.95), smoothstep(0.35, 0.9, lum));
          vec2 q = vUv - 0.5; c.rgb *= 1.0 - dot(q, q) * 1.15;
          float e = smoothstep(0.28, 0.5, max(abs(q.x), abs(q.y))); c.rgb += mix(vec3(0.9,0.05,0.1), vec3(0.1,0.25,1.0), step(0.5, fract(uTime * 2.2))) * e * e * uWanted * 0.12;
          c.rgb = mix(c.rgb, vec3(dot(c.rgb, vec3(0.3,0.59,0.11))), uBust * 0.85); gl_FragColor = c; }` });
    composer.addPass(grade);

    // ---------------------------------------------------------------- camera
    const cam = { pos: new T.Vector3(start.x, 5, start.z), yaw: start.h, fov: 60, shake: 0, mode: 0, orbit: 0 };
    G.cam = cam;
    function updateCamera(dt) {
      const o = G.camOverride;
      if (o) { camera.position.copy(o.pos); camera.lookAt(o.look); camera.fov = o.fov || 55; camera.updateProjectionMatrix(); G.camYaw = Math.atan2(o.look.x - o.pos.x, o.look.z - o.pos.z); return; }
      const p = player, hv = new T.Vector3(p.vel.x, 0, p.vel.z), sp = hv.length();
      if (G.menu) {
        cam.orbit += dt * 0.25; const r = 7.8, pos = new T.Vector3(p.pos.x + Math.sin(cam.orbit) * r, p.pos.y + 1.4, p.pos.z + Math.cos(cam.orbit) * r);
        camera.position.copy(pos); camera.lookAt(p.pos.x, p.pos.y + 0.1, p.pos.z); camera.fov = 42; camera.updateProjectionMatrix(); G.camYaw = cam.orbit + Math.PI; return;
      }
      const hd = p.heading;
      if (cam.mode === 2) {
        const f = new T.Vector3(0, 0, 1).applyQuaternion(p.q), u = new T.Vector3(0, 1, 0).applyQuaternion(p.q);
        camera.position.copy(p.pos).addScaledVector(u, p.spec.hgt - p.spec.comH - 0.18).addScaledVector(f, -0.25);
        camera.up.copy(u); camera.lookAt(camera.position.clone().addScaledVector(f, 10)); camera.up.set(0, 1, 0); G.camYaw = hd;
      } else {
        const dist = cam.mode === 1 ? 12 : 6.2 + p.spec.len * 0.35, hgt = (cam.mode === 1 ? 4.2 : 1.9) + p.spec.hgt * 0.35;
        const velYaw = Math.atan2(p.vel.x, p.vel.z), tYaw = sp > 4 && p.vFwd > 0 ? lerpAng(hd, velYaw, 0.45) : p.vFwd < -2 ? hd : hd;
        cam.yaw = lerpAng(cam.yaw, tYaw, 1 - Math.exp(-dt * 3.6)); G.camYaw = cam.yaw;
        const f = [Math.sin(cam.yaw), Math.cos(cam.yaw)];
        let d = dist;
        for (let s = 1.5; s <= dist; s += 0.7) { const px = p.pos.x - f[0] * s, pz = p.pos.z - f[1] * s; let hit = false;
          for (const k of W.collidersNear(px, pz)) { const c = W.colliders[k]; if (c.kind !== "building" && c.kind !== "wall" && c.kind !== "pillar") continue; if (p.pos.y + 1.5 < c.y0 || p.pos.y > c.y1) continue;
            const dx = px - c.x, dz = pz - c.z; if (Math.abs(dx * Math.sin(c.h) + dz * Math.cos(c.h)) < c.hl + 0.4 && Math.abs(dx * Math.cos(c.h) - dz * Math.sin(c.h)) < c.hw + 0.4) { hit = true; break; } }
          if (hit) { d = Math.max(2.4, s - 0.8); break; } }
        let ty = p.pos.y + hgt + (dist - d) * 0.15;
        const tx = p.pos.x - f[0] * d, tz = p.pos.z - f[1] * d;
        const gy = W.groundAt(tx, tz, p.pos.y + 2).y; ty = Math.max(ty, gy + 0.6);
        const gar = W.garageAt(p.pos.x, p.pos.z, p.pos.y); if (gar) ty = Math.min(ty, gar.ceil - 0.35);
        const k = 1 - Math.exp(-dt * 11);
        cam.pos.x = lerp(cam.pos.x, tx, k); cam.pos.z = lerp(cam.pos.z, tz, k); cam.pos.y = lerp(cam.pos.y, ty, 1 - Math.exp(-dt * 8));
        if (cam.pos.distanceTo(new T.Vector3(tx, ty, tz)) > 25) cam.pos.set(tx, ty, tz);
        camera.position.copy(cam.pos); camera.lookAt(p.pos.x + f[0] * 3.5, p.pos.y + 0.8, p.pos.z + f[1] * 3.5);
      }
      cam.shake = Math.max(0, cam.shake - dt * 2.5);
      if (cam.shake > 0) { camera.position.x += Math.sin(G.time * 83) * cam.shake * 0.3; camera.position.y += Math.cos(G.time * 71) * cam.shake * 0.25; }
      cam.fov = lerp(cam.fov, 58 + Math.min(24, sp * 0.26) + (p.nitroOn ? 7 : 0), 1 - Math.exp(-dt * 4)); camera.fov = cam.fov; camera.updateProjectionMatrix();
    }

    // ---------------------------------------------------------------- input
    const keys = {};
    function playerInput() {
      const p = player.inp;
      if (G.inputHook) { G.inputHook(player, p); return; }
      if (G.paused || G.menu || police.WS.busted > 0 || G.wasted > 0) { p.thr = 0; p.brk = G.menu ? 1 : 0; p.st = 0; p.hb = false; p.nitro = false; return; }
      p.thr = keys.KeyW || keys.ArrowUp ? 1 : 0; p.brk = keys.KeyS || keys.ArrowDown ? 1 : 0;
      p.st = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
      p.hb = !!keys.Space; p.nitro = !!(keys.ShiftLeft || keys.ShiftRight);
    }
    G.respawn = () => { const ni = W.nearestNode(player.pos.x, player.pos.z), n = W.nodes[ni], e = W.edges[n.live[0]], dir = e.a === ni ? 1 : -1; const [x, , z, h] = W.lanePos(e, dir, (dir > 0 ? e.set[0] : e.set[1]) + 6, e.laneOff[e.lanes - 1]); player.place(x, z, h, 0); };
    G.resetCar = () => { const h = player.heading, gq = W.groundAt(player.pos.x, player.pos.z, player.pos.y + 1); if (W.waterAt(player.pos.x, player.pos.z) !== null && gq.y < W.WATER_Y) return G.respawn(); player.place(player.pos.x, player.pos.z, h, 0); };
    G.carjack = () => {
      let best = null, bd = 8, kin = null;
      for (const c of traffic.cars) { if (c.dead) continue; const d = Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z); if (d < bd) { bd = d; kin = c; best = null; } }
      for (const v of G.dynamic) { if (v === player) continue; const d = Math.hypot(v.pos.x - player.pos.x, v.pos.z - player.pos.z); if (d < bd) { bd = d; best = v; kin = null; } }
      if (kin) { best = traffic.wake(kin); traffic.cars = traffic.cars.filter((c) => !c.dead); G.dynamic.push(best); }
      if (!best) { G.toast("no car close enough", "#bbb"); return; }
      const old = player; old.isPlayer = false; old.canSleep = true; old.inp = { thr: 0, brk: 0.6, st: 0, hb: false, nitro: false };
      if (best.cop) { police.cops = police.cops.filter((c) => c !== best); best.cop = false; }
      best.canSleep = false; best.sleep = 0; best.isPlayer = true; best.inp = { thr: 0, brk: 0, st: 0, hb: false, nitro: false };
      player = best; G.player = best; flames = [];
      const [cd] = police.nearest(player); police.addHeat(cd < 45 ? 40 : 12);
      G.toast("STOLE A " + (best.spec.police ? "POLICE CAR" : best.spec.name || best.spec.id.replace("t_", "").toUpperCase()), "#ffd23a");
    };
    G.bindInput = () => {
      addEventListener("keydown", (e) => {
        keys[e.code] = true; if (e.repeat) return;
        if (G.menu) {
          if (e.code === "ArrowRight" || e.code === "KeyD") { G.selectCar(G.specIndex + 1, 0, true); G.onSelect && G.onSelect(); }
          if (e.code === "ArrowLeft" || e.code === "KeyA") { G.selectCar(G.specIndex - 1, 0, true); G.onSelect && G.onSelect(); }
          if (e.code === "ArrowUp" || e.code === "KeyW") { G.selectCar(G.specIndex, G.colorIndex + 1, true); G.onSelect && G.onSelect(); }
          if (e.code === "ArrowDown" || e.code === "KeyS") { G.selectCar(G.specIndex, G.colorIndex - 1, true); G.onSelect && G.onSelect(); }
        } else {
          if (e.code === "KeyF") G.carjack();
          if (e.code === "KeyC") cam.mode = (cam.mode + 1) % 3;
          if (e.code === "KeyR") G.resetCar();
          if (e.code === "KeyT") G.setTime(G.tod + 0.083);
          if (e.code === "KeyM") G.mapZoom = G.mapZoom === 2 ? 1 : 2;
          if (e.code === "Digit1") { player.tcs = !player.tcs; G.toast("TRACTION CONTROL " + (player.tcs ? "ON" : "OFF"), "#9fd3ff"); }
          if (e.code === "Digit2") { player.abs = !player.abs; G.toast("ABS " + (player.abs ? "ON" : "OFF"), "#9fd3ff"); }
          if (e.code === "KeyH") for (const pd of traffic.peds) { const d = Math.hypot(pd.x - player.pos.x, pd.z - player.pos.z); if (d < 25 && (pd.mode === "walk" || pd.mode === "return")) { pd.mode = "flee"; pd.timer = 2; pd.vx = ((pd.x - player.pos.x) / d) * 5; pd.vz = ((pd.z - player.pos.z) / d) * 5; } }
        }
        if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
      });
      addEventListener("keyup", (e) => { keys[e.code] = false; });
      addEventListener("blur", () => { for (const k in keys) keys[k] = false; });
    };

    // ---------------------------------------------------------------- per frame
    const SUB = 1 / 120;
    let signalT = 0, spawnT = 0, lastMiss = new Map(), subAcc = 0;
    G.update = (dt) => {
      dt = Math.min(dt, 0.05); G.time += dt; U.uTime.value = G.time;
      if (!G.freezeTime) G.setTime(G.tod + dt / 960);
      playerInput();
      // physics at 120 Hz
      subAcc += dt; let n = 0;
      while (subAcc >= SUB && n < 8) {
        subAcc -= SUB; n++;
        for (const v of G.dynamic) { if (v.cop) {} v.step(SUB); v.collideWorld(); }
        const dyn = G.dynamic;
        for (let i = 0; i < dyn.length; i++) for (let j = i + 1; j < dyn.length; j++) { const v = NB.collideVehicles(dyn[i], dyn[j]); if (v > 2.5) events.push({ type: "car", a: dyn[i], b: dyn[j], x: (dyn[i].pos.x + dyn[j].pos.x) / 2, y: (dyn[i].pos.y + dyn[j].pos.y) / 2 + 0.3, z: (dyn[i].pos.z + dyn[j].pos.z) / 2, v }); }
        // anything moving that touches a kinematic car wakes it up
        for (const v of dyn) { if (v.sleep > 1.5) continue; const o = v.obb(), [y0, y1] = v.yRange();
          for (const c of traffic.cars) { if (c.dead || (c.pos.x - o.x) ** 2 + (c.pos.z - o.z) ** 2 > 64 || c.pos.y > y1 + 1 || c.pos.y < y0 - 2) continue;
            if (NB.sat(o, { x: c.pos.x, z: c.pos.z, h: c.h, hl: c.hl, hw: c.hw })) { const w = traffic.wake(c); G.dynamic.push(w); } }
          traffic.cars = traffic.cars.filter((c) => !c.dead); }
      }
      for (const v of G.dynamic) v.events.forEach((e) => events.push({ ...e, car: v })), (v.events.length = 0);
      // traffic, people, street furniture
      const all = traffic.cars.concat(G.dynamic.map((v) => ({ pos: v.pos, hw: v.hw, veh: v })));
      traffic.update(dt, all);
      const movers = G.dynamic.filter((v) => v.sleep <= 1.5);
      traffic.updatePeds(dt, movers, player, (pd, v, sp) => { if (v === player) { const [cd] = police.nearest(player); police.addHeat(cd < 70 ? 60 : 32); } events.push({ type: "ped", x: pd.x, y: pd.y + 1, z: pd.z, v: sp, car: v }); });
      traffic.updateKnock(dt, movers, (it, v, sp) => { if (v === player) { police.addHeat(4); cam.shake = Math.max(cam.shake, 0.35); } events.push({ type: "pole", x: it.x, y: it.y + 0.8, z: it.z, v: sp, car: v }); });
      // effects + crime from impacts
      for (const e of events) {
        if (e.type === "wall" || e.type === "car" || e.type === "pole") { const k = Math.min(40, 6 + e.v * 2); for (let i = 0; i < k; i++) emit(sparks, e.x, e.y ?? 0.8, e.z, (Math.random() - 0.5) * 12, Math.random() * 6 + 1, (Math.random() - 0.5) * 12, 0.25 + Math.random() * 0.45, 0.12 + Math.random() * 0.2); }
        const mine = e.car === player || e.a === player || e.b === player;
        if (mine) cam.shake = Math.max(cam.shake, Math.min(0.9, e.v * 0.05));
        if (e.type === "car" && mine) { const o = e.a === player ? e.b : e.a, [cd] = police.nearest(player); if (o.cop) police.addHeat(e.v > 6 ? 30 : 10); else if (e.v > 7) police.addHeat(cd < 50 ? 12 : 3); }
      }
      events.length = 0;
      // tyre smoke + skid marks from real wheel slip
      for (const v of G.dynamic) { if (v.sleep > 1.5) continue;
        for (const wh of v.wheels) { if (!wh.contact) continue; const slide = Math.abs(wh.sr) > 0.22 || (Math.abs(wh.alpha) > 0.16 && v.speed > 6);
          if (!slide) { wh.skidP = null; continue; }
          const sm = wh.mat === 3 || wh.mat === 0 || wh.mat === 6; // sand, grass, dirt throw dust
          if (Math.random() < 0.55) emit(smoke, wh.mx, wh.gy + 0.35, wh.mz, (Math.random() - 0.5) * 2 - v.vel.x * 0.08, 0.4 + Math.random(), (Math.random() - 0.5) * 2 - v.vel.z * 0.08, 0.9 + Math.random() * 0.9, sm ? 1.8 : 1.2);
          // a continuous stripe: each mark spans from the tyre's last mark to where it is now, along its actual path (sideways in a drift)
          if (!sm) { const P = wh.skidP; if (!P) wh.skidP = [wh.mx, wh.gy, wh.mz]; else { const dx = wh.mx - P[0], dz = wh.mz - P[2], L = Math.hypot(dx, dz);
            if (L > 0.3) { if (L < 3) skid((wh.mx + P[0]) / 2, (wh.gy + P[1]) / 2, (wh.mz + P[2]) / 2, Math.atan2(dx, dz), L); P[0] = wh.mx; P[1] = wh.gy; P[2] = wh.mz; } } } } }
      // drift cash: body slip angle at speed
      { const MS = G.money, hv = Math.hypot(player.vel.x, player.vel.z), beta = hv > 1 ? Math.abs(angDiff(player.heading, Math.atan2(player.vel.x, player.vel.z))) : 0;
        if (beta > 0.28 && beta < 1.8 && hv > 10 && player.onGround) { MS.drift += hv * dt * beta * 14; MS.driftT = 0.7; }
        else if (MS.driftT > 0) { MS.driftT -= dt; if (MS.driftT <= 0) { if (MS.drift > 40) { const v = Math.round(MS.drift / 10) * 10; MS.cash += v; G.toast("DRIFT +$" + v.toLocaleString("en-US"), "#ff5fd2"); } MS.drift = 0; } }
        if (hv > 18) for (const c of traffic.cars) { if (c.parked) continue; const d = Math.hypot(c.pos.x - player.pos.x, c.pos.z - player.pos.z);
          if (d < 3.7 && d > 2.2 && !(lastMiss.get(c) > G.time - 3)) { lastMiss.set(c, G.time); MS.cash += 50; G.toast("NEAR MISS +$50", "#7dff9a"); } }
        if (player.airT > 0.9 && !G.airShown) { G.airShown = true; } if (player.onGround && G.airShown) { G.airShown = false; const v = Math.round(player.lastAir * 100); if (v > 60) { MS.cash += v; G.toast("AIR " + player.lastAir.toFixed(1) + "s +$" + v, "#ffd23a"); } }
        if (!player.onGround) player.lastAir = player.airT; }
      stepPool(smoke, dt, -0.3, true); stepPool(sparks, dt, 14, false); stepPool(splash, dt, 6, true);
      // water: wasted
      if (player.submerged > 0.2 && Math.random() < 0.6) emit(splash, player.pos.x + (Math.random() - 0.5) * 3, W.WATER_Y + 0.2, player.pos.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 3, 1.2, 2);
      if (player.submerged > 2.5 && !(G.wasted > 0)) { G.wasted = 3.5; G.toast("WASTED", "#ff3040", true, 3.2); }
      if (G.wasted > 0) { G.wasted -= dt; if (G.wasted <= 0) G.respawn(); }
      // police, spawning
      police.update(dt, player);
      spawnT -= dt;
      if (spawnT <= 0) { spawnT = 0.6; traffic.removeFar(player.pos, 300); if (traffic.cars.filter((c) => !c.parked).length < 62) traffic.spawn(player.pos, 130, 260, traffic.cars.concat(G.dynamic));
        for (const v of G.dynamic.slice()) if (!v.isPlayer && !v.cop && Math.hypot(v.pos.x - player.pos.x, v.pos.z - player.pos.z) > 280) G.removeVehicle(v); }
      // visuals
      const flash = Math.sin(G.time * 22) > 0;
      for (const v of G.dynamic) { v.sync(dt); const s = v.model && v.model.siren; if (s) { const on = v.cop && !v.lost; s.red.color.setRGB(on && flash ? 9 : 0.35, 0.02, 0.04); s.blue.color.setRGB(0.02, 0.2, on && !flash ? 9 : 0.35); } if (v.model && v.model.glow) v.model.glow.material.opacity = 0.55 + 0.45 * U.uNight.value; }
      flames.forEach((f) => { f.visible = !!player.nitroOn; const s = 0.9 + Math.sin(G.time * 60 + f.position.x * 9) * 0.3; f.scale.set(s, s, s); });
      signalT -= dt; if (signalT <= 0) { signalT = 0.25; W.updateSignals(traffic.time); }
      W.beaconMat.color.setRGB(Math.sin(G.time * 3) > 0.6 ? 3 : 0.15, 0.02, 0.02);
      { const cops = police.cops.filter((c) => !c.lost).sort((a, b) => a.pos.distanceTo(player.pos) - b.pos.distanceTo(player.pos)); U.uCops.value.forEach((v, k) => { const c = cops[k]; if (c) v.set(c.pos.x, c.pos.z, flash ? 0 : 1, 1); else v.set(0, 0, 0, 0); }); }
      const hd = player.heading; U.uHead.value.set(player.pos.x + Math.sin(hd) * 2.2, player.pos.z + Math.cos(hd) * 2.2, Math.sin(hd), Math.cos(hd)); U.uHeadI.value = U.uNight.value;
      G.underground = !!W.garageAt(player.pos.x, player.pos.z, player.pos.y);
      grade.uniforms.uTime.value = G.time; grade.uniforms.uWanted.value = lerp(grade.uniforms.uWanted.value, police.WS.stars >= 3 ? 1 : police.WS.stars > 0 ? 0.4 : 0, dt * 2);
      grade.uniforms.uBust.value = police.WS.busted > 0 ? Math.min(1, (4 - police.WS.busted) * 2) : G.wasted > 0 ? Math.min(1, (3.5 - G.wasted) * 2) : 0;
      updateCamera(dt);
      sky.position.copy(camera.position);
      const ld = sun.userData.dir || new T.Vector3(0, 1, 0), fwd = new T.Vector3(Math.sin(G.camYaw), 0, Math.cos(G.camYaw));
      const tc = (G.camOverride ? G.camOverride.look.clone() : player.pos.clone()).setY(0).addScaledVector(fwd, 45), texel = 240 / sun.shadow.mapSize.x; tc.x = Math.round(tc.x / texel) * texel; tc.z = Math.round(tc.z / texel) * texel;
      sun.target.position.copy(tc); sun.position.copy(tc).addScaledVector(ld, 650); sun.target.updateMatrixWorld();
      const MS = G.money; MS.msgs.forEach((m) => (m.t -= dt)); MS.msgs = MS.msgs.filter((m) => m.t > 0).slice(-3); if (MS.big) { MS.big.t -= dt; if (MS.big.t <= 0) MS.big = null; }
      if (G.hud) G.hud.update();
    };
    const events = [];
    G.render = () => composer.render();
    G.resize = (w, h) => { W_ = w; H_ = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); composer.setSize(w, h); bloom.setSize(w, h); smokeMat.uniforms.uScale.value = sparkMat.uniforms.uScale.value = h * 0.5 * renderer.getPixelRatio(); };
    G.setPixelRatio = (d) => { renderer.setPixelRatio(d); composer.setPixelRatio(d); G.resize(W_, H_); };
    G.setShadows = (size) => { sun.castShadow = size > 0; if (size > 0 && sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } };
    if (opts.shadow != null) G.setShadows(opts.shadow);
    G.resize(W_, H_);
    G.setWanted = (n) => police.setWanted(n);
    G.ui = (host) => { G.hud = new NB.HUD(G, host); return G.hud; };
    G.stats = () => ({ ...W.stats, traffic: traffic.cars.length, dynamic: G.dynamic.length, peds: traffic.peds.length });
    return G;
  };
})();
