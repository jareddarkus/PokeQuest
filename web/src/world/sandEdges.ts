// Where sand (shores and paths) meets grass, drawn the way the game draws its roads: the sand picture (michi01b) inside, and along the edge the game's own transition
// strip (michi01a: grass tufts on one side, sand on the other; one per season). Walking stays tile by tile; the edge that is drawn is smoothed, so the steps of the
// tiles become gentle curves. For every pixel the shader looks up how far it is from that smooth edge (a small precomputed picture) and takes that row of the strip.
import * as THREE from 'three'
import type { BuiltWorld } from '../rom/chunkWorld'
import { applyClip } from '../rom/mapModel'
import { SIZE } from '../game/world'
import { SEASON_GLSL } from './seasonBlend'

export const SAND_TEXTURE = 'michi01b'
export const SAND_EDGE_TEXTURE = 'michi01a'

const RES = 4 // samples of the distance picture per tile
const SIGMA = 0.75 // how much the steps are rounded off (in tiles)

/**
 * The distance (in tiles, -1 .. 1, positive = on the sand) from every point to the smoothed edge of the sand, as a picture.
 * `water` tiles count like the land next to them, so that no grass edge is drawn between sand and sea.
 */
export function sandField(isSand: (i: number) => boolean, isWater: (i: number) => boolean): THREE.DataTexture {
  const tile = new Float32Array(SIZE * SIZE).fill(-1) // -1 = not known yet
  for (let i = 0; i < SIZE * SIZE; i++) if (!isWater(i)) tile[i] = isSand(i) ? 1 : 0
  for (let pass = 0; pass < 3; pass++) {
    const before = tile.slice()
    for (let z = 0; z < SIZE; z++) for (let x = 0; x < SIZE; x++) {
      if (before[z * SIZE + x] >= 0) continue
      let sum = 0, n = 0
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, nz = z + dz
        const v = nx >= 0 && nz >= 0 && nx < SIZE && nz < SIZE ? before[nz * SIZE + nx] : -1
        if (v >= 0) { sum += v; n++ }
      }
      if (n) tile[z * SIZE + x] = sum / n
    }
  }
  const W = SIZE * RES
  const kernel: number[] = []
  const reach = Math.ceil(SIGMA * RES * 2.5)
  for (let k = -reach; k <= reach; k++) kernel.push(Math.exp(-(k * k) / (2 * (SIGMA * RES) ** 2)))
  const total = kernel.reduce((a, b) => a + b, 0)
  const clamp = (v: number) => (v < 0 ? 0 : v >= W ? W - 1 : v)
  const row = new Float32Array(W * W), blur = new Float32Array(W * W)
  for (let z = 0; z < W; z++) for (let x = 0; x < W; x++) {
    let s = 0
    for (let k = -reach; k <= reach; k++) s += kernel[k + reach] * Math.max(0, tile[((z / RES) | 0) * SIZE + ((clamp(x + k) / RES) | 0)])
    row[z * W + x] = s / total
  }
  for (let z = 0; z < W; z++) for (let x = 0; x < W; x++) {
    let s = 0
    for (let k = -reach; k <= reach; k++) s += kernel[k + reach] * row[clamp(z + k) * W + x]
    blur[z * W + x] = s / total
  }
  const out = new Uint8Array(W * W)
  for (let z = 0; z < W; z++) for (let x = 0; x < W; x++) {
    const v = blur[z * W + x]
    const gx = (blur[z * W + clamp(x + 1)] - blur[z * W + clamp(x - 1)]) * RES / 2
    const gz = (blur[clamp(z + 1) * W + x] - blur[clamp(z - 1) * W + x]) * RES / 2
    const d = Math.max(-1, Math.min(1, (v - 0.5) / Math.max(0.12, Math.hypot(gx, gz))))
    out[z * W + x] = Math.round((d + 1) * 127.5)
  }
  const tex = new THREE.DataTexture(out, W, W, THREE.RedFormat, THREE.UnsignedByteType)
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true
  return tex
}

/** The material that lays the sand and its edge over the ground (with `seasons`: each season's pictures, fading into each other). Null when the game's pictures are not there. */
export function sandMaterial(built: BuiltWorld, field: THREE.DataTexture, seasons: boolean): THREE.MeshBasicMaterial | null {
  const pic = (season: number, name: string) => (seasons ? built.seasonTexture(season, name, true) : null) ?? built.textureNamed(name, true)
  const sands = [0, 1, 2, 3].map((s) => pic(s, SAND_TEXTURE)), edges = [0, 1, 2, 3].map((s) => pic(s, SAND_EDGE_TEXTURE))
  if (sands.includes(null) || edges.includes(null)) return null
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  applyClip(mat, built.uniforms)
  const clipCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    clipCompile(shader, renderer)
    shader.uniforms.uField = { value: field }
    sands.forEach((t, k) => { shader.uniforms[`uSand${k}`] = { value: t } })
    edges.forEach((t, k) => { shader.uniforms[`uEdge${k}`] = { value: t } })
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', [
        '#include <common>',
        'uniform sampler2D uField;',
        'uniform sampler2D uSand0, uSand1, uSand2, uSand3;',
        'uniform sampler2D uEdge0, uEdge1, uEdge2, uEdge3;',
        SEASON_GLSL,
        `float pqDist(vec2 p) { return texture2D(uField, p / ${SIZE}.0).r * 2.0 - 1.0; }`,
      ].join('\n'))
      .replace('#include <map_fragment>', [
        'vec2 pqQ = (floor(vWPos.xz * 16.0) + 0.5) / 16.0;',
        'float pqSd = pqDist(pqQ);',
        'if (pqSd < -0.5) discard;',
        'float pqGx = pqDist(pqQ + vec2(0.25, 0.0)) - pqDist(pqQ - vec2(0.25, 0.0));',
        'float pqGz = pqDist(pqQ + vec2(0.0, 0.25)) - pqDist(pqQ - vec2(0.0, 0.25));',
        'float pqAlong = abs(pqGx) > abs(pqGz) ? vWPos.z : vWPos.x;', // (the strip runs along the edge)
        'vec4 pqW = pqSeasons(vWPos.xz);',
        'vec2 pqUv = pqSd < 0.5 ? vec2(pqAlong, clamp(pqSd + 0.5, 0.03, 0.97)) : vWPos.xz;',
        'vec3 pqCol = pqSd < 0.5',
        '  ? texture2D(uEdge0, pqUv).rgb * pqW.x + texture2D(uEdge1, pqUv).rgb * pqW.y + texture2D(uEdge2, pqUv).rgb * pqW.z + texture2D(uEdge3, pqUv).rgb * pqW.w',
        '  : texture2D(uSand0, pqUv).rgb * pqW.x + texture2D(uSand1, pqUv).rgb * pqW.y + texture2D(uSand2, pqUv).rgb * pqW.z + texture2D(uSand3, pqUv).rgb * pqW.w;',
        'diffuseColor = vec4(pqCol, 1.0);',
      ].join('\n'))
  }
  mat.customProgramCacheKey = () => 'pq-sand-edges'
  return mat
}
