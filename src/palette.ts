import type { Chord } from './music'

export type Slot = { degree: number; quality: Chord['quality'] }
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
export const qualities = {
  maj: '大三',
  min: '小三',
  dim: '减三',
  '7': '属七',
  m7: '小七',
  maj7: '大七',
  sus4: '挂四',
}
const suffix = {
  maj: '',
  min: 'm',
  dim: 'dim',
  '7': '7',
  m7: 'm7',
  maj7: 'maj7',
  sus4: 'sus4',
}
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
export function chordFor(slot: Slot, key: number, mode: Mode): Chord {
  return {
    root: (key + intervals[mode][slot.degree]) % 12,
    quality: slot.quality,
  }
}
export const chordLabel = (chord: Chord) =>
  notes[chord.root] + suffix[chord.quality]
export const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
export function degreeLabel(slot: Slot) {
  const base = roman[slot.degree]
  if (slot.quality === 'min') return base.toLowerCase()
  if (slot.quality === 'm7') return base.toLowerCase() + '7'
  if (slot.quality === 'dim') return base.toLowerCase() + '°'
  return base + suffix[slot.quality]
}
export function loadPalette(): { key: number; mode: Mode; slots: Slot[] } {
  try {
    const saved = JSON.parse(
      localStorage.getItem('chordhalo.palette.v1') || 'null',
    )
    if (
      saved &&
      Number.isInteger(saved.key) &&
      saved.key >= 0 &&
      saved.key < 12 &&
      (saved.mode === 'major' || saved.mode === 'minor') &&
      Array.isArray(saved.slots) &&
      saved.slots.length >= 1 &&
      saved.slots.length <= 9 &&
      saved.slots.every(
        (s: Slot) =>
          s &&
          Number.isInteger(s.degree) &&
          s.degree >= 0 &&
          s.degree <= 6 &&
          Object.hasOwn(qualities, s.quality),
      )
    )
      return saved
  } catch {
    /* A fresh session can still be played when storage is unavailable. */
  }
  return { key: 0, mode: 'major', slots: defaultSlots('major') }
}
