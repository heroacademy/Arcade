/* NEON BAY v2 — world: a random organic city (Voronoi street network), river + bridges, hills, beach, pier,
   underground garages, stunt ramps; meshes; and the queries the physics needs (ground under a wheel, water,
   colliders, lanes). */
"use strict";
(function () {
  const NB = window.NB, T = NB.T;
  const { clamp, lerp, sstep } = NB;

  const WATER_Y = -1.2;
  const SIDEWALK = 3.5, CURB_H = 0.16, ROAD_Y = 0.06;
  // terrain grid
  const GX0 = -520, GZ0 = -520, GS = 5, GNX = 369, GNZ = 401;      // x ∈ [-520, 1320], z ∈ [-520, 1480]
  // city outline: a convex polygon whose east side is an arc of a big circle (the coast)
  const ARC_C = [-440.2, 475], ARC_R = 1450.2;
  const beyondCoast = (x, z) => Math.hypot(x - ARC_C[0], z - ARC_C[1]) - ARC_R;
  const MAT = { grass: 0, asphalt: 1, concrete: 2, sand: 3, wood: 4, steel: 5, dirt: 6 };
  const GRIP = [0.64, 1.0, 0.93, 0.55, 0.82, 0.86, 0.7];

  NB.buildWorld = function (scene, opts = {}) {
    const SEED = opts.seed || 20260930;
    const rng = NB.mulberry32(SEED), R = (a, b) => a + rng() * (b - a), RI = (a, b) => Math.floor(R(a, b + 1)), pick = (a) => a[Math.floor(rng() * a.length)];
    const noise = NB.makeNoise(SEED + 11), noise2 = NB.makeNoise(SEED + 29);
    const W = { WATER_Y, MAT, GRIP, SIDEWALK };

    // ================================================================ city outline + river
    const cityPoly = [[0, 0]];
    for (let k = 0; k <= 8; k++) { const a = -0.3345 + (k / 8) * 0.669; cityPoly.push([ARC_C[0] + Math.cos(a) * ARC_R, ARC_C[1] + Math.sin(a) * ARC_R]); }
    cityPoly.push([0, 950]);
    W.cityPoly = cityPoly;
    const DT = [600, 330];                      // downtown centre
    W.DT = DT;
    const riverCtl = [[360, -560], [410, -150], [350, 110], [430, 330], [560, 520], [700, 620], [860, 690], [1040, 720], [1400, 760]];
    const river = [];
    for (let i = 0; i < riverCtl.length - 1; i++) {
      const p0 = riverCtl[Math.max(0, i - 1)], p1 = riverCtl[i], p2 = riverCtl[i + 1], p3 = riverCtl[Math.min(riverCtl.length - 1, i + 2)];
      for (let s = 0; s < 12; s++) { const t = s / 12, t2 = t * t, t3 = t2 * t;
        river.push([0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)]); }
    }
    river.push(riverCtl[riverCtl.length - 1]);
    const RIVER_HALF = 19;
    const riverDist = (x, z) => { let best = 1e9, bs = 0, acc = 0; for (let i = 0; i < river.length - 1; i++) { const [d, t] = NB.segDist(x, z, river[i][0], river[i][1], river[i + 1][0], river[i + 1][1]); const L = Math.hypot(river[i + 1][0] - river[i][0], river[i + 1][1] - river[i][1]); if (d < best) { best = d; bs = acc + t * L; } acc += L; } return [best, bs]; };
    W.river = river; W.riverDist = riverDist;

    // ================================================================ street network: Voronoi cells of a variable-density point set
    const seeds = [];
    for (let tries = 0; tries < 30000 && seeds.length < 260; tries++) {
      const x = R(-10, 1010), z = R(-10, 960);
      if (!NB.inPoly(cityPoly, x, z)) continue;
      const dd = Math.hypot(x - DT[0], z - DT[1]), r = lerp(34, 92, sstep(80, 620, dd));
      if (seeds.some((s) => (s[0] - x) ** 2 + (s[1] - z) ** 2 < r * r)) continue;
      seeds.push([x, z]);
    }
    function delaunay(pts) {
      const P = pts.concat([[-60000, -60000], [60000, -60000], [0, 60000]]), n = pts.length;
      const mk = (a, b, c) => { const [ax, az] = P[a], [bx, bz] = P[b], [cx, cz] = P[c], d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
        const ux = ((ax * ax + az * az) * (bz - cz) + (bx * bx + bz * bz) * (cz - az) + (cx * cx + cz * cz) * (az - bz)) / d;
        const uz = ((ax * ax + az * az) * (cx - bx) + (bx * bx + bz * bz) * (ax - cx) + (cx * cx + cz * cz) * (bx - ax)) / d;
        return { a, b, c, x: ux, z: uz, r2: (ax - ux) ** 2 + (az - uz) ** 2 }; };
      let tris = [mk(n, n + 1, n + 2)];
      for (let i = 0; i < n; i++) {
        const [x, z] = P[i], bad = [];
        tris = tris.filter((t) => { if ((x - t.x) ** 2 + (z - t.z) ** 2 < t.r2) { bad.push(t); return false; } return true; });
        const edges = new Map();
        for (const t of bad) for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) { const k = u < v ? u + "," + v : v + "," + u; edges.set(k, edges.has(k) ? null : [u, v]); }
        for (const e of edges.values()) if (e) tris.push(mk(e[0], e[1], i));
      }
      return tris;
    }
    function voronoiCells(pts) {
      const tris = delaunay(pts), inc = pts.map(() => []);
      for (const t of tris) for (const v of [t.a, t.b, t.c]) if (v < pts.length) inc[v].push([t.x, t.z]);
      return pts.map((p, i) => {
        const c = inc[i].sort((a, b) => Math.atan2(a[1] - p[1], a[0] - p[0]) - Math.atan2(b[1] - p[1], b[0] - p[0]));
        return NB.clipConvex(c, cityPoly);
      });
    }
    let cells = voronoiCells(seeds);
    for (let it = 0; it < 2; it++) { cells.forEach((c, i) => { if (c.length >= 3) seeds[i] = NB.polyCentroid(c); }); cells = voronoiCells(seeds); }
    // graph: dedupe vertices, merge short edges
    let nodes = [], nodeKey = new Map();
    const nodeId = (x, z) => { const k = Math.round(x * 2) + "," + Math.round(z * 2); if (!nodeKey.has(k)) { nodeKey.set(k, nodes.length); nodes.push({ x, z }); } return nodeKey.get(k); };
    let cellIds = cells.filter((c) => c.length >= 3).map((c) => { const ids = c.map((p) => nodeId(p[0], p[1])); return ids.filter((v, k) => v !== ids[(k + 1) % ids.length]); });
    for (let pass = 0; pass < 8; pass++) {
      const parent = nodes.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      let merged = 0;
      for (const ids of cellIds) for (let k = 0; k < ids.length; k++) { const a = find(ids[k]), b = find(ids[(k + 1) % ids.length]); if (a === b) continue;
        if (Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z) < 15) { parent[b] = a; nodes[a] = { x: (nodes[a].x + nodes[b].x) / 2, z: (nodes[a].z + nodes[b].z) / 2 }; merged++; } }
      if (!merged) break;
      cellIds = cellIds.map((ids) => { const m = ids.map(find); return m.filter((v, k) => v !== m[(k + 1) % m.length]); }).filter((ids) => ids.length >= 3);
      const remap = new Map(), nn = [];
      cellIds.forEach((ids) => ids.forEach((v) => { if (!remap.has(v)) { remap.set(v, nn.length); nn.push(nodes[v]); } }));
      cellIds = cellIds.map((ids) => ids.map((v) => remap.get(v))); nodes = nn;
    }
    // edges
    const edgeMap = new Map(), edges = [];
    const ekey = (a, b) => (a < b ? a + "," + b : b + "," + a);
    cellIds.forEach((ids, ci) => ids.forEach((v, k) => { const u = ids[(k + 1) % ids.length], key = ekey(v, u);
      if (!edgeMap.has(key)) { edgeMap.set(key, edges.length); edges.push({ a: Math.min(v, u), b: Math.max(v, u), cells: [] }); } edges[edgeMap.get(key)].cells.push(ci); }));
    nodes.forEach((n) => (n.edges = []));
    edges.forEach((e, i) => { nodes[e.a].edges.push(i); nodes[e.b].edges.push(i); e.alive = true; e.boundary = e.cells.length === 1; });
    const elen = (e) => Math.hypot(nodes[e.b].x - nodes[e.a].x, nodes[e.b].z - nodes[e.a].z);
    // avenues: shortest paths across the city + the whole outline
    function dijkstra(src, dst) {
      const dist = new Float64Array(nodes.length).fill(1e18), prev = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length); dist[src] = 0;
      for (;;) { let u = -1, bd = 1e18; for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
        if (u < 0 || u === dst) break; done[u] = 1;
        for (const ei of nodes[u].edges) { const e = edges[ei]; if (!e.alive) continue; const v = e.a === u ? e.b : e.a, nd = dist[u] + elen(e) * (e.boundary ? 1.6 : 1); if (nd < dist[v]) { dist[v] = nd; prev[v] = ei; } } }
      const path = []; let v = dst; while (v !== src && prev[v] >= 0) { const e = edges[prev[v]]; path.push(prev[v]); v = e.a === v ? e.b : e.a; } return path;
    }
    const nearestNode = (x, z) => { let b = 0, bd = 1e18; nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd && n.edges.length) { bd = d; b = i; } }); return b; };
    for (const [p, q] of [[[0, 470], [990, 470]], [[520, 0], [520, 950]], [[0, 80], [930, 900]], [[120, 950], [930, 60]]])
      for (const ei of dijkstra(nearestNode(p[0], p[1]), nearestNode(q[0], q[1]))) edges[ei].avenue = true;
    edges.forEach((e) => { if (e.boundary) e.avenue = true; });

    // river: crossing edges become bridges (a few, spaced along the river); roads that crowd the banks go
    edges.forEach((e) => {
      const A = nodes[e.a], B = nodes[e.b]; e.cross = null;
      for (let i = 0; i < river.length - 1; i++) { const h = NB.segHit([A.x, A.z], [B.x, B.z], river[i], river[i + 1]); if (h) { e.cross = { t: h[2], seg: i }; break; } }
      let md = 1e9, mi = 1e9; for (let s = 0; s <= 8; s++) { const x = lerp(A.x, B.x, s / 8), z = lerp(A.z, B.z, s / 8), d = riverDist(x, z)[0]; md = Math.min(md, d); if (s >= 2 && s <= 6) mi = Math.min(mi, d); } e.rd = md; e.rdMid = mi;
    });
    const crossings = edges.map((e, i) => i).filter((i) => edges[i].cross).map((i) => {
      const e = edges[i], A = nodes[e.a], B = nodes[e.b], s = e.cross.seg, rx = river[s + 1][0] - river[s][0], rz = river[s + 1][1] - river[s][1];
      const perp = Math.abs((B.x - A.x) * rx + (B.z - A.z) * rz) / (elen(e) * Math.hypot(rx, rz));
      return { i, along: s, score: (e.avenue ? 2 : 0) + (1 - perp) * 2 + (elen(e) < 120 ? 0.5 : 0) };
    }).sort((a, b) => b.score - a.score);
    // a bridge only counts if both ends tie back into the inland grid: the shortest dry path from each end to a node with a road
    // clear of the bank strip is kept as its approach (without this, a seed could strand every street on the far bank)
    // a road is dry when its middle half keeps its full width out of the water (it may start at a bridge head)
    const BANK = RIVER_HALF + 13, dry = (e) => !e.cross && e.rdMid >= RIVER_HALF + (e.avenue ? 7.5 : 5) + 1;
    const onLand = (ni) => riverDist(nodes[ni].x, nodes[ni].z)[0] >= RIVER_HALF + 3;      // both bridge heads on the bank, never mid-river
    const inland = (u) => nodes[u].edges.some((ej) => !edges[ej].cross && edges[ej].rd >= BANK);
    const approach = (src) => {
      if (inland(src)) return [];
      const dist = new Map([[src, 0]]), prev = new Map(), open = [src];
      while (open.length) {
        open.sort((a, b) => dist.get(a) - dist.get(b)); const u = open.shift();
        if (u !== src && inland(u)) { const path = []; for (let v = u; v !== src; ) { const ej = prev.get(v); path.push(ej); v = edges[ej].a === v ? edges[ej].b : edges[ej].a; } return path; }
        for (const ej of nodes[u].edges) { const e = edges[ej]; if (!dry(e)) continue; const v = e.a === u ? e.b : e.a, nd = dist.get(u) + elen(e); if (!dist.has(v)) open.push(v); if (!dist.has(v) || nd < dist.get(v)) { dist.set(v, nd); prev.set(v, ej); } }
      }
      return null;
    };
    // (1) crossing edges whose heads are both on the bank; (2) Voronoi vertices bunch up along the river, so most crossings end
    // mid-stream - fill up to three bridges with new straight spans between bank nodes on opposite sides (40-130 m, at least
    // 60 deg to the current, cutting no street that stays), spaced 170 m apart along the river
    const cellPoly = cellIds.map((ids) => ids.map((v) => [nodes[v].x, nodes[v].z])), spanCells = new Set(), spans = [];
    const bridges = [], spaced = (p) => bridges.every((b) => Math.abs(b.along - p) > 170);
    const accept = (ei, pa, pb, p) => { edges[ei].bridge = true; pa.concat(pb).forEach((ej) => (edges[ej].approach = true)); bridges.push({ i: ei, along: p }); };
    for (const c of crossings) {
      if (bridges.length >= 4) break;
      const e = edges[c.i], p = riverDist((nodes[e.a].x + nodes[e.b].x) / 2, (nodes[e.a].z + nodes[e.b].z) / 2)[1];
      if (!spaced(p) || !onLand(e.a) || !onLand(e.b)) continue;
      const pa = approach(e.a), pb = approach(e.b); if (pa && pb) accept(c.i, pa, pb, p);
    }
    if (bridges.length < 3) {
      const keeps = (e) => e.bridge || e.approach || (!e.cross && e.rd >= BANK);
      const bank = []; nodes.forEach((n, i) => { if (!n.edges.length) return; const d = riverDist(n.x, n.z)[0]; if (d >= RIVER_HALF + 3 && d < RIVER_HALF + 60) { const ap = approach(i); if (ap) bank.push({ i, ap }); } });
      const cand = [];
      for (let x = 0; x < bank.length; x++) for (let y = x + 1; y < bank.length; y++) {
        const P = nodes[bank[x].i], Q = nodes[bank[y].i], L = Math.hypot(Q.x - P.x, Q.z - P.z); if (L < 40 || L > 130) continue;
        let hits = 0, seg = -1; for (let k = 0; k < river.length - 1; k++) if (NB.segHit([P.x, P.z], [Q.x, Q.z], river[k], river[k + 1])) { hits++; seg = k; }
        if (hits !== 1) continue;
        const rx = river[seg + 1][0] - river[seg][0], rz = river[seg + 1][1] - river[seg][1], perp = Math.abs((Q.x - P.x) * rx + (Q.z - P.z) * rz) / (L * Math.hypot(rx, rz));
        if (perp < 0.5) cand.push({ x, y, seg, score: perp * 2 + L / 130, p: riverDist((P.x + Q.x) / 2, (P.z + Q.z) / 2)[1] });
      }
      cand.sort((a, b) => a.score - b.score);
      for (const c of cand) {
        if (bridges.length >= 3) break; if (!spaced(c.p)) continue;
        const ia = bank[c.x].i, ib = bank[c.y].i, P = [nodes[ia].x, nodes[ia].z], Q = [nodes[ib].x, nodes[ib].z];
        if (edges.some((e) => keeps(e) && e.a !== ia && e.b !== ia && e.a !== ib && e.b !== ib && NB.segHit(P, Q, [nodes[e.a].x, nodes[e.a].z], [nodes[e.b].x, nodes[e.b].z]))) continue;
        const ei = edges.length, e = { a: Math.min(ia, ib), b: Math.max(ia, ib), cells: [], alive: true, boundary: false, cross: { t: 0.5, seg: c.seg }, rd: 0, rdMid: 0 };
        edges.push(e); nodes[ia].edges.push(ei); nodes[ib].edges.push(ei);
        // the cells the span runs across become riverside park (no building stands on a bridge approach)
        for (let t = 0; t <= 1; t += 0.04) { const x = lerp(P[0], Q[0], t), z = lerp(P[1], Q[1], t); cellPoly.forEach((poly, ci) => { if (NB.inPoly(poly, x, z)) spanCells.add(ci); }); }
        spans.push([P[0], P[1], Q[0], Q[1]]); accept(ei, bank[c.x].ap, bank[c.y].ap, c.p);
      }
    }
    edges.forEach((e) => { if (!e.bridge && !e.approach && (e.cross || e.rd < BANK)) e.alive = false; });
    // the biggest bridge gets a steel arch
    { let best = null; bridges.forEach((b) => { if (!best || elen(edges[b.i]) > elen(edges[best.i])) best = b; }); if (best) edges[best.i].arch = true; }
    // keep the connected network around downtown
    {
      const seen = new Uint8Array(nodes.length), st = [nearestNode(DT[0], DT[1])]; seen[st[0]] = 1;
      while (st.length) { const u = st.pop(); for (const ei of nodes[u].edges) { const e = edges[ei]; if (!e.alive) continue; const v = e.a === u ? e.b : e.a; if (!seen[v]) { seen[v] = 1; st.push(v); } } }
      edges.forEach((e) => { if (!seen[e.a] || !seen[e.b]) e.alive = false; });
    }
    // final edge data
    edges.forEach((e, i) => {
      e.id = i; const A = nodes[e.a], B = nodes[e.b];
      e.len = elen(e); e.ux = (B.x - A.x) / e.len; e.uz = (B.z - A.z) / e.len;
      e.lanes = e.avenue ? 2 : 1; e.w = e.avenue ? 15 : 10; e.half = e.w / 2;
      e.laneOff = e.avenue ? [1.9, 5.5] : [2.5];
      e.limit = e.avenue ? 17 : 12.5;
    });
    nodes.forEach((n) => { n.live = n.edges.filter((ei) => edges[ei].alive); });
    const liveEdges = edges.filter((e) => e.alive);
    W.nodes = nodes; W.edges = edges; W.liveEdges = liveEdges;

    // ================================================================ terrain height field
    const grid = new Float32Array(GNX * GNZ);
    const inCity = (x, z) => NB.inPoly(cityPoly, x, z);
    const polyDist = (x, z) => { let d = 1e9; for (let i = 0; i < cityPoly.length; i++) { const a = cityPoly[i], b = cityPoly[(i + 1) % cityPoly.length]; d = Math.min(d, NB.segDist(x, z, a[0], a[1], b[0], b[1])[0]); } return d; };
    // edges spatial hash (also used by queries)
    const EG = 40, egrid = new Map();
    liveEdges.forEach((e) => { const A = nodes[e.a], B = nodes[e.b], n = Math.ceil(e.len / 10);
      for (let s = 0; s <= n; s++) { const x = lerp(A.x, B.x, s / n), z = lerp(A.z, B.z, s / n);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const k = (Math.floor(x / EG) + dx) * 7919 + Math.floor(z / EG) + dz; if (!egrid.has(k)) egrid.set(k, new Set()); egrid.get(k).add(e.id); } } });
    const edgesNear = (x, z) => egrid.get(Math.floor(x / EG) * 7919 + Math.floor(z / EG)) || [];
    const roadDist = (x, z) => { let bd = 1e9, be = null, bt = 0; for (const ei of edgesNear(x, z)) { const e = edges[ei], A = nodes[e.a], B = nodes[e.b]; const [d, t] = NB.segDist(x, z, A.x, A.z, B.x, B.z); if (d - e.half < bd) { bd = d - e.half; be = e; bt = t; } } return [bd, be, bt]; };
    W.edgesNear = edgesNear; W.roadDist = roadDist;
    for (let j = 0; j < GNZ; j++) for (let i = 0; i < GNX; i++) {
      const x = GX0 + i * GS, z = GZ0 + j * GS;
      const inside = inCity(x, z), out = inside ? 0 : sstep(0, 180, polyDist(x, z));
      const bc = beyondCoast(x, z);
      let h = (noise.fbm(x * 0.0032, z * 0.0032) + 0.25) * 11 * sstep(520, 120, x) * sstep(-40, -260, bc);   // gentle hills, west
      h = lerp(h, (noise2.fbm(x * 0.004 + 7, z * 0.004 - 3) + 0.35) * 34 + 4, out * sstep(-30, -200, bc));      // off-road hills outside
      h *= 1 - sstep(260, 120, Math.hypot(x - DT[0], z - DT[1])) * 0.9;                                         // flat downtown
      if (bc > -20) h = lerp(h, 0.35 - sstep(45, 105, bc) * 4.5 + (bc > 0 ? noise.n(x * 0.05, z * 0.05) * 0.12 : 0), sstep(-20, 10, bc)); // beach into the sea
      // river channel, except where a road runs on its embankment
      const [rd] = riverDist(x, z);
      if (rd < RIVER_HALF + 26) {
        let carve = sstep(RIVER_HALF + 24, RIVER_HALF - 6, rd);
        // nearest non-bridge road (a bridge head is on both its bridge and its approach; the approach's embankment must win)
        let dRoad = 1e9; for (const ei of edgesNear(x, z)) { const e = edges[ei]; if (e.bridge) continue; dRoad = Math.min(dRoad, NB.segDist(x, z, nodes[e.a].x, nodes[e.a].z, nodes[e.b].x, nodes[e.b].z)[0] - e.half); }
        if (dRoad < 5) carve *= sstep(0, 5, dRoad);
        h = lerp(h, -6.5, carve);
      }
      grid[j * GNX + i] = h;
    }
    // exact triangle interpolation, matching the mesh (quads split along i+j diagonal)
    function terrainAt(x, z) {
      const fx = clamp((x - GX0) / GS, 0, GNX - 1.001), fz = clamp((z - GZ0) / GS, 0, GNZ - 1.001);
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const h00 = grid[j * GNX + i], h10 = grid[j * GNX + i + 1], h01 = grid[(j + 1) * GNX + i], h11 = grid[(j + 1) * GNX + i + 1];
      let y, dx, dz;
      if (u + v <= 1) { y = h00 + (h10 - h00) * u + (h01 - h00) * v; dx = (h10 - h00) / GS; dz = (h01 - h00) / GS; }
      else { y = h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v); dx = (h11 - h01) / GS; dz = (h11 - h10) / GS; }
      return [y, dx, dz];
    }
    W.terrainAt = terrainAt; W.terrainY = (x, z) => terrainAt(x, z)[0];
    nodes.forEach((n) => (n.y = terrainAt(n.x, n.z)[0] + ROAD_Y));
    // road height along an edge: terrain, or the bridge deck profile
    edges.forEach((e) => {
      if (!e.alive) return;
      const A = nodes[e.a], B = nodes[e.b];
      if (e.bridge) { const rise = Math.min(e.arch ? 4.5 : 3.5, (0.08 * e.len) / Math.PI); e.yAt = (t) => lerp(A.y, B.y, t) + rise * (1 - Math.cos(2 * Math.PI * clamp(t, 0, 1))) / 2; }
      else e.yAt = (t) => terrainAt(lerp(A.x, B.x, t), lerp(A.z, B.z, t))[0] + ROAD_Y;
    });

    // ================================================================ intersections: setbacks, lights
    liveEdges.forEach((e) => (e.set = [0, 0]));
    nodes.forEach((n, ni) => {
      const inc = n.live.map((ei) => { const e = edges[ei], sgn = e.a === ni ? 1 : -1; return { e, ang: Math.atan2(e.uz * sgn, e.ux * sgn), sgn }; }).sort((a, b) => a.ang - b.ang);
      n.inc = inc;
      if (!inc.length) return;
      let minAng = Math.PI;
      for (let k = 0; k < inc.length && inc.length > 1; k++) { let d = inc[(k + 1) % inc.length].ang - inc[k].ang; if (d <= 0) d += Math.PI * 2; minAng = Math.min(minAng, d); }
      const maxHalf = Math.max(...inc.map((q) => q.e.half));
      const set = inc.length <= 1 ? 0 : clamp(maxHalf / Math.tan(Math.min(minAng, 2.6) / 2) + 2.5, maxHalf + 2, 28);
      inc.forEach((q) => { q.e.set[q.sgn === 1 ? 0 : 1] = Math.min(set, q.e.len * 0.4); });
      n.set = set;
      // traffic light phases: roughly opposite approaches share a phase
      if (inc.length >= 3 && !inc.some((q) => q.e.bridge)) {
        const groups = [];
        inc.forEach((q) => { const g = groups.find((g) => g.length === 1 && Math.abs(NB.angDiff(g[0].ang, q.ang)) > 2.6); if (g) g.push(q); else groups.push([q]); });
        n.phases = groups.map((g) => g.map((q) => q.e.id)); n.lightOff = R(0, 30);
      }
    });
    const PH_G = 9, PH_Y = 2.2, PH_R = 1;
    // state of the signal for traffic arriving at node ni along edge ei: 0 green, 1 yellow, 2 red
    W.signal = (ni, ei, t) => {
      const n = nodes[ni]; if (!n.phases) return 0;
      const per = PH_G + PH_Y + PH_R, cyc = per * n.phases.length, tt = (t + n.lightOff) % cyc, ph = Math.floor(tt / per), w = tt - ph * per;
      if (!n.phases[ph].includes(ei)) return 2;
      return w < PH_G ? 0 : w < PH_G + PH_Y ? 1 : 2;
    };

    // ================================================================ blocks
    const blocks = [];
    cellIds.forEach((ids, ci) => {
      let poly = ids.map((v) => [nodes[v].x, nodes[v].z]), eids = ids.map((v, k) => edgeMap.get(ekey(v, ids[(k + 1) % ids.length])));
      if (NB.polyArea(poly) < 0) { poly = poly.reverse(); eids = eids.reverse(); eids.push(eids.shift()); }
      const d = eids.map((ei) => (ei !== undefined && edges[ei].alive ? edges[ei].half : 0));
      const curb = NB.insetConvex(poly, d.map((v) => v + 0.2));
      if (!curb) return;
      const inner = NB.insetConvex(curb, SIDEWALK);
      const c = NB.polyCentroid(curb), area = NB.polyArea(curb);
      const [rd] = riverDist(c[0], c[1]);
      const nearRiver = curb.some((p) => riverDist(p[0], p[1])[0] < RIVER_HALF + 12) || rd < RIVER_HALF + 30;
      const dd = Math.hypot(c[0] - DT[0], c[1] - DT[1]), coast = curb.some((p) => beyondCoast(p[0], p[1]) > -24);
      let type = "lot";
      if (nearRiver || spanCells.has(ci)) type = "riverpark";
      else if (coast) type = "hotel";
      else { const r = rng(); if (dd > 180 && r < 0.08) type = "park"; else if (r < 0.14 && dd < 420) type = "plaza"; else if (r < 0.19) type = "parking"; }
      const slope = Math.abs(terrainAt(c[0] + 12, c[1])[0] - terrainAt(c[0] - 12, c[1])[0]) + Math.abs(terrainAt(c[0], c[1] + 12)[0] - terrainAt(c[0], c[1] - 12)[0]);
      blocks.push({ id: blocks.length, poly, curb, inner, c, area, type, dd, slope, y: terrainAt(c[0], c[1])[0], district: dd < 230 ? "DOWNTOWN" : coast ? "OCEAN DRIVE" : dd < 470 ? "MIDTOWN" : c[0] < 380 ? "WEST HILLS" : "HARBOR SIDE" });
    });
    W.blocks = blocks;
    const BG = 60, bgrid = new Map();
    blocks.forEach((b) => { const xs = b.curb.map((p) => p[0]), zs = b.curb.map((p) => p[1]);
      for (let gx = Math.floor(Math.min(...xs) / BG); gx <= Math.floor(Math.max(...xs) / BG); gx++) for (let gz = Math.floor(Math.min(...zs) / BG); gz <= Math.floor(Math.max(...zs) / BG); gz++) {
        const k = gx * 7919 + gz; if (!bgrid.has(k)) bgrid.set(k, []); bgrid.get(k).push(b); } });
    const blockAt = (x, z) => { for (const b of bgrid.get(Math.floor(x / BG) * 7919 + Math.floor(z / BG)) || []) if (b.type !== "riverpark" && NB.inPoly(b.curb, x, z)) return b; return null; };
    W.blockAt = blockAt;

    // ================================================================ garages (under two plazas near downtown)
    const garages = [];
    blocks.filter((b) => b.type === "plaza" && b.inner && b.slope < 1.2).sort((a, b) => a.dd - b.dd).forEach((b) => {
      if (garages.length >= 2 || garages.some((g) => Math.hypot(g.cx - b.c[0], g.cz - b.c[1]) < 250)) return;
      // entrance on the longest inner edge
      let best = -1, bl = 0; b.inner.forEach((p, k) => { const q = b.inner[(k + 1) % b.inner.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > bl) { bl = L; best = k; } });
      if (bl < 34) return;
      const p = b.inner[best], q = b.inner[(best + 1) % b.inner.length], ux = (q[0] - p[0]) / bl, uz = (q[1] - p[1]) / bl, nx = -uz, nz = ux;
      let Wg = Math.min(48, bl - 6), Dg = 36;
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
      const fits = (w, d) => [[-w / 2, 0.5], [w / 2, 0.5], [-w / 2, d], [w / 2, d]].every(([a, c]) => NB.inPoly(b.inner, mx + ux * a + nx * c, mz + uz * a + nz * c));
      for (let k = 0; k < 10 && !fits(Wg, Dg); k++) { Wg *= 0.93; Dg *= 0.93; }
      if (!fits(Wg, Dg) || Wg < 28 || Dg < 24) return;
      // level from the terrain at the ramp mouth, and only where the whole footprint is flat
      const at = (u, v) => terrainAt(mx + ux * u + nx * v, mz + uz * u + nz * v)[0];
      const samp = []; for (const u of [-Wg / 2, 0, Wg / 2]) for (const v of [0, Dg / 2, Dg]) samp.push(at(u, v));
      if (Math.max(...samp) - Math.min(...samp) > 0.6) return;
      const y0 = at(-Wg / 2 + 4.2, 0) + CURB_H, floor = y0 - 5.2, LR = 28;
      const g = { block: b, cx: mx + nx * Dg / 2, cz: mz + nz * Dg / 2, mx, mz, ux, uz, nx, nz, W: Wg, D: Dg, y0, floor, ceil: y0 - 0.45, LR,
        rampU: -Wg / 2 + 4.2, rampW: 7 };
      // ramp runs inward along n, hugging the left end of the garage; 6 m of run-out at the bottom to turn in
      g.LR = Math.min(LR, Dg - 6);
      b.garage = g; b.type = "plaza"; garages.push(g);
    });
    W.garages = garages;
    // local <-> world for garages
    const gLocal = (g, x, z) => { const dx = x - g.mx, dz = z - g.mz; return [dx * g.ux + dz * g.uz, dx * g.nx + dz * g.nz]; };
    const gWorld = (g, u, v) => [g.mx + g.ux * u + g.nx * v, g.mz + g.uz * u + g.nz * v];
    const rampY = (g, v) => lerp(g.y0, g.floor, clamp(v / g.LR, 0, 1));
    const holes = [];      // ramp openings cut out of the plaza / terrain
    garages.forEach((g) => { const openV = g.LR * 0.56, c = gWorld(g, g.rampU, openV / 2); holes.push({ x: c[0], z: c[1], hu: g.rampW / 2 + 0.15, hv: openV / 2 + 0.3, ux: g.ux, uz: g.uz }); g.openV = openV; });
    const inHole = (x, z) => holes.some((h) => { const dx = x - h.x, dz = z - h.z; return Math.abs(dx * h.ux + dz * h.uz) < h.hu && Math.abs(dx * -h.uz + dz * h.ux) < h.hv; });
    W.holes = holes;

    // ================================================================ stunt ramps + pier
    const ramps = [];     // {x, z, ux, uz (direction of climb), w, L, h, y}
    // a park jump needs somewhere to land: the 90 m past the lip (~40 m of air + room to brake from 90 km/h) must be park, plaza,
    // road or sand - never a built-up block, a garage mouth or water - with 30 m of run-up behind. Try each park edge both ways.
    const RUN = 90, open = (x, z) => { const b = blockAt(x, z); return !(b && ((b.type !== "park" && b.type !== "plaza") || b.garage)) && !inHole(x, z) && terrainAt(x, z)[0] > WATER_Y + 0.3; };
    const clearLine = (x, z, ux, uz, d0, d1) => { for (let d = d0; d <= d1; d += 2.5) if (!open(x + ux * d, z + uz * d) || !open(x + ux * d - uz * 3, z + uz * d + ux * 3) || !open(x + ux * d + uz * 3, z + uz * d - ux * 3)) return false; return true; };
    blocks.filter((b) => b.type === "park" && b.inner).forEach((b) => {
      if (ramps.length >= 3 || ramps.some((r) => Math.hypot(r.x - b.c[0], r.z - b.c[1]) < 120)) return;
      const dirs = []; b.inner.forEach((p, k) => { const q = b.inner[(k + 1) % b.inner.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > 20) { dirs.push([(q[0] - p[0]) / L, (q[1] - p[1]) / L]); dirs.push([-(q[0] - p[0]) / L, -(q[1] - p[1]) / L]); } });
      for (const [ux, uz] of dirs) for (const back of [6, 16, 26, 36]) {
        const x = b.c[0] - ux * back, z = b.c[1] - uz * back;
        if (![-8, 8].every((a) => NB.inPoly(b.inner, x + ux * a, z + uz * a))) continue;
        if (!clearLine(x, z, ux, uz, -6.5 - 30, 6.5 + RUN)) continue;
        ramps.push({ x, z, ux, uz, w: 7, L: 13, h: 2.6, y: terrainAt(x, z)[0] + CURB_H, run: RUN }); return;
      }
    });
    // the pier: from the beach straight out to sea, opposite the downtown avenue
    const pierStart = (() => { const z = 470; for (let x = 900; x < 1300; x += 2) if (beyondCoast(x, z) > 42) return [x, z]; return [1060, 470]; })();
    const pier = { x0: pierStart[0], z: pierStart[1], L: 150, w: 9, y: 1.5 };
    W.pier = pier;
    ramps.push({ x: pier.x0 + 5, z: pier.z, ux: 1, uz: 0, w: pier.w - 0.4, L: 10, h: pier.y - terrainAt(pier.x0, pier.z)[0], y: terrainAt(pier.x0, pier.z)[0], pierRamp: true });
    // two jumps on the sand, pointing along the beach (the second one away from the pier), each with a clear landing strip
    { const x = pier.x0 - 10, z = pier.z + 120; ramps.push({ x, z, ux: 0, uz: -1, w: 7, L: 12, h: 2.4, y: terrainAt(x, z)[0], run: RUN }); }
    { const z = pier.z - 230, x = ARC_C[0] + Math.sqrt(Math.max(0, ARC_R * ARC_R - (z - ARC_C[1]) ** 2)) + 32;
      if (clearLine(x, z, 0, -1, -6 - 30, 6 + RUN)) ramps.push({ x, z, ux: 0, uz: -1, w: 7, L: 12, h: 2.4, y: terrainAt(x, z)[0], run: RUN }); }
    W.ramps = ramps;
    const rampAt = (r, x, z) => { const dx = x - r.x, dz = z - r.z, a = dx * r.ux + dz * r.uz, l = dx * -r.uz + dz * r.ux; if (Math.abs(l) > r.w / 2 || a < -r.L / 2 || a > r.L / 2) return null; return r.y + r.h * (a / r.L + 0.5); };

    // ================================================================ colliders (oriented boxes with a height range)
    const colliders = [];
    const addCol = (x, z, h, hl, hw, y0, y1, kind = "wall") => { colliders.push({ x, z, h, hl, hw, y0, y1, kind }); };
    W.colliders = colliders; W.addCol = addCol;

    // ================================================================ buildings
    const bld = [];
    const COL = {
      glass: ["#1a212c", "#262c35", "#393124", "#1c2629", "#2d2a33"],
      office: ["#8d877e", "#a39a8c", "#6f7478", "#b3aa98", "#7c6f63", "#9c9fa3"],
      deco: ["#f3a5b9", "#9fe3cf", "#c3b5f0", "#f6e3b4", "#ffc49b", "#a9d3f5", "#f7f2e8", "#ffd1dc"],
      resi: ["#d9c7a8", "#c9b79a", "#e8dcc8", "#b98a6a", "#d6b89a", "#cfd3d6", "#e6c9a8"],
    };
    const NEONC = ["#ff2d95", "#22e5ff", "#b44dff", "#ff7a1a", "#39ff88", "#ffe14d", "#ff4d6d"];
    const WORDS = ["HOTEL", "OCEAN", "MOTEL", "PALMS", "SUNSET", "NEON", "BAR", "CLUB", "DINER", "24/7", "SURF", "BAY"];
    W.WORDS = WORDS;
    const neon = [], signs = [], antennas = [], palms = [], trees = [], parked = [];
    const obbHit = (a, b) => {
      for (const h of [a.h, b.h]) for (const [nx, nz] of [[Math.sin(h), Math.cos(h)], [Math.cos(h), -Math.sin(h)]]) {
        const ra = a.hl * Math.abs(Math.sin(a.h) * nx + Math.cos(a.h) * nz) + a.hw * Math.abs(Math.cos(a.h) * nx - Math.sin(a.h) * nz);
        const rb = b.hl * Math.abs(Math.sin(b.h) * nx + Math.cos(b.h) * nz) + b.hw * Math.abs(Math.cos(b.h) * nx - Math.sin(b.h) * nz);
        if (Math.abs((a.x - b.x) * nx + (a.z - b.z) * nz) > ra + rb) return false;
      } return true;
    };
    // a box whose local x runs along (ux, uz) and local z along the inward normal
    function addB(x, z, ux, uz, w, d, h, style, hex, onTop = null) {
      const hd = Math.atan2(-uz, ux);   // rotation.y
      const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]].map(([a, c]) => [x + ux * a - uz * c, z + uz * a + ux * c]);
      const ys = corners.map((p) => terrainAt(p[0], p[1])[0]);
      const base = onTop ? onTop.y + onTop.hgt : Math.min(...ys) - 1.2, top = onTop ? base + h : Math.max(...ys) + CURB_H + h;
      const b = { x, z, rot: hd, w, d, y: base, hgt: top - base, sink: onTop ? 0 : Math.max(...ys) + CURB_H - base, style, color: new T.Color(hex), seed: rng(), lit: R(0.22, 0.62), ux, uz };
      bld.push(b);
      if (!onTop) addCol(x, z, hd, d / 2, w / 2, base, top, "building");
      return b;
    }
    function frontage(bk, o) {
      const P = bk.inner, placed = [];
      if (!P) return placed;
      P.forEach((a, k) => {
        const b = P[(k + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 12) return;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz, nz = ux;
        for (let s = 2.5; s < L - 8; ) {
          const w = Math.min(R(o.wMin, o.wMax), L - 2.5 - s); if (w < 8) break;
          let d = R(o.dMin, o.dMax), ok = false, box;
          for (let tr = 0; tr < 3 && !ok; tr++, d *= 0.72) {
            const cx = a[0] + ux * (s + w / 2) + nx * (d / 2 + 0.5), cz = a[1] + uz * (s + w / 2) + nz * (d / 2 + 0.5);
            box = { x: cx, z: cz, h: Math.atan2(nx, nz), hl: d / 2, hw: w / 2 };
            const cs = [[-w / 2, 0.5], [w / 2, 0.5], [-w / 2, d + 0.5], [w / 2, d + 0.5]].map(([p, q]) => [a[0] + ux * (s + w / 2 + p) + nx * q, a[1] + uz * (s + w / 2 + p) + nz * q]);
            ok = d > 7 && cs.every((c) => NB.inPoly(P, c[0], c[1])) && !placed.some((q) => obbHit(q, box));
          }
          if (ok) { placed.push({ ...box, ux, uz, nx, nz, w, d: box.hl * 2 }); }
          s += w + R(1.2, 3.5);
        }
      });
      return placed;
    }
    function inscribed(bk, maxW = 46, maxD = 46) {
      const P = bk.inner; if (!P) return null;
      let best = 0, bl = 0; P.forEach((p, k) => { const q = P[(k + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > bl) { bl = L; best = k; } });
      const p = P[best], q = P[(best + 1) % P.length], ux = (q[0] - p[0]) / bl, uz = (q[1] - p[1]) / bl, nx = -uz, nz = ux;
      let w = Math.min(maxW, bl * 0.85), d = maxD;
      const c = NB.polyCentroid(P);
      const fit = () => [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]].every(([a, e]) => NB.inPoly(P, c[0] + ux * a + nx * e, c[1] + uz * a + nz * e));
      for (let k = 0; k < 24 && !fit(); k++) { w *= 0.92; d *= 0.92; }
      return fit() && w > 12 && d > 12 ? { x: c[0], z: c[1], ux, uz, nx, nz, w, d } : null;
    }
    const streetNeon = (b, rect) => {
      const c = pick(NEONC);
      // the street-facing side is the -n side of the frontage rectangle
      neon.push({ x: rect.x - rect.nx * (rect.d / 2 + 0.16), y: b.y + b.sink + 4.3, z: rect.z - rect.nz * (rect.d / 2 + 0.16), w: rect.w * 0.85, h: 0.22, d: 0.25, rot: b.rot, c });
      if (rng() < 0.35 && b.hgt - b.sink > 14) signs.push({ x: rect.x - rect.nx * (rect.d / 2 + 0.55) + rect.ux * R(-rect.w * 0.3, rect.w * 0.3), y: b.y + b.sink + R(7, Math.min(b.hgt - b.sink - 5, 16)),
        z: rect.z - rect.nz * (rect.d / 2 + 0.55) + rect.uz * R(-rect.w * 0.3, rect.w * 0.3), rot: Math.atan2(-rect.nx, -rect.nz), word: RI(0, WORDS.length - 1), c });
    };
    function tower(r, Hh, style) {
      const hex = style === 0 ? pick(COL.glass) : pick(COL.office);
      let w = r.w, d = r.d;
      const b0 = addB(r.x, r.z, r.ux, r.uz, w, d, Hh * R(0.56, 0.72), style, hex);
      let top = b0; const tiers = RI(1, 2);
      for (let k = 0; k < tiers; k++) { const s = R(0.62, 0.84); w *= s; d *= s; top = addB(r.x, r.z, r.ux, r.uz, w, d, (Hh * 0.35 / tiers) * R(0.85, 1.15), style, hex, top); }
      if (Hh > 105 && rng() < 0.75) antennas.push({ x: r.x, z: r.z, y: top.y + top.hgt, h: R(12, 28) });
    }
    blocks.forEach((bk) => {
      if (!bk.inner) return;
      const t = bk.type;
      if (t === "riverpark") { for (let k = 0; k < 10; k++) { const p = [R(-40, 40), R(-40, 40)], x = bk.c[0] + p[0], z = bk.c[1] + p[1]; if (NB.inPoly(bk.curb, x, z) && riverDist(x, z)[0] > RIVER_HALF + 10) trees.push({ x, z, s: R(0.8, 1.3), kind: rng() < 0.5 ? 1 : 0 }); } return; }
      if (t === "park") { for (let k = 0; k < 16; k++) { const x = bk.c[0] + R(-45, 45), z = bk.c[1] + R(-45, 45); if (NB.inPoly(bk.inner, x, z) && !ramps.some((r) => Math.hypot(r.x - x, r.z - z) < 12)) (rng() < 0.6 ? palms : trees).push({ x, z, h: R(8, 13), rot: R(0, 6.28), lean: R(0.4, 1.4), s: R(0.8, 1.2), kind: 0 }); } return; }
      if (t === "plaza") { for (let k = 0; k < 10; k++) { const x = bk.c[0] + R(-30, 30), z = bk.c[1] + R(-30, 30); if (NB.inPoly(bk.inner, x, z) && !inHole(x, z) && !(bk.garage && Math.hypot(x - bk.garage.mx, z - bk.garage.mz) < 8)) palms.push({ x, z, h: R(9, 13), rot: R(0, 6.28), lean: R(0.2, 0.8) }); } return; }
      if (t === "parking") {
        const r = inscribed(bk, 60, 60); if (!r) return;
        for (let row = -1; row <= 1; row++) for (let k = -6; k <= 6; k++) { if (rng() < 0.5) continue; const a = k * 3, c = row * 12;
          if (Math.abs(a) > r.w / 2 - 2 || Math.abs(c) > r.d / 2 - 3) continue;
          parked.push({ x: r.x + r.ux * a + r.nx * c, z: r.z + r.uz * a + r.nz * c, h: Math.atan2(r.nx, r.nz) + (row > 0 ? Math.PI : 0) }); }
        return;
      }
      if (t === "hotel") {
        for (const r of frontage(bk, { wMin: 18, wMax: 30, dMin: 16, dMax: 26 })) {
          const b = addB(r.x, r.z, r.ux, r.uz, r.w, r.d, R(22, 50), 2, pick(COL.deco));
          const nc = pick(NEONC), top = b.y + b.hgt + 0.18, hw = r.w / 2, hd = r.d / 2;
          for (const [a, c, ww, dd] of [[0, -hd, r.w, 0.3], [0, hd, r.w, 0.3], [-hw, 0, 0.3, r.d], [hw, 0, 0.3, r.d]])
            neon.push({ x: r.x + r.ux * a + r.nx * c, y: top, z: r.z + r.uz * a + r.nz * c, w: ww, h: 0.32, d: dd, rot: b.rot, c: nc });
          streetNeon(b, r);
          if (rng() < 0.7) signs.push({ x: r.x - r.nx * (hd + 0.55), y: b.y + b.sink + R(9, Math.min(b.hgt - b.sink - 7, 17)), z: r.z - r.nz * (hd + 0.55), rot: Math.atan2(-r.nx, -r.nz), word: RI(0, 5), c: nc });
        }
        return;
      }
      if (bk.dd < 230) {                                         // downtown
        const r = inscribed(bk, 46, 44);
        if (r) tower(r, clamp(110 + (230 - bk.dd) * 0.45 + R(-25, 60), 70, 230), rng() < 0.62 ? 0 : 1);
        for (const f of frontage(bk, { wMin: 12, wMax: 22, dMin: 10, dMax: 16 })) {
          if (r && obbHit(f, { x: r.x, z: r.z, h: Math.atan2(r.nx, r.nz), hl: r.d / 2 + 1, hw: r.w / 2 + 1 })) continue;
          const b = addB(f.x, f.z, f.ux, f.uz, f.w, f.d, R(14, 34), rng() < 0.5 ? 1 : 3, rng() < 0.5 ? pick(COL.office) : pick(COL.resi)); if (rng() < 0.45) streetNeon(b, f);
        }
        return;
      }
      const mid = bk.dd < 470, placed = [];
      for (const f of frontage(bk, mid ? { wMin: 14, wMax: 28, dMin: 12, dMax: 24 } : { wMin: 10, wMax: 20, dMin: 9, dMax: 16 })) {
        placed.push({ x: f.x, z: f.z, h: Math.atan2(f.nx, f.nz), hl: f.d / 2 + 1.5, hw: f.w / 2 + 1.5 });
        const st = mid ? (rng() < 0.3 ? 0 : rng() < 0.6 ? 1 : 3) : (rng() < 0.55 ? 2 : 3);
        const h = mid ? R(14, 52) : R(6, 20);
        if (mid && h > 44 && rng() < 0.5) { tower({ x: f.x, z: f.z, ux: f.ux, uz: f.uz, w: f.w, d: f.d }, h * 1.4, st === 3 ? 1 : st); continue; }
        const b = addB(f.x, f.z, f.ux, f.uz, f.w, f.d, h, st, st === 0 ? pick(COL.glass) : st === 1 ? pick(COL.office) : st === 2 ? pick(COL.deco) : pick(COL.resi));
        if (rng() < 0.35) streetNeon(b, f);
      }
      // fill the inside of big blocks: back-lot houses on a loose grid, trees in the gaps
      if (bk.area > 2400) {
        const P = bk.inner; let best = 0, bl = 0; P.forEach((p, k) => { const q = P[(k + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > bl) { bl = L; best = k; } });
        const p0 = P[best], q0 = P[(best + 1) % P.length], ux = (q0[0] - p0[0]) / bl, uz = (q0[1] - p0[1]) / bl, nx = -uz, nz = ux;
        const sp = mid ? 24 : 18, ext = Math.sqrt(bk.area) * 0.9;
        for (let a = -ext; a <= ext; a += sp) for (let c = -ext; c <= ext; c += sp) {
          const x = bk.c[0] + ux * (a + R(-2, 2)) + nx * (c + R(-2, 2)), z = bk.c[1] + uz * (a + R(-2, 2)) + nz * (c + R(-2, 2));
          const w = mid ? R(12, 18) : R(8, 12), d = mid ? R(12, 18) : R(9, 13), box = { x, z, h: Math.atan2(nx, nz), hl: d / 2 + 1, hw: w / 2 + 1 };
          const cs = [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]].map(([p, q]) => [x + ux * p + nx * q, z + uz * p + nz * q]);
          if (!cs.every((q) => NB.inPoly(P, q[0], q[1])) || placed.some((q) => obbHit(q, box))) { if (NB.inPoly(P, x, z) && !placed.some((q) => obbHit(q, { x, z, h: 0, hl: 2, hw: 2 })) && rng() < 0.5) trees.push({ x, z, s: R(0.7, 1.15), kind: rng() < 0.6 ? 0 : 1 }); continue; }
          placed.push(box);
          const st = mid ? (rng() < 0.5 ? 1 : 3) : rng() < 0.6 ? 3 : 2;
          addB(x, z, ux, uz, w, d, mid ? R(12, 30) : R(5, 10), st, st === 2 ? pick(COL.deco) : st === 1 ? pick(COL.office) : pick(COL.resi));
        }
      }
    });
    // palms along Ocean Drive (the coast boulevard) and the beach
    liveEdges.filter((e) => e.boundary && beyondCoast((nodes[e.a].x + nodes[e.b].x) / 2, (nodes[e.a].z + nodes[e.b].z) / 2) > -30).forEach((e) => {
      const A = nodes[e.a], nx = e.uz, nz = -e.ux;   // side toward the sea
      for (let s = 12; s < e.len - 8; s += 15) { const side = beyondCoast(A.x + e.ux * s + nx * 10, A.z + e.uz * s + nz * 10) > beyondCoast(A.x + e.ux * s, A.z + e.uz * s) ? 1 : -1;
        palms.push({ x: A.x + e.ux * s + nx * side * (e.half + 2.4), z: A.z + e.uz * s + nz * side * (e.half + 2.4), h: R(10, 14), rot: R(0, 6.28), lean: R(0.2, 1.2) }); }
    });
    // off-road: trees on the hills outside the city
    for (let k = 0; k < 900; k++) { const x = R(GX0 + 20, 1000), z = R(GZ0 + 20, GZ0 + GNZ * GS - 20); if (inCity(x, z) || polyDist(x, z) < 25 || beyondCoast(x, z) > -40 || riverDist(x, z)[0] < RIVER_HALF + 14) continue; trees.push({ x, z, s: R(0.8, 1.5), kind: rng() < 0.7 ? 1 : 0 }); }
    // beach umbrellas + lifeguard towers
    const umbrellas = [], guards = [];
    for (let k = 0; k < 90; k++) { const z = R(-150, 1100), x0 = ARC_C[0] + Math.sqrt(Math.max(0, ARC_R * ARC_R - (z - ARC_C[1]) ** 2)); const x = x0 + R(18, 62); if (Math.abs(z - pier.z) < 12) continue; umbrellas.push({ x, z, c: pick(["#ff5f8f", "#39c6ff", "#ffe066", "#7dff9a", "#ffffff", "#ff9b54"]) }); }
    for (let z = -100; z < 1100; z += 150) { const x0 = ARC_C[0] + Math.sqrt(Math.max(0, ARC_R * ARC_R - (z - ARC_C[1]) ** 2)); if (Math.abs(z - pier.z) < 20) continue; guards.push({ x: x0 + 52, z, c: pick(["#ff8fb1", "#7fe0d0", "#ffd36b", "#9fb8ff", "#ff9d6b"]) }); }
    // nothing solid grows in a jump's run-up or landing strip
    const inRunway = (x, z) => ramps.some((r) => { if (!r.run) return false; const dx = x - r.x, dz = z - r.z, a = dx * r.ux + dz * r.uz; return a > -r.L / 2 - 30 && a < r.L / 2 + r.run && Math.abs(dx * -r.uz + dz * r.ux) < r.w / 2 + 3; });
    const onSpan = (x, z) => spans.some(([ax, az, bx, bz]) => NB.segDist(x, z, ax, az, bx, bz)[0] < 8);
    for (const arr of [palms, trees, guards]) { const keep = arr.filter((p) => !inRunway(p.x, p.z) && !onSpan(p.x, p.z)); arr.length = 0; arr.push(...keep); }
    guards.forEach((g) => addCol(g.x, g.z, 0, 2.1, 2.1, g.y = terrainAt(g.x, g.z)[0], g.y + 5.5, "prop"));
    palms.forEach((p) => { p.y = terrainAt(p.x, p.z)[0] + (blockAt(p.x, p.z) ? CURB_H : 0); addCol(p.x, p.z, 0, 0.3, 0.3, p.y - 1, p.y + 12, "palm"); });
    trees.forEach((t) => { t.y = terrainAt(t.x, t.z)[0] + (blockAt(t.x, t.z) ? CURB_H : 0); addCol(t.x, t.z, 0, 0.35 * t.s, 0.35 * t.s, t.y - 1, t.y + 8 * t.s, "tree"); });
    W.bld = bld; W.neon = neon; W.signs = signs; W.antennas = antennas; W.palms = palms; W.trees = trees; W.parked = parked; W.umbrellas = umbrellas; W.guards = guards;

    // ================================================================ streetlights (knockable) + signals
    const lamps = [];
    liveEdges.forEach((e) => {
      const A = nodes[e.a], rx = -e.uz, rz = e.ux;          // right-hand side of a -> b
      const s0 = e.set[0] + 6, s1 = e.len - e.set[1] - 6;
      for (let s = s0, k = 0; s <= s1; s += 27, k++) for (const side of [1, -1]) {
        if ((k + (side > 0 ? 0 : 1)) % 2) continue;
        const off = e.half + (e.bridge ? 0.4 : 0.9), x = A.x + e.ux * s + rx * off * side, z = A.z + e.uz * s + rz * off * side;
        const y = e.bridge ? e.yAt(s / e.len) - ROAD_Y : terrainAt(x, z)[0] + (e.bridge ? 0 : CURB_H);
        lamps.push({ x, z, y, rot: Math.atan2(-rz * side, rx * side), kind: 0, fall: 0, fx: 0, fz: 0 });
      }
    });
    const signals = [];
    nodes.forEach((n, ni) => { if (!n.phases) return;
      n.inc.forEach((q) => { const e = q.e, sg = q.sgn, dx = e.ux * sg, dz = e.uz * sg; // away from node
        const inx = -dx, inz = -dz, rx = -inz, rz = inx;   // right of a car arriving at this node
        const off = e.half + 1.0, s = n.set + 1.2;
        const x = n.x + dx * s + rx * off, z = n.z + dz * s + rz * off;
        signals.push({ x, z, y: terrainAt(x, z)[0] + CURB_H, node: ni, edge: e.id, rot: Math.atan2(dx, dz), kind: 1, fall: 0, fx: 0, fz: 0 }); }); });
    W.lamps = lamps; W.signals = signals; W.knockables = lamps.concat(signals);

    // ================================================================ ground query (what's under a wheel)
    const bridgesE = liveEdges.filter((e) => e.bridge);
    W.bridges = bridgesE;
    function deckAt(e, x, z) { const A = nodes[e.a], dx = x - A.x, dz = z - A.z, s = dx * e.ux + dz * e.uz; if (s < -2 || s > e.len + 2) return null; const l = Math.abs(dx * -e.uz + dz * e.ux); if (l > e.half + 0.6) return null; return e.yAt(clamp(s / e.len, 0, 1)); }
    const Q = { y: 0, nx: 0, ny: 1, nz: 0, mat: 0, grip: 1, under: false };
    W.groundAt = function (x, z, yHint = 1e9, tol = 1.3) {
      let best = -1e9, nx = 0, ny = 1, nz = 0, mat = MAT.grass, under = false;
      const lim = yHint + tol;
      if (!inHole(x, z)) {
        const [ty, dx, dz] = terrainAt(x, z);
        let y = ty, m = beyondCoast(x, z) > 0 ? MAT.sand : ty > 14 ? MAT.dirt : MAT.grass;
        const bk = blockAt(x, z);
        if (bk) { y = ty + CURB_H; m = bk.type === "park" ? MAT.grass : MAT.concrete; }
        else { const [rd, e] = roadDist(x, z); if (rd < 0.4 && e && !e.bridge) { y = ty + ROAD_Y; m = MAT.asphalt; } else if (rd < 0.4) { /* bridge ends */ } else { const nd = nodes.length && W.nodeNear(x, z); if (nd) { y = ty + ROAD_Y; m = MAT.asphalt; } } }
        if (y <= lim) { best = y; mat = m; const l = Math.hypot(dx, 1, dz); nx = -dx / l; ny = 1 / l; nz = -dz / l; }
      }
      for (const e of bridgesE) { const y = deckAt(e, x, z); if (y !== null && y <= lim && y > best) { best = y; mat = MAT.steel;
        const A = nodes[e.a], sp = (x - A.x) * e.ux + (z - A.z) * e.uz, gr = e.yAt(clamp((sp + 0.5) / e.len, 0, 1)) - e.yAt(clamp((sp - 0.5) / e.len, 0, 1)), l = Math.hypot(gr, 1);
        nx = -e.ux * gr / l; ny = 1 / l; nz = -e.uz * gr / l; } }
      for (const r of ramps) { const y = rampAt(r, x, z); if (y !== null && y <= lim && y > best) { best = y; mat = r.pierRamp ? MAT.wood : MAT.steel; const s = r.h / r.L, l = Math.hypot(s, 1); nx = -r.ux * s / l; ny = 1 / l; nz = -r.uz * s / l; } }
      { const dx = x - pier.x0, dz = z - pier.z; if (dx > 10 && dx < pier.L && Math.abs(dz) < pier.w / 2 && pier.y <= lim && pier.y > best) { best = pier.y; mat = MAT.wood; nx = 0; ny = 1; nz = 0; } }
      for (const g of garages) {
        const [u, v] = gLocal(g, x, z);
        // floor runs 2 m past the walls: a query from inside must never fall back to the street above
        if (Math.abs(u) > g.W / 2 + 2 || v < -2 || v > g.D + 2) continue;
        if (Math.abs(u - g.rampU) < g.rampW / 2 && v < g.LR) { const y = rampY(g, v); if (y <= lim && y > best) { best = y; mat = MAT.concrete; const s = (g.y0 - g.floor) / g.LR, l = Math.hypot(s, 1); nx = g.nx * s / l; ny = 1 / l; nz = g.nz * s / l; under = v > g.openV; } }
        if (g.floor <= lim && g.floor > best) { best = g.floor; mat = MAT.concrete; nx = 0; ny = 1; nz = 0; under = true; }
      }
      if (best === -1e9) { const [ty] = terrainAt(x, z); best = ty; }
      Q.y = best; Q.nx = nx; Q.ny = ny; Q.nz = nz; Q.mat = mat; Q.grip = GRIP[mat]; Q.under = under;
      return Q;
    };
    W.nodeNear = (x, z) => { for (const ei of edgesNear(x, z)) { const e = edges[ei]; for (const ni of [e.a, e.b]) { const n = nodes[ni]; if ((n.x - x) ** 2 + (n.z - z) ** 2 < (n.set + 1) ** 2) return n; } } return null; };
    W.waterAt = (x, z) => (terrainAt(x, z)[0] < WATER_Y ? WATER_Y : null);
    W.garageAt = (x, z, y) => { for (const g of garages) { const [u, v] = gLocal(g, x, z); if (Math.abs(u) < g.W / 2 && v > 0 && v < g.D && y < g.y0 - 1.5) return g; } return null; };

    // ================================================================ garage + bridge + pier colliders
    garages.forEach((g) => {
      const hd = Math.atan2(g.nx, g.nz), yA = g.floor - 1, yB = g.ceil;
      const wall = (u, v, lu, lv) => { const [x, z] = gWorld(g, u, v); addCol(x, z, hd, lv / 2, lu / 2, yA, yB, "wall"); };
      wall(0, g.D + 0.3, g.W + 1, 0.6); wall(-g.W / 2 - 0.3, g.D / 2, 0.6, g.D); wall(g.W / 2 + 0.3, g.D / 2, 0.6, g.D);
      // front wall below the street, except the ramp mouth
      const r0 = g.rampU - g.rampW / 2, r1 = g.rampU + g.rampW / 2;
      wall((-g.W / 2 + r0) / 2, -0.3, r0 + g.W / 2, 0.6); wall((r1 + g.W / 2) / 2, -0.3, g.W / 2 - r1, 0.6);
      // ramp side walls (from the ramp surface up); the inner one ends 1 m before the floor, like a real ramp
      const rampWall = (u, v0, v1) => { const [x, z] = gWorld(g, u, (v0 + v1) / 2); addCol(x, z, hd, (v1 - v0) / 2, 0.25, g.floor - 1, g.y0 + 1.1, "wall"); };
      rampWall(r1 + 0.25, 0, g.LR - 1); rampWall(r0 - 0.25, 0, g.LR);
      g.pillars = [];
      for (let u = -g.W / 2 + 12; u < g.W / 2 - 3; u += 8.5) for (let v = 7; v < g.D - 3; v += 8.2) {
        if (Math.abs(u - g.rampU) < g.rampW / 2 + 2.5) continue;
        const [x, z] = gWorld(g, u, v); g.pillars.push([x, z]); addCol(x, z, hd, 0.35, 0.35, yA, yB, "pillar");
      }
    });
    bridgesE.forEach((e) => {
      const A = nodes[e.a], hd = Math.atan2(e.ux, e.uz), rx = -e.uz, rz = e.ux, n = Math.ceil(e.len / 6);
      for (let k = 0; k < n; k++) { const t0 = k / n, t1 = (k + 1) / n, sm = (t0 + t1) / 2 * e.len, y = e.yAt((t0 + t1) / 2);
        for (const side of [1, -1]) addCol(A.x + e.ux * sm + rx * (e.half + 0.3) * side, A.z + e.uz * sm + rz * (e.half + 0.3) * side, hd, e.len / n / 2 + 0.05, 0.25, y - 1, y + 1.05, "rail"); }
    });
    { const hd = Math.PI / 2; for (const side of [1, -1]) addCol(pier.x0 + 10 + (pier.L - 12) / 2, pier.z + side * (pier.w / 2 + 0.2), hd, (pier.L - 12) / 2, 0.2, pier.y - 1, pier.y + 1.1, "rail"); }
    const CG = 32, cgrid = new Map();
    colliders.forEach((c, k) => { const r = Math.max(c.hl, c.hw) * 1.42;
      for (let gx = Math.floor((c.x - r) / CG); gx <= Math.floor((c.x + r) / CG); gx++) for (let gz = Math.floor((c.z - r) / CG); gz <= Math.floor((c.z + r) / CG); gz++) {
        const key = gx * 7919 + gz; if (!cgrid.has(key)) cgrid.set(key, []); cgrid.get(key).push(k); } });
    W.collidersNear = (x, z) => { const out = new Set(); for (let gx = Math.floor((x - 6) / CG); gx <= Math.floor((x + 6) / CG); gx++) for (let gz = Math.floor((z - 6) / CG); gz <= Math.floor((z + 6) / CG); gz++) { const l = cgrid.get(gx * 7919 + gz); if (l) for (const k of l) out.add(k); } return out; };
    W.clearLine = (x0, z0, x1, z1, y) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 4);
      for (let s = 1; s < n; s++) { const x = lerp(x0, x1, s / n), z = lerp(z0, z1, s / n);
        for (const k of W.collidersNear(x, z)) { const c = colliders[k]; if (c.kind !== "building" || y < c.y0 || y > c.y1) continue; const dx = x - c.x, dz = z - c.z;
          if (Math.abs(dx * Math.sin(c.h) + dz * Math.cos(c.h)) < c.hl + 1 && Math.abs(dx * Math.cos(c.h) - dz * Math.sin(c.h)) < c.hw + 1) return false; } }
      return true; };

    // ================================================================ lanes (traffic + AI)
    // position on edge e travelling in direction dir (+1: a->b) at distance s from the start of travel, lane offset off (to the right)
    W.lanePos = (e, dir, s, off) => {
      const A = nodes[e.a], t = dir > 0 ? s / e.len : 1 - s / e.len, dx = e.ux * dir, dz = e.uz * dir;
      const x = A.x + e.ux * e.len * t - dz * off, z = A.z + e.uz * e.len * t + dx * off;
      return [x, e.yAt(clamp(t, 0, 1)), z, Math.atan2(dx, dz)];
    };
    W.nearestNode = (x, z) => { let b = -1, bd = 1e18; nodes.forEach((n, i) => { if (!n.live.length) return; const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
    W.astar = (src, dst) => {
      const g = new Float64Array(nodes.length).fill(1e18), prev = new Int32Array(nodes.length).fill(-1), open = [src]; g[src] = 0;
      const h = (i) => Math.hypot(nodes[i].x - nodes[dst].x, nodes[i].z - nodes[dst].z), inOpen = new Uint8Array(nodes.length); inOpen[src] = 1;
      for (let it = 0; it < 4000 && open.length; it++) {
        let bi = 0; for (let k = 1; k < open.length; k++) if (g[open[k]] + h(open[k]) < g[open[bi]] + h(open[bi])) bi = k;
        const u = open.splice(bi, 1)[0]; inOpen[u] = 0; if (u === dst) break;
        for (const ei of nodes[u].live) { const e = edges[ei], v = e.a === u ? e.b : e.a, nd = g[u] + e.len; if (nd < g[v]) { g[v] = nd; prev[v] = u; if (!inOpen[v]) { open.push(v); inOpen[v] = 1; } } }
      }
      const path = [dst]; let v = dst; while (v !== src && prev[v] >= 0) { v = prev[v]; path.push(v); } return path.reverse();
    };

    // ================================================================ lightmap: top-down night light (streetlights, neon, garage mouths)
    const LM = 2048, LX0 = GX0, LZ0 = GZ0, LW = GNX * GS, LH = GNZ * GS;
    const lmCanvas = document.createElement("canvas"); lmCanvas.width = LM; lmCanvas.height = LM; const lx = lmCanvas.getContext("2d");
    lx.fillStyle = "#000"; lx.fillRect(0, 0, LM, LM);
    const toLM = (x, z) => [((x - LX0) / LW) * LM, ((z - LZ0) / LH) * LM];
    const splat = (x, z, r, col, a) => { const [px, pz] = toLM(x, z), pr = (r / LW) * LM; const g = lx.createRadialGradient(px, pz, 0, px, pz, pr); g.addColorStop(0, col.replace("A", a)); g.addColorStop(1, col.replace("A", 0)); lx.fillStyle = g; lx.beginPath(); lx.arc(px, pz, pr, 0, 7); lx.fill(); };
    lx.globalCompositeOperation = "lighter";
    lamps.forEach((l) => { l.hx = l.x - Math.cos(l.rot) * 2.6; l.hz = l.z + Math.sin(l.rot) * 2.6; splat(l.hx, l.hz, 11, "rgba(255,190,120,A)", 0.85); });
    neon.forEach((n) => splat(n.x, n.z, 7, "rgba(255,120,200,A)", 0.25));
    const lmTex = new T.CanvasTexture(lmCanvas); lmTex.colorSpace = T.NoColorSpace; lmTex.flipY = false;
    W.lightmap = { tex: lmTex, x0: LX0, z0: LZ0, w: LW, h: LH };
    W.darkenLamp = (l) => { lx.globalCompositeOperation = "destination-out"; splat(l.hx, l.hz, 12, "rgba(0,0,0,A)", 0.9); lx.globalCompositeOperation = "lighter"; lmTex.needsUpdate = true; };

    // ================================================================ minimap image (1 px = 1 m)
    W.minimap = () => {
      const MX0 = -120, MZ0 = -120, MW = 1300, MH = 1200, c = document.createElement("canvas"); c.width = MW; c.height = MH; const x = c.getContext("2d");
      const img = x.createImageData(MW, MH);
      for (let j = 0; j < MH; j += 1) for (let i = 0; i < MW; i += 1) { const wx = MX0 + i, wz = MZ0 + j, h = terrainAt(wx, wz)[0], o = (j * MW + i) * 4;
        let col = h < WATER_Y ? [31, 63, 85] : beyondCoast(wx, wz) > 0 ? [200, 180, 138] : [52 + h * 2, 74 + h * 1.5, 50]; img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255; }
      x.putImageData(img, 0, 0);
      blocks.forEach((b) => { if (b.type === "riverpark") return; x.fillStyle = b.type === "park" ? "#3f6b36" : b.type === "plaza" ? "#5a5650" : "#41454d"; x.beginPath(); b.curb.forEach((p, k) => (k ? x.lineTo(p[0] - MX0, p[1] - MZ0) : x.moveTo(p[0] - MX0, p[1] - MZ0))); x.fill(); });
      x.lineCap = "round";
      liveEdges.forEach((e) => { const A = nodes[e.a], B = nodes[e.b]; x.strokeStyle = e.bridge ? "#d8dde6" : "#9aa0aa"; x.lineWidth = e.w; x.beginPath(); x.moveTo(A.x - MX0, A.z - MZ0); x.lineTo(B.x - MX0, B.z - MZ0); x.stroke(); });
      x.strokeStyle = "#9aa0aa"; x.lineWidth = pier.w; x.beginPath(); x.moveTo(pier.x0 - MX0, pier.z - MZ0); x.lineTo(pier.x0 + pier.L - MX0, pier.z - MZ0); x.stroke();
      garages.forEach((g) => { x.fillStyle = "#2f7df6"; x.fillRect(g.mx - MX0 - 9, g.mz - MZ0 - 9, 18, 18); x.fillStyle = "#fff"; x.font = "bold 16px Arial"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("P", g.mx - MX0, g.mz - MZ0 + 1); });
      return { canvas: c, x0: MX0, z0: MZ0 };
    };

    W.bounds = { x0: GX0 + 10, x1: GX0 + GNX * GS - 10, z0: GZ0 + 10, z1: GZ0 + GNZ * GS - 10 };
    W.grid = { data: grid, x0: GX0, z0: GZ0, s: GS, nx: GNX, nz: GNZ };
    W.gLocal = gLocal; W.gWorld = gWorld; W.rampY = rampY; W.rampAt = rampAt; W.deckAt = deckAt; W.beyondCoast = beyondCoast; W.inHole = inHole; W.CURB_H = CURB_H; W.ROAD_Y = ROAD_Y;
    W.stats = { nodes: nodes.filter((n) => n.live.length).length, edges: liveEdges.length, blocks: blocks.length, buildings: bld.length, bridges: bridgesE.length, garages: garages.length, lamps: lamps.length, signals: signals.length, palms: palms.length, trees: trees.length };
    NB.buildWorldMeshes(W, scene, { rng, R, RI, pick, NEONC });
    return W;
  };
})();
