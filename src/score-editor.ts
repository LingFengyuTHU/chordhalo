import './score-editor.css'
import { chordName, parseLine, parseLyrics } from './lyrics'
import { chordPro, moveChord, type Region, type ScanRow } from './score'

const pageLimit = 5
type Page = { id: number; file: File; crop?: Region; problem?: string }
type Origin = { pageId: number; region: Region; review: boolean }
type Draft = { value: string; origins: (Origin | undefined)[]; title: string }

const template = `
  <form method="dialog" class="dialog-head">
    <h2 id="scan-title">图片识谱</h2><button aria-label="关闭识谱">✕</button>
  </form>
  <div class="scan-columns">
    <section class="scan-source">
      <div class="scan-bar">
        <strong>原始谱图</strong>
        <input id="score-file" hidden type="file" multiple accept="image/png,image/jpeg,image/webp,image/bmp">
        <button id="scan-pick" class="dialog-action">选择图片</button>
        <button id="scan-add" class="dialog-action" hidden>＋ 加页</button>
        <button id="scan-zoom" class="dialog-action" disabled>放大</button>
        <button id="scan-reset" class="dialog-action" disabled>恢复整图</button>
      </div>
      <div id="scan-pages" hidden>
        <div id="scan-tabs" role="group" aria-label="选择预览页"></div>
        <span id="scan-filename"></span>
        <button id="scan-earlier" title="将当前页前移">前移</button>
        <button id="scan-later" title="将当前页后移">后移</button>
        <button id="scan-remove" title="移除当前图片">移除</button>
      </div>
      <div id="scan-paper">
        <button id="scan-drop"><b>＋</b>选择或拖入谱图<small>一次最多 ${pageLimit} 张，按页序合并</small><small>支持 JPG、PNG、WebP，也可粘贴截图</small></button>
        <div id="scan-unreadable" hidden>图片无法读取，请移除或重新选择。</div>
        <div id="scan-image" hidden>
          <canvas></canvas><div id="scan-region" hidden></div><div id="scan-highlight" hidden></div>
        </div>
      </div>
      <div class="scan-bar"><span id="scan-step" aria-live="polite">拖动框选范围</span>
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
  let reading = false,
    generation = 0,
    nextId = 0
  let pages: Page[] = []
  let selected: Page | undefined
  let batchScanned = false
  let lines: ReturnType<typeof parseLine>[] = []
  let draft: Draft = { value: '', origins: [], title: '和弦歌词' }
  const history: Draft[] = []

  function controls() {
    const busy = !!worker
    const index = selected ? pages.indexOf(selected) : -1
    const valid = !busy && parseLyrics(raw.value).lines.length > 0
    button('apply').disabled = button('export').disabled = !valid
    button('undo').disabled = busy || !history.length
    button('reset').disabled = busy || reading || !selected?.crop
    button('pick').disabled = busy
    button('pick').textContent = pages.length ? '重选图片' : '选择图片'
    button('add').hidden = !pages.length
    button('add').disabled = busy || pages.length >= pageLimit
    button('zoom').disabled = holder.hidden || reading
    button('run').disabled =
      !busy &&
      (reading || !pages.length || (holder.hidden && pages.length === 1))
    get('scan-pages').hidden = pages.length < 2
    button('earlier').disabled = busy || index <= 0
    button('later').disabled = busy || index === pages.length - 1
    button('remove').disabled = busy
    const label = get('scan-filename')
    label.textContent = label.title = selected?.file.name ?? ''
    get('scan-tabs').inert = busy
    if (!busy)
      get('scan-step').textContent = selected?.problem
        ? '本页未识别，建议重新框选'
        : pages.length > 1
          ? '共 ' + pages.length + ' 页 · 可逐页框选'
          : '拖动框选范围'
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
  function scrollToLine(index: number) {
    const row = grid
      .querySelector<HTMLElement>('[data-row="' + index + '"]')
      ?.closest<HTMLElement>('.scan-row')
    grid.scrollTop = row?.offsetTop ?? 0
    raw.scrollTop = index * parseFloat(getComputedStyle(raw).lineHeight)
  }
  async function focusRow(index: number, switchPage = true) {
    const origin = draft.origins[index]
    const page = origin && pages.find((p) => p.id === origin.pageId)
    if (!origin || !page) {
      highlight.hidden = true
      return
    }
    if (page !== selected && (!switchPage || !(await showPage(page)))) return
    if (reading || holder.hidden || selected !== page) return
    showBox(highlight, origin.region)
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
    if (!selected) return
    selected.crop = r
    selected.problem = undefined
    renderPages()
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
    if (worker || reading || e.button !== 0) return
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
      showBox(region, selected?.crop)
    }
  }
  button('reset').onclick = () => setCrop()
  function zoom(enlarged: boolean) {
    holder.style.width = enlarged ? '200%' : '100%'
    button('zoom').textContent = enlarged ? '缩小' : '放大'
  }
  button('zoom').onclick = () => zoom(holder.style.width !== '200%')
  function renderPages() {
    const tabs = get('scan-tabs')
    tabs.replaceChildren()
    for (const [i, page] of pages.entries()) {
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.textContent = String(i + 1)
      tab.setAttribute('aria-pressed', String(selected === page))
      tab.setAttribute('aria-label', '第 ' + (i + 1) + ' 页，' + page.file.name)
      tab.title =
        page.file.name +
        (page.problem ? ' · ' + page.problem : page.crop ? ' · 已框选' : '')
      tab.classList.toggle('failed', !!page.problem)
      tab.onclick = () => {
        const index = draft.origins.findIndex(
          (origin) => origin?.pageId === page.id,
        )
        if (index < 0) void showPage(page)
        else {
          scrollToLine(index)
          void focusRow(index)
        }
      }
      tabs.append(tab)
    }
  }

  // Keep the compressed files and per-page crops, but decode only one page
  // into the preview canvas at a time, even for a batch of long screenshots.
  async function showPage(page: Page) {
    if (selected === page && !reading && !holder.hidden) return true
    const id = ++generation
    selected = page
    reading = true
    button('drop').hidden = true
    holder.hidden =
      highlight.hidden =
      region.hidden =
      get('scan-unreadable').hidden =
        true
    renderPages()
    controls()
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(page.file)
      if (id !== generation) return false
      const scale = Math.min(
        1,
        8192 / Math.max(bitmap.width, bitmap.height),
        Math.sqrt(12000000 / (bitmap.width * bitmap.height)),
      )
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      holder.hidden = false
      zoom(false)
      paper.scrollTop = paper.scrollLeft = 0
      showBox(region, page.crop)
      return true
    } catch {
      if (id === generation) {
        page.problem = '无法读取图片'
        get('scan-unreadable').hidden = false
        renderPages()
        if (!worker)
          status.textContent =
            pages.length > 1
              ? '当前图片无法读取，识别时会跳过这一页。'
              : '无法读取图片，请尝试 JPG、PNG 或 WebP。'
      }
      return false
    } finally {
      bitmap?.close()
      if (id === generation) {
        reading = false
        controls()
      }
    }
  }

  function loadFiles(files: FileList | null | undefined, add = !batchScanned) {
    if (worker || !files?.length) return
    if ((add ? pages.length : 0) + files.length > pageLimit) {
      status.textContent =
        '一次最多 ' +
        pageLimit +
        ' 张，本次未添加。请分批选择，下一批可勾选「追加到末尾」。'
      get('scan-step').textContent = '一次最多 ' + pageLimit + ' 张'
      return
    }
    const incoming = Array.from(files, (file) => ({ file, id: ++nextId }))
    pages = add ? [...pages, ...incoming] : incoming
    batchScanned = false
    status.textContent =
      pages.length === 1
        ? '可直接识别整图，或框选一段。识别成功后可撤销。'
        : '点击页码查看原图，用「前移」「后移」调整顺序。开始后将按页合并。'
    void showPage(incoming[0])
  }
  function movePage(step: number) {
    if (!selected || worker) return
    const i = pages.indexOf(selected)
    const j = i + step
    if (!pages[j]) return
    pages.splice(i, 1)
    pages.splice(j, 0, selected)
    renderPages()
    controls()
    status.textContent = '页序已调整，下次识别时生效。'
  }
  button('earlier').onclick = () => movePage(-1)
  button('later').onclick = () => movePage(1)
  button('remove').onclick = () => {
    if (!selected || worker || pages.length <= 1) return
    const i = pages.indexOf(selected)
    pages.splice(i, 1)
    status.textContent = '已移除这张谱图，校对区的内容保持不变。'
    void showPage(pages[Math.min(i, pages.length - 1)])
  }

  let adding = false
  button('pick').onclick = button('drop').onclick = () => {
    adding = false
    file.click()
  }
  button('add').onclick = () => {
    adding = true
    file.click()
  }
  file.oncancel = () => {
    adding = false
  }
  file.onchange = () => {
    loadFiles(file.files, adding)
    adding = false
    file.value = ''
  }
  modal.ondragover = (e) => e.preventDefault()
  modal.ondrop = (e) => {
    e.preventDefault()
    loadFiles(e.dataTransfer?.files)
  }
  modal.onpaste = (e) => {
    if (!e.clipboardData?.files.length) return
    e.preventDefault()
    loadFiles(e.clipboardData.files)
  }

  function stop(message: string) {
    worker?.terminate()
    worker = undefined
    status.textContent = message
    renderPages()
    controls()
  }

  function finishBatch(
    results: { page: Page; rows: ScanRow[] }[],
    staffCount: number,
  ) {
    const failures = pages.flatMap((p, i) => (p.problem ? [i + 1] : []))
    const skipped = failures.length
      ? '第 ' + failures.join('、') + ' 页未识别。'
      : ''
    if (!results.length) {
      stop(
        (pages.length > 1 ? '所有页面均未识别。' : '') +
          (pages[0].problem || '请尝试框选更清晰的区域。') +
          ' 原有内容已保留。',
      )
      return
    }
    const prefix =
      append.checked && draft.value.trim() ? draft.value.trimEnd() + '\n' : ''
    const firstRow = prefix ? prefix.split('\n').length - 1 : 0
    const origins = draft.origins.slice(0, firstRow)
    origins.length = firstRow
    const sources: string[] = []
    let review = 0
    for (const { page, rows } of results) {
      for (const row of rows) {
        sources.push(row.source)
        origins.push({
          pageId: page.id,
          region: row.region,
          review: row.review,
        })
        if (row.review) review++
      }
    }
    batchScanned = true
    const title =
      results[0].page.file.name.replace(/\.[^.]+$/, '') || '和弦歌词'
    change(
      prefix + sources.join('\n'),
      true,
      origins,
      prefix ? draft.title : title,
    )
    scrollToLine(firstRow)
    const kind =
      pages.length > 1
        ? '已合并 ' + results.length + ' / ' + pages.length + ' 页。' + skipped
        : staffCount
          ? '已定位 ' + staffCount + ' 组六线谱。'
          : '已生成草稿。'
    stop(
      kind +
        (review
          ? '标星的 ' + review + ' 行建议优先核对。'
          : '请对照原图检查和弦和歌词。'),
    )
    void focusRow(firstRow)
  }

  button('run').onclick = () => {
    if (worker) {
      stop('已停止识别，原有内容已保留。')
      return
    }
    if (!pages.length || reading) return
    try {
      worker = new Worker(new URL('./score-worker.ts', import.meta.url), {
        type: 'module',
      })
    } catch {
      stop('识别模块启动失败，请刷新重试。')
      return
    }
    const current = worker
    const base = new URL(import.meta.env.BASE_URL + 'models/', document.baseURI)
      .href
    const results: { page: Page; rows: ScanRow[] }[] = []
    let staffCount = 0
    for (const page of pages) page.problem = undefined
    form.hidden = true
    renderPages()
    controls()
    current.onerror = () => {
      if (worker === current)
        stop('识别模块启动失败，请刷新重试。原有内容已保留。')
    }
    // Only enqueue another page after the preceding worker result arrives.
    // Commit the whole batch once, so cancel leaves the edited draft intact.
    async function scanPage(i: number): Promise<void> {
      if (worker !== current) return
      const page = pages[i]
      if (!page) {
        finishBatch(results, staffCount)
        return
      }
      const label = '第 ' + (i + 1) + ' / ' + pages.length + ' 页'
      get('scan-step').textContent = label
      status.textContent = label + ' · 正在准备识别…'
      const ready = await showPage(page)
      if (worker !== current) return
      if (!ready) return scanPage(i + 1)
      const box = page.crop ?? { x: 0, y: 0, w: canvas.width, h: canvas.height }
      current.onmessage = ({ data }) => {
        if (worker !== current) return
        if (data.total) {
          status.textContent =
            label + ' · 正在识别 ' + data.done + ' / ' + data.total
          return
        }
        if (data.rows?.length) {
          const rows: ScanRow[] = data.rows
          for (const row of rows) {
            row.region.x += box.x
            row.region.y += box.y
          }
          results.push({ page, rows })
          staffCount += data.staffCount || 0
        } else {
          page.problem = data.error || '未识别到文字，请框选更清晰的区域。'
        }
        void scanPage(i + 1)
      }
      try {
        const image = ctx.getImageData(box.x, box.y, box.w, box.h)
        current.postMessage({ image, base }, [image.data.buffer])
      } catch {
        page.problem = '无法读取选区，请缩小范围后重试。'
        return scanPage(i + 1)
      }
    }
    void scanPage(0)
  }
  function change(
    value: string,
    remember = true,
    origins = draft.origins,
    title = draft.title,
  ) {
    if (remember && draft.value !== value) {
      history.push(draft)
      if (history.length > 60) history.shift()
    }
    // Preserve links for untouched lines when the user edits ChordPro directly.
    const next = value.split('\n')
    if (
      origins === draft.origins &&
      next.length !== lines.length &&
      origins.length
    ) {
      const old = draft.value.split('\n')
      let head = 0,
        tail = 0
      while (
        head < Math.min(old.length, next.length) &&
        old[head] === next[head]
      )
        head++
      while (
        tail < Math.min(old.length, next.length) - head &&
        old[old.length - 1 - tail] === next[next.length - 1 - tail]
      )
        tail++
      origins = next.map((_, i) =>
        i < head
          ? origins[i]
          : i >= next.length - tail
            ? origins[i + old.length - next.length]
            : undefined,
      )
    }
    draft = { value, origins, title }
    if (raw.value !== value) raw.value = value
    form.hidden = true
    lines = next.map(parseLine)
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
      const review = origins[i]?.review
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
      row.onmouseenter = () => {
        void focusRow(i, false)
      }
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
      } else change(draft.value, false)
    }
    chip.onlostpointercapture = clear
  }
  button('cancel').onclick = () => {
    form.hidden = true
  }
  button('undo').onclick = () => {
    const prior = history.pop()
    if (prior) change(prior.value, false, prior.origins, prior.title)
  }
  raw.oninput = () => change(raw.value)
  button('export').onclick = () => {
    const a = document.createElement('a')
    a.download = draft.title + '.cho'
    a.href = URL.createObjectURL(
      new Blob([raw.value.trim() + '\n'], { type: 'text/plain;charset=utf-8' }),
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
  button('apply').onclick = () => {
    modal.close()
    apply(raw.value.trim(), draft.title, wheel.checked)
  }
  modal.onclose = () => {
    generation++
    worker?.terminate()
    worker = undefined
    modal.remove()
  }
  modal.showModal()
}
