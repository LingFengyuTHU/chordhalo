import { parseChord, type Chord } from './chords.ts'
import type { Lyric } from './lyrics'

type Cue = { line: number; mark: number; chord: Chord }

// A cue refers to one occurrence in the score, not a wheel slot. Even two
// identical chords on the same syllable have distinct playback positions.
export class FollowScore {
  readonly cues: Cue[] = []
  readonly positions: (number | undefined)[][]
  current = 0
  pending: number | null = null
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

  request(index: number, playing: boolean) {
    if (!this.cues[index] || this.pending !== null) return false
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
