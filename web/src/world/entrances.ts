// The ground in front of every gym and Pokémon Center is plain path: no tall grass and no trees, so that nobody walks (or wakes up) into either.
import { SIZE, T, type World } from '../game/world'
import { PATH_TEXTURE, texIndex, type CustomWorld } from './customWorld'

/** how far the cleared square in front of a door reaches: this many tiles to each side, and this many towards the camera */
export const APRON_SIDE = 3
export const APRON_DEPTH = 4

/** For a world of the editor: returns a copy with the squares in front of the doors turned into path (and `world` changed to match), or null when nothing had to change. */
export function clearEntrances(cw: CustomWorld, world: World): CustomWorld | null {
  const apron = new Set<number>()
  for (const g of world.gyms) {
    if (g.custom) continue // (a gym placed in the editor: the owner decides what is around it)
    const level = cw.level[g.doorY * SIZE + g.doorX]
    for (let dy = 1; dy <= APRON_DEPTH; dy++) for (let dx = -APRON_SIDE; dx <= APRON_SIDE; dx++) {
      const x = g.doorX + dx, y = g.doorY + dy
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue
      const i = y * SIZE + x
      if (cw.level[i] === level && (cw.kind[i] === T.Grass || cw.kind[i] === T.Tall || cw.kind[i] === T.Tree)) apron.add(i)
    }
  }
  if (!apron.size) return null
  const out: CustomWorld = { ...cw, tex: [...cw.tex], tile: new Uint16Array(cw.tile), kind: new Uint8Array(cw.kind), objects: [] }
  const path = texIndex(out, PATH_TEXTURE)
  const open = (i: number) => { if (world.tiles[i] === T.Tall || world.tiles[i] === T.Tree) world.tiles[i] = T.Grass }
  for (const i of apron) { out.kind[i] = T.Grass; out.tile[i] = path; open(i) }
  for (const o of cw.objects) {
    // a pine (2 x 2 tiles) that reaches into a cleared square is taken away altogether
    const x = Math.round(o.x - 1), z = Math.round(o.z - 1)
    const cells = [0, 1, SIZE, SIZE + 1].map((d) => z * SIZE + x + d)
    if (o.kind === 'pine' && cells.some((i) => apron.has(i))) cells.forEach(open)
    else out.objects.push(o)
  }
  return out
}
