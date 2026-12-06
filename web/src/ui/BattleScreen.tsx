import { useKeyAction } from '../game/keys'
import { SplFx } from '../rom/splFx'
import { runEffScript, FIRST_EFFECT, type EffHost, type Side as MonSide } from '../rom/effVm'
import { useEffect, useMemo, useRef, useState } from 'react'
import { snap } from './pixel'
import { BattleSession, type BattleEvent, type Request } from '../battle/engine'
import { PvpGuestSession } from '../battle/pvp'
import { allSpecies, dexNum, expForLevel, levelUpMoves, maxHp, statsOf, type Mon } from '../data/dex'
import { ITEMS } from '../data/items'
import {
  addEvs, catchChance, evYield, evolve, expGain, healMon, levelEvolution, rollCatch, useItemFromBag, type Trainer,
} from '../game/state'
import { useUiUrl } from './CmdButton'
import StatusIcon from './StatusIcon'
import BattleBackdrop from './BattleBackdrop'
import BattleTransition from './BattleTransition'
import type { BattleBackdrop3D } from '../rom/battleScene'
import { SIDE_ASPECT, type BattleLayout } from '../rom/battleScene'
import MonSprite, { preloadPixel } from './MonSprite'
import { CommandScreen, IdleBall, MoveScreen, dsScale, sideLayout } from './DsMenu'
import PartyScreen from './PartyScreen'
import BagScreen from './BagScreen'
import { Dex } from '@pkmn/sim'
import { music } from '../audio/music'
import { warmAnim } from './AnimSprite'
import { trainerBackPic, trainerFrontPic } from '../rom/trainerPics'
import { hardEdges, type AnimatedSprite } from '../rom/anim'
import { backClassForSprite, playerBackClass, trainerClassFor } from '../data/trainerClasses'
import { MoveFx, FX_NAMES } from './moveFx'
import { trText, useLang } from '../i18n'
import FontText from './FontText'
import { getTheme, setTheme, useTheme } from './theme'
import { RULES } from '../game/rules'
import { nameOf } from '../i18n'

export type BattleKind = 'wild' | 'trainer' | 'gym'
/** An online duel (two players at the peak): who runs the battle, and how messages go to / come from the other player. */
export interface PvpLink {
  role: 'host' | 'guest'
  hostName: string
  guestName: string
  send: (type: string, data: unknown) => void
  listen: (cb: (type: string, data: unknown) => void) => () => void
}
export type BattleOutcome = 'win' | 'lose' | 'caught' | 'ran'

interface Props {
  trainer: Trainer
  foeTeam: Mon[]
  kind: BattleKind
  foeName?: string
  /** identifies the trainer (its picture is chosen from it) */
  foeSeed?: string
  /** the battle picture (class number) of the same kind of trainer as the character that walked up to you */
  foeClass?: number
  /** set for a duel against another player */
  pvp?: PvpLink
  /** set when you are only watching another player's battle: the events come from them and nothing can be chosen */
  spectate?: { who: string; listen: (cb: (evs: BattleEvent[]) => void) => () => void }
  /** your own battle is being watched: every event of it is handed over here */
  stream?: (evs: BattleEvent[]) => void
  /** the player's character is the girl */
  playerGirl?: boolean
  /** the walking character you chose as your skin (its battle picture is chosen to match) */
  playerSprite?: number
  /** how fast the message text is typed */
  textSpeed?: 'slow' | 'normal' | 'fast' | 'instant'
  onEnd: (outcome: BattleOutcome, trainer: Trainer) => void
  /** a friendly battle: it can be left at any time */
  onLeave?: () => void
}

export interface Side { uid: string; species: string; level: number; hp: number; maxHp: number; shiny: boolean; fainted: boolean; status?: string }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
let sendKey = 0

/** Milliseconds per typed letter (a tap on the message box finishes the sentence at once). */
export const CHAR_MS = { slow: 55, normal: 30, fast: 13, instant: 0 }

/** The battle message, typed letter by letter. The sentence is translated first, so the page never types English and then flips to Spanish. */
export function TypedText({ text, ms, skip }: { text: string; ms: number; skip: number }) {
  useLang()
  const full = trText(text)
  const [n, setN] = useState(ms ? 0 : full.length)
  useEffect(() => {
    if (!ms) { setN(full.length); return }
    setN(0)
    let i = 0
    const id = window.setInterval(() => { i++; setN(i); if (i >= full.length) window.clearInterval(id) }, ms)
    return () => window.clearInterval(id)
  }, [full, ms])
  useEffect(() => { if (skip) setN(full.length) }, [skip])
  // the log box is as wide as the lower screen, so its text is as big as the lower screen's pixels (the game's own font: white with a light grey shadow)
  const S = dsScale()
  useDsK() // (re-draw when the window changes size)
  if (useTheme() === 'modern') return <span className="mxb-text" style={{ fontSize: 8.4 * S }}>{full.slice(0, n)}</span>
  return <FontText text={full} reveal={n} k={S} font={0} color="#f8f8f8" shadow="#a4b0b0" maxWidth={Math.floor(256 - 16)} style={{ textAlign: 'left' }} />
}

/** The nearest whole number of device pixels per picture pixel (the player's back picture is about 0.57 of the platform's width in the game: platform 136 DS pixels, picture 77). */
function snapNear(k: number): number {
  const dpr = window.devicePixelRatio || 1
  return Math.max(1 / dpr, Math.round(k * dpr) / dpr)
}

/** A trainer standing on a platform: the foe's still picture, or the player's back picture that throws the ball. Slides away when `out`. */
function TrainerFigure({ still, sprite, k, side, out, play, sil }: { still?: HTMLCanvasElement | null; sprite?: AnimatedSprite | null; k: number; side: 'foe' | 'me'; out: boolean; play: number; sil?: 0 | 1 }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const size = still ? 80 : sprite?.size ?? 128
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, size, size)
    if (still) { ctx.drawImage(still, 0, 0); return }
    if (!sprite) return
    if (!play) { sprite.draw(ctx, 0); hardEdges(ctx, size, size); return }
    let raf = 0
    const t0 = performance.now()
    const tick = () => {
      const t = ((performance.now() - t0) / 1000) * 60
      ctx.clearRect(0, 0, size, size)
      sprite.draw(ctx, Math.min(t, sprite.loopLength - 1))
      hardEdges(ctx, size, size)
      if (t < sprite.loopLength) raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [still, sprite, play, size])
  // your trainer is cut off at the legs: scale it (about its top, so it does not move) until its feet reach the bottom of the screen
  useEffect(() => {
    const c = ref.current
    if (!c || side !== 'me') return
    const fit = () => {
      c.style.scale = ''
      const r = c.getBoundingClientRect(), root = c.closest('.fullscreen')?.getBoundingClientRect()
      if (!root || r.height < 1) return
      // the hair is the fixed point (the first row with a picture), so the head stays where it is
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
      let row = 0
      while (row < c.height - 1 && !d.subarray(row * c.width * 4, (row + 1) * c.width * 4).some((v, i) => i % 4 === 3 && v > 10)) row++
      const y0 = r.top + (row / c.height) * r.height
      const s = (root.bottom - y0) / (r.bottom - y0)
      c.style.transformOrigin = `50% ${(row / c.height) * 100}%`
      if (s > 1 && s < 3) c.style.scale = String(s)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [side, size, k, sprite, play])
  return <canvas ref={ref} width={size} height={size} className={`tr-fig ${side} ${out ? 'out' : sil === undefined ? '' : `sil${sil}`}`} style={{ width: size * k, height: size * k }} />
}

/**
 * The row of six small Poké Balls of a team (measured on the reference video, in DS pixels): a black bar slides in from the screen edge (foe: from the left
 * at y 49, yours: from the right at y 124), the six balls sit above it 15 pixels apart (foe y 40, yours y 114), the places with a Pokémon nearest the middle
 * of the screen; the balls pop in one after another (the outermost first, then from the middle outwards), each turning into view.
 */
function TeamBalls({ side, count, alive, K }: { side: 'foe' | 'me'; count: number; alive: boolean[]; K: number }) {
  const ball = useUiUrl('bt:ball'), fnt = useUiUrl('bt:ballfnt'), none = useUiUrl('bt:ballno')
  const foe = side === 'foe'
  const order = [1, 2, 3, 4, 5, 0] // pop order of the places counted from the middle (j = 5 outermost first)
  return (
    <div className="tbs" style={{ ['--k' as string]: `${K}px` }}>
      <span className={`tbs-bar ${foe ? 'foe' : 'me'}`} style={{ top: (foe ? 48.8 : 122.4) * K, height: 3.6 * K, width: (foe ? 137 : 133.5) * K }} />
      {Array.from({ length: 6 }, (_, j) => {
        const x = foe ? 15.2 + 15 * (5 - j) : 256 - (15.2 + 15 * (5 - j))
        const src = j < count ? (alive[j] ? ball : fnt) : none
        return src ? <img key={j} className="tbs-ball" src={src} alt="" draggable={false} style={{ left: foe ? (x - 8) * K : undefined, right: foe ? undefined : (256 - x - 8) * K, top: ((foe ? 40 : 114.2) - 8) * K, width: 16 * K, height: 16 * K, animationDelay: `${0.12 + order[j] * 0.1}s` }} /> : null
      })}
    </div>
  )
}

/** Screen pixels per DS pixel for the battle UI: the 256 x 192 top screen fits into the picture area (so the boxes and the text are as big as in the game). */
export function useDsK(): number {
  const [k, setK] = useState(() => dsK())
  useEffect(() => { const f = () => setK(dsK()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  return k
}
function dsK(): number {
  // the top screen is the picture above the log box and the lower screen
  if (sideLayout()) return snap(Math.max(1.2, Math.min(window.innerWidth, window.innerHeight * SIDE_ASPECT) / 256)) // (the same as the 3D picture's top screen: its width fills the window up to the designer's proportions)
  const W = window.innerWidth, H = window.innerHeight - bottomHeight()
  return snap(Math.max(1.2, Math.min(W / 256, H / 192)))
}
/** The height of the log box + the lower screen (screen pixels). */
export function bottomHeight(): number { return sideLayout() ? 0 : 216 * dsScale() + 6 }

/** Where the game's 4:3 picture lies in the window (the HP boxes and the team balls are placed inside it). */
function zoneVars(layout: BattleLayout | null, Kd: number): Record<string, string> {
  const W = window.innerWidth, H = window.innerHeight
  if (layout) {
    const f = layout.frame
    return { '--kz': `${f.w / 256}px`, '--zone-l': `${f.l}px`, '--zone-r': `${Math.max(0, W - f.l - f.w)}px`, '--zone-t': `${f.t}px`, '--zone-b': `${sideLayout() ? H - f.t - f.h : bottomHeight()}px` }
  }
  const l = Math.max(0, (W - 256 * Kd) / 2)
  return { '--zone-l': `${l}px`, '--zone-r': `${l}px`, '--zone-t': '0px', '--zone-b': `${bottomHeight()}px` }
}

/** one 8 x 8 picture (tile `t` of the glyph sheet: gauge pieces 0-26, ball 27, digits 41-50, "Lv" 52, slash 64 ...) at DS position x, y */
function Tile({ url, t, x, y, K }: { url: string; t: number; x: number; y: number; K: number }) {
  return <div style={{ position: 'absolute', left: x * K, top: y * K, width: 8 * K, height: 8 * K, backgroundImage: `url(${url})`, backgroundSize: `${128 * K}px ${40 * K}px`, backgroundPosition: `${-(t & 15) * 8 * K}px ${-(t >> 4) * 8 * K}px`, imageRendering: 'pixelated' }} />
}
/** a row of gauge tiles: `n` tiles of 8 pixels, `px` pixels filled; `base` = first tile of the colour (0 green, 9 yellow, 18 red; +0 empty ... +8 full) or the EXP set (32, blue) */
function Gauge({ url, K, x, y, n, px, base }: { url: string; K: number; x: number; y: number; n: number; px: number; base: number }) {
  return <>{Array.from({ length: n }, (_, i) => <Tile key={i} url={url} t={base + Math.max(0, Math.min(8, px - i * 8))} x={x + i * 8} y={y} K={K} />)}</>
}
const DIGIT = 41 // tile of the digit 0 in the sheet
const SLASH = 64
/** a number written with the game's digit pictures (8 pixels per digit), starting at x */
function Digits({ url, K, x, y, text }: { url: string; K: number; x: number; y: number; text: string }) {
  return <>{[...text].map((ch, i) => (ch === ' ' ? null : <Tile key={i} url={url} t={ch === '/' ? SLASH : DIGIT + Number(ch)} x={x + i * 8} y={y} K={K} />))}</>
}

/** The HP shown drains (or fills) one point per frame (60 a second), as measured on the reference recording (164 HP: 164 frames). */
function useDrain(target: number, _max: number): number {
  const [v, setV] = useState(target)
  const cur = useRef(target)
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000)
      last = t
      if (cur.current !== target) {
        const step = 60 * dt
        cur.current = Math.abs(target - cur.current) <= step ? target : cur.current + Math.sign(target - cur.current) * step
        setV(cur.current)
      }
      if (cur.current !== target) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target])
  return v
}

/**
 * The HP box of Pokémon Black 2 / White 2, built from the game's own pictures like the real one (measured on the reference video, in DS pixels):
 * the name in the game's font (white, black outline), the gender sign, "Lv" and the level in the game's digits, the grey plate with the HP label, the
 * 48-pixel HP gauge (yours also shows the HP numbers and the 80-pixel EXP gauge).
 */
function ClassicHpBox({ side, mine, exp, expFrac, gender, k, nameFont = 2 }: { side: Side; mine: boolean; exp?: number; expFrac?: number; gender?: 'M' | 'F' | 'N'; k?: number; nameFont?: 0 | 1 | 2 }) {
  const strip = useUiUrl(mine ? 'hp:stripme' : 'hp:stripfoe')
  const sheet = useUiUrl('hp:glyphs')
  const K0 = useDsK()
  const K = k ?? K0
  const shownHp = useDrain(side.hp, side.maxHp)
  const frac = side.maxHp > 0 ? Math.max(0, Math.min(1, shownHp / side.maxHp)) : 0
  const fillPx = shownHp > 0 ? Math.max(1, Math.min(48, Math.floor(48 * frac))) : 0
  const gaugeBase = frac > 0.5 ? 0 : frac > 0.2 ? 9 : 18
  const lo = expForLevel(side.level), hi = expForLevel(side.level + 1)
  const expPx = expFrac !== undefined ? Math.max(0, Math.min(80, Math.floor(80 * expFrac))) : exp === undefined ? 0 : Math.max(0, Math.min(80, Math.floor((80 * (exp - lo)) / Math.max(1, hi - lo))))
  // positions (DS pixels, relative to the box): foe box origin = screen (6, 31), yours = screen (145, 112)
  const G = mine ? { strip: [0, 11], name: [9, 1.4], gender: [63.3, 2.3], lv: [70.2, 2.4], lvl: [79, 3.3], gauge: [46.8, 9.5], hp: [47.5, 16], exp: [23.2, 24.1], w: 124, h: 36 } : { strip: [0, 10.5], name: [13.7, 1.1], gender: [68, 1.8], lv: [76.1, 3.1], lvl: [84.1, 2.1], gauge: [37.3, 10.1], hp: [0, 0], exp: [0, 0], w: 112, h: 24 }
  const hpText = `${String(Math.max(0, Math.ceil(shownHp))).padStart(3, ' ')}/${side.maxHp}`
  return (
    <div className={`hp2 ${mine ? 'mine' : 'foe'}`} style={{ width: G.w * K, height: G.h * K, ['--k' as string]: `${K}px` }}>
      {strip && <img src={strip} alt="" draggable={false} style={{ position: 'absolute', left: G.strip[0] * K, top: G.strip[1] * K, width: (mine ? 124 : 112) * K, height: (mine ? 16 : 12) * K, imageRendering: 'pixelated' }} />}
      <div style={{ position: 'absolute', left: G.name[0] * K, top: G.name[1] * K }}><FontText text={nameOf(side.species)} font={nameFont} k={K} color="#f8f8f8" shadow="#101010" /></div>
      {sheet && (
        <>
          {gender && gender !== 'N' && <div style={{ position: 'absolute', left: (G.gender[0] - 1) * K, top: (G.gender[1] - 1) * K }}><FontText text={gender === 'M' ? '♂' : '♀'} font={3} k={K} color={gender === 'M' ? '#38a0f8' : '#e82838'} shadow="#101010" outline /></div>}
          <Tile url={sheet} t={52} x={G.lv[0]} y={G.lv[1]} K={K} />
          <div style={{ position: 'absolute', left: (G.lvl[0] - 1) * K, top: (G.lvl[1] - 1) * K }}><FontText text={String(side.level)} font={3} k={K} color="#f8f8f8" shadow="#101010" outline /></div>
          <Gauge url={sheet} K={K} x={G.gauge[0]} y={G.gauge[1]} n={6} px={fillPx} base={gaugeBase} />
          {/* the black end pieces of the gauges (a pixel at the start and at the end, like the game) */}
          <div style={{ position: 'absolute', left: (G.gauge[0] - 1) * K, top: (G.gauge[1] + 2) * K, width: K, height: 5 * K, background: '#101010' }} />
          <div style={{ position: 'absolute', left: (G.gauge[0] + 48) * K, top: (G.gauge[1] + 2) * K, width: K, height: 5 * K, background: '#101010' }} />
          {mine && <Digits url={sheet} K={K} x={G.hp[0]} y={G.hp[1]} text={hpText} />}
          {mine && <Gauge url={sheet} K={K} x={G.exp[0]} y={G.exp[1]} n={10} px={expPx} base={32} />}
          {mine && <div style={{ position: 'absolute', left: (G.exp[0] - 1) * K, top: (G.exp[1] + 1) * K, width: K, height: 4 * K, background: '#101010' }} />}
          {mine && <div style={{ position: 'absolute', left: (G.exp[0] + 80) * K, top: (G.exp[1] + 1) * K, width: K, height: 4 * K, background: '#101010' }} />}
        </>
      )}
      <div style={{ position: 'absolute', left: (mine ? 112 : 100) * K, top: (mine ? 14 : 12) * K }}><StatusIcon status={side.fainted ? 'fnt' : side.status} scale={K / 1.5} /></div>
    </div>
  )
}

/** Little slanted badges next to an HP box for every stat that is raised (green) or lowered (red): "Atk +2", "Speed -1" ... */
const STAGE_ORDER = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'] as const
const STAGE_NAME = {
  en: { atk: 'Atk', def: 'Def', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'Accuracy', evasion: 'Evasion' },
  es: { atk: 'Ataque', def: 'Defensa', spa: 'At. Esp.', spd: 'Def. Esp.', spe: 'Velocidad', accuracy: 'Precisión', evasion: 'Evasión' },
} as const
function StageBadges({ st, es, K, side }: { st: Record<string, number>; es: boolean; K: number; side: 'me' | 'foe' }) {
  const items = STAGE_ORDER.filter((k) => st[k])
  if (!items.length) return null
  return (
    <div className={`stage-chips ${side}`} style={{ ['--k' as string]: `${K}px` }}>
      {items.map((k) => (
        <span key={k} className={`sc ${st[k] > 0 ? 'up' : 'dn'}`}><span>{st[k] > 0 ? '▲' : '▼'} {STAGE_NAME[es ? 'es' : 'en'][k]} {st[k] > 0 ? '+' : ''}{st[k]}</span></span>
      ))}
    </div>
  )
}

export function HpBox(props: Parameters<typeof ClassicHpBox>[0]) {
  return <ClassicHpBox {...props} /> // (the game's own HP boxes in every theme)
}
/** Safari (and every WebKit browser on an iPhone / iPad) */
const SAFARI = typeof navigator !== 'undefined' && (/^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent) || location.search.includes('cssfilter'))
/** the game's particle effects and move scripts are read once and kept for every battle (the first battle of a match plays them too) */
let sharedSpl: SplFx | null = null
const getSpl = (): SplFx => (sharedSpl ??= new SplFx())

export default function BattleScreen({ trainer, foeTeam, kind, foeName, foeSeed, foeClass, pvp, spectate, stream, playerGirl, playerSprite, textSpeed = 'normal', onEnd, onLeave }: Props) {
  const lang = useLang()
  // the battle always looks classic (the game's own HP boxes, command and move screens), whatever the theme is; the theme comes back when the battle ends
  useEffect(() => { const prev = getTheme(); setTheme('classic'); return () => setTheme(prev) }, [])
  const playerTeam = useMemo(() => trainer.team.filter((m) => m.hp > 0).map((m) => ({ ...m, evs: { ...m.evs }, ivs: { ...m.ivs }, moves: [...m.moves] })), [])
  const foeCopies = useMemo(() => foeTeam.map((m) => ({ ...m, evs: { ...m.evs }, ivs: { ...m.ivs }, moves: [...m.moves] })), [])
  const [me, setMe] = useState<Side | null>(null)
  const [foe, setFoe] = useState<Side | null>(null)
  const [text, setText] = useState('')
  const [skip, setSkip] = useState(0)
  const [rows, setRows] = useState<null | 'foe' | 'me'>(null) // the row of six balls shown while a trainer is introduced
  const fromFight = useRef(false) // coming back from the move screen: the Poké Ball closes
  const [foePic, setFoePic] = useState<HTMLCanvasElement | null>(null) // the foe trainer's picture
  const [myPic, setMyPic] = useState<AnimatedSprite | null>(null) // your own trainer's back picture
  const [trOut, setTrOut] = useState({ foe: false, me: false }) // sliding away
  const [trGone, setTrGone] = useState({ foe: false, me: false }) // gone
  const [throwKey, setThrowKey] = useState(0)
  // the height of the lower screen (the HP box of your Pokémon sits right above it on wide windows)
  const bottomRef = useRef<HTMLDivElement>(null)
  const [lowerH, setLowerH] = useState(0)
  useEffect(() => {
    const el = bottomRef.current
    if (!el) return
    const ro = new ResizeObserver(() => { const band = el.querySelector<HTMLElement>('.battle-band'); setLowerH(Math.round(el.getBoundingClientRect().height - (sideLayout() ? 0 : band?.getBoundingClientRect().height ?? 0))) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [stages, setStages] = useState<{ me: Record<string, number>; foe: Record<string, number> }>({ me: {}, foe: {} }) // the stat stages of the two Pokémon that are out (badges next to the HP boxes)
  const [expFrac, setExpFrac] = useState<number | null>(null) // the EXP gauge of your Pokémon while it is filling (null: as it is)
  const [lvWin, setLvWin] = useState<null | { name: string; rows: Array<{ label: string; inc: number; now: number }>; phase: 'inc' | 'now' }>(null) // the window of the stat gains after a level
  const meUid = useRef('')
  const faintedFoe = useRef(false) // a foe Pokémon fainted: the experience is given after its "fainted!" sentence
  const faintCount = useRef(0)
  const gains = useRef(new Map<string, { mon: Mon; grown: number }>()) // what your Pokémon gained in this battle (applied when it ends)
  const leveled = useRef(new Set<string>())
  const catchRef = useRef<HTMLImageElement>(null)
  const trSent = useRef({ foe: false, me: false })
  const [hpOn, setHpOn] = useState({ foe: false, me: false }) // the HP boxes show once the Pokémon stand on their platform
  const [showScene, setShowScene] = useState(false) // the battle picture is hidden while the way in (flash, bars) plays over the map
  const [introOn, setIntroOn] = useState(false) // the opening shot has begun
  const [transDone, setTransDone] = useState(false)
  const sceneRef = useRef<BattleBackdrop3D | null>(null)
  const introResolve = useRef<() => void>(() => {})
  const [send, setSend] = useState<null | { side: 'me' | 'foe'; key: number; wild?: boolean }>(null) // a Pokémon being sent out of its ball
  const wake = useRef<(() => void) | null>(null)
  const msPer = CHAR_MS[textSpeed] ?? 30
  /** how long a sentence takes to type, in milliseconds */
  const typeMs = (t: string) => trText(t).length * msPer
  /** waits, but a tap on the message box ends the wait early */
  const wait = (ms: number) => new Promise<void>((res) => { const id = window.setTimeout(done, ms); function done() { window.clearTimeout(id); if (wake.current === done) wake.current = null; res() } wake.current = done })
  /** shows a sentence and waits until it has been typed and read */
  const say = async (t: string, hold = 800) => { setText(t); await wait(typeMs(t) + hold) }
  const animSkip = useRef(false) // a tap / the A key while the exp gauge moves: it jumps to its end
  /** the A button (or a tap on the message): finish typing, skip the wait and any gauge that is moving, go to the next thing */
  const advance = () => { animSkip.current = true; setSkip((k) => k + 1); wake.current?.() }
  useKeyAction('a', advance)
  const [mode, setMode] = useState<'wait' | 'menu' | 'fight' | 'switch' | 'bag' | 'target' | 'done'>('wait')
  const [itemFor, setItemFor] = useState<string | null>(null) // the potion that waits for you to choose who gets it
  const S = dsScale()
  const KdBase = useDsK()
  const [req, setReq] = useState<Request | null>(null)
  const sessionRef = useRef<BattleSession | null>(null)
  const queue = useRef<BattleEvent[]>([])
  const pumping = useRef(false)
  const reqRef = useRef<Request | null>(null)
  const endedRef = useRef(false)
  const bagRef = useRef(trainer.bag)
  const [bag, setBagState] = useState(trainer.bag)
  const setBag = (b: Record<string, number>) => { bagRef.current = b; setBagState(b) }
  const caughtRef = useRef<Mon | null>(null)
  const itemsUsed = useRef(0) // the items used in this battle (at most RULES.itemsPerBattle)
  const ranRef = useRef(false)
  const [shake, setShake] = useState<'me' | 'foe' | null>(null)
  const [lunge, setLunge] = useState<'me' | 'foe' | null>(null)
  const shadowFor = (species: string) => Math.max(0.6, Math.min(1.25, 0.55 + 0.25 * Math.sqrt(Dex.species.get(species).heightm || 1)))
  const [layout, setLayoutState] = useState<BattleLayout | null>(null)
  const layoutRef = useRef<BattleLayout | null>(null)
  const setLayout = (l: BattleLayout) => { layoutRef.current = l; setLayoutState(l) }
  const Kd = KdBase
  const fxCanvas = useRef<HTMLCanvasElement>(null)
  const fxRef = useRef<MoveFx | null>(null)
  const splRef = useRef<SplFx | null>(null) // the game's own particle effects
  const splCanvas = useRef<HTMLCanvasElement>(null)
  const dimRef = useRef<HTMLDivElement>(null)
  const species = useRef<{ me: string; foe: string }>({ me: '', foe: '' })
  const environment = 'grass'
  const [ball, setBall] = useState<null | { shakes: number }>(null)
  const legendaryNames = useMemo(() => new Set(allSpecies().filter((s) => s.legendary).map((s) => s.name)), [])

  const teamRef = useRef(playerTeam)
  const hpOf = useRef<Record<string, number>>({})
  const maxOf = useRef<Record<string, number>>({})
  const pendingHit = useRef<string | null>(null)

  const showMenuIfReady = () => {
    if (endedRef.current) return
    const r = reqRef.current
    if (r && !r.wait) {
      reqRef.current = null
      setReq(r)
      void sceneRef.current?.moveCamera(8, 24, 0, 10) // back to the usual camera
      setMode(r.forceSwitch ? 'switch' : 'menu')
      setText(r.forceSwitch ? 'Choose your next Pokémon.' : `What will ${r.bench.find((b) => b.active)?.species ?? 'your Pokémon'} do?`)
    }
  }

  const pump = async () => {
    if (pumping.current) return
    pumping.current = true
    while (queue.current.length) {
      const ev = queue.current.shift()!
      if (import.meta.env.DEV) (window as unknown as { __pumpEv?: unknown }).__pumpEv = { ev, left: queue.current.length, at: Date.now() } // developer hook
      switch (ev.kind) {
        case 'text':
          // "It's super effective!" comes before the damage: the game plays ONE hit sound for the damage (strong / normal / weak), so the choice is kept for the HP change
          if (/super effective/i.test(ev.text)) pendingHit.current = 'se:hitStrong'
          else if (/not very effective/i.test(ev.text)) pendingHit.current = 'se:hitWeak'
          if (/ sent out /i.test(ev.text)) setRows(null)
          if (/^Go! /.test(ev.text) && !trSent.current.me) setRows('me')
          await say(ev.text, 750)
          if (faintedFoe.current && / fainted!$/.test(ev.text)) { faintedFoe.current = false; await awardExp() }
          break
        case 'switch': {
          const who = ev.side === 'p1' ? 'me' : 'foe'
          species.current[ev.side === 'p1' ? 'me' : 'foe'] = ev.species
          const s: Side = { uid: ev.uid, species: ev.species, level: ev.level, hp: ev.hp, maxHp: ev.maxHp, shiny: ev.shiny, fainted: false }
          const ballOut = who === 'me' || kind !== 'wild' // trainers' Pokémon (and yours) come out of a Poké Ball; a wild Pokémon just appears
          setHpOn((o) => ({ ...o, [who]: false }))
          let thrown = false // your trainer throws the ball (the first Pokémon of the battle)
          if (who === 'me' && !trSent.current.me) { // your row of balls is shown while "Go!" is read, then your trainer throws the ball and fades away
            trSent.current.me = true
            thrown = true
            await sleep(300); setRows(null)
            setThrowKey((k) => k + 1)
            window.setTimeout(() => setTrOut((o) => ({ ...o, me: true })), 1070) // (64 frames after the throw starts, as in the game's script)
            window.setTimeout(() => setTrGone((o) => ({ ...o, me: true })), 1500)
          } else if (who === 'foe' && kind !== 'wild' && !trSent.current.foe) { // the foe trainer shrinks away while its ball shows
            trSent.current.foe = true
            setTrOut((o) => ({ ...o, foe: true }))
            window.setTimeout(() => setTrGone((o) => ({ ...o, foe: true })), 450)
          }
          let playMs = 1100
          if (ballOut) playMs = await sendOutScene(who, thrown, s, () => { setSend({ side: who, key: ++sendKey }); if (who === 'me') setMe(s); else setFoe(s) })
          else { setSend({ side: 'foe', key: ++sendKey, wild: true }); setFoe(s); void music.cryOf(ev.species, dexNum(ev.species)); await sleep(30); wildAppear('foe') }
          hpOf.current[ev.uid] = ev.hp; maxOf.current[ev.uid] = ev.maxHp
          await sleep(playMs)
          setSend(null)
          setHpOn((o) => ({ ...o, [who]: true })) // the HP box pops up once the Pokémon stands there
          break
        }
        case 'hp': {
          const upd = (s: Side | null): Side | null => (s && s.uid === ev.uid ? { ...s, hp: ev.hp, maxHp: ev.hp === 0 ? s.maxHp : ev.maxHp, status: ev.status ?? s.status } : s)
          const sd: 'me' | 'foe' = ev.side === 'p1' ? 'me' : 'foe'
          const before = hpOf.current[ev.uid] ?? ev.hp
          const residual = ev.from === 'brn' || ev.from === 'psn' || ev.from === 'tox' // burn / poison damage at the end of a turn
          // burn / poison: the status animation plays first, a short pause, then the HP drains (the box flashes red twice, the Pokémon does not flicker)
          if (residual && ev.hp < before) { await runScript('effect', ev.from === 'brn' ? 39 : 38, sd, sd); await sleep(135) }
          if (ev.side === 'p1') setMe(upd); else setFoe(upd)
          if (ev.uid in hpOf.current && ev.hp < hpOf.current[ev.uid]) {
            void music.playSfx(pendingHit.current ?? 'se:hit'); pendingHit.current = null
            if (residual) void hitFx(sd, 'burn'); else void hitFx(sd, 'hit') // damage from a move: the Pokémon flickers (white, hidden, normal) and its HP box pulses red
          }
          else if (ev.uid in hpOf.current && ev.hp > hpOf.current[ev.uid]) {
            void (async () => { if (!(await runScript('effect', 45, sd, sd))) { void music.heal(); return } await runScript('effect', 50, sd, sd) })() // the game's own healing scripts (sound + effect)
          }
          hpOf.current[ev.uid] = ev.hp
          if (ev.hp > 0) maxOf.current[ev.uid] = ev.maxHp
          await sleep(Math.max(residual ? 400 : 560, (Math.abs(ev.hp - before) * 1000) / 60 + 300)) // the gauge drains one point per frame
          break
        }
        case 'volatile': {
          const sd: 'me' | 'foe' = ev.side === 'p1' ? 'me' : 'foe'
          await runScript('effect', ev.what === 'confusion' ? 42 : 43, sd, sd) // the game's own animation (birds circling the head / hearts)
          break
        }
        case 'status': {
          const upd = (s: Side | null): Side | null => (s && s.uid === ev.uid ? { ...s, status: ev.status } : s)
          if (ev.side === 'p1') setMe(upd); else setFoe(upd)
          { // the game's own animation of a status condition (scripts 37 - 44 of the effect archive: found by what their effect files show)
            const idx: Record<string, number> = { slp: 37, psn: 38, tox: 38, brn: 39, frz: 40, par: 41 }
            const e = ev.status ? idx[ev.status] : undefined
            const sd: 'me' | 'foe' = ev.side === 'p1' ? 'me' : 'foe'
            if (e !== undefined) await runScript('effect', e, sd, sd)
          }
          break
        }
        case 'move': {
          const num = Dex.moves.get(ev.move).num
          { // the game's own animation script of this move (camera pauses, effects, sounds with their delays, the hit reaction of the Pokémon)
            const m0 = Dex.moves.get(ev.move)
            const self0 = m0.target === 'self' || m0.target === 'allySide' || m0.target === 'allies' || m0.target === 'adjacentAllyOrSelf'
            const user0: 'me' | 'foe' = ev.side === 'p1' ? 'me' : 'foe'
            if (num && layoutRef.current && (await runScript('move', num, user0, self0 ? user0 : user0 === 'me' ? 'foe' : 'me'))) { await sleep(250); break }
          }
          if (num) void music.playSfx(`mv:${num}`)
          const mv = Dex.moves.get(ev.move)
          const L = layoutRef.current, fx = fxRef.current
          const contact = mv.category === 'Physical' && !!mv.flags.contact
          const selfT = mv.target === 'self' || mv.target === 'allySide' || mv.target === 'allies' || mv.target === 'adjacentAllyOrSelf'
          const hitSide = ev.side === 'p1' ? 'foe' : 'me'
          if (contact) { setLunge(ev.side === 'p1' ? 'me' : 'foe'); await sleep(250) }
          const splIds = splRef.current?.ready && num ? splRef.current.moveEffects(num) : []
          const userSide = ev.side === 'p1' ? 'me' : 'foe', targetSide = selfT ? userSide : hitSide
          if (splIds.length && L) {
            await playSpl(splIds, userSide, targetSide, !selfT && !contact && mv.category === 'Special') // the effect files the game's own script of this move starts
          } else if (fx?.ready && L) {
            const centre = (a: { x: number; y: number; w: number }) => ({ x: a.x, y: a.y + a.w * 0.1 - a.w * 0.38 })
            const from = ev.side === 'p1' ? L.me : L.foe, to = ev.side === 'p1' ? L.foe : L.me
            await fx.play({ type: mv.type, category: mv.category as 'Physical' | 'Special' | 'Status', contact, name: mv.name, selfTarget: selfT }, centre(from), centre(to), to.w * 0.85)
          } else if (!contact) await sleep(500)
          setLunge(null)
          if (mv.category !== 'Status') { setShake(hitSide); await sleep(450); setShake(null) } else await sleep(600)
          await sleep(fx?.ready ? 800 : 300)
          break
        }
        case 'stages': setStages((o) => ({ ...o, [ev.side === 'p1' ? 'me' : 'foe']: ev.stages })); break
        case 'stat': {
          // the game's own sounds (the picture of the stat-change effect is not decoded yet, nothing is invented here)
          const sd: 'me' | 'foe' = ev.side === 'p1' ? 'me' : 'foe'
          if (!(await runScript('effect', ev.amount > 0 ? 48 : 49, sd, sd))) { void music.playSfx(ev.amount > 0 ? 'be:12' : 'be:13'); await sleep(700) } // (the script plays its own sound)
          break
        }
        case 'faint': {
          if (ev.side === 'p2' && !pvp && !spectate) faintedFoe.current = true
          const upd = (s: Side | null): Side | null => (s && s.uid === ev.uid ? { ...s, fainted: true, hp: 0 } : s)
          if (ev.side === 'p1') setMe(upd); else setFoe(upd)
          void music.playSfx('se:faint')
          await sleep(1400)
          break
        }
        case 'win': endedRef.current = true; await finish(ev.side); break
        default: break
      }
    }
    pumping.current = false
    showMenuIfReady()
  }

  // the move-effect player (pictures from the game file)
  useEffect(() => {
    const c = fxCanvas.current
    if (!c) return
    const size = () => { c.width = c.clientWidth; c.height = c.clientHeight }
    size()
    window.addEventListener('resize', size)
    const fx = new MoveFx(c)
    fxRef.current = fx
    if (import.meta.env.DEV) (window as unknown as { __fx?: MoveFx }).__fx = fx // developer hook for testing the effects
    void fx.load(FX_NAMES)
    return () => { window.removeEventListener('resize', size); fx.stop(); fxRef.current = null }
  }, [])

  // the game's particle effects are drawn at the resolution of the DS screen (one canvas pixel = one picture pixel of the game's 256 x 192 screen) and scaled up sharp
  const splScale = layout ? Math.max(1, layout.frame.w / 256) : 1
  useEffect(() => {
    const c = splCanvas.current
    if (!c) return
    c.width = Math.max(1, Math.ceil(c.parentElement!.clientWidth / splScale)); c.height = Math.max(1, Math.ceil(c.parentElement!.clientHeight / splScale))
    if (!splRef.current) { splRef.current = getSpl(); void splRef.current.load() }
    splRef.current.attach(c)
    if (import.meta.env.DEV) (window as unknown as { __spl?: SplFx }).__spl = splRef.current
  }, [splScale, layout?.frame.w, layout?.frame.h])
  /** Plays effect files on a Pokémon (or flying from one to the other). */
  const playSpl = async (ids: number[], from: 'me' | 'foe', to: 'me' | 'foe', travel = false, maxFrames = 150) => {
    const spl = splRef.current, L = layoutRef.current
    if (!spl?.ready || !L || !ids.length) return
    const splScale = Math.max(1, L.frame.w / 256) // (worked out now: this function may be a copy from before the picture had its size)
    // the middle of the Pokémon's body: its picture stands on the platform's centre (yours is bigger and taller)
    const centre = (a: { x: number; y: number; w: number }, mine: boolean) => ({ x: a.x / splScale, y: (a.y - a.w * (mine ? 0.17 : 0.1)) / splScale })
    const a = from === 'me' ? L.me : L.foe, b = to === 'me' ? L.me : L.foe
    await spl.play(ids, centre(a, from === 'me'), centre(b, to === 'me'), 16, { travel, maxFrames }) // (one unit of the effects = 16 picture pixels of the game's screen)
  }

  /** The player of the game's own animation scripts (moves, stat changes, healing): what a script may do on this screen. */
  /**
   * What happens to a Pokémon that is hit, frame by frame (60 a second), measured on the reference recording:
   *  hit:  the Pokémon is a flat light grey shape for 4 frames, hidden for 4, normal for 4, and so three times (the last time ending hidden, then it stays);
   *        its HP box turns red in three soft pulses (strength 0 - 1 below) while the gauge drains.
   *  burn: no flicker; the box flashes red in two sharp pulses (2 frames weak, 6 strong, 2 off ...).
   */
  const HIT_SHAPE = (f: number): 'W' | 'H' | 'N' => (f <= 3 || (f >= 11 && f <= 14) || (f >= 24 && f <= 27) ? 'W' : (f >= 4 && f <= 6) || (f >= 15 && f <= 19) || (f >= 28 && f <= 31) ? 'H' : 'N')
  const HIT_BOX = [0, 0.26, 0.55, 0.8, 0.92, 0.81, 0.56, 0.3, 0, 0, 0, 0.27, 0.27, 0.56, 0.81, 0.92, 0.81, 0.81, 0.56, 0.29, 0, 0, 0, 0.29, 0.58, 0.79, 0.93, 0.92, 0.8, 0.57, 0.27]
  const BURN_BOX = [0, 0, 0.3, 0.3, 0.88, 0.88, 1, 1, 0.88, 0.88, 0, 0, 0.3, 0.3, 0.88, 0.88, 1, 1, 0.9, 0.9]
  const hitFx = (sd: 'me' | 'foe', kind: 'hit' | 'burn') => new Promise<void>((done) => {
    const slow = import.meta.env.DEV ? ((globalThis as { __pqSlow?: number }).__pqSlow ?? 1) : 1 // developer hook: slow the flicker down to look at single frames
    const mon = document.querySelector<HTMLElement>(`.stage-sprite[data-mon="${sd}"]`)?.firstElementChild as HTMLElement | null // (the Pokémon's picture; the ground shadow stays)
    const box = document.querySelector<HTMLElement>(`.${sd}-zone .hp2`)
    if (box && !document.getElementById('pq-hpt-defs')) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.id = 'pq-hpt-defs'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute'
      svg.innerHTML = ['me', 'foe'].map((n) => `<filter id="pq-hpt-${n}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix id="pq-hpt-m-${n}" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0"/></filter>`).join('')
      document.body.appendChild(svg)
    }
    const m = document.getElementById(`pq-hpt-m-${sd}`)
    const t0 = performance.now()
    const total = kind === 'hit' ? 32 : BURN_BOX.length
    const tick = () => {
      const f = Math.floor(((performance.now() - t0) * 60) / 1000 / slow)
      if (f >= total) {
        if (mon) { mon.style.visibility = ''; mon.style.filter = '' }
        if (box) box.style.filter = ''
        done(); return
      }
      if (kind === 'hit' && mon) {
        const ph = HIT_SHAPE(f)
        mon.style.visibility = ph === 'H' ? 'hidden' : ''
        mon.style.filter = ph === 'W' ? 'brightness(0) invert(0.75)' : '' // the flat grey (192, 192, 192) of the recording
      }
      const t = (kind === 'hit' ? HIT_BOX : BURN_BOX)[f] ?? 0
      if (box && m) {
        // measured red cast of the box at full strength: red x0.66 + 0.15, green x0.55, blue x0.67
        m.setAttribute('values', `${1 - 0.34 * t} 0 0 0 ${0.15 * t}  0 ${1 - 0.45 * t} 0 0 ${0.01 * t}  0 0 ${1 - 0.33 * t} 0 ${0.02 * t}  0 0 0 1 0`)
        box.style.filter = t > 0 ? `url(#pq-hpt-${sd})` : ''
      }
      requestAnimationFrame(tick)
    }
    tick()
  })

  const runScript = async (kind: 'move' | 'effect', index: number, attacker: MonSide, defender: MonSide): Promise<boolean> => {
    const spl = splRef.current, L = layoutRef.current
    if (!spl?.ready || !L) return false
    const splScale = Math.max(1, L.frame.w / 256) // (worked out now: this function may be a copy from before the picture had its size)
    const data = kind === 'move' ? spl.moveScript(index) : spl.effectScript(index)
    if (!data) return false
    // (read when needed: the camera moves while a script runs and the Pokémon move on the screen with it)
    const feet = (s: MonSide) => { const L2 = layoutRef.current ?? L; const k = Math.max(1, L2.frame.w / 256); const a = s === 'me' ? L2.me : L2.foe; return { x: a.x / k, y: (a.y + a.w * 0.1) / k } }
    const el = (s: MonSide) => document.querySelector<HTMLElement>(`.stage-sprite[data-mon="${s}"]`)
    const pxUnit = 16 * splScale // screen pixels of one unit of the effects
    const host: EffHost = {
      sideOf: (c) => (c === 9 || c === 10 || c === 14 || c === 15 ? attacker : c === 11 || c === 12 || c === 16 || c === 17 ? defender : c === 18 ? 'all' : c === 19 ? 'me' : c === 20 ? 'foe' : c >= 0 && c <= 13 ? ((c & 1) === 1 ? 'foe' : 'me') : defender),
      load: (id) => spl.preload(id),
      emitter: (id, em, from, to, offX, offY, o) => {
        const f = feet(from), t = to ? feet(to) : null
        const dir = from === 'me' ? 1 : -1
        const at = { x: f.x + offX * 16 * dir, y: f.y - offY * 16 }
        return spl.emit(id, em, at, t ? { x: t.x, y: t.y - offY * 16 } : null, 16, o)
      },
      sound: (seq, delay, _v) => { window.setTimeout(() => void music.playSeq(seq), (delay * 1000) / 60) },
      sprite: (side, kind, a, b, frames, times) => {
        const targets = side === 'all' ? [el('me'), el('foe')] : [el(side)]
        const ms = Math.max(50, (frames * 1000) / 60)
        const jobs = targets.map((e, i) => {
          if (!e) return Promise.resolve()
          const sd: MonSide = side === 'all' ? (i === 0 ? 'me' : 'foe') : side
          e.style.transformOrigin = '50% 100%'
          const dir = sd === 'me' ? 1 : -1
          let frames2: Keyframe[]
          if (kind === 'scale') frames2 = [{ transform: 'scale(1,1)' }, { transform: `scale(${Math.max(0.05, 1 + a)},${Math.max(0.05, 1 + b)})` }]
          else if (kind === 'move') frames2 = [{ transform: 'translate(0,0)' }, { transform: `translate(${a * pxUnit * dir}px,${-b * pxUnit}px)` }]
          else if (kind === 'shake') frames2 = [{ transform: `translate(${-a * pxUnit}px,0)` }, { transform: `translate(${a * pxUnit}px,0)` }]
          else if (kind === 'rotate') { // (a = the angle: 0x10000000 = a full turn in the game's numbers; b = the axis: 1 / 2 / 3 = x / y / z)
            const fn = b === 1 ? 'perspective(600px) rotateX' : b === 2 ? 'perspective(600px) rotateY' : 'rotate'
            frames2 = [{ transform: `${fn}(0deg)` }, { transform: `${fn}(${a}deg)` }]
          }
          else if (kind === 'alpha') frames2 = [{ opacity: 1 }, { opacity: a }]
          else frames2 = [{ opacity: 1 }, { opacity: 0.15 }]
          const anim = e.animate(frames2, { duration: ms, iterations: Math.max(2, times * 2), direction: 'alternate', easing: 'linear', composite: kind === 'alpha' || kind === 'blink' ? 'replace' : 'add' })
          return anim.finished.then(() => { e.style.transformOrigin = '' }, () => { e.style.transformOrigin = '' })
        })
        return Promise.all(jobs).then(() => undefined)
      },
      tint: (side, from, to, frames, color) => {
        const targets: MonSide[] = side === 'all' ? ['me', 'foe'] : [side]
        const cr = (color & 31) / 31, cg = ((color >> 5) & 31) / 31, cb = ((color >> 10) & 31) / 31
        return Promise.all(targets.map((sd) => new Promise<void>((res) => {
          const e = el(sd)
          if (!e) { res(); return }
          if (!document.getElementById('pq-tint-defs')) {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
            svg.id = 'pq-tint-defs'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute'
            svg.innerHTML = ['me', 'foe'].map((n) => `<filter id="pq-tint-${n}" color-interpolation-filters="sRGB" x="-10%" y="-10%" width="120%" height="120%"><feColorMatrix id="pq-tint-m-${n}" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0"/></filter>`).join('')
            document.body.appendChild(svg)
          }
          const m = document.getElementById(`pq-tint-m-${sd}`)!
          // Safari does not draw SVG colour filters on page elements: there the same blend is made with the plain CSS filter functions (sepia / hue-rotate / saturate / brightness)
          const plain = SAFARI
          const lum = 0.3 * cr + 0.59 * cg + 0.11 * cb, mx = Math.max(cr, cg, cb), mn = Math.min(cr, cg, cb)
          const hue = mx === mn ? 0 : mx === cr ? (60 * ((cg - cb) / (mx - mn)) + 360) % 360 : mx === cg ? 60 * (2 + (cb - cr) / (mx - mn)) : 60 * (4 + (cr - cg) / (mx - mn))
          const css = (t: number) => (mx - mn < 0.15 ? (lum > 0.5 ? `brightness(${1 + 2 * t}) saturate(${1 - 0.7 * t})` : `brightness(${1 - t})`) : `sepia(${t}) hue-rotate(${(((hue - 38 + 540) % 360) - 180) * t}deg) saturate(${1 + 9 * t}) brightness(${1 - 0.15 * t + (lum - 0.4) * 0.5 * t})`)
          const set = (t: number) => { if (plain) e.style.filter = css(t); else m.setAttribute('values', `${1 - t} 0 0 0 ${t * cr}  0 ${1 - t} 0 0 ${t * cg}  0 0 ${1 - t} 0 ${t * cb}  0 0 0 1 0`) }
          const ms = Math.max(16, (frames * 1000) / 60), t0 = performance.now()
          e.dataset.pqTint = '1'
          set(from)
          if (!plain) e.style.filter = `url(#pq-tint-${sd})`
          const step = (now: number) => {
            const k = Math.min(1, (now - t0) / ms)
            set(from + (to - from) * k)
            if (k < 1) requestAnimationFrame(step)
            else { if (to <= 0.001) { e.style.filter = ''; delete e.dataset.pqTint }; res() }
          }
          requestAnimationFrame(step)
        }))).then(() => undefined)
      },
      dim: (from, to, frames) => {
        const d = dimRef.current
        if (!d) return Promise.resolve()
        const anim = d.animate([{ opacity: from }, { opacity: to }], { duration: (frames * 1000) / 60, fill: 'forwards' })
        return anim.finished.then(() => { d.style.opacity = String(to); anim.cancel() }, () => undefined)
      },
      cry: (s) => { if (s !== 'all' && species.current[s]) void music.cryOf(species.current[s], dexNum(species.current[s])) },
      camera: (type, preset, frames, wait, brake) => {
        // which of the game's cameras a preset number means in a single battle: 9 / 10 = the attacker's, 11 / 12 = the defender's, 8 = the usual one
        const view = (s: MonSide) => (s === 'me' ? 0 : 1)
        const id = preset === 9 || preset === 10 ? view(attacker) : preset === 11 || preset === 12 ? view(defender) : preset === 14 || preset === 19 || preset === 20 || preset === 21 ? 14 : preset === 0 || preset === 1 ? preset : preset === 15 || preset === 16 ? -1 : 8
        if (id < 0) return Promise.resolve()
        return sceneRef.current?.moveCamera(id, type === 0 ? 0 : Math.max(1, frames), wait, brake) ?? Promise.resolve()
      },
      shakeCamera: (amp, frames, count) => {
        const c = document.querySelector<HTMLElement>('.stage-cam')
        if (!c) return Promise.resolve()
        const anim = c.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${amp * pxUnit}px,${amp * pxUnit * 0.6}px)` }], { duration: Math.max(30, (frames * 1000) / 60), iterations: Math.max(2, count * 2), direction: 'alternate', composite: 'add' })
        return anim.finished.then(() => undefined, () => undefined)
      },
      call: (effect) => (effect >= FIRST_EFFECT ? spl.effectScript(effect - FIRST_EFFECT) : spl.moveScript(effect)),
    }
    try { await runEffScript(data, host) } finally { for (const sd of ['me', 'foe'] as const) { const e = el(sd); if (e && (e.style.filter.startsWith('url(#pq-tint') || e.dataset.pqTint)) { e.style.filter = ''; delete e.dataset.pqTint } } if (dimRef.current) { dimRef.current.getAnimations().forEach((x) => x.cancel()); dimRef.current.style.opacity = '0' } }
    return true
  }

  if (import.meta.env.DEV) (window as unknown as { __run?: unknown; __layout?: unknown }).__layout = () => layoutRef.current
  if (import.meta.env.DEV) (window as unknown as { __run?: unknown }).__run = runScript
  if (import.meta.env.DEV) (window as unknown as { __splTest?: unknown }).__splTest = (ids: number[], a: 'me' | 'foe', b: 'me' | 'foe', travel = false) => playSpl(ids, a, b, travel) // developer hook

  // ---------------------------------------------------------------- a Pokémon coming out of its Poké Ball (the game's own script, effect 0x234 for you / 0x239 for a trainer's Pokémon)
  /** the feet of a Pokémon in canvas pixels of the effects layer (one canvas pixel = one pixel of the game's 256 x 192 screen) */
  const feetPx = (side: 'me' | 'foe') => { const L = layoutRef.current!; const sc = Math.max(1, L.frame.w / 256); const a = side === 'me' ? L.me : L.foe; return { x: a.x / sc, y: (a.y + a.w * 0.1) / sc, sc } }
  const monEl = (side: 'me' | 'foe') => document.querySelector<HTMLElement>(`.stage-sprite[data-mon="${side}"] .so-mon`)
  /** the Pokémon's own animation: a white shape grows high above the platform, takes its colours and drops down (numbers from the game's script, 60 frames a second) */
  const playMon = (side: 'me' | 'foe', big: number, mid: number, sc: number) => {
    const el = monEl(side)
    if (!el) return 0
    const u = 16 * sc, F = 1000 / 60
    const A = 32 * F, B = 32 * F, Cd = 10 * F, W = side === 'me' ? 16 * F : 16 * F, D = side === 'me' ? 10 * F : 0
    const total = A + B + Cd + W + D
    const T = (t: number) => t / total
    const tf = (y: number, k: number) => `translateY(${-y * u}px) scale(${k})`
    const keys: Keyframe[] = [
      { offset: 0, transform: tf(4, big), opacity: 0 }, // (it appears at its real size: no growing from a dot)
      { offset: T(6 * F), transform: tf(4, big), opacity: 1 },
      { offset: T(A), transform: tf(4, big), opacity: 1 },
      { offset: T(A + 16 * F), transform: tf(3, mid), opacity: 1 },
      { offset: T(A + B), transform: tf(3, mid), opacity: 1 },
      { offset: T(A + B + Cd), transform: tf(0, mid), opacity: 1 },
      { offset: T(A + B + Cd + W), transform: tf(0, mid), opacity: 1 },
      { offset: 1, transform: tf(0, side === 'me' ? 1 : mid), opacity: 1 },
    ]
    el.animate(keys, { duration: total, fill: 'both', easing: 'linear' })
    el.querySelector<HTMLElement>('.so-white')?.animate([{ opacity: 1 }, { opacity: 1, offset: T(A) }, { opacity: 0, offset: T(A + B) }, { opacity: 0 }], { duration: total, fill: 'both', easing: 'linear' })
    return total
  }
  /** a wild Pokémon appears: it fades in from a white shape while its cry plays */
  const wildAppear = (side: 'me' | 'foe') => {
    const el = monEl(side)
    if (!el) return
    el.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 400, fill: 'both' })
    el.querySelector<HTMLElement>('.so-white')?.animate([{ opacity: 0.75 }, { opacity: 0 }], { duration: 400, fill: 'both', easing: 'linear' })
  }
  /** the whole ball scene; returns how long the Pokémon needs to finish (ms) */
  const sendOutScene = async (side: 'me' | 'foe', thrown: boolean, s: Side, show: () => void): Promise<number> => {
    const L = layoutRef.current, spl = splRef.current
    const F = 1000 / 60
    if (!L || !spl?.ready) { await sleep(520); show(); void music.cryOf(s.species, dexNum(s.species)); return 1700 }
    const { sc } = feetPx(side)
    const topNow = () => { const f = feetPx(side); return { x: f.x, y: f.y - 4 * 16 } } // where the ball opens: 4 units above the platform (read when needed: the camera may still be moving)
    const ballId = 60 // the Poké Ball picture of the effect files (48 + 4 per ball kind, the Poké Ball is the third)
    spl.preload(ballId); spl.preload(6); spl.preload(325)
    if (thrown) { // the ball flies from the hand of your trainer: it leaves 34 frames after the throw starts and takes 30 frames
      await sleep(34 * F)
      void music.playSeq(1382)
      const cx = (L.frame.l + L.frame.w / 2) / sc, cy = (L.frame.t + L.frame.h / 2) / sc
      void spl.emit(ballId, 0, { x: cx - 2.5 * 16, y: cy - 1.9 * 16 }, topNow(), 16, { frames: 30, height: 3, maxFrames: 31 })
      await sleep(30 * F)
    } else { // a trainer's Pokémon (or one that comes later): the ball shows up where the Pokémon will be
      await sleep(6 * F)
      void music.playSeq(1382)
      void spl.emit(ballId, 0, topNow(), null, 16, { maxFrames: 25 })
      await sleep(25 * F)
    }
    void music.playSeq(1383)
    void spl.emit(6, null, topNow(), null, 16, side === 'me' ? { radius: 0.5, life: 1, size: 0.5 } : { radius: 1, life: 1, size: 1 })
    show()
    void music.cryOf(s.species, dexNum(s.species))
    await new Promise<void>((r) => requestAnimationFrame(() => r()))
    const total = playMon(side, 1.0, 1.0, sc) // (your Pokémon used to land at half size and then grow: now it lands at its real size, like the foe's)
    window.setTimeout(() => { void music.playSeq(1400); const f = feetPx(side); void spl.emit(325, 2, { x: f.x, y: f.y }, null, 16, { maxFrames: 60 }) }, 32 * F + 32 * F + 10 * F)
    return total + 100
  }

  // ---------------------------------------------------------------- start the battle
  useEffect(() => {
    // (React may run this effect twice while developing: start from a clean slate each time)
    endedRef.current = false
    queue.current = []
    pumping.current = false
    reqRef.current = null
    let cancelled = false
    let s: BattleSession | null = null
    // first get the pictures of the Pokémon ready (so they do not pop up late), but never wait longer than 3 seconds
    const prepare = async () => {
      const mine = playerTeam[0], theirs = foeCopies[0]
      const jobs: Array<Promise<unknown>> = []
      for (const [m, back] of [[mine, true], [theirs, false]] as const) {
        if (!m) continue
        const d = dexNum(m.species)
        jobs.push(d > 0 && d <= 649 ? warmAnim(m.species, back, !!m.shiny) : Promise.resolve(preloadPixel(m.species, back, !!m.shiny)))
      }
      for (const m of foeCopies.slice(1)) { const d = dexNum(m.species); if (d > 649) preloadPixel(m.species, false, !!m.shiny) }
      jobs.push(getSpl().load()) // (the move animations are ready before the first move)
      jobs.push(music.preloadCries([...playerTeam, ...foeCopies].map((m) => dexNum(m.species)))) // (cries and the sounds of the first moves are read now, so the very first battle has sound too)
      jobs.push(trainerBackPic(playerSprite !== undefined ? backClassForSprite(playerSprite) : playerBackClass(!!playerGirl)).then(setMyPic))
      if (kind !== 'wild') jobs.push(trainerFrontPic(foeClass ?? trainerClassFor(kind === 'gym' ? 'gym' : 'trainer', foeSeed ?? foeName ?? 'trainer'), [2, 3, 4, 5]).then((r) => setFoePic(r?.canvas ?? null)))
      await Promise.race([Promise.all(jobs), sleep(4000)])
    }
    // online duel: the other player's messages (the host waits until the guest is ready; the guest hands what it hears to its session)
    const guestSession = pvp?.role === 'guest' ? new PvpGuestSession(playerTeam, pvp.send) : null
    let guestReady: () => void = () => {}
    const guestIsReady = new Promise<void>((res) => { guestReady = res })
    const specSession = spectate ? new PvpGuestSession([], () => {}) : null
    let unspec: (() => void) | null = null
    let hostSession: BattleSession | null = null
    const unlisten = pvp ? pvp.listen((type, data) => {
      if (guestSession) guestSession.receive(type, data)
      else if (type === 'ready') guestReady()
      else if (type === 'choice') hostSession?.remoteChoice(data as { k: 'move'; i: number } | { k: 'switch'; uid: string })
    }) : null
    const introReady = new Promise<void>((res) => { introResolve.current = res })
    void prepare().then(() => introReady).then(async () => {
      if (cancelled) return
      if (kind !== 'wild') { // "You are challenged by ...!" with the foe's row of balls (1.45 s after the picture fades in, like the recording)
        const t = `You are challenged by ${foeName ?? 'a trainer'}!`
        setText(t); setRows('foe')
        await wait(typeMs(t) + 2000)
        if (cancelled) return
        setRows(null)
      }
      if (pvp?.role === 'guest') s = guestSession as unknown as BattleSession
      else if (specSession) s = specSession as unknown as BattleSession
      else s = new BattleSession(playerTeam, foeCopies, pvp ? { send: pvp.send, hostName: pvp.hostName, guestName: pvp.guestName } : undefined)
      s.isTrainerBattle = kind !== 'wild'
      s.foeName = foeName ?? ''
      sessionRef.current = s
      hostSession = pvp?.role === 'host' ? s : null
      let opening = true // the foe comes first (a trainer sends out its Pokémon, a wild Pokémon appears), then you send out yours, like in the game
      s.onEvents((evs0) => {
        if (pvp?.role !== 'guest' && !spectate) stream?.(evs0) // somebody may be watching this battle
        // the sentence ("Go! X!", "Y sent out X!") is read first, then the Pokémon comes out
        let evs = [...evs0]
        for (let i = 0; i + 1 < evs.length; i++) {
          const a = evs[i], b = evs[i + 1]
          if (a.kind === 'switch' && b.kind === 'text' && /^Go! | sent out | appeared!$/.test(b.text)) { evs[i] = b; evs[i + 1] = a; i++ }
        }
        if (opening) {
          const a = evs.findIndex((e) => e.kind === 'switch' && e.side === 'p1'), b = evs.findIndex((e) => e.kind === 'switch' && e.side === 'p2')
          if (a >= 0 && b > a) { // (each side comes as: its stat badges, its sentence, its switch: the whole foe block goes before the whole block of yours)
            opening = false
            let st = a
            while (st > 0 && (evs[st - 1].kind === 'stages' || (evs[st - 1].kind === 'text' && /^Go! /.test((evs[st - 1] as { text: string }).text)))) st--
            evs = [...evs.slice(0, st), ...evs.slice(a + 1, b + 1), ...evs.slice(st, a + 1), ...evs.slice(b + 1)]
          }
        }
        queue.current.push(...evs); void pump()
      })
      s.onRequest((r) => {
        reqRef.current = r
        if (!pumping.current && queue.current.length === 0) showMenuIfReady()
      })
      if (pvp?.role === 'host') void Promise.race([guestIsReady, sleep(20000)]).then(() => { if (!cancelled) s?.start() })
      else s.start()
      if (spectate && specSession) unspec = spectate.listen((evs) => specSession.receive('events', evs))
    })
    return () => { cancelled = true; endedRef.current = true; s?.destroy(); unlisten?.(); unspec?.() }
  }, [])

  // ---------------------------------------------------------------- experience (right after a foe Pokémon has fainted, like the game)
  const STAT_LABELS = ['HP', 'Attack', 'Defense', 'Sp. Atk', 'Sp. Def', 'Speed'] as const
  const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const
  /** the EXP gauge of the Pokémon that is out moves from one place to another (60 gauge pixels a second, the sound of the game plays while it moves) */
  const animBar = async (from: number, to: number) => {
    const ms = Math.abs(to - from) * (80 / 60) * 1000
    animSkip.current = false
    if (ms < 30) { setExpFrac(to); return }
    const stop = await music.loopSfx('se:exp')
    await new Promise<void>((res) => {
      const t0 = performance.now()
      const tick = () => {
        const k = animSkip.current ? 1 : Math.min(1, (performance.now() - t0) / ms)
        setExpFrac(from + (to - from) * k)
        if (k < 1) requestAnimationFrame(tick); else res()
      }
      tick()
    })
    stop()
  }
  /** the window of the stat gains: first how much each went up, then the new values (a tap or a few seconds each) */
  const showStats = async (name: string, before: ReturnType<typeof statsOf>, after: ReturnType<typeof statsOf>) => {
    const rows = STAT_KEYS.map((k, i) => ({ label: STAT_LABELS[i], inc: after[k] - before[k], now: after[k] }))
    setLvWin({ name, rows, phase: 'inc' })
    await wait(2600)
    setLvWin({ name, rows, phase: 'now' })
    await wait(2600)
    setLvWin(null)
  }
  const awardExp = async (caught?: { foe: Mon; by: string[] }) => {
    const s0 = sessionRef.current
    const d = caught ?? s0?.defeated[faintCount.current++]
    if (!s0 || !d) return
    if (kind === 'wild' && !caught) { music.stop(); void music.playSfx('win') } // (the victory music starts as the wild Pokémon faints)
    const hasShare = (bagRef.current['Exp Share'] ?? 0) > 0
    for (const m0 of teamRef.current) {
      const took = d.by.includes(m0.uid)
      if (!took && !hasShare) continue
      if (s0.hpOf(m0.uid) <= 0) continue
      const prev = gains.current.get(m0.uid)
      let mon: Mon = addEvs(prev?.mon ?? m0, evYield(d.foe.species))
      const amount = expGain(d.foe.species, d.foe.level, kind !== 'wild', took ? 1 : 0.5)
      const active = meUid.current === m0.uid
      await say(`${mon.species} gained ${amount} Exp. Points!`, active ? 300 : 600)
      const lo = (lv: number) => expForLevel(lv)
      const fracOf = (m: Mon) => Math.max(0, Math.min(1, (m.exp - lo(m.level)) / Math.max(1, lo(m.level + 1) - lo(m.level))))
      let from = fracOf(mon)
      if (active) setExpFrac(from)
      mon = { ...mon, exp: mon.exp + amount }
      let grown = prev?.grown ?? 0
      // however many levels the experience is worth: the gauge fills ONCE, then every level is given at the same time, ONE message (with how many levels), ONE stat window, and then the new moves one after the other
      let newLevel = mon.level
      while (newLevel < 100 && mon.exp >= lo(newLevel + 1)) newLevel++
      if (newLevel > mon.level) {
        if (active) await animBar(from, 1)
        const oldLevel = mon.level
        const before = statsOf(mon), oldMax = maxHp(mon)
        mon = { ...mon, level: newLevel }
        const after = statsOf(mon)
        const add = Math.max(0, maxHp(mon) - oldMax)
        grown += add
        leveled.current.add(mon.uid)
        void music.playSfx('se:lvup')
        if (active) { setMe((x) => (x && x.uid === mon.uid ? { ...x, level: mon.level, maxHp: maxHp(mon), hp: x.hp > 0 ? Math.min(maxHp(mon), x.hp + add) : x.hp } : x)); setExpFrac(0) }
        const n = newLevel - oldLevel
        await say(n > 1 ? `${mon.species} grew ${n} levels, up to Lv. ${newLevel}!` : `${mon.species} grew to Lv. ${newLevel}!`, 500)
        await showStats(mon.species, before, after)
        for (let lv = oldLevel + 1; lv <= newLevel; lv++) { // (the moves of every level it passed, in order)
          const learned = (await levelUpMoves(mon.species)).filter((e) => e.level === lv).map((e) => e.move)
          for (const mv of learned) {
            if (mon.moves.includes(mv)) continue
            if (mon.moves.length < 4) { mon = { ...mon, moves: [...mon.moves, mv] }; await say(`${mon.species} learned ${mv}!`, 700) }
            else { const forget = await askForget(mon, mv); if (forget !== null) mon = { ...mon, moves: mon.moves.map((x, k) => (k === forget ? mv : x)) } }
          }
        }
        from = 0
      }
      if (active) { await animBar(from, fracOf(mon)); setExpFrac(null) }
      gains.current.set(mon.uid, { mon, grown })
      teamRef.current = teamRef.current.map((x) => (x.uid === mon.uid ? { ...mon, hp: x.hp } : x)) // (the gauge and the level of the box come from here)
    }
  }

  // ---------------------------------------------------------------- after the battle
  /** puts the experience of the battle (levels, moves, evolutions) into the team; only a win or a catch evolves */
  const applyGains = async (team: Mon[], mayEvolve: boolean): Promise<Mon[]> => {
    let working = team.map((m) => ({ ...m }))

    {
      // (the experience was already given after every foe; what is left: the gains go into the team, then Pokémon that grew a level may evolve)
      // the gains are kept however the battle ends (a lost battle must not take back levels that were already shown); only a win evolves
      for (let i = 0; i < working.length; i++) {
        const g = gains.current.get(working[i].uid)
        if (!g) continue
        const was = working[i] // (with the power points and the status it ends the battle with; a move learned just now starts full)
        const pp = was.pp ? g.mon.moves.map((mv) => { const j = was.moves.indexOf(mv); return j >= 0 && was.pp![j] !== undefined ? was.pp![j] : Dex.moves.get(mv).pp }) : undefined
        let upd: Mon = { ...g.mon, pp, status: was.status, hp: Math.min(maxHp(g.mon), Math.max(0, was.hp) + (was.hp > 0 ? g.grown : 0)) }
        if (mayEvolve && leveled.current.has(upd.uid)) {
          const to = levelEvolution(upd)
          if (to) {
            await say(`What? ${upd.species} is evolving!`, 900)
            const from = upd.species
            upd = evolve(upd, to)
            await say(`${from} evolved into ${to}!`, 1000)
          }
        }
        working[i] = upd
      }
    }
    return working
  }

  const finish = async (winner: 'p1' | 'p2' | null) => {
    const s = sessionRef.current!
    if (spectate) {
      setMode('done')
      await say(winner === 'p1' ? `${spectate.who} won the battle!` : winner === 'p2' ? `${spectate.who} lost the battle!` : 'The battle is over.', 1200)
      onEnd('ran', trainer)
      return
    }
    s.syncBack()
    setMode('done')
    let t: Trainer = { ...trainer, bag: bagRef.current }
    const team = t.team.map((m) => playerTeam.find((p) => p.uid === m.uid) ?? m)
    if (winner === 'p1' && kind !== 'wild') { music.stop(); void music.playSfx('win') }
    let working = await applyGains(team, winner === 'p1')
    t = { ...t, team: working }
    const outcome: BattleOutcome = caughtRef.current ? 'caught' : ranRef.current ? 'ran' : winner === 'p1' ? 'win' : 'lose'
    if (caughtRef.current) {
      const c = caughtRef.current
      const legends = t.team.filter((m) => legendaryNames.has(m.species)).length
      const isLeg = legendaryNames.has(c.species)
      if (t.team.length < 6 && !(isLeg && legends >= RULES.maxLegendary)) t = { ...t, team: [...t.team, c] }
      else t = { ...t, pc: [...t.pc, c] }
    }
    if (outcome === 'win') await say(kind === 'wild' ? 'You won!' : `You defeated ${foeName ?? 'the trainer'}!`, 700)
    else if (outcome === 'lose') await say('You have no Pokémon left that can fight...', 900)
    else await sleep(600)
    onEnd(outcome, t)
  }

  // learning a move with a full set: ask the player
  const [learn, setLearn] = useState<null | { mon: Mon; move: string; resolve: (i: number | null) => void }>(null)
  const askForget = (mon: Mon, move: string) => new Promise<number | null>((resolve) => setLearn({ mon, move, resolve }))

  // ---------------------------------------------------------------- the player's actions
  const act = (fn: () => void) => { setMode('wait'); setReq(null); fn() }
  const s = () => sessionRef.current!
  meUid.current = me?.uid ?? ''
  const activeMon = me ? teamRef.current.find((m) => m.uid === me.uid) : undefined

  const doMove = (i: number) => act(() => s().chooseMove(i + 1))
  const doSwitch = (uid: string) => act(() => s().chooseSwitch(uid))

  const doRun = () => {
    if (kind !== 'wild') { void say("There's no running from a Trainer battle!", 600).then(() => setText(`What will ${activeMon?.species ?? 'your Pokémon'} do?`)); return }
    const mine = activeMon ? statsOf(activeMon).spe : 10
    const theirs = foeCopies[0] ? statsOf(foeCopies[0]).spe : 10
    const ok = mine >= theirs || Math.random() < 0.55
    setMode('wait'); setReq(null)
    if (ok) {
      void music.playSfx('be:41')
      ranRef.current = true
      endedRef.current = true
      void (async () => { await say('Got away safely!', 500); s().syncBack(); onEnd('ran', { ...trainer, bag: bagRef.current, team: trainer.team.map((m) => teamRef.current.find((p) => p.uid === m.uid) ?? m) }) })()
    } else {
      void say("You couldn't get away!", 500).then(() => s().passTurn())
    }
  }

  /**
   * Catching, like the game's own script (effect 0x23a): the ball flies in an arc (35 frames) to the Pokémon, opens, the Pokémon turns white and is pulled in,
   * the ball closes, falls and bounces (thud sounds 127 / 96 / 64), shakes once per shake with a pause of 65 / 70 / 75 frames, then clicks (caught) or opens again (broke free).
   * The ball pictures are the eight pictures of the ball's effect file. Returns false when the game file's pictures are not there (the old simple ball is used then).
   */
  const catchScene = async (ballId: number, shakes: number, caught: boolean, onShake: (i: number) => void): Promise<boolean> => {
    const L = layoutRef.current, spl = splRef.current, el = catchRef.current
    const frames = spl?.ready ? spl.ballFrames(ballId) : null
    if (!L || !spl || !el || !frames) return false
    const F = 1000 / 60
    const sc = Math.max(1, L.frame.w / 256)
    const wait = (n: number) => sleep(n * F)
    const tween = (n: number, fn: (k: number) => void) => new Promise<void>((res) => {
      const t0 = performance.now()
      const tick = (now: number) => { const k = Math.min(1, (now - t0) / (n * F)); fn(k); if (k < 1) requestAnimationFrame(tick); else res() }
      requestAnimationFrame(tick)
    })
    const feetNow = () => { const L2 = layoutRef.current ?? L; const k = Math.max(1, L2.frame.w / 256); return { x: L2.foe.x / k, y: (L2.foe.y + L2.foe.w * 0.1) / k } }
    const draw = (x: number, y: number, frame: number, rot = 0, dark = 1, size = 18) => {
      el.src = frames[frame]; el.style.display = 'block'
      el.style.width = `${size * sc}px`
      el.style.filter = dark < 1 ? `brightness(${dark})` : ''
      el.style.transformOrigin = '50% 92%' // (the ball rocks on its bottom: it swings from side to side, it does not spin in place)
      el.style.transform = `translate(${x * sc - (size * sc) / 2}px, ${y * sc - (size * sc) / 2}px) rotate(${rot}deg)`
    }
    const foeEl = document.querySelector<HTMLElement>('.stage-sprite[data-mon="foe"]')
    const f0 = feetNow()
    const top = { x: f0.x, y: f0.y - 2.4 * 16 } // where the ball meets the Pokémon
    const cx = (L.frame.l + L.frame.w / 2) / sc, cy = (L.frame.t + L.frame.h / 2) / sc
    // 1. the throw: 35 frames, an arc 5 units high, the ball turns
    void music.playSeq(1382)
    await tween(35, (k) => { const y = cy + 32 + (top.y - cy - 32) * k - Math.sin(k * Math.PI) * 5 * 16 * 0.55; draw(cx + (top.x - cx) * k, y, [0, 1, 2, 1][Math.floor(k * 35 / 4) % 4]) })
    // 2. it opens, the Pokémon turns white and is pulled in
    void music.playSeq(1383)
    void spl.emit(29, null, top, null, 16, { radius: 1, life: 1, size: 1 })
    draw(top.x, top.y, 3); await wait(3); draw(top.x, top.y, 4)
    if (foeEl) {
      foeEl.style.transformOrigin = '50% 50%'
      const a = foeEl.animate([{ transform: 'translate(0,0) scale(1)', filter: 'brightness(0) invert(1)', opacity: 1 }, { transform: `translate(0,${-2 * 16 * sc}px) scale(0.02)`, filter: 'brightness(0) invert(1)', opacity: 1 }], { duration: 20 * F, fill: 'forwards', easing: 'linear', composite: 'add' })
      void a.finished.catch(() => undefined)
    }
    await wait(20)
    foeEl?.style && (foeEl.style.visibility = 'hidden')
    draw(top.x, top.y, 3); await wait(3); draw(top.x, top.y, 0)
    await wait(8)
    // 3. it falls and bounces
    const ground = { x: f0.x, y: f0.y - 4 }
    await tween(20, (k) => draw(top.x, top.y + (ground.y - top.y) * k * k, 0))
    for (const [h, n, vol] of [[22, 16, 127], [8, 10, 96]] as Array<[number, number, number]>) {
      void music.playSeq(1387)
      void vol
      await tween(n, (k) => draw(ground.x, ground.y - Math.sin(k * Math.PI) * h, 0))
    }
    void music.playSeq(1387)
    draw(ground.x, ground.y, 0)
    await wait(40)
    // 4. the shakes
    for (let i = 0; i < shakes; i++) {
      onShake(i)
      void music.playSeq(1384)
      // one shake = it tips to the left, comes back, tips to the right, comes back (the game's own shake animation is in its program code, not in the effect files; the pauses after it are from the script)
      await tween(44, (k) => draw(ground.x, ground.y, 0, Math.sin(k * Math.PI * 2) * -32))
      await wait(i === 0 ? 31 : i === 1 ? 36 : 41)
    }
    if (caught) { // click: the ball darkens and stars fly out
      void music.playSeq(1396)
      draw(ground.x, ground.y, 0, 0, 0.55)
      void spl.emit(28, null, { x: ground.x, y: ground.y - 10 }, null, 16, { radius: 1, life: 1, size: 1 })
      await wait(70)
      el.style.display = 'none'
      return true
    }
    // it breaks free: the ball opens, the Pokémon comes out of the light
    void music.playSeq(1383)
    draw(ground.x, ground.y, 3); await wait(3); draw(ground.x, ground.y, 4)
    void spl.emit(6, null, { x: ground.x, y: ground.y - 10 }, null, 16, { radius: 0.5, life: 1, size: 0.5 })
    if (foeEl) {
      foeEl.getAnimations().forEach((x) => x.cancel())
      foeEl.style.visibility = ''
      const a = foeEl.animate([{ transform: 'scale(0.02)', filter: 'brightness(0) invert(1)' }, { transform: 'scale(1)', filter: 'brightness(0) invert(1)', offset: 0.6 }, { transform: 'scale(1)', filter: 'none' }], { duration: 24 * F, easing: 'linear', composite: 'add' })
      void a.finished.catch(() => undefined)
    }
    el.style.display = 'none'
    await wait(26)
    foeEl && (foeEl.style.transformOrigin = '')
    return true
  }

  const throwBall = (id: string) => {
    const def = ITEMS[id]
    const foeMon = foeCopies[0]
    const live = s().foeActive
    if (!foeMon || !live) return
    setBag(useItemFromBag(bagRef.current, id))
    setMode('wait'); setReq(null)
    const target = { ...foeMon, hp: live.hp }
    const isLeg = legendaryNames.has(foeMon.species)
    const res = rollCatch(target, def.ballBonus ?? 1, isLeg, Math.random)
    void (async () => {
      await say(`You threw a ${def.name}!`, 500)
      const ballFile = id === 'Master Ball' ? 48 : id === 'Ultra Ball' ? 52 : id === 'Great Ball' ? 56 : 60 // (the game's ball pictures: 48 + 4 for every kind)
      const played = await catchScene(ballFile, res.shakes, res.caught, (i) => setText('.'.repeat(i + 1)))
      if (!played) { // (without the game's pictures: the simple ball)
        void music.playSfx('se:throw')
        setBall({ shakes: 0 })
        for (let i = 0; i < res.shakes; i++) {
          setBall({ shakes: i + 1 })
          void music.playSfx('se:shake')
          setText('.'.repeat(i + 1))
          await sleep(800)
        }
      }
      if (res.caught) {
        setBall(null)
        music.stop()
        void music.playSfx('caught')
        caughtRef.current = { ...foeMon, hp: Math.max(1, live.hp), uid: foeMon.uid }
        endedRef.current = true
        s().syncBack()
        await say(`Gotcha! ${foeMon.species} was caught!`, 900)
        const t: Trainer = { ...trainer, bag: bagRef.current, team: trainer.team }
        // a catch gives the experience of a defeat (from Gen 6 on: the same formula, to the Pokémon that took part; not by damage), then the Pokémon joins your team
        await awardExp({ foe: foeMon, by: s().participantsList })
        t.team = await applyGains(t.team.map((m) => playerTeam.find((p) => p.uid === m.uid) ?? m), true)
        const c = caughtRef.current
        const legends = t.team.filter((m) => legendaryNames.has(m.species)).length
        const toPc = t.team.length >= 6 || (legendaryNames.has(c.species) && legends >= RULES.maxLegendary)
        onEnd('caught', toPc ? { ...t, pc: [...t.pc, c] } : { ...t, team: [...t.team, c] })
      } else {
        setBall(null)
        await say(res.shakes === 0 ? 'Oh no! The Pokémon broke free!' : res.shakes === 1 ? 'Aww! It appeared to be caught!' : 'Argh! Almost had it!', 600)
        s().passTurn()
      }
    })()
  }

  /** a potion on the Pokémon you chose: the message first, then the healing (sound, effect and gauge), then the foe has its turn */
  const usePotion = (id: string, uid: string) => {
    const def = ITEMS[id]
    const live = s()
    const target = playerTeam.find((m) => m.uid === uid)
    const healed = live.healMember(uid, def.heal ?? 0)
    if (!healed || !target) { void say("It won't have any effect.", 600).then(() => setMode('bag')); return }
    if (healed.gained <= 0) { void say("It won't have any effect.", 600).then(() => setMode('bag')); return }
    itemsUsed.current++
    setBag(useItemFromBag(bagRef.current, id))
    setMode('wait'); setReq(null); setItemFor(null)
    const rec = teamRef.current.find((p) => p.uid === uid)
    if (rec) rec.hp = healed.hp
    target.hp = healed.hp
    const onField = meUid.current === uid
    void (async () => {
      await say(`You gave ${target.species} a ${def.name}!`, 500)
      if (onField) {
        setMe((m) => (m && m.uid === uid ? { ...m, hp: healed.hp } : m))
        const before = hpOf.current[uid] ?? healed.hp
        hpOf.current[uid] = healed.hp // (so the foe's attack that follows is not mistaken for the healing)
        if (!(await runScript('effect', 45, 'me', 'me'))) void music.heal(); else await runScript('effect', 50, 'me', 'me')
        await sleep(Math.max(500, (Math.abs(healed.hp - before) * 1000) / 60 + 300))
      } else {
        void music.heal()
        await say(`${target.species} recovered ${healed.gained} HP!`, 700)
      }
      live.passTurn()
    })()
  }

  return (
    <div className={`fullscreen battle ${showScene ? '' : 'pre'} ${sideLayout() ? 'side' : ''}`} style={{ ["--menu-h" as string]: `${236 * S}px`, ["--bottom-h" as string]: `${bottomHeight()}px`, ["--k" as string]: `${Kd}px`, ["--s" as string]: `${S}px`, ["--lower-h" as string]: `${lowerH}px`, ...zoneVars(layout, Kd) }}>
      <div className={`stage-cam ${mode === 'fight' ? 'zoom' : ''}`}>
      <BattleBackdrop env={environment} onLayout={setLayout} sceneRef={sceneRef} />
      <canvas ref={fxCanvas} className="fx-canvas" />
      <canvas ref={splCanvas} className="spl-layer" />
      <div ref={dimRef} className="eff-dim" />
      <img ref={catchRef} className="catch-ball" alt="" draggable={false} />


      {layout && foePic && !trGone.foe && (
        <div className="stage-sprite" style={{ left: layout.foe.x, top: layout.foe.y + layout.foe.w * 0.1, width: layout.foe.w }}>
          <TrainerFigure still={foePic} k={snap((layout.foe.w * 1.05) / 76.8)} side="foe" out={trOut.foe} play={0} sil={introOn ? 1 : 0} />
        </div>
      )}
      {layout && myPic && !trGone.me && (
        <div className="stage-sprite trainer-me" style={{ left: layout.frame.l + layout.frame.w * 0.23 + layout.meDx, bottom: layout.frame.b + (13 * layout.frame.w) / 256, width: layout.me.w }}>
          <TrainerFigure sprite={myPic} k={snapNear(layout.frame.w / 256)} side="me" out={trOut.me} play={throwKey} />
        </div>
      )}
      {layout && foe && (
        <>
          <div className={`stage-shadow ${foe.fainted ? 'gone' : ''}`} style={{ left: layout.foe.x, top: layout.foe.y + layout.foe.w * 0.1, width: layout.foe.w * 0.5 * shadowFor(foe.species), aspectRatio: `${1 / Math.max(0.12, layout.foe.asp)}` }} />
          <div data-mon="foe" className={`stage-sprite ${shake === 'foe' ? 'hit' : ''} ${foe.fainted ? 'fainted' : ''} ${lunge === 'foe' ? 'lunge-foe' : ''}`} style={{ left: layout.foe.x, top: layout.foe.y + layout.foe.w * 0.1, width: layout.foe.w, ['--hv' as string]: `${Math.round(layout.foe.w * 0.9)}px` }}>
            {!ball && <div className={send?.side === 'foe' ? 'so-mon' : undefined} key={send?.side === 'foe' ? send.key : 'foe'}><MonSprite species={foe.species} shiny={foe.shiny} scale={snap((layout.foe.w * 1.05) / 76.8 * 0.8) / 0.8} platform={layout.foe.w} animated />{send?.side === 'foe' && <div className="so-white" aria-hidden><MonSprite species={foe.species} shiny={foe.shiny} scale={snap((layout.foe.w * 1.05) / 76.8 * 0.8) / 0.8} platform={layout.foe.w} animated /></div>}</div>}
            {ball && <div className={`ball shake-${ball.shakes}`} />}
          </div>
        </>
      )}
      {layout && me && (
        <>
          <div className={`stage-shadow ${me.fainted ? 'gone' : ''}`} style={{ left: layout.me.x, top: layout.me.y + layout.me.w * 0.1, width: layout.me.w * 0.32 * shadowFor(me.species), aspectRatio: `${1 / Math.max(0.12, layout.me.asp)}` }} />
          <div data-mon="me" className={`stage-sprite ${shake === 'me' ? 'hit' : ''} ${me.fainted ? 'fainted' : ''} ${lunge === 'me' ? 'lunge-me' : ''}`} style={{ left: layout.me.x, top: layout.me.y + layout.me.w * 0.1, width: layout.me.w, ['--hv' as string]: `${Math.round(layout.me.w * 0.75)}px` }}>
            <div className={send?.side === 'me' ? 'so-mon' : undefined} key={send?.side === 'me' ? send.key : 'me'}><MonSprite species={me.species} back shiny={me.shiny} scale={snap((layout.me.w * 0.92) / 76.8 * 0.8) / 0.8} platform={layout.me.w} animated />{send?.side === 'me' && <div className="so-white" aria-hidden><MonSprite species={me.species} back shiny={me.shiny} scale={snap((layout.me.w * 0.92) / 76.8 * 0.8) / 0.8} platform={layout.me.w} animated /></div>}</div>
          </div>
        </>
      )}
      </div>
      {!transDone && <BattleTransition onBlack={() => { sceneRef.current?.prepareSlide(); setShowScene(true) }} onFade={() => { /* the platforms slide in from the sides (yours from the left, the opponent's from the right) */ sceneRef.current?.slideIn(); setIntroOn(true); window.setTimeout(() => introResolve.current(), 1450) }} onDone={() => setTransDone(true)} />}
      {onLeave && <button className="spec-leave fr-leave" data-nonav onClick={onLeave}>{lang === 'es' ? 'Dejar el combate amistoso' : 'Leave friendly battle'}</button>}
      {spectate && <button className="spec-leave" onClick={() => onEnd('ran', trainer)}>Stop watching · {spectate.who}</button>}
      {lvWin && layout && (
        <div className="lvwin" style={{ left: layout.frame.l + layout.frame.w * 0.55, top: layout.frame.t + layout.frame.h * 0.06, width: layout.frame.w * 0.43, padding: Kd * 3 }}>
          {lvWin.rows.map((r) => (
            <div key={r.label} className="lvrow">
              <FontText text={lang === 'es' ? ({ HP: 'PS', Attack: 'Ataque', Defense: 'Defensa', 'Sp. Atk': 'At. Esp.', 'Sp. Def': 'Def. Esp.', Speed: 'Velocidad' } as Record<string, string>)[r.label] : r.label} k={Kd} font={2} color="#f8f8f8" shadow="#101010" />
              <FontText text={lvWin.phase === 'inc' ? `+ ${r.inc}` : String(r.now)} k={Kd} font={2} color="#f8f8f8" shadow="#101010" />
            </div>
          ))}
        </div>
      )}
      {rows && <TeamBalls key={rows} side={rows} count={rows === 'foe' ? foeTeam.length : playerTeam.length} alive={rows === 'foe' ? foeTeam.map((m) => m.hp > 0) : playerTeam.map((m) => m.hp > 0)} K={Kd} />}
      <div className="foe-zone">
        {foe && hpOn.foe && <HpBox side={foe} mine={false} gender={foeCopies.find((m) => m.uid === foe.uid)?.gender} />}
        {foe && hpOn.foe && <StageBadges st={stages.foe} es={lang === 'es'} K={Kd} side="foe" />}
      </div>
      <div className="me-zone">
        {me && hpOn.me && <HpBox side={me} mine exp={teamRef.current.find((m) => m.uid === me.uid)?.exp} expFrac={expFrac ?? undefined} gender={teamRef.current.find((m) => m.uid === me.uid)?.gender} />}
        {me && hpOn.me && <StageBadges st={stages.me} es={lang === 'es'} K={Kd} side="me" />}
      </div>
      <div className="battle-bottom" ref={bottomRef}>
        <div className="battle-band" data-nonav style={{ cursor: 'pointer' }} onClick={advance}><TypedText text={text} ms={msPer} skip={skip} /></div>

        {mode === 'wait' && <IdleBall S={S} />}
        {mode === 'menu' && req && (
          <CommandScreen
            S={S}
            closing={fromFight.current}
            foeCount={kind !== 'wild' ? foeTeam.length : 0}
            party={Array.from({ length: 6 }, (_, i) => { const m = teamRef.current[i]; return m ? (m.hp > 0 ? 'ok' : 'fnt') : 'none' })}
            onFight={() => { fromFight.current = false; setMode('fight') }}
            onBag={() => setMode('bag')}
            onPokemon={() => { if (req.trapped) void say(`${activeMon?.species ?? 'Your Pokémon'} can't be switched out!`, 600).then(() => setText(`What will ${activeMon?.species ?? 'your Pokémon'} do?`)); else if (req.bench.filter((b) => !b.fainted && !b.active).length === 0) void say('There are no other Pokémon that can fight!', 600).then(() => setText(`What will ${activeMon?.species ?? 'your Pokémon'} do?`)); else setMode('switch') }}
            onRun={doRun}
          />
        )}

        {mode === 'fight' && req && (
          <MoveScreen S={S} foeTypes={foe ? [...Dex.species.get(foe.species).types] : undefined} moves={req.moves} party={Array.from({ length: 6 }, (_, i) => { const m = teamRef.current[i]; return m ? (m.hp > 0 ? 'ok' : 'fnt') : 'none' })} onMove={doMove} onBack={() => { fromFight.current = true; setMode('menu') }} />
        )}

        {mode === 'switch' && req && (
          <PartyScreen
            K={S}
            team={req.bench.map((b) => ({ ...(teamRef.current.find((m) => m.uid === b.uid) as Mon), hp: b.hp }))}
            active={req.bench.findIndex((b) => b.active)}
            hint={req.forceSwitch ? 'Choose the next Pokémon.' : 'Choose a Pokémon.'}
            closeLabel="Cancel"
            onClose={req.forceSwitch ? undefined : () => setMode('menu')}
            onPick={(i) => {
              const b = req.bench[i]
              if (b.fainted) void say(`${b.species} has no energy left to battle!`, 500).then(() => setText(req.forceSwitch ? 'Choose your next Pokémon.' : 'Choose a Pokémon.'))
              else if (b.active) void say(`${b.species} is already in battle!`, 500).then(() => setText(req.forceSwitch ? 'Choose your next Pokémon.' : 'Choose a Pokémon.'))
              else doSwitch(b.uid)
            }}
          />
        )}

        {mode === 'target' && req && itemFor && (
          <PartyScreen
            K={S}
            team={req.bench.map((b) => ({ ...(teamRef.current.find((m) => m.uid === b.uid) as Mon), hp: b.hp }))}
            active={req.bench.findIndex((b) => b.active)}
            hint="Use it on which Pokémon?"
            closeLabel="Cancel"
            onClose={() => { setItemFor(null); setMode('bag') }}
            onPick={(i) => usePotion(itemFor, req.bench[i].uid)}
          />
        )}

        {mode === 'bag' && req && (
          <BagScreen
            K={S}
            bag={bag}
            pockets={kind === 'wild' ? [1, 2] : [1]}
            only={(d) => !pvp && ((d.kind === 'ball' && kind === 'wild') || d.kind === 'heal')}
            canUse={(d) => (d.kind === 'ball' && kind === 'wild') || d.kind === 'heal'}
            title={`Bag (${Math.max(0, RULES.itemsPerBattle - itemsUsed.current)}/${RULES.itemsPerBattle})`}
            onUse={(id) => {
              if (itemsUsed.current >= RULES.itemsPerBattle) { void say(`You can only use ${RULES.itemsPerBattle} items per battle.`, 600).then(() => setText('Choose an item.')); return }
              if (ITEMS[id].kind === 'ball') { itemsUsed.current++; setMode('wait'); throwBall(id) }
              else { setItemFor(id); setMode('target'); setText(`Use it on which Pokémon?`) } // (a potion: you choose who gets it)
            }}
            onClose={() => setMode('menu')}
            describe={(d) => (d.kind === 'ball' && foeCopies[0] && s().foeActive ? `Catch rate ${Math.round(catchChance({ ...foeCopies[0], hp: s().foeActive!.hp }, d.ballBonus ?? 1, legendaryNames.has(foeCopies[0].species)) * 100)}%` : null)}
          />
        )}
      </div>

      {learn && (
        <div className="modal-backdrop">
          <div className="panel modal">
            <h2>{learn.mon.species} wants to learn {learn.move}</h2>
            <p className="sub">But it already knows 4 moves. Forget one?</p>
            {learn.mon.moves.map((m, i) => (
              <button key={m} onClick={() => { learn.resolve(i); setLearn(null) }}>Forget {m}</button>
            ))}
            <button className="primary" onClick={() => { learn.resolve(null); setLearn(null) }}>Don't learn {learn.move}</button>
          </div>
        </div>
      )}
    </div>
  )
}

export { maxHp, healMon }
