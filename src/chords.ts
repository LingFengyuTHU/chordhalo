/** Pitch classes are C=0 … B=11. Intervals are listed in order of importance
 * when a six-string voicing cannot include the entire chord. */
export const types = {
  maj: ['大三', [0, 4, 7]],
  min: ['小三', [0, 3, 7]],
  '7': ['属七', [0, 4, 10, 7]],
  m7: ['小七', [0, 3, 10, 7]],
  maj7: ['大七', [0, 4, 11, 7]],
  sus2: ['挂二', [0, 2, 7]],
  sus4: ['挂四', [0, 5, 7]],
  add9: ['加九', [0, 4, 2, 7]],
  madd9: ['小加九', [0, 3, 2, 7]],
  add11: ['加十一', [0, 4, 5, 7]],
  madd11: ['小加十一', [0, 3, 5, 7]],
  '5': ['强力', [0, 7]],
  dim: ['减三', [0, 3, 6]],
  dim7: ['减七', [0, 3, 6, 9]],
  m7b5: ['半减七', [0, 3, 6, 10]],
  aug: ['增三', [0, 4, 8]],
  mMaj7: ['小大七', [0, 3, 11, 7]],
  '6': ['大六', [0, 4, 9, 7]],
  m6: ['小六', [0, 3, 9, 7]],
  '6/9': ['六九', [0, 4, 9, 2, 7]],
  'm6/9': ['小六九', [0, 3, 9, 2, 7]],
  '7sus2': ['属七挂二', [0, 2, 10, 7]],
  '7sus4': ['属七挂四', [0, 5, 10, 7]],
  '9sus4': ['属九挂四', [0, 5, 10, 2, 7]],
  '9': ['属九', [0, 4, 10, 2, 7]],
  m9: ['小九', [0, 3, 10, 2, 7]],
  maj9: ['大九', [0, 4, 11, 2, 7]],
  '11': ['属十一', [0, 5, 10, 4, 2, 7]],
  m11: ['小十一', [0, 3, 10, 5, 2, 7]],
  maj11: ['大十一', [0, 4, 11, 5, 2, 7]],
  '13': ['属十三', [0, 4, 10, 9, 2, 7, 5]],
  m13: ['小十三', [0, 3, 10, 9, 2, 7, 5]],
  maj13: ['大十三', [0, 4, 11, 9, 2, 7, 5]],
  '7b5': ['属七降五', [0, 4, 10, 6]],
  '7#5': ['属七升五', [0, 4, 10, 8]],
  '7b9': ['属七降九', [0, 4, 10, 1, 7]],
  '7#9': ['属七升九', [0, 4, 10, 3, 7]],
  '7#11': ['属七升十一', [0, 4, 10, 6, 7]],
  '7b13': ['属七降十三', [0, 4, 10, 8, 7]],
  'maj7#11': ['大七升十一', [0, 4, 11, 6, 7]],
  'maj7#5': ['大七升五', [0, 4, 11, 8]],
} as const

export type Quality = keyof typeof types
export type Chord = {
  root: number
  quality: Quality
  bass?: number
  flat?: boolean
  bassFlat?: boolean
}

const sharps = 'C C# D D# E F F# G G# A A# B'.split(' ')
const flats = 'C Db D Eb E F Gb G Ab A Bb B'.split(' ')
export const pitchName = (pitch: number, flat = pitch !== 6) =>
  (flat ? flats : sharps)[pitch]
export const suffix = (q: Quality) => (q === 'maj' ? '' : q === 'min' ? 'm' : q)
export const chordLabel = (c: Chord) =>
  pitchName(c.root, c.flat) +
  suffix(c.quality) +
  (c.bass === undefined ? '' : '/' + pitchName(c.bass, c.bassFlat))

const aliases = new Map<string, Quality>([
  ['', 'maj'],
  ['M', 'maj'],
  ['m', 'min'],
  ['-', 'min'],
  ['+', 'aug'],
  ['°', 'dim'],
  ['°7', 'dim7'],
  ['ø', 'm7b5'],
  ['ø7', 'm7b5'],
  ['sus', 'sus4'],
  ['7sus', '7sus4'],
  ['sus7', '7sus4'],
  ['sus47', '7sus4'],
  ['Min', 'min'],
  ['add2', 'add9'],
  ['madd2', 'madd9'],
  ['add4', 'add11'],
  ['69', '6/9'],
  ['m69', 'm6/9'],
  ['aug7', '7#5'],
  ['+7', '7#5'],
  ['mM7', 'mMaj7'],
  ['mmaj7', 'mMaj7'],
  ['m7-5', 'm7b5'],
  ['7-5', '7b5'],
  ['7+5', '7#5'],
])
const natural: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
}
function pitch(name: string) {
  return (
    (natural[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0) + 12) %
    12
  )
}
export function parseChord(name: string): Chord | undefined {
  const normalized = name.trim().replaceAll('♯', '#').replaceAll('♭', 'b')
  const root = normalized.match(/^[A-G][#b]?/)?.[0]
  if (!root) return
  // Only a note name after the final slash indicates a bass, e.g. C6/9/E.
  const bass = normalized.match(/\/([A-G][#b]?)$/)?.[1]
  const raw = normalized.slice(root.length, bass ? -bass.length - 1 : undefined)
  const q = raw
    .replace(/\(([^()]+)\)$/, '$1')
    .replace(/^(?:Δ|△)$/, 'maj7')
    .replace(/^(?:Δ|△|Maj|M(?=\d))/, 'maj')
    .replace(/^(?:Min|min|-)(?=.)/, 'm')
  const quality =
    aliases.get(q) ?? (Object.hasOwn(types, q) ? (q as Quality) : undefined)
  if (!quality) return
  const result: Chord = { root: pitch(root), quality }
  if (root.length > 1) result.flat = root[1] === 'b'
  if (bass) {
    result.bass = pitch(bass)
    if (bass.length > 1) result.bassFlat = bass[1] === 'b'
  }
  return result
}

export const chordId = (c: Chord) =>
  [c.root, c.quality, c.bass ?? c.root].join(':')
export const sameChord = (a: Chord, b: Chord) =>
  a.root === b.root &&
  a.quality === b.quality &&
  (a.bass ?? a.root) === (b.bass ?? b.root)
