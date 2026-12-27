import './score-editor.css'
import { chordName, parseLine, parseLyrics } from './lyrics'
import { chordPro, moveChord, type Region, type ScanRow } from './score'

const template = `
  <form method="dialog" class="dialog-head">
    <h2 id="scan-title">图片识谱</h2><button aria-label="关闭识谱">✕</button>
  </form>
  <div class="scan-columns">
    <section class="scan-source">
      <div class="scan-bar">
        <strong>原始谱图</strong>
        <input id="score-file" hidden type="file" accept="image/png,image/jpeg,image/webp,image/bmp">
        <button id="scan-pick" class="dialog-action">选择图片</button>
        <button id="scan-zoom" class="dialog-action" disabled>放大</button>
        <button id="scan-reset" class="dialog-action" disabled>恢复整图</button>
      </div>
      <div id="scan-paper">
        <button id="scan-drop"><b>＋</b>选择或拖入谱图<small>支持 JPG、PNG、WebP，也可以粘贴截图</small></button>
        <div id="scan-image" hidden>
          <canvas></canvas><div id="scan-region" hidden></div><div id="scan-highlight" hidden></div>
        </div>
      </div>
      <div class="scan-bar"><span>拖动框选范围</span>
        <label class="switch-label" id="append-wrap" hidden><input type="checkbox" id="scan-append">追加到末尾</label>
        <button id="scan-run" class="primary" disabled>开始识别</button></div>
    </section>
    <section class="scan-correction">
      <div class="scan-bar"><strong>校对和弦</strong><span id="scan-count"></span>
        <button id="scan-undo" class="dialog-action" disabled>撤销</button></div>
      <p>拖动和弦到对应的字，可跨行移动。点字添加，点和弦修改，点行号定位原文。</p>
      <div id="scan-grid"></div>
      <form id="scan-edit" hidden>
        <input id="scan-name" placeholder="如 Am7" aria-label="和弦名" maxlength="25" required>
        <button class="primary">确定</button><button type="button" id="scan-delete">删除</button>
        <button type="button" id="scan-cancel">取消</button>
      </form>
      <label for="scan-text">ChordPro 原文 · 可直接编辑歌词和分行</label>
      <textarea id="scan-text" spellcheck="false" placeholder="识别结果会显示在这里，也可以手动输入 [C]歌词"></textarea>
    </section>
  </div>
  <div class="scan-bar scan-footer">
    <span id="scan-status" role="status">识别在本机完成，图片不会上传。</span>
    <label class="switch-label"><input type="checkbox" id="scan-wheel">按谱配环</label>
    <button id="scan-export" class="dialog-action" disabled>导出 ChordPro</button>
    <button id="scan-apply" class="primary" disabled>导入弹唱台</button>
  </div>`

export function openScore(
  apply: (source: string, title: string, fit: boolean) => void,
  canFit = true,
) {
  const modal = document.createElement('dialog')
  modal.id = 'score-dialog'
  modal.setAttribute('aria-labelledby', 'scan-title')
  modal.innerHTML = template
  document.body.append(modal)
  const get = <T extends HTMLElement = HTMLElement>(id: string) =>
    modal.querySelector<T>('#' + id)!
  const button = (id: string) => get<HTMLButtonElement>('scan-' + id)
  const file = get<HTMLInputElement>('score-file')
  const paper = get('scan-paper'),
    holder = get('scan-image')
  const canvas = holder.querySelector('canvas')!
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const region = get('scan-region'),
    highlight = get('scan-highlight')
  const grid = get('scan-grid'),
    status = get('scan-status')
  const raw = get<HTMLTextAreaElement>('scan-text')
  const append = get<HTMLInputElement>('scan-append')
  const wheel = get<HTMLInputElement>('scan-wheel')
  wheel.disabled = !canFit
  if (!canFit) wheel.parentElement!.title = '停止伴奏后可按谱配环'
  const form = get<HTMLFormElement>('scan-edit'),
    name = get<HTMLInputElement>('scan-name')
  let worker: Worker | undefined
  let busy = false,
    reading = false,
    generation = 0,
    title = '和弦歌词'
  let firstRow = 0
  let crop: Region | undefined
  let original: ScanRow[] = []
  let lines: ReturnType<typeof parseLine>[] = []
  let saved = ''
  const history: string[] = []

  function controls() {
    const valid = !busy && parseLyrics(raw.value).lines.length > 0
    button('apply').disabled = button('export').disabled = !valid
    button('undo').disabled = busy || !history.length
    button('reset').disabled = busy || !crop
    button('pick').disabled = busy
    button('zoom').disabled = holder.hidden
    button('run').disabled = holder.hidden || reading
    get('append-wrap').hidden = !raw.value.trim()
    append.disabled = busy
    button('run').textContent = busy ? '停止识别' : '开始识别'
    raw.disabled = busy
    grid.inert = busy
  }
  function showBox(el: HTMLElement, b?: Region) {
    el.hidden = !b
    if (!b) return
    el.style.left = (b.x / canvas.width) * 100 + '%'
    el.style.top = (b.y / canvas.height) * 100 + '%'
    el.style.width = (b.w / canvas.width) * 100 + '%'
    el.style.height = (b.h / canvas.height) * 100 + '%'
  }
  function focusRow(index: number) {
    const r = original[index - firstRow]?.region
    if (!r) {
      highlight.hidden = true
      return
    }
    showBox(highlight, r)
    const offset = highlight.offsetTop
    if (
      offset < paper.scrollTop ||
      offset + highlight.offsetHeight > paper.scrollTop + paper.clientHeight
    )
      paper.scrollTop = offset - paper.clientHeight * 0.25
    if (
      highlight.offsetLeft < paper.scrollLeft ||
      highlight.offsetLeft > paper.scrollLeft + paper.clientWidth
    )
      paper.scrollLeft = highlight.offsetLeft - 10
  }
  function setCrop(r?: Region) {
    crop = r
    showBox(region, r)
    highlight.hidden = true
    controls()
  }
  function position(e: PointerEvent) {
    const r = canvas.getBoundingClientRect()
    return {
      x: Math.round(
        Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * canvas.width,
      ),
      y: Math.round(
        Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) *
          canvas.height,
      ),
    }
  }
  canvas.onpointerdown = (e) => {
    if (busy || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    const first = position(e)
    const box = (event: PointerEvent) => {
      const p = position(event)
      return {
        x: Math.min(first.x, p.x),
        y: Math.min(first.y, p.y),
        w: Math.abs(first.x - p.x),
        h: Math.abs(first.y - p.y),
      }
    }
    canvas.onpointermove = (event) => showBox(region, box(event))
    canvas.onpointerup = (event) => {
      const r = box(event)
      if (r.w >= 32 && r.h >= 24) setCrop(r)
    }
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = null
      canvas.onpointerup = null
      showBox(region, crop)
    }
  }
  button('reset').onclick = () => setCrop()
  function zoom(enlarged: boolean) {
    holder.style.width = enlarged ? '200%' : '100%'
    button('zoom').textContent = enlarged ? '缩小' : '放大'
  }
  button('zoom').onclick = () => zoom(holder.style.width !== '200%')
  async function loadImage(image: File) {
    if (busy) return
    const id = ++generation
    reading = true
    controls()
    try {
      const bitmap = await createImageBitmap(image)
      if (id !== generation) {
        bitmap.close()
        return
      }
      const scale = Math.min(
        1,
        8192 / Math.max(bitmap.width, bitmap.height),
        Math.sqrt(12000000 / (bitmap.width * bitmap.height)),
      )
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      title = image.name.replace(/\.[^.]+$/, '') || '和弦歌词'
      button('drop').hidden = true
      holder.hidden = false
      original = []
      zoom(false)
      paper.scrollTop = 0
      paper.scrollLeft = 0
      setCrop()
      status.textContent = '可直接识别整图，或框选一段。识别成功后可撤销。'
    } catch {
      status.textContent = '无法读取图片，请尝试 JPG、PNG 或 WebP。'
    } finally {
      if (id === generation) {
        reading = false
        controls()
      }
    }
  }
  button('pick').onclick = button('drop').onclick = () => file.click()
  file.onchange = () => {
    if (file.files?.[0]) void loadImage(file.files[0])
    file.value = ''
  }
  modal.ondragover = (e) => e.preventDefault()
  modal.ondrop = (e) => {
    e.preventDefault()
    const f = e.dataTransfer?.files[0]
    if (f) void loadImage(f)
  }
  modal.onpaste = (e) => {
    const f = e.clipboardData?.files[0]
    if (f) {
      e.preventDefault()
      void loadImage(f)
    }
  }

  function stop(message: string) {
    worker?.terminate()
    worker = undefined
    busy = false
    status.textContent = message
    controls()
  }
  button('run').onclick = () => {
    if (busy) {
      stop('已停止识别，原有内容已保留。')
      return
    }
    const box = crop ?? { x: 0, y: 0, w: canvas.width, h: canvas.height }
    busy = true
    controls()
    form.hidden = true
    status.textContent = '正在本机加载识别模型…'
    try {
      const image = ctx.getImageData(box.x, box.y, box.w, box.h)
      const current = new Worker(
        new URL('./score-worker.ts', import.meta.url),
        { type: 'module' },
      )
      worker = current
      current.onerror = () => {
        if (worker === current) stop('识别模块启动失败，请刷新重试。')
      }
      current.onmessage = ({ data }) => {
        if (worker !== current) return
        if (data.total) {
          status.textContent = '正在识别　' + data.done + ' / ' + data.total
          return
        }
        if (!data.rows?.length) {
          stop(data.error || '未识别到文字，请框选更清晰的区域。')
          return
        }
        original = data.rows
        for (const r of original) {
          r.region.x += box.x
          r.region.y += box.y
        }
        const prefix =
          append.checked && raw.value.trim() ? raw.value.trimEnd() + '\n' : ''
        firstRow = prefix ? prefix.split('\n').length - 1 : 0
        change(prefix + original.map((r) => r.source).join('\n'))
        grid.scrollTop = prefix
          ? ((grid.children[firstRow] as HTMLElement)?.offsetTop ?? 0)
          : 0
        raw.scrollTop = prefix
          ? firstRow * parseFloat(getComputedStyle(raw).lineHeight)
          : 0
        focusRow(firstRow)
        const review = original.filter((r) => r.review).length
        const kind = data.staffCount
          ? '已定位 ' + data.staffCount + ' 组六线谱。'
          : '已生成草稿。'
        stop(
          kind +
            (review
              ? '标星的 ' + review + ' 行建议优先核对。'
              : '请对照原图检查和弦和歌词。'),
        )
      }
      const base = new URL(
        import.meta.env.BASE_URL + 'models/',
        document.baseURI,
      ).href
      current.postMessage({ image, base }, [image.data.buffer])
    } catch {
      stop('无法启动识别，请缩小选区后重试。')
    }
  }
  function change(value: string, remember = true) {
    if (remember && saved !== value) {
      history.push(saved)
      if (history.length > 60) history.shift()
    }
    saved = value
    if (raw.value !== value) raw.value = value
    form.hidden = true
    lines = value.split('\n').map(parseLine)
    const fragment = document.createDocumentFragment()
    let marks = 0,
      count = 0
    for (const [i, line] of lines.entries()) {
      if (!line.text && !line.chords.length) continue
      count++
      marks += line.chords.length
      const row = document.createElement('div')
      row.className = 'scan-row'
      const number = document.createElement('button')
      number.className = 'scan-index'
      const review = original[i - firstRow]?.review
      number.textContent = String(i + 1).padStart(2, '0') + (review ? ' *' : '')
      if (review) number.classList.add('review')
      number.title = '定位原图和原文'
      number.onclick = () => {
        focusRow(i)
        const start =
          value.split('\n').slice(0, i).join('\n').length + (i ? 1 : 0)
        raw.focus()
        raw.setSelectionRange(start, start + value.split('\n')[i].length)
      }
      const cells = document.createElement('div')
      cells.className = 'scan-cells'
      let offset = 0
      let latin: HTMLElement | undefined
      for (const char of [...line.text, '']) {
        const cell = document.createElement('span')
        cell.className = 'scan-cell'
        cell.dataset.row = String(i)
        cell.dataset.offset = String(offset)
        const at = offset
        const marks = document.createElement('span')
        line.chords.forEach((mark, j) => {
          if (mark.offset !== at) return
          const chip = document.createElement('button')
          chip.className = 'scan-chord'
          chip.textContent = mark.name
          chip.title = '拖动换位置，点击编辑，左右键微调'
          chip.onpointerdown = (e) => drag(e, i, j)
          chip.onclick = () => edit(i, at, j)
          chip.onkeydown = (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            const targets = Array.from(
              cells.querySelectorAll<HTMLElement>('.scan-cell'),
            )
            const target =
              targets[targets.indexOf(cell) + (e.key === 'ArrowLeft' ? -1 : 1)]
            if (!target) return
            const index = Number(target.dataset.offset)
            moveChord(lines, i, j, i, index)
            commit()
            grid
              .querySelector<HTMLButtonElement>(
                '[data-row="' +
                  i +
                  '"][data-offset="' +
                  index +
                  '"] .scan-chord:last-child',
              )
              ?.focus()
          }
          marks.append(chip)
        })
        const letter = document.createElement('button')
        letter.className = 'scan-letter'
        letter.textContent = char || '＋'
        letter.title = '在这里添加和弦'
        letter.onclick = () => edit(i, at)
        cell.append(marks, letter)
        if (/[a-z'’]/i.test(char)) {
          if (!latin) {
            latin = document.createElement('span')
            latin.className = 'scan-word'
            cells.append(latin)
          }
          latin.append(cell)
        } else {
          latin = undefined
          cells.append(cell)
        }
        offset += char.length
      }
      row.append(number, cells)
      row.onmouseenter = () => focusRow(i)
      fragment.append(row)
    }
    grid.replaceChildren(fragment)
    get('scan-count').textContent = count + ' 行 · ' + marks + ' 个和弦'
    controls()
  }
  function commit() {
    change(lines.map(chordPro).join('\n'))
  }
  function edit(i: number, offset: number, j?: number) {
    focusRow(i)
    form.hidden = false
    name.value = j === undefined ? '' : lines[i].chords[j].name
    name.setCustomValidity('')
    name.oninput = () => name.setCustomValidity('')
    name.focus()
    name.select()
    button('delete').hidden = j === undefined
    button('delete').onclick = () => {
      if (j !== undefined) lines[i].chords.splice(j, 1)
      commit()
    }
    form.onsubmit = (e) => {
      e.preventDefault()
      const label = name.value.trim()
      if (!chordName.test(label)) {
        name.setCustomValidity('请填写和弦名，如 C、Am7、G/B。')
        name.reportValidity()
        return
      }
      if (j === undefined) lines[i].chords.push({ offset, name: label })
      else lines[i].chords[j].name = label
      commit()
    }
  }
  function drag(e: PointerEvent, i: number, j: number) {
    if (e.button !== 0 || !e.isPrimary) return
    const chip = e.currentTarget as HTMLElement
    const id = e.pointerId
    chip.setPointerCapture(id)
    let ghost: HTMLElement | undefined,
      target: HTMLElement | null = null
    const clear = () => {
      chip.onpointermove = chip.onpointerup = chip.onlostpointercapture = null
      ghost?.remove()
      target?.classList.remove('landing')
    }
    chip.onpointermove = (event) => {
      if (!ghost) {
        if (
          Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) < 4
        )
          return
        ghost = document.createElement('span')
        ghost.className = 'scan-chord scan-ghost'
        ghost.textContent = lines[i].chords[j].name
        modal.append(ghost)
      }
      ghost.style.left = event.clientX + 'px'
      ghost.style.top = event.clientY + 'px'
      target?.classList.remove('landing')
      target =
        document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('.scan-cell') ?? null
      target?.classList.add('landing')
      const rect = grid.getBoundingClientRect()
      if (event.clientY > rect.bottom - 14) grid.scrollTop += 10
      if (event.clientY < rect.top + 14) grid.scrollTop -= 10
    }
    chip.onpointerup = () => {
      clear()
      if (!ghost) return
      chip.onclick = null
      if (target) {
        moveChord(
          lines,
          i,
          j,
          Number(target.dataset.row),
          Number(target.dataset.offset),
        )
        commit()
      } else change(saved, false)
    }
    chip.onlostpointercapture = clear
  }
  button('cancel').onclick = () => {
    form.hidden = true
  }
  button('undo').onclick = () => {
    if (history.length) change(history.pop()!, false)
  }
  raw.oninput = () => change(raw.value)
  button('export').onclick = () => {
    const a = document.createElement('a')
    a.download = title + '.cho'
    a.href = URL.createObjectURL(
      new Blob([raw.value.trim() + '\n'], { type: 'text/plain;charset=utf-8' }),
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
  button('apply').onclick = () => {
    modal.close()
    apply(raw.value.trim(), title, wheel.checked)
  }
  modal.onclose = () => {
    generation++
    worker?.terminate()
    modal.remove()
  }
  modal.showModal()
}
