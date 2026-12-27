import { chordId, types, type Chord, type Quality } from './chords.ts'

const tuning = [40, 45, 50, 55, 59, 64]
const openShapes: Record<string, string> = {
  '0maj': 'x32010',
  '0maj7': 'x32000',
  '0sus4': 'x33011',
  '2maj': 'xx0232',
  '2min': 'xx0231',
  '27': 'xx0212',
  '2m7': 'xx0211',
  '2maj7': 'xx0222',
  '2sus4': 'xx0233',
  '7maj': '320003',
  '77': '320001',
  '11dim': 'x2x431',
  '0add9': 'x32033',
  '2sus2': 'xx0230',
  '9sus2': 'x02200',
}
const barreShapes: Partial<Record<Quality, [string, string]>> = {
  maj: ['022100', 'x02220'],
  min: ['022000', 'x02210'],
  '7': ['020100', 'x02020'],
  m7: ['020000', 'x02010'],
  maj7: ['021100', 'x02120'],
  sus4: ['022200', 'x02230'],
}

const inversions: Record<string, string> = {
  '7:maj:11': 'x20033', // G/B
  '2:maj:6': '200232', // D/F#
  '0:maj:4': '032010',
  '7:maj:2': 'xx0003',
  '0:maj:7': '332010',
  '5:maj:7': '3x3211',
  '9:maj:1': 'x42220',
  '9:min:7': '302210',
}
function frets(shape: string, capo = 0) {
  return Array.from(shape).flatMap((fret, i) =>
    fret === 'x' ? [] : [tuning[i] + Number(fret) + capo],
  )
}

const cache = new Map<string, number[]>()
export function guitarVoicing(chord: Chord): number[] {
  const id = chordId(chord)
  const found = cache.get(id)
  if (found) return found
  const pitches = voice(chord, id)
  cache.set(id, pitches)
  return pitches
}
function voice(chord: Chord, id: string) {
  const { root, quality, bass = root } = chord
  if (inversions[id]) return frets(inversions[id])
  if (bass === root) {
    const open = openShapes[root + quality]
    if (open) return frets(open)
    const barre = barreShapes[quality]
    if (barre) {
      const e = (root - 4 + 12) % 12
      const a = (root - 9 + 12) % 12
      return frets(barre[e <= a ? 0 : 1], Math.min(e, a))
    }
  }
  return findShape(root, quality, bass)
}

// Place the requested bass first, even for non-chord bass notes. Keep strings
// 3, 2 and 1 sounding for the arpeggiator. Search only on first use.
function findShape(root: number, quality: Quality, bass: number) {
  const tones = types[quality][1].map((i) => (root + i) % 12)
  const low = 40 + ((bass - 4 + 12) % 12)
  const choices = tuning.map((open) =>
    Array.from({ length: 13 }, (_, f) => open + f).filter((n) =>
      tones.includes(n % 12),
    ),
  )
  const notes = [low]
  let best: number[] = [],
    score = -Infinity
  function visit(
    string: number,
    min: number,
    max: number,
    effort: number,
    mask: number,
  ) {
    if (string === 6) {
      const span = Math.max(0, max - min)
      let value =
        5 * notes.length - effort - 4 * span - 18 * Math.max(0, span - 4)
      const top = notes.slice(-3).reduce((m, n) => m | (1 << n % 12), 1 << bass)
      for (let i = 0; i < tones.length; i++) {
        const bit = 1 << tones[i]
        if (mask & bit) value += i < 4 ? 400 : 80 / (i - 3)
        if (top & bit) value += i < 4 ? 32 : 5
      }
      if (value > score) {
        score = value
        best = notes.slice()
      }
      return
    }
    if (string < 3) visit(string + 1, min, max, effort + 4, mask)
    for (const n of choices[string]) {
      if (n <= notes[notes.length - 1]) continue
      const fret = n - tuning[string]
      notes.push(n)
      visit(
        string + 1,
        fret ? Math.min(min, fret) : min,
        Math.max(max, fret),
        effort + fret,
        mask | (1 << n % 12),
      )
      notes.pop()
    }
  }
  for (let i = 0; i < 3 && tuning[i] <= low; i++) {
    const fret = low - tuning[i]
    visit(i + 1, fret || 13, fret, fret, 1 << bass)
  }
  return best
}
