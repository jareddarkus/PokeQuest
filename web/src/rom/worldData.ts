// The part of the Unova map that the game uses as its island. At import time we copy the needed map files out of the
// player's game file into the player's browser storage; the game then builds its 3D world from those.
import { NdsFile, parseNarc } from './nds'
import { decodeTexture, readModelName, readModels, readTexFile } from './nitro'
import { BUILDING_PACKS_NARC, BUILDING_TEX_NARC, CENTER_MODEL, GYM_MODELS, PEAK_MODELS, choosePack, parsePack, readBuildingTable, type BuildingSpec } from './buildings'

/** A block of n x n neighbouring map chunks (each 32 x 32 tiles) taken from the real Unova overworld grid. */
export interface WorldWindow { x0: number; y0: number; n: number }
/** the game's grey cobblestone ground and a rocky ground (the peak) */
export const STONE_TEXTURES = ['o23_yuka_a_', 'h06iwa01']
/** the floor of the summit (world/peak.ts): gold bricks, white tiles, the great paving and the emblem stone */
export const PEAK_FLOORS = ['o38_renga', 'C12_tile', 'o38_yuka2', 'o38_mon_mark']
export const WORLD_WINDOW: WorldWindow = { x0: 20, y0: 5, n: 5 }

export interface ChunkData { gx: number; gy: number; map: Uint8Array; texIndex: number }
export interface ChunkBuildings { gx: number; gy: number; pack: number; items: BuildingSpec[] }
export interface WorldData {
  window: WorldWindow
  chunks: ChunkData[]
  textures: Record<number, Uint8Array>
  buildings?: ChunkBuildings[]
  packs?: Record<number, { bld: Uint8Array; tex: Uint8Array }>
  anims?: Uint8Array[] // texture animation files (water ...), a/0/6/8
  /** the map pictures of the four seasons (spring, summer, autumn, snowy winter) */
  seasons?: Uint8Array[]
  /** extra map picture files for pictures the island's own pieces do not have (the stone ground of the peak) */
  extra?: Uint8Array[]
}

export async function extractWorldData(nds: NdsFile, win: WorldWindow, onProgress?: (t: string, done: number, total: number) => void): Promise<WorldData> {
  const maps = parseNarc(await nds.get('a/0/0/8'))
  const texFiles = parseNarc(await nds.get('a/0/1/4'))
  const archiveNames = texFiles.map((t) => { const f = readTexFile(t); return f ? new Set(f.texs.map((x) => x.name)) : null })
  const packFiles = parseNarc(await nds.get(BUILDING_PACKS_NARC))
  const packTex = parseNarc(await nds.get(BUILDING_TEX_NARC))
  const packs = packFiles.map((f) => parsePack(f))
  const buildings: ChunkBuildings[] = []
  const usedPacks: Record<number, { bld: Uint8Array; tex: Uint8Array }> = {}
  const chunks: ChunkData[] = []
  const textures: Record<number, Uint8Array> = {}
  for (let i = 0; i < maps.length; i++) {
    if (i % 25 === 0) { onProgress?.('Reading the island map…', i, maps.length); await new Promise((r) => setTimeout(r)) }
    const m = maps[i]
    const dv = new DataView(m.buffer, m.byteOffset, m.byteLength)
    const bmd = m.subarray(dv.getUint32(4, true))
    const name = readModelName(bmd)
    const mm = name ? /^map(\d+)_(\d+)$/.exec(name) : null
    if (!mm) continue
    const gx = Number(mm[1]), gy = Number(mm[2])
    if (gx < win.x0 || gx >= win.x0 + win.n || gy < win.y0 || gy >= win.y0 + win.n) continue
    const model = readModels(bmd)[0]
    const need = Array.from(new Set(model.materials.map((x) => x.texture).filter(Boolean))) as string[]
    const texIndex = archiveNames.findIndex((s) => s !== null && need.every((n) => s.has(n)))
    if (texIndex < 0) continue
    textures[texIndex] = new Uint8Array(texFiles[texIndex]) // copy
    chunks.push({ gx, gy, map: new Uint8Array(m), texIndex })
    const table = readBuildingTable(m)
    if (table.length) {
      const pk = choosePack(table.map((b) => b.id), packs)
      if (pk >= 0 && packs[pk]) {
        const items: BuildingSpec[] = []
        for (const b of table) {
          const mi = packs[pk]!.ids.indexOf(b.id)
          if (mi >= 0) items.push({ model: mi, x: b.x, y: b.y, z: b.z, rot: b.rot })
        }
        if (items.length) {
          buildings.push({ gx, gy, pack: pk, items })
          if (!usedPacks[pk]) usedPacks[pk] = { bld: new Uint8Array(packFiles[pk]), tex: new Uint8Array(packTex[pk]) }
        }
      }
    }
  }
  onProgress?.('Reading the island map…', maps.length, maps.length)
  for (const g of [...GYM_MODELS, CENTER_MODEL, ...Object.values(PEAK_MODELS)]) if (!usedPacks[g.pack] && packFiles[g.pack]) usedPacks[g.pack] = { bld: new Uint8Array(packFiles[g.pack]), tex: new Uint8Array(packTex[g.pack]) }
  let anims: Uint8Array[] = []
  try { anims = parseNarc(await nds.get('a/0/6/8')).map((f) => new Uint8Array(f)) } catch { /* no animations */ }
  // The game keeps every outdoor picture set four times, one after the other: spring (2, 6, 10 ...), summer, autumn, winter. Spring to autumn: the first group;
  // winter: the first set whose grass is really covered in snow. The stone ground: the first set that has that cobblestone.
  const has = (i: number, name: string) => !!archiveNames[i]?.has(name)
  const snowy = (i: number): boolean => {
    const f = readTexFile(texFiles[i]), t = f?.texs.find((x) => x.name === 'grass01ax')
    if (!f || !t) return false
    const d = decodeTexture(t, f.pals.find((p) => p.name === 'grass01ax_pl') ?? f.pals[0])
    let r = 0, g = 0, b = 0, n = 0
    for (let k = 0; k < d.rgba.length; k += 4) if (d.rgba[k + 3] > 100) { r += d.rgba[k]; g += d.rgba[k + 1]; b += d.rgba[k + 2]; n++ }
    return n > 0 && Math.min(r, g, b) / n > 225
  }
  let winter = -1
  for (let i = 5; i < texFiles.length && winter < 0; i += 4) if (has(i, 'grass01ax') && has(i, 'ki02bx') && snowy(i)) winter = i
  const seasonIds = [2, 3, 4, winter >= 0 ? winter : 5]
  const seasons = seasonIds.every((i) => has(i, 'grass01ax')) ? seasonIds.map((i) => new Uint8Array(texFiles[i])) : []
  const stoneSets = [...new Set([...STONE_TEXTURES, ...PEAK_FLOORS].map((name) => archiveNames.findIndex((s) => !!s?.has(name))))].filter((i) => i >= 0)
  const extra = stoneSets.map((i) => new Uint8Array(texFiles[i]))
  return { window: win, chunks, textures, buildings, packs: usedPacks, anims, seasons, extra }
}

