type Hand = 'left' | 'right'
type Action = 'fill' | 'section' | 'strum'
type Point = { x: number; y: number }

type Spark = Point & {
  born: number
  life: number
  vx: number
  vy: number
  gravity: number
  color: string
  radius: number
  mark: 'dot' | 'streak' | 'string'
}

// A small Canvas adaptation of gesture-fireworks' distance-spaced trails,
// bounded particle population and gravity-driven radial bursts.
// https://github.com/LingFengyuTHU/gesture-fireworks/tree/9072bde/src/js/systems
const limit = 144
const tau = 2 * Math.PI
const gold = '#ffdb90'
const mint = '#b4f3ca'
const blue = '#bae8ff'

export class StageParticles {
  private enabled = true
  private sparks: Spark[] = []
  private previous: Record<Hand, Point | null> = { left: null, right: null }
  private frame: number | null = null
  private readonly context: CanvasRenderingContext2D | null
  private readonly observer: ResizeObserver
  private width = 0
  private height = 0

  constructor(private canvas: HTMLCanvasElement) {
    this.context = canvas.getContext('2d')
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.resize()
  }

  private resize() {
    this.width = this.canvas.clientWidth
    this.height = this.canvas.clientHeight
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    this.canvas.width = Math.round(this.width * ratio)
    this.canvas.height = Math.round(this.height * ratio)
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
        vy: -7,
        gravity: 0,
        born,
        life: 0.32,
        color: hand === 'left' ? mint : gold,
        radius: 1.8,
        mark: 'dot',
      })
    }
    this.schedule()
  }

  burst(action: Action, point: Point) {
    if (!this.enabled || !this.context || document.hidden) return
    const born = performance.now()
    if (action === 'strum') {
      // Six staggered strokes spread like the strings under a downstroke.
      for (let i = 0; i < 6; i++) {
        this.emit({
          x: point.x - 14 + i * 4,
          y: point.y - 7 + i * 3,
          vx: 32 + i * 6,
          vy: 34 + i * 2,
          gravity: 8,
          born: born + i * 9,
          life: 0.46,
          color: mint,
          radius: 2,
          mark: 'string',
        })
      }
    } else {
      // OK opens a little gold crown. The V rises in two blue sprays.
      for (let i = 0; i < 18; i++) {
        const angle =
          action === 'fill'
            ? (tau * (i + Math.random() * 0.45)) / 18
            : -Math.PI / 2 + (i % 2 ? 1 : -1) * (0.35 + Math.random() * 0.38)
        const speed = 30 + Math.random() * 57
        this.emit({
          ...point,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: action === 'fill' ? 48 : 12,
          born,
          life: 0.45 + Math.random() * 0.23,
          color: action === 'fill' ? gold : blue,
          radius: 1 + Math.random() * 0.6,
          mark: 'streak',
        })
      }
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
    this.sparks = this.sparks.filter((s) => time - s.born < s.life * 1000)
    for (const s of this.sparks) {
      const t = (time - s.born) / 1000
      if (t < 0) continue
      const fade = 1 - t / s.life
      const x = s.x + s.vx * t
      const y = s.y + s.vy * t + (s.gravity * t * t) / 2
      ctx.globalAlpha = (s.mark === 'dot' ? 0.55 : 0.85) * fade
      ctx.beginPath()
      if (s.mark === 'dot') {
        ctx.fillStyle = s.color
        ctx.arc(x, y, s.radius * (0.5 + 0.5 * fade), 0, tau)
        ctx.fill()
      } else {
        ctx.lineWidth = s.radius * fade + 0.5
        ctx.lineCap = 'round'
        ctx.strokeStyle = s.color
        ctx.moveTo(x, y)
        if (s.mark === 'string') ctx.lineTo(x + 19 * fade, y - 14 * fade)
        else ctx.lineTo(x - s.vx * 0.045, y - (s.vy + s.gravity * t) * 0.045)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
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
