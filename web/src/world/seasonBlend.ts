// The four seasons of the island (spring north east, then clockwise summer, autumn, winter) fade into each other: along the two lines where they meet, the pictures of the
// neighbouring seasons are mixed over a wide band with a wavy, natural edge. Used by everything that has a picture per season (ground, sand, cliff lip, tall grass, pines).
import * as THREE from 'three'
import { applyClip, type ClipUniforms } from '../rom/mapModel'
import { C } from '../game/world'

/** half the width of the band in which two seasons mix (tiles) */
const BLEND = 7

/** shader code: pqSeasons(place) = how much of spring, summer, autumn and winter is at that place (the four add up to 1) */
export const SEASON_GLSL = [
  'float pqHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float pqNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(pqHash(i), pqHash(i + vec2(1.0, 0.0)), f.x), mix(pqHash(i + vec2(0.0, 1.0)), pqHash(i + vec2(1.0, 1.0)), f.x), f.y); }',
  'vec4 pqSeasons(vec2 p) {',
  '  p = (floor(p * 16.0) + 0.5) / 16.0;', // (in the game's pixel size)
  '  vec2 w = (vec2(pqNoise(p * 0.17), pqNoise(p * 0.17 + 31.0)) - 0.5) * 6.0 + (vec2(pqNoise(p * 0.6 + 7.0), pqNoise(p * 0.6 + 53.0)) - 0.5) * 2.0;',
  `  float e = smoothstep(${(C - BLEND).toFixed(1)}, ${(C + BLEND).toFixed(1)}, p.x + w.x);`,
  `  float s = smoothstep(${(C - BLEND).toFixed(1)}, ${(C + BLEND).toFixed(1)}, p.y + w.y);`,
  '  return vec4(e * (1.0 - s), e * s, (1.0 - e) * s, (1.0 - e) * (1.0 - s));',
  '}',
].join('\n')

/**
 * Gives a flat material (made like the others of the world, with `map` = the spring picture) the pictures of all four seasons, mixed by place.
 * Where the shapes of the pictures differ (tall grass, pines) the shape of the strongest season is used.
 */
export function applySeasons(mat: THREE.MeshBasicMaterial, pics: THREE.Texture[], clip: ClipUniforms): void {
  mat.map = pics[0]
  applyClip(mat, clip)
  const clipCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    clipCompile(shader, renderer)
    shader.uniforms.uS1 = { value: pics[1] }
    shader.uniforms.uS2 = { value: pics[2] }
    shader.uniforms.uS3 = { value: pics[3] }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uS1;\nuniform sampler2D uS2;\nuniform sampler2D uS3;\n' + SEASON_GLSL)
      .replace('#include <map_fragment>', [
        'vec4 pqW = pqSeasons(vWPos.xz);',
        'vec4 pq0 = texture2D(map, vMapUv), pq1 = texture2D(uS1, vMapUv), pq2 = texture2D(uS2, vMapUv), pq3 = texture2D(uS3, vMapUv);',
        'float pqTop = max(max(pqW.x, pqW.y), max(pqW.z, pqW.w));',
        'vec4 pqMain = pqW.x >= pqTop ? pq0 : pqW.y >= pqTop ? pq1 : pqW.z >= pqTop ? pq2 : pq3;',
        'vec4 pqA = vec4(pq0.a, pq1.a, pq2.a, pq3.a) * pqW;', // (see-through spots of one season take no colour part)
        'float pqSum = pqA.x + pqA.y + pqA.z + pqA.w;',
        'vec3 pqRgb = pqSum > 0.001 ? (pq0.rgb * pqA.x + pq1.rgb * pqA.y + pq2.rgb * pqA.z + pq3.rgb * pqA.w) / pqSum : pqMain.rgb;',
        'diffuseColor *= vec4(pqRgb, pqMain.a);',
      ].join('\n'))
  }
  mat.customProgramCacheKey = () => 'pq-seasons'
}
