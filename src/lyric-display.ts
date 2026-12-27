import './lyric-display.css'
import type { Lyric } from './lyrics'
import type { FollowScore } from './follow'

export type LyricDisplayMode = 'single' | 'free'
type Rect = { x: number; y: number; width: number; height: number }
type Grip = 'move' | 'resize'

const storageKey = 'chordhalo.lyricFrame.v1'
const followKey = 'chordhalo.followFrame.v1'
const followRect: Rect = { x: 0.085, y: 0.405, width: 0.83, height: 0.46 }
const initialRect: Rect = { x: 0.54, y: 0.5, width: 0.43, height: 0.36 }
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

function loadRect(follow = false): Rect {
  try {
    const rect = JSON.parse(
      localStorage.getItem(follow ? followKey : storageKey) || 'null',
    )
    if (
      rect &&
      Object.keys(initialRect).every((key) => Number.isFinite(rect[key]))
    )
      return rect
  } catch {
    /* Storage can be disabled. */
  }
  return { ...(follow ? followRect : initialRect) }
}

function grip(kind: Grip, label: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'lyric-grip lyric-' + kind
  button.setAttribute('aria-label', label)
  button.title = label + '，也可用方向键'
  return button
}

// Keep each chord with its syllable across line wraps. Never interpret an
// imported lyric or chord as HTML.
export function renderLine(
  container: HTMLElement,
  line?: Lyric,
  score?: FollowScore,
  row = 0,
) {
  container.replaceChildren()
  if (!line) return
  const { text, chords } = line
  container.append(text.slice(0, chords[0]?.offset))
  for (const [i, chord] of chords.entries()) {
    const run = document.createElement('span')
    run.className = 'chord-run'
    const cue = score?.positions[row]?.[i]
    const symbol = document.createElement(cue === undefined ? 'span' : 'button')
    symbol.className = 'chord-symbol'
    symbol.textContent = chord.name
    if (score && cue !== undefined) {
      symbol.dataset.cue = String(cue)
      symbol.title = '跳到第 ' + (cue + 1) + ' 个和弦'
      if (!score.waitingForStrum && cue === score.current)
        symbol.setAttribute('aria-current', 'step')
      if (cue === score.pending) symbol.classList.add('cue-pending')
      else if (cue === score.nextIndex) symbol.classList.add('cue-next')
    }
    const words = text.slice(chord.offset, chords[i + 1]?.offset)
    run.append(symbol, words || (text ? '\u200b' : ''))
    container.append(run)
  }
}

export class LyricDisplay {
  private stage: HTMLElement
  private lines: readonly Lyric[] = []
  private index = -1
  private mode: LyricDisplayMode = 'single'
  private relative = loadRect()
  private score?: FollowScore
  private wideFrame = false
  private preceding = document.createElement('div')
  private current = document.createElement('div')
  private following = document.createElement('div')
  private content = document.createElement('div')
  private move = grip('move', '移动歌词框')
  private resize = grip('resize', '调整歌词框大小')
  private observer: ResizeObserver

  constructor(private box: HTMLElement) {
    this.stage = box.parentElement!
    this.content.className = 'lyric-content'
    this.current.className = 'lyric-current'
    this.preceding.className = 'lyric-context lyric-before'
    this.following.className = 'lyric-context lyric-after'
    this.content.append(this.preceding, this.current, this.following)
    this.attachGrip(this.move, 'move')
    this.attachGrip(this.resize, 'resize')
    this.observer = new ResizeObserver(() => {
      if (this.mode === 'free' && !this.box.hidden) this.layout()
    })
    this.observer.observe(this.stage)
  }

  render(
    lines: readonly Lyric[],
    activeIndex: number,
    mode: LyricDisplayMode,
    score?: FollowScore,
    wideFrame = false,
  ) {
    if (
      !score &&
      !this.score &&
      this.lines === lines &&
      this.index === activeIndex &&
      this.mode === mode
    )
      return
    if (this.wideFrame !== wideFrame) this.relative = loadRect(wideFrame)
    this.wideFrame = wideFrame
    this.score = score
    this.lines = lines
    this.index = activeIndex
    this.mode = mode
    this.box.dataset.lyricMode = mode
    const line = lines[activeIndex]
    this.box.hidden = !line?.text && !line?.chords.length
    if (mode === 'single') {
      this.box.style.removeProperty('left')
      this.box.style.removeProperty('top')
      this.box.style.removeProperty('width')
      this.box.style.removeProperty('height')
      renderLine(this.box, line, score, activeIndex)
    } else if (!this.box.hidden) {
      if (this.content.parentElement !== this.box)
        this.box.replaceChildren(this.content, this.move, this.resize)
      renderLine(this.current, line, score, activeIndex)
      this.layout()
    }
  }

  private bounds() {
    const rail = this.stage.querySelector<HTMLElement>('#lyric-rail')
    const width =
      this.stage.clientWidth - (rail && !rail.hidden ? rail.offsetWidth : 0)
    const height = this.stage.clientHeight
    const margin = Math.min(8, width / 8, height / 8)
    return { width, height, margin }
  }

  updateBounds() {
    if (this.mode === 'free' && !this.box.hidden) this.layout()
  }

  private constrain(rect: Rect): Rect {
    const { width, height, margin } = this.bounds()
    const w = clamp(rect.width, Math.min(width * 0.72, 156), width - margin * 2)
    const h = clamp(
      rect.height,
      Math.min(height * 0.65, 92),
      height - margin * 2,
    )
    return {
      x: clamp(rect.x, margin, width - margin - w),
      y: clamp(rect.y, margin, height - margin - h),
      width: w,
      height: h,
    }
  }

  private pixels(): Rect {
    const { width, height } = this.bounds()
    return this.constrain({
      x: width * this.relative.x,
      y: height * this.relative.y,
      width: width * this.relative.width,
      height: height * this.relative.height,
    })
  }

  private layout() {
    const rect = this.pixels()
    Object.assign(this.box.style, {
      left: rect.x + 'px',
      top: rect.y + 'px',
      width: rect.width + 'px',
      height: rect.height + 'px',
    })
    this.fitText()
  }

  private fitText() {
    this.current.style.fontSize = ''
    // Long wrapped lines take priority over the surrounding context.
    let size = parseFloat(getComputedStyle(this.current).fontSize)
    while (this.current.scrollHeight > this.content.clientHeight && size > 12) {
      size -= 1
      this.current.style.fontSize = size + 'px'
    }
    this.fillContext(this.preceding, -1)
    this.fillContext(this.following, 1)
  }

  private fillContext(container: HTMLElement, direction: -1 | 1) {
    container.replaceChildren()
    const maxHeight = container.clientHeight
    if (maxHeight < 14) return
    let used = 0
    for (
      let i = this.index + direction;
      i >= 0 && i < this.lines.length;
      i += direction
    ) {
      const entry = this.lines[i]
      if (!entry.text && !entry.chords.length) continue
      const line = document.createElement('div')
      renderLine(line, entry, this.score, i)
      if (direction === -1) container.prepend(line)
      else container.append(line)
      used += line.getBoundingClientRect().height
      if (used > maxHeight + 0.5) {
        line.remove()
        break
      }
    }
  }

  private adjust(original: Rect, kind: Grip, dx: number, dy: number) {
    const { width, height, margin } = this.bounds()
    const next =
      kind === 'move'
        ? { ...original, x: original.x + dx, y: original.y + dy }
        : {
            ...original,
            width: Math.min(original.width + dx, width - original.x - margin),
            height: Math.min(
              original.height + dy,
              height - original.y - margin,
            ),
          }
    const rect = this.constrain(next)
    this.relative = {
      x: rect.x / width,
      y: rect.y / height,
      width: rect.width / width,
      height: rect.height / height,
    }
    if (kind === 'move') {
      this.box.style.left = rect.x + 'px'
      this.box.style.top = rect.y + 'px'
    } else this.layout()
  }

  private save() {
    try {
      localStorage.setItem(
        this.wideFrame ? followKey : storageKey,
        JSON.stringify(this.relative),
      )
    } catch {
      /* optional */
    }
  }

  private attachGrip(button: HTMLButtonElement, kind: Grip) {
    let drag: { id: number; x: number; y: number; rect: Rect } | null = null
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        rect: this.pixels(),
      }
      button.setPointerCapture(event.pointerId)
      event.preventDefault()
    })
    button.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId || !drag) return
      this.adjust(
        drag.rect,
        kind,
        event.clientX - drag.x,
        event.clientY - drag.y,
      )
    })
    button.addEventListener('lostpointercapture', () => {
      drag = null
      this.save()
    })
    button.addEventListener('keydown', (event) => {
      const directions: Record<string, number[]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      }
      const delta = directions[event.key]
      if (!delta) return
      event.preventDefault()
      event.stopPropagation()
      const step = event.shiftKey ? 20 : 6
      this.adjust(this.pixels(), kind, delta[0] * step, delta[1] * step)
      this.save()
    })
  }
}
