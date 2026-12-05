// Leaves blowing around while you walk: the game's own fallen-leaf pictures (effects archive file 96, "ochiba_e1": an oval and a maple leaf, each in two colours),
// tinted for the season of the quarter of the island you are in. Only a few, now and then.
import * as THREE from 'three'
import { loadLeafPicture } from '../rom/grassFx'

/** the colour of each of the four leaf pictures (oval, oval, maple, maple) per season: spring, summer, autumn (null = the game's own red and yellow), winter */
const TINTS: Array<Array<[number, number, number]> | null> = [
  [[134, 200, 80], [176, 224, 104], [244, 150, 184], [250, 190, 212]],
  [[56, 148, 64], [104, 184, 56], [40, 128, 72], [128, 192, 64]],
  null,
  [[196, 224, 244], [240, 248, 255], [176, 208, 236], [228, 240, 252]],
]
const MAX = 10

function pictures(src: HTMLCanvasElement, season: number): THREE.CanvasTexture[] {
  const half = src.width / 2
  return [0, 1, 2, 3].map((k) => {
    const c = document.createElement('canvas'); c.width = half; c.height = half
    const g = c.getContext('2d')!
    g.drawImage(src, (k % 2) * half, Math.floor(k / 2) * half, half, half, 0, 0, half, half)
    const tint = TINTS[season]?.[k]
    if (tint) {
      const d = g.getImageData(0, 0, half, half)
      let sum = 0, n = 0
      for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] > 40) { sum += d.data[i] + d.data[i + 1] + d.data[i + 2]; n++ }
      const mean = sum / Math.max(1, n) // (the shading of the picture is kept: darker pixels stay darker)
      for (let i = 0; i < d.data.length; i += 4) {
        const light = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / mean
        for (let j = 0; j < 3; j++) d.data[i + j] = Math.max(0, Math.min(255, tint[j] * (0.45 + 0.55 * light)))
      }
      g.putImageData(d, 0, 0)
    }
    const t = new THREE.CanvasTexture(c)
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace
    return t
  })
}

interface Leaf { sp: THREE.Sprite; vx: number; vz: number; vy: number; age: number; life: number; phase: number; spin: number }

export function makeLeaves(scene: THREE.Scene) {
  let sets: THREE.CanvasTexture[][] | null = null
  void loadLeafPicture().then((src) => { if (src) sets = [0, 1, 2, 3].map((s) => pictures(src, s)) })
  const live: Leaf[] = []
  let wait = 0.6
  return {
    /** every frame: `walking` = the player is on the move; (x, y, z) = where the player stands; season 0 - 3 (spring ... winter), or -1 = none here */
    update(dt: number, walking: boolean, x: number, y: number, z: number, season: number) {
      if (walking && sets && season >= 0) {
        wait -= dt
        if (wait <= 0) {
          wait = 0.9 + Math.random() * 2.2
          const many = 1 + Math.floor(Math.random() * 3)
          for (let n = 0; n < many && live.length < MAX; n++) {
            const mat = new THREE.SpriteMaterial({ map: sets[season][Math.floor(Math.random() * 4)], transparent: true, depthWrite: false, alphaTest: 0.05 })
            const sp = new THREE.Sprite(mat)
            const size = 0.34 + Math.random() * 0.18
            sp.scale.set(size, size, 1)
            sp.userData.size = size
            sp.renderOrder = 8
            sp.position.set(x - 2 + Math.random() * 10, y + 2.2 + Math.random() * 2.6, z - 5 + Math.random() * 8)
            scene.add(sp)
            live.push({ sp, vx: -(0.9 + Math.random() * 1.4), vz: 0.2 + Math.random() * 0.8, vy: -(0.45 + Math.random() * 0.5), age: 0, life: 3.5 + Math.random() * 2.5, phase: Math.random() * 6.3, spin: (Math.random() - 0.5) * 5 })
          }
        }
      }
      for (let i = live.length - 1; i >= 0; i--) {
        const l = live[i]
        l.age += dt
        const swing = Math.sin(l.age * 3.2 + l.phase)
        l.sp.position.x += (l.vx + swing * 0.7) * dt
        l.sp.position.y += (l.vy + Math.cos(l.age * 4.1 + l.phase) * 0.45) * dt
        l.sp.position.z += l.vz * dt
        const size = l.sp.userData.size as number
        l.sp.scale.set(size * (0.35 + 0.65 * Math.abs(Math.cos(l.age * 4 + l.phase))), size, 1) // (it turns over in the air)
        const mat = l.sp.material
        mat.rotation += l.spin * dt
        mat.opacity = Math.min(1, l.age * 3, (l.life - l.age) * 1.5)
        if (l.age >= l.life) { scene.remove(l.sp); mat.dispose(); live.splice(i, 1) }
      }
    },
    get count() { return live.length },
    dispose() { for (const l of live) { scene.remove(l.sp); l.sp.material.dispose() } live.length = 0 },
  }
}
