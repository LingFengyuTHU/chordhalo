type Hand = 'left' | 'right'
type Action = 'fill' | 'section' | 'palm' | 'advance'
type Point = { x: number; y: number }

type Spark = Point & {
  born: number
  life: number
  vx: number
  vy: number
  gravity: number
  color: string
  radius: number
  mark: 'dot' | 'streak' | 'ring'
}

// A small Canvas adaptation of gesture-fireworks' distance-spaced trails,
// bounded particle population and gravity-driven radial bursts.
// https://github.com/LingFengyuTHU/gesture-fireworks/tree/9072bde/src/js/systems
const limit = 200
const tau = 2 * Math.PI
const gold = '#ffbc58'
const mint = '#76ffbf'
const blue = '#80dfff'

// Bake a white-hot core and a soft colored halo once per color. Every spark
// reuses one texture, including on high-DPI displays.
function glowSprite(color: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 64
  const ctx = sprite.getContext('2d')
  if (!ctx) return sprite
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, '#ffffff')
  gradient.addColorStop(0.12, '#fffff5')
  gradient.addColorStop(0.24, color + 'ef')
  gradient.addColorStop(0.48, color + '65')
  gradient.addColorStop(0.73, color + '23')
  gradient.addColorStop(1, color + '00')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  return sprite
}

export class StageParticles {
  private enabled = true
  private sparks: Spark[] = []
  private previous: Record<Hand, Point | null> = { left: null, right: null }
  private frame: number | null = null
  private readonly context: CanvasRenderingContext2D | null
  private readonly sprites = new Map<string, HTMLCanvasElement>()
  private readonly observer: ResizeObserver
  private readonly canvas: HTMLCanvasElement
  private width = 0
  private height = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.context = canvas.getContext('2d')
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
  }

  private resize() {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const pixelsWide = Math.round(width * ratio)
    const pixelsHigh = Math.round(height * ratio)
    if (
      width === this.width &&
      height === this.height &&
      pixelsWide === this.canvas.width &&
      pixelsHigh === this.canvas.height
    )
      return
    this.width = width
    this.height = height
    this.canvas.width = pixelsWide
    this.canvas.height = pixelsHigh
    this.context?.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.clear()
  }

  private onVisibility = () => {
    if (document.hidden) this.clear()
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    if (!enabled) this.clear()
  }

  trail(hand: Hand, point: Point | null) {
    if (!this.enabled || !this.context || document.hidden) return
    const last = this.previous[hand]
    if (!point) {
      this.previous[hand] = null
      return
    }
    const distance = last ? Math.hypot(point.x - last.x, point.y - last.y) : 0
    if (last && distance < 4) return
    this.previous[hand] = { ...point }
    // Reacquired hands can jump between regions. Start a new trail there.
    const from =
      last && distance < Math.min(this.width, this.height) * 0.35 ? last : point
    const count = Math.min(
      8,
      Math.max(
        1,
        Math.ceil(Math.hypot(point.x - from.x, point.y - from.y) / 6),
      ),
    )
    const born = performance.now()
    for (let i = 1; i <= count; i++) {
      this.emit({
        x: from.x + ((point.x - from.x) * i) / count,
        y: from.y + ((point.y - from.y) * i) / count,
        vx: 0,
        vy: -12,
        gravity: 0,
        born,
        life: 0.46,
        color: hand === 'left' ? mint : gold,
        radius: 3,
        mark: 'dot',
      })
    }
    this.schedule()
  }

  burst(action: Action, point: Point) {
    if (!this.enabled || !this.context || document.hidden) return
    const born = performance.now()
    const palm = action === 'palm'
    const rise = action === 'section'
    const color = palm ? mint : rise ? blue : gold
    const reach = Math.min(
      235,
      Math.max(110, Math.min(this.width, this.height) * 0.48),
    )
    const advance = action === 'advance'
    const count = advance ? 15 : palm ? 46 : 32

    // The palm opens a two-layer bloom. Fills use gold and section changes
    // use two rising blue sprays. Spread is in CSS pixels.
    for (let i = 0; i < count; i++) {
      const angle = rise
        ? -Math.PI / 2 + (i % 2 ? 1 : -1) * (0.32 + Math.random() * 0.4)
        : (tau * (i + Math.random() * 0.55)) / count
      const inner = i % 3 === 0
      const speed =
        reach *
        (0.8 + Math.random() * 0.45) *
        (inner ? 0.55 : 1) *
        (advance ? 0.48 : 1)
      this.emit({
        ...point,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: rise ? 16 : 56,
        born: born + (inner && palm ? 55 : 0),
        life: 0.65 + Math.random() * 0.28,
        color: palm && inner ? gold : color,
        radius: inner ? 2.5 : 3.1,
        mark: 'streak',
      })
    }
    this.emit({
      ...point,
      vx: 0,
      vy: 0,
      gravity: 0,
      born,
      life: 0.25,
      radius: palm ? 14 : 9,
      color,
      mark: 'dot',
    })
    if (palm) {
      this.emit({
        ...point,
        vx: 0,
        vy: 0,
        gravity: 0,
        born,
        life: 0.48,
        radius: reach * 0.44,
        color,
        mark: 'ring',
      })
    }
    this.schedule()
  }

  private emit(spark: Spark) {
    if (this.sparks.length === limit) this.sparks.shift()
    this.sparks.push(spark)
  }

  private schedule() {
    if (this.frame === null) this.frame = requestAnimationFrame(this.draw)
  }

  private draw = (time: number) => {
    this.frame = null
    const ctx = this.context
    if (!ctx) return
    ctx.clearRect(0, 0, this.width, this.height)
    ctx.globalCompositeOperation = 'lighter'
    this.sparks = this.sparks.filter((s) => time - s.born < s.life * 1000)
    for (const s of this.sparks) {
      const t = (time - s.born) / 1000
      if (t < 0) continue
      const fade = 1 - t / s.life
      const x = s.x + s.vx * t
      const y = s.y + s.vy * t + (s.gravity * t * t) / 2
      ctx.globalAlpha = fade
      if (s.mark === 'ring') {
        ctx.beginPath()
        ctx.arc(x, y, 6 + s.radius * (1 - fade * fade), 0, tau)
        ctx.strokeStyle = s.color
        ctx.lineWidth = 1.7 * fade + 0.4
        ctx.stroke()
        continue
      }
      if (s.mark === 'streak') {
        ctx.beginPath()
        ctx.lineWidth = s.radius * fade + 0.5
        ctx.lineCap = 'round'
        ctx.strokeStyle = s.color
        ctx.moveTo(x, y)
        const tail = Math.min(t, 0.075)
        ctx.lineTo(x - s.vx * tail, y - (s.vy + s.gravity * t) * tail)
        ctx.stroke()
      }
      let sprite = this.sprites.get(s.color)
      if (!sprite) {
        sprite = glowSprite(s.color)
        this.sprites.set(s.color, sprite)
      }
      const halo = s.radius * (2.3 + 2.6 * fade)
      ctx.drawImage(sprite, x - halo, y - halo, halo * 2, halo * 2)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    if (this.sparks.length) this.schedule()
  }

  clear() {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.sparks.length = 0
    this.previous.left = this.previous.right = null
    this.context?.clearRect(0, 0, this.width, this.height)
  }

  dispose() {
    this.setEnabled(false)
    this.observer.disconnect()
    document.removeEventListener('visibilitychange', this.onVisibility)
  }
}
