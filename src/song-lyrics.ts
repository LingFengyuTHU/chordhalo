import { parseLyrics } from './lyrics'
import { LyricDisplay } from './lyric-display'
import { FollowScore } from './follow'
import type { Chord } from './chords'

export type PerformanceMode = 'auto' | 'manual'
type Scroll = 'auto' | 'hand' | 'timed'
export type LyricOptions = {
  follow?: boolean
  manualFollow?: boolean
  showChords?: boolean
  layout: 'single' | 'free'
  scroll: Scroll
  rate: number
}
type Direction = -1 | 1

export class SongLyrics {
  private song = parseLyrics('')
  score = new FollowScore(this.song.lines)
  private preferFollow = false
  private preferManualFollow = true
  get following() {
    return this.preferFollow && this.mode === 'auto' && this.score.available
  }
  get manualFollowing() {
    return (
      this.preferManualFollow && this.mode === 'manual' && this.score.available
    )
  }
  get tracking() {
    return this.following || this.manualFollowing
  }
  get lines() {
    return this.song.lines
  }
  get line() {
    return this.index
  }
  private index = 0
  private mode: PerformanceMode = 'auto'
  private transportStart: number | null = null
  private scrolling = false
  private timer = 0
  private lastTick = 0
  private fraction = 0
  private linesPerMinute = 15
  private readonly display = new LyricDisplay(
    document.getElementById('lyrics-line')!,
  )
  private readonly tools = document.getElementById('lyric-tools')!
  private readonly rail = document.getElementById('lyric-rail')!
  private readonly layout =
    document.querySelector<HTMLSelectElement>('#lyric-layout')!
  private readonly scroll =
    document.querySelector<HTMLSelectElement>('#lyric-scroll')!
  private readonly rate =
    document.querySelector<HTMLInputElement>('#lyric-rate')!
  private readonly toggle = document.getElementById('scroll-toggle')!
  private hover: Direction | null = null
  private hoverSince = 0
  private fired: Direction | null = null
  private source = ''

  constructor() {
    this.layout.onchange = () => this.render()
    this.scroll.onchange = () => {
      this.fraction = 0
      this.sync()
    }
    this.rate.oninput = () => {
      if (this.timer) this.tick()
      this.linesPerMinute = Number(this.rate.value)
      document.getElementById('lyric-rate-value')!.textContent =
        this.rate.value + ' 行/分'
    }
    this.toggle.onclick = () => {
      if (!this.scrolling && this.index >= this.song.lines.length - 1) {
        this.index = 0
        this.fraction = 0
      }
      this.scrolling = !this.scrolling
      this.sync()
    }
    this.rail
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((button) => {
        button.onclick = () =>
          this.move(Number(button.dataset.line) as Direction)
      })
  }

  private get strategy(): Scroll {
    return this.mode === 'manual' ? 'auto' : (this.scroll.value as Scroll)
  }
  private render() {
    this.display.render(
      this.song.lines,
      this.index,
      this.layout.value === 'free' ? 'free' : 'single',
      this.tracking ? this.score : undefined,
      this.following,
    )
  }
  private sync() {
    clearInterval(this.timer)
    this.timer = 0
    this.tools.hidden = this.song.lines.length === 0
    const hideRail =
      this.tools.hidden || this.following || this.strategy !== 'hand'
    const boundsChanged = hideRail !== this.rail.hidden
    this.rail.hidden = hideRail
    this.rail.parentElement!.classList.toggle(
      'with-lyric-rail',
      !this.rail.hidden,
    )
    this.clearPoint()
    document.getElementById('scroll-select-wrap')!.hidden =
      this.mode === 'manual' || this.following
    document.getElementById('speed-wrap')!.hidden =
      this.tracking || this.strategy !== 'auto'
    this.toggle.hidden = this.mode !== 'manual' || this.manualFollowing
    this.toggle.textContent = this.scrolling
      ? '暂停滚词'
      : this.index > 0 && this.index < this.song.lines.length - 1
        ? '继续滚词'
        : '开始滚词'
    this.toggle.setAttribute('aria-pressed', String(this.scrolling))
    const playing =
      this.mode === 'manual' ? this.scrolling : this.transportStart !== null
    if (
      !this.tracking &&
      !this.tools.hidden &&
      playing &&
      this.strategy !== 'hand'
    ) {
      this.lastTick = performance.now()
      this.timer = window.setInterval(() => this.tick(), 100)
      this.tick()
    }
    if (this.strategy !== 'timed' && this.index < 0) this.index = 0
    this.render()
    if (boundsChanged) this.display.updateBounds()
  }

  private tick() {
    const now = performance.now()
    const previous = this.index
    if (this.strategy === 'timed' && this.transportStart !== null) {
      const seconds = (now - this.transportStart) / 1000
      let lo = 0,
        hi = this.song.lines.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (this.song.lines[mid].time <= seconds) lo = mid + 1
        else hi = mid
      }
      this.index = lo - 1
    } else {
      this.fraction += ((now - this.lastTick) * this.linesPerMinute) / 60000
      const steps = Math.floor(this.fraction)
      this.fraction -= steps
      this.index = Math.min(
        this.song.lines.length - 1,
        Math.max(0, this.index) + steps,
      )
      if (this.scrolling && this.index === this.song.lines.length - 1) {
        this.scrolling = false
        this.sync()
        return
      }
    }
    this.lastTick = now
    if (this.index !== previous) this.render()
  }

  settings(): LyricOptions {
    return {
      follow: this.preferFollow,
      manualFollow: this.preferManualFollow,
      showChords:
        document.querySelector<HTMLInputElement>('#show-chords')!.checked,
      layout: this.layout.value === 'single' ? 'single' : 'free',
      scroll: this.scroll.value as Scroll,
      rate: this.linesPerMinute,
    }
  }
  setText(text: string, options?: LyricOptions) {
    if (!options && text === this.source) return
    this.source = text
    this.song = parseLyrics(text)
    this.score = new FollowScore(this.song.lines)
    this.preferFollow = !!options?.follow && this.score.available
    this.preferManualFollow = options?.manualFollow ?? true
    this.score.waitingForStrum = this.manualFollowing
    document.querySelector<HTMLInputElement>('#show-chords')!.checked =
      options?.showChords !== false
    this.scrolling = false
    this.index = 0
    if (this.tracking) this.index = this.score.cues[0].line
    this.fraction = 0
    const lrc = document.querySelector<HTMLOptionElement>('#lrc-option')!
    lrc.disabled = lrc.hidden = !this.song.timed
    if (this.scroll.value !== 'hand')
      this.scroll.value = this.song.timed ? 'timed' : 'auto'
    if (options) {
      this.layout.value = options.layout
      this.scroll.value =
        options.scroll === 'timed' && !this.song.timed ? 'auto' : options.scroll
      this.linesPerMinute = options.rate
      this.rate.value = String(options.rate)
      document.getElementById('lyric-rate-value')!.textContent =
        options.rate + ' 行/分'
    }
    this.sync()
  }
  setMode(mode: PerformanceMode) {
    this.mode = mode
    this.score.waitingForStrum = false
    if (this.manualFollowing) this.alignManual(this.index)
    if (this.following) this.index = this.score.cues[this.score.current].line
    this.transportStart = null
    this.scrolling = false
    this.fraction = 0
    this.sync()
  }
  setTransport(start: number | null) {
    this.transportStart = start
    if (!this.following && start !== null && this.strategy !== 'hand')
      this.index = 0
    this.fraction = 0
    this.sync()
  }
  setFollowing(enabled: boolean) {
    this.preferFollow = enabled && this.score.available
    this.score.pending = null
    if (this.following) this.index = this.score.cues[this.score.current].line
    this.sync()
  }
  setManualFollowing(enabled: boolean) {
    this.preferManualFollow = enabled
    this.scrolling = false
    this.fraction = 0
    this.score.waitingForStrum = false
    if (this.manualFollowing) this.alignManual(this.index)
    this.sync()
  }
  // A line without marks keeps the sounding chord. Resume matching at the
  // first playable mark after it, including when switching from timed scroll.
  private alignManual(line: number) {
    const { cues, current } = this.score
    const next =
      cues[current]?.line === line
        ? current
        : cues.findIndex((c) => c.line >= line)
    this.score.current = next < 0 ? this.score.cues.length - 1 : next
    this.score.waitingForStrum = next >= 0
  }
  strummed(chord: Chord, reselected: boolean) {
    if (!this.manualFollowing || !this.score.matchStrum(chord, reselected))
      return false
    this.showPosition()
    return true
  }
  showPosition(line = this.score.cues[this.score.current].line) {
    if (!this.tracking) return
    if (
      this.manualFollowing &&
      line !== this.score.cues[this.score.current].line
    )
      this.alignManual(line)
    this.index = line
    this.render()
  }
  move(direction: Direction): boolean {
    if (!this.song.lines.length || this.strategy === 'timed') return false
    this.index = Math.max(
      0,
      Math.min(this.song.lines.length - 1, this.index + direction),
    )
    this.fraction = 0
    this.lastTick = performance.now()
    this.render()
    return true
  }
  clearPoint() {
    this.hover = this.fired = null
    delete this.rail.dataset.hover
  }
  // The visible strip owns the entire gesture while the fingertip is inside.
  point(client: { x: number; y: number } | null, pointing: boolean): boolean {
    if (this.rail.hidden) return false
    if (!client) {
      this.hover = null
      delete this.rail.dataset.hover
      return false
    }
    const r = this.rail.getBoundingClientRect()
    if (
      client.x < r.left ||
      client.x > r.right ||
      client.y < r.top ||
      client.y > r.bottom
    ) {
      this.clearPoint()
      return false
    }
    if (!pointing) {
      this.hover = null
      delete this.rail.dataset.hover
      return true
    }
    const direction = client.y < r.top + r.height / 2 ? -1 : 1
    this.rail.dataset.hover = String(direction)
    const now = performance.now()
    if (direction !== this.hover) {
      this.hover = direction
      this.hoverSince = now
    } else if (direction !== this.fired && now - this.hoverSince >= 180) {
      this.move(direction)
      this.fired = direction
    }
    return true
  }
}
