import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLyrics } from '../src/lyrics.ts'
import { chordLabel, parseChord, types, sameChord } from '../src/chords.ts'
import {
  defaultSlots,
  chordFor,
  slotFor,
  planPalette,
  isPalette,
} from '../src/palette.ts'
import { guitarVoicing } from '../src/voicing.ts'
import { saveSong, readLibrary } from '../src/library.ts'

const defaults = { key: 0, mode: 'major', slots: defaultSlots('major') }
test('fit in order, keep bass changes and warn on unsupported symbols', () => {
  const { chords, palette, unsupported } = planPalette(
    parseLyrics(
      '{key: Am}\n[G][G/B][G][G/D][D/F♯][D/Gb][N.C.]\n[C6/9/E][Aø7][Am7(b5)][B7alt][B7alt]',
    ),
    defaults,
  )
  assert.deepEqual(chords.map(chordLabel), [
    'G',
    'G/B',
    'G/D',
    'D/F#',
    'C6/9/E',
    'Am7b5',
  ])
  assert.deepEqual(unsupported, ['B7alt'])
  assert.equal(palette.key, 9)
  assert.equal(palette.mode, 'minor')
  assert.equal(isPalette(palette), true)
  assert.deepEqual(
    palette.slots.map((s) => chordLabel(chordFor(s, 9, 'minor'))),
    chords.map(chordLabel),
  )
  assert.equal(sameChord(chords[0], chords[1]), false)
  assert.equal(sameChord(chords[1], chords[2]), false)
  assert.deepEqual(
    planPalette(parseLyrics('歌词\n[N.C.]'), defaults).chords,
    [],
  )
})
test('major, minor, alterations and extension aliases round trip through the lyrics parser', () => {
  const cases = [
    ['F#M7', 'F#maj7'],
    ['BbMaj9', 'Bbmaj9'],
    ['G7(b9)', 'G7b9'],
    ['Dmin7', 'Dm7'],
    ['A-7', 'Am7'],
    ['EΔ', 'Emaj7'],
    ['C+', 'Caug'],
    ['B°7', 'Bdim7'],
    ['Gm(Maj7)', 'GmMaj7'],
  ]
  for (const [name, label] of cases)
    assert.equal(chordLabel(parseChord(name)), label)
  for (const quality of Object.keys(types)) {
    const chord = { root: 6, quality, bass: 10 }
    const name = chordLabel(chord)
    const { chords } = planPalette(parseLyrics('[' + name + ']'), defaults)
    assert.deepEqual(chords.map(chordLabel), [name])
  }
})
test('both chromatic roots and bass notes transpose across every key', () => {
  for (const mode of ['major', 'minor'])
    for (let key = 0; key < 12; key++)
      for (let root = 0; root < 12; root++) {
        const chord = { root, bass: (root + 5) % 12, quality: 'm9' }
        const slot = slotFor(chord, key, mode)
        assert.ok(isPalette({ key, mode, slots: [slot] }))
        assert.deepEqual(chordFor(slot, key, mode), chord)
        const next = chordFor(slot, (key + 2) % 12, mode)
        assert.equal(next.root, (root + 2) % 12)
        assert.equal(next.bass, (root + 7) % 12)
      }
})
test('open shapes and the two requested slash basses use the correct strings', () => {
  for (const [name, expected] of [
    ['C', [48, 52, 55, 60, 64]],
    ['G/B', [47, 50, 55, 62, 67]],
    ['D/F#', [42, 45, 50, 57, 62, 66]],
    ['G/D', [50, 55, 59, 67]],
  ]) {
    assert.deepEqual(guitarVoicing(parseChord(name)), expected)
  }
})
test('all chord types and basses retain their defining tones and three picking strings', () => {
  for (const [quality, [, intervals]] of Object.entries(types))
    for (let root = 0; root < 12; root++)
      for (let bass = 0; bass < 12; bass++) {
        const pitches = guitarVoicing({ root, quality, bass })
        const tones = intervals.map((n) => (root + n) % 12)
        assert.ok(pitches.length >= 4 && pitches.length <= 6)
        assert.equal(pitches[0] % 12, bass)
        assert.ok(
          pitches
            .slice(1)
            .every((n, i) => n > pitches[i] && tones.includes(n % 12)),
        )
        assert.ok(
          tones.slice(0, 4).every((t) => pitches.some((n) => n % 12 === t)),
        )
        assert.ok(pitches.slice(-3).every((n, i) => n >= [55, 59, 64][i]))
      }
})
test('library entries are independent snapshots, malformed records are skipped and quota failures do not erase them', () => {
  const data = new Map()
  const storage = {
    get length() {
      return data.size
    },
    key: (i) => [...data.keys()][i],
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
  }
  const song = {
    name: '练习',
    text: '[D/F#]',
    palette: structuredClone(defaults),
    bpm: 93,
    style: 'fingerpick',
    section: 'B',
    mode: 'manual',
    lyrics: { layout: 'single', scroll: 'auto', rate: 17 },
  }
  saveSong(storage, song, 'one')
  song.palette.key = 9
  saveSong(storage, song, 'two')
  song.bpm = 100
  saveSong(storage, song, 'two')
  storage.setItem('chordhalo.library.v1.corrupted', '{')
  storage.setItem('unrelated', 'opaque')
  const { songs, skipped } = readLibrary(storage)
  assert.equal(skipped, 1)
  assert.equal(songs.length, 2)
  assert.equal(songs.find((s) => s.id === 'one').palette.key, 0)
  assert.equal(songs.find((s) => s.id === 'two').bpm, 100)
  assert.equal(
    isPalette({
      ...defaults,
      slots: [{ degree: 1, quality: 'maj', bass: 12 }],
    }),
    false,
  )
  storage.setItem = () => {
    throw new Error('quota')
  }
  assert.throws(() => saveSong(storage, song, 'one'), /quota/)
  assert.deepEqual(readLibrary(storage).songs, songs)
})
