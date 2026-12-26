import { chordName, type Lyric } from './lyrics.ts'

export type Span = { start: number; end: number }
export type Region = { x: number; y: number; w: number; h: number }
export type Word = Region & {
  text: string
  score: number
  centers: number[]
  beatX?: number
}
export type ScanRow = { source: string; region: Region; review: boolean }
export type Sheet = {
  width: number
  height: number
  gray: Uint8Array
  ink: Uint8Array
}
export type TextRow = {
  boxes: Region[]
  role?: 'chords' | 'lyrics'
  diagrams?: Span[]
}

// Both OCR and the correction editor use UTF-16 offsets, just like parseLyrics.
export function chordPro(line: Lyric) {
  let cursor = 0,
    source = ''
  const sorted = [...line.chords].sort((a, b) => a.offset - b.offset)
  for (const { offset, name } of sorted) {
    source += line.text.slice(cursor, offset) + '[' + name + ']'
    cursor = offset
  }
  return source + line.text.slice(cursor)
}

export function moveChord(
  lines: Lyric[],
  from: number,
  mark: number,
  to: number,
  offset: number,
) {
  const [chord] = lines[from].chords.splice(mark, 1)
  lines[to].chords.push({ name: chord.name, offset })
  lines[to].chords.sort((a, b) => a.offset - b.offset)
}

// Ignore transparent backgrounds and invert light-on-dark screenshots.
export function makeSheet(
  width: number,
  height: number,
  data: Uint8ClampedArray,
): Sheet {
  const gray = new Uint8Array(width * height)
  const ink = new Uint8Array(gray.length)
  const histogram = new Uint32Array(256)
  for (let i = 0; i < gray.length; i++) {
    const j = i * 4
    const value = (data[j] * 3 + data[j + 1] * 6 + data[j + 2]) / 10
    gray[i] = Math.round(255 - (255 - value) * (data[j + 3] / 255))
    histogram[gray[i]]++
  }
  let count = 0,
    bg = 0
  while ((count += histogram[bg]) < gray.length / 2) bg++
  const invert = bg < 120
  const paper = invert ? 255 - bg : bg
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.min(
      255,
      Math.round(((invert ? 255 - gray[i] : gray[i]) * 255) / paper),
    )
    ink[i] = Number(gray[i] < 200)
  }
  return { width, height, gray, ink }
}

function spans(projection: Uint32Array, minimum: number, gap: number) {
  const result: Span[] = []
  for (let i = 0; i < projection.length; i++) {
    if (projection[i] < minimum) continue
    const prev = result.at(-1)
    if (!prev || i - prev.end > gap) result.push({ start: i, end: i + 1 })
    else prev.end = i + 1
  }
  return result
}

function columns(sheet: Sheet, row: Span) {
  const sum = new Uint32Array(sheet.width)
  for (let y = row.start; y < row.end; y++) {
    for (let x = 0; x < sum.length; x++) sum[x] += sheet.ink[y * sum.length + x]
  }
  return sum
}

function blocks(
  sheet: Sheet,
  row: Span,
  left = 0,
  right = sheet.width,
  gap = 0.62,
) {
  const h = row.end - row.start
  const projection = columns(sheet, row)
  projection.fill(0, 0, left)
  projection.fill(0, right)
  const words = spans(projection, 1, Math.max(3, Math.round(h * gap)))
  return words
    .filter((s) => s.end - s.start >= 2)
    .map((s) => {
      let y = row.start,
        bottom = row.end
      const occupied = (k: number) =>
        sheet.ink
          .subarray(k * sheet.width + s.start, k * sheet.width + s.end)
          .includes(1)
      while (y < bottom && !occupied(y)) y++
      while (bottom > y && !occupied(bottom - 1)) bottom--
      return { x: s.start, y, w: s.end - s.start, h: bottom - y }
    })
    .filter((r) => r.h >= Math.max(4, h * 0.48))
}

// Six long, evenly spaced rules anchor a system. The region between the
// outside rules is tablature, not lyrics. Work in string spacings, not pixels.
function staffs(sheet: Sheet, profile: Uint32Array) {
  const rules = spans(profile, sheet.width * 0.48, 1)
  const result = []
  for (let i = 0; i + 5 < rules.length; i++) {
    const group = rules.slice(i, i + 6)
    const top = group[0].start,
      bottom = group[5].start
    const step = (bottom - top) / 5
    if (
      step < 4 ||
      group.some(
        (s, j) =>
          Math.abs(s.start - top - j * step) > step * 0.2 + 1 ||
          s.end - s.start > step * 0.55,
      )
    )
      continue
    const y = group[0].end - 1
    const run = spans(
      Uint32Array.from(
        sheet.ink.subarray(y * sheet.width, (y + 1) * sheet.width),
      ),
      1,
      Math.round(step),
    ).sort((a, b) => b.end - b.start - (a.end - a.start))[0]
    if (!run || run.end - run.start < sheet.width * 0.42) continue
    const left = run.start + 2,
      right = run.end - 2
    result.push({ top, bottom, step, left, right })
    i += 5
  }
  return result
}

function staffText(sheet: Sheet, systems: ReturnType<typeof staffs>) {
  const rows: TextRow[] = []
  const bands = systems.map(({ top, bottom, step, left, right }) => {
    const p = new Uint32Array(sheet.height)
    const begin = Math.max(0, Math.floor(top - 10 * step))
    const end = Math.min(sheet.height, Math.ceil(bottom + 17 * step))
    for (let y = begin; y < end; y++)
      for (let x = left; x < right; x++) p[y] += sheet.ink[y * sheet.width + x]
    const regions = spans(p, Math.max(3, Math.round(step * 0.45)), 1)
    const above = regions.filter(
      (r) => r.end <= top && r.end - r.start >= step * 0.55,
    )
    const last = above.at(-1)
    let chord = last
    // A chord grid has several parallel short rules. Locate the valley
    // between the label and the tuning dots, which may be just one pixel.
    if (last && last.end - last.start > step * 2.6) {
      const start = last.start
      const limit = Math.min(last.end, Math.round(start + step * 1.75))
      let cut = Math.round(start + step)
      for (let y = cut; y < limit; y++) if (p[y] < p[cut]) cut = y
      chord = { start, end: cut }
      const previous = above.at(-2)
      if (
        previous &&
        start - previous.end < step * 0.8 &&
        last.end - last.start < step * 3.9
      )
        chord = previous
    }
    return { top, bottom, step, left, right, regions, chord }
  })
  for (const [index, band] of bands.entries()) {
    const { step, left, right, top, bottom, regions, chord } = band
    const next = bands[index + 1]
    if (chord) {
      const boxes = blocks(sheet, chord, left, right)
      // A short name such as G is centered over the entire diagram. Its
      // leftmost string, not the center of the name, aligns with the beat.
      const grids = spans(
        columns(sheet, {
          start: chord.end,
          end: Math.floor(top - step * 0.65),
        }),
        Math.max(2, step * 0.22),
        Math.round(step * 0.32),
      ).filter(
        (g) => g.end - g.start >= step * 2.4 && g.end - g.start < step * 6,
      )
      if (boxes.length) rows.push({ boxes, role: 'chords', diagrams: grids })
    }
    for (const r of regions) {
      const h = r.end - r.start
      if (
        r.start < bottom + step * 1.8 ||
        h < step * 0.9 ||
        h > step * 5.2 ||
        (next && r.end > (next.chord?.start ?? next.top) - 2)
      )
        continue
      if (h >= step * 2.55) {
        const bars = spans(columns(sheet, r).slice(left, right), h * 0.93, 1)
        if (
          bars.length >= 3 &&
          bars.at(-1)!.end - bars[0].start > (right - left) * 0.5
        )
          continue
      }
      const boxes = blocks(sheet, r, left, right, 0.88)
      if (
        r.start < bottom + step * 5 &&
        boxes.length > 2 &&
        boxes.every((b) => b.w < step * 5)
      )
        continue
      // Reject rhythm crosses, accent dots and isolated bar remnants.
      if (!boxes.some((b) => b.w >= step * 1.25)) continue
      if (
        boxes.length >= 3 &&
        boxes.every((b) => b.w <= h * 1.1) &&
        h < step * 1.5
      )
        continue
      rows.push({ boxes, role: 'lyrics' })
    }
  }
  return rows
}

export function findRows(sheet: Sheet): {
  rows: TextRow[]
  staffCount: number
} {
  const { width, height, ink } = sheet
  const profile = new Uint32Array(height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) profile[y] += ink[y * width + x]
  const systems = staffs(sheet, profile)
  if (systems.length)
    return { rows: staffText(sheet, systems), staffCount: systems.length }
  const lines = spans(profile, Math.max(2, Math.round(width / 950)), 2)
  const rows = lines
    .filter((r) => r.end - r.start >= 6)
    .map((row) => ({ boxes: blocks(sheet, row) }))
    .filter((row) => row.boxes.length)
  return { rows, staffCount: 0 }
}

// Restrict OCR repairs to chord-shaped strings. The source image remains
// available, and any repair is flagged for review in the editor.
function asMark(word: Word) {
  const text = word.text
    .replace(/\s/g, '')
    .replace(/^([A-G][b#]?)ma[ij](?=\d)/i, '$1maj')
    .replace(/sus|add|dim|aug/gi, (s) => s.toLowerCase())
    .replace(/^([A-G][b#]?m?)[Il|1]([A-G][b#]?)$/, '$1/$2')
    .replace(/(\/[A-G])H$/, '$1#')
  if (!chordName.test(text)) return null
  return text === word.text
    ? word
    : { ...word, text, score: Math.min(0.79, word.score) }
}

function notation(text: string) {
  const compact = text.replace(/\s/g, '')
  if (/^[十土+×xX＊*]+$/.test(compact)) return true
  if (!/[\p{L}\d]/u.test(compact)) return true
  const numbers = compact.match(/[0-7]/g)?.length ?? 0
  // Dotted 1s and bar lines often read as i, l or I. Keep a lyric with
  // embedded numbers, but exclude a full row of beats between two text rows.
  if (
    numbers >= 3 &&
    !/\p{Script=Han}/u.test(compact) &&
    (compact.replace(/[ilIzZ丨]/g, '').match(/[a-z]/gi)?.length ?? 0) <
      numbers * 0.6
  )
    return true
  return (
    numbers > 0 &&
    compact.replace(/[0-9\-–—.·|,:丨。\u0300-\u036f/()~+_=]/g, '').length <=
      numbers * 0.45
  )
}

export function assemble(rows: Word[][], plan: TextRow[] = []) {
  const result: ScanRow[] = []
  let pending: Word[] = []
  let uncertain = false
  function append(lyrics: Word[]) {
    const words = [...pending, ...lyrics]
    if (!words.length) return
    let text = ''
    const chars: { x: number; offset: number; h: number }[] = []
    let wordStart = 0
    for (const word of lyrics) {
      if (text && (/[a-z]$/i.test(text) || /^[a-z]/i.test(word.text)))
        text += ' '
      const letters = Array.from(word.text)
      letters.forEach((char, i) => {
        if (
          !char.trim() &&
          /[\p{Script=Han}]/u.test(letters[i - 1]) &&
          /[\p{Script=Han}]/u.test(letters[i + 1])
        )
          return
        if (!/[a-z'’]/i.test(char) || !/[a-z'’]/i.test(letters[i - 1] ?? ''))
          wordStart = text.length
        if (char.trim())
          chars.push({
            x:
              word.centers[i] ?? word.x + (word.w * (i + 0.5)) / letters.length,
            offset: wordStart,
            h: word.h,
          })
        text += char
      })
    }
    const chords = pending.map((word) => {
      const x = word.beatX ?? word.x + Math.min(word.w / 2, word.h * 0.4)
      let anchor: (typeof chars)[number] | undefined = chars.reduce(
        (best, p) => (Math.abs(x - p.x) < Math.abs(x - best.x) ? p : best),
        chars[0],
      )
      if (anchor && x - anchor.x > anchor.h * 0.8) {
        anchor = chars.find((p) => p.x > x)
        uncertain = true
      }
      return { name: word.text, offset: anchor?.offset ?? text.length }
    })
    const x = Math.min(...words.map((w) => w.x)),
      y = Math.min(...words.map((w) => w.y))
    const region = {
      x,
      y,
      w: Math.max(...words.map((w) => w.x + w.w)) - x,
      h: Math.max(...words.map((w) => w.y + w.h)) - y,
    }
    result.push({
      source: chordPro({ text, chords, time: 0 }),
      region,
      review: uncertain || words.some((w) => w.score < 0.8),
    })
    pending = []
    uncertain = false
  }
  for (const [i, row] of rows.entries()) {
    const words = row.filter((word) => word.text.trim())
    if (!words.length) continue
    const compact = words
      .map((w) => w.text)
      .join('')
      .trim()
    const candidates = words.map(asMark).filter((m): m is Word => m !== null)
    if (
      (candidates.length < words.length && notation(compact)) ||
      /^(主歌|副歌|导歌|桥段|前奏|间奏|尾奏|过门|verse|chorus|intro|bridge)[\s\dAB]*$/i.test(
        compact,
      )
    )
      continue
    if (/拍速|和弦谱|选调|原调|变调夹|制谱|Capo|^\d+[:：]\d+/i.test(compact)) {
      if (!pending.length && !result.some((r) => r.source.includes('[')))
        result.length = 0
      continue
    }
    if (
      plan[i]?.role === 'chords' ||
      (plan[i]?.role !== 'lyrics' &&
        candidates.length &&
        candidates.length >= words.length / 2)
    ) {
      append([])
      for (const word of candidates) {
        const center = word.x + word.w / 2
        const diagram = plan[i]?.diagrams?.find(
          (d) => d.start <= center && d.end >= center,
        )
        if (diagram) word.beatX = diagram.start + word.h * 0.11
      }
      pending = candidates
      uncertain = candidates.length !== words.length
    } else {
      append(words)
    }
  }
  append([])
  return result
}
