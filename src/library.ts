import { isPalette, notes, type Palette } from './palette.ts'
import type { Section, Style } from './music'
import type { LyricOptions, PerformanceMode } from './song-lyrics'

export type Song = {
  name: string
  text: string
  palette: Palette
  bpm: number
  style: Style
  section: Section
  mode: PerformanceMode
  lyrics: LyricOptions
}
export type Entry = Song & { id: string; updated: number }
const prefix = 'chordhalo.library.v1.'

export function validEntry(data: unknown): data is Entry {
  const e = data as Entry
  return (
    !!e &&
    typeof e.id === 'string' &&
    !!e.id &&
    Number.isFinite(e.updated) &&
    typeof e.name === 'string' &&
    !!e.name.trim() &&
    typeof e.text === 'string' &&
    !!e.text.trim() &&
    isPalette(e.palette) &&
    Number.isInteger(e.bpm) &&
    e.bpm >= 45 &&
    e.bpm <= 180 &&
    (e.style === 'fingerpick' || e.style === 'strum') &&
    (e.section === 'A' || e.section === 'B') &&
    (e.mode === 'manual' || e.mode === 'auto') &&
    (e.lyrics?.layout === 'free' || e.lyrics?.layout === 'single') &&
    (e.lyrics.follow === undefined || typeof e.lyrics.follow === 'boolean') &&
    (e.lyrics.manualFollow === undefined ||
      typeof e.lyrics.manualFollow === 'boolean') &&
    (e.lyrics.showChords === undefined ||
      typeof e.lyrics.showChords === 'boolean') &&
    ['auto', 'hand', 'timed'].includes(e.lyrics.scroll) &&
    Number.isInteger(e.lyrics.rate) &&
    e.lyrics.rate >= 4 &&
    e.lyrics.rate <= 60
  )
}

// Separate keys keep editing one song independent of other songs and tabs.
export function readLibrary(storage: Storage) {
  const songs: Entry[] = []
  let skipped = 0
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key?.startsWith(prefix)) continue
    const value = storage.getItem(key)
    try {
      const song = JSON.parse(value ?? 'null')
      if (!validEntry(song) || key !== prefix + song.id) skipped++
      else songs.push(song)
    } catch {
      skipped++
    }
  }
  return { songs: songs.sort((a, b) => b.updated - a.updated), skipped }
}

export function saveSong(
  storage: Storage,
  song: Song,
  id: string = crypto.randomUUID?.() ??
    crypto.getRandomValues(new Uint32Array(4)).join('-'),
) {
  const entry = { ...song, id, updated: Date.now() }
  if (!validEntry(entry)) throw new Error('请检查曲名和曲谱内容。')
  storage.setItem(prefix + id, JSON.stringify(entry))
  return entry
}

export function openLibrary(
  body: HTMLElement,
  current: Song,
  activeId: string | undefined,
  onSelect: (entry: Entry) => void,
  onChange: (id: string | undefined, name: string) => void,
) {
  body.innerHTML = `<div class="book">
    <p>曲谱和演奏设置保存在当前浏览器。清除网站数据会移除曲库，请保留原谱。</p>
    <form id="book-form">
      <label for="book-name">保存当前曲谱</label>
      <div class="book-row">
        <input id="book-name" required placeholder="输入曲名" autocomplete="off">
        <button type="button" class="dialog-action" id="book-copy">另存</button>
        <button id="book-save" class="primary">保存</button>
      </div>
      <small>包含歌词、和弦环、速度、伴奏模式、段落与滚词设置。</small>
    </form>
    <p id="book-empty" hidden>先从「歌词与画面」导入曲谱，就能将它保存在这里。</p>
    <div role="status" id="book-message"></div>
    <div class="book-row"><strong id="book-count"></strong>
      <input type="search" id="book-search" aria-label="搜索曲名" placeholder="搜索曲名"></div>
    <div id="book-list"></div>
  </div>`
  const get = <T extends HTMLElement = HTMLElement>(id: string) =>
    body.querySelector<T>('#book-' + id)!
  const form = get<HTMLFormElement>('form')
  const name = get<HTMLInputElement>('name')
  const search = get<HTMLInputElement>('search')
  const message = get('message')
  const list = get('list')
  let entries: Entry[] = []
  form.hidden = !current.text.trim()
  get('empty').hidden = !form.hidden
  name.value = current.name
  const error = () => {
    message.textContent = '无法访问曲库，请检查浏览器存储权限与剩余空间。'
  }
  function refresh() {
    try {
      const { songs, skipped } = readLibrary(localStorage)
      entries = songs
      if (skipped)
        message.textContent += ' 有 ' + skipped + ' 首数据异常，已跳过。'
    } catch {
      error()
      form.hidden = true
      return
    }
    if (!entries.some((e) => e.id === activeId)) activeId = undefined
    get('copy').hidden = !activeId
    get('save').textContent = activeId ? '更新' : '保存'
    get('count').textContent = '我的曲谱 · ' + entries.length
    render()
  }
  function save(id?: string) {
    if (!name.value.trim()) {
      message.textContent = '请先填写曲名。'
      name.focus()
      return
    }
    try {
      const entry = saveSong(
        localStorage,
        { ...current, name: name.value.trim() },
        id,
      )
      activeId = entry.id
      onChange(activeId, entry.name)
      message.textContent =
        (id ? '已更新' : '已保存') + '《' + entry.name + '》'
      search.value = ''
      refresh()
    } catch {
      error()
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    save(activeId)
  }
  get('copy').onclick = () => save()
  search.oninput = render
  function render() {
    list.replaceChildren()
    const query = search.value.trim().toLowerCase()
    for (const entry of entries) {
      if (!entry.name.toLowerCase().includes(query)) continue
      const row = document.createElement('div')
      row.className = 'book-row book-entry'
      row.innerHTML =
        '<div><strong></strong><small></small></div><button class="dialog-action load-song">载入</button><button class="delete-song">删除</button>'
      row.querySelector('strong')!.textContent = entry.name
      row.classList.toggle('current-song', entry.id === activeId)
      row.querySelector('small')!.textContent = [
        notes[entry.palette.key] +
          (entry.palette.mode === 'minor' ? ' 小调' : ' 大调'),
        entry.palette.slots.length + ' 格',
        entry.mode === 'manual'
          ? '手动扫弦'
          : (entry.lyrics.follow ? '跟谱弹唱 · ' : '') +
            (entry.style === 'strum' ? '轻快扫弦' : '民谣分解') +
            ' ' +
            entry.bpm +
            ' BPM',
        new Date(entry.updated).toLocaleDateString(),
      ].join(' · ')
      row.querySelector<HTMLButtonElement>('.load-song')!.onclick = () =>
        onSelect(entry)
      const remove = row.querySelector<HTMLButtonElement>('.delete-song')!
      remove.onclick = () => {
        if (!window.confirm('从本机曲库删除《' + entry.name + '》？')) return
        try {
          localStorage.removeItem(prefix + entry.id)
          if (entry.id === activeId) {
            activeId = undefined
            onChange(undefined, name.value)
          }
          message.textContent = '已删除《' + entry.name + '》'
          refresh()
        } catch {
          error()
        }
      }
      list.append(row)
    }
    if (!list.childElementCount)
      list.textContent = query ? '没有匹配的曲谱。' : '还没有保存曲谱。'
  }
  refresh()
}
