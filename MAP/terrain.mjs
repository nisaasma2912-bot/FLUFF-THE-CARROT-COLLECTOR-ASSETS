// Nature & Forest — procedural woodland terrain.
//
// The second kit onto the shared core, and the one that proves the point: a
// forest chunk and a reef chunk are entirely different programs above the core
// block, and they still join edge to edge without a crack, because both taper to
// the same baseHeight() at their boundary.
//
// This kit's own character is hillocks, a stream bed that cuts down to water,
// scattered boulder fields, sunlit glades opening in the forest floor, and a
// soil/grass/meadow/rock banding driven by slope and relief rather than by depth.
// The kit has no grid module, so there is no terracing here and no snapping:
// woodland ground is organic all the way down.
//
// As an ISLAND the ground MESH is this module's own and not the core's (see THE
// ISLAND below): the core keeps or drops whole quads, so its rim came out as a
// barcode of one-cell fins. Every height and every query still comes from the
// core, so nothing about the join contract, the pads or heightAt() changes.
//
// Everything inside the core block is shared and must not be edited here: it is
// vendored by tools/terrain-sync.mjs and hash-checked by bin/terrain-check.mjs.

import * as THREE from 'three';

/* === TERRAIN CORE v1 === (canonical copy; tools/terrain-sync.mjs vendors this
 * block verbatim into every kit's terrain module, and bin/terrain-check.mjs
 * refuses a build where any copy has drifted.)
 *
 * WHY A SHARED CORE AT ALL.
 *
 * A terrain generator per kit is easy. Terrain generators that JOIN are not,
 * and the joining cannot be bolted on later: it is a property of how every
 * generator computes its heights, so it has to be true of the first one.
 *
 * The contract is three fixed numbers and one rule.
 *
 *   CHUNK = 64 m.  One chunk is one square of world. 64 divides evenly by every
 *     kit module in the catalogue (4 m for NYC / Space Base / Retro Cars /
 *     Little Tokyo / Steampunk Farm / Coral Reef, 2 m for Medieval, 1 m for the
 *     farm kits), so a grid kit's floor tiles land exactly on chunk edges
 *     instead of half a tile over the seam. It is also about one kit diorama
 *     wide, which is what COMPOSE.md already asks for.
 *
 *   SKIRT = 4 m.  The band inside each edge where a kit's own character has to
 *     fade out. At the boundary itself the kit contributes exactly nothing.
 *
 *   res in {1, 2, 4} m.  Vertex pitch. Two chunks may only be joined at equal
 *     res: differing pitch means differing vertex counts along the seam, and no
 *     height rule can close that gap. The check tool tests every res and the
 *     assembler refuses a mismatch rather than emitting a crack.
 *
 * THE RULE: every generator's height is `baseHeight(worldX, worldZ, seed)` plus
 * its own displacement multiplied by a weight that is 0 on the boundary. So two
 * chunks from two different kits, placed side by side, agree vertex for vertex
 * along the seam, because both are evaluating the SAME pure function at the
 * same world coordinates. There is no registry, no neighbour handshake and no
 * runtime negotiation: joinability is a consequence of arithmetic.
 *
 * A consequence worth knowing: baseHeight already says where ocean is and where
 * land is, so a reef chunk is only placeable where the base is below zero. The
 * shared field sorts underwater kits from land kits instead of needing a rule.
 *
 * NO THREE.JS IN HERE. The core is pure arithmetic over plain arrays, so it can
 * be imported and diffed by a node test with no renderer, and so the kit module
 * above it owns every three.js decision. It also uses only +, -, *, /, floor
 * and sqrt: no sin, cos or pow, whose last bits are implementation-defined and
 * would let node and the browser disagree about a seam.
 */

export const TERRAIN_CORE_VERSION = 1;
export const CHUNK = 64;         // metres, square
export const SKIRT = 4;          // metres, taper band at each edge
/* Vertex pitches, finest first. 0.5 m exists for a SMALL block: a 64 m chunk at
 * half-metre pitch is the same 32k triangles a 256 m block spends at 2 m, so the
 * detail a buyer can have is a budget they spend on either size or sharpness. */
export const RESOLUTIONS = [0.5, 1, 2, 4];

/* ------------------------------------------------------------------ math */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** Integer hash -> [0,1). Math.imul keeps this exact in 32-bit across engines. */
function hash2(ix, iz, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise, smoothstep-interpolated. Pure function of world position. */
function vnoise(x, z, seed) {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const fx = smooth(x - x0), fz = smooth(z - z0);
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

/** Fractal sum of value noise, SPREAD to fill [0,1].
 *
 *  The spread is not cosmetic. A plain octave sum piles up around its own mean —
 *  measured here, 3 octaves put 90% of all values between 0.27 and 0.73 — so
 *  every threshold written against it means something far narrower than it
 *  looks, and a feature gated at "> 0.62" fires nearly everywhere instead of on
 *  the crests. That produced a first reef whose outcrops, cracks and channels
 *  all came out as one flat blanket 2 m above the seabed.
 *
 *  Summing octaves of independent noise shrinks the deviation by
 *  sqrt(sum of amp^2) / sum of amp, so dividing it back out gives the same
 *  spread at any octave count and lets callers treat 0.5 as the true middle. */
function fbm(x, z, seed, octaves = 3) {
  let sum = 0, amp = 1, norm = 0, sq = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += vnoise(x * f, z * f, (seed | 0) + i * 7919) * amp;
    norm += amp;
    sq += amp * amp;
    amp *= 0.5;
    f *= 2;
  }
  const gain = 1.3 * norm / Math.sqrt(sq);   // 1.3 puts one octave's p05/p95 on 0.05/0.95
  return clamp((sum / norm - 0.5) * gain + 0.5, 0, 1);
}

/** Value noise WITH its analytic derivative: [n, dn/dx, dn/dz].
 *
 *  Needed by erode(). The smoothstep weights are polynomials, so their
 *  derivatives are exact and cheap — no finite differences, which would be both
 *  slower and only approximately right at the lattice lines. */
function vnoiseD(x, z, seed) {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const tx = x - x0, tz = z - z0;
  const ux = smooth(tx), uz = smooth(tz);
  const dux = 6 * tx * (1 - tx), duz = 6 * tz * (1 - tz);   // d/dt of 3t^2-2t^3
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  const k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return [a + k1 * ux + k2 * uz + k3 * ux * uz,
          dux * (k1 + k3 * uz),
          duz * (k2 + k3 * ux)];
}

/** EROSION-SHAPED noise: fbm whose octaves are damped by the slope accumulated
 *  so far, so detail dies on steep faces and survives in the flats.
 *
 *  Real hydraulic erosion is a grid simulation, and a grid simulation cannot be
 *  a pure function of (x, z) — which every height in this core has to be, or
 *  heightAt() stops working at arbitrary points and the join contract loses the
 *  one property it rests on. This is the standard analytic stand-in: dividing
 *  each octave by 1 + |accumulated gradient|^2 carves smooth valleys and leaves
 *  sharp crests, which is what erosion looks like from a distance and is free.
 *
 *  The paper that prompted it (arXiv:2608.05248) lists erosion beside peaks,
 *  dunes and terraces as a geomorphic operator over noise, which is exactly the
 *  shape this takes. */
export function erode(x, z, seed, octaves = 5) {
  let sum = 0, amp = 1, norm = 0, f = 1, dx = 0, dz = 0;
  for (let i = 0; i < octaves; i++) {
    const [n, nx, nz] = vnoiseD(x * f, z * f, (seed | 0) + i * 6151);
    dx += nx * f;
    dz += nz * f;
    sum += (amp * n) / (1 + 0.7 * (dx * dx + dz * dz));
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  /* SPREAD, for the same reason fbm is spread: the damping drags everything
   * down, so raw output sits around 0.33 with 90% of it between 0.15 and 0.54.
   * A caller writing "> 0.6 is a ridge" against that would be describing the top
   * 2% of the terrain rather than its crests. Measured across 3 to 6 octaves the
   * centre moves 0.357 to 0.324 and the gain 2.11 to 2.35, so one pair of
   * constants is honest across the useful range. */
  return clamp((sum / norm - 0.335) * 2.25 + 0.5, 0, 1);
}

/** Ridged noise: the |1 - 2n| fold that turns smooth hills into crests and
 *  gullies. Kits use it for rock formations and channel walls. */
function ridge(x, z, seed, octaves = 3) {
  const n = fbm(x, z, seed, octaves);
  const r = 1 - Math.abs(1 - 2 * n);
  return r * r;
}

/* ------------------------------------------------------- the shared field */

/** THE contract. Elevation of the world at (x, z) in metres, relative to sea
 *  level at y = 0. Every kit's terrain equals this exactly on its boundary.
 *
 *  Two scales only, deliberately: continent-scale masses that decide land from
 *  ocean, plus broad relief so a seam is never a dead-flat line. Everything
 *  finer is the kit's job, and the kit's job stops at the skirt.
 *
 *  Amplitudes are chosen so a chunk-sized window spans a workable 8-14 m of
 *  relief: enough that a seam is never a dead-flat line, little enough that a
 *  kit's own features are still the thing you look at. */
export function baseHeight(x, z, seed = 1) {
  const continent = fbm(x / 380, z / 380, seed, 4);
  const relief = fbm(x / 88, z / 88, (seed | 0) + 7717, 3);
  return (continent - 0.5) * 46 + (relief - 0.5) * 7;
}

/* ============================================================== RIVERS ==
 *
 * A river is a PROGRAM, not a blue stripe.
 *
 * The first stream here was a noise contour: wherever a warped fbm crossed 0.5,
 * cut a groove and paint it blue. That has two defects you cannot patch. It runs
 * uphill as happily as down, because a contour of noise knows nothing about
 * elevation; and its "water" was a colour on the sloping faceted bed, so it read
 * as a jagged blue sawtooth catching the light at a different angle on every
 * facet.
 *
 * This traces an actual watercourse. Sources sit on a coarse world lattice,
 * every one of them somewhere the shared field is above sea level, and each is
 * walked DOWNHILL along the gradient of baseHeight with a meander term added,
 * until it reaches the sea or runs out of steps. What comes back is a polyline
 * with an elevation that decreases monotonically, which gives three things a
 * contour cannot:
 *
 *   - the channel always descends, so the water in it is going somewhere;
 *   - it WIDENS and DEEPENS downstream, because a river gathers;
 *   - the water surface is the traced elevation, so it is level across the
 *     channel and falling along it, which is what water looks like.
 *
 * It is a pure function of the world seed, and the lattice is in WORLD
 * coordinates, so two neighbouring blocks trace the same river and it crosses
 * the seam instead of stopping at it.
 */

const RIVER_CELL = 380;      // metres between potential sources
const RIVER_STEP = 7;        // metres per traced step
const RIVER_MAX = 260;       // steps before a course gives up
const _riverCache = new Map();

/** Gradient of the shared field, by central difference. */
function baseGrad(x, z, seed, e = 6) {
  return [(baseHeight(x + e, z, seed) - baseHeight(x - e, z, seed)) / (2 * e),
          (baseHeight(x, z + e, seed) - baseHeight(x, z - e, seed)) / (2 * e)];
}

/** Every river course whose lattice cell touches the given world rectangle. */
function riverCourses(seed, x0, z0, x1, z1) {
  const c0 = Math.floor(x0 / RIVER_CELL) - 2, c1 = Math.floor(x1 / RIVER_CELL) + 2;
  const d0 = Math.floor(z0 / RIVER_CELL) - 2, d1 = Math.floor(z1 / RIVER_CELL) + 2;
  const out = [];
  for (let d = d0; d <= d1; d++) {
    for (let c = c0; c <= c1; c++) {
      const key = `${seed}:${c}:${d}`;
      let course = _riverCache.get(key);
      if (course === undefined) {
        course = traceRiver(seed, c, d);
        _riverCache.set(key, course);
      }
      if (course) out.push(course);
    }
  }
  return out;
}

/** Walk one source downhill. Returns null when the cell has no river in it. */
function traceRiver(seed, c, d) {
  let x = (c + 0.15 + 0.7 * hash2(c, d, seed + 61)) * RIVER_CELL;
  let z = (d + 0.15 + 0.7 * hash2(c, d, seed + 62)) * RIVER_CELL;
  /* CLIMB TO A SOURCE FIRST. Dropped straight onto the lattice point, a course
   * starts wherever that point happens to sit — which is usually most of the way
   * down already, so it reaches the sea in thirty steps and the whole river is
   * 90 m long with a 6 m drop. Walking UP the gradient first finds the local
   * high ground that a real catchment drains from, and the course that follows
   * is long because it has the whole hillside to come down. */
  for (let i = 0; i < 60; i++) {
    const [gx, gz] = baseGrad(x, z, seed);
    const len = Math.sqrt(gx * gx + gz * gz);
    if (len < 0.004) break;                    // a summit, or flat: stop climbing
    x += (gx / len) * RIVER_STEP;
    z += (gz / len) * RIVER_STEP;
  }
  // A river starts in high ground. Below this the catchment is a coastal flat,
  // and tracing it produces a puddle that wanders the shoreline.
  if (baseHeight(x, z, seed) < 8) return null;
  const pts = [];
  let stalled = 0, bestY = Infinity;
  for (let i = 0; i < RIVER_MAX; i++) {
    const y = baseHeight(x, z, seed);
    pts.push([x, z, y]);
    if (y < -1.5) break;                       // reached the sea
    /* A course that stops descending is going round a basin, not flowing. Left
     * unguarded it spends its whole step budget circling: measured, one course
     * walked 1,820 m of steps inside a 44 m box. */
    if (y < bestY - 0.05) { bestY = y; stalled = 0; } else if (++stalled > 12) break;
    const [gx, gz] = baseGrad(x, z, seed);
    const len = Math.sqrt(gx * gx + gz * gz);
    /* No fall line, no river. Water does not flow across flat ground, it pools,
     * and a course that keeps walking anyway is steered entirely by its meander
     * term — which is a constant turn, so it goes round in a circle. Measured
     * with the meander at +-40 degrees: courses spending 28 steps inside a 9 m
     * box. Ending the course here is both cheaper and more truthful. */
    if (len < 0.004) break;
    const fx = -gx / len, fz = -gz / len;
    /* And the meander stays small enough that the fall line always wins. At
     * +-17 degrees the course is sinuous; past about 30 it starts to spiral on
     * any ground gentle enough to let it. */
    const m = (fbm(x / 90, z / 90, seed + 811, 2) - 0.5) * 0.6;
    /* A ROTATION of the fall line, so the course bends without ever turning back
     * uphill. Written in place as `dx += -dz*m; dz += dx*m` it is not a rotation
     * at all: the second line reads the dx the first line just changed, which
     * compounds the turn every step and spirals the river. */
    let dx = fx - fz * m, dz = fz + fx * m;
    const dl = Math.sqrt(dx * dx + dz * dz) || 1;
    x += (dx / dl) * RIVER_STEP;
    z += (dz / dl) * RIVER_STEP;
  }
  if (pts.length < 8) return null;
  /* Elevation is forced MONOTONIC. The traced ground can rise slightly through a
   * meander or a noise bump, and water that climbs even 20 cm ruins the whole
   * illusion, so the surface only ever falls. */
  let run = pts[0][2];
  for (const p of pts) { run = Math.min(run, p[2]); p[2] = run; }
  return pts;
}

/** Distance from a point to ONE segment of a course, plus how far down the
 *  course that is. Null when the point is out of reach of this segment. */
function segNear(pts, i, x, z, reach) {
  const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
  const vx = bx - ax, vz = bz - az;
  const vv = vx * vx + vz * vz;
  let t = vv > 0 ? ((x - ax) * vx + (z - az) * vz) / vv : 0;
  t = clamp(t, 0, 1);
  const px = ax + vx * t, pz = az + vz * t;
  const dd = (x - px) * (x - px) + (z - pz) * (z - pz);
  if (dd > reach * reach) return null;
  return { d2: dd, i, t, px, pz, y: lerp(pts[i][2], pts[i + 1][2], t), frac: (i + t) / (pts.length - 1) };
}

/**
 * The river system over one block. Hand the result to buildChunk:
 *
 *   const river = makeRiver({ seed, x0, z0, x1, z1, width: 6, depth: 2.6 });
 *   features: [{ name: 'river', height: river.carve }]
 *   water: { levelAt: river.levelAt, color: [...] }
 *
 * `width` and `depth` are the values at the MOUTH; upstream is narrower and
 * shallower in proportion, because that is the one thing everybody notices when
 * it is missing.
 */
export function makeRiver(o = {}) {
  const seed = (o.seed ?? 1) | 0;
  const wMax = o.width ?? 6;
  const dMax = o.depth ?? 2.6;
  const bank = o.bank ?? 3.5;                   // metres of graded bank each side
  /* Reach is a HALF width plus the bank, not a full width plus the bank. Using
   * the full width made the wetted area about 30 m across for a 7 m river,
   * because everything lower than the water line within reach of the course
   * counts as wet. */
  const reach = wMax / 2 + bank + 1;
  /* Keep only the courses that actually reach this block, and only the biggest
   * couple of those. Every traced course within two lattice cells used to be
   * carved, which put thirteen of them through one 128 m block: the water came
   * out as a braided marsh rather than a river, because that is what thirteen
   * overlapping channels at slightly different levels look like. A landscape
   * gets one river and maybe a tributary. */
  const x0 = o.x0 ?? -1e4, z0 = o.z0 ?? -1e4, x1 = o.x1 ?? 1e4, z1 = o.z1 ?? 1e4;
  const near = riverCourses(seed, x0, z0, x1, z1).filter((pts) => {
    for (const [px, pz] of pts) {
      if (px > x0 - reach && px < x1 + reach && pz > z0 - reach && pz < z1 + reach) return true;
    }
    return false;
  });
  near.sort((a, b) => b.length - a.length);
  const courses = near.slice(0, o.maxCourses ?? 2);

  /* A SPATIAL INDEX over the segments, because the naive version is unusable:
   * every height sample would test every segment of every course, which at 16
   * courses of 260 points against a 128 m block at 1 m pitch is about 65 million
   * segment tests for one build. Bucketed by cell, a sample tests the handful of
   * segments that could possibly be within reach. */
  const CELL = 24;
  const grid = new Map();
  const put = (cx2, cz2, seg) => {
    const k = cx2 + ',' + cz2;
    const a = grid.get(k);
    if (a) a.push(seg); else grid.set(k, [seg]);
  };
  for (const pts of courses) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const x0s = Math.min(pts[i][0], pts[i + 1][0]) - reach;
      const x1s = Math.max(pts[i][0], pts[i + 1][0]) + reach;
      const z0s = Math.min(pts[i][1], pts[i + 1][1]) - reach;
      const z1s = Math.max(pts[i][1], pts[i + 1][1]) + reach;
      for (let cz2 = Math.floor(z0s / CELL); cz2 <= Math.floor(z1s / CELL); cz2++) {
        for (let cx2 = Math.floor(x0s / CELL); cx2 <= Math.floor(x1s / CELL); cx2++) {
          put(cx2, cz2, [pts, i]);
        }
      }
    }
  }

  /** The nearest course at this point, or null. */
  function at(x, z) {
    const segs = grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL));
    if (!segs) return null;
    let best = null;
    for (const [pts, i] of segs) {
      const n = segNear(pts, i, x, z, reach);
      if (n && (!best || n.d2 < best.d2)) best = n;
    }
    return best;
  }

  /** Height displacement: the cut. Negative inside the channel, tapering up
   *  through the bank to nothing. */
  function carve(x, z) {
    const n = at(x, z);
    if (!n) return 0;
    // Downstream growth: a quarter of full at the source, full at the mouth.
    const grow = 0.25 + 0.75 * n.frac;
    const half = wMax * grow / 2;
    const dist = Math.sqrt(n.d2);
    if (dist > half + bank) return 0;
    const t = dist <= half ? 1 : 1 - (dist - half) / bank;
    return -smooth(clamp(t, 0, 1)) * dMax * grow;
  }

  /* The water line is measured on the COURSE, at the nearest point on it, which
   * is what makes the surface flat across the channel however lumpy the bed is.
   *
   * And it is measured from the surface the kit actually built, not from the
   * bare shared field. The channel is cut as a displacement on top of whatever
   * else the kit raised there, so a hillock lifts the bed with it; measuring the
   * water from the bare field then leaves the river running dry across every
   * rise. Measured: 6 wet quads in a whole 128 m block that should have had
   * about 600. `surfaceAt` is the kit's dry terrain height. */
  const surf = typeof o.surfaceAt === 'function' ? o.surfaceAt : null;
  function levelAt(x, z) {
    const n = at(x, z);
    if (!n) return -1e6;                        // never wet
    const grow = 0.25 + 0.75 * n.frac;
    const bed = surf ? surf(n.px, n.pz) : n.y;
    return bed - dMax * grow * 0.45;            // below the bank lip, above the bed
  }

  return { carve, levelAt, courses, count: courses.length };
}

/** 0 on the block boundary, 1 once you are SKIRT metres inside it. `w` is the
 *  block's width in metres: one chunk, or several when `span` is up. Only the
 *  OUTER edge of a block is a seam with anybody; the chunk lines inside it are
 *  not boundaries at all, because one continuous height function crosses them. */
function skirtWeight(lx, lz, w) {
  const d = Math.min(lx, lz, w - lx, w - lz);
  return smooth(clamp(d / SKIRT, 0, 1));
}

/** Island rim mask: 1 in the middle, 0 outside an irregular noise-warped
 *  outline. This is what makes the store presentation a floating island rather
 *  than a square of ground, and it is a KNOB (edges: 'island'), not a separate
 *  program: the same features, palette and pads run underneath either edge. */
function islandMask(lx, lz, seed, w) {
  // Sampled in a normalised 64 m space, so the silhouette keeps the same shape
  // at any block size instead of a 128 m island growing twice the wobble.
  const u = lx * CHUNK / w, v = lz * CHUNK / w;
  const dx = u - CHUNK / 2, dz = v - CHUNK / 2;
  const r = Math.sqrt(dx * dx + dz * dz) / (CHUNK / 2);
  const wob = fbm(u / 17, v / 17, (seed | 0) + 4241, 3);
  const rim = 0.48 + wob * 0.34;          // 0.48..0.82 of the half-width
  return clamp((rim - r) / 0.09, 0, 1);
}

/** 1 inside a pad rect, ramping to 0 `blend` metres outside it. */
function padWeight(wx, wz, p, blend) {
  const dx = Math.abs(wx - p.x) - p.w / 2;
  const dz = Math.abs(wz - p.z) - p.d / 2;
  const d = Math.max(dx, dz);
  if (d <= 0) return 1;
  if (d >= blend) return 0;
  return smooth(1 - d / blend);
}

/* ------------------------------------------------------------- the build */

/**
 * Build one chunk.
 *
 *   buildChunk({
 *     cx, cz,          // chunk coordinates in the world grid (integers)
 *     seed,            // world seed; chunks only join if they share it
 *     res,             // 1 | 2 | 4 metres per quad
 *     edges,           // 'tile' (joins) | 'island' (floats, store presentation)
 *     features,        // [{ name, height(x,z,ctx), paint(x,z,h,ny,ctx) }]
 *     bands,           // [{ upTo, color:[r,g,b] }] ascending, last is catch-all
 *     cliff,           // [r,g,b] used where the face is steeper than cliffAngle
 *     cliffAngle,      // degrees from horizontal
 *     pads,            // [{ x, z, w, d, y? }] flattened buildable areas
 *     padBlend,        // metres of ramp around each pad
 *     skirtDepth,      // island only: how far the sides fall before stopping
 *   })
 *
 * Returns plain arrays plus the query functions a composer needs. Nothing here
 * knows what a Mesh is.
 */
export function buildChunk(o = {}) {
  const cx = o.cx | 0, cz = o.cz | 0;
  const seed = (o.seed ?? 1) | 0;
  let res = o.res ?? 2;
  if (!RESOLUTIONS.includes(res)) {
    throw new Error(`terrain: res must be one of ${RESOLUTIONS.join(', ')}, got ${res}`);
  }
  const edges = o.edges === 'island' ? 'island' : 'tile';
  /* SPAN: how many chunks across this block is. The join contract is unchanged,
   * because a block's outer edge still falls on chunk lines and still equals
   * baseHeight() there — so a 1-chunk block and a 2-chunk block join each other
   * as happily as two singles. The chunk lines INSIDE a block are not seams at
   * all: one continuous height function crosses them, with no taper. */
  const span = clamp(Math.round(o.span ?? 1), 1, 4);
  const W = CHUNK * span;                      // block width in metres
  /* Size and detail MULTIPLY, so the two knobs together decide the triangle
   * count and either one alone looks harmless. A 256 m block at 1 m pitch is
   * 131,072 triangles, four times the store's ceiling. The block is capped at
   * 128 quads a side and the pitch coarsens to hold it, which is what a buyer
   * dragging the size slider expects anyway: more ground, not more detail. */
  const MAX_QUADS = 128;
  const features = o.features ?? [];
  const bands = (o.bands ?? [{ upTo: Infinity, color: [0.5, 0.5, 0.5] }]).slice()
    .sort((a, b) => a.upTo - b.upTo);
  const cliff = o.cliff ?? null;
  const cliffCos = Math.cos(((o.cliffAngle ?? 38) * Math.PI) / 180);
  const padBlend = o.padBlend ?? 3;
  const skirtDepth = o.skirtDepth ?? 3.5;

  /* Coarsen to the next pitch ON THE LADDER, never to an arbitrary number. The
   * first version divided W by the cap, which handed a 192 m block a pitch of
   * 1.5 m: not a value any other block can be built at, so nothing could join
   * it. Joins need both sides on the same rung. */
  while (W / res > MAX_QUADS) {
    const next = RESOLUTIONS.filter((r) => r > res).sort((a, b) => a - b)[0];
    if (!next) break;
    res = next;
  }

  const ox = cx * CHUNK, oz = cz * CHUNK;
  const ctx = { CHUNK, SKIRT, seed, cx, cz, ox, oz, res, hash2, vnoise, vnoiseD, fbm, ridge, erode, baseHeight, clamp, smooth, lerp };

  /* Pads are resolved once, here, because a pad whose height depended on where
   * you sampled it would not be flat. An explicit y wins; otherwise the pad
   * takes the untouched terrain height at its centre, snapped to 25 cm so a
   * building sits on a round number. */
  const pads = (o.pads ?? []).map((p) => {
    const pad = { x: p.x, z: p.z, w: p.w, d: p.d, y: p.y };
    if (edges === 'tile') {
      // A pad that reached the boundary would flatten the seam and break the
      // join for every neighbour. Refuse loudly rather than ship a bad edge.
      const lx = pad.x - ox, lz = pad.z - oz;
      const near = Math.min(lx - pad.w / 2, lz - pad.d / 2, W - (lx + pad.w / 2), W - (lz + pad.d / 2));
      if (near - padBlend < SKIRT) {
        throw new Error(`terrain: pad at (${p.x}, ${p.z}) reaches inside the ${SKIRT}m skirt; move it or shrink it`);
      }
    }
    return pad;
  });

  /** Height with features but WITHOUT pads: what a pad's own level is read from.
   *
   *  `shape` runs after the features and sees the ACCUMULATED height, which is
   *  what terracing needs: snapping relief to a kit's step height is a statement
   *  about the total, not a displacement you can add. It is blended by the same
   *  skirt weight, so it cannot disturb the seam either. */
  /* FLATTEN clears a LEVEL AREA IN THE MIDDLE, for a town to stand on.
   *
   * Not a global level. Levelling the whole block gives you a plain, and a plain
   * is not what a scene needs: what it needs is somewhere buildable with real
   * landscape around it, so the village sits in a valley floor or on a shelf
   * rather than on a table (owner, 2026-08-11).
   *
   * The knob is the SIZE of that clearing, as a fraction of the block's
   * half-width, with a soft rim so the ground rises out of it instead of
   * stepping. It reaches the shared field's own slope, not just the kit's
   * features: that slope runs 8 to 14 m across a block and is most of what makes
   * ground unbuildable, so a clearing that skipped it would still be a hillside.
   *
   * THE EDGES ARE NEVER TOUCHED, twice over. The clearing plus its rim is capped
   * so it cannot reach within SKIRT of the boundary, and the pull is multiplied
   * by the skirt weight anyway, which is zero there. A block with a town levelled
   * into it still meets its neighbours on the shared field exactly, which
   * bin/terrain-check.mjs keeps proving at delta 0.
   */
  const erosion = clamp(o.erosion ?? 0, 0, 1);
  const erosionDepth = o.erosionDepth ?? 3.2;      // metres at full strength
  const erosionScale = o.erosionScale ?? 34;       // metres per cycle of the coarsest octave
  const flatten = clamp(o.flatten ?? 0, 0, 1);
  const FEATHER = 0.22;                       // rim width, in the same fraction units
  // Cap so the clearing plus its rim stays clear of the skirt band.
  const flatMax = Math.max(0, (W / 2 - SKIRT - 2) / (W / 2)) - FEATHER;
  const flatR = Math.min(flatten * 0.95, flatMax);
  const fcx = ox + W / 2, fcz = oz + W / 2;

  /** 1 inside the clearing, 0 outside its rim. */
  function flatMask(wx, wz) {
    if (flatR <= 0) return 0;
    const dx = (wx - fcx) / (W / 2), dz = (wz - fcz) / (W / 2);
    const r = Math.sqrt(dx * dx + dz * dz);
    return smooth(clamp((flatR + FEATHER - r) / FEATHER, 0, 1));
  }

  /** The surface BEFORE the clearing is cut into it. Separated because the
   *  clearing's own level is read off it: a level derived from a height that
   *  already includes the clearing would chase itself. */
  function preFlat(wx, wz) {
    const base = baseHeight(wx, wz, seed);
    const w = edges === 'tile' ? skirtWeight(wx - ox, wz - oz, W) : 1;
    if (w <= 0) return base;
    let h = base;
    for (const f of features) if (f.height) h += w * f.height(wx, wz, ctx);
    if (o.shape) h = lerp(h, o.shape(h, wx, wz, ctx), w);
    /* EROSION, applied after the kit has built its landforms, because erosion
     * acts on what is there rather than being one more thing that is there.
     * Symmetric about the operator's midpoint, so crests go up and valleys go
     * down rather than the whole block sinking. It does not come out exactly
     * balanced — measured on one chunk, full strength moves the median relief to
     * about -1m — because the operator's own median sits near 0.46 rather than
     * 0.5 and varies by region. That residue is erosion removing material, which
     * is what it is for, and a metre at full strength is small against the 8-14m
     * a block spans.
     * Multiplied by the skirt weight like everything else, so an eroded block
     * still meets its neighbours on the shared field exactly. */
    if (erosion > 0) h += w * erosion * erosionDepth * (erode(wx / erosionScale, wz / erosionScale, seed + 4457, 5) - 0.5) * 2;
    return h;
  }

  /* The clearing sits at the MEAN of the ground it replaces, so it beds into the
   * landscape instead of cutting a step. Snapped to a whole 25 cm, because a
   * building put down on it should land on a round number. */
  let flatY = 0;
  if (flatR > 0) {
    let sum = 0, n = 0;
    const rad = flatR * (W / 2);
    for (let j = -2; j <= 2; j++) {
      for (let i = -2; i <= 2; i++) {
        if (i * i + j * j > 4) continue;                 // stay inside the circle
        sum += preFlat(fcx + (i * rad) / 2, fcz + (j * rad) / 2);
        n++;
      }
    }
    flatY = Math.round((sum / n) * 4) / 4;
  }

  function rawHeight(wx, wz) {
    const h = preFlat(wx, wz);
    if (flatR <= 0) return h;
    const w = edges === 'tile' ? skirtWeight(wx - ox, wz - oz, W) : 1;
    return lerp(h, flatY, flatMask(wx, wz) * w);
  }
  /* AUTOMATIC FLAT AREAS.
   *
   * The rest of the catalogue is FLAT-BOTTOMED. A building, a road tile, a
   * plaza slab and a wall module all assume they are put down on level ground,
   * because that is what a floor tile is. Procedural terrain that is level
   * nowhere is terrain none of those parts can stand on: one corner floats, or
   * the near edge buries itself, and the buyer is left levelling ground by hand
   * for every piece they place. That makes the generator a liability rather
   * than the thing the kit sits on.
   *
   * So flat areas are not an optional extra, they are part of what terrain owes
   * the kit. They are FOUND rather than placed: the flattest low-slope spots
   * the terrain already has get levelled the rest of the way, so a building
   * site looks like somewhere a builder would have chosen instead of a rectangle
   * stamped through a hillside.
   *
   * Snapped to the kit's own module where it has one, so a 4 m tile run lands on
   * the pad edge rather than half a tile over it.
   */
  const flatN = Math.max(0, Math.round(o.flats ?? 0));
  if (flatN > 0) {
    const snap = o.flatSnap || 4;                       // the kit's module, usually
    const size = Math.max(snap, Math.round((o.flatSize ?? 16) / snap) * snap);
    // Stay clear of the seam: the pad plus its ramp must not reach the skirt.
    const lo = SKIRT + padBlend + size / 2;
    const hi = W - lo;
    const cand = [];
    if (hi > lo) {
      for (let k = 0; k < 160; k++) {
        // Snapped candidate centres, so the pad's EDGES land on module lines.
        const cxl = Math.round((lo + hash2(k, 17, seed) * (hi - lo)) / snap) * snap + (size / 2) % snap;
        const czl = Math.round((lo + hash2(k, 83, seed + 5) * (hi - lo)) / snap) * snap + (size / 2) % snap;
        if (cxl < lo || cxl > hi || czl < lo || czl > hi) continue;
        const wx = ox + cxl, wz = oz + czl;
        if (edges === 'island' && islandMask(cxl, czl, seed, W) < 0.9) continue;  // not on the rim
        /* And not in the river. A pad levels the ground it covers, so one laid
         * across a watercourse flattens the channel and the water spreads out
         * over the whole pad as a rectangular lagoon. */
        if (o.flatAvoid && o.flatAvoid(ox + cxl, oz + czl, size / 2 + padBlend)) continue;
        // Roughness: how far the ground already departs from its own mean here.
        let sum = 0, n = 0, mn = Infinity, mx = -Infinity;
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            const h = rawHeight(wx + a * size / 2, wz + b * size / 2);
            sum += h; n++;
            if (h < mn) mn = h;
            if (h > mx) mx = h;
          }
        }
        cand.push({ x: wx, z: wz, mean: sum / n, spread: mx - mn });
      }
    }
    cand.sort((a, b) => a.spread - b.spread);
    const gap = size + padBlend * 2;
    for (const c of cand) {
      if (pads.length >= flatN) break;
      if (pads.some((p) => Math.abs(p.x - c.x) < gap && Math.abs(p.z - c.z) < gap)) continue;
      pads.push({ x: c.x, z: c.z, w: size, d: size, y: Math.round(c.mean * 4) / 4, auto: true });
    }
  }

  for (const p of pads) {
    if (p.y === undefined || p.y === null) p.y = Math.round(rawHeight(p.x, p.z) * 4) / 4;
  }

  /** The full height field, pads included. The mesh and heightAt() share it, so
   *  a part placed with heightAt() sits on the ground and not near it. */
  function sampleHeight(wx, wz) {
    let h = rawHeight(wx, wz);
    for (const p of pads) {
      const w = padWeight(wx, wz, p, padBlend);
      if (w > 0) h = lerp(h, p.y, w);
    }
    return h;
  }

  /* The FINISHED ground, handed to whoever computes a water line.
   *
   * A water level worked out from the kit's own feature functions is a level
   * measured against a surface that does not exist: terrace snapping, erosion,
   * the clearing and the pads all move the ground afterwards, by metres. A pool
   * whose level was read off the pre-shape height then stands proud of the
   * ground beside it, which is exactly what the owner photographed. Anything
   * that has to compare water against land must compare it against THIS. */
  ctx.groundAt = sampleHeight;

  /* --------------------------------------------------------- vertex grid */

  const N = W / res;                          // quads per side
  const S = N + 1;                            // vertices per side
  const hs = new Float64Array(S * S);
  const mask = edges === 'island' ? new Float64Array(S * S) : null;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const wx = ox + i * res, wz = oz + j * res;
      hs[j * S + i] = sampleHeight(wx, wz);
      if (mask) mask[j * S + i] = islandMask(i * res, j * res, seed, W);
    }
  }

  /* --------------------------------------------------------------- mesh */

  const pos = [];
  const col = [];
  const vx = (i) => ox + i * res;
  const vz = (j) => oz + j * res;
  const vy = (i, j) => hs[j * S + i];

  /* What the height bands are measured against.
   *
   *  'relief' (the default) bands by height ABOVE THE NATURAL FLOOR, so sand is
   *  wherever the kit added nothing, crust is on what it raised and the dark
   *  band is what it cut. Absolute height cannot express that: the same chunk
   *  slopes 10 m across its own width, so a fixed set of world heights paints
   *  one half of it as summit and the other as trench regardless of what the
   *  kit actually built there. 'height' stays available for a kit whose colour
   *  really is depth (a snow line, a tide mark). */
  const byRelief = (o.bandBy ?? 'relief') === 'relief';

  /* EDGE COLOUR BLENDING between neighbouring kits.
   *
   * Height must match exactly at a seam; colour must not. Two kits meeting on a
   * hard line reads as a biome border, which is often right, but a reef running
   * into a beach wants to fade. Colour has no geometric consequence, so unlike
   * height it is free to know about its neighbour: the assembler passes the tone
   * on the other side and each block blends toward it.
   *
   * THE WEIGHT REACHES 0.5 AT THE SEAM, NOT 1, and that is the whole trick. At 1
   * each block would paint the seam entirely in its NEIGHBOUR's colour, which
   * swaps the two rather than blending them and leaves a hard line in exactly
   * the same place. At 0.5 both sides arrive at the same half-and-half mix, so
   * the colour is continuous across the join without either block knowing what
   * the other actually computed.
   *
   * A side may be given either a TONE or the neighbour's own colour FUNCTION:
   *
   *   blend: { east: [r,g,b],                 width: 14 }   // approximate
   *   blend: { east: neighbour.colorAt,       width: 14 }   // exact
   *
   * The tone is cheap and gets most of the way (measured on a reef meeting a
   * forest: the seam difference drops from 0.575 to 0.078). It cannot reach zero
   * because each side blends toward the OTHER's average ground rather than
   * toward what the other actually painted at that spot, and at the seam the
   * local colour is often a cliff or a crack rather than ground.
   *
   * The function is exact. Both sides then compute lerp(mine, theirs, 0.5) from
   * the same two values and land on the same colour to the bit.
   */
  const blend = o.blend ?? null;
  const blendW = blend ? (blend.width ?? 14) : 0;
  function blended(c, wx, wz, hy, ny) {
    if (!blend || blendW <= 0) return c;
    const lx = wx - ox, lz = wz - oz;
    let out = c;
    /* The neighbour is asked about the MIRRORED point, not this one.
     *
     * Colour is decided per face from its centroid, and the two blocks' edge
     * faces have centroids on opposite sides of the line: 127.5 here, 128.5
     * there. Asking the neighbour about 127.5 and letting it ask us about 128.5
     * compares two different places, and the seam stayed 0.024 apart however
     * exact the rest of the arithmetic was. Mirroring makes both sides mix the
     * SAME pair of points at the same weight, so they agree exactly. */
    const sides = [
      ['west', lx, [2 * ox - wx, wz]],
      ['east', W - lx, [2 * (ox + W) - wx, wz]],
      ['north', lz, [wx, 2 * oz - wz]],
      ['south', W - lz, [wx, 2 * (oz + W) - wz]],
    ];
    for (const [side, d, mirror] of sides) {
      const other = blend[side];
      if (!other || d >= blendW || d < 0) continue;
      const t = typeof other === 'function' ? other(mirror[0], mirror[1]) : other;
      if (!t) continue;
      const w = 0.5 * smooth(1 - d / blendW);
      out = [lerp(out[0], t[0], w), lerp(out[1], t[1], w), lerp(out[2], t[2], w)];
    }
    return out;
  }

  function faceColor(cxw, czw, hy, ny) {
    // Features paint last-wins, so a crack drawn after a rock formation reads as
    // a crack. A feature that returns nothing leaves the height bands alone.
    for (let k = features.length - 1; k >= 0; k--) {
      const c = features[k].paint?.(cxw, czw, hy, ny, ctx);
      if (c) return blended(c, cxw, czw, hy, ny);
    }
    if (cliff && ny < cliffCos) return blended(cliff, cxw, czw, hy, ny);
    /* Relief is measured against the ground the CLEARING REPLACED, not against
     * the bare world field. Levelling moves the surface away from that field by
     * design, so banding on the raw difference paints the clearing as trench on
     * one side and summit on the other: a village site came out as a brown mud
     * pit ringed in meadow. Adding back how far the clearing moved the ground
     * restores the colour the terrain had there, which is what a levelled site
     * should look like. Outside the clearing the correction is exactly zero. */
    const lift = flatR > 0 ? preFlat(cxw, czw) - rawHeight(cxw, czw) : 0;
    const v = byRelief ? hy - baseHeight(cxw, czw, seed) + lift : hy;
    for (const b of bands) if (v <= b.upTo) return blended(b.color, cxw, czw, hy, ny);
    return blended(bands[bands.length - 1].color, cxw, czw, hy, ny);
  }

  function emitTri(ax, ay, az, bx, by, bz, cxx, cy, cz2) {
    /* Flat shading is the house look, and the colour is part of it: one tone per
     * FACE, decided from its own centroid and normal.
     *
     * Per-VERTEX colour was tried, so that height bands would blend across a
     * triangle instead of stepping at its edge. It is worse. The gradients read
     * as low quality against a catalogue of crisp flat facets — the whole look
     * depends on every face being one flat colour, and a terrain that softens
     * them stops matching the models standing on it (owner, 2026-08-11). The
     * banding staircase it was meant to fix is better fixed with the bands
     * themselves, or with a finer pitch.
     *
     * REVISITED 2026-09-20, and the two decisions do not conflict. What failed
     * above was a gradient inside a FLAT-shaded triangle. Shown three renders of
     * the Space Base ground side by side (/bench.php, "Look tests", 3a-3c), the
     * owner chose smooth NORMALS with colour blended at the vertex, never across
     * a crease: with smooth shading it is a colour per FACE that looks wrong (it
     * reads as tiles), and ground is the one thing here that is not an object,
     * so its facets are tessellation showing rather than style. The parts keep
     * theirs. That treatment is applied AFTER this function, at run time, by
     * softenTerrain() in public/stage.mjs (buildKit does it to a kit's terrain
     * by default), so this core still emits one flat colour per face and every
     * published terrain, seam check and store render is unchanged. Moving it in
     * here means regenerating and re-rendering every kit's terrain and teaching
     * bin/terrain-check.mjs that seam colours now agree per vertex: a job to do
     * on purpose, not as a side effect. */
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx2 = cxx - ax, wy = cy - ay, wz2 = cz2 - az;
    let nx = uy * wz2 - uz * wy, ny = uz * wx2 - ux * wz2, nz = ux * wy - uy * wx2;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    ny /= len;
    const c = faceColor((ax + bx + cxx) / 3, (az + bz + cz2) / 3, (ay + by + cy) / 3, ny);
    pos.push(ax, ay, az, bx, by, bz, cxx, cy, cz2);
    for (let k = 0; k < 3; k++) col.push(c[0], c[1], c[2]);
  }

  const kept = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      if (mask) {
        // A quad survives if any corner is inside the rim; that keeps the
        // outline ragged at quad scale instead of eroding it to a soft circle.
        const m = Math.max(mask[j * S + i], mask[j * S + i + 1], mask[(j + 1) * S + i], mask[(j + 1) * S + i + 1]);
        if (m <= 0) continue;
      }
      kept[j * N + i] = 1;
    }
  }

  /* The outline, needed BEFORE any face is emitted because it is what sets how
   * deep the island goes. A directed edge is on the outline when its reverse is
   * not owned by any kept quad; using DIRECTED edges also hands us the outward
   * side for free, so the wall never comes out inside-out. */
  const key = (i0, j0, i1, j1) => `${i0},${j0},${i1},${j1}`;
  const dir = new Set();
  const outline = [];
  let floorAt = null;
  if (edges === 'island') {
    /* Trim spurs: quads hanging off the body by a single edge, plus quads that
     * are alone entirely. They look like stray teeth on the silhouette, and they
     * are also unbuildable — a one-quad tab makes the outline run out and back
     * along the same line, which is a polygon with no area, and no triangulation
     * of it exists that is not degenerate. Two passes clears the tabs a radial
     * mask actually produces without eating into the landmass. */
    const nbrs = (i, j) =>
      (i > 0 && kept[j * N + i - 1] ? 1 : 0) + (i < N - 1 && kept[j * N + i + 1] ? 1 : 0) +
      (j > 0 && kept[(j - 1) * N + i] ? 1 : 0) + (j < N - 1 && kept[(j + 1) * N + i] ? 1 : 0);
    for (let pass = 0; pass < 2; pass++) {
      const drop = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        if (kept[j * N + i] && nbrs(i, j) < 2) drop.push(j * N + i);
      }
      if (!drop.length) break;
      for (const k of drop) kept[k] = 0;
    }

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (!kept[j * N + i]) continue;
        dir.add(key(i, j, i, j + 1));
        dir.add(key(i, j + 1, i + 1, j + 1));
        dir.add(key(i + 1, j + 1, i + 1, j));
        dir.add(key(i + 1, j, i, j));
      }
    }
    for (const e of dir) {
      const [i0, j0, i1, j1] = e.split(',').map(Number);
      if (dir.has(key(i1, j1, i0, j0))) continue;   // interior: shared by two quads
      outline.push([i0, j0, i1, j1]);
    }
    /* The underside is a constant-thickness slab following the SHARED FIELD, not
     * a flat plate at one height.
     *
     * Two earlier tries were worse. Measured from the lowest point anywhere in
     * the chunk, a single 11 m fissure dragged the base down with it and the
     * island rendered as a tall grey block with terrain on the lid. Measured
     * from the lowest point on the RIM, that fixed the reef but not the forest,
     * whose chunk slopes 11 m across its own width: the plate sat under the low
     * corner, so the wall under the high corner was 11 m tall and the skirt was
     * still 60% of the picture.
     *
     * Hanging the base off baseHeight() instead gives a slab of even thickness
     * that tilts with the ground, which is what a piece of world cut out of the
     * world actually looks like. It also gives features a well-defined floor:
     * they may cut into the slab but not through it. */
    /* The slab follows the FLATTENED surface, not the bare field. Hung off
     * baseHeight alone, a fully flattened island came out as a wedge: a level
     * lawn on top of an underside still tilting with the world. */
    floorAt = (wx, wz) => baseHeight(wx, wz, seed) - skirtDepth;
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const lo = floorAt(ox + i * res, oz + j * res) + 0.4;
        if (hs[j * S + i] < lo) hs[j * S + i] = lo;
      }
    }
  }

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      if (!kept[j * N + i]) continue;
      const a = [vx(i), vy(i, j), vz(j)];
      const b = [vx(i), vy(i, j + 1), vz(j + 1)];
      const c = [vx(i + 1), vy(i + 1, j + 1), vz(j + 1)];
      const d = [vx(i + 1), vy(i + 1, j), vz(j)];
      emitTri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      emitTri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    }
  }

  /* ------------------------------------------------------------- water */

  /* A WATER SURFACE, not a blue stripe painted on the bed.
   *
   * The stream used to be a colour returned by the feature's paint(), which put
   * the water tone on the sloping, faceted floor of the cut. That reads as a
   * jagged blue sawtooth, because it IS the terrain: every facet of the bank
   * catches the light at a different angle and the "water" zigzags with them.
   * Real water is a separate surface with its own plane, and that is the whole
   * fix — it is not a triangles-versus-quads problem. Every renderer draws
   * triangles in the end, and two triangles of a flat quad shade identically;
   * what made it look bad was the surface being the wrong shape, not the wrong
   * primitive.
   *
   * `water.levelAt(x, z, ctx)` returns the water SURFACE height, which for a
   * stream is the valley floor it would have had without the cut. So the surface
   * runs downhill with the valley and stays dead level across it, which is what
   * water does.
   */
  const wpos = [], wcol = [];
  if (o.water) {
    const wcolor = o.water.color ?? [0.2, 0.5, 0.6];
    /* SWELL. A sea at one exact height is a sheet of glass, and the giveaway is
     * that it reads as a lid rather than as water. A few centimetres of noise on
     * the level is enough for the facets to catch the light unevenly, which is
     * all a low-poly sea needs. It is on the LEVEL, not on the mesh, so the
     * shoreline moves with it and the surface stays continuous. */
    const swell = o.water.swell ?? 0;
    const swellScale = o.water.swellScale ?? 9;
    const base = typeof o.water.levelAt === 'function'
      ? (x, z) => o.water.levelAt(x, z, ctx)
      : () => Number(o.water.level ?? 0);
    const levelAt = swell > 0
      ? (x, z) => base(x, z) + (fbm(x / swellScale, z / swellScale, seed + 9091, 2) - 0.5) * 2 * swell
      : base;
    const drop = o.water.drop ?? 0.04;   // sit a hair under the surface line

    /* The water level lives on the VERTEX GRID, not per quad.
     *
     * Both other ways were tried and both are visibly wrong. Sampling a level
     * per CORNER of each quad independently lets neighbouring quads tilt
     * opposite ways wherever the level function steps, and throws bright
     * vertical shards out of the surface. Sampling ONE level per quad fixes the
     * shards and breaks the sheet instead: adjacent quads sit at slightly
     * different heights with nothing joining them, so the river renders as a
     * checkerboard of floating tiles with the bed showing through the gaps.
     *
     * A shared vertex grid is the only arrangement that is both continuous and
     * flat: two quads meeting at an edge use the same two heights for it, by
     * construction.
     */
    const SENT = -1e5;
    const wl = new Float64Array(S * S);
    const blocked = new Uint8Array(S * S);   // ground water may never reach
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        /* No water inside the CLEARING. Levelling a town site raises the ground
         * through whatever watercourse ran across it, and the water surface,
         * which follows the river's own traced elevation, is then left perched
         * over the new ground as a bright sheet standing on edge. Filling the
         * channel is what levelling a site does anyway. Faded with the same mask
         * as the clearing, so the river thins out as it reaches it rather than
         * being chopped. */
        const dry = flatR > 0 ? flatMask(vx(i), vz(j)) : 0;
        if (dry > 0.5) blocked[j * S + i] = 1;
        const L = dry > 0.5 ? SENT : levelAt(vx(i), vz(j)) - drop;
        wl[j * S + i] = L <= SENT ? SENT : L;
      }
    }
    /* THE DRAIN — the guarantee, as opposed to the good intention.
     *
     * Everything above trusts `levelAt` to hand back a level the ground can
     * hold. A kit can measure that carefully (this one caps each pool at its
     * crater's own spill point) and still be wrong, because a level function
     * only ever looks at its own feature: terracing steps the whole block by
     * 4 m, a pad levels twenty metres of it, the clearing drops the middle, and
     * the barrier that actually decides where a pool drains can be further away
     * than any of them looked.
     *
     * So the surface is drained here, against the finished vertex grid, where
     * there is nothing left to be wrong about. Each pool is flooded outward at
     * its own level, THROUGH ground the level covers and without caring whether
     * the level function claimed water there — because that is precisely how a
     * pool escapes: over ground its author never sampled. The flood stops on
     * ground that stands above the level, and the LOWEST of those stopping
     * points is where the pool would really run out; the surface drops to just
     * under it. Lowering a level shrinks the body, which can expose a lower rim
     * still, so it runs to a fixed point — two or three passes in practice.
     *
     * AND THE BODY KEEPS THE GROUND IT FLOODED. This is the half that actually
     * removes the wall, and it took a measurement to see: lowering alone leaves
     * the SURFACE where the level function drew it, which on the terraced block
     * was the crater's own bowl, while the ground it covers carries on past that
     * at the same height. The sheet then ends in mid air a metre and a half over
     * a level bench that is plainly under it. Water fills what it reaches, so
     * every flooded vertex gets the level, and the sheet can only end where the
     * ground has risen through it — which is what a shoreline is.
     *
     * A pool that escapes further than `spread` metres is not standing water at
     * all, it is a sheet lying across the countryside, and it is emptied rather
     * than lowered. That case is a level measured against ground that has since
     * been terraced or levelled out from under it.
     *
     * A pool is the case this is right for and a RIVER is the case it is wrong
     * for: a watercourse is one connected body from source to mouth and flatting
     * it to its lowest point would empty the whole valley. `pools: true` is how
     * a kit says its water is standing water. */
    if (o.water.pools) {
      const reach = Math.ceil((o.water.spread ?? 30) / res);
      const cap = reach * reach * 4;
      const stack = [];
      /* Where the ground itself STOPS — the block boundary, and on an island the
       * ragged rim where quads were thrown away. A pool that reaches one of
       * these has nothing holding it in: it pours off the cut edge. There is no
       * level low enough to fix that, so the pool is emptied rather than
       * lowered, which is also what stops a sheet from ending in the air over
       * the skirt. */
      const spillsOff = new Uint8Array(S * S);
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          let open = 0;
          for (const [a, b] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) {
            if (a < 0 || b < 0 || a >= N || b >= N || !kept[b * N + a]) open = 1;
          }
          spillsOff[j * S + i] = open;
        }
      }
      for (let iter = 0; iter < 8; iter++) {
        const seen = new Int32Array(S * S).fill(-1);
        let changed = false, comp = 0;
        for (let s0 = 0; s0 < S * S; s0++) {
          if (seen[s0] >= 0 || wl[s0] <= SENT || hs[s0] >= wl[s0]) continue;
          const level = wl[s0];
          const cells = [];
          let barrier = Infinity, deepest = Infinity, escaped = false;
          seen[s0] = comp; stack.length = 0; stack.push(s0);
          while (stack.length) {
            const c = stack.pop();
            cells.push(c);
            if (hs[c] < deepest) deepest = hs[c];
            if (cells.length > cap || spillsOff[c]) { escaped = true; break; }
            const i = c % S, j = (c - i) / S;
            for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
              if (a < 0 || b < 0 || a >= S || b >= S) continue;
              const d = b * S + a;
              if (blocked[d]) continue;                         // a wall, not a rim
              if (hs[d] < level) {
                if (seen[d] < 0) { seen[d] = comp; stack.push(d); }
              } else if (hs[d] < barrier) barrier = hs[d];      // the dry rim
            }
          }
          comp++;
          /* maxDepth belongs on the LEVEL, not on the individual quad. Rejecting
           * quads for being too deep cuts a hole in the middle of a surface that
           * carries on around it, and the cut edge stands over the deep ground it
           * refused to cover — a wall of water, which is the very thing this
           * whole pass is about. Lowering the body until it is nowhere deeper
           * than the cap shrinks it from its own shoreline instead. */
          const target = escaped ? SENT
            : Math.min(level, barrier - 0.05, deepest + (o.water.maxDepth ?? 4));
          for (const c of cells) {
            const now = target <= SENT ? SENT : target;
            if (wl[c] !== now && (wl[c] > now || wl[c] <= SENT)) { wl[c] = now; changed = true; }
          }
        }
        if (!changed) break;
      }
    }

    /* A vertex just outside the water's reach still belongs to a quad that is
     * half under water, and it needs a height. Grown from its wet neighbours,
     * a couple of rings out, which is enough for the shoreline fringe.
     *
     * A GROWN LEVEL IS A HEIGHT, NOT A CLAIM THAT THERE IS WATER HERE, and the
     * two were being conflated. The grown value is the pool's own level carried
     * outward past the last place the level function said anything, so on the
     * downhill side of a bowl it lands on ground that is lower still — and the
     * wetness test, which only asks "is the ground under the level", then
     * counted those vertices as open water. The pool crawled two rings out over
     * the lip and stopped in mid air, a flat sheet standing above the field
     * beside it (the owner's screenshot). Grown vertices are recorded and are
     * allowed to CLOSE a quad, never to flood one. */
    const grown = new Uint8Array(S * S);
    for (let pass = 0; pass < 2; pass++) {
      const next = wl.slice();
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          if (wl[j * S + i] > SENT) continue;
          let sum = 0, n = 0;
          for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
            if (a < 0 || b < 0 || a >= S || b >= S) continue;
            const v = wl[b * S + a];
            if (v > SENT) { sum += v; n++; }
          }
          if (n) { next[j * S + i] = sum / n; grown[j * S + i] = 1; }
        }
      }
      wl.set(next);
    }
    /* One smoothing pass over the finished level field. A water surface that
     * changes height quickly between neighbouring vertices renders as a steep
     * facet, and a steep facet in a smooth material catches the key light as a
     * white shard — which is exactly what the outside of the bends looked like.
     * Averaging with the valid neighbours costs nothing and the shoreline moves
     * by centimetres. */
    {
      const sm = wl.slice();
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          if (wl[j * S + i] <= SENT) continue;
          let sum = wl[j * S + i], n = 1;
          for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
            if (a < 0 || b < 0 || a >= S || b >= S) continue;
            const v = wl[b * S + a];
            if (v > SENT) { sum += v; n++; }
          }
          sm[j * S + i] = sum / n;
        }
      }
      wl.set(sm);
    }

    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (!kept[j * N + i]) continue;
        const corner = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]];
        let wet = 0, known = 0, leaks = 0;
        for (const [a, b] of corner) {
          const L = wl[b * S + a];
          if (L <= SENT) continue;
          known++;
          if (vy(a, b) >= L) continue;
          // Under the level. Where the level was MEASURED that is open water;
          // where it was only grown outward it is the surface running past its
          // own shore onto lower ground, which is the perch the owner caught.
          if (grown[b * S + a]) leaks++; else wet++;
        }
        /* Two of four is the shoreline: fewer and the quad is bank, more and it
         * is open water. Taking any-corner-wet floods the bank instead.
         *
         * EXCEPT ON A DRAINED POOL, where one is enough and two leaves a hole.
         * The two-corner rule assumes a shore shallow enough that the quad
         * before the waterline is half wet, and a terraced or cut bank is not:
         * the ground climbs four metres in one quad, so the last cell has a
         * single submerged corner, fails the test, and the sheet stops a metre
         * short of the bank with its edge standing over ground that is plainly
         * under water. Extending it costs nothing — over the dry corners the
         * surface is below the ground and the terrain draws over it — and it is
         * only safe here because the drain has already proved the level is one
         * the ground can hold. */
        if (wet < (o.water.pools ? 1 : 2) || known < 4 || leaks) continue;
        /* And no perched water. A hollow that happens to sit near the course but
         * well below it would otherwise fill to the channel's level and read as
         * a flooded field rather than a river. */
        let deepest = 0;
        for (const [a, b] of corner) deepest = Math.max(deepest, wl[b * S + a] - vy(a, b));
        /* A SEA is unbounded: the seabed can be twenty metres down and the
         * surface is still the surface. maxDepth exists for a river, where water
         * perched in a hollow far from the channel reads as a flooded field. */
        if (deepest > (o.water.maxDepth ?? 4)) continue;
        const P = corner.map(([a, b]) => [vx(a), wl[b * S + a], vz(b)]);
        wpos.push(...P[0], ...P[1], ...P[2]);
        wpos.push(...P[0], ...P[2], ...P[3]);
        for (let q = 0; q < 6; q++) wcol.push(wcolor[0], wcolor[1], wcolor[2]);
      }
    }
  }

  /* ------------------------------------------------------- island skirt */

  if (edges === 'island') {
    const side = o.skirtColor ?? bands[0].color;
    /* The base ring is pulled INWARD, so the sides lean under the landmass
     * instead of dropping as a vertical extrusion. A straight prism reads as a
     * cookie cutter no matter how good the terrain on its lid is; the batter is
     * most of what makes this look like a piece of ground that was lifted out.
     * For a directed outline edge, (dz, -dx) is the inward perpendicular. */
    /* WALLS drop straight down from the outline to the slab floor.
     *
     * They used to lean inward, which looked better on a tall skirt and stopped
     * mattering once the slab became a constant thickness that follows the
     * ground: a 2.5 m rim reads as a slice cut out of the world whether or not
     * it is battered. What the batter cost was the underside. A tapered ring no
     * longer matches the quad grid, so the cap had to be triangulated from the
     * ring itself, and every triangulation of a 128 m blob from its own boundary
     * produces slivers — a centroid fan makes them 60 m long and 1 m wide, which
     * is what the owner found radiating out of the bottom of the reef.
     *
     * Straight walls keep the bottom ON THE GRID, so the cap is just quads.
     */
    for (const [i0, j0, i1, j1] of outline) {
      const ax = vx(i0), az = vz(j0), ay = vy(i0, j0), aby = floorAt(ax, az);
      const bx = vx(i1), bz = vz(j1), by = vy(i1, j1), bby = floorAt(bx, bz);
      // (a, aDown, bDown) + (a, bDown, b) faces outward for this winding.
      pos.push(ax, ay, az, ax, aby, az, bx, bby, bz);
      pos.push(ax, ay, az, bx, bby, bz, bx, by, bz);
      for (let k = 0; k < 6; k++) col.push(side[0], side[1], side[2]);
    }

    /* The underside, on the same grid as the top, ONE QUAD PER CELL.
     *
     * Merging each row into runs is the obvious saving and it is wrong here: the
     * slab floor follows the world, so a run's single long edge does not lie
     * along the per-cell edges the walls were built from. It measured 374
     * unpaired edges, which is 374 hairline gaps around the rim. Runs would only
     * be safe under a dead-flat plate, and a flat plate is what made the island
     * read as a block sitting on sloping ground in the first place. */
    const under = o.underColor ?? side;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (!kept[j * N + i]) continue;
        const x0 = vx(i), x1 = vx(i + 1), z0 = vz(j), z1 = vz(j + 1);
        const h = (x, z) => floorAt(x, z);
        // Reversed against the top faces, so the normal points down.
        pos.push(x0, h(x0, z0), z0, x1, h(x1, z1), z1, x0, h(x0, z1), z1);
        pos.push(x0, h(x0, z0), z0, x1, h(x1, z0), z0, x1, h(x1, z1), z1);
        for (let k = 0; k < 6; k++) col.push(under[0], under[1], under[2]);
      }
    }
  }

  /* ------------------------------------------------------------ queries */

  /** The height a caller should place something at. Identical to the mesh,
   *  including the island's base-plate clamp: a query that disagreed with the
   *  geometry would drop a prop through the floor of a fissure. */
  const groundAt = floorAt
    ? (wx, wz) => Math.max(sampleHeight(wx, wz), floorAt(wx, wz) + 0.4)
    : sampleHeight;

  function slopeAt(wx, wz) {
    const e = res / 2;
    const hx = groundAt(wx + e, wz) - groundAt(wx - e, wz);
    const hz = groundAt(wx, wz + e) - groundAt(wx, wz - e);
    const nx = -hx, nz = -hz, ny = 2 * e;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return Math.acos(clamp(ny / len, -1, 1)) * (180 / Math.PI);
  }

  /** Deterministic placement points, so a composition that scatters 40 rocks
   *  puts them in the same 40 places on every build. */
  function scatter(n, opt = {}) {
    const maxSlope = opt.maxSlope ?? 18;
    const minSlope = opt.minSlope ?? 0;
    const inset = opt.inset ?? 2;
    const avoidPads = opt.avoidPads !== false;
    const sseed = (opt.seed ?? seed) | 0;
    const out = [];
    for (let k = 0; k < n * 60 && out.length < n; k++) {
      const wx = ox + inset + hash2(k, 91, sseed) * (W - 2 * inset);
      const wz = oz + inset + hash2(k, 173, sseed + 31) * (W - 2 * inset);
      if (mask && islandMask(wx - ox, wz - oz, seed, W) <= 0.35) continue;
      if (avoidPads && pads.some((p) => padWeight(wx, wz, p, padBlend) > 0)) continue;
      const s = slopeAt(wx, wz);
      if (s < minSlope || s > maxSlope) continue;
      const y = groundAt(wx, wz);
      if (opt.minY !== undefined && y < opt.minY) continue;
      if (opt.maxY !== undefined && y > opt.maxY) continue;
      out.push({ x: wx, y, z: wz, slope: s, rot: hash2(k, 407, sseed + 77) * Math.PI * 2 });
    }
    return out;
  }

  /* ---------------------------------------------------- placement queries */

  /* WHERE CAN I BUILD? The question a town, a farm or a depot actually asks, and
   * the one a height field answers badly on its own: sampling heightAt() a few
   * times tells you nothing about whether a 20 m building will sit level.
   *
   * Scans the block for square footprints whose ground varies less than
   * `maxDrop` from corner to corner, largest first, and returns the ones that do
   * not overlap. A caller gets somewhere to put a village without knowing
   * anything about noise, features or how this kit builds its relief.
   *
   * Cached coarse grid, because the honest version is unusable: four footprint
   * sizes scanned at 2 m over a 128 m block is about 400,000 height samples, and
   * a height sample here runs the kit's features and its river. Sampling once
   * into a grid and scanning THAT is the same answer for a thousandth of the
   * work.
   */
  function flatAreas(opt = {}) {
    const maxDrop = opt.maxDrop ?? 0.75;
    const want = opt.count ?? 12;
    const minSize = opt.minSize ?? 8;
    const step = Math.max(res, 2);
    const G = Math.floor(W / step) + 1;
    const grid = new Float64Array(G * G);
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) grid[j * G + i] = groundAt(ox + i * step, oz + j * step);
    }
    const at = (i, j) => grid[clamp(j, 0, G - 1) * G + clamp(i, 0, G - 1)];

    const sizes = [];
    for (let sz = Math.min(48, Math.floor(W / 3)); sz >= minSize; sz = Math.floor(sz / 1.5)) sizes.push(sz);
    const found = [];
    for (const size of sizes) {
      const half = size / 2 / step;
      for (let j = half; j + half < G; j += 1) {
        for (let i = half; i + half < G; i += 1) {
          let lo = Infinity, hi = -Infinity;
          // 5x5 over the footprint: corners and middle are what decide level.
          for (let b = -2; b <= 2; b++) {
            for (let a = -2; a <= 2; a++) {
              const h = at(Math.round(i + (a * half) / 2), Math.round(j + (b * half) / 2));
              if (h < lo) lo = h;
              if (h > hi) hi = h;
            }
          }
          const drop = hi - lo;
          if (drop > maxDrop) continue;
          const x = ox + i * step, z = oz + j * step;
          // Never straddle the seam: the outer band belongs to the neighbours.
          if (x - size / 2 < ox + SKIRT || x + size / 2 > ox + W - SKIRT) continue;
          if (z - size / 2 < oz + SKIRT || z + size / 2 > oz + W - SKIRT) continue;
          if (mask && islandMask(x - ox, z - oz, seed, W) < 0.95) continue;
          if (opt.avoidWater !== false && o.water) {
            const lv = typeof o.water.levelAt === 'function'
              ? o.water.levelAt(x, z, ctx) : Number(o.water.level ?? 0);
            if (lo < lv) continue;                     // partly under water
          }
          found.push({ x, z, size, y: Math.round(((lo + hi) / 2) * 4) / 4, drop: +drop.toFixed(3) });
        }
      }
    }
    found.sort((a, b) => (b.size - a.size) || (a.drop - b.drop));
    const kept = [];
    for (const f of found) {
      if (kept.length >= want) break;
      const clash = kept.some((k) => Math.abs(k.x - f.x) < (k.size + f.size) / 2
                                  && Math.abs(k.z - f.z) < (k.size + f.size) / 2);
      if (!clash) kept.push(f);
    }
    return kept;
  }

  /** Ground along a straight line, for laying a road, a wall or a bridge: the
   *  heights, the slope between consecutive samples, and whether each point is
   *  under water. A road is chosen by looking at this, not by hoping. */
  function profile(x0, z0, x1, z1, n = 32) {
    const out = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = lerp(x0, x1, t), z = lerp(z0, z1, t);
      const y = groundAt(x, z);
      const wet = o.water
        ? y < (typeof o.water.levelAt === 'function' ? o.water.levelAt(x, z, ctx) : Number(o.water.level ?? 0))
        : false;
      const prev = out[out.length - 1];
      const run = prev ? Math.sqrt((x - prev.x) ** 2 + (z - prev.z) ** 2) : 0;
      out.push({ x: +x.toFixed(2), z: +z.toFixed(2), y: +y.toFixed(2),
                 grade: prev && run > 0 ? +(((y - prev.y) / run) * 100).toFixed(1) : 0, wet });
    }
    return out;
  }

  /** The heights along one boundary, in order. The join test compares these
   *  between neighbours; in tile mode they are baseHeight() by construction. */
  function seam(side) {
    const out = new Float64Array(S);
    for (let k = 0; k < S; k++) {
      if (side === 'north') out[k] = hs[0 * S + k];
      else if (side === 'south') out[k] = hs[(S - 1) * S + k];
      else if (side === 'west') out[k] = hs[k * S + 0];
      else out[k] = hs[k * S + (S - 1)];
    }
    return out;
  }

  return {
    positions: new Float32Array(pos),
    colors: new Float32Array(col),
    tris: pos.length / 9,
    // Water is its own surface so the kit can give it its own material, and so
    // it never lands in the terrain's palette measurement as if it were ground.
    waterPositions: new Float32Array(wpos),
    waterColors: new Float32Array(wcol),
    waterTris: wpos.length / 9,
    chunk: CHUNK, span, width: W, res, edges, seed, cx, cz,
    /* The tone a NEIGHBOUR should blend toward: the band covering ordinary
     * ground, which is the one a viewer reads as "what this kit's floor is". */
    groundColor: (bands.find((b) => b.upTo > 0) ?? bands[bands.length - 1]).color,
    /* What this kit paints at a point, BEFORE any edge blending. A neighbour
     * asks this to blend toward; handing back the blended colour instead would
     * make two neighbours each chase the other. */
    colorAt: (wx, wz) => {
      /* Takes ONLY a position, and works out the height and the slope itself. It
       * has to be a pure function of (x, z): a neighbour calls it while shading
       * its own faces, and if the answer depended on the height THAT block
       * happens to have there, the two sides would mix different values and the
       * seam would not close. */
      const hy = groundAt(wx, wz);
      const ny = Math.cos((slopeAt(wx, wz) * Math.PI) / 180);
      for (let k = features.length - 1; k >= 0; k--) {
        const c = features[k].paint?.(wx, wz, hy, ny, ctx);
        if (c) return c;
      }
      if (cliff && ny < cliffCos) return cliff;
      const lift = flatR > 0 ? preFlat(wx, wz) - rawHeight(wx, wz) : 0;   // see faceColor
      const v = byRelief ? hy - baseHeight(wx, wz, seed) + lift : hy;
      for (const b of bands) if (v <= b.upTo) return b.color;
      return bands[bands.length - 1].color;
    },
    pads,
    heightAt: groundAt,
    flatAreas,
    profile,
    slopeAt,
    scatter,
    seam,
  };
}
/* === END TERRAIN CORE === */

/* ------------------------------------------------------------------ palette */

/* `skirt` is the island's cut side and `rock` is exposed stone. They were one
 * knob, so a composer who browned the skirt browned every steep face inside the
 * island with it, and a sunk pad printed a ruled earth bank across the lawn (kit
 * judge, 2026-10-21). */
const COLORWAYS = {
  'summer-wood': { grass: '#4c8140', meadow: '#77b258', soil: '#5d4430', rock: '#87847c', skirt: '#75563b', water: '#3f8fa8' },
  'deep-pine':   { grass: '#2f4f2e', meadow: '#3d6b34', soil: '#3a2a1e', rock: '#57544e', skirt: '#5d4430', water: '#2f6f86' },
  'autumn-dry':  { grass: '#6f8f3c', meadow: '#c8d98a', soil: '#75563b', rock: '#a3a099', skirt: '#8c6a47', water: '#63b3c4' },
  'high-moor':   { grass: '#3d6b34', meadow: '#8fa84a', soil: '#4a3527', rock: '#bcb9b1', skirt: '#5d4430', water: '#9fd8dd' },
};
export const presets = COLORWAYS;

const ZONES = ['grass', 'meadow', 'soil', 'rock', 'skirt', 'water'];

/* ------------------------------------------------------------------- params */

/* Hero shot elevation. Terrain is a horizontal surface, and the house 18
 * degrees barely sees one: the landforms compress into a smear and the
 * catalogue thumbnail sells nothing. 28 shows the relief and still reads as
 * a three-quarter view rather than a map. */
export const view = { heroEl: 28 };

export const params = {
  colorway: {
    type: 'choice', default: 'summer-wood', label: 'Colorway',
    options: Object.keys(COLORWAYS),
    describe: 'Curated kit schemes. summer-wood is mid-green grass over brown soil; deep-pine darkens everything for old dense forest floor; autumn-dry bleaches the meadow to straw; high-moor pairs cool grass with pale exposed stone.',
  },
  edges: {
    type: 'choice', default: 'island', label: 'Edges', affects: 'geometry',
    options: ['island', 'tile'],
    describe: 'island cuts the chunk to an irregular floating landmass: its outline is one smooth curve, and under it a faceted earth bank leans in beneath a turf lip and closes in a shallow hanging underside, which is how one piece of ground is presented on its own. tile keeps the full 64 x 64 m square and forces the outer 4 m to the shared world field, so this chunk joins any other kit\'s terrain edge to edge with no crack.',
  },
  res: {
    type: 'choice', default: 1, label: 'Detail', affects: 'geometry',
    options: [4, 2, 1, 0.5],
    describe: 'Metres per quad. 4 is coarse faceted ground, 2 is a mid read, 1 resolves the stream banks and the boulder lumps properly and is the default. Two blocks can only be joined at the SAME setting. The island\'s outline and its bank are the same curve at every setting.',
  },
  span: {
    type: 'range', default: 2, min: 1, max: 4, step: 1, label: 'Size', affects: 'geometry',
    describe: 'How many 64m chunks across the block is: 1 is a single 64x64m chunk, 4 is 256x256m and sixteen times the ground. Size and detail share one triangle budget, so past 2 the vertex pitch coarsens to hold it — dragging this up buys more ground, not more of both. Any size joins any other, because the outer edge still lands on chunk lines and still matches the shared world field there.',
  },
  erosion: {
    type: 'range', default: 0, min: 0, max: 1, step: 0.05, label: 'Erosion', affects: 'geometry',
    describe: 'Weathers the landforms after they are built: valleys cut down and smooth out while crests stay sharp, which is what distinguishes ground that water has worked on from ground that noise made. Detail dies on the steep faces and survives in the flats, so raising this reads as age rather than as more noise. At 1 it moves the ground by about 3m either way and lowers the average by around a metre, because erosion removes material. The block edges are untouched at any setting, so an eroded block still joins its neighbours exactly.',
  },
  flatten: {
    type: 'range', default: 0, min: 0, max: 1, step: 0.05, label: 'Level clearing', affects: 'geometry',
    describe: 'Clears a LEVEL AREA IN THE MIDDLE of the block for a town, a village or a base to stand on, and leaves the landscape around it alone. The number is the size of that clearing: 0 is none, 0.5 is a circle roughly a third of the block across, 1 is as large as it can go without touching the edges. Its rim is soft, so the ground rises out of the clearing rather than stepping. It levels the WORLD\'s slope as well as this kit\'s features, which is what makes it genuinely buildable: everything else in the kit is flat-bottomed and assumes level ground. The block\'s edges are never touched at any setting, so a levelled block still joins its neighbours exactly.',
  },
  relief: {
    type: 'range', default: 1, min: 0, max: 1.8, step: 0.05, label: 'Relief', affects: 'geometry',
    describe: 'Overall vertical exaggeration of everything this kit adds over the shared world field. 0 leaves bare rolling ground, 1 gives hillocks standing 3-5 m proud with a stream cut through them, 1.8 makes steep wooded hills with a gorge.',
  },
  hillocks: {
    type: 'range', default: 1, min: 0, max: 1.6, step: 0.05, label: 'Hillocks', affects: 'geometry',
    describe: 'Strength of the soft rounded rises that break up the forest floor, up to about 5.6 m at 1. Below 1 the same rises get lower; above 1 they get taller and smaller knolls come up between them as well, about 14 m apart and 2.6 m tall at 1.6, on about a third of the floor on any block. Every rise standing more than a metre proud is painted in the meadow tone on its crown and gentler flanks, so this knob raises the meadow with the ground: on the composition island, from 0.3% of the top at 1 to about a quarter at 1.3 and above (glades off).',
  },
  river: {
    type: 'range', default: 1, min: 0, max: 1.8, step: 0.05, label: 'River', affects: 'geometry',
    describe: 'Size of the watercourse crossing the ground: at 1 the channel reaches about 7 m wide and 2.8 m deep at its mouth, with graded banks either side. The course is TRACED downhill through the world, so it always flows somewhere and it widens and deepens as it goes, and the water in it is a real surface that falls along the valley and stays level across it. 0 removes the river and leaves unbroken ground.',
  },
  boulders: {
    type: 'range', default: 1, min: 0, max: 1.6, step: 0.05, label: 'Boulder fields', affects: 'geometry',
    describe: 'Patches of lumpy exposed bedrock pushing through the soil, clustered rather than spread evenly. They read as rock rather than grass and give the scatter points somewhere convincing to put loose stones.',
  },
  glades: {
    type: 'range', default: 0.5, min: 0, max: 1, step: 0.05, label: 'Glades', affects: 'geometry',
    describe: 'Sunlit glades opening in the forest floor, painted in the meadow tone: patches about 6 to 12 m across, a fifth to a third of the open ground at 0.5, none at 0, about half at 1. Paint only: the ground keeps its shape. They stay off slopes steeper than about 22 degrees, out of the stream bed and out of hollows more than 0.8 m deep.',
  },
  grass: {
    type: 'color', default: '#4c8140', label: 'Grass',
    describe: 'Albedo of the ordinary forest floor, the largest area in the model. One flat matte tone.',
  },
  meadow: {
    type: 'color', default: '#77b258', label: 'Meadow',
    describe: 'Albedo of the lighter open growth where more light reaches the ground: the crown and upper flanks of every hillock standing more than a metre proud, the glades, and anything raised more than 3 m. Also the turf lip along the island edge wherever the top above it is meadow.',
  },
  soil: {
    type: 'color', default: '#5d4430', label: 'Bare soil',
    describe: 'Albedo of the earth exposed along the stream banks and in the hollows, where nothing grows.',
  },
  rock: {
    type: 'color', default: '#87847c', label: 'Rock',
    describe: 'Albedo of exposed stone: every face on the ground steeper than 40 degrees, the boulder fields, the odd stone in the island\'s bank, and (a fifth darker, being in shadow) the bedrock keel at the bottom of its underside. It no longer paints the island\'s cut side, which is Island bank.',
  },
  skirt: {
    type: 'color', default: '#75563b', label: 'Island bank',
    describe: 'Albedo of the island\'s cut side: the faceted earth bank under the turf lip. Its lower course and the hanging underside take two darker steps of the same earth. It never paints the top of the ground, so it can be any earth without browning the steep faces inside the island.',
  },
  water: {
    type: 'color', default: '#3f8fa8', label: 'River water',
    describe: 'Albedo of the river surface. It is a separate mesh sitting on the water line, not a colour on the bed, so it stays flat across the channel however rough the bed under it is.',
  },
};

/* ------------------------------------------------------------------ helpers */

const HILL_A = 5.6;                                   // metres of hillock at relief 1, hillocks 1
const KNOLL_A = 2.6;                                  // metres of knoll at relief 1, hillocks 1.6
const HILL_MEADOW = 1.0;                              // metres proud before a hillock is meadow
const MEADOW_COS = Math.cos((32 * Math.PI) / 180);   // and no steeper than this
const GLADE_COS = Math.cos((22 * Math.PI) / 180);
const CLIFF_ANGLE = 40;

/** Soft rounded rises. Gated the same way the reef gates its outcrops, so the
 *  ground between them stays at the shared field rather than being lifted. */
function hillAt(x, z, c) {
  /* The gate has to leave the ground ALONE over about half the block. At
   * (n - 0.46) / 0.34 it fired almost everywhere: median relief came out at
   * 1.99 m and 49% of the ground crossed into the meadow band, so the whole
   * island read as one raised lawn instead of hillocks rising out of grass. */
  const n = c.fbm(x / 26, z / 26, c.seed + 71, 3);
  return c.smooth(c.clamp((n - 0.58) / 0.3, 0, 1));
}

/** Knolls: the smaller rises the knob adds past 1, between the hillocks.
 *
 *  The hillocks' footprint is fixed by position, so on a chunk where their noise
 *  runs low no setting grew a rise or the meadow on one: the owner's island has
 *  3% of its floor in hillock and 0.1% of its top was meadow at 1.6. Opening
 *  that gate instead lifted the whole default block (median relief 3.06 m, 66%
 *  of it raised at 1.6). A second family at 14 m with its own gate rises the
 *  same on any chunk, on about a third of the floor, and leaves the rest alone. */
function knollAt(x, z, c) {
  const n = c.fbm(x / 14, z / 14, c.seed + 73, 2);
  /* 2.6 m over a 0.32 ramp: at 3.2 m over 0.25 their flanks ran past 40 degrees,
   * painted rock, and 1.6 carried less meadow than 1.3. */
  return c.smooth(c.clamp((n - 0.64) / 0.32, 0, 1));
}

/** Lumpy bedrock, clustered into patches. */
function boulderAt(x, z, c) {
  const patch = c.smooth(c.clamp((c.fbm(x / 44, z / 44, c.seed + 907, 2) - 0.62) / 0.2, 0, 1));
  if (patch <= 0) return 0;
  return patch * c.ridge(x / 6, z / 6, c.seed + 133, 2);
}

/** Where the canopy opens. 13 m, not the 19 first tried: at 19 the owner's
 *  64 m island saw two cycles and its glade share swung 37% to 58% between
 *  chunks at the same setting. Measured spread at 13 m, 3 octaves: p25 0.26 to
 *  0.51, p80 0.77 to 0.85 across the default and the composition chunks. */
function gladeAt(x, z, c) {
  return c.fbm(x / 13, z / 13, c.seed + 1303, 3);
}

/* ------------------------------------------------------------- THE ISLAND
 *
 * THE OUTLINE IS ONE CURVE, AND THE BANK HANGS FROM IT.
 *
 * The core keeps or drops whole quads, so its island outline is a staircase at
 * the grid pitch, and every wall it drops from that outline is a cell-wide facet
 * turned 90 degrees from its neighbour. Lit from one side, those alternate light
 * and dark: at res 0.5 the whole south edge of the kit's hero was a vertical
 * barcode of brown fins, and so was every side view (kit judge, 2026-10-21). The
 * underside under it was one flat plate.
 *
 * So the island's ground mesh is built here. Heights are the core's, read
 * through heightAt() at the core's own vertex grid, so the top is exactly the
 * surface every query, pad and placement already uses; only where the ground
 * STOPS is decided here, and what hangs under it.
 *
 * The outline is the same mask the core thresholds, read as a radius per
 * bearing (the alpine kit's answer to the same fault): along each bearing the
 * OUTERMOST point the mask reaches, a hair past its zero line so the old island
 * still fits inside, then closed round the circle (a running maximum, then a
 * narrower running mean). A curve r = R(bearing) never crosses itself and meets
 * every bearing once, and the closing fills any inlet narrower than about five
 * degrees, which is where the old rim folded into slots.
 *
 * Knob-free: the island is the same shape at every setting of every slider,
 * and only the block's size and the seed move it. */
const OUT_NA = 720;
const OUT_MARGIN = 0.02;      // half-widths past the mask's zero line
const OUT_WALL = 55;          // degrees the outline may run off the circle round the middle
const _outlines = new Map();
function outlineOf(W, seed) {
  const key = `${W},${seed}`;
  let o = _outlines.get(key);
  if (o) return o;
  const half = CHUNK / 2;
  // The core's islandMask before its clamp, in half-widths of the normalised block.
  const f = (u, v) => 0.48 + fbm(u / 17, v / 17, (seed | 0) + 4241, 3) * 0.34
    - Math.hypot(u - half, v - half) / half + OUT_MARGIN;
  const raw = new Float64Array(OUT_NA);
  for (let a = 0; a < OUT_NA; a++) {
    const th = (a / OUT_NA) * Math.PI * 2, ca = Math.cos(th), sa = Math.sin(th);
    const at = (r) => f(half + ca * r * half, half + sa * r * half);
    const rMax = 0.97 / Math.max(Math.abs(ca), Math.abs(sa));
    let r = rMax;
    while (r > 0.25 && at(r) < 0) r -= 0.01;
    let lo = r, hi = Math.min(rMax, r + 0.01);
    for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2; if (at(m) >= 0) lo = m; else hi = m; }
    raw[a] = lo;
  }
  const close = (src, w, op) => {
    const out = new Float64Array(OUT_NA);
    for (let a = 0; a < OUT_NA; a++) {
      let v = op === 'max' ? -Infinity : 0;
      for (let k = -w; k <= w; k++) {
        const s = src[(a + k + OUT_NA) % OUT_NA];
        v = op === 'max' ? Math.max(v, s) : v + s;
      }
      out[a] = op === 'max' ? v : v / (2 * w + 1);
    }
    return out;
  };
  const R = close(close(raw, 10, 'max'), 6, 'mean');
  /* NO WALL STEEPER THAN OUT_WALL off the circle. An inlet the closing leaves
   * open can still have sides running nearly straight out from the middle, and
   * along such a side the rim's bearing hardly moves: the bank's facets, which
   * may only be anchored where the bearing has moved on, stretched into one 5 m
   * fan there, and a foot set in "toward the middle" ran along the rim instead of
   * under it. Only ever pushed OUT, so every point of the old island is still on
   * this one. */
  const slope = Math.tan((OUT_WALL * Math.PI) / 180) * ((Math.PI * 2) / OUT_NA);
  for (let pass = 0; pass < 3; pass++) {
    for (let a = 0; a < 2 * OUT_NA; a++) {
      const i = a % OUT_NA, prev = R[(i + OUT_NA - 1) % OUT_NA];
      R[i] = Math.max(R[i], prev * (1 - slope));
    }
    for (let a = 2 * OUT_NA - 1; a >= 0; a--) {
      const i = a % OUT_NA, next = R[(i + 1) % OUT_NA];
      R[i] = Math.max(R[i], next * (1 - slope));
    }
  }
  const Rat = (th) => {
    let q = (th / (Math.PI * 2)) * OUT_NA;
    q -= Math.floor(q / OUT_NA) * OUT_NA;
    const a0 = Math.floor(q) % OUT_NA, fr = q - Math.floor(q);
    return R[a0] + (R[(a0 + 1) % OUT_NA] - R[a0]) * fr;
  };
  o = {
    /** Metres INSIDE the outline at a block-local point, along its bearing. */
    inside: (lx, lz) => {
      const u = (lx * CHUNK) / W - half, v = (lz * CHUNK) / W - half;
      return (Rat(Math.atan2(v, u)) - Math.hypot(u, v) / half) * (W / 2);
    },
    /** Metres from the island's middle to the outline on a bearing. */
    radius: (th) => Rat(th) * (W / 2),
  };
  _outlines.set(key, o);
  return o;
}

/* The cut side, in metres. The slab floor is the core's: SKIRT_D under the shared
 * field, so the bank is as deep as the core's wall was and tilts with the world. */
const SKIRT_D = 2.5;
const LIP = 0.35;             // turf showing at the top of the bank
const FACET = 2.6;            // metres of rim per bank facet
const BELLY = 0.17;           // the underside's sag at the middle, per metre of island radius
const KEEL = 0.6;             // the rock core: the inner share of the underside's radius

/**
 * The island's ground: the core's vertex grid clipped along the outline, a turf
 * lip, a bank of two leaning courses of facets, and a faceted underside hanging
 * from the slab floor. One closed solid, every edge shared by exactly two faces.
 */
function islandGround(k) {
  const { t, W, ox, oz, seed, out, paint, meadowField, tone } = k;
  const R = t.res, NQ = Math.round(W / R), S = NQ + 1;
  const mx = ox + W / 2, mz = oz + W / 2;
  const floorAt = (x, z) => baseHeight(x, z, seed) - SKIRT_D;
  const H = (x, z) => t.heightAt(x, z);
  const TAU = Math.PI * 2;

  /* Signed metres inside the outline at every grid vertex, made ONE piece. The
   * curve is smooth at grid scale, so this is belt and braces: a hole the
   * interpolation opened is filled and a speck it left offshore is dropped, so
   * the rim below is always exactly one loop. Neighbours are the triangulation's
   * own edges, diagonal included. */
  const Mv = new Float64Array(S * S);
  /* And no grid vertex within a fifth of a cell of the curve. Where the curve
   * grazes a vertex, the cuts on the edges round it land centimetres apart, the
   * rim gets a segment 3 cm long, and the lip strip and bank facet hung from it
   * are slivers whose normals swing off their neighbours': a thin bright line on
   * the bank (168 of 755 upper-course facets under 5% thick at res 0.5). Pushed
   * off, the curve moves by at most that fifth of a cell. */
  const EPS = 0.18 * R;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const m = out.inside(i * R, j * R);
      Mv[j * S + i] = m >= EPS || m <= -EPS ? m : m >= 0 ? EPS : -EPS;
    }
  }
  {
    const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]];
    const flood = (q0, ok, seen) => {
      const st = [q0], list = [];
      seen[q0] = 1;
      while (st.length) {
        const q = st.pop();
        list.push(q);
        const i = q % S, j = (q - i) / S;
        for (const [a, b] of NB) {
          const ii = i + a, jj = j + b;
          if (ii < 0 || jj < 0 || ii >= S || jj >= S) continue;
          const d = jj * S + ii;
          if (!seen[d] && ok(d)) { seen[d] = 1; st.push(d); }
        }
      }
      return list;
    };
    const seaO = new Uint8Array(S * S);
    for (let e = 0; e < S; e++) {
      for (const q of [e, (S - 1) * S + e, e * S, e * S + S - 1]) if (!seaO[q] && Mv[q] < 0) flood(q, (d) => Mv[d] < 0, seaO);
    }
    for (let q = 0; q < S * S; q++) if (Mv[q] < 0 && !seaO[q]) Mv[q] = 1e-3;
    const seenI = new Uint8Array(S * S), pieces = [];
    for (let q = 0; q < S * S; q++) if (Mv[q] >= 0 && !seenI[q]) pieces.push(flood(q, (d) => Mv[d] >= 0, seenI));
    pieces.sort((a, b) => b.length - a.length);
    for (let n = 1; n < pieces.length; n++) for (const q of pieces[n]) Mv[q] = -1e-3;
  }

  // Vertices, and faces as vertex triples with one colour each.
  const VX = [], VY = [], VZ = [];
  const addV = (x, y, z) => { VX.push(x); VY.push(y); VZ.push(z); return VX.length - 1; };
  const FT = [], FC = [];
  const gridV = new Int32Array(S * S).fill(-1);
  const gv = (q) => {
    if (gridV[q] < 0) {
      const i = q % S, j = (q - i) / S, x = ox + i * R, z = oz + j * R;
      gridV[q] = addV(x, H(x, z), z);
    }
    return gridV[q];
  };
  /* No cut lands within 5% of a grid vertex: a thinner piece is a sliver the
   * closure check calls degenerate. Taken from the lower index so the two faces
   * either side of an edge, and the water over it, agree on the point. */
  const pin = (s) => (s < 0.05 ? 0.05 : s > 0.95 ? 0.95 : s);
  const cutOf = (qa, qb) => {
    const lo = qa < qb ? qa : qb, hi = qa < qb ? qb : qa;
    return [lo, hi, pin(Mv[lo] / (Mv[lo] - Mv[hi]))];
  };
  const cuts = new Map();
  const cut = (qa, qb) => {
    const [lo, hi, s] = cutOf(qa, qb);
    const key = lo * S * S + hi;
    let v = cuts.get(key);
    if (v === undefined) {
      const a = gv(lo), b = gv(hi);
      v = addV(VX[a] + (VX[b] - VX[a]) * s, VY[a] + (VY[b] - VY[a]) * s, VZ[a] + (VZ[b] - VZ[a]) * s);
      cuts.set(key, v);
    }
    return v;
  };

  /* Every face but the top's is oriented by a hint: which way its front should
   * look. The bank and the underside are built ring by ring, and a hint cannot
   * get a winding wrong the way bookkeeping can. */
  const faceTo = (a, b, c, col, hx, hy, hz) => {
    const ux = VX[b] - VX[a], uy = VY[b] - VY[a], uz = VZ[b] - VZ[a];
    const wx = VX[c] - VX[a], wy = VY[c] - VY[a], wz = VZ[c] - VZ[a];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (nx * hx + ny * hy + nz * hz < 0) FT.push(a, c, b); else FT.push(a, b, c);
    FC.push(col);
  };
  /* The top keeps the core's winding (a, b, c) = (i,j), (i,j+1), (i+1,j+1), which
   * faces up, and takes its colour as the core decides one: from the face's own
   * centroid and normal, told which side of the meadow edge it lies on. */
  const topFace = (a, b, c, side) => {
    const ux = VX[b] - VX[a], uy = VY[b] - VY[a], uz = VZ[b] - VZ[a];
    const wx = VX[c] - VX[a], wy = VY[c] - VY[a], wz = VZ[c] - VZ[a];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    FT.push(a, b, c);
    FC.push(paint((VX[a] + VX[b] + VX[c]) / 3, (VZ[a] + VZ[b] + VZ[c]) / 3, (VY[a] + VY[b] + VY[c]) / 3, ny / len, side));
  };
  const plan2 = (p, q) => (VX[p] - VX[q]) ** 2 + (VZ[p] - VZ[q]) ** 2;
  const tops = [];
  const clip = (q0, q1, q2) => {
    const q = [q0, q1, q2], inn = q.map((g) => Mv[g] >= 0);
    const n = inn[0] + inn[1] + inn[2];
    if (n === 0) return;
    if (n === 3) { tops.push(gv(q0), gv(q1), gv(q2)); return; }
    const odd = inn[1] === inn[2] ? 0 : inn[0] === inn[2] ? 1 : 2;   // the corner on its own
    const L = q[odd], B = q[(odd + 1) % 3], C = q[(odd + 2) % 3];
    const P = cut(L, B), Q = cut(L, C);
    if (n === 1) { tops.push(gv(L), P, Q); return; }               // only that corner is in
    const b = gv(B), c = gv(C);                                     // only that corner is out
    if (plan2(P, c) <= plan2(b, Q)) tops.push(P, b, c, P, c, Q); else tops.push(P, b, Q, b, c, Q);
  };
  for (let j = 0; j < NQ; j++) {
    for (let i = 0; i < NQ; i++) {
      const a = j * S + i, b = a + S, c = a + S + 1, d = a + 1;
      if (Math.max(Mv[a], Mv[b], Mv[c], Mv[d]) < 0) continue;
      clip(a, b, c);
      clip(a, c, d);
    }
  }

  /* THE MEADOW EDGE, cut along its own contour.
   *
   * Painted per face, a glade's edge is a staircase of half-quads, which on open
   * level ground is the whole of what the eye follows: every glade came out a
   * pixelated blob. Here the meadow's field (the glades' and the hillock crowns',
   * whichever is higher) is read at the vertices, every edge it changes sign
   * along gets a cut at the crossing, shared by the faces either side, and each
   * face is split there, so the edge is a polyline of straight runs. A face then
   * paints the meadow only on the side the field says, and only if it is level
   * enough to carry it. The tile keeps the core's per-face paint. */
  const EK = 2097152;
  {
    const mVal = new Map();
    const mAt = (v) => {
      let m = mVal.get(v);
      if (m === undefined) { m = meadowField(VX[v], VZ[v]); mVal.set(v, m); }
      return m;
    };
    const mCuts = new Map();
    const mCut = (a, b) => {
      const lo = a < b ? a : b, hi = a < b ? b : a, key = lo * EK + hi;
      let v = mCuts.get(key);
      if (v === undefined) {
        const ml = mAt(lo), mh = mAt(hi);
        const s = Math.min(0.9, Math.max(0.1, ml / (ml - mh)));
        v = addV(VX[lo] + (VX[hi] - VX[lo]) * s, VY[lo] + (VY[hi] - VY[lo]) * s, VZ[lo] + (VZ[hi] - VZ[lo]) * s);
        mCuts.set(key, v);
      }
      return v;
    };
    for (let f = 0; f < tops.length; f += 3) {
      const q = [tops[f], tops[f + 1], tops[f + 2]], on = q.map((v) => mAt(v) >= 0);
      const n = on[0] + on[1] + on[2];
      if (n === 0 || n === 3) { topFace(q[0], q[1], q[2], n ? 1 : -1); continue; }
      const odd = on[1] === on[2] ? 0 : on[0] === on[2] ? 1 : 2;
      const L = q[odd], B = q[(odd + 1) % 3], C = q[(odd + 2) % 3];
      const P = mCut(L, B), Q = mCut(L, C), sL = on[odd] ? 1 : -1;
      topFace(L, P, Q, sL);
      if (plan2(P, C) <= plan2(B, Q)) { topFace(P, B, C, -sL); topFace(P, C, Q, -sL); }
      else { topFace(P, B, Q, -sL); topFace(B, C, Q, -sL); }
    }
  }
  const topN = FC.length;

  /* THE RIM: the top's edges that no other top face shares, chained into its
   * one loop and turned so the bearing about the island's middle increases
   * along it. Each edge remembers the colour of the face it bounds, which is
   * the turf the lip under it shows. */
  const dirE = new Set();
  for (let f = 0; f < topN; f++) for (let e = 0; e < 3; e++) dirE.add(FT[3 * f + e] * EK + FT[3 * f + ((e + 1) % 3)]);
  const nextV = new Map(), edgeCol = new Map();
  for (let f = 0; f < topN; f++) {
    for (let e = 0; e < 3; e++) {
      const u = FT[3 * f + e], v = FT[3 * f + ((e + 1) % 3)];
      if (dirE.has(v * EK + u)) continue;
      nextV.set(u, v);
      edgeCol.set(u, FC[f]);
    }
  }
  let loop = [];
  {
    const start = nextV.keys().next().value;
    let v = start;
    do { loop.push(v); v = nextV.get(v); } while (v !== start && loop.length <= nextV.size);
  }
  const segCol = (a, b) => (nextV.get(a) === b ? edgeCol.get(a) : edgeCol.get(b));
  const ang = (v) => Math.atan2(VZ[v] - mz, VX[v] - mx);
  const wrap = (d) => (d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d);
  {
    let turn = 0;
    for (let i = 0; i < loop.length; i++) turn += wrap(ang(loop[(i + 1) % loop.length]) - ang(loop[i]));
    if (turn < 0) loop = loop.reverse();
  }
  const nL = loop.length;
  const rim = (i) => loop[((i % nL) + nL) % nL];

  // Outward in plan at rim vertex i, from the chord either side of it.
  const outAt = (i, w = 2) => {
    const a = rim(i - w), b = rim(i + w);
    const tx = VX[b] - VX[a], tz = VZ[b] - VZ[a], l = Math.hypot(tx, tz) || 1;
    return [tz / l, -tx / l];
  };

  /* ANCHORS: one bank facet per FACET metres of rim. Taken only where the
   * bearing has passed every rim vertex before it, so the facets under the lip
   * march round the island in order even where the interpolated rim wobbles. */
  const beta = new Float64Array(nL + 1), arc = new Float64Array(nL + 1);
  beta[0] = ang(rim(0));
  for (let i = 1; i <= nL; i++) {
    const a = rim(i - 1), b = rim(i);
    beta[i] = beta[i - 1] + wrap(ang(b) - ang(a));
    arc[i] = arc[i - 1] + Math.hypot(VX[b] - VX[a], VZ[b] - VZ[a]);
  }
  const SP = Math.max(FACET, 1.2 * R);
  const anc = [0];
  {
    let best = beta[0], last = 0;
    for (let i = 1; i < nL; i++) {
      if (beta[i] <= best) continue;
      best = beta[i];
      if (arc[i] - arc[last] < SP) continue;
      if (arc[nL] - arc[i] < 0.6 * SP || beta[nL] - beta[i] < 0.02) break;
      anc.push(i);
      last = i;
    }
  }
  const Nc = anc.length;
  const spanEnd = (k) => (k + 1 < Nc ? anc[k + 1] : nL);
  const spanMid = (k) => anc[k] + Math.floor((spanEnd(k) - anc[k] + 1) / 2);
  const hj = (k, salt) => hash2(Math.round(beta[anc[k]] * 1000), salt, seed + 811);

  /* THE LIP: the turf, LIP deep under the rim and in the colour of the ground
   * above it, so the edge of the lawn reads as a sod layer with thickness rather
   * than as paint stopping at a line. Held to a third of the height over the
   * floor where a cut has brought the ground down to it.
   *
   * Its foot runs STRAIGHT from anchor to anchor, not under every rim vertex.
   * Hung from the rim's own vertices, the bank facet below was a fan of thin
   * triangles each turned to its own short rim segment, and each caught the
   * light its own way: fine vertical streaks down the bank, the barcode again
   * at a tenth of the scale. On a straight foot every triangle of a fan lies in
   * one plane, so the facet shades as one. */
  const lipAt = (v) => VY[v] - Math.min(LIP, 0.35 * (VY[v] - floorAt(VX[v], VZ[v])));
  const lip = new Array(nL);
  for (let k = 0; k < Nc; k++) {
    const s = anc[k], e = spanEnd(k), a = rim(s), b = rim(e);
    const ya = lipAt(a), yb = lipAt(b), run = arc[e] - arc[s] || 1;
    for (let i = s; i < e; i++) {
      const f = (arc[i] - arc[s]) / run;
      lip[i] = addV(VX[a] + (VX[b] - VX[a]) * f, Math.min(ya + (yb - ya) * f, VY[rim(i)] - 0.1), VZ[a] + (VZ[b] - VZ[a]) * f);
    }
  }
  const L = (i) => lip[((i % nL) + nL) % nL];
  for (let i = 0; i < nL; i++) {
    const a = rim(i), b = rim(i + 1);
    const hx = VZ[b] - VZ[a], hz = -(VX[b] - VX[a]);
    const col = segCol(a, b);
    faceTo(a, L(i), L(i + 1), col, hx, 0, hz);
    faceTo(a, L(i + 1), b, col, hx, 0, hz);
  }

  /* THE BANK, two courses. The upper runs from the lip to a ring under each
   * anchor, half a metre to a metre in and about half way down; the lower
   * zig-zags from there to a foot ring on the slab floor, set between the
   * anchors and in again, so every facet is a big flat triangle leaning under
   * the landmass and no two neighbours face the same way. The upper course is
   * the bank earth, the lower a darker step of it. */
  const R2 = [], R2in = [];
  for (let k = 0; k < Nc; k++) {
    const i = anc[k], A = rim(i);
    const [nx, nz] = outAt(i);
    const inset = 0.45 + 0.45 * hj(k, 1);
    const x = VX[A] - nx * inset, z = VZ[A] - nz * inset;
    let lo = Infinity, hi = -Infinity;
    for (let q = spanMid((k + Nc - 1) % Nc) - (k === 0 ? nL : 0); q <= spanMid(k); q++) {
      lo = Math.min(lo, VY[L(q)]);
      hi = Math.max(hi, VY[L(q)]);
    }
    const fl = floorAt(x, z);
    let y = fl + (lo - fl) * (0.36 + 0.24 * hj(k, 2));
    /* Under a lip that falls steeply along the rim (where a channel cuts it), an
     * apex just under the lowest point left the facet from the high end tilted
     * UP, a brown sliver lying on the lawn; the fall again keeps it under. */
    y = Math.min(y, lo - 0.12 - (hi - lo), H(x, z) - 0.3);
    R2.push(addV(x, y, z));
    R2in.push(inset);
  }
  const phi = [], R3 = [], rho3 = [];
  const rad = (v) => Math.hypot(VX[v] - mx, VZ[v] - mz);
  for (let k = 0; k < Nc; k++) {
    const a = (beta[anc[k]] + beta[spanEnd(k)]) / 2;
    /* In from the upper course's OWN vertices either side, not only from the
     * curve: at res 4 the rim sits up to 0.7 m off the curve, and a foot set in
     * from the curve came level with the ring above it, so the facet between
     * them tilted up out of the bank. */
    const r = Math.min(out.radius(a) - (R2in[k] + R2in[(k + 1) % Nc]) / 2, rad(R2[k]), rad(R2[(k + 1) % Nc]))
      - (0.7 + 0.9 * hj(k, 3));
    const x = mx + Math.cos(a) * r, z = mz + Math.sin(a) * r;
    let y = floorAt(x, z) - 0.3 * hj(k, 4);
    y = Math.min(y, VY[R2[k]] - 0.15, VY[R2[(k + 1) % Nc]] - 0.15, H(x, z) - 0.5);
    phi.push(a);
    rho3.push(r);
    R3.push(addV(x, y, z));
  }
  /* Stones in the earth: a few clustered facets of the lower course take the
   * rock colour, so the cut side reads as earth with stone in it rather than as
   * one brown sheet. Few: picked per facet, a stone is a whole facet, and at one
   * in five they read as shards scattered over the bank. */
  const stoneAt = (x, z) => fbm(x / 6.5, z / 6.5, seed + 2311, 2);
  const cen = (a, b, c) => [(VX[a] + VX[b] + VX[c]) / 3, (VZ[a] + VZ[b] + VZ[c]) / 3];
  for (let k = 0; k < Nc; k++) {
    const s = anc[k], e = spanEnd(k), m = spanMid(k);
    const A2 = R2[k], B2 = R2[(k + 1) % Nc];
    const [hx, hz] = outAt(m, 3);
    for (let i = s; i < m; i++) faceTo(L(i), L(i + 1), A2, tone.skirt, hx, -0.3, hz);
    for (let i = m; i < e; i++) faceTo(L(i), L(i + 1), B2, tone.skirt, hx, -0.3, hz);
    faceTo(L(m), B2, A2, tone.skirt, hx, -0.3, hz);
    const ca = Math.cos(phi[k]), sa = Math.sin(phi[k]);
    const lower = (a, b, c) => { const [x, z] = cen(a, b, c); return stoneAt(x, z) > 0.86 ? tone.stone : tone.deep; };
    faceTo(A2, B2, R3[k], lower(A2, B2, R3[k]), ca, -0.6, sa);
    const C3 = R3[(k + 1) % Nc];
    const nb = (phi[k] + phi[(k + 1) % Nc] + (k + 1 === Nc ? TAU : 0)) / 2;
    faceTo(R3[k], B2, C3, lower(R3[k], B2, C3), Math.cos(nb), -0.6, Math.sin(nb));
  }

  /* THE UNDERSIDE, a shallow faceted belly hanging from the slab floor: rings
   * inside the foot, each a little deeper, down to a point under the middle,
   * sagging BELLY of the island's radius there. A ring per six metres of
   * radius and a vertex count shrinking with it, so no facet is a long thin
   * sliver (a centroid fan made them 60 m by 1 m on the reef), and seven tenths
   * of the foot's count from the first ring in: at the foot's own spacing the
   * facets came out narrow and radial and the underside read as a starburst.
   * Each ring is zipped to the next by bearing, which a curve r = R(bearing)
   * makes safe. */
  const rhoAt = (a) => {
    // the foot ring's radius on a bearing, between the two foot vertices round it
    let rel = a - phi[0];
    rel -= Math.floor(rel / TAU) * TAU;
    let k = 0;
    while (k + 1 < Nc && phi[k + 1] - phi[0] <= rel) k++;
    const a0 = phi[k] - phi[0], a1 = k + 1 < Nc ? phi[k + 1] - phi[0] : TAU;
    const r0 = rho3[k], r1 = rho3[(k + 1) % Nc];
    return r0 + (r1 - r0) * ((rel - a0) / Math.max(1e-9, a1 - a0));
  };
  let rmean = 0;
  for (const r of rho3) rmean += r / Nc;
  const sag = BELLY * rmean;
  /* THE KEEL. The deepest part of the belly is bedrock, a ragged grey core the
   * earth wraps: from below, two tones that say what the island is made of.
   * Stones scattered facet by facet instead came out as long grey shards
   * radiating over the whole underside, and a keel decided per facet by its
   * own radius as a spiky star. So it is decided per RING: `fr` is how far out
   * the ring band lies, and only the band the keel's edge crosses is broken up
   * facet by facet. */
  const under = (a, b, c, fr) => {
    const [x, z] = cen(a, b, c);
    return fr - 0.24 * (stoneAt(x, z) - 0.5) < 1 - KEEL ? tone.keel : tone.under;
  };
  const zip = (A, aA, B, aB, fr) => {
    const nA = A.length, nB = B.length, base = aA[0];
    const rel = (a) => { const r = (a - base) % TAU; return r < 0 ? r + TAU : r; };
    const rA = aA.map(rel), rB0 = aB.map(rel);
    let s0 = 0;
    for (let m = 1; m < nB; m++) if (rB0[m] < rB0[s0]) s0 = m;
    const Bs = [], rB = [];
    for (let m = 0; m < nB; m++) { Bs.push(B[(s0 + m) % nB]); rB.push(rB0[(s0 + m) % nB]); }
    let i = 0, j = 0;
    while (i < nA || j < nB) {
      const an = i < nA ? (i + 1 < nA ? rA[i + 1] : TAU) : Infinity;
      const bn = j < nB ? (j + 1 < nB ? rB[j + 1] : rB[0] + TAU) : Infinity;
      if (an <= bn) {
        const a = A[i % nA], b = A[(i + 1) % nA], c = Bs[j % nB];
        faceTo(a, b, c, under(a, b, c, fr), 0, -1, 0);
        i++;
      } else {
        const a = A[i % nA], b = Bs[(j + 1) % nB], c = Bs[j % nB];
        faceTo(a, b, c, under(a, b, c, fr), 0, -1, 0);
        j++;
      }
    }
  };
  const J = Math.max(3, Math.min(12, Math.round(rmean / 6)));
  let ringV = R3, ringA = phi, frOut = 1;
  for (let j = 1; j <= J; j++) {
    const fr = 1 - j / (J + 0.7);
    const n = Math.max(6, Math.round(Nc * fr * 0.7));
    const V = [], A = [];
    for (let m = 0; m < n; m++) {
      const h1 = hash2(j * 4099 + m, 31, seed + 977), h2 = hash2(j * 4099 + m, 37, seed + 977), h3 = hash2(j * 4099 + m, 41, seed + 977);
      const a = phi[0] + (TAU * (m + 0.5 * (j % 2) + 0.3 * (h1 - 0.5))) / n;
      const r = fr * rhoAt(a) * (1 + 0.08 * (h2 - 0.5));
      const x = mx + Math.cos(a) * r, z = mz + Math.sin(a) * r;
      const y = Math.min(floorAt(x, z) - sag * (1 - fr * fr) - 0.5 * (h3 - 0.5) * Math.sqrt(sag), H(x, z) - 0.6);
      V.push(addV(x, y, z));
      A.push(a);
    }
    zip(ringV, ringA, V, A, (frOut + fr) / 2);
    ringV = V;
    ringA = A;
    frOut = fr;
  }
  {
    const c = addV(mx, Math.min(floorAt(mx, mz) - sag * 1.04, H(mx, mz) - 0.6), mz);
    for (let m = 0; m < ringV.length; m++) {
      const a = ringV[m], b = ringV[(m + 1) % ringV.length];
      faceTo(a, b, c, under(a, b, c, frOut / 2), 0, -1, 0);
    }
  }

  /* THE WATER, cut along the same curve. The core lays its water on whole quads,
   * so at the rim it stood a cell past the new outline or stopped a cell short
   * of it; clipped at the same points as the ground, it ends where the bed does. */
  const WP = [], WC = [];
  if (t.waterTris) {
    const wp = t.waterPositions, wc = t.waterColors;
    const gi = (x, z) => Math.round((z - oz) / R) * S + Math.round((x - ox) / R);
    for (let f = 0; f < wp.length; f += 9) {
      const P = [0, 3, 6].map((o3) => [wp[f + o3], wp[f + o3 + 1], wp[f + o3 + 2]]);
      const q = P.map(([x, , z]) => gi(x, z));
      const inn = q.map((g) => Mv[g] >= 0);
      const n = inn[0] + inn[1] + inn[2];
      if (n === 0) continue;
      const col = [wc[f], wc[f + 1], wc[f + 2]];
      const emit = (...pts) => { for (const p3 of pts) WP.push(p3[0], p3[1], p3[2]); WC.push(...col, ...col, ...col); };
      if (n === 3) { emit(P[0], P[1], P[2]); continue; }
      const at = (u, v) => {
        const [lo, hi, s] = cutOf(q[u], q[v]);
        const pl = q[u] === lo ? P[u] : P[v], ph = q[u] === lo ? P[v] : P[u];
        return [pl[0] + (ph[0] - pl[0]) * s, pl[1] + (ph[1] - pl[1]) * s, pl[2] + (ph[2] - pl[2]) * s];
      };
      const odd = inn[1] === inn[2] ? 0 : inn[0] === inn[2] ? 1 : 2;
      const Lw = odd, Bw = (odd + 1) % 3, Cw = (odd + 2) % 3;
      const Pp = at(Lw, Bw), Qp = at(Lw, Cw);
      if (n === 1) emit(P[Lw], Pp, Qp);
      else { emit(Pp, P[Bw], P[Cw]); emit(Pp, P[Cw], Qp); }
    }
  }

  const pos = new Float32Array(FC.length * 9), col = new Float32Array(FC.length * 9);
  for (let f = 0; f < FC.length; f++) {
    const c = FC[f];
    for (let e = 0; e < 3; e++) {
      const v = FT[3 * f + e], o9 = f * 9 + e * 3;
      pos[o9] = VX[v]; pos[o9 + 1] = VY[v]; pos[o9 + 2] = VZ[v];
      col[o9] = c[0]; col[o9 + 1] = c[1]; col[o9 + 2] = c[2];
    }
  }
  return {
    positions: pos, colors: col,
    waterPositions: new Float32Array(WP), waterColors: new Float32Array(WC), waterTris: WP.length / 9,
  };
}

/** The core's clearing, replayed, so the island's own paint bands a levelled
 *  site by the ground it replaced exactly as the core's faceColor does (see the
 *  `lift` there): without it a village site paints as trench on one side and
 *  summit on the other. Zero unless `flatten` is up. */
function clearingLift(o) {
  const { flatten, erosion, W, ox, oz, seed, features, ctx } = o;
  const FEATHER = 0.22;
  const flatMax = Math.max(0, (W / 2 - SKIRT - 2) / (W / 2)) - FEATHER;
  const flatR = Math.min(clamp(flatten, 0, 1) * 0.95, flatMax);
  if (!(flatR > 0)) return () => 0;
  const er = clamp(erosion, 0, 1);
  const fcx = ox + W / 2, fcz = oz + W / 2;
  const pre = (x, z) => {
    let h = baseHeight(x, z, seed);
    for (const f of features) if (f.height) h += f.height(x, z, ctx);
    if (er > 0) h += er * 3.2 * (erode(x / 34, z / 34, seed + 4457, 5) - 0.5) * 2;
    return h;
  };
  let sum = 0, n = 0;
  const rad = flatR * (W / 2);
  for (let j = -2; j <= 2; j++) {
    for (let i = -2; i <= 2; i++) {
      if (i * i + j * j > 4) continue;
      sum += pre(fcx + (i * rad) / 2, fcz + (j * rad) / 2);
      n++;
    }
  }
  const flatY = Math.round((sum / n) * 4) / 4;
  return (x, z) => {
    const r = Math.hypot((x - fcx) / (W / 2), (z - fcz) / (W / 2));
    const m = smooth(clamp((flatR + FEATHER - r) / FEATHER, 0, 1));
    return m > 0 ? (pre(x, z) - flatY) * m : 0;
  };
}

/* -------------------------------------------------------------- the factory */

export function createAsset(o = {}) {
  const p = {};
  for (const k of Object.keys(params)) p[k] = o[k] !== undefined ? o[k] : params[k].default;
  const cw = COLORWAYS[p.colorway] ?? COLORWAYS['summer-wood'];
  for (const z of ZONES) if (o[z] === undefined) p[z] = cw[z];

  // Vertex colour is LINEAR; the hex above is sRGB. THREE.Color converts on
  // construction, so read .r/.g/.b and never convert again.
  const rgb = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

  // A chunk the shared field puts well above water AND that the stream crosses.
  // Worth checking both: the first default sat at -3 m, which made the "forest"
  // a submerged one, and a chunk the watercourse misses shows none of the kit's
  // signature feature at all.
  const cx = o.cx ?? -2, cz = o.cz ?? 2;   // the river runs right through this one
  const seed = o.seed ?? 1;
  const res = Number(p.res);
  const relief = Number(p.relief);
  const kH = Number(p.hillocks), kB = Number(p.boulders), kG = Number(p.glades);

  // The feature helpers only reach for the shared noise, so a minimal context is
  // enough to evaluate them outside buildChunk (the river needs the dry height).
  const ctx0 = { seed, fbm, ridge, vnoise, hash2, baseHeight,
                 clamp: (v, a, b) => (v < a ? a : v > b ? b : v),
                 smooth: (t) => t * t * (3 - 2 * t), lerp: (a, b, t) => a + (b - a) * t };

  const meadow = rgb(p.meadow);
  const hillH = (x, z, c) => hillAt(x, z, c) * HILL_A * relief * kH
    + (kH > 1 ? knollAt(x, z, c) * KNOLL_A * relief * ((kH - 1) / 0.6) : 0);
  const boulderH = (x, z, c) => boulderAt(x, z, c) * 1.9 * relief * kB;

  /* The meadow's two sources, each a signed field (meadow where it is >= 0) and
   * a test of whether the face is fit to carry it. The features below paint
   * from them per face, as the core asks; the island cuts its faces along them
   * (THE MEADOW EDGE). CROWN_S puts metres of hillock on the glade field's
   * scale, about a fifth of a unit per metre, so the two compare fairly. */
  const CROWN_S = 0.2;
  const gladeField = (x, z, c) => (kG > 0.02 ? gladeAt(x, z, c) - (1 - 0.45 * kG) : -1);
  const crownField = (x, z, c) => (relief * kH > 0 ? (hillH(x, z, c) - HILL_MEADOW) * CROWN_S : -1);
  const gladeFit = (x, z, h, ny, c) => ny >= GLADE_COS && h - baseHeight(x, z, c.seed) > -0.8;
  const crownFit = (x, z, h, ny) => ny >= MEADOW_COS;

  const features = [
    {
      /* GLADES, paint only. The lawn was one flat tone from rim to rim, because
       * the only meadow was on the hillocks and the owner's island has almost
       * none. Open level ground, not the stream bed, not a hollow. */
      name: 'glade',
      field: gladeField, fit: gladeFit,
      paint: (x, z, h, ny, c) => (gladeField(x, z, c) > 0 && gladeFit(x, z, h, ny, c) ? meadow : null),
    },
    {
      /* The meadow follows how far a rise ACTUALLY stands, in metres, so the knob
       * that raises the rise raises the meadow with it. It was a fixed share of
       * the hill gate (hillAt > 0.72), the same faces at every setting. */
      name: 'hillock',
      height: hillH,
      field: crownField, fit: crownFit,
      paint: (x, z, h, ny, c) => (crownField(x, z, c) >= 0 && crownFit(x, z, h, ny) ? meadow : null),
    },
    {
      name: 'boulder-field',
      height: boulderH,
      paint: (x, z, h, ny, c) => (boulderAt(x, z, c) > 0.3 && kB > 0.15 ? rgb(p.rock) : null),
    },
    {
      name: 'river',
      height: (x, z) => river.carve(x, z),
      // The BED is soil, all the way down. The water above it is a real surface
      // built by the core (see `water` below), not a colour smeared on a slope.
      paint: (x, z) => (river.carve(x, z) < -0.12 ? rgb(p.soil) : null),
    },
  ];

  // Bands are metres of relief above the natural floor, not absolute height, so
  // the same module reads correctly on a valley floor and on a ridge.
  const datum = baseHeight((cx + 0.5) * CHUNK, (cz + 0.5) * CHUNK, seed);
  const bands = [
    { upTo: -1.4, color: rgb(p.soil) },
    { upTo: 3.0, color: rgb(p.grass) },
    { upTo: Infinity, color: meadow },
  ];

  /* The river is traced through the WORLD, not invented for this block, so it
   * enters and leaves across the seams and a neighbouring forest block draws the
   * same course. Its water surface comes from the traced elevation. */
  const span = Number(p.span);
  /* The DRY surface: what this ground would be if the river had never cut it.
   * The river needs it to know where its own water line sits, because the
   * channel is a displacement on top of the hillocks rather than a cut into the
   * bare world field. */
  const dryAt = (x, z) => baseHeight(x, z, seed) + hillH(x, z, ctx0) + boulderH(x, z, ctx0);

  const river = makeRiver({
    seed,
    x0: cx * CHUNK, z0: cz * CHUNK,
    x1: cx * CHUNK + CHUNK * span, z1: cz * CHUNK + CHUNK * span,
    width: 7 * Number(p.river),
    depth: 2.8 * relief * Number(p.river),
    surfaceAt: dryAt,
    // ONE watercourse. Two of them meeting inside a 128m block read as a marsh,
    // and the water level steps where the nearest course changes.
    maxCourses: 1,
  });

  const t = buildChunk({
    /* PADS ARE THE COMPOSITION'S CALL, not the terrain's.
     *
     * The core has taken explicit `pads` and auto-`flats` since v1, but no kit
     * wrapper ever passed them on, so `T.pads` came back empty on every kit and
     * COMPOSE.md's "put buildings on T.pads" was advice nobody could follow.
     * Measured on the Space Base: 0 pads at every knob setting.
     *
     * Forwarded rather than defaulted. Asking for a pad DEFORMS the ground, so
     * the values here are exactly what the core already assumed when nothing
     * asked: the published terrain is unchanged, and a diorama that wants
     * somewhere level now has a way to say so. */
    pads: o.pads ?? [],
    flats: o.flats ?? 0,
    flatSize: o.flatSize,
    flatSnap: o.flatSnap,
    cx, cz, seed, res,
    span,
    edges: p.edges,
    flatten: Number(p.flatten),
    erosion: Number(p.erosion),
    water: Number(p.river) > 0.05 ? { levelAt: (x, z) => river.levelAt(x, z), color: rgb(p.water), maxDepth: 2.2 * relief } : null,
    features,
    bands,
    bandBy: 'relief',
    blend: o.blend ?? null,   // neighbour tones, wired by whoever lays the blocks
    cliff: rgb(p.rock),
    cliffAngle: CLIFF_ANGLE,
    skirtDepth: SKIRT_D,
    skirtColor: rgb(p.skirt),
    underColor: rgb(p.skirt),
  });

  /* An island's ground mesh is built here (THE ISLAND, above); a tile's is the
   * core's, untouched, because a tile's mesh is the join contract. */
  let ground = { positions: t.positions, colors: t.colors };
  let water = { positions: t.waterPositions, colors: t.waterColors, tris: t.waterTris };
  if (p.edges === 'island') {
    const steep = rgb(p.rock);
    const cliffCos = Math.cos((CLIFF_ANGLE * Math.PI) / 180);
    const lift = clearingLift({ flatten: Number(p.flatten), erosion: Number(p.erosion), W: t.width,
                                ox: cx * CHUNK, oz: cz * CHUNK, seed, features, ctx: ctx0 });
    /* The core's faceColor, face for face: features last-wins, then steep, then
     * relief bands. Except that the meadow's sources answer to `side`, the side
     * of the meadow edge the face was cut to, and on the meadow side only the
     * source whose field is higher there paints, if the face is fit for it. */
    const paint = (x, z, y, ny, side) => {
      let src = null;
      if (side > 0) {
        let best = -Infinity;
        for (const f of features) if (f.field) { const v = f.field(x, z, ctx0); if (v > best) { best = v; src = f; } }
      }
      for (let k = features.length - 1; k >= 0; k--) {
        const f = features[k];
        const c = f.field ? (f === src && f.fit(x, z, y, ny, ctx0) ? meadow : null) : f.paint?.(x, z, y, ny, ctx0);
        if (c) return c;
      }
      if (ny < cliffCos) return steep;
      const v = y - baseHeight(x, z, seed) + lift(x, z);
      for (const b of bands) if (v <= b.upTo) return b.color;
      return bands[bands.length - 1].color;
    };
    const sk = rgb(p.skirt);
    const isl = islandGround({
      t, W: t.width, ox: cx * CHUNK, oz: cz * CHUNK, seed,
      out: outlineOf(t.width, seed), paint,
      meadowField: (x, z) => Math.max(gladeField(x, z, ctx0), crownField(x, z, ctx0)),
      /* Two steps down the same earth, a quarter and then a third darker in
       * linear light: the bank is lit from the side, its lower course leans
       * further under, and the underside sees only sky fill. Darker than that and
       * the underside reads as a black silhouette from below (the Día de Muertos
       * low view); at 0.58 it was already near it. */
      tone: { skirt: sk, deep: sk.map((v) => v * 0.74), under: sk.map((v) => v * 0.66), stone: steep, keel: steep.map((v) => v * 0.8) },
    });
    ground = isl;
    water = { positions: isl.waterPositions, colors: isl.waterColors, tris: isl.waterTris };
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(ground.positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(ground.colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0,
  }));
  mesh.name = 'woodland';

  const g = new THREE.Group();
  g.name = 'nature-forest-terrain';
  g.add(mesh);

  /* Water is its OWN mesh with its own material: flat-shaded like everything
   * else, but smoother, so it catches the key light as a sheet instead of
   * reading as wet mud. Kept out of the ground mesh so a buyer can hide it,
   * swap it or animate it without touching the terrain. */
  if (water.tris) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(water.positions, 3));
    wg.setAttribute('color', new THREE.Float32BufferAttribute(water.colors, 3));
    wg.computeVertexNormals();
    const wm = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.28, metalness: 0.05,
    }));
    wm.name = 'water';
    g.add(wm);
  }

  /* A lone island presents like every other asset in the catalogue: centred on
   * the origin, its middle on y = 0. Left at world coordinates it sat up to
   * 500 m from the origin, which is correct for a tile and wrong for a product.
   * A TILE keeps its true world position, because that position IS the contract
   * with its neighbours. */
  if (p.edges === 'island') {
    const mid = t.width / 2;
    g.position.set(-(cx * CHUNK + mid), -t.heightAt(cx * CHUNK + mid, cz * CHUNK + mid), -(cz * CHUNK + mid));
  }

  g.userData.terrain = {
    /* `res` is the pitch the block was BUILT at, which past span 2 the core
     * coarsens to hold the budget; the knob's value would put a caller seating
     * parts on the mesh off the grid. */
    chunk: CHUNK, span: t.span, width: t.width, groundColor: t.groundColor, colorAt: t.colorAt, res: t.res, cx, cz, seed, edges: p.edges, datum,
    /* The RESOLVED knobs this block was built from. A composition picks its own
     * values (the Steampunk Farm village stands on relief 0.55, flatten 0.65,
     * causeway off), and without them nothing downstream can reproduce the same
     * ground: the kit editor would draw the terrain's defaults under a village
     * laid out on something else. */
    params: { ...p },
    heightAt: t.heightAt, slopeAt: t.slopeAt, scatter: t.scatter, seam: t.seam, pads: t.pads,
    // Placement queries: where can I build, and what does the ground do along a line.
    flatAreas: t.flatAreas, profile: t.profile,
  };
  return g;
}

export default createAsset;
