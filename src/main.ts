import './style.css'
import './follow.css'
import { Accompaniment, type Section, type Style } from './music'
import {
  sameChord as same,
  types,
  pitchName,
  suffix,
  type Quality,
} from './chords'
import type { HandCamera } from './hands'
import {
  chordFor,
  chordLabel,
  defaultSlots,
  degreeLabel,
  loadPalette,
  notes,
  planPalette,
  slotFor,
  relativeRoot,
  pageSize,
  type Palette,
  type Mode,
  type Slot,
} from './palette'
import { drawWheel } from './wheel'
import { SongLyrics, type PerformanceMode } from './song-lyrics'
import { parseLyrics } from './lyrics'
import { openLibrary, type Entry } from './library'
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
let offset = 0
let reselected = false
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
let songId: string | undefined
let songName = ''
let firstBeat = true
let leftPalmState = 'absent'
const currentChord = () =>
  songLyrics.following
    ? songLyrics.score.cues[songLyrics.score.current].chord
    : chords()[active]
const notice = (text: string) => {
  el('notice').textContent = text
}
const music = new Accompaniment((s) => {
  if (!running) return
  if (songLyrics.following) {
    if (songLyrics.score.acknowledge(s.cue)) {
      songLyrics.showPosition()
      stage
        .querySelector('.stage-read')!
        .getAnimations()
        .forEach((a) => a.cancel())
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        stage.querySelector('.stage-read')!.animate(
          [
            { translate: '12px 0', opacity: 0.7 },
            { translate: '0 0', opacity: 1 },
          ],
          { duration: 170 },
        )
    }
  } else {
    const all = chords()
    if (queued !== null && same(all[queued], s.chord)) {
      active = queued
      queued = null
    } else if (!same(all[active], s.chord)) {
      const i = all.findIndex((c) => same(c, s.chord))
      if (i >= 0) active = i
    }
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
    .querySelectorAll('.beat-group i,.follow-beats i')
    .forEach((b, i) => b.classList.toggle('active', i % 4 === s.beat - 1))
  refresh()
})
setupRecording(stage, music)
function refresh() {
  const current = currentChord()
  const { following, manualFollowing, tracking, score } = songLyrics
  const target = manualFollowing
    ? score.cues[score.nextIndex]?.chord
    : undefined
  const targetSlot = target ? chords().findIndex((c) => same(c, target)) : -1
  stage.classList.toggle('following', following)
  stage.classList.toggle('tracking', tracking)
  el('manual-follow-tools').hidden =
    preferences.mode !== 'manual' || !score.available
  input('manual-follow').checked = manualFollowing
  button('manual-locate').hidden = el('manual-tip').hidden = !manualFollowing
  el('follow-switch').hidden = preferences.mode !== 'auto' || !score.available
  button('free-play').setAttribute('aria-pressed', String(!following))
  button('follow-play').setAttribute('aria-pressed', String(following))
  button('free-play').disabled = button('follow-play').disabled = loading
  el('follow-nav').hidden = el('show-chords-wrap').hidden = !following
  el('wheel-wrap').hidden =
    el('edit').hidden =
    el('tonality').hidden =
      following
  el('wheel-pages').hidden = following || palette.slots.length <= pageSize
  document.querySelector<HTMLElement>('.wheel-control')!.hidden = following
  stage.querySelector<HTMLElement>('.stage-read')!.hidden =
    following && !input('show-chords').checked
  stage.querySelector<HTMLElement>('.upcoming')!.hidden =
    stage.querySelector<HTMLElement>('.follow-beats')!.hidden = !following
  button('fit-wheel').hidden = following || !score.available
  el('current').textContent = chordLabel(current)
  el('current').style.fontSize =
    Math.min(8, 45 / chordLabel(current).length) + 'cqw'
  if (following) {
    const index = score.current
    const pending = score.pending
    for (const [id, n] of [
      ['next-chord', 1],
      ['later-chord', 2],
    ] as const) {
      const item = score.cues[index + n]
      const label = item ? chordLabel(item.chord) : '—'
      el(id).textContent = label
      el(id).style.fontSize =
        Math.min(n === 1 ? 5.2 : 4, 34 / label.length) + 'cqw'
    }
    el('pending').textContent =
      pending !== null
        ? '下一拍 · ' + chordLabel(score.cues[pending].chord)
        : index === score.cues.length - 1
          ? '已到最后一个和弦'
          : running
            ? phrase || section + ' 段演奏中'
            : '等待开始'
    el('stage-key').textContent =
      '跟谱弹唱 · ' + (index + 1) + ' / ' + score.cues.length
    stage.classList.toggle('reserved', pending !== null)
    button('previous-cue').disabled = loading || index === 0 || pending !== null
    button('next-cue').disabled =
      loading || index === score.cues.length - 1 || pending !== null
    button('locate-cue').disabled = loading || pending !== null
  } else {
    stage.classList.remove('reserved')
    el('current-name').textContent =
      degreeLabel(palette.slots[active]) +
      ' · ' +
      types[current.quality][0] +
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
    if (manualFollowing) {
      const repeat =
        target &&
        !score.waitingForStrum &&
        same(target, score.cues[score.current].chord)
      const action =
        repeat && !reselected
          ? '重选再扫'
          : score.waitingForStrum || repeat
            ? '待弹'
            : '下一个'
      el('pending').textContent = target
        ? action + ' · ' + chordLabel(target)
        : '已到最后一个和弦'
      const page = Math.floor(targetSlot / pageSize)
      el('manual-tip').textContent = !target
        ? '已弹到谱尾。点「定位」可以从任意位置再弹。'
        : targetSlot < 0
          ? '环上缺少 ' + chordLabel(target) + '，可点「按谱配环」补齐。'
          : page !== offset / pageSize
            ? chordLabel(target) + ' 在和弦环第 ' + (page + 1) + ' 页。'
            : repeat
              ? '同一和弦连扫不翻行。重选同一格再扫，可推进一格。'
              : '扫到提示和弦时歌词跟进。点歌词上的和弦可重新定位。'
    }
  }
  showInput()
  el('stage-state').textContent = loading
    ? '吉他音源加载中'
    : running
      ? '伴奏进行中'
      : '准备就绪'
  svg.querySelectorAll<SVGGElement>('[data-slot]').forEach((g) => {
    const i = Number(g.dataset.slot)
    g.classList.toggle('strum-target', i === targetSlot)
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
  for (const id of ['key', 'mode', 'edit', 'fit-wheel'])
    (el(id) as HTMLButtonElement).disabled = running || loading
  button('library').disabled = button('save-song').disabled = loading
  button('play').disabled = loading
  select('performance-mode').disabled = loading
  el('mode-hint').textContent = manualFollowing
    ? '左手选和弦，右手张掌扫弦。扫到提示和弦时歌词跟进。'
    : preferences.mode === 'manual'
      ? '左手选和弦，右手收拢再张开扫弦。'
      : following
        ? '左手轻握再张掌，下一拍换和弦。右手张掌加花。'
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
  reselected = false
  active = 0
  queued = null
  select('key').value = String(palette.key)
  select('mode').value = palette.mode
  showPage(0)
}
function showPage(page: number) {
  resetHover()
  const total = Math.ceil(palette.slots.length / pageSize)
  const index = (page + total) % total
  offset = index * pageSize
  el('wheel-pages').hidden = total === 1
  el('wheel-page').textContent = index + 1 + ' / ' + total
  drawWheel(
    svg,
    palette.slots.slice(offset, offset + pageSize),
    chords(),
    offset,
  )
  refresh()
}
button('prev-wheel').onclick = () => showPage(offset / pageSize - 1)
button('next-wheel').onclick = () => showPage(offset / pageSize + 1)
function showInput(state?: 'absent' | 'ready' | 'gather') {
  if (state) leftPalmState = state
  if (!cameraActive || !songLyrics.following) leftPalmState = 'absent'
  const label = !songLyrics.following
    ? cameraActive
      ? '手势已开启'
      : '键盘 / 鼠标'
    : !cameraActive
      ? '← → 切换和弦'
      : !running
        ? '准备跟谱'
        : songLyrics.score.pending !== null
          ? '已预约'
          : leftPalmState === 'ready'
            ? '张掌换和弦'
            : leftPalmState === 'gather'
              ? '左手轻握拳'
              : '等待左手'
  if (el('input-state').textContent !== label)
    el('input-state').textContent = label
}
function setControl(follow: boolean) {
  if (loading || follow === songLyrics.following) return
  stopPlayback()
  songLyrics.setFollowing(follow)
  pointer(null)
  effects.clear()
  showInput('absent')
  refresh()
}
button('free-play').onclick = () => setControl(false)
button('follow-play').onclick = () => setControl(true)
input('show-chords').onchange = refresh
input('manual-follow').onchange = () => {
  reselected = false
  songLyrics.setManualFollowing(input('manual-follow').checked)
  refresh()
}
function requestCue(index: number) {
  const score = songLyrics.score
  if (
    !songLyrics.tracking ||
    loading ||
    !score.request(index, running, songLyrics.manualFollowing)
  )
    return false
  reselected = false
  if (running) music.queueChord(score.cues[index].chord, index)
  songLyrics.showPosition(running ? songLyrics.line : undefined)
  refresh()
  return true
}
function seekLine(line: number) {
  if (
    !songLyrics.tracking ||
    loading ||
    songLyrics.score.pending !== null ||
    !songLyrics.lines[line]
  )
    return
  const index = songLyrics.score.firstOnLine(line)
  if (index !== undefined) requestCue(index)
  else {
    reselected = false
    songLyrics.showPosition(line)
    refresh()
  }
}
button('previous-cue').onclick = () => requestCue(songLyrics.score.current - 1)
button('next-cue').onclick = () => requestCue(songLyrics.score.current + 1)
el('lyrics-line').onclick = (e) => {
  const target = (e.target as Element).closest<HTMLElement>('[data-cue]')
  if (target) requestCue(Number(target.dataset.cue))
}
button('manual-locate').onclick = button('locate-cue').onclick = () => {
  openDialog('定位到曲谱')
  const list = document.createElement('div')
  list.className = 'cue-list'
  songLyrics.lines.forEach((line, i) => {
    const item = document.createElement('div')
    item.dataset.line = String(i)
    const number = document.createElement('button')
    number.textContent = String(i + 1)
    number.title = '定位到第 ' + (i + 1) + ' 行'
    const lyrics = document.createElement('div')
    renderLine(lyrics, line, songLyrics.score, i)
    item.append(number, lyrics)
    list.append(item)
  })
  list.onclick = (e) => {
    const target = e.target as Element
    const cue = target.closest<HTMLElement>('[data-cue]')
    const row = target.closest<HTMLElement>('[data-line]')
    if (!row) return
    if (cue) requestCue(Number(cue.dataset.cue))
    else seekLine(Number(row.dataset.line))
    dialog.close()
  }
  body.innerHTML = songLyrics.manualFollowing
    ? '<p class="editor-hint">点和弦或歌词定位。用和弦环选好对应和弦，再扫弦继续。</p>'
    : '<p class="editor-hint">点和弦定位，点歌词跳到该行。演奏中将在下一拍切换。</p>'
  body.append(list)
  list
    .querySelector('[data-cue="' + songLyrics.score.current + '"]')
    ?.scrollIntoView({ block: 'center' })
}
function choose(i: number) {
  if (songLyrics.following || !palette.slots[i] || loading) return
  const score = songLyrics.score
  reselected =
    songLyrics.manualFollowing &&
    !score.waitingForStrum &&
    same(chords()[i], score.cues[score.current].chord)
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
  reselected = false
  music.stop()
  songLyrics.score.pending = null
  camera?.resetGestures()
  running = false
  showInput('absent')
  queued = null
  queuedSection = null
  sectionBar = null
  phrase = ''
  fillQueued = false
  firstBeat = true
  songLyrics.setTransport(null)
  el('bar').textContent = '4/4 拍'
  document
    .querySelectorAll('.beat-group i,.follow-beats i')
    .forEach((b) => b.classList.remove('active'))
  refresh()
}
async function strum() {
  music.setVolume(+input('volume').value / 100)
  const score = songLyrics.manualFollowing ? songLyrics.score : undefined
  const target = score?.nextIndex
  const repeat = reselected
  reselected = false
  let played
  try {
    played = await music.strumOnce(chords()[active])
  } catch {
    notice('扫弦音源未就绪，请再试一次。')
  }
  if (
    played &&
    score === songLyrics.score &&
    target === score.nextIndex &&
    songLyrics.strummed(played, repeat)
  )
    refresh()
}
select('performance-mode').onchange = () => {
  stopPlayback()
  preferences.mode = select('performance-mode').value as PerformanceMode
  songLyrics.setMode(preferences.mode)
  camera?.resetGestures()
  effects.clear()
  if (preferences.mode === 'manual' && cameraActive) primeStrum()
  showPreferences()
  savePreferences()
  refresh()
}
async function play() {
  if (loading) return
  if (preferences.mode === 'manual') {
    // Keep the flash away from the lyric when there is no hand to anchor it.
    const wheel = el('wheel-wrap')
    effectAt(
      'palm',
      songLyrics.manualFollowing
        ? {
            x: wheel.offsetLeft + wheel.offsetWidth / 2,
            y: wheel.offsetTop,
          }
        : undefined,
    )
    await strum()
    return
  }
  if (running) {
    stopPlayback()
    return
  }
  loading = true
  camera?.resetGestures()
  refresh()
  notice('')
  firstBeat = true
  try {
    music.setVolume(+input('volume').value / 100)
    await music.start({
      chord: currentChord(),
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
  if (e.key === ' ' && songLyrics.manualFollowing) return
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
  const location = songLyrics.following ? null : stagePoint(p)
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
    n = Math.min(pageSize, palette.slots.length - offset),
    step = (2 * Math.PI) / n
  const a = (Math.atan2(dx, -dy) + 2 * Math.PI) % (2 * Math.PI)
  const i = offset + (Math.round(a / step) % n)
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
  showInput()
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
      control: () =>
        modalOpen() || loading
          ? 'blocked'
          : songLyrics.following
            ? 'follow'
            : preferences.mode,
      onFollowPalm: (p, ready, fired) => {
        const point = stagePoint(p)
        updateTrail('left', point)
        showInput(point ? (ready ? 'ready' : 'gather') : 'absent')
        if (
          fired &&
          point &&
          running &&
          requestCue(songLyrics.score.current + 1)
        )
          effects.burst('advance', point)
      },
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
          if (preferences.mode === 'manual') void strum()
          else fill(true)
          effectAt('palm', rightPoint)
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
    showInput()
  } catch (err) {
    cameraOff()
    notice(
      '摄像头未开启。' +
        (err instanceof Error ? err.message : String(err)) +
        (songLyrics.following
          ? '　可继续用左右方向键跟谱。'
          : '　可继续用数字键演奏。'),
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
  camera?.resetGestures()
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
    <dt>跟谱弹唱</dt><dd>导入带和弦的歌词后选「跟谱弹唱」。开始伴奏后，把左手放在画面左侧，轻握拳，看到「张掌换和弦」就张开手掌。下一拍换和弦，每次换和弦前先收手。← → 换和弦，↑ ↓ 换行，也可点歌词上的和弦或「定位」跳转。</dd>
    <dt>手动扫弦</dt><dd>左手选中的和弦立即生效。右手每收拢再张开一次，就扫一次弦。也可以点击「扫弦一次」，或用数字键选和弦、空格扫弦。</dd>
    <dt>和弦歌词</dt><dd>从「歌词与画面」导入 TXT、LRC 或 ChordPro，也可点「图片识谱」识别并拖动和弦校对。把 [Am7] 写在要换和弦的字前面，金色和弦会显示在歌词上方。自由选区左上角可拖动，右下角可缩放。</dd>
    <dt>配环与曲库</dt><dd>导入时可勾选「按谱配环」，也可在停止伴奏后从右侧配环。G/B 的最低音是 B。超过 9 格可按 [ 和 ] 翻页，用数字键选本页和弦。点「保存到曲库」保存当前曲谱和设置，下次从顶部「个人曲库」载入。</dd>
    <dt>按和弦翻行</dt><dd>手动扫弦导入带和弦的歌词后，依次扫出提示的和弦，歌词会跟着换行。选弦或弹错都不会翻行。同一和弦连扫保持原位，重选同一格再扫可推进到下一个同名和弦。点歌词上的和弦或「定位」可选起点。</dd>
    <dt>滚词与翻行</dt><dd>手动扫弦时，纯歌词或关闭「按和弦翻行」后可点「开始滚词」，用滑块调速。自动伴奏可选择「手动翻行」，用右手食指指向画面右侧窄条的上半或下半，每次一行。</dd>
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
    body.innerHTML = `<p class="editor-hint">依次选择根音、和弦类型和低音。每页最多 ${pageSize} 格，超出后用 [ 和 ] 翻页。</p>
    <div id="slots"></div>
    <div class="actions"><button id="add" class="dialog-action">添加一格</button><button id="reset" class="dialog-action">恢复七级</button><button id="apply" class="primary">应用</button></div>`
    const slots = el('slots')
    draft.forEach((slot, i) => {
      if (draft.length > pageSize && i % pageSize === 0) {
        const heading = document.createElement('small')
        heading.textContent = '第 ' + (i / pageSize + 1) + ' 页'
        slots.append(heading)
      }
      const row = document.createElement('div')
      row.className = 'editor-row'
      const label = document.createElement('strong')
      const update = () => {
        label.textContent = chordLabel(
          chordFor(draft[i], palette.key, palette.mode),
        )
      }
      update()
      row.append(label)
      const dropdown = (id: string, name: string) => {
        const control = document.createElement('select')
        control.dataset[id] = String(i)
        control.setAttribute('aria-label', '第 ' + (i + 1) + ' 格' + name)
        row.append(control)
        return control
      }
      const root = dropdown('degree', '根音和级数')
      const type = dropdown('quality', '和弦类型')
      const bass = dropdown('bass', '低音')
      bass.add(new Option('根音', ''))
      const original = (relativeRoot(slot, palette.mode) + 12) % 12
      for (let delta = 0; delta < 12; delta++) {
        const pitch = (palette.key + delta) % 12
        const position = slotFor(
          {
            root: pitch,
            quality: 'maj',
            flat: pitch === 6 ? false : undefined,
          },
          palette.key,
          palette.mode,
        )
        const name =
          delta === original ? pitchName(pitch, slot.flat) : pitchName(pitch)
        const degree =
          delta === original ? { ...slot, quality: 'maj' as const } : position
        root.add(new Option(name + ' · ' + degreeLabel(degree), String(delta)))
        bass.add(
          new Option(
            '/ ' +
              pitchName(pitch, delta === slot.bass ? slot.bassFlat : undefined),
            String(delta),
          ),
        )
      }
      root.value = String(original)
      bass.value = slot.bass === undefined ? '' : String(slot.bass)
      for (const q of Object.keys(types) as Quality[])
        type.add(new Option((suffix(q) || 'maj') + ' · ' + types[q][0], q))
      type.value = slot.quality
      root.onchange = () => {
        const pitch = (palette.key + Number(root.value)) % 12
        draft[i] = slotFor(
          {
            ...chordFor(draft[i], palette.key, palette.mode),
            root: pitch,
            flat:
              Number(root.value) === original
                ? slot.flat
                : pitch === 6
                  ? false
                  : undefined,
          },
          palette.key,
          palette.mode,
        )
        update()
      }
      type.onchange = () => {
        draft[i].quality = type.value as Quality
        update()
      }
      bass.onchange = () => {
        draft[i].bass = bass.value === '' ? undefined : Number(bass.value)
        draft[i].bassFlat =
          draft[i].bass === slot.bass ? slot.bassFlat : undefined
        update()
      }
      const remove = document.createElement('button')
      remove.dataset.delete = String(i)
      remove.setAttribute('aria-label', '移除第 ' + (i + 1) + ' 格')
      remove.textContent = '移除'
      remove.disabled = draft.length === 1
      remove.onclick = () => {
        draft.splice(i, 1)
        render()
      }
      row.append(remove)
      slots.append(row)
    })
    button('add').onclick = () => {
      draft.push({ degree: 0, quality: '7' })
      render()
      button('add').scrollIntoView({ block: 'nearest' })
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
function loadSong(entry: Entry) {
  notice('')
  stopPlayback()
  preferences.mode = entry.mode
  camera?.resetGestures()
  effects.clear()
  if (entry.mode === 'manual' && cameraActive) primeStrum()
  showPreferences()
  savePreferences()
  section = entry.section
  select('style').value = entry.style
  input('bpm').value = String(entry.bpm)
  el('speed').textContent = entry.bpm + ' BPM'
  songLyrics.setMode(entry.mode)
  setSong(entry.text, entry.name, entry.id, entry.lyrics)
  applyPalette(entry.palette)
  dialog.close()
}
function applyPalette(next: Palette) {
  Object.assign(palette, next)
  redraw()
  save()
}
function setSong(
  text: string,
  name: string,
  id?: string,
  options?: Entry['lyrics'],
) {
  reselected = false
  lyricText = text
  songName = name
  songId = id
  el('song-name').textContent = name
  songLyrics.setText(text, options)
  refresh()
}
function library() {
  if (loading) return
  openDialog('个人曲库')
  openLibrary(
    body,
    {
      name: songName,
      text: lyricText,
      palette,
      bpm: +input('bpm').value,
      style: select('style').value as Style,
      section,
      mode: preferences.mode,
      lyrics: songLyrics.settings(),
    },
    songId,
    loadSong,
    (id, name) => {
      songId = id
      songName = name
      el('song-name').textContent = name
    },
  )
}
button('library').onclick = button('save-song').onclick = library
button('lyrics-btn').onclick = () => openLyrics(false)
button('fit-wheel').onclick = () => openLyrics(true)
function openLyrics(fit: boolean) {
  openDialog('歌词与画面')
  body.innerHTML = `
    <button type="button" id="scan-open" class="dialog-action">图片识谱　<span>从谱图生成 ChordPro →</span></button>
    <label for="lyrics-file">导入 TXT、LRC 或 ChordPro 和弦歌词</label>
    <input id="lyrics-file" type="file" accept=".txt,.lrc,.cho,.chopro,.chordpro,.chord,.crd,.pro,text/plain">
    <label for="lyrics-text">歌词 · 每行一句，和弦写在对应字前</label>
    <textarea id="lyrics-text" placeholder="[C]窗边的风[G/B]轻轻吹过&#10;[Am7]远处的灯[F]慢慢亮了"></textarea>
    <div id="lyric-summary" role="status"></div>
    <div id="lyric-preview" hidden></div>
    <section id="fit-preview" hidden>
      <label class="switch-label" id="import-follow-wrap"><input type="checkbox" id="import-follow">跟谱弹唱 · 左手轻握再张掌换和弦</label>
      <label class="switch-label"><input type="checkbox" id="auto-wheel">按谱配环<span id="fit-count"></span></label>
      <div id="fit-names"></div>
      <small id="fit-hint"></small>
      <small id="fit-warning"></small>
    </section>
    <label for="filter">摄像头滤镜</label>
    <select id="filter"><option value="none">原色</option><option value="grayscale(1) contrast(1.35)">黑白</option><option value="sepia(.7)">暖调</option></select>
    <div class="actions"><button class="primary" id="lyrics-apply">应用</button></div>`
  const area = el<HTMLTextAreaElement>('lyrics-text')
  const auto = input('auto-wheel')
  const follow = input('import-follow')
  follow.checked = songLyrics.following && !fit
  auto.checked = fit
  let filename: string | undefined
  const scan = button('scan-open')
  scan.onclick = async () => {
    scan.disabled = true
    try {
      const { openScore } = await import('./score-editor')
      if (dialog.open && scan.isConnected)
        openScore((source, title, configure) => {
          filename = title
          auto.checked = configure
          if (configure) follow.checked = false
          area.value = source
          updatePreview()
          button('lyrics-apply').click()
        }, !running && !loading)
    } catch {
      el('lyric-summary').textContent = '图片识谱加载失败，请刷新重试。'
    } finally {
      scan.disabled = false
    }
  }
  const preview = el('lyric-preview')
  const summary = el('lyric-summary')
  const updatePreview = () => {
    const song = parseLyrics(area.value)
    const { lines, title } = song
    const sample = lines.find((line) => line.chords.length)
    preview.hidden = !sample
    renderLine(preview, sample)
    const plan = planPalette(song, palette)
    const count = plan.chords.length
    const pages = Math.ceil(count / pageSize)
    el('fit-preview').hidden = !sample
    auto.disabled = !count || running || loading
    el('import-follow-wrap').hidden = preferences.mode !== 'auto' || !count
    follow.disabled = auto.disabled || preferences.mode !== 'auto'
    if (!count) follow.checked = false
    if (auto.disabled) auto.checked = false
    el('fit-count').textContent =
      count + ' 格' + (pages > 1 ? ' · ' + pages + ' 页' : '')
    el('fit-names').textContent = plan.chords.map(chordLabel).join('　')
    el('fit-hint').textContent =
      running || loading
        ? '停止伴奏后可配环。'
        : !count
          ? '没有可用的和弦，保留原环。'
          : auto.checked
            ? '应用后将替换当前和弦环，按首次出现的顺序排列。调性为 ' +
              notes[plan.palette.key] +
              (plan.palette.mode === 'major' ? ' 大调' : ' 小调') +
              '。'
            : '勾选后按出现顺序替换当前和弦环。'
    el('fit-warning').textContent = plan.unsupported.length
      ? '仅显示在歌词中，暂不支持演奏的和弦有 ' + plan.unsupported.join('、')
      : ''
    if (follow.checked)
      el('fit-hint').textContent =
        '按原谱顺序演奏，重复和弦也会逐个推进。原和弦环保留。'
    button('lyrics-apply').textContent = auto.checked
      ? '应用并配环'
      : follow.checked
        ? '应用并跟谱'
        : '应用'
    summary.textContent = sample
      ? [
          title,
          lines.length + ' 行',
          preferences.mode === 'manual' && count
            ? '可按扫出的和弦自动翻行'
            : '演奏时由你控制换和弦',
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
  auto.onchange = () => {
    if (auto.checked) follow.checked = false
    updatePreview()
  }
  follow.onchange = () => {
    if (follow.checked) auto.checked = false
    updatePreview()
  }
  updatePreview()
  select('filter').value = video.style.filter || 'none'
  const picker = input('lyrics-file')
  picker.onchange = async () => {
    const file = picker.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      if (!area.isConnected || picker.files?.[0] !== file) return
      filename = file.name.replace(/\.[^.]+$/, '')
      area.value = text
      updatePreview()
    } catch {
      summary.textContent = '歌词文件读取失败，请重新选择。'
    }
  }
  button('lyrics-apply').onclick = () => {
    const song = parseLyrics(area.value)
    const plan = planPalette(song, palette)
    const existing =
      filename === undefined &&
      !!song.lines.length &&
      (!song.title || song.title === parseLyrics(lyricText).title)
    const name =
      existing && songId
        ? songName
        : song.title ||
          filename ||
          (existing && songName) ||
          song.lines[0]?.text.slice(0, 26) ||
          (song.lines.length ? '未命名曲谱' : '')
    notice('')
    if (songLyrics.following && area.value !== lyricText) stopPlayback()
    setSong(area.value, name, existing ? songId : undefined)
    if (!running && !loading && preferences.mode === 'auto')
      setControl(follow.checked)
    if (auto.checked && !running && !loading && plan.chords.length)
      applyPalette(plan.palette)
    if (plan.unsupported.length)
      notice('仅作歌词提示的和弦有 ' + plan.unsupported.join('、'))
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
  if (
    songLyrics.tracking &&
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(e.key)
  ) {
    e.preventDefault()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
      seekLine(songLyrics.line + (e.key === 'ArrowDown' ? 1 : -1))
    else
      requestCue(
        e.key === 'Home'
          ? 0
          : songLyrics.score.current + (e.key === 'ArrowRight' ? 1 : -1),
      )
    return
  }
  if (/^[1-9]$/.test(e.key)) choose(offset + +e.key - 1)
  else if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
    if (!songLyrics.following && palette.slots.length > pageSize)
      showPage(offset / pageSize + (e.code === 'BracketLeft' ? -1 : 1))
  } else if (
    e.code === 'Space' &&
    (songLyrics.tracking || !(e.target as Element).closest('button,a'))
  ) {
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
