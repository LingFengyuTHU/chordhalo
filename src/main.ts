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
import { SongLyrics, type PerformanceMode } from './song-lyrics'
import { parseLyrics } from './lyrics'
import { renderLine } from './lyric-display'
import { StageParticles } from './particles'
import { setupRecording } from './recording'

function el<T extends Element = HTMLElement>(id: string) {
  return document.getElementById(id) as unknown as T
}
const svg = el<SVGSVGElement>('wheel'),
  stage = document.querySelector<HTMLElement>('.stage')!
const video = el<HTMLVideoElement>('camera-view'),
  finger = el('finger')
const dialog = el<HTMLDialogElement>('dialog'),
  body = el('dialog-body')
const modalOpen = () =>
  dialog.open || el<HTMLDialogElement>('record-result').open
const select = (id: string) => el<HTMLSelectElement>(id)
const input = (id: string) => el<HTMLInputElement>(id)
const button = (id: string) => el<HTMLButtonElement>(id)
const effects = new StageParticles(el<HTMLCanvasElement>('particles'))
const preferences = {
  mode: 'auto' as PerformanceMode,
  particles: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  transparency: 0,
}
try {
  const saved = JSON.parse(
    localStorage.getItem('chordhalo.performance') || '{}',
  )
  if (saved?.mode === 'manual') preferences.mode = 'manual'
  if (typeof saved?.particles === 'boolean')
    preferences.particles = saved.particles
  if (
    Number.isInteger(saved?.transparency) &&
    saved.transparency >= 0 &&
    saved.transparency <= 100
  )
    preferences.transparency = saved.transparency
} catch {
  /* Performance preferences are optional. */
}
function showPreferences() {
  select('performance-mode').value = preferences.mode
  document.body.dataset.performance = preferences.mode
  input('particles-enabled').checked = preferences.particles
  input('transparency').value = String(preferences.transparency)
  el('transparency-value').textContent = preferences.transparency + '%'
  svg.style.setProperty(
    '--sector-fill',
    String(1 - preferences.transparency / 100),
  )
  effects.setEnabled(preferences.particles)
}
function savePreferences() {
  try {
    localStorage.setItem('chordhalo.performance', JSON.stringify(preferences))
  } catch {
    /* Keep in memory. */
  }
}
input('transparency').oninput = () => {
  preferences.transparency = +input('transparency').value
  showPreferences()
}
input('transparency').onchange = savePreferences
input('particles-enabled').onchange = () => {
  preferences.particles = input('particles-enabled').checked
  showPreferences()
  savePreferences()
}
showPreferences()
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
let sectionBar: number | null = null
let phrase = ''
let camera: HandCamera | undefined,
  cameraActive = false
const songLyrics = new SongLyrics()
songLyrics.setMode(preferences.mode)
let lyricText = ''
let firstBeat = true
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
  if (queuedSection === section && sectionBar !== null && s.bar >= sectionBar) {
    queuedSection = null
    sectionBar = null
  }
  phrase = s.transition
    ? `过门 · 进入 ${s.transition} 段`
    : s.fillName
      ? `加花 · ${s.fillName}`
      : ''
  if (s.fill) fillQueued = false
  if (firstBeat) {
    firstBeat = false
    songLyrics.setTransport(performance.now())
  }
  el('bar').textContent = `第 ${s.bar} 小节 · ${s.beat}/4`
  document
    .querySelectorAll('.beat-group i')
    .forEach((b, i) => b.classList.toggle('active', i === s.beat - 1))
  refresh()
})
setupRecording(stage, music)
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
        ? phrase || section + ' 段演奏中'
        : preferences.mode === 'manual'
          ? '张掌扫弦'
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
        s === queuedSection
          ? s + ' · 第 ' + sectionBar + ' 小节'
          : s === 'A'
            ? 'A 主歌'
            : 'B 副歌'
    })
  button('fill').disabled = !running || fillQueued
  button('fill').innerHTML = fillQueued
    ? '已预约加花'
    : '♫　短加花 <kbd>F</kbd>'
  for (const id of ['key', 'mode', 'edit'])
    (el(id) as HTMLButtonElement).disabled = running || loading
  button('play').disabled = loading
  select('performance-mode').disabled = loading
  el('mode-hint').textContent =
    preferences.mode === 'manual'
      ? '左手选和弦，右手收拢再张开扫弦。'
      : '左手指向和弦，下一拍切换。'
  button('play').textContent =
    preferences.mode === 'manual'
      ? '♫　扫弦一次'
      : loading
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
function effectAt(action: 'fill' | 'section' | 'palm', point?: Point | null) {
  if (!preferences.particles) return
  effects.burst(
    action,
    point ?? { x: stage.clientWidth * 0.82, y: stage.clientHeight * 0.66 },
  )
}
function chooseSection(s: Section, point?: Point | null) {
  if (preferences.mode !== 'auto' || loading) return
  if (s !== (queuedSection ?? section)) effectAt('section', point)
  if (running) {
    sectionBar = music.queueSection(s)
    queuedSection = sectionBar === null ? null : s
  } else section = s
  refresh()
}
function fill(fromPalm = false) {
  if (preferences.mode === 'auto' && running && !fillQueued) {
    music.queueFill()
    fillQueued = true
    if (!fromPalm) effectAt('fill')
    refresh()
  }
}
function stopPlayback() {
  music.stop()
  running = false
  queued = null
  queuedSection = null
  sectionBar = null
  phrase = ''
  fillQueued = false
  firstBeat = true
  songLyrics.setTransport(null)
  el('bar').textContent = '4/4 拍'
  document
    .querySelectorAll('.beat-group i')
    .forEach((b) => b.classList.remove('active'))
  refresh()
}
async function strum() {
  music.setVolume(+input('volume').value / 100)
  try {
    await music.strumOnce(chords()[active])
  } catch {
    notice('扫弦音源未就绪，请再试一次。')
  }
}
select('performance-mode').onchange = () => {
  stopPlayback()
  preferences.mode = select('performance-mode').value as PerformanceMode
  songLyrics.setMode(preferences.mode)
  camera?.resetRightHand()
  effects.clear()
  if (preferences.mode === 'manual' && cameraActive) primeStrum()
  showPreferences()
  savePreferences()
  refresh()
}
async function play() {
  if (loading) return
  if (preferences.mode === 'manual') {
    effectAt('palm')
    await strum()
    return
  }
  if (running) {
    stopPlayback()
    return
  }
  loading = true
  refresh()
  notice('')
  firstBeat = true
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
button('fill').onclick = () => fill()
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
type Point = { x: number; y: number }
let rightPoint: Point | null = null
function updateTrail(hand: 'left' | 'right', point: Point | null) {
  if (hand === 'right') rightPoint = point
  effects.trail(hand, point)
}
function stagePoint(p: Point | null): Point | null {
  if (!p || !video.videoWidth || !video.videoHeight || modalOpen()) return null
  const bounds = stage.getBoundingClientRect()
  const scale = Math.max(
    bounds.width / video.videoWidth,
    bounds.height / video.videoHeight,
  )
  return {
    x: (p.x - 0.5) * video.videoWidth * scale + bounds.width / 2,
    y: (p.y - 0.5) * video.videoHeight * scale + bounds.height / 2,
  }
}
function pointer(p: Point | null) {
  const location = stagePoint(p)
  updateTrail('left', location)
  if (!location) {
    finger.hidden = true
    resetHover()
    return
  }
  const { x, y } = location
  const bounds = stage.getBoundingClientRect()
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
  updateTrail('right', null)
  effects.clear()
  songLyrics.clearPoint()
  button('camera').textContent = '◎ 开启摄像头'
  el('input-state').textContent = '键盘 / 鼠标'
}
function primeStrum() {
  music.setVolume(+input('volume').value / 100)
  void music.prepareAudio().catch(() => {
    notice('吉他音源加载失败，可点击「开始伴奏」重试。')
  })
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
  if (preferences.mode === 'manual') primeStrum()
  try {
    const { HandCamera } = await import('./hands')
    camera = new HandCamera(video, {
      onPointer: pointer,
      onRightPointer: (p, pointing) => {
        if (modalOpen()) return true
        const pos = stagePoint(p)
        updateTrail('right', pos)
        const rect = stage.getBoundingClientRect()
        return songLyrics.point(
          pos && { x: rect.left + pos.x, y: rect.top + pos.y },
          pointing,
        )
      },
      onGesture: (gesture) => {
        if (modalOpen() || loading) return
        if (gesture === 'palm') {
          effectAt('palm', rightPoint)
          if (preferences.mode === 'manual') void strum()
          else fill(true)
        } else if (gesture === 'v' && preferences.mode === 'auto') {
          chooseSection(
            (queuedSection ?? section) === 'A' ? 'B' : 'A',
            rightPoint,
          )
        }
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
let tipTimer = 0
button('dismiss-tip').onclick = () => {
  clearTimeout(tipTimer)
  el('help-tip').hidden = true
  button('help').focus()
}
function openDialog(title: string) {
  el('help-tip').hidden = true
  clearTimeout(tipTimer)
  el('dialog-title').textContent = title
  body.replaceChildren()
  dialog.showModal()
  pointer(null)
  updateTrail('right', null)
}
button('help').onclick = () => {
  openDialog('演奏指南')
  body.innerHTML = `<dl class="guide-list">
    <dt>自动伴奏</dt><dd>选好调、速度和节奏型后点击「开始伴奏」。左手食指停在色环上，下一拍换和弦。右手比 V 预约切段，收拢再张掌预约一次随机加花。</dd>
    <dt>手动扫弦</dt><dd>左手选中的和弦立即生效。右手每收拢再张开一次，就扫一次弦。也可以点击「扫弦一次」，或用数字键选和弦、空格扫弦。</dd>
    <dt>和弦歌词</dt><dd>从「歌词与画面」导入 TXT、LRC 或 ChordPro，也可点「图片识谱」识别并拖动和弦校对。把 [Am7] 写在要换和弦的字前面，金色和弦会显示在歌词上方。自由选区左上角可拖动，右下角可缩放。</dd>
    <dt>滚词与翻行</dt><dd>手动扫弦时点「开始滚词」，用右侧滑块调速。自动伴奏可选择「手动翻行」，用右手食指指向画面右侧窄条的上半或下半，每次一行。</dd>
    <dt>舞台录制</dt><dd>点「录制画面」开始，演奏结束后点「停止录制」预览并下载。默认只录舞台和伴奏，想录人声请先勾选麦克风，建议戴耳机。</dd>
    </dl><button id="guide-enter" class="primary guide-enter">回到弹唱台</button>`
  button('guide-enter').onclick = () => dialog.close()
}
dialog.addEventListener('close', () => {
  if (el('dialog-title').textContent !== '演奏指南') return
  el('help-tip').hidden = false
  tipTimer = window.setTimeout(() => {
    el('help-tip').hidden = true
  }, 5000)
})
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
button('lyrics-btn').onclick = () => {
  openDialog('歌词与画面')
  body.innerHTML = `
    <button type="button" id="scan-open" class="dialog-action">图片识谱　<span>从谱图生成 ChordPro →</span></button>
    <label for="lyrics-file">导入 TXT、LRC 或 ChordPro 和弦歌词</label>
    <input id="lyrics-file" type="file" accept=".txt,.lrc,.cho,.chopro,.chordpro,.chord,.crd,.pro,text/plain">
    <label for="lyrics-text">歌词 · 每行一句，和弦写在对应字前</label>
    <textarea id="lyrics-text" placeholder="[C]窗边的风[G/B]轻轻吹过&#10;[Am7]远处的灯[F]慢慢亮了"></textarea>
    <div id="lyric-summary" role="status"></div>
    <div id="lyric-preview" hidden></div>
    <label for="filter">摄像头滤镜</label>
    <select id="filter"><option value="none">原色</option><option value="grayscale(1) contrast(1.35)">黑白</option><option value="sepia(.7)">暖调</option></select>
    <div class="actions"><button class="primary" id="lyrics-apply">应用</button></div>`
  const area = el<HTMLTextAreaElement>('lyrics-text')
  const scan = button('scan-open')
  scan.onclick = async () => {
    scan.disabled = true
    try {
      const { openScore } = await import('./score-editor')
      if (dialog.open && scan.isConnected)
        openScore((source) => {
          area.value = source
          updatePreview()
          button('lyrics-apply').click()
        })
    } catch {
      el('lyric-summary').textContent = '图片识谱加载失败，请刷新重试。'
    } finally {
      scan.disabled = false
    }
  }
  const preview = el('lyric-preview')
  const summary = el('lyric-summary')
  const updatePreview = () => {
    const { lines, title } = parseLyrics(area.value)
    const sample = lines.find((line) => line.chords.length)
    preview.hidden = !sample
    renderLine(preview, sample)
    const count = new Set(
      lines.flatMap((line) => line.chords.map((c) => c.name)),
    ).size
    summary.textContent = sample
      ? [
          title,
          lines.length + ' 行',
          count + ' 种和弦',
          '仅提示，换和弦仍由你控制',
        ]
          .filter(Boolean)
          .join(' · ')
      : area.value.trim() && !lines.length
        ? '未找到歌词，请检查文件内容。'
        : ''
    button('lyrics-apply').disabled = !!area.value.trim() && !lines.length
  }
  area.value = lyricText
  area.oninput = updatePreview
  updatePreview()
  select('filter').value = video.style.filter || 'none'
  const picker = input('lyrics-file')
  picker.onchange = async () => {
    const file = picker.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      if (!area.isConnected || picker.files?.[0] !== file) return
      area.value = text
      updatePreview()
    } catch {
      summary.textContent = '歌词文件读取失败，请重新选择。'
    }
  }
  button('lyrics-apply').onclick = () => {
    lyricText = area.value
    songLyrics.setText(lyricText)
    video.style.filter = select('filter').value
    dialog.close()
  }
}
document.addEventListener('keydown', (e) => {
  if (
    modalOpen() ||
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
    if (songLyrics.move(e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault()
  }
})
window.addEventListener('pagehide', () => {
  cameraOff()
  stopPlayback()
  songLyrics.setMode(preferences.mode)
})
redraw()
button('help').click()
