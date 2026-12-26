import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLyrics } from '../src/lyrics.ts'

test('ChordPro retains the position and spelling of chords, including trailing tags', () => {
  const song = parseLyrics(
    '\uFEFF{title: 测试}\r\n{key: D}\r\n星🌟[D]夜[G/B]风[B♭maj7][C#sus4]',
  )
  assert.equal(song.title, '测试')
  assert.equal(song.timed, false)
  assert.deepEqual(song.lines, [
    {
      text: '星🌟夜风',
      time: 0,
      chords: [
        { name: 'D', offset: 3 },
        { name: 'G/B', offset: 4 },
        { name: 'B♭maj7', offset: 5 },
        { name: 'C#sus4', offset: 5 },
      ],
    },
  ])
})

test('instrumental chords survive while comments, tab blocks and directives are skipped', () => {
  const song = parseLyrics(
    '# note\n{start_of_tab}\ne|--0--|\n{end_of_tab}\n{soc}\n[Am7][F♯m7][G7(b9)]\n{eoc}',
  )
  assert.equal(song.lines.length, 1)
  assert.equal(song.lines[0].text, '')
  assert.deepEqual(
    song.lines[0].chords.map((c) => c.name),
    ['Am7', 'F♯m7', 'G7(b9)'],
  )
})

test('LRC time tags, empty cues and multiple timestamps work with chord lyrics', () => {
  const song = parseLyrics(
    '[ti:测试]\n[01:02.31][00:00.5] [C]风 [Em]起\n[00:12:000]',
  )
  assert.equal(song.timed, true)
  assert.deepEqual(
    song.lines.map((l) => l.time),
    [0.5, 12, 62.31],
  )
  assert.deepEqual(song.lines[0].chords, [
    { name: 'C', offset: 0 },
    { name: 'Em', offset: 2 },
  ])
  assert.equal(song.lines[1].text, '')
  assert.equal(song.lines[2].text, '风 起')
})

test('unmarked lyrics and non-chord brackets remain plain text', () => {
  assert.deepEqual(
    parseLyrics('[Verse 1] 你好\n\n[副歌] <b>风</b>\n[ar:演唱者]').lines.map(
      (l) => l.text,
    ),
    ['[Verse 1] 你好', '[副歌] <b>风</b>'],
  )
})
