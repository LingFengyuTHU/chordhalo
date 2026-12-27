import { parseChord, sameChord, type Chord } from './chords.ts'
import type { Lyric } from './lyrics'

type Cue = { line: number; mark: number; chord: Chord }

// A cue refers to one occurrence in the score, not a wheel slot. Even two
// identical chords on the same syllable have distinct playback positions.
export class FollowScore {
  readonly cues: Cue[] = []
  readonly positions: (number | undefined)[][]
  current = 0
  pending: number | null = null
  waitingForStrum = false
  constructor(lines: readonly Lyric[]) {
    this.positions = lines.map((row, line) =>
      row.chords.map(({ name }, mark) => {
        const chord = parseChord(name)
        if (!chord) return undefined
        return this.cues.push({ line, mark, chord }) - 1
      }),
    )
  }

  get available() {
    return this.cues.length > 0
  }

  firstOnLine(line: number) {
    return this.positions[line]?.find((index) => index !== undefined)
  }

  get nextIndex() {
    return this.waitingForStrum ? this.current : this.current + 1
  }

  // A wheel selection is silent. Move only on an actual stroke and only
  // through the current run of equal chords to the next distinct chord.
  matchStrum(played: Chord, reselected = false) {
    if (this.pending !== null || !this.available) return false
    let target = this.nextIndex
    if (!this.waitingForStrum) {
      const current = this.cues[this.current].chord
      if (sameChord(current, played)) {
        if (!reselected) return false
      } else {
        while (this.cues[target] && sameChord(this.cues[target].chord, current))
          target++
      }
    }
    if (!this.cues[target] || !sameChord(this.cues[target].chord, played))
      return false
    this.current = target
    this.waitingForStrum = false
    return true
  }

  request(index: number, playing: boolean, waitForStrum = false) {
    if (!this.cues[index] || this.pending !== null) return false
    this.waitingForStrum = waitForStrum
    if (playing) this.pending = index
    else this.current = index
    return true
  }

  // The transport can already have scheduled the next beat when a gesture
  // arrives. Only acknowledge the position the transport is actually playing.
  acknowledge(index: number | undefined) {
    if (index === undefined || index !== this.pending) return false
    this.current = index
    this.pending = null
    return true
  }
}
