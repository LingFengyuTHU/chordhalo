// Compose just the performance, without browser chrome, editing handles or
// controls. Transparent overlays can be cached while the camera keeps moving.
type Context = CanvasRenderingContext2D

function layer(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建录制画布。')
  return ctx
}

function background(ctx: Context) {
  const { width, height } = ctx.canvas
  const shade = ctx.createRadialGradient(
    width * 0.3,
    height * 0.48,
    0,
    width * 0.3,
    height * 0.48,
    width * 0.62,
  )
  shade.addColorStop(0, '#29483b')
  shade.addColorStop(1, '#102c25')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#b7d9ad36'
  for (let y = 12; y < height; y += 28)
    for (let x = 12; x < width; x += 28) ctx.fillRect(x, y, 2, 2)
}

async function wheelImage(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('width', '1024')
  copy.setAttribute('height', '1024')
  // SVG loaded as an image does not inherit page styles.
  const selector = '.segment, text'
  const nodes = svg.querySelectorAll(selector)
  copy.querySelectorAll(selector).forEach((node, i) => {
    const style = getComputedStyle(nodes[i])
    for (const key of [
      'fill',
      'fill-opacity',
      'stroke',
      'stroke-width',
      'stroke-linejoin',
      'stroke-dasharray',
      'text-anchor',
      'dominant-baseline',
      'paint-order',
      'font-family',
      'font-size',
      'font-weight',
    ]) {
      node.setAttribute(key, style.getPropertyValue(key))
    }
  })
  const image = new Image()
  image.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(new XMLSerializer().serializeToString(copy))
  await image.decode()
  return image
}

function camera(ctx: Context, video: HTMLVideoElement, w: number, h: number) {
  if (!video.srcObject || video.readyState < 2 || !video.videoWidth) return
  const scale = Math.max(w / video.videoWidth, h / video.videoHeight)
  const vw = video.videoWidth * scale,
    vh = video.videoHeight * scale
  ctx.save()
  ctx.translate(w, 0)
  ctx.scale(-1, 1)
  ctx.globalAlpha = 0.65
  ctx.filter = video.style.filter || 'none'
  ctx.drawImage(video, (w - vw) / 2, (h - vh) / 2, vw, vh)
  ctx.restore()
}

// Use the browser's actual typesetting, including ChordPro spans and wrapping.
// This runs only when a lyric, readout or layout changes.
function textLayer(ctx: Context, root: HTMLElement, bounds: DOMRect) {
  if (root.hidden) return
  ctx.save()
  const box = root.getBoundingClientRect()
  if (root.id === 'lyrics-line') {
    ctx.beginPath()
    ctx.roundRect(
      box.left - bounds.left,
      box.top - bounds.top,
      box.width,
      box.height,
      8,
    )
    ctx.clip()
    if (root.dataset.lyricMode === 'single') {
      ctx.fillStyle = '#10251cdd'
      ctx.fill()
    }
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = new Range()
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#071810'
  ctx.shadowBlur = 4
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!
    if (!text.trim()) continue
    const parent = node.parentElement!
    const style = getComputedStyle(parent)
    ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
    ctx.fillStyle = style.color
    ctx.letterSpacing =
      style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    const paint = (value: string, rect: DOMRect) => {
      if (!rect.width) return
      const x = rect.left - bounds.left,
        y = rect.top - bounds.top + rect.height / 2
      if (parent.closest('.lyric-current')) {
        ctx.save()
        ctx.shadowColor = '#e1ffc090'
        ctx.shadowBlur = 14
        ctx.fillText(value, x, y, rect.width)
        ctx.restore()
      }
      ctx.fillText(value, x, y, rect.width)
    }
    range.selectNodeContents(node)
    const rects = range.getClientRects()
    if (rects.length === 1) paint(text, rects[0])
    else {
      let start = 0
      for (const char of text) {
        range.setStart(node, start)
        start += char.length
        range.setEnd(node, start)
        paint(char, range.getBoundingClientRect())
      }
    }
  }
  ctx.restore()
}

export async function captureStage(stage: HTMLElement, onError: () => void) {
  const video = stage.querySelector('video')!
  const svg = stage.querySelector('svg')!
  const finger = stage.querySelector<HTMLElement>('#finger')!
  const particles = stage.querySelector<HTMLCanvasElement>('#particles')!
  const labels = ['#stage-key', '.stage-read', '#lyrics-line'].map(
    (id) => stage.querySelector<HTMLElement>(id)!,
  )
  const initial = stage.getBoundingClientRect()
  const ratio = Math.min(1280 / initial.width, 720 / initial.height)
  const width = 2 * Math.round((initial.width * ratio) / 2)
  const height = 2 * Math.round((initial.height * ratio) / 2)
  const ctx = layer(width, height)
  const backdrop = layer(width, height)
  const overlay = layer(width, height)
  background(backdrop)
  let wheel = await wheelImage(svg)
  let dirty = true
  let revision = 0
  const wheelObserver = new MutationObserver(async () => {
    const version = ++revision
    try {
      const image = await wheelImage(svg)
      if (version === revision) {
        wheel = image
        dirty = true
      }
    } catch {
      if (version === revision) onError()
    }
  })
  const textObserver = new MutationObserver(() => {
    dirty = true
  })
  const resize = new ResizeObserver(() => {
    dirty = true
  })
  function draw() {
    const bounds = stage.getBoundingClientRect()
    const w = bounds.width,
      h = bounds.height
    if (!w || !h) return
    // Keep the original output resolution even if the window is resized.
    const scale = Math.min(width / w, height / h)
    const left = (width - w * scale) / 2,
      top = (height - h * scale) / 2
    if (dirty) {
      overlay.resetTransform()
      overlay.clearRect(0, 0, width, height)
      overlay.setTransform(scale, 0, 0, scale, left, top)
      const r = svg.getBoundingClientRect()
      // Match the SVG's default xMidYMid meet scaling in a non-square viewport.
      const side = Math.min(r.width, r.height)
      if (side > 0)
        overlay.drawImage(
          wheel,
          r.left - bounds.left + (r.width - side) / 2,
          r.top - bounds.top + (r.height - side) / 2,
          side,
          side,
        )
      for (const label of labels) textLayer(overlay, label, bounds)
      dirty = false
    }
    ctx.resetTransform()
    ctx.drawImage(backdrop.canvas, 0, 0)
    ctx.save()
    ctx.setTransform(scale, 0, 0, scale, left, top)
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    camera(ctx, video, w, h)
    if (particles.width && particles.height)
      ctx.drawImage(particles, 0, 0, w, h)
    if (!finger.hidden) {
      ctx.beginPath()
      ctx.arc(
        parseFloat(finger.style.left),
        parseFloat(finger.style.top),
        8,
        0,
        Math.PI * 2,
      )
      ctx.strokeStyle = 'white'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    ctx.restore()
    ctx.drawImage(overlay.canvas, 0, 0)
  }

  draw()
  const stream = ctx.canvas.captureStream(30)
  wheelObserver.observe(svg, {
    childList: true,
    subtree: true,
    attributeFilter: ['class', 'style'],
  })
  for (const label of labels) {
    textObserver.observe(label, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true,
    })
  }
  resize.observe(stage)
  let last = -Infinity
  let frame = 0
  function tick(now: number) {
    if (now - last >= 32) {
      last = now
      try {
        draw()
      } catch {
        onError()
        return
      }
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return {
    stream,
    stop() {
      revision++
      cancelAnimationFrame(frame)
      resize.disconnect()
      textObserver.disconnect()
      wheelObserver.disconnect()
      stream.getTracks().forEach((track) => track.stop())
    },
  }
}
