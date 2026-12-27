import { type Chord, chordId, parseChord, suffix, types } from './chords.ts'
import type { Lyric } from './lyrics'
export { chordLabel } from './chords.ts'

// Root and bass both move with the key. Old diatonic slots need no migration.
export type Slot = Omit<Chord, 'root'> & { degree: number; alter?: 1 | -1 }
export type Palette = { key: number; mode: Mode; slots: Slot[] }
export const pageSize = 9
export type Mode = 'major' | 'minor'
export const notes = [
  'C',
  'D♭',
  'D',
  'E♭',
  'E',
  'F',
  'F♯',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
]
const intervals = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
}
const defaults: Record<Mode, Chord['quality'][]> = {
  major: ['maj', 'min', 'min', 'maj', 'maj', 'min', 'dim'],
  minor: ['min', 'dim', 'maj', 'min', 'min', 'maj', 'maj'],
}
export function defaultSlots(mode: Mode): Slot[] {
  return defaults[mode].map((quality, degree) => ({ degree, quality }))
}

export const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
export const relativeRoot = (slot: Slot, mode: Mode) =>
  intervals[mode][slot.degree] + (slot.alter ?? 0)

export function chordFor(slot: Slot, key: number, mode: Mode): Chord {
  return {
    root: (key + relativeRoot(slot, mode) + 12) % 12,
    quality: slot.quality,
    ...(slot.flat === undefined ? {} : { flat: slot.flat }),
    ...(slot.bass === undefined ? {} : { bass: (slot.bass + key) % 12 }),
    ...(slot.bassFlat === undefined ? {} : { bassFlat: slot.bassFlat }),
  }
}

export function slotFor(chord: Chord, key: number, mode: Mode): Slot {
  const { root, bass, ...rest } = chord
  const delta = (root - key + 12) % 12
  const scale = intervals[mode]
  const degree = scale.indexOf(delta)
  const alter = chord.flat === false || delta === 11 ? 1 : -1
  return {
    ...rest,
    ...(degree < 0
      ? { degree: scale.indexOf((delta - alter + 12) % 12), alter }
      : { degree }),
    ...(bass === undefined ? {} : { bass: (bass - key + 12) % 12 }),
  }
}
export function degreeLabel(slot: Slot) {
  const base =
    (slot.alter === 1 ? '♯' : slot.alter === -1 ? '♭' : '') + roman[slot.degree]
  const q = slot.quality
  if (q === 'dim' || q === 'dim7')
    return base.toLowerCase() + (q === 'dim' ? '°' : '°7')
  if (q === 'm7b5') return base.toLowerCase() + 'ø7'
  if (q.startsWith('m') && !q.startsWith('maj'))
    return base.toLowerCase() + suffix(q).slice(1)
  return base + suffix(q)
}

export function planPalette(
  song: { lines: Lyric[]; key?: string },
  current: Pick<Palette, 'key' | 'mode'>,
) {
  const hint = parseChord(song.key ?? '')
  const palette: Palette = { key: current.key, mode: current.mode, slots: [] }
  if (
    hint &&
    hint.bass === undefined &&
    ['maj', 'min'].includes(hint.quality)
  ) {
    palette.key = hint.root
    palette.mode = hint.quality === 'min' ? 'minor' : 'major'
  }
  const seen = new Set<string>()
  const unsupported = new Set<string>()
  const ordered: Chord[] = []
  for (const { chords } of song.lines)
    for (const { name } of chords) {
      if (/^N\.?C\.?$/i.test(name)) continue
      const chord = parseChord(name)
      if (!chord) {
        unsupported.add(name)
        continue
      }
      const id = chordId(chord)
      if (seen.has(id)) continue
      seen.add(id)
      palette.slots.push(slotFor(chord, palette.key, palette.mode))
      ordered.push(chord)
    }
  return { palette, chords: ordered, unsupported: [...unsupported] }
}

const isPitch = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 12
export function isPalette(value: unknown): value is Palette {
  const p = value as Palette
  return (
    !!p &&
    isPitch(p.key) &&
    (p.mode === 'major' || p.mode === 'minor') &&
    Array.isArray(p.slots) &&
    p.slots.length >= 1 &&
    p.slots.every(
      (s: Slot) =>
        s &&
        Number.isInteger(s.degree) &&
        s.degree >= 0 &&
        s.degree <= 6 &&
        (s.alter === undefined || s.alter === 1 || s.alter === -1) &&
        (s.bass === undefined || isPitch(s.bass)) &&
        (s.flat === undefined || typeof s.flat === 'boolean') &&
        (s.bassFlat === undefined || typeof s.bassFlat === 'boolean') &&
        typeof s.quality === 'string' &&
        Object.hasOwn(types, s.quality),
    )
  )
}
export function loadPalette(): Palette {
  try {
    const saved = JSON.parse(
      localStorage.getItem('chordhalo.palette.v1') || 'null',
    )
    if (isPalette(saved)) return saved
  } catch {
    /* A fresh session can still be played when storage is unavailable. */
  }
  return { key: 0, mode: 'major', slots: defaultSlots('major') }
}
