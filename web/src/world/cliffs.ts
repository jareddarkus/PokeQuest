// The edge of the ground of an editor world where it meets water, shaped like the cliffs of the game: the steps of the tiles are evened out into smooth diagonals and
// curves (as the game's diagonal / curved cliff pieces do), the single corners are rounded off, the rock face leans out a little, and a high edge has the grassy lip on
// top. Walking stays tile by tile; only the drawing changes.
import * as THREE from 'three'
import { SIZE } from '../game/world'

export type P2 = [number, number] // (x, z) in tiles
/** one piece of the outline: from a to b, `out` = the direction away from the land, `tile` = the land tile it belongs to */
export interface EdgePiece { a: P2; b: P2; out: P2; tile: number }
export interface Outline {
  /** the shape of the top of a land tile (clockwise seen from above, star-shaped around its middle), with its rounded-off corners */
  top: (i: number) => P2[]
  /** the little pieces of ground that fill the inner corners of the water, with the land tile whose picture they take */
  fills: Array<{ poly: P2[]; tile: number }>
  edges: EdgePiece[]
  /** the numbers of the land tiles */
  land: number[]
}

const STEPS = 4
/** a gentle curve from a to b that bulges towards the corner p */
function bend(a: P2, b: P2, p: P2): P2[] {
  const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2
  const cx = mx + (p[0] - mx) * 0.6, cz = mz + (p[1] - mz) * 0.6
  const out: P2[] = []
  for (let k = 0; k <= STEPS; k++) {
    const t = k / STEPS, u = 1 - t
    out.push([u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cz + t * t * b[1]])
  }
  return out
}
/** how far a point of the coast may be moved to even out the steps (tiles; less than half, so the middle of every land tile stays on land) */
const MAX_SHIFT = 0.45
const PASSES = 10

/** Where the points of the tile grid are drawn: the points of the coast are moved towards the middle of their two neighbours along the coast, a few times over. */
function evenedPoints(land: (x: number, z: number) => boolean, level: (i: number) => number): (px: number, pz: number) => P2 {
  const W = SIZE + 1
  const x = new Float32Array(W * W), z = new Float32Array(W * W)
  for (let pz = 0; pz < W; pz++) for (let px = 0; px < W; px++) { x[pz * W + px] = px; z[pz * W + px] = pz }
  const moving: Array<[number, number, number]> = [] // (point, neighbour, neighbour)
  for (let pz = 1; pz < SIZE; pz++) for (let px = 1; px < SIZE; px++) {
    const nw = land(px - 1, pz - 1), ne = land(px, pz - 1), sw = land(px - 1, pz), se = land(px, pz)
    const next: number[] = [] // the neighbouring points along the coast
    if (nw !== ne) next.push((pz - 1) * W + px)
    if (sw !== se) next.push((pz + 1) * W + px)
    if (nw !== sw) next.push(pz * W + px - 1)
    if (ne !== se) next.push(pz * W + px + 1)
    if (next.length !== 2) continue
    const heights = new Set<number>()
    for (const [tx, tz] of [[px - 1, pz - 1], [px, pz - 1], [px - 1, pz], [px, pz]]) if (land(tx, tz)) heights.add(level(tz * SIZE + tx))
    if (heights.size === 1) moving.push([pz * W + px, next[0], next[1]])
  }
  for (let pass = 0; pass < PASSES; pass++) {
    const bx = x.slice(), bz = z.slice()
    for (const [i, a, b] of moving) {
      let dx = bx[i] * 0.5 + (bx[a] + bx[b]) * 0.25 - (i % W), dz = bz[i] * 0.5 + (bz[a] + bz[b]) * 0.25 - ((i / W) | 0)
      const len = Math.hypot(dx, dz)
      if (len > MAX_SHIFT) { dx *= MAX_SHIFT / len; dz *= MAX_SHIFT / len }
      x[i] = (i % W) + dx; z[i] = ((i / W) | 0) + dz
    }
  }
  return (px, pz) => [x[pz * W + px], z[pz * W + px]]
}

const half = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

export function outline(isLand: (x: number, z: number) => boolean, level: (i: number) => number): Outline {
  const land = (x: number, z: number) => x >= 0 && z >= 0 && x < SIZE && z < SIZE && isLand(x, z)
  /** the four tiles around a grid point */
  const around = (px: number, pz: number): P2[] => [[px - 1, pz - 1], [px, pz - 1], [px - 1, pz], [px, pz]]
  /** is the corner at this grid point rounded: one land tile of the four (an outer corner) or three (an inner corner) */
  const rounded = (px: number, pz: number): number => {
    const l = around(px, pz).filter(([x, z]) => land(x, z))
    if (l.length === 1) return 1
    if (l.length === 3 && l.every(([x, z]) => level(z * SIZE + x) === level(l[0][1] * SIZE + l[0][0]))) return 3
    return 0
  }
  const at = evenedPoints(land, level)
  const grid = (x: number, z: number): P2[] => [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]]
  const corners = (x: number, z: number): P2[] => grid(x, z).map(([px, pz]) => at(px, pz))
  const sides: P2[] = [[0, -1], [1, 0], [0, 1], [-1, 0]] // side k runs from corner k to corner k + 1
  const edges: EdgePiece[] = []
  const fills: Outline['fills'] = []
  const tops = new Map<number, P2[]>()
  const landTiles: number[] = []

  for (let z = 0; z < SIZE; z++) for (let x = 0; x < SIZE; x++) {
    const i = z * SIZE + x
    const c = corners(x, z), g = grid(x, z)
    const round = g.map(([px, pz]) => rounded(px, pz))
    if (land(x, z)) {
      landTiles.push(i)
      const poly: P2[] = []
      let cut = c.some((p, k) => p[0] !== g[k][0] || p[1] !== g[k][1])
      for (let k = 0; k < 4; k++) {
        const p = c[k], prev = c[(k + 3) % 4], next = c[(k + 1) % 4]
        if (round[k] === 1) {
          cut = true
          const curve = bend(half(p, prev), half(p, next), p)
          poly.push(...curve)
          const away: P2 = [p[0] - (x + 0.5), p[1] - (z + 0.5)]
          for (let s = 0; s < STEPS; s++) edges.push({ a: curve[s], b: curve[s + 1], out: away, tile: i })
        } else poly.push(p)
        // the straight side after this corner, in two halves: a half next to a rounded corner is replaced by the curve
        const [dx, dz] = sides[k]
        if (!land(x + dx, z + dz)) {
          const m = half(p, next)
          if (!round[k]) edges.push({ a: p, b: m, out: [dx, dz], tile: i })
          if (!round[(k + 1) % 4]) edges.push({ a: m, b: next, out: [dx, dz], tile: i })
        }
      }
      if (cut) tops.set(i, poly)
    } else {
      for (let k = 0; k < 4; k++) {
        const p = c[k], prev = c[(k + 3) % 4], next = c[(k + 1) % 4]
        if (round[k] !== 3) continue
        const curve = bend(half(p, prev), half(p, next), p)
        const l = around(g[k][0], g[k][1]).find(([ax, az]) => land(ax, az) && Math.abs(ax - x) + Math.abs(az - z) === 1)
        if (!l) continue
        const tile = l[1] * SIZE + l[0]
        fills.push({ poly: [p, ...curve], tile })
        const toWater: P2 = [x + 0.5 - p[0], z + 0.5 - p[1]]
        for (let s = 0; s < STEPS; s++) edges.push({ a: curve[s], b: curve[s + 1], out: toWater, tile })
      }
    }
  }
  return { top: (i) => tops.get(i) ?? grid(i % SIZE, (i / SIZE) | 0), fills, edges, land: landTiles }
}

/** For every point of the outline, the direction a wall leans out there (the middle of the two pieces that meet), so that neighbouring faces close without gaps. */
export function leanDirections(edges: EdgePiece[]): (p: P2) => P2 {
  const key = (p: P2) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`
  const sum = new Map<string, P2>()
  for (const e of edges) {
    let nx = -(e.b[1] - e.a[1]), nz = e.b[0] - e.a[0]
    const len = Math.hypot(nx, nz) || 1
    const sign = nx * e.out[0] + nz * e.out[1] < 0 ? -1 : 1
    nx *= sign / len; nz *= sign / len
    for (const p of [e.a, e.b]) { const s = sum.get(key(p)); if (s) { s[0] += nx; s[1] += nz } else sum.set(key(p), [nx, nz]) }
  }
  return (p) => { const s = sum.get(key(p)) ?? [0, 0]; const len = Math.hypot(s[0], s[1]) || 1; return [s[0] / len, s[1] / len] }
}

/** how finely the coast picture is made (samples per tile) and how far from the coast it measures (tiles) */
const COAST_RES = 4
export const COAST_REACH = 3.5

/** A picture of the sea around the drawn coast: for every place, how far the land is (0 = on land, 255 = COAST_REACH tiles or more). The foam follows it. */
export function coastField(shape: Outline): THREE.DataTexture {
  const W = SIZE * COAST_RES
  const dist = new Float32Array(W * W).fill(COAST_REACH)
  // the sea: distance to the nearest piece of the outline
  for (const e of shape.edges) {
    const [ax, az] = e.a, [bx, bz] = e.b
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz || 1
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - COAST_REACH) * COAST_RES)), x1 = Math.min(W - 1, Math.ceil((Math.max(ax, bx) + COAST_REACH) * COAST_RES))
    const z0 = Math.max(0, Math.floor((Math.min(az, bz) - COAST_REACH) * COAST_RES)), z1 = Math.min(W - 1, Math.ceil((Math.max(az, bz) + COAST_REACH) * COAST_RES))
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const px = (x + 0.5) / COAST_RES - ax, pz = (z + 0.5) / COAST_RES - az
      const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / len2))
      const d = Math.hypot(px - dx * t, pz - dz * t)
      if (d < dist[z * W + x]) dist[z * W + x] = d
    }
  }
  // the land itself: 0 everywhere inside the shapes of the tiles and of the corner pieces
  const inside = (poly: P2[]) => {
    let minZ = Infinity, maxZ = -Infinity
    for (const [, pz] of poly) { minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz) }
    for (let z = Math.max(0, Math.ceil(minZ * COAST_RES - 0.5)); z <= Math.min(W - 1, Math.floor(maxZ * COAST_RES - 0.5)); z++) {
      const pz = (z + 0.5) / COAST_RES
      const cross: number[] = []
      for (let k = 0; k < poly.length; k++) {
        const [ax, az] = poly[k], [bx, bz] = poly[(k + 1) % poly.length]
        if ((az <= pz) !== (bz <= pz)) cross.push(ax + ((pz - az) / (bz - az)) * (bx - ax))
      }
      cross.sort((a, b) => a - b)
      for (let k = 0; k + 1 < cross.length; k += 2) for (let x = Math.max(0, Math.ceil(cross[k] * COAST_RES - 0.5)); x <= Math.min(W - 1, Math.floor(cross[k + 1] * COAST_RES - 0.5)); x++) dist[z * W + x] = 0
    }
  }
  for (const i of shape.land) inside(shape.top(i))
  for (const f of shape.fills) inside(f.poly)
  const out = new Uint8Array(W * W)
  for (let i = 0; i < W * W; i++) out[i] = Math.round((dist[i] / COAST_REACH) * 255)
  const tex = new THREE.DataTexture(out, W, W, THREE.RedFormat, THREE.UnsignedByteType)
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true
  return tex
}
