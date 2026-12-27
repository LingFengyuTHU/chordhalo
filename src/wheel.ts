import { chordLabel, degreeLabel, type Slot } from './palette'
import type { Chord } from './music'

const colors = [
  '#d8e6a1',
  '#a4d6ab',
  '#8fcab9',
  '#95c1d2',
  '#b2b9dc',
  '#d6b9ce',
  '#e4c4a3',
  '#d0cd94',
  '#a5cabf',
]
const pt = (r: number, a: number) =>
  [200 + r * Math.sin(a), 200 - r * Math.cos(a)].join(',')
export function drawWheel(
  svg: SVGSVGElement,
  slots: Slot[],
  chords: Chord[],
  offset = 0,
) {
  const step = (Math.PI * 2) / slots.length
  const sectors = slots.map((slot, i) => {
    const angle = i * step
    const lo = angle - step / 2 + 0.009,
      hi = angle + step / 2 - 0.009
    const big = Number(hi - lo > Math.PI)
    const path = `M${pt(166, lo)} A166,166 0 ${big},1 ${pt(166, hi)} L${pt(90, hi)} A90,90 0 ${big},0 ${pt(90, lo)} Z`
    const x = 200 + 129 * Math.sin(angle),
      y = 200 - 129 * Math.cos(angle)
    const label = chordLabel(chords[offset + i]),
      degree = degreeLabel(slot)
    const font = Math.min(20, 102 / label.length)
    return `<g tabindex="0" role="button" data-slot="${offset + i}" aria-label="${degree} ${label}，数字键 ${i + 1}"><path class="segment" fill="${colors[i]}" d="${path}"/><text class="degree" style="font-size:${Math.min(12, 104 / degree.length)}px" x="${x}" y="${y - 11}">${degree}</text><text class="note" style="font-size:${font}px" x="${x}" y="${y + 8}">${label}</text></g>`
  })
  const ticks = Array.from(
    { length: 96 },
    (_, i) =>
      `M${pt(i % 4 ? 174 : 172, (i * Math.PI) / 48)}L${pt(178, (i * Math.PI) / 48)}`,
  ).join(' ')
  const rings = Array.from(
    { length: 7 },
    (_, i) =>
      `<ellipse cx="200" cy="200" rx="59" ry="25" transform="rotate(${i * 25.714} 200 200)"/>`,
  ).join('')
  svg.innerHTML = `<circle cx="200" cy="200" r="184" fill="none" stroke="#87a68d" opacity=".5"/><path d="${ticks}" stroke="#a1b69a"/>${sectors.join('')}<g fill="none" stroke="#a8bd87" opacity=".72">${rings}<circle cx="200" cy="200" r="74" stroke-dasharray="2 6"/></g>`
}
