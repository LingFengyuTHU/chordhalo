import './style.css'
import { Accompaniment, type Chord, type Section, type Style } from './music'
import type { HandCamera } from './hands'
import {
  chordFor,
  chordLabel,
  defaultSlots,
  degreeLabel,
  loadPalette,
  notes,
  qualities,
  roman,
  type Mode,
  type Slot,
} from './palette'
import { drawWheel } from './wheel'
import { parseLyrics } from './lyrics'

function el<T extends Element = HTMLElement>(id: string) {
  return document.getElementById(id) as unknown as T
}
const svg = el<SVGSVGElement>('wheel'),
  stage = document.querySelector<HTMLElement>('.stage')!
const video = el<HTMLVideoElement>('camera-view'),
  finger = el('finger')
const dialog = el<HTMLDialogElement>('dialog'),
  body = el('dialog-body')
const select = (id: string) => el<HTMLSelectElement>(id)
const input = (id: string) => el<HTMLInputElement>(id)
const button = (id: string) => el<HTMLButtonElement>(id)
const palette = loadPalette()
const chords = () =>
  palette.slots.map((s) => chordFor(s, palette.key, palette.mode))
const same = (a: Chord, b: Chord) =>
  a.root === b.root && a.quality === b.quality
let active = 0,
  queued: number | null = null,
  section: Section = 'A',
  queuedSection: Section | null = null
let running = false,
  loading = false,
  fillQueued = false
let camera: HandCamera | undefined,
  cameraActive = false
let startTime = 0,
  elapsed = 0,
  lyricText = '',
  lyrics = parseLyrics(''),
  lyricIndex = 0
const notice = (text: string) => {
  el('notice').textContent = text
}
const music = new Accompaniment((s) => {
  if (!running) return
  const all = chords()
  if (queued !== null && same(all[queued], s.chord)) {
    active = queued
    queued = null
  } else if (!same(all[active], s.chord)) {
    const i = all.findIndex((c) => same(c, s.chord))
    if (i >= 0) active = i
  }
  section = s.section
  if (queuedSection === section) queuedSection = null
  if (s.fill) fillQueued = false
  if (!startTime) startTime = performance.now()
  el('bar').textContent = `第 ${s.bar} 小节 · ${s.beat}/4`
  document
    .querySelectorAll('.beat-group i')
    .forEach((b, i) => b.classList.toggle('active', i === s.beat - 1))
  refresh()
})
function refresh() {
  const current = chords()[active]
  el('current').textContent = chordLabel(current)
  el('current-name').textContent =
    degreeLabel(palette.slots[active]) +
    ' · ' +
    qualities[current.quality] +
    '和弦'
  el('pending').textContent =
    queued === null
      ? running
        ? section + ' 段演奏中'
        : '等待开始'
      : '下一拍 · ' + chordLabel(chords()[queued])
  el('stage-key').textContent =
    notes[palette.key] + (palette.mode === 'major' ? ' 大调' : ' 小调')
  el('stage-state').textContent = loading
    ? '吉他音源加载中'
    : running
      ? '伴奏进行中'
      : '准备就绪'
  svg.querySelectorAll('[data-slot]').forEach((g, i) => {
    g.classList.toggle('chosen', i === active)
    g.classList.toggle('queued', i === queued)
    g.setAttribute('aria-pressed', String(i === active))
  })
  document
    .querySelectorAll<HTMLButtonElement>('[data-section]')
    .forEach((b) => {
      const s = b.dataset.section!
      b.setAttribute('aria-pressed', String(s === section))
      b.classList.toggle('waiting', s === queuedSection)
      b.textContent =
        s === queuedSection ? s + ' 下一小节' : s === 'A' ? 'A 主歌' : 'B 副歌'
    })
  button('fill').disabled = !running || fillQueued
  button('fill').innerHTML = fillQueued
    ? '已预约加花'
    : '♫　短加花 <kbd>F</kbd>'
  for (const id of ['key', 'mode', 'edit'])
    (el(id) as HTMLButtonElement).disabled = running || loading
  button('play').disabled = loading
  button('play').textContent = loading
    ? '加载音源…'
    : running
      ? '■　停止伴奏'
      : '▶　开始伴奏'
}
function save() {
  try {
    localStorage.setItem('chordhalo.palette.v1', JSON.stringify(palette))
  } catch {
    notice('无法保存到此浏览器，本次设置仍然有效。')
  }
}
function redraw() {
  active = 0
  queued = null
  drawWheel(svg, palette.slots, chords())
  refresh()
}
function choose(i: number) {
  if (!palette.slots[i] || loading) return
  if (running) {
    queued = i
    music.queueChord(chords()[i])
  } else active = i
  refresh()
}
function chooseSection(s: Section) {
  if (loading) return
  if (running) {
    music.queueSection(s)
    queuedSection = s === section ? null : s
  } else section = s
  refresh()
}
function fill() {
  if (running && !fillQueued) {
    music.queueFill()
    fillQueued = true
    refresh()
  }
}
async function play() {
  if (loading) return
  if (running) {
    music.stop()
    running = false
    startTime = 0
    elapsed = 0
    queued = null
    queuedSection = null
    fillQueued = false
    el('bar').textContent = '4/4 拍'
    document
      .querySelectorAll('.beat-group i')
      .forEach((b) => b.classList.remove('active'))
    refresh()
    return
  }
  loading = true
  refresh()
  notice('')
  lyricIndex = 0
  startTime = 0
  try {
    music.setVolume(+input('volume').value / 100)
    await music.start({
      chord: chords()[active],
      bpm: +input('bpm').value,
      style: select('style').value as Style,
      section,
    })
    running = true
  } catch (err) {
    music.stop()
    notice('伴奏启动失败：' + String(err))
  } finally {
    loading = false
    refresh()
    showLyrics()
  }
}
select('key').innerHTML = notes
  .map((n, i) => `<option value="${i}">${n}</option>`)
  .join('')
select('key').value = String(palette.key)
select('mode').value = palette.mode
select('key').onchange = () => {
  palette.key = +select('key').value
  redraw()
  save()
}
select('mode').onchange = () => {
  palette.mode = select('mode').value as Mode
  palette.slots = defaultSlots(palette.mode)
  redraw()
  save()
}
input('bpm').oninput = () => {
  const bpm = +input('bpm').value
  el('speed').textContent = bpm + ' BPM'
  music.setBpm(bpm)
}
input('volume').oninput = () => {
  const vol = +input('volume').value
  el('vol').textContent = vol + '%'
  music.setVolume(vol / 100)
}
select('style').onchange = () => music.setStyle(select('style').value as Style)
button('play').onclick = play
button('fill').onclick = fill
document
  .querySelectorAll<HTMLButtonElement>('[data-section]')
  .forEach(
    (b) => (b.onclick = () => chooseSection(b.dataset.section as Section)),
  )
svg.addEventListener('click', (e) => {
  const g = (e.target as Element).closest<SVGElement>('[data-slot]')
  if (g) choose(Number(g.dataset.slot))
})
svg.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    e.stopPropagation()
    choose(Number((e.target as SVGElement).dataset.slot))
  }
})

let hover = -1,
  hoverStart = 0,
  confirmed = false
function resetHover() {
  svg.querySelector('.hover')?.classList.remove('hover')
  hover = -1
  confirmed = false
}
function pointer(p: { x: number; y: number } | null) {
  if (!p || !video.videoWidth || dialog.open) {
    finger.hidden = true
    resetHover()
    return
  }
  const bounds = stage.getBoundingClientRect()
  const scale = Math.max(
    bounds.width / video.videoWidth,
    bounds.height / video.videoHeight,
  )
  const x = (p.x - 0.5) * video.videoWidth * scale + bounds.width / 2,
    y = (p.y - 0.5) * video.videoHeight * scale + bounds.height / 2
  finger.hidden = false
  finger.style.left = x + 'px'
  finger.style.top = y + 'px'
  const matrix = svg.getScreenCTM()
  if (!matrix) return
  const pos = new DOMPoint(bounds.left + x, bounds.top + y).matrixTransform(
    matrix.inverse(),
  )
  const dx = pos.x - 200,
    dy = pos.y - 200,
    r = Math.hypot(dx, dy),
    n = palette.slots.length,
    step = (2 * Math.PI) / n
  const a = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI)
  const i = Math.round(a / step) % n
  if (r < 90 || r > 166) {
    resetHover()
    return
  }
  if (i !== hover) {
    resetHover()
    hover = i
    hoverStart = performance.now()
    svg.querySelector(`[data-slot="${i}"]`)?.classList.add('hover')
  }
  if (!confirmed && performance.now() - hoverStart >= 140) {
    choose(i)
    confirmed = true
  }
}
function cameraOff() {
  camera?.stop()
  cameraActive = false
  pointer(null)
  button('camera').textContent = '◎ 开启摄像头'
  el('input-state').textContent = '键盘 / 鼠标'
}
button('camera').onclick = async () => {
  if (cameraActive) {
    cameraOff()
    return
  }
  const b = button('camera')
  b.disabled = true
  b.textContent = '正在开启…'
  notice('')
  try {
    const { HandCamera } = await import('./hands')
    camera = new HandCamera(video, {
      onPointer: pointer,
      onGesture: (action) => {
        if (dialog.open) return
        if (action === 'fill') fill()
        else chooseSection((queuedSection ?? section) === 'A' ? 'B' : 'A')
      },
      onError: (message) => {
        cameraOff()
        notice(message)
      },
    })
    await camera.start()
    cameraActive = true
    b.textContent = '◎ 关闭摄像头'
    el('input-state').textContent = '手势已开启'
  } catch (err) {
    cameraOff()
    notice(
      '摄像头未开启。' +
        (err instanceof Error ? err.message : String(err)) +
        '　可继续用数字键演奏。',
    )
  } finally {
    b.disabled = false
  }
}
function openDialog(title: string) {
  el('dialog-title').textContent = title
  body.replaceChildren()
  dialog.showModal()
  pointer(null)
}
button('help').onclick = () => {
  openDialog('演奏指南')
  body.innerHTML =
    '<div class="dialog-copy"><p><b>先试四小节</b><br>默认 C 大调，用 1、5、6、4 依次选 C、G、Am、F。空格控制开始与停止，每次提前一点选好下一拍的和弦。</p><p><b>用手指选和弦</b><br>开启摄像头，把镜像左侧的食指尖移入扇区并停稳。光点表示识别位置，浅色实线表示当前和弦，金色虚线表示候选或待切换和弦。放下手后伴奏继续。</p><p><b>段落与加花</b><br>镜像右侧比 V 切换主歌与副歌，拇指与食指捏合请求一次加花，做完后松开。也可以按 A、B 选段，按 F 加花。</p><p><b>歌词</b><br>纯文本用 ↑ ↓ 翻行，LRC 从伴奏第一拍开始按时间显示。演奏前可选调、编辑和弦环。</p></div>'
}
button('edit').onclick = () => {
  if (running || loading) return
  openDialog('编辑和弦环')
  let draft = palette.slots.map((s) => ({ ...s }))
  function render() {
    body.innerHTML =
      '<p>按环上顺序设置各格的级数与和弦类型。</p>' +
      draft
        .map(
          (s, i) =>
            `<div class="editor-row"><select aria-label="第 ${i + 1} 格级数" data-degree="${i}">${roman.map((r, d) => `<option value="${d}" ${d === s.degree ? 'selected' : ''}>${r}</option>`).join('')}</select><select aria-label="第 ${i + 1} 格和弦类型" data-quality="${i}">${Object.entries(
              qualities,
            )
              .map(
                ([q, name]) =>
                  `<option value="${q}" ${q === s.quality ? 'selected' : ''}>${name}</option>`,
              )
              .join(
                '',
              )}</select><button data-delete="${i}" aria-label="移除第 ${i + 1} 格" ${draft.length === 1 ? 'disabled' : ''}>移除</button></div>`,
        )
        .join('') +
      '<div class="actions"><button id="add" class="dialog-action">添加一格</button><button id="reset" class="dialog-action">恢复七级</button><button id="apply" class="primary">应用</button></div>'
    body
      .querySelectorAll<HTMLSelectElement>('[data-degree]')
      .forEach(
        (e) =>
          (e.onchange = () => (draft[+e.dataset.degree!].degree = +e.value)),
      )
    body
      .querySelectorAll<HTMLSelectElement>('[data-quality]')
      .forEach(
        (e) =>
          (e.onchange = () =>
            (draft[+e.dataset.quality!].quality = e.value as Slot['quality'])),
      )
    body.querySelectorAll<HTMLButtonElement>('[data-delete]').forEach(
      (e) =>
        (e.onclick = () => {
          draft.splice(+e.dataset.delete!, 1)
          render()
        }),
    )
    button('add').disabled = draft.length >= 9
    button('add').onclick = () => {
      draft.push({ degree: 0, quality: '7' })
      render()
    }
    button('reset').onclick = () => {
      draft = defaultSlots(palette.mode)
      render()
    }
    button('apply').onclick = () => {
      palette.slots = draft
      save()
      redraw()
      dialog.close()
    }
  }
  render()
}
function showLyrics() {
  const box = el('lyrics-line')
  let line = lyrics.lines[lyricIndex]?.text || ''
  if (lyrics.timed) {
    line = ''
    for (const entry of lyrics.lines) {
      if (entry.time > elapsed) break
      line = entry.text
    }
  }
  box.textContent = line
  box.hidden = !line
}
function moveLyric(delta: number) {
  if (!lyrics.timed) {
    lyricIndex = Math.max(
      0,
      Math.min(lyrics.lines.length - 1, lyricIndex + delta),
    )
    showLyrics()
  }
}
setInterval(() => {
  if (running && startTime && lyrics.timed) {
    elapsed = (performance.now() - startTime) / 1000
    showLyrics()
  }
}, 100)
button('lyrics-btn').onclick = () => {
  openDialog('歌词与画面')
  body.innerHTML =
    '<label for="lyrics-file">导入本地 TXT / LRC</label><input id="lyrics-file" type="file" accept=".txt,.lrc,text/plain"><label for="lyrics-text">歌词（每行一句）</label><textarea id="lyrics-text"></textarea><label for="filter">摄像头滤镜</label><select id="filter"><option value="none">原色</option><option value="grayscale(1) contrast(1.35)">黑白</option><option value="sepia(.7)">暖调</option></select><div class="actions"><button class="primary" id="lyrics-apply">应用</button></div>'
  const area = el<HTMLTextAreaElement>('lyrics-text')
  area.value = lyricText
  select('filter').value = video.style.filter || 'none'
  input('lyrics-file').onchange = async () => {
    const file = input('lyrics-file').files?.[0]
    if (file)
      try {
        area.value = await file.text()
      } catch {
        notice('歌词文件读取失败。')
      }
  }
  button('lyrics-apply').onclick = () => {
    lyricText = area.value
    lyrics = parseLyrics(lyricText)
    lyricIndex = 0
    video.style.filter = select('filter').value
    showLyrics()
    dialog.close()
  }
}
document.addEventListener('keydown', (e) => {
  if (
    dialog.open ||
    e.repeat ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    (e.target as Element).closest('input,select,textarea')
  )
    return
  if (/^[1-9]$/.test(e.key)) choose(+e.key - 1)
  else if (e.code === 'Space' && !(e.target as Element).closest('button,a')) {
    e.preventDefault()
    void play()
  } else if (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'b')
    chooseSection(e.key.toUpperCase() as Section)
  else if (e.key.toLowerCase() === 'f') fill()
  else if (e.key === '?') button('help').click()
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (lyrics.lines.length) {
      e.preventDefault()
      moveLyric(e.key === 'ArrowDown' ? 1 : -1)
    }
  }
})
window.addEventListener('pagehide', () => {
  cameraOff()
  if (running) {
    music.stop()
    running = false
    refresh()
  }
})
redraw()
