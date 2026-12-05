// The shore of every piece of water that touches the ground of the world: the edge of the island, the channels between the rings and the water that eats the island.
// One flat sheet just above the sea. For every pixel of it (16 to a tile, like the game's pictures) it looks for the nearest land tile and draws the game's own sand bed
// (sea_jimen) and foam (sea_zanami: white foam by the land, then the blue of the sea). In editor worlds the distance comes from the coast as it is drawn (`built.coast`),
// so the foam follows its smooth curves. Land = a tile of the mask that the shrinking circle has not taken yet: near the shrinking water the foam follows the island
// tile by tile (a pixel-art circle), as it is cut.
import * as THREE from 'three'
import type { BuiltWorld } from '../rom/chunkWorld'
import { SIZE } from './world'
import { COAST_REACH } from '../world/cliffs'

export function buildShore(built: BuiltWorld, isLand: (x: number, y: number) => boolean): { mesh: THREE.Mesh; foam: THREE.Texture | null } {
  const mask = new Uint8Array(SIZE * SIZE)
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (isLand(x, y)) mask[y * SIZE + x] = 255
  const land = new THREE.DataTexture(mask, SIZE, SIZE, THREE.RedFormat, THREE.UnsignedByteType)
  land.magFilter = THREE.NearestFilter; land.minFilter = THREE.NearestFilter; land.needsUpdate = true
  let maxLand = 0 // the farthest land from the middle: while the circle is still outside it, nothing has been taken
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (mask[y * SIZE + x]) maxLand = Math.max(maxLand, Math.hypot(x + 0.5 - built.uniforms.uCenter.value.x, y + 0.5 - built.uniforms.uCenter.value.y))
  const foam = built.textureNamed('sea_zanami', true)
  const bed = built.textureNamed('sea_jimen', true, (r, g, b) => r + g - 2 * b - Math.abs(r - 220) * 0.2)
  if (bed) { bed.wrapS = THREE.RepeatWrapping; bed.wrapT = THREE.RepeatWrapping; bed.needsUpdate = true }
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uLand: { value: land }, uCoast: { value: built.coast ?? land }, uHasCoast: { value: built.coast ? 1 : 0 }, uMaxLand: { value: maxLand }, uCut: built.uniforms.uCut, uCenter: built.uniforms.uCenter,
      uFoam: { value: foam }, uBed: { value: bed }, uOff: { value: foam ? foam.offset : new THREE.Vector2() }, // (the same vector the game's animation moves)
    },
    vertexShader: 'varying vec2 vXZ;\nvoid main() { vec4 w = modelMatrix * vec4(position, 1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `
uniform sampler2D uLand; uniform sampler2D uFoam; uniform sampler2D uBed; uniform sampler2D uCoast;
uniform float uHasCoast; uniform float uMaxLand;
uniform float uCut; uniform vec2 uCenter; uniform vec2 uOff;
varying vec2 vXZ;
bool isLand(vec2 t) {
  if (t.x < 0.0 || t.y < 0.0 || t.x >= ${SIZE}.0 || t.y >= ${SIZE}.0) return false;
  if (length(t + 0.5 - uCenter) > uCut) return false;
  return texture2D(uLand, (t + 0.5) / ${SIZE}.0).r > 0.5;
}
float coast(vec2 p) { return texture2D(uCoast, p / ${SIZE}.0).r * ${COAST_REACH.toFixed(1)}; }
void main() {
  vec2 q = (floor(vXZ * 16.0) + 0.5) / 16.0;
  vec2 tile = floor(q);
  float best = 99.0;
  vec2 dir = vec2(0.0);
  bool shrunk = uCut < uMaxLand + 0.5 && length(q - uCenter) > uCut - 4.0;
  if (uHasCoast > 0.5 && !shrunk) {
    if (q.x < 0.0 || q.y < 0.0 || q.x > ${SIZE}.0 || q.y > ${SIZE}.0) discard;
    best = coast(q);
    if (best < 0.02) { // (seen only under the raised edge of the ground: sand, not a gap)
      gl_FragColor = vec4(texture2D(uBed, q / 4.0).rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    dir = vec2(coast(q + vec2(0.25, 0.0)) - coast(q - vec2(0.25, 0.0)), coast(q + vec2(0.0, 0.25)) - coast(q - vec2(0.0, 0.25)));
  } else {
    if (isLand(tile)) {
      gl_FragColor = vec4(texture2D(uBed, q / 4.0).rgb, 1.0);
      #include <colorspace_fragment>
      return;
    }
    for (int j = -3; j <= 3; j++) {
      for (int i = -3; i <= 3; i++) {
        vec2 t = tile + vec2(float(i), float(j));
        if (!isLand(t)) continue;
        vec2 off = q - clamp(q, t, t + 1.0);
        float d = length(off);
        if (d < best) { best = d; dir = off; }
      }
    }
  }
  if (best > 3.0) discard;
  float along = abs(dir.x) > abs(dir.y) ? q.y : q.x;
  vec4 f = texture2D(uFoam, vec2(along, min(0.98, (best + 0.15) / 4.0)) + uOff);
  vec3 sand = texture2D(uBed, q / 4.0).rgb;
  float sa = 1.0 - smoothstep(0.1, 1.4, best);
  float fa = f.a * (1.0 - smoothstep(2.2, 3.0, best));
  float a = fa + sa * (1.0 - fa);
  if (a < 0.02) discard;
  gl_FragColor = vec4((f.rgb * fa + sand * sa * (1.0 - fa)) / a, a);
  #include <colorspace_fragment>
}`,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE + 12, SIZE + 12).rotateX(-Math.PI / 2), mat)
  mesh.position.set(SIZE / 2, built.waterY + 0.016, SIZE / 2)
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  return { mesh, foam }
}
