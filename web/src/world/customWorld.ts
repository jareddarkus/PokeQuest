// The world made in the editor: a 160 x 160 tile map (a picture, a kind and a height for every tile) plus placed 3D models.
// It is drawn with the game's own map pictures and building models (from the player's game file) and plays like the normal island.
import type { Rules } from '../game/rules'
import * as THREE from 'three'
import { applyClip } from '../rom/mapModel'
import type { BuiltWorld } from '../rom/chunkWorld'
import { C, RADIUS, SIZE, T } from '../game/world'
import { SAND_EDGE_TEXTURE, SAND_TEXTURE, sandField, sandMaterial } from './sandEdges'
import { leanDirections, outline, type P2 } from './cliffs'
import type { GameEvent, PokeGroup } from './events'

/** How high one height step is (tiles). */
export const LEVEL = 0.5
export const MAX_LEVEL = 24

export interface PlacedObject {
  id: number
  kind: 'model' | 'pine'
  /** building pack + model number (kind 'model') */
  pack?: number
  model?: number
  /** the middle of the object, in tiles */
  x: number
  z: number
  /** turned by this many degrees */
  rot: number
}

export interface CustomWorld {
  v: 1
  name: string
  /** the names of the map pictures used (a tile's `tile` number is the index + 1; 0 = the plain grass picture) */
  tex: string[]
  tile: Uint16Array
  /** what a tile is: T.Water / Sand / Grass / Tall / Tree (blocked) / Cliff (blocked) */
  kind: Uint8Array
  /** height steps above the meadow level */
  level: Int8Array
  objects: PlacedObject[]
  /** the ring walls of the Battle Royale (blocked tiles between the rings) are added by the game */
  barriers: boolean
  /** the four quarters of the island are the four seasons (spring north east, then clockwise summer, autumn, winter) */
  seasons?: boolean
  nextId: number
  /** things that happen on tiles (trainers, gyms, signs ...) */
  events: GameEvent[]
  /** groups of Pokémon for wild grass and trainers */
  groups: PokeGroup[]
  /** the group of wild Pokémon of every tile (0 = the normal ones of the ring) */
  enc: Uint8Array
  /** the rules of this world (ring timing, legendary limit, items per battle); missing = the defaults */
  rules?: Partial<Rules>
}

export const DEFAULT_TEXTURE = 'grass01ax'
export const CLIFF_TEXTURE = 'yamagake01'
/** the grassy lip along the top of the game's cliffs */
export const LIP_TEXTURE = 'gake1_1'
/** a tile painted with this picture is part of a path: it is drawn as ground with the game's soft sand path over it */
export const PATH_TEXTURE = 'michi03a'
/** which season a tile is in: 0 spring (north east), 1 summer (south east), 2 autumn (south west), 3 winter (north west) */
export const seasonAt = (x: number, z: number): number => (x + 0.5 >= C ? (z + 0.5 < C ? 0 : 1) : z + 0.5 >= C ? 2 : 3)

/** A new world: a grass island inside the sea. */
export function emptyWorld(): CustomWorld {
  const cw: CustomWorld = { v: 1, name: 'Mi mundo', tex: [], tile: new Uint16Array(SIZE * SIZE), kind: new Uint8Array(SIZE * SIZE), level: new Int8Array(SIZE * SIZE), objects: [], barriers: false, nextId: 1, events: [], groups: [], enc: new Uint8Array(SIZE * SIZE) }
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const d = Math.hypot(x + 0.5 - C, y + 0.5 - C)
      cw.kind[y * SIZE + x] = d > RADIUS ? T.Water : d > RADIUS - 3 ? T.Sand : T.Grass
    }
  }
  return cw
}

/** The number to store in `tile` for a picture name (added to the list when new). */
export function texIndex(cw: CustomWorld, name: string): number {
  let i = cw.tex.indexOf(name)
  if (i < 0) { cw.tex.push(name); i = cw.tex.length - 1 }
  return i + 1
}

export function cloneWorld(cw: CustomWorld): CustomWorld {
  return { ...cw, tex: [...cw.tex], tile: new Uint16Array(cw.tile), kind: new Uint8Array(cw.kind), level: new Int8Array(cw.level), rules: cw.rules ? { ...cw.rules } : undefined, objects: cw.objects.map((o) => ({ ...o })), events: cw.events.map((e) => ({ ...e, lines: e.lines ? [...e.lines] : undefined, after: e.after ? [...e.after] : undefined })), groups: cw.groups.map((g) => ({ ...g, entries: g.entries.map((q) => ({ ...q })), count: [...g.count] as [number, number] })), enc: new Uint8Array(cw.enc) }
}

// ---------------------------------------------------------------- saving
const b64 = (a: Uint8Array): string => { let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s) }
const unb64 = (s: string): Uint8Array => { const t = atob(s); const a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a }

export function encodeWorld(cw: CustomWorld): string {
  return JSON.stringify({
    v: 1, name: cw.name, tex: cw.tex, barriers: cw.barriers, seasons: cw.seasons, nextId: cw.nextId, objects: cw.objects, events: cw.events, groups: cw.groups, rules: cw.rules, enc: b64(cw.enc),
    tile: b64(new Uint8Array(cw.tile.buffer, cw.tile.byteOffset, cw.tile.byteLength)), kind: b64(cw.kind), level: b64(new Uint8Array(cw.level.buffer, cw.level.byteOffset, cw.level.byteLength)),
  })
}

export function decodeWorld(text: string): CustomWorld | null {
  try {
    const j = JSON.parse(text)
    if (!j || j.v !== 1) return null
    const tile = unb64(j.tile), kind = unb64(j.kind), level = unb64(j.level)
    if (kind.length !== SIZE * SIZE || level.length !== SIZE * SIZE || tile.length !== SIZE * SIZE * 2) return null
    return {
      v: 1, name: String(j.name ?? 'Mi mundo'), tex: Array.isArray(j.tex) ? j.tex.map(String) : [], barriers: !!j.barriers, seasons: !!j.seasons, nextId: Number(j.nextId) || 1,
      objects: Array.isArray(j.objects) ? j.objects : [], events: Array.isArray(j.events) ? j.events : [], groups: Array.isArray(j.groups) ? j.groups : [], rules: j.rules && typeof j.rules === 'object' ? j.rules : undefined,
      enc: typeof j.enc === 'string' && unb64(j.enc).length === SIZE * SIZE ? unb64(j.enc) : new Uint8Array(SIZE * SIZE),
      tile: new Uint16Array(tile.buffer.slice(tile.byteOffset, tile.byteOffset + tile.byteLength)), kind, level: new Int8Array(level.buffer.slice(level.byteOffset, level.byteOffset + level.byteLength)),
    }
  } catch { return null }
}

const KEY_BASE = 'pq.world.custom.v1'
let slotSuffix = ''
/** The browser draft belongs to the world slot being edited (1, 2 or 3). */
export function setLocalSlot(n: number): void { slotSuffix = n === 1 ? '' : `.s${n}` } // (slot 1 keeps the key of the old single draft)
const KEY = () => KEY_BASE + slotSuffix
export function saveLocal(cw: CustomWorld): boolean {
  try { localStorage.setItem(KEY(), encodeWorld(cw)); return true } catch { return false }
}
/** The draft that was in this browser before the editor loaded the world that is really in use (kept so nothing is lost). */
const BACKUP = () => `pq.world.custom.backup.v1${slotSuffix}`
export function saveBackup(cw: CustomWorld): void { try { localStorage.setItem(BACKUP(), encodeWorld(cw)) } catch { /* no room: ignore */ } }
export function loadBackup(): CustomWorld | null {
  try { const t = localStorage.getItem(BACKUP()); return t ? decodeWorld(t) : null } catch { return null }
}
export function loadLocal(): CustomWorld | null {
  try { const t = localStorage.getItem(KEY()); return t ? decodeWorld(t) : null } catch { return null }
}

// ---------------------------------------------------------------- drawing
/** The ground height of a tile (tile units). */
export const heightOf = (built: BuiltWorld, level: number): number => built.waterY + 0.35 + level * LEVEL

interface Geo { pos: number[]; uv: number[]; idx: number[] }
const geo = (): Geo => ({ pos: [], uv: [], idx: [] })
function quad(g: Geo, p: number[][], uv: number[][]): void {
  const v = g.pos.length / 3
  for (let k = 0; k < 4; k++) { g.pos.push(...p[k]); g.uv.push(...uv[k]) }
  g.idx.push(v, v + 1, v + 2, v, v + 2, v + 3)
}
function toGeometry(g: Geo): THREE.BufferGeometry {
  const b = new THREE.BufferGeometry()
  b.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3))
  b.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2))
  b.setIndex(g.idx)
  return b
}

/**
 * Draws a custom world and sets `built.ground` / `built.height` for the game. Returns the picture group (the caller adds it to the scene).
 * `quick` = for the editor while you paint (no tall-grass leaves or objects).
 */
export function buildCustomVisuals(cw: CustomWorld, built: BuiltWorld, opts: { only?: 'ground' | 'objects' } = {}): { group: THREE.Group; blocked: Uint8Array; holders: Map<number, THREE.Group> } {
  const group = new THREE.Group()
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material) => { const m = new THREE.Mesh(g, mat); m.frustumCulled = false; group.add(m); return m }
  const green = (r: number, gr: number, b: number) => gr - 0.6 * (r + b) / 2
  const texOf = (name: string): THREE.DataTexture | null => built.textureNamed(name, true, name === DEFAULT_TEXTURE ? green : undefined)
  const SEASONS = cw.seasons ? [0, 1, 2, 3] : [-1]
  const sOf = (x: number, z: number) => (cw.seasons ? seasonAt(x, z) : -1)
  /** a picture in the season of a place (-1 = no seasons) */
  const pic = (season: number, name: string): THREE.DataTexture | null => (season >= 0 ? built.seasonTexture(season, name, true) : null) ?? texOf(name)
  const matFor = (t: THREE.Texture | null, fallback: number): THREE.MeshBasicMaterial => {
    const m = new THREE.MeshBasicMaterial({ map: t ?? undefined, color: t ? 0xffffff : fallback, side: THREE.DoubleSide, alphaTest: 0.4, transparent: true })
    applyClip(m, built.uniforms)
    return m
  }
  const lv = (i: number) => (cw.kind[i] === T.Water ? 0 : cw.level[i])
  const topY = (i: number) => (cw.kind[i] === T.Water ? built.waterY : heightOf(built, cw.level[i]))

  const byTex = new Map<string, Geo>() // (key: season : picture)
  const walls = geo(), banks = geo()
  const lips = new Map<number, Geo>() // (per season)
  const tall: number[] = []
  // the outline of the ground against the water: rounded corners (world/cliffs.ts)
  const shape = outline((x, z) => cw.kind[z * SIZE + x] !== T.Water, (i) => cw.level[i])
  // sand (shores at sea level, and paths) is laid over the grass with the game's own transition strip (world/sandEdges.ts)
  const isSand = (i: number): boolean => {
    const name = cw.tile[i] ? cw.tex[cw.tile[i] - 1] : ''
    return (name === SAND_TEXTURE || name === PATH_TEXTURE) && cw.kind[i] !== T.Water && !(cw.kind[i] === T.Sand && cw.level[i] > 0)
  }
  const hasSandArt = !!built.textureNamed(SAND_EDGE_TEXTURE, true) && !!built.textureNamed(SAND_TEXTURE, true)
  /** the tiles the sand picture reaches (two tiles around the sand), but never over a picture of something else (the stone of the peak) */
  const nearSand = new Uint8Array(SIZE * SIZE)
  if (hasSandArt && opts.only !== 'objects') for (let i = 0; i < SIZE * SIZE; i++) {
    if (!isSand(i)) continue
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const nx = (i % SIZE) + dx, nz = ((i / SIZE) | 0) + dz
      if (nx < 0 || nz < 0 || nx >= SIZE || nz >= SIZE) continue
      const j = nz * SIZE + nx
      if (isSand(j) || !cw.tile[j] || cw.tex[cw.tile[j] - 1] === DEFAULT_TEXTURE || (cw.kind[j] === T.Sand && cw.level[j] > 0)) nearSand[j] = 1
    }
  }
  const sandy = new Map<number, Geo>() // (per season)
  const sandGroup = (i: number): Geo => { const s = sOf(i % SIZE, (i / SIZE) | 0); return sandy.get(s) ?? sandy.set(s, geo()).get(s)! }
  /** the picture group of a land tile's top */
  const topGroup = (i: number): Geo => {
    let ti = cw.tile[i]
    if (hasSandArt && isSand(i)) ti = 0 // (ground, with the sand laid over it)
    if (cw.kind[i] === T.Sand && cw.level[i] > 0) ti = 0 // (the edge of a high ground is grass with a rocky lip, not a beach)
    const key = `${sOf(i % SIZE, (i / SIZE) | 0)}:${ti}`
    return byTex.get(key) ?? byTex.set(key, geo()).get(key)!
  }
  /** a flat shape at height y, as a fan around `mid` (`closed`: the last point is joined to the first one) */
  const fan = (g: Geo, poly: P2[], mid: P2, y: number, tx: number, tz: number, closed = true) => {
    const v = g.pos.length / 3
    for (const [px, pz] of [mid, ...poly]) { g.pos.push(px, y, pz); g.uv.push(px - tx, pz - tz) }
    for (let k = 0; k < poly.length - (closed ? 0 : 1); k++) g.idx.push(v, v + 1 + k, v + 1 + ((k + 1) % poly.length))
  }
  for (let z = 0; z < SIZE; z++) {
    for (let x = 0; x < SIZE; x++) {
      const i = z * SIZE + x
      built.ground[i] = cw.kind[i]
      built.height[i] = topY(i)
      if (cw.kind[i] === T.Water || opts.only === 'objects') continue
      const y = topY(i)
        fan(topGroup(i), shape.top(i), [x + 0.5, z + 0.5], y, x, z)
      if (nearSand[i]) fan(sandGroup(i), shape.top(i), [x + 0.5, z + 0.5], y + 0.012, x, z)
      if (cw.kind[i] === T.Tall) tall.push(i)
      // a step down to LOWER GROUND (a world of the editor may have them): a straight wall
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz
        if (nx < 0 || nz < 0 || nx >= SIZE || nz >= SIZE) continue
        const ni = nz * SIZE + nx
        if (cw.kind[ni] === T.Water) continue
        const lowY = topY(ni)
        if (lowY >= y - 0.01) continue
        const h = y - lowY
        const p: number[][] = dx === 1 ? [[x + 1, lowY, z + 1], [x + 1, lowY, z], [x + 1, y, z], [x + 1, y, z + 1]]
          : dx === -1 ? [[x, lowY, z], [x, lowY, z + 1], [x, y, z + 1], [x, y, z]]
          : dz === 1 ? [[x, lowY, z + 1], [x + 1, lowY, z + 1], [x + 1, y, z + 1], [x, y, z + 1]]
          : [[x + 1, lowY, z], [x, lowY, z], [x, y, z], [x + 1, y, z]]
        for (const q of p) { q[0] -= dx * 0.002; q[2] -= dz * 0.002 } // (a hair inside its own tile: the shrinking circle cuts tile by tile)
        quad(walls, p, [[0, h / 2], [1, h / 2], [1, 0], [0, 0]])
      }
    }
  }
  if (opts.only !== 'objects') {
    // the inner corners of the water, filled up with the ground next to them
    for (const f of shape.fills) {
      fan(topGroup(f.tile), f.poly.slice(1), f.poly[0], topY(f.tile), f.tile % SIZE, (f.tile / SIZE) | 0, false)
      if (nearSand[f.tile]) fan(sandGroup(f.tile), f.poly.slice(1), f.poly[0], topY(f.tile) + 0.012, f.tile % SIZE, (f.tile / SIZE) | 0, false)
    }
    // the faces of the edges: rock that leans out a little; a high edge has the game's grassy lip along the top, a low one is a bank of sand
    const lean = leanDirections(shape.edges)
    for (const e of shape.edges) {
      const y = topY(e.tile), h = y - built.waterY
      const high = h > 1
      const na = lean(e.a), nb = lean(e.b)
      // the picture runs round the island: its place along the edge = the angle seen from the middle
      const r = Math.max(8, Math.round(Math.hypot(e.a[0] - C, e.a[1] - C)))
      const turn = (p: P2) => Math.atan2(p[1] - C, p[0] - C)
      let ta = turn(e.a), tb = turn(e.b)
      if (tb - ta > Math.PI) ta += Math.PI * 2; else if (ta - tb > Math.PI) tb += Math.PI * 2
      const ua = ta * r, ub = tb * r
      const face = (g: Geo, y0: number, out0: number, v0: number, y1: number, out1: number, v1: number) => quad(g,
        [[e.a[0] + na[0] * out1, y1, e.a[1] + na[1] * out1], [e.b[0] + nb[0] * out1, y1, e.b[1] + nb[1] * out1], [e.b[0] + nb[0] * out0, y0, e.b[1] + nb[1] * out0], [e.a[0] + na[0] * out0, y0, e.a[1] + na[1] * out0]],
        [[ua, v1], [ub, v1], [ub, v0], [ua, v0]])
      if (!high) { face(banks, y, 0, 0, built.waterY - 0.05, 0.12, 0.5); continue }
      face(walls, y - 0.3, 0.13, 0, built.waterY - 0.05, 0.55, (h - 0.25) / 2) // the rock
      const s = sOf(e.tile % SIZE, (e.tile / SIZE) | 0)
      const lip = lips.get(s) ?? lips.set(s, geo()).get(s)!
      face(lip, y + 0.002, -0.02, 0, y - 0.34, 0.16, 1) // the lip
    }
  }
  if (opts.only !== 'objects') for (const [key, g] of byTex) { const [s, ti] = key.split(':').map(Number); mesh(toGeometry(g), matFor(pic(s, ti ? cw.tex[ti - 1] : DEFAULT_TEXTURE) ?? texOf(DEFAULT_TEXTURE), 0x59b84a)) }
  if (sandy.size) {
    const field = sandField(isSand, (i) => cw.kind[i] === T.Water)
    for (const [s, g] of sandy) { const m = sandMaterial(built, field, s); if (m) mesh(toGeometry(g), m) }
  }
  if (opts.only !== 'objects') for (const [s, g] of lips) mesh(toGeometry(g), matFor((s >= 0 ? built.seasonTexture(s, LIP_TEXTURE, true) : null) ?? built.textureNamed(LIP_TEXTURE, true), 0x9a8a4a))
  if (walls.idx.length && opts.only !== 'objects') mesh(toGeometry(walls), matFor(texOf(CLIFF_TEXTURE), 0x8a6a3a))
  if (banks.idx.length && opts.only !== 'objects') mesh(toGeometry(banks), matFor(built.textureNamed('sea_jimen', true, (r, g, b) => r + g - 2 * b - Math.abs(r - 220) * 0.2), 0xe8d890))

  // tall grass: the game's three leaf pictures one above the other
  if (tall.length && opts.only !== 'objects') for (const s of SEASONS) {
    const some = tall.filter((i) => sOf(i % SIZE, (i / SIZE) | 0) === s)
    if (!some.length) continue
    const flat = (name: string, dy: number) => {
      const tex = (s >= 0 ? built.seasonTexture(s, name, true) : null) ?? built.textureNamed(name, true, green)
      const m = matFor(tex, 0x2a8a3a)
      const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, some.length)
      const m4 = new THREE.Matrix4()
      some.forEach((i, k) => { m4.makeTranslation((i % SIZE) + 0.5, topY(i) + dy, ((i / SIZE) | 0) + 0.5); im.setMatrixAt(k, m4) })
      im.frustumCulled = false
      group.add(im)
    }
    flat('kusa_ec3', 0.125); flat('kusa_ec2', 0.375); flat('kusa_ec1', 0.5)
  }

  const blocked = new Uint8Array(SIZE * SIZE)
  const holders = new Map<number, THREE.Group>()
  if (opts.only !== 'ground') {
    for (const s of SEASONS) {
      const pines = cw.objects.filter((o) => o.kind === 'pine' && sOf(Math.round(o.x - 1), Math.round(o.z - 1)) === s)
      if (!pines.length) continue
      const treePic = (name: string) => (s >= 0 ? built.seasonTexture(s, name, false) : null) ?? built.textureNamed(name, false)
      const side = treePic('ki02ax'), crown = treePic('ki02bx'), base = treePic('ki02c'), tip = treePic('ki02dx')
      const mSide = geo(), mCrown = geo(), mBase = geo(), mTip = geo()
      for (const o of pines) {
        const x = Math.round(o.x - 1), z = Math.round(o.z - 1) // a pine is 2 x 2 tiles
        const gi = Math.max(0, Math.min(SIZE * SIZE - 1, Math.min(SIZE - 1, Math.max(0, x)) + Math.min(SIZE - 1, Math.max(0, z)) * SIZE))
        const y0 = topY(gi) + 0.19
        const flat4 = (g: Geo, y: number) => quad(g, [[x, y, z], [x + 2, y, z], [x + 2, y, z + 2], [x, y, z + 2]], [[0, 0], [1, 0], [1, 1], [0, 1]])
        flat4(mBase, y0); flat4(mCrown, y0 + 1.19); flat4(mTip, y0 + 2.72)
        quad(mSide, [[x, y0, z + 1], [x + 2, y0, z + 1], [x + 2, y0 + 3.3, z + 1], [x, y0 + 3.3, z + 1]], [[0, 1], [1, 1], [1, 0], [0, 0]])
        quad(mSide, [[x + 1, y0, z], [x + 1, y0, z + 2], [x + 1, y0 + 3.3, z + 2], [x + 1, y0 + 3.3, z]], [[0, 1], [1, 1], [1, 0], [0, 0]])
        for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) { const tx = x + a, tz = z + b; if (tx >= 0 && tz >= 0 && tx < SIZE && tz < SIZE) blocked[tz * SIZE + tx] = 1 }
      }
      const add = (g: Geo, tex: THREE.Texture | null) => { if (tex && g.idx.length) mesh(toGeometry(g), matFor(tex, 0x2a6a3a)) }
      add(mBase, base); add(mCrown, crown); add(mTip, tip); add(mSide, side)
    }
    for (const o of cw.objects) {
      if (o.kind !== 'model' || o.pack === undefined || o.model === undefined) continue
      const b = built.makeBuilding(o.pack, o.model)
      if (!b) continue
      const holder = new THREE.Group()
      holder.add(b.obj)
      const box0 = new THREE.Box3().setFromObject(b.obj)
      b.obj.position.set(-(box0.min.x + box0.max.x) / 2, -box0.min.y, -(box0.min.z + box0.max.z) / 2) // the middle of its floor at the origin
      holder.rotation.y = (o.rot * Math.PI) / 180
      const gi = Math.max(0, Math.min(SIZE - 1, Math.floor(o.z))) * SIZE + Math.max(0, Math.min(SIZE - 1, Math.floor(o.x)))
      holder.position.set(o.x, topY(gi), o.z)
      holders.set(o.id, holder)
      group.add(holder)
      holder.updateMatrixWorld(true)
      const wb = new THREE.Box3().setFromObject(holder)
      for (let tz = Math.floor(wb.min.z + 0.25); tz <= Math.floor(wb.max.z - 0.25); tz++) for (let tx = Math.floor(wb.min.x + 0.25); tx <= Math.floor(wb.max.x - 0.25); tx++) if (tx >= 0 && tz >= 0 && tx < SIZE && tz < SIZE) blocked[tz * SIZE + tx] = 1
    }
    for (let i = 0; i < SIZE * SIZE; i++) if (blocked[i] && built.ground[i] !== T.Water) built.ground[i] = T.Tree
  }
  void lv
  return { group, blocked, holders }
}
