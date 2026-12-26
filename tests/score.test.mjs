import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLine } from '../src/lyrics.ts'
import {
  assemble,
  chordPro,
  findRows,
  makeSheet,
  moveChord,
} from '../src/score.ts'

function box(text, x = 0, y = 0, centers = []) {
  return { text, x, y, w: 20, h: 20, centers, score: 1 }
}

test('inline marks round-trip including adjacent and trailing chords', () => {
  const original = '[G/B]夜风[Am7][F]起🌟[C]'
  const line = parseLine(original)
  assert.equal(chordPro(line), original)
  assert.equal(parseLine('夜风 [C]').chords[0].offset, 2)
  const lines = [line, parseLine('天空')]
  moveChord(lines, 0, 1, 1, 1)
  assert.deepEqual(lines.map(chordPro), ['[G/B]夜风[F]起🌟[C]', '天[Am7]空'])
})

test('a numbered line or strumming symbols do not consume a pending chord row', () => {
  const result = assemble([
    [box('C'), box('G/B', 120)],
    [box('十'), box('+')],
    [box('B 6 3.42i'), box('2. z i |'), box('i i 67')],
    [box('树影🌿婆娑', 0, 120, [10, 65, 100, 130, 185])],
  ])
  assert.equal(result[0].source, '[C]树影🌿[G/B]婆娑')
  assert.equal(result.length, 1)
})

test('a detected chord diagram aligns by its left edge and flags repaired labels', () => {
  const rows = [
    [box('G', 18), box('Fma i7', 106)],
    [box('南风经过', 0, 100, [8, 32, 70, 112])],
  ]
  const result = assemble(rows, [
    { role: 'chords', diagrams: [{ start: 6, end: 50 }] },
  ])
  assert.equal(result[0].source, '[G]南风经[Fmaj7]过')
  assert.ok(result[0].review)
})

test('keep instrumental breaks, late chords and English words intact', () => {
  const result = assemble([
    [box('G')],
    [box('Em', 40), box('D', 155)],
    [box('wind', 0, 80, [10, 30, 50, 70])],
  ])
  assert.deepEqual(
    result.map((r) => r.source),
    ['[G]', '[Em]wind[D]'],
  )
})

test('six equally spaced horizontal lines mark tablature, five are insufficient', () => {
  const width = 260,
    height = 160
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let line = 0; line < 6; line++) {
    for (let x = 10; x < 250; x++) {
      const i = ((40 + line * 9) * width + x) * 4
      pixels.fill(0, i, i + 3)
    }
    const { staffCount } = findRows(makeSheet(width, height, pixels))
    assert.equal(staffCount, line === 5 ? 1 : 0)
  }
})
