import type { Section, Style } from './music'

// All offsets are fractions of the current eighth note, except the small
// string-to-string delay inside a strum. String 1 is the highest string.
type Finger = 'root' | 'alternate' | 1 | 2 | 3
type Pick = (string: Finger, velocity: number, offset?: number) => void
type Strum = (
  up: boolean,
  velocity: number,
  offset?: number,
  short?: boolean,
) => void
export type GuitarPart = {
  pick: Pick
  strum: Strum
  damp: (offset: number) => void
}

const folkPicking = ['root', 3, 2, 3, 1, 3, 2, 3] as const
const chorusPicking = ['root', 3, 2, 3, 'alternate', 2, 3, 2] as const

export function playPattern(
  style: Style,
  section: Section,
  slot: number,
  part: GuitarPart,
) {
  const { pick, strum, damp } = part
  if (style === 'fingerpick') {
    if (section === 'A') {
      pick(folkPicking[slot], slot === 0 || slot === 4 ? 0.73 : 0.52)
      return
    }
    // Alternate bass and melody in pinched pairs, with quick treble replies.
    pick(chorusPicking[slot], slot % 4 === 0 ? 0.68 : 0.47)
    if (slot % 2 === 0) pick(1, 0.42)
    if (slot === 1 || slot === 7) pick(slot === 1 ? 2 : 1, 0.38, 0.5)
    return
  }

  if (section === 'A') {
    if (slot !== 1 && slot !== 4) strum(slot % 2 === 1, slot % 2 ? 0.23 : 0.36)
    return
  }
  // Accent the bass on 1 and 3. Short backbeats and sixteenth-note
  // upstrokes on 2& / 4& contrast with the open A strumming pattern.
  if (slot === 0 || slot === 4) strum(false, 0.43)
  else if (slot === 2 || slot === 6) {
    strum(false, 0.34)
    damp(0.7)
  } else if (slot === 3 || slot === 7) {
    strum(false, 0.28, 0, true)
    strum(true, 0.24, 0.5)
  } else strum(true, 0.2)
}

export const fillNames = [
  '双音回应',
  '三音回落',
  '四音回旋',
  '六连拨弦',
] as const
export type FillName = (typeof fillNames)[number]

export function chooseFill(previous: FillName | null): FillName {
  const choices = fillNames.filter((name) => name !== previous)
  return choices[Math.floor(Math.random() * choices.length)]
}

export function playFill(
  name: FillName,
  half: number,
  { pick, strum }: GuitarPart,
) {
  switch (name) {
    case '双音回应':
      pick(half ? 1 : 2, half ? 0.53 : 0.61)
      break
    case '三音回落':
      pick(half ? 2 : 1, 0.58)
      if (half) pick(3, 0.47, 0.5)
      break
    case '四音回旋':
      pick(half ? 1 : 3, 0.56)
      pick(2, 0.46, 0.5)
      break
    case '六连拨弦':
      // Two groups of three occupy one beat, resolving on a treble brush.
      pick(half ? 1 : 'root', 0.57)
      pick(half ? 2 : 3, 0.47, 1 / 3)
      if (half) strum(true, 0.23, 2 / 3)
      else pick(2, 0.43, 2 / 3)
      break
  }
}

export function playTransition(
  destination: Section,
  half: number,
  { pick, strum, damp }: GuitarPart,
) {
  if (destination === 'B') {
    // Build from the bass through the chord into a rising, broad pickup.
    pick(half ? 2 : 'root', half ? 0.64 : 0.53)
    if (half) strum(false, 0.38, 0.5, true)
    else pick(3, 0.57, 0.5)
  } else if (!half) {
    pick(1, 0.63)
    pick(2, 0.51, 0.5)
  } else {
    pick(3, 0.43)
    damp(0.55)
  }
}

export function stringIndex(finger: Finger, pitches: number[]): number {
  if (finger === 'root') return 0
  if (finger !== 'alternate') return pitches.length - finger
  // Prefer a fifth above the bass. Diminished chords use their flat fifth.
  const fifth = pitches.findIndex((midi) =>
    [6, 7].includes((midi - pitches[0]) % 12),
  )
  return fifth > 0 ? fifth : 1
}

/** A one-beat pickup belongs to the departing section's fourth beat. */
export class SectionArrangement {
  section: Section
  transition: Section | null = null
  fill: FillName | null = null
  private nextStep = 0
  private pendingSection?: Section
  private fillRequested = false
  private lastFill: FillName | null = null

  constructor(initial: Section) {
    this.section = initial
  }

  queueSection(section: Section): number | null {
    // Once a pickup starts, a request for the opposite section reserves a
    // return journey. It cannot replace an already sounding pickup.
    const destination = this.transition ?? this.section
    this.pendingSection = section === destination ? undefined : section
    if (this.pendingSection) return Math.ceil((this.nextStep - 6) / 8) + 2
    return this.transition ? Math.floor((this.nextStep - 1) / 8) + 2 : null
  }

  queueFill() {
    this.fillRequested = true
  }

  advance(step: number) {
    this.nextStep = step + 1
    const slot = step % 8
    if (slot === 0) {
      this.section = this.transition ?? this.section
      this.transition = null
      this.fill = null
    }
    if (slot !== 6) return
    if (this.pendingSection) {
      this.transition = this.pendingSection
      this.pendingSection = undefined
    } else if (this.fillRequested) {
      this.fill = chooseFill(this.lastFill)
      this.lastFill = this.fill
      this.fillRequested = false
    }
  }
}
