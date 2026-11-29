export type Lyric = { time: number; text: string }
export function parseLyrics(text: string): { timed: boolean; lines: Lyric[] } {
  const plain: Lyric[] = [],
    timed: Lyric[] = []
  for (const row of text.split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g)]
    const words = row.replace(/\[[^\]]+\]/g, '').trim()
    if (tags.length) {
      for (const t of tags)
        timed.push({
          time: Number(t[1]) * 60 + Number(t[2]) + Number('0.' + (t[3] || 0)),
          text: words,
        })
    } else if (words) plain.push({ time: 0, text: words })
  }
  return timed.length
    ? { timed: true, lines: timed.sort((a, b) => a.time - b.time) }
    : { timed: false, lines: plain }
}
