// The edge of the ground of an editor world where it meets water, shaped like the cliffs of the game: the corners of the tile steps are rounded off (as the game's
// diagonal / curved cliff pieces do), the rock face leans out a little, and a high edge has the grassy lip on top. Walking stays tile by tile; only the drawing changes.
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
  const corners = (x: number, z: number): P2[] => [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]]
  const sides: P2[] = [[0, -1], [1, 0], [0, 1], [-1, 0]] // side k runs from corner k to corner k + 1
  const edges: EdgePiece[] = []
  const fills: Outline['fills'] = []
  const tops = new Map<number, P2[]>()

  for (let z = 0; z < SIZE; z++) for (let x = 0; x < SIZE; x++) {
    const i = z * SIZE + x
    const c = corners(x, z)
    if (land(x, z)) {
      const poly: P2[] = []
      let cut = false
      for (let k = 0; k < 4; k++) {
        const p = c[k], prev = c[(k + 3) % 4], next = c[(k + 1) % 4]
        if (rounded(p[0], p[1]) === 1) {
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
          if (!rounded(p[0], p[1])) edges.push({ a: p, b: m, out: [dx, dz], tile: i })
          if (!rounded(next[0], next[1])) edges.push({ a: m, b: next, out: [dx, dz], tile: i })
        }
      }
      if (cut) tops.set(i, poly)
    } else {
      for (let k = 0; k < 4; k++) {
        const p = c[k], prev = c[(k + 3) % 4], next = c[(k + 1) % 4]
        if (rounded(p[0], p[1]) !== 3) continue
        const curve = bend(half(p, prev), half(p, next), p)
        const l = around(p[0], p[1]).find(([ax, az]) => land(ax, az) && Math.abs(ax - x) + Math.abs(az - z) === 1)
        if (!l) continue
        const tile = l[1] * SIZE + l[0]
        fills.push({ poly: [p, ...curve], tile })
        const toWater: P2 = [x + 0.5 - p[0], z + 0.5 - p[1]]
        for (let s = 0; s < STEPS; s++) edges.push({ a: curve[s], b: curve[s + 1], out: toWater, tile })
      }
    }
  }
  return { top: (i) => tops.get(i) ?? corners(i % SIZE, (i / SIZE) | 0), fills, edges }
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
