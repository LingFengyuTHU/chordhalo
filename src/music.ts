import {
  getContext,
  getDraw,
  getTransport,
  now,
  start as unlockAudio,
} from 'tone'

export type Quality = 'maj' | 'min' | 'dim' | '7' | 'm7' | 'maj7' | 'sus4'
export type Chord = { root: number; quality: Quality }
export type Style = 'fingerpick' | 'strum'
export type Section = 'A' | 'B'
export type BeatState = {
  beat: number
  bar: number
  chord: Chord
  section: Section
  fill: boolean
}
type StartOptions = {
  chord: Chord
  bpm: number
  style: Style
  section?: Section
}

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
}
const barreShapes: Record<Exclude<Quality, 'dim'>, [string, string]> = {
  maj: ['022100', 'x02220'],
  min: ['022000', 'x02210'],
  '7': ['020100', 'x02020'],
  m7: ['020000', 'x02010'],
  maj7: ['021100', 'x02120'],
  sus4: ['022200', 'x02230'],
}

// Start on the root, with one playable pitch per sounding guitar string.
export function guitarVoicing(chord: Chord): number[] {
  const root = ((chord.root % 12) + 12) % 12
  const eFret = (root - 4 + 12) % 12
  const aFret = (root - 9 + 12) % 12
  const openShape = openShapes[root + chord.quality]
  // Diminished shapes also voice strings 3, 2 and 1 for the picking pattern.
  const shape =
    openShape ??
    (chord.quality === 'dim'
      ? 'xx0131'
      : barreShapes[chord.quality][eFret <= aFret ? 0 : 1])
  const movableFret =
    chord.quality === 'dim' ? (root - 2 + 12) % 12 : Math.min(eFret, aFret)
  const capo = openShape ? 0 : movableFret
  return Array.from(shape).flatMap((fret, i) =>
    fret === 'x' ? [] : [tuning[i] + Number(fret) + capo],
  )
}

const samples = [
  ['E2', 40],
  ['G2', 43],
  ['B2', 47],
  ['D3', 50],
  ['G3', 55],
  ['B3', 59],
  ['D4', 62],
  ['G4', 67],
  ['B4', 71],
] as const

// Eight eighth notes in 4/4. Zero means the bass root, 1 is the high E string.
const folkPicking = [0, 3, 2, 3, 1, 3, 2, 3] as const
type Sample = { midi: number; buffer: AudioBuffer; offset: number }
let sampleCache: Promise<Sample[]> | undefined

function loadSamples(ctx: AudioContext) {
  sampleCache ??= Promise.all(
    samples.map(async ([name, midi]) => {
      const response = await fetch(
        import.meta.env.BASE_URL + 'audio/' + name + '.mp3',
      )
      if (!response.ok) throw new Error('木吉他音源加载失败，请重新开始')
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      // Decoder padding varies by browser. Keep a short lead-in to preserve the pick attack.
      const pcm = buffer.getChannelData(0)
      const onset = pcm
        .subarray(0, Math.floor(buffer.sampleRate * 0.12))
        .findIndex((x) => Math.abs(x) > 0.002)
      return {
        midi,
        buffer,
        offset: Math.max(0, onset / buffer.sampleRate - 0.003),
      }
    }),
  ).catch((error) => {
    sampleCache = undefined
    throw error
  })
  return sampleCache
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode }
class Guitar {
  private voices = new Map<number, Voice>()
  constructor(
    private ctx: AudioContext,
    private output: GainNode,
    private bank: Sample[],
  ) {}

  damp(time: number) {
    for (const string of this.voices.keys()) this.muteString(string, time)
  }

  private muteString(string: number, time: number) {
    const voice = this.voices.get(string)
    if (!voice) return
    voice.gain.gain.setTargetAtTime(0, time, 0.012)
    voice.source.stop(time + 0.07)
    this.voices.delete(string)
  }

  pluck(string: number, midi: number, time: number, velocity: number) {
    this.muteString(string, time)
    const sample = this.bank.reduce((a, b) =>
      Math.abs(a.midi - midi) <= Math.abs(b.midi - midi) ? a : b,
    )
    const source = this.ctx.createBufferSource()
    source.buffer = sample.buffer
    source.playbackRate.value = 2 ** ((midi - sample.midi) / 12)
    const gain = this.ctx.createGain()
    gain.gain.value = velocity
    source.connect(gain).connect(this.output)
    const voice = { source, gain }
    this.voices.set(string, voice)
    source.onended = () => {
      if (this.voices.get(string) === voice) this.voices.delete(string)
      source.disconnect()
      gain.disconnect()
    }
    source.start(time, sample.offset)
  }
}

// Tone's worker clock timestamps every eighth note. The UI receives a beat only
// when the queued audio reaches playback, after the scheduler's lookahead.
export class Accompaniment {
  private generation = 0
  private repeatId?: number
  private bus?: GainNode
  private guitar?: Guitar
  private volume = 0.78
  private bpm = 80
  private style: Style = 'fingerpick'
  private section: Section = 'A'
  private chord: Chord = { root: 0, quality: 'maj' }
  private pitches = guitarVoicing(this.chord)
  private pendingChord?: Chord
  private pendingSection?: Section
  private pendingFill = false
  private fill = false
  private step = 0

  constructor(private onBeat: (state: BeatState) => void) {}

  async start({ chord, bpm, style, section = 'A' }: StartOptions) {
    this.stop()
    const session = this.generation
    this.chord = chord
    this.pitches = guitarVoicing(chord)
    this.style = style
    this.section = section
    this.setBpm(bpm)
    await unlockAudio()
    const ctx = getContext().rawContext as AudioContext
    const bank = await loadSamples(ctx)
    if (this.generation !== session) return
    this.bus = ctx.createGain()
    this.bus.gain.value = this.volume
    this.bus.connect(ctx.destination)
    this.guitar = new Guitar(ctx, this.bus, bank)
    const transport = getTransport()
    transport.bpm.value = this.bpm
    this.repeatId = transport.scheduleRepeat(
      (time) => this.tick(time, session),
      '8n',
    )
    transport.start(now(), 0)
  }

  stop() {
    this.generation++
    if (this.repeatId !== undefined) {
      const transport = getTransport()
      transport.stop(getContext().immediate())
      transport.clear(this.repeatId)
      this.repeatId = undefined
    }
    if (this.bus) {
      const time = getContext().immediate()
      const bus = this.bus
      bus.gain.cancelScheduledValues(time)
      bus.gain.setTargetAtTime(0, time, 0.006)
      this.guitar?.damp(time)
      window.setTimeout(() => bus.disconnect(), 60)
      this.bus = undefined
      this.guitar = undefined
    }
    this.pendingChord = undefined
    this.pendingSection = undefined
    this.pendingFill = false
    this.fill = false
    this.step = 0
  }

  setBpm(bpm: number) {
    this.bpm = Math.min(300, Math.max(20, bpm))
    if (this.repeatId !== undefined) getTransport().bpm.value = this.bpm
  }
  setStyle(style: Style) {
    this.style = style
  }
  setVolume(value: number) {
    this.volume = Math.min(1, Math.max(0, value))
    if (this.bus)
      this.bus.gain.setTargetAtTime(this.volume, getContext().immediate(), 0.01)
  }
  queueChord(chord: Chord) {
    this.pendingChord = chord
  }
  queueSection(section: Section) {
    this.pendingSection = section
  }
  queueFill() {
    this.pendingFill = true
  }

  private tick(time: number, session: number) {
    if (this.generation !== session || !this.guitar || !this.bus) return
    const slot = this.step % 8
    if (slot === 0) {
      this.section = this.pendingSection ?? this.section
      this.pendingSection = undefined
      this.fill = false
    }
    if (slot % 2 === 0) {
      const next = this.pendingChord
      if (
        next &&
        (this.chord.root !== next.root || this.chord.quality !== next.quality)
      ) {
        this.guitar.damp(time)
        this.chord = next
        this.pitches = guitarVoicing(next)
      }
      this.pendingChord = undefined
      if (slot === 6 && this.pendingFill) {
        this.fill = true
        this.pendingFill = false
      }
      const state = {
        beat: slot / 2 + 1,
        bar: Math.floor(this.step / 8) + 1,
        chord: this.chord,
        section: this.section,
        fill: this.fill,
      }
      getDraw().schedule(() => {
        if (this.generation === session) this.onBeat(state)
      }, time)
    }
    this.playGuitar(slot, time)
    if (this.section === 'B') this.playRhythm(slot, time)
    this.step++
  }

  private playGuitar(slot: number, time: number) {
    const pitches = this.pitches
    const top = pitches.length - 1
    const pick = (index: number, at: number, velocity: number) =>
      this.guitar!.pluck(index, pitches[index], at, velocity)
    if (this.fill) {
      const finger = slot === 6 ? top - 2 : top
      pick(finger, time, 0.61)
      pick(slot === 6 ? top - 1 : top - 2, time + 15 / this.bpm, 0.47)
      return
    }
    if (this.style === 'fingerpick') {
      const string = folkPicking[slot]
      const index = string === 0 ? 0 : pitches.length - string
      pick(index, time, slot === 0 || slot === 4 ? 0.73 : 0.52)
      return
    }
    // Down, down-up, up, down-up. Upstrokes catch the treble strings.
    if (slot === 1 || slot === 4) return
    const up = slot % 2 === 1
    const count = up ? 3 : pitches.length
    for (let i = 0; i < count; i++) {
      pick(up ? top - i : i, time + i * 0.009, up ? 0.22 : 0.37 - i * 0.018)
    }
  }

  private playRhythm(slot: number, time: number) {
    if (slot % 2) return
    const ctx = getContext().rawContext as AudioContext
    const bassBeat = slot === 0 || slot === 4
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const duration = bassBeat ? Math.min(0.36, 45 / this.bpm) : 0.065
    osc.type = bassBeat ? 'triangle' : 'sine'
    // A soft bass on 1 and 3 and a high, woody rim click on 2 and 4.
    osc.frequency.setValueAtTime(
      bassBeat ? 440 * 2 ** ((this.pitches[0] - 12 - 69) / 12) : 840,
      time,
    )
    if (!bassBeat)
      osc.frequency.exponentialRampToValueAtTime(370, time + duration)
    gain.gain.setValueAtTime(0.0001, time)
    gain.gain.exponentialRampToValueAtTime(bassBeat ? 0.16 : 0.13, time + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration)
    osc.connect(gain).connect(this.bus!)
    osc.onended = () => {
      osc.disconnect()
      gain.disconnect()
    }
    osc.start(time)
    osc.stop(time + duration)
  }
}
