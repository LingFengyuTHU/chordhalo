// Offsets use string indices so they can be passed directly to slice(), even
// with emoji before a chord. Several chords can share a position in a break.
export type ChordMark = { name: string; offset: number }
export type Lyric = { time: number; text: string; chords: ChordMark[] }

const timestamp = /\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g
export const chordName =
  /^(?:[A-G](?:[Mm]aj|[Mm]in|dim|aug|sus|add|omit|no|alt|[Mm+°øΔ△#b♭♯(),/\d-])*|N\.?C\.?)(?:\/[A-G][#b♯♭]?)?$/

export function parseLine(row: string): Lyric {
  const chords: ChordMark[] = []
  let text = ''
  let cursor = 0
  for (const match of row.matchAll(/\[([^\]\[]*)\]/g)) {
    text += row.slice(cursor, match.index)
    const name = match[1].trim()
    if (chordName.test(name)) chords.push({ name, offset: text.length })
    else if (name && !/^(?:\*|[a-z]+:)/i.test(name)) text += match[0]
    cursor = match.index! + match[0].length
  }
  text += row.slice(cursor)
  text = text.trimEnd()
  for (const mark of chords) mark.offset = Math.min(mark.offset, text.length)
  return { text, chords, time: 0 }
}

export function parseLyrics(text: string) {
  const plain: Lyric[] = [],
    timed: Lyric[] = []
  let inTab = false
  let title = ''
  let key = ''
  for (const raw of text.split(/\r\n?|\n/)) {
    const row = raw.trim()
    if (!row || row.startsWith('#')) continue
    if (/^\{.*\}$/.test(row)) {
      const directive = row.slice(1, -1).trim()
      if (/^(?:start_of_(?:tab|grid)|sot|sog)\b/i.test(directive)) inTab = true
      if (/^(?:end_of_(?:tab|grid)|eot|eog)\b/i.test(directive)) inTab = false
      if (/^(?:title|t)\s*:/i.test(directive))
        title = directive.slice(directive.indexOf(':') + 1).trim()
      if (!key && /^key\s*:/i.test(directive))
        key = directive.slice(directive.indexOf(':') + 1).trim()
      continue
    }
    if (inTab) continue
    const tags = [...row.matchAll(timestamp)]
    const line = parseLine(row.replace(timestamp, '').trim())
    if (tags.length) {
      for (const t of tags)
        timed.push({
          ...line,
          time: Number(t[1]) * 60 + Number(t[2]) + Number('0.' + (t[3] || 0)),
        })
    } else if (line.text || line.chords.length) plain.push(line)
  }
  const lines = timed.length ? timed.sort((a, b) => a.time - b.time) : plain
  return { title, key, timed: timed.length > 0, lines }
}
