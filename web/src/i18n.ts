// The game's language. Spanish is the default for now; the Settings panel switches between Spanish and English.
// Names of Pokémon, moves, abilities, items, types, natures and stats come from the official name tables of PokeAPI (data/es.json,
// only the names that differ from English). The sentences are translated by the dictionary and the patterns below; the page's visible
// text is translated as it appears (a small observer), so every screen is covered without touching each component.
import es from './data/es.json'
import esDesc from './data/es_desc.json'
import { Dex } from '@pkmn/sim'
import { useSyncExternalStore } from 'react'

export type Lang = 'es' | 'en'
let lang: Lang = 'es'
const listeners = new Set<() => void>()
export const getLang = () => lang
/** A battle message in the language of the page (the typewriter needs the whole sentence translated before it starts typing). */
export const trText = (s: string): string => (lang === 'es' ? trSentence(s) : s)
export function setLang(l: Lang) { if (l === lang) return; lang = l; retranslateAll(); listeners.forEach((f) => f()) }

// ---------------------------------------------------------------- names
const NAMES = new Map<string, string>()
for (const table of [es.species, es.moves, es.abilities, es.items, es.types, es.natures, es.stats] as Array<Record<string, string>>) {
  for (const [en, sp] of Object.entries(table)) if (en.length > 2 && !NAMES.has(en)) NAMES.set(en, sp)
}
// a few names that the game writes in its own way
const EXTRA_NAMES: Record<string, string> = { 'Poke Ball': 'Poké Ball', 'Exp. Share': 'Repartir Exp.', 'Exp Share': 'Repartir Exp.', 'Never-Melt Ice': 'Antiderretir', 'Poke Balls': 'Poké Balls' }
for (const [en, sp] of Object.entries(EXTRA_NAMES)) NAMES.set(en, sp)
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const buildNameRe = () => new RegExp(`(?<![A-Za-zÀ-ÿ])(${[...NAMES.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?![A-Za-zÀ-ÿ])`, 'g')
let nameRe = buildNameRe()
const translateNames = (s: string) => s.replace(nameRe, (m) => NAMES.get(m) ?? m)

/**
 * The names of moves, Pokémon, abilities and items in Spanish, live from Pokémon Showdown's own translation files (smogon/pokemon-showdown, data/text/es: the same
 * names Smogon shows). The page starts with the bundled PokeAPI table (works offline); the live names replace it as soon as they are loaded (kept for a day).
 */
const SD = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/text/es/'
const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
function applyShowdown(kind: 'moves' | 'abilities' | 'items' | 'pokedex', text: string): number {
  let n = 0
  const re = /^\t"?([a-z0-9]+)"?: \{\s*\n\t\tname: (?:"((?:[^"\\]|\\.)*)"|null)/gm
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[2]) continue
    const id = m[1]
    const en = kind === 'moves' ? Dex.moves.get(id) : kind === 'abilities' ? Dex.abilities.get(id) : kind === 'items' ? Dex.items.get(id) : Dex.species.get(id)
    if (!en.exists || toId(en.name) !== id) continue
    const sp = m[2].replace(/\\"/g, '"')
    // Spanish from Spain: the bundled table (the names of the games, from PokeAPI as it was before its names were mixed with Latin American ones) wins; the live names only add what the table lacks
    if (kind !== 'pokedex' && (es as Record<string, Record<string, string>>)[kind]?.[en.name]) continue
    if (en.name.length > 2 && NAMES.get(en.name) !== sp) { NAMES.set(en.name, sp); n++ }
  }
  return n
}
export async function loadLiveNames(): Promise<void> {
  if (typeof fetch === 'undefined') return
  const KEY = 'pq.showdown.es.v1'
  let cached: { at: number; files: Record<string, string> } | null = null
  try { cached = JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { /* no cache */ }
  let changed = 0
  const apply = (files: Record<string, string>) => { for (const k of ['moves', 'abilities', 'items', 'pokedex'] as const) if (files[k]) changed += applyShowdown(k, files[k]) }
  if (cached) apply(cached.files)
  if (!cached || Date.now() - cached.at > 24 * 3600 * 1000) {
    try {
      const files: Record<string, string> = {}
      for (const k of ['moves', 'abilities', 'items', 'pokedex']) { const r = await fetch(`${SD}${k}.ts`); if (r.ok) files[k] = await r.text() }
      if (files.moves) { apply(files); try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), files })) } catch { /* too big for the storage: it is fetched again next time */ } }
    } catch { /* offline: the bundled names stay */ }
  }
  if (changed) { nameRe = buildNameRe(); retranslateAll(); listeners.forEach((f) => f()) }
}

/** The Spanish (or English) name of a thing, for code that builds its own text. */
export const nameOf = (en: string) => (lang === 'es' ? NAMES.get(en) ?? en : en)

// ---------------------------------------------------------------- sentences
const STAT_ES: Record<string, string> = { Attack: 'Ataque', Defense: 'Defensa', 'Sp. Atk': 'Ataque Especial', 'Sp. Def': 'Defensa Especial', Speed: 'Velocidad', accuracy: 'Precisión', evasiveness: 'Evasión' }
const STAT_WORDS: Record<string, string> = { atk: 'Ataque', def: 'Defensa', spa: 'Ataque Especial', spd: 'Defensa Especial', spe: 'Velocidad', accuracy: 'Precisión', evasion: 'Evasión' }
const DICT: Record<string, string> = {
  'HP': 'PS', 'Lv': 'Nv', 'Lv.': 'Nv.', 'Exp': 'Exp.',
  // accounts
  'Create account': 'Crear cuenta', 'Create your trainer': 'Crea a tu entrenador', 'Log in': 'Iniciar sesión', 'Log in to your trainer': 'Inicia sesión con tu entrenador',
  'Email': 'Correo electrónico', 'Password': 'Contraseña', 'Username': 'Usuario', 'New here? Create an account': '¿Primera vez? Crea una cuenta', 'Already have an account? Log in': '¿Ya tienes cuenta? Inicia sesión',
  'Play the practice island without an account': 'Jugar en la isla de práctica sin cuenta',
  'Please fill in all three fields: username, email and password.': 'Rellena los tres campos: usuario, correo y contraseña.',
  'That email address does not look right.': 'Ese correo electrónico no parece correcto.',
  'Could not create the account': 'No se pudo crear la cuenta', 'Wrong username or password': 'Usuario o contraseña incorrectos',
  // main menu
  'Pokémon Battle Royale': 'Pokémon Battle Royale', 'Last trainer standing wins': 'Gana el último entrenador en pie', 'Practice Island': 'Isla de práctica',
  'Explore alone, no account needed': 'Explora solo, sin necesidad de cuenta', 'Customize': 'Personalizar', 'Settings': 'Ajustes', 'Log out': 'Cerrar sesión',
  'Competitive': 'Competitivo', 'Coming later': 'Próximamente', 'Play for points and climb the ranking (coming later)': 'Juega por puntos y sube en la clasificación (próximamente)',
  'Playing without an account': 'Jugando sin cuenta', 'Pokémon White 2 Together': 'Pokémon Blanco 2 en compañía', 'Shared world with your friends (coming later)': 'Mundo compartido con tus amigos (próximamente)',
  'Log in with your account to play the Battle Royale with your friends. (The Practice Island works without an account.)': 'Inicia sesión con tu cuenta para jugar al Battle Royale con tus amigos. (La isla de práctica funciona sin cuenta.)',
  // game file
  'World Builder': 'Constructor de mundos', 'Make and publish the world everybody plays (owner only)': 'Crea y publica el mundo que juega todo el mundo (solo propietario)',
  'Choose my Pokémon White 2 file': 'Elegir mi archivo de Pokémon Blanco 2', 'Could not read that file.': 'No se pudo leer ese archivo.',
  'You only need to do this once per browser.': 'Solo tienes que hacerlo una vez por navegador.', 'Done!': '¡Listo!',
  'This game contains no Pokémon pictures. Choose': 'Este juego no contiene imágenes de Pokémon. Elige', 'your own Pokémon White 2': 'tu propio Pokémon Blanco 2',
  '— nothing is uploaded — and keeps the pictures in this browser.': '— no se sube nada — y guarda las imágenes en este navegador.', 'your computer only': 'tu ordenador solamente',
  'file (a .nds file). The game reads it on': 'archivo (un .nds). El juego lo lee en', 
  'Opening the game file…': 'Abriendo el archivo del juego…', 'Reading the Pokémon pictures…': 'Leyendo las imágenes de los Pokémon…', 'Reading the battle scenery…': 'Leyendo los escenarios de combate…',
  'Reading the island map…': 'Leyendo el mapa de la isla…', 'Reading the item icons…': 'Leyendo los iconos de objetos…', 'Reading the menu icons…': 'Leyendo los iconos del menú…',
  'Reading the move effects…': 'Leyendo los efectos de movimientos…', 'Reading the music…': 'Leyendo la música…', 'Reading the trainer colours…': 'Leyendo los colores de los entrenadores…',
  'Reading the walking characters…': 'Leyendo los personajes…',
  'Sp. Atk': 'At. Esp.', 'Sp. Def': 'Def. Esp.', 'Speed': 'Velocidad', 'Attack': 'Ataque', 'Defense': 'Defensa', 'Next lv.': 'Sig. nv.',
  'Dex No.': 'Nº Pokédex', 'IV / EV': 'IV / EV', 'Any Pokémon from any generation. It starts at level 5.': 'Cualquier Pokémon de cualquier generación. Empieza en el nivel 5.',
  'Pick a Pokémon': 'Elige un Pokémon', 'Restores 10 PP to every move of a Pokémon.': 'Restaura 10 PP de todos los movimientos de un Pokémon.',
  'Heal': 'Curar', 'Yes': 'Sí', 'No': 'No', 'OK': 'Aceptar',
  // menus
  'Menu': 'Menú', 'Team': 'Equipo', 'Bag': 'Mochila', 'PC': 'PC', 'Chat': 'Chat', 'Exit': 'Salir', 'Close': 'Cerrar', 'Back': 'Atrás', 'Use': 'Usar', 'Send': 'Enviar',
  'Items': 'Objetos', 'Medicine': 'Medicinas', 'Poké Balls': 'Poké Balls', 'Your team': 'Tu equipo', 'Pick a Pokémon to see its summary': 'Elige un Pokémon para ver su resumen',
  'You found:': 'Has encontrado:', 'Nurse Joy: Your Pokémon are fully healed!': 'Enfermera Joy: ¡Tus Pokémon están completamente curados!', 'You blacked out! Your Pokémon were healed.': '¡Te has desmayado! Tus Pokémon se han curado.', 'Theme': 'Tema', 'Modern': 'Moderno', 'Classic': 'Clásico', 'Info': 'Datos', 'Stats': 'Estadísticas', 'Moves': 'Movimientos', 'Nature': 'Naturaleza', 'Ability': 'Habilidad', 'Held item': 'Objeto', 'Type': 'Tipo', 'Level': 'Nivel',
  'Exp. points': 'Puntos de Exp.', 'To next level': 'Para el siguiente nivel', 'none': 'ninguno', 'Move up': 'Subir', 'Move down': 'Bajar',
  'Choose a Pokémon.': 'Elige un Pokémon.', 'Nothing in this pocket.': 'No hay nada en este bolsillo.',
  'Your bag is empty. Look for Poké Balls on the ground!': 'Tu mochila está vacía. ¡Busca Poké Balls por el suelo!',
  'Tap a Pokémon to swap it between the team and the box.': 'Toca un Pokémon para cambiarlo entre el equipo y la caja.',
  'Your team is full.': 'Tu equipo está completo.', 'You need at least one Pokémon on your team that can still fight.': 'Necesitas al menos un Pokémon en el equipo que pueda combatir.', 'Before the fight your Pokémon were fully restored (HP and PP). Items you already used stay used.': 'Antes del combate tus Pokémon se han restaurado por completo (PS y PP). Los objetos que ya usaste siguen gastados.',
  'You need at least one Pokémon on your team.': 'Necesitas al menos un Pokémon en tu equipo.', 'It would have no effect.': 'No tendría ningún efecto.',
  'No Pokémon yet.': 'Todavía no hay Pokémon.', 'Total EVs': 'EVs totales',
  // items
  'Catches wild Pokémon.': 'Atrapa Pokémon salvajes.', 'A better ball (x1.5).': 'Una bola mejor (x1,5).', 'A very good ball (x2).': 'Una bola muy buena (x2).', 'Never fails.': 'Nunca falla.',
  'Restores 20 HP.': 'Restaura 20 PS.', 'Restores 60 HP.': 'Restaura 60 PS.', 'Restores 120 HP.': 'Restaura 120 PS.', 'Restores all HP.': 'Restaura todos los PS.',
  'Revives a fainted Pokémon with half its HP.': 'Revive a un Pokémon debilitado con la mitad de sus PS.', 'Revives a fainted Pokémon with all its HP.': 'Revive a un Pokémon debilitado con todos sus PS.',
  'Raises a Pokémon by one level.': 'Sube un nivel a un Pokémon.', 'Makes certain Pokémon evolve.': 'Hace evolucionar a ciertos Pokémon.',
  'While in your bag, your whole team earns experience.': 'Mientras esté en tu mochila, todo el equipo gana experiencia.',
  'Raises HP EVs by 10 (up to 100).': 'Sube 10 EV de PS (hasta 100).', 'Raises Attack EVs by 10 (up to 100).': 'Sube 10 EV de Ataque (hasta 100).', 'Raises Defense EVs by 10 (up to 100).': 'Sube 10 EV de Defensa (hasta 100).',
  'Raises Sp. Atk EVs by 10 (up to 100).': 'Sube 10 EV de At. Esp. (hasta 100).', 'Raises Sp. Def EVs by 10 (up to 100).': 'Sube 10 EV de Def. Esp. (hasta 100).', 'Raises Speed EVs by 10 (up to 100).': 'Sube 10 EV de Velocidad (hasta 100).',
  'Held: restores a little HP every turn.': 'Llevado: restaura algunos PS cada turno.', 'Held: survives one hit that would KO.': 'Llevado: sobrevive a un golpe que lo debilitaría.', 'Held: raises Speed, locks you into one move.': 'Llevado: sube la Velocidad, pero solo puedes usar un movimiento.',
  // battle
  'Fight': 'Lucha', 'Run': 'Huir', 'Pokémon': 'Pokémon', 'FIGHT': 'LUCHA', 'RUN': 'HUIR', 'BAG': 'MOCHILA', 'POKÉMON': 'POKÉMON',
  'Nothing useful here.': 'Aquí no hay nada útil.', 'Choose your next Pokémon.': 'Elige a tu siguiente Pokémon.', 'But it already knows 4 moves. Forget one?': 'Pero ya sabe 4 movimientos. ¿Olvidar uno?',
  'Got away safely!': '¡Escapaste sin problemas!', "You couldn't get away!": '¡No has podido escapar!', 'You won!': '¡Has ganado!', 'A trainer': 'Un entrenador',
  'You have no Pokémon left that can fight...': 'No te quedan Pokémon que puedan luchar...', "It's super effective!": '¡Es muy eficaz!', "It's not very effective...": 'No es muy eficaz...',
  'A critical hit!': '¡Un golpe crítico!', 'But it failed!': '¡Pero ha fallado!',
  // play screen
  'Island collapse is off': 'El derrumbe de la isla está desactivado', 'Island falls when the match starts': 'La isla se derrumba cuando empieza la partida', 'Test collapse': 'Probar derrumbe',
  'Practice tools': 'Herramientas de práctica', 'Heal team': 'Curar equipo', 'Get ready!': '¡Prepárate!', 'Building the island from your game file…': 'Construyendo la isla con tu archivo del juego…',
  'Starting…': 'Empezando…', 'Converting the Pokémon pictures…': 'Convirtiendo las imágenes de los Pokémon…', 'Reading the menus and battle screens…': 'Leyendo los menús y las pantallas de combate…', 'Making the menu icons…': 'Creando los iconos de menú…', 'Reading the walking Pokémon…': 'Leyendo los Pokémon que caminan…', 'Reading the fonts, balls and trainers…': 'Leyendo las fuentes, las bolas y los entrenadores…', 'Reading the move effects and the title…': 'Leyendo los efectos de los movimientos y el título…', 'Reading the music and sounds…': 'Leyendo la música y los sonidos…', 'Checking the game file saved in this browser…': 'Comprobando el archivo del juego guardado en este navegador…', 'Checking…': 'Comprobando…', 'Reading the map pieces from your game file…': 'Leyendo las piezas del mapa de tu archivo del juego…', 'Building the map pieces…': 'Construyendo las piezas del mapa…', 'Making the meadow, paths and forests…': 'Creando la pradera, los caminos y los bosques…', 'Placing gyms, trainers and items…': 'Colocando gimnasios, entrenadores y objetos…', 'Drawing the island…': 'Dibujando la isla…', 'Downloading the map…': 'Descargando el mapa…', 'Try again': 'Reintentar', 'The map could not be downloaded. Check your connection and try again.': 'No se pudo descargar el mapa. Revisa tu conexión e inténtalo de nuevo.', 'Ready!': '¡Listo!',
  'All your Pokémon have fainted! Use a Revive from your bag (or find one).': '¡Todos tus Pokémon están debilitados! Usa un Revivir de tu mochila (o encuentra uno).',
  'You blacked out of the fight! Heal up with Revives and Potions.': '¡Te has quedado sin fuerzas! Cúrate con Revivires y Pociones.',
  "The map pieces are missing. Please import your game file again (clear this site's data, then reload).": 'Faltan las piezas del mapa. Importa de nuevo tu archivo del juego (borra los datos de este sitio y recarga).',
  // lobby, chat
  'Waiting room': 'Sala de espera', 'Leave': 'Salir', 'Ready': 'Listo', 'Not ready': 'No listo', 'No messages yet.': 'Aún no hay mensajes.', 'No messages yet. Say hello!': 'Aún no hay mensajes. ¡Saluda!',
  'Nobody here yet…': 'Todavía no hay nadie…', 'Could not connect. Go back and try again.': 'No se pudo conectar. Vuelve atrás e inténtalo de nuevo.',
  'Press Ready. The match starts when everybody is ready.': 'Pulsa Listo. La partida empieza cuando todos estén listos.',
  'Log in with your account to chat with your friends. (Chat is off when you play without an account.)': 'Inicia sesión para chatear con tus amigos. (El chat está desactivado si juegas sin cuenta.)',
  // settings, customizer, starter
  'Zoom (left = see more of the map)': 'Zoom (izquierda = ver más mapa)', 'Music volume': 'Volumen de la música', 'Text speed': 'Velocidad del texto', 'Slow': 'Lenta', 'Fast': 'Rápida', 'Instant': 'Instantánea', 'Sound effects volume': 'Volumen de los efectos', 'On-screen D-pad (for phones)': 'Cruceta en pantalla (para móviles)',
  'D-pad side': 'Lado de la cruceta', 'Left': 'Izquierda', 'Right': 'Derecha', 'Customize character': 'Personalizar personaje', 'Language': 'Idioma',
  'Pick your character': 'Elige tu personaje', 'Your trainer': 'Tu entrenador', 'Randomize': 'Al azar', 'Done': 'Hecho', 'Skin': 'Piel', 'Hair': 'Pelo', 'Eyes': 'Ojos', 'Top': 'Parte de arriba', 'Bottom': 'Parte de abajo', 'Shoes': 'Zapatos', 'Hat': 'Gorro', 'Front': 'Frente',
  'Choose your starter': 'Elige a tu inicial', 'Search by name or number': 'Buscar por nombre o número', 'Type a message…': 'Escribe un mensaje…',
  'New version available': 'Nueva versión disponible', 'This page is an old copy of the game, so you cannot play with it. Reload the page to update.': 'Esta página es una copia antigua del juego, así que no puedes jugar con ella. Recarga la página para actualizar.', 'Reload now': 'Recargar ahora', 'GO!': '¡YA!', 'Use it on which Pokémon?': '¿En qué Pokémon lo usas?',
}
const PATTERNS: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  [/^(.+) can't battle right now\.$/, '$1 no puede combatir ahora mismo.'], [/^You left the friendly battle\.$/, 'Has dejado el combate amistoso.'], [/^(.+) left the friendly battle\.$/, '$1 ha dejado el combate amistoso.'], [/^Friendly battle request sent to (.+)…$/, 'Petición de combate amistoso enviada a $1…'], [/^You can't start a friendly battle right now\.$/, 'Ahora mismo no puedes empezar un combate amistoso.'],
  [/^Friendly battle: you beat (.+)!$/, 'Combate amistoso: ¡has ganado a $1!'], [/^Friendly battle: (.+) won\.$/, 'Combate amistoso: ha ganado $1.'], [/^The friendly battle is over\.$/, 'El combate amistoso ha terminado.'],
  [/^You used an? (.+)!$/, '¡Has usado $1!'], [/^There's no running from a Trainer battle!$/, '¡No puedes huir de un combate contra un Entrenador!'], [/^There are no other Pokémon that can fight!$/, '¡No hay más Pokémon que puedan luchar!'],
  [/^(.+) can't be switched out!$/, '¡$1 no puede ser retirado del combate!'], [/^(.+) has no energy left to battle!$/, '¡$1 no tiene energía para luchar!'], [/^(.+) is already in battle!$/, '¡$1 ya está en combate!'],
  [/^(.+), come back!$/, '¡$1, vuelve!'], [/^Wild (.+) fled!$/, '¡El $1 salvaje ha huido!'], [/^(.+) is about to send out (.+)\. Will you switch\?$/, '$1 va a sacar a $2. ¿Quieres cambiar de Pokémon?'],
  [/^Go! (.+)!$/, '¡Adelante, $1!'], [/^The foe sent out (.+)!$/, '¡El rival envió a $1!'], [/^A wild (.+) appeared!$/, '¡Ha aparecido un $1 salvaje!'],
  [/^(.+) used (.+)!$/, '¡$1 usó $2!'], [/^(.+) sent out (.+)!$/, '¡$1 sacó a $2!'], [/^You are challenged by (.+)!$/, '¡$1 te desafía!'], [/^(.+) fainted!$/, '¡$1 se ha debilitado!'], [/^(.+)'s attack missed!$/, '¡$1 ha fallado el ataque!'],
  [/^It doesn't affect (.+)\.\.\.$/, 'No afecta a $1...'], [/^(.+) can't move!$/, '¡$1 no se puede mover!'],
  [/^(.+) became confused!$/, '¡$1 está confuso!'], [/^(.+) is confused!$/, '¡$1 está confuso!'], [/^(.+) snapped out of its confusion!$/, '¡$1 ya no está confuso!'], [/^(.+) fell in love!$/, '¡$1 se ha enamorado!'], [/^(.+) is in love!$/, '¡$1 está enamorado!'],
  [/^(.+) was hurt by its burn!$/, '¡$1 se resiente de la quemadura!'], [/^(.+) was hurt by poison!$/, '¡$1 se resiente del envenenamiento!'],
  [/^(.+) was burned!$/, '¡$1 se ha quemado!'], [/^(.+) is paralyzed!$/, '¡$1 está paralizado!'], [/^(.+) fell asleep!$/, '¡$1 se ha dormido!'],
  [/^(.+) was poisoned!$/, '¡$1 ha sido envenenado!'], [/^(.+) was badly poisoned!$/, '¡$1 ha sido gravemente envenenado!'], [/^(.+) was frozen solid!$/, '¡$1 ha sido congelado!'],
  [/^(.+) has a status!$/, '¡$1 tiene un estado alterado!'],
  [/^(.+)'s (\w+) rose!$/, (_m, a, b) => `¡${STAT_WORDS[b] ?? b} de ${a} ha subido!`], [/^(.+)'s (\w+) fell!$/, (_m, a, b) => `¡${STAT_WORDS[b] ?? b} de ${a} ha bajado!`],
  [/^(.+)'s (Attack|Defense|Sp\. Atk|Sp\. Def|Speed|accuracy|evasiveness) (rose|fell)( sharply| drastically| harshly| severely)?!$/, (_m, a, b, c, d) => `¡${STAT_ES[b] ?? b} de ${a} ${c === 'rose' ? 'ha subido' : 'ha bajado'}${d ? (/drastically|severely/.test(d) ? ' muchísimo' : ' mucho') : ''}!`], [/^(.+)'s stats were already (.+)!$/, '¡Las estadísticas de $1 ya no pueden cambiar más!'],
  [/^What will (.+) do\?$/, '¿Qué hará $1?'], [/^You threw a (.+)!$/, '¡Has lanzado una $1!'], [/^You used a (.+)!$/, '¡Has usado $1!'],
  [/^Gotcha! (.+) was caught!$/, '¡Ya está! ¡$1 ha sido atrapado!'], [/^You defeated (.+)!$/, '¡Has derrotado a $1!'],
  [/^(.+) gained (\d+) Exp\. Points!$/, '¡$1 ha ganado $2 puntos de experiencia!'], [/^(.+) grew to Lv\. (\d+)!$/, '¡$1 ha subido al nivel $2!'], [/^(.+) grew (\d+) levels, up to Lv\. (\d+)!$/, '¡$1 ha subido $2 niveles, hasta el nivel $3!'], [/^You gave (.+) an? (.+)!$/, '¡Le has dado $2 a $1!'], [/^(.+) recovered (\d+) HP!$/, '¡$1 ha recuperado $2 PS!'], [/^It won't have any effect\.$/, 'No tendrá ningún efecto.'], [/^(.+) grew to level (\d+)!$/, '¡$1 ha subido al nivel $2!'],
  [/^(.+) learned (.+)!$/, '¡$1 ha aprendido $2!'], [/^What\? (.+) is evolving!$/, '¿Qué? ¡$1 está evolucionando!'], [/^(.+) evolved into (.+)!$/, '¡$1 ha evolucionado a $2!'],
  [/^(.+) wants to learn (.+)$/, '$1 quiere aprender $2'], [/^Forget (.+)$/, 'Olvidar $1'], [/^Don't learn (.+)$/, 'No aprender $1'], [/^Replace (.+) with…$/, 'Reemplazar $1 por…'],
  [/^(.+) was healed\.$/, '$1 ha sido curado.'], [/^(.+) was revived!$/, '¡$1 ha revivido!'], [/^(.+) is now holding (.+)\.$/, '$1 lleva ahora $2.'],
  [/^(.+)'s (.+) EVs went up!$/, '¡Los EV de $2 de $1 han subido!'],
  [/^(.+)'s moves got their PP back!$/, '¡Los movimientos de $1 han recuperado PP!'], [/^(\d+)s left!$/, '¡Quedan $1 s!'], [/^Converting Pokémon (\d+) of (\d+)…$/, 'Convirtiendo Pokémon $1 de $2…'], [/^Ring (\d+)$/, 'Anillo $1'], [/^Next band falls in (\d+)s · island radius (\d+)$/, 'La siguiente franja cae en $1 s · radio de la isla $2'],
  [/^Team (\d+)\/(\d+) fit · (\d+) Poké Balls?$/, 'Equipo $1/$2 en forma · $3 Poké Balls'], [/^The match begins in (\d+) seconds\. Everybody is picking a starter…$/, 'La partida empieza en $1 segundos. Todos están eligiendo un inicial…'],
  [/^Gym Leader (.+)$/, 'Líder de gimnasio $1'], [/^Trainer (.+)$/, 'Entrenador $1'], [/^(.+) nods: you already beat this gym\.$/, '$1 asiente: ya has vencido este gimnasio.'],
  [/^You beat (.+)! You were taken to ring (\d+)\.$/, '¡Has vencido a $1! Has sido llevado al anillo $2.'], [/^Choose (.+)$/, 'Elegir a $1'], [/^Use (.+) on…$/, 'Usar $1 en…'],
  [/^Catch rate (\d+)%$/, 'Captura $1%'],
  [/^You blacked out! You woke up at the Pokémon Center of ring (\d)\.$/, '¡Te has desmayado! Despertaste en el Centro Pokémon del anillo $1.'], [/^Practice: your Pokémon were healed\.$/, 'Práctica: tus Pokémon se han curado.'], [/^Your whole team fainted! A healthy Pokémon is waiting in your PC: take it out\.$/, '¡Todo tu equipo se ha debilitado! Tienes un Pokémon sano en el PC: sácalo.'], [/^Bag \((\d+)\/(\d+)\)$/, 'Mochila ($1/$2)'], [/^Ring (\d) falls in (.+)$/, 'El anillo $1 se hunde en $2'], [/^Ring (\d) is crumbling!$/, '¡El anillo $1 se está hundiendo!'], [/^Only the peak is left · the tournament starts in (.+)$/, 'Solo queda la cima · el torneo empieza en $1'],
  [/^You cannot carry more than (\d+) legendary Pokémon\.$/, 'No puedes llevar más de $1 Pokémon legendarios.'], [/^You can only use (\d+) items per battle\.$/, 'Solo puedes usar $1 objetos por combate.'], [/^(\d+) players?$/, '$1 jugadores'], [/^Exp (\d+)$/, 'Exp. $1'], [/^Next lv\. (\d+)$/, 'Sig. nv. $1'], [/^Lv ?(\d+)$/, 'Nv$1'], [/^Lv\. ?(\d+)$/, 'Nv. $1'], [/^Lv (\d+) · /, 'Nv $1 · '], [/^Exp (\d+)  next (\d+)$/, 'Exp $1  siguiente $2'], [/^EXP (\d+)  next (\d+)$/, 'EXP $1  siguiente $2'],
  [/^(.+) nature$/, 'Naturaleza $1'], [/^Power (\d+)$/, 'Potencia $1'], [/^Pow (\d+|—)$/, 'Pot. $1'], [/^no power$/, 'sin potencia'],
  [/^Trainer (\S+)$/, 'Entrenador $1'], [/^Team \((\d+)\/6\)$/, 'Equipo ($1/6)'], [/^Your team \((\d+)\/6\)$/, 'Tu equipo ($1/6)'], [/^BOX (\d+)$/, 'CAJA $1'],
]
const trSentence = (raw: string): string => {
  const lead = raw.match(/^\s*/)![0], trail = raw.match(/\s*$/)![0], s = raw.trim().replace(/\s+/g, ' ')
  if (!s || !/[A-Za-z]/.test(s)) return raw
  let out: string | null = DICT[s] ?? null
  if (out === null) {
    for (const [re, rep] of PATTERNS) {
      if (re.test(s)) { out = s.replace(re, rep as string); break }
    }
  }
  if (out === null) {
    // several sentences in one text: translate each one
    const parts = s.split(/(?<=[.!?…])\s+/)
    out = parts.length > 1 ? parts.map((x) => (DICT[x] ?? (PATTERNS.find(([re]) => re.test(x)) ? x.replace(PATTERNS.find(([re]) => re.test(x))![0], PATTERNS.find(([re]) => re.test(x))![1] as string) : x))).join(' ') : s
  }
  out = out.replace(/The wild ([A-Z][\w'.\-]*)/g, 'El $1 salvaje').replace(/The foe's ([A-Z][\w'.\-]*)/g, 'El $1 rival').replace(/^the foe's /, 'el rival ')
  out = out.replace(/\(neutral\)/g, '(neutra)')
  return lead + translateNames(out) + trail
}

// ---------------------------------------------------------------- the page
const original = new WeakMap<Node, string>()
const written = new WeakMap<Node, string>()
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt']
const attrOriginal = new WeakMap<Element, Record<string, string>>()
const attrWritten = new WeakMap<Element, Record<string, string>>()

function single(n: Text, v: string) {
  original.set(n, v)
  const out = lang === 'es' ? trSentence(v) : v
  written.set(n, out)
  if (out !== v) n.nodeValue = out
}
/** Text that React split into several pieces (for example "Use ", "Potion", " on…") is translated as one sentence. */
function doText(n: Text) {
  const p = n.parentNode as Element | null
  if (p && p.nodeType === 1 && p.childNodes.length >= 2) {
    const kids = Array.from(p.childNodes)
    if (kids.every((k) => k.nodeType === 3)) {
      const texts = kids as Text[]
      if (texts.every((t) => written.get(t) === t.nodeValue)) return
      const orig = texts.map((t) => (written.get(t) === t.nodeValue ? original.get(t) ?? t.nodeValue ?? '' : t.nodeValue ?? ''))
      const full = orig.join('')
      const out = lang === 'es' ? trSentence(full) : full
      texts.forEach((t, i) => original.set(t, orig[i]))
      if (out === full) texts.forEach((t, i) => { written.set(t, orig[i]); if (t.nodeValue !== orig[i]) t.nodeValue = orig[i] })
      else texts.forEach((t, i) => { const v = i === 0 ? out : ''; written.set(t, v); if (t.nodeValue !== v) t.nodeValue = v })
      return
    }
  }
  const v = n.nodeValue ?? ''
  if (written.get(n) === v) return
  single(n, v)
}
function doAttrs(el: Element) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v === null) continue
    if (attrWritten.get(el)?.[a] === v) continue
    ;(attrOriginal.get(el) ?? attrOriginal.set(el, {}).get(el)!)[a] = v
    const out = lang === 'es' ? trSentence(v) : v
    ;(attrWritten.get(el) ?? attrWritten.set(el, {}).get(el)!)[a] = out
    if (out !== v) el.setAttribute(a, out)
  }
}
function walk(root: Node) {
  if (root.nodeType === 3) { doText(root as Text); return }
  if (root.nodeType !== 1) return
  const el = root as Element
  if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'CANVAS') return
  doAttrs(el)
  for (let c = el.firstChild; c; c = c.nextSibling) walk(c)
}
function retranslateAll() {
  if (typeof document === 'undefined') return
  const redo = (root: Node) => {
    if (root.nodeType !== 1) return
    const el = root as Element
    const ao = attrOriginal.get(el)
    if (ao) for (const [a, v] of Object.entries(ao)) { el.setAttribute(a, v); attrWritten.get(el)![a] = '' }
    doAttrs(el)
    let first: Text | null = null
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) {
        const o = original.get(c)
        if (o !== undefined) { written.delete(c); c.nodeValue = o }
        if (!first) first = c as Text
      } else redo(c)
    }
    if (first) { for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) written.delete(c); doText(first) }
  }
  redo(document.body)
}
let started = false
export function startTranslator() {
  if (started || typeof document === 'undefined') return
  started = true
  void loadLiveNames()
  walk(document.body)
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target as Text)
      else if (m.type === 'attributes') doAttrs(m.target as Element)
      else m.addedNodes.forEach((n) => walk(n))
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}

/** Re-renders a component when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => lang)
}
const D = esDesc as { moves: Record<string, string>; items: Record<string, string>; abilities: Record<string, string> }
/** What a move does: the official Spanish text, or the short English description. */
export const moveDesc = (move: string): string => (lang === 'es' ? D.moves[move] : undefined) ?? Dex.moves.get(move).shortDesc ?? ''
export const itemDesc = (item: string, fallback: string): string => (lang === 'es' ? D.items[item] : undefined) ?? fallback
/** A description cut short like the games' own item texts: whole sentences up to about 100 characters (the newest games' texts run on for four lines). */
export function shortDesc(text: string, max = 100): string {
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text]
  let out = ''
  for (const p of parts) { const t = p.trim(); if (!out) out = t; else if ((out + ' ' + t).length <= max) out += ' ' + t; else break }
  return out
}
export const abilityDesc = (ability: string): string => (lang === 'es' ? D.abilities[ability] : undefined) ?? Dex.abilities.get(ability).shortDesc ?? ''
export const CATEGORY: Record<string, string> = { Physical: 'Físico', Special: 'Especial', Status: 'Estado' }
