import {
  getContext,
  getDraw,
  getTransport,
  now,
  start as unlockAudio,
} from 'tone'
import {
  SectionArrangement,
  playFill,
  playPattern,
  playTransition,
  stringIndex,
  type GuitarPart,
  type FillName,
} from './guitar-arrangement'

import { sameChord, type Chord } from './chords'
import { guitarVoicing } from './voicing'
export type { Quality, Chord } from './chords'
export { guitarVoicing } from './voicing'
export type Style = 'fingerpick' | 'strum'
export type Section = 'A' | 'B'
export type BeatState = {
  cue?: number
  beat: number
  bar: number
  chord: Chord
  section: Section
  fill: boolean
  fillName: FillName | null
  transition: Section | null
}
type StartOptions = {
  chord: Chord
  bpm: number
  style: Style
  section?: Section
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

  strum(
    pitches: number[],
    up: boolean,
    time: number,
    velocity: number,
    short = false,
    spread = 0.009,
  ) {
    const count = up || short ? 3 : pitches.length
    for (let i = 0; i < count; i++) {
      const string = up ? pitches.length - 1 - i : pitches.length - count + i
      this.pluck(
        string,
        pitches[string],
        time + i * spread,
        velocity * (1 - 0.045 * i),
      )
    }
  }
}

// Tone's worker clock timestamps every eighth note. The UI receives a beat only
// when the queued audio reaches playback, after the scheduler's lookahead.
export class Accompaniment {
  private generation = 0
  private repeatId?: number
  private master?: GainNode
  private bus?: GainNode
  private guitar?: Guitar
  private soloBus?: GainNode
  private soloGuitar?: Guitar
  private soloRequest = 0
  private prepared?: Sample[]
  private volume = 0.78
  private bpm = 80
  private style: Style = 'fingerpick'
  private arrangement = new SectionArrangement('A')
  private chord: Chord = { root: 0, quality: 'maj' }
  private pitches = guitarVoicing(this.chord)
  private pendingChord?: { chord: Chord; cue?: number }
  private soundingCue?: number
  private audibleChanges: { time: number; chord: Chord }[] = []
  private step = 0

  constructor(private onBeat: (state: BeatState) => void) {}

  // The recording tap survives transport stops and switches to manual strumming.
  private output(ctx: AudioContext) {
    if (!this.master) {
      this.master = ctx.createGain()
      this.master.connect(ctx.destination)
    }
    return this.master
  }

  async recordingAudio(microphone?: MediaStream) {
    await unlockAudio()
    const ctx = getContext().rawContext as AudioContext
    // Some devices report "running" before the first audio buffers actually
    // advance. Starting video then would shift the entire first take.
    const ready = ctx.currentTime + 0.03
    const deadline = performance.now() + 5000
    while (ctx.currentTime < ready) {
      if (performance.now() > deadline) throw new Error('音频设备尚未就绪')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const master = this.output(ctx)
    const voice = microphone && ctx.createMediaStreamSource(microphone)
    const mix = ctx.createMediaStreamDestination()
    // A silent source keeps the audio clock running before the first note
    // and between strums, even with no active instrument or microphone.
    const silence = ctx.createConstantSource()
    silence.offset.value = 0
    silence.connect(mix)
    silence.start()
    const recordingGain = ctx.createGain()
    recordingGain.gain.value = voice ? 0.7 : 1
    recordingGain.connect(mix)
    // Never route the microphone back to the speakers.
    voice?.connect(recordingGain)
    master.connect(recordingGain)
    return {
      track: mix.stream.getAudioTracks()[0],
      disconnect: () => {
        master.disconnect(recordingGain)
        voice?.disconnect()
        silence.stop()
        silence.disconnect()
        recordingGain.disconnect()
        mix.stream.getTracks().forEach((track) => track.stop())
      },
    }
  }

  async prepareAudio() {
    await unlockAudio()
    this.prepared = await loadSamples(getContext().rawContext as AudioContext)
  }

  async strumOnce(idleChord: Chord) {
    const request = ++this.soloRequest
    if (!this.prepared || getContext().state !== 'running')
      await this.prepareAudio()
    const ctx = getContext().rawContext as AudioContext
    const bank = this.prepared
    if (!bank || request !== this.soloRequest) return
    if (!this.soloGuitar) {
      this.soloBus = ctx.createGain()
      this.soloBus.gain.value = this.volume
      this.soloBus.connect(this.output(ctx))
      this.soloGuitar = new Guitar(ctx, this.soloBus, bank)
    }
    const time = getContext().immediate()
    let chord = idleChord
    if (this.repeatId !== undefined) {
      for (const change of this.audibleChanges) {
        if (change.time > time) break
        chord = change.chord
      }
    }
    this.soloGuitar.damp(time)
    this.soloGuitar.strum(guitarVoicing(chord), false, time, 0.44)
    return chord
  }

  async start({ chord, bpm, style, section = 'A' }: StartOptions) {
    this.stop()
    const session = this.generation
    this.chord = chord
    this.audibleChanges = [{ time: 0, chord }]
    this.pitches = guitarVoicing(chord)
    this.style = style
    this.arrangement = new SectionArrangement(section)
    this.setBpm(bpm)
    await unlockAudio()
    const ctx = getContext().rawContext as AudioContext
    const bank = await loadSamples(ctx)
    if (this.generation !== session) return
    this.bus = ctx.createGain()
    this.bus.gain.value = this.volume
    this.bus.connect(this.output(ctx))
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
    this.soloRequest++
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
    if (this.soloBus) {
      const time = getContext().immediate()
      const bus = this.soloBus
      this.soloGuitar?.damp(time)
      window.setTimeout(() => bus.disconnect(), 80)
      this.soloBus = undefined
      this.soloGuitar = undefined
    }
    this.pendingChord = undefined
    this.soundingCue = undefined
    this.audibleChanges = []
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
    if (this.soloBus)
      this.soloBus.gain.setTargetAtTime(
        this.volume,
        getContext().immediate(),
        0.01,
      )
  }
  queueChord(chord: Chord, cue?: number) {
    this.pendingChord = { chord, cue }
  }
  queueSection(section: Section): number | null {
    return this.arrangement.queueSection(section)
  }
  queueFill() {
    this.arrangement.queueFill()
  }

  private tick(time: number, session: number) {
    if (this.generation !== session || !this.guitar || !this.bus) return
    const slot = this.step % 8
    this.arrangement.advance(this.step)
    const { section, fill, transition } = this.arrangement
    let bassChange = false
    if (slot % 2 === 0) {
      // Start on the selected cue even if a gesture arrives during startup.
      const pending =
        this.step === 0 && this.pendingChord?.cue !== undefined
          ? undefined
          : this.pendingChord
      const next = pending?.chord
      if (next && !sameChord(this.chord, next)) {
        bassChange =
          pending?.cue !== undefined ||
          this.chord.bass !== undefined ||
          next.bass !== undefined
        this.guitar.damp(time)
        this.chord = next
        // Keep the sounding chord as well as future changes inside Tone's
        // scheduling horizon. A free strum can happen between those times.
        const audibleTime = getContext().immediate()
        while (
          this.audibleChanges.length > 1 &&
          this.audibleChanges[1].time <= audibleTime
        )
          this.audibleChanges.shift()
        this.audibleChanges.push({ time, chord: next })
        this.soloGuitar?.damp(time)
        this.pitches = guitarVoicing(next)
      }
      if (pending) {
        this.soundingCue = pending.cue
        this.pendingChord = undefined
      }
      const state = {
        // Repeat the position so a skipped draw frame cannot strand a request.
        cue: this.soundingCue,
        beat: slot / 2 + 1,
        bar: Math.floor(this.step / 8) + 1,
        chord: this.chord,
        section,
        fill: fill !== null,
        fillName: fill,
        transition,
      }
      getDraw().schedule(() => {
        if (this.generation === session) this.onBeat(state)
      }, time)
    }
    this.playGuitar(slot, time, bassChange)
    if (section === 'B') this.playRhythm(slot, time)
    this.step++
  }

  private playGuitar(slot: number, time: number, bassChange: boolean) {
    const guitar = this.guitar!
    const eighth = 30 / this.bpm
    let soundedBass = false
    const part: GuitarPart = {
      pick: (finger, velocity, offset = 0) => {
        const string =
          finger === 'alternate' && this.chord.bass !== undefined
            ? 0
            : stringIndex(finger, this.pitches)
        if (string === 0 && !offset) soundedBass = true
        guitar.pluck(
          string,
          this.pitches[string],
          time + offset * eighth,
          velocity,
        )
      },
      strum: (up, velocity, offset = 0, short = false) => {
        if (!up && !short && !offset) soundedBass = true
        guitar.strum(
          this.pitches,
          up,
          time + offset * eighth,
          velocity,
          short,
          Math.min(0.009, eighth / 16),
        )
      },
      damp: (offset) => guitar.damp(time + offset * eighth),
    }
    const { section, fill, transition } = this.arrangement
    if (transition) playTransition(transition, slot % 2, part)
    else if (fill) playFill(fill, slot % 2, part)
    else playPattern(this.style, section, slot, part)
    // A score or slash change can land on a treble-only beat or even a rest.
    if (bassChange && !soundedBass) part.pick('root', 0.58)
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
