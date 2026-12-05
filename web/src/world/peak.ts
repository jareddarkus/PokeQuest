// The summit of an editor world whose middle is the game's grey stone: the place where the last trainers meet, dressed with pieces of the game itself.
// North: the great gate temple of the Victory Road. West and east: two of its badge gate walls. Middle: the golden fountain, with lamps
// around it. South: two bells. On the ground: a floor of rings and four avenues in the pictures of those places. Nothing else changes: it is all added when drawn.
import * as THREE from 'three'
import type { BuiltWorld } from '../rom/chunkWorld'
import { applyClip } from '../rom/mapModel'
import { PEAK_MODELS } from '../rom/buildings'
import { PEAK_FLOORS, STONE_TEXTURES } from '../rom/worldData'
import { C, SIZE, T } from '../game/world'
import type { CustomWorld, PlacedObject } from './customWorld'

/** the radius (tiles) the summit is laid out for; smaller stone grounds are left as they are */
const NEEDS = 17

/** The radius of the stone ground in the middle of the island (0 = the middle is not stone, so there is no summit to dress). */
export function summitRadius(cw: CustomWorld): number {
  const stone = (i: number) => cw.kind[i] !== T.Water && !!cw.tile[i] && STONE_TEXTURES.includes(cw.tex[cw.tile[i] - 1])
  let r = 0
  while (r < C - 1 && stone((C - r - 1) * SIZE + C)) r++
  return r >= NEEDS && stone(C * SIZE + C) ? r : 0
}

/** The pieces of the summit, as if they had been placed in the editor (negative numbers: they are not part of the saved world). */
export function summitObjects(): PlacedObject[] {
  const m = PEAK_MODELS
  const list: Array<[{ pack: number; model: number }, number, number, number, boolean?]> = [
    // model, x, z (from the middle), turn, walk-through
    [m.temple, 0, -10, 0],
    [m.wallWest, -13, 0, 90],
    [m.wallEast, 13, 0, -90],
    [m.fountain, 0, 1, 0],
    [m.lamps, 0, 1, 0, true],
    [m.bell, -7, 12, 0],
    [m.bell, 7, 12, 0],
  ]
  return list.map(([mod, dx, dz, rot, walk], k) => ({ id: -1 - k, kind: 'model', pack: mod.pack, model: mod.model, x: C + dx, z: C + dz, rot, walk }))
}

/** The tiles under the four lamp posts: the lamps are one wide model that can be walked through, only the posts stand in the way. */
export const summitPosts = (): number[] => [[-8, -3], [7, -3], [-8, 4], [7, 4]].map(([dx, dz]) => (C + dz) * SIZE + C + dx)

/** The floor of the summit: rings and avenues drawn pixel by pixel (16 to a tile) at height `y`. Null when the game's pictures are not there. */
export function summitFloor(built: BuiltWorld, y: number): THREE.Mesh | null {
  const [gold, white, ornate, mark] = PEAK_FLOORS.map((name) => built.textureNamed(name, true))
  if (!gold || !white || !ornate || !mark) return null
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  applyClip(mat, built.uniforms)
  const clipCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    clipCompile(shader, renderer)
    shader.uniforms.uGold = { value: gold }
    shader.uniforms.uWhite = { value: white }
    shader.uniforms.uOrnate = { value: ornate }
    shader.uniforms.uMark = { value: mark }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uGold, uWhite, uOrnate, uMark;')
      .replace('#include <map_fragment>', [
        `vec2 pqQ = (floor(vWPos.xz * 16.0) + 0.5) / 16.0 - ${C}.0;`, // (from the middle of the island)
        'float pqR = length(pqQ);',
        'vec2 pqA = abs(pqQ);',
        'float pqSide = min(pqA.x, pqA.y);', // (how far from the middle line of the nearest avenue)
        'vec2 pqM = (pqA - 9.0 * vec2(1.0)) / 3.0 + 0.5;', // (the four emblem stones, on the diagonals)
        'vec3 pqCol;',
        'vec3 pqGold = texture2D(uGold, vWPos.xz / 2.0).rgb;',
        'vec3 pqWhite = texture2D(uWhite, vWPos.xz / 2.0).rgb;',
        'if (length(pqM - 0.5) < 0.47) pqCol = texture2D(uMark, pqM).rgb;', // (round: the corners of the picture are white)
        // the great paving has a dark and a light half: dark under the fountain, a light ring around it
        'else if (pqR < 5.0) pqCol = texture2D(uOrnate, vec2(fract(vWPos.x / 2.0) * 0.5 + (pqR < 4.0 ? 0.5 : 0.0), vWPos.z / 4.0)).rgb;',
        'else if (pqR < 5.75) pqCol = pqGold;',
        'else if (pqR < 9.0) pqCol = pqWhite;',
        'else if (pqR < 10.0) pqCol = pqGold;',
        'else if (pqR < 15.5 && pqSide < 2.0) pqCol = pqWhite;',
        'else if (pqR < 15.5 && pqSide < 2.5) pqCol = pqGold;',
        'else if (pqR >= 15.5 && pqR < 16.25) pqCol = pqGold;',
        'else discard;',
        'diffuseColor = vec4(pqCol, 1.0);',
      ].join('\n'))
  }
  mat.customProgramCacheKey = () => 'pq-summit-floor'
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(34, 34).rotateX(-Math.PI / 2), mat)
  mesh.position.set(C, y + 0.014, C)
  mesh.frustumCulled = false
  return mesh
}
