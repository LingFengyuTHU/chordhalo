import test from 'node:test'
import assert from 'node:assert/strict'
import { FollowScore } from '../src/follow.ts'
import { parseChord } from '../src/chords.ts'
import { parseLyrics } from '../src/lyrics.ts'
import {
  FollowPalm,
  followPalmPose,
  RightHandGestures,
} from '../src/gestures.ts'

test('follow keeps every occurrence, even repeated cues and instrumental lines', () => {
  const score = new FollowScore(
    parseLyrics('开头\n[G][G]甲[D/F#]乙\n间奏\n[C7alt][G/B][N.C.]\n[Bb]').lines,
  )
  assert.deepEqual(score.positions, [
    [],
    [0, 1, 2],
    [],
    [undefined, 3, undefined],
    [4],
  ])
  assert.equal(score.firstOnLine(2), undefined)
  assert.equal(score.firstOnLine(3), 3)
  assert.equal(score.cues[2].chord.bass, 6)
  assert.ok(score.request(1, true))
  assert.equal(score.current, 0)
  assert.equal(score.request(2, true), false)
  assert.equal(score.acknowledge(undefined), false)
  assert.equal(score.acknowledge(0), false)
  assert.equal(score.current, 0)
  assert.ok(score.acknowledge(1))
  assert.equal(score.current, 1)
  assert.ok(score.request(4, false))
  assert.equal(score.request(5, false), false)
  assert.equal(score.current, 4)
  assert.equal(
    new FollowScore(parseLyrics('普通歌词\n[N.C.]').lines).available,
    false,
  )
})
test('manual strokes follow the expected chord, including quality and bass, without skipping ahead', () => {
  const score = new FollowScore(
    parseLyrics('[C]甲[G/B]乙\n过门\n[N.C.][Am7]丙\n[D/F#]丁').lines,
  )
  const stroke = (name) => score.matchStrum(parseChord(name))
  assert.ok(score.request(0, false, true))
  assert.equal(score.nextIndex, 0)
  assert.equal(stroke('G/B'), false)
  assert.equal(score.waitingForStrum, true)
  assert.ok(stroke('C'))
  assert.equal(score.nextIndex, 1)
  for (const name of ['C', 'G', 'Am7', 'D/F#'])
    assert.equal(stroke(name), false)
  assert.ok(stroke('G/B'))
  assert.equal(score.cues[score.current].line, 0)
  assert.equal(stroke('Am'), false)
  assert.ok(stroke('Am7'))
  assert.equal(score.cues[score.current].line, 2)
  assert.ok(stroke('D/Gb'))
  assert.equal(stroke('C'), false)
  assert.equal(score.current, 3)
  assert.ok(score.request(1, false, true))
  assert.equal(stroke('Am7'), false)
  assert.ok(stroke('G/B'))
  assert.equal(score.nextIndex, 2)
  assert.equal(new FollowScore([]).matchStrum(parseChord('C')), false)
})
test('manual repeats hold unless reselected, and can resolve to the next distinct chord', () => {
  const score = new FollowScore(
    parseLyrics('[Am]甲[Am]乙\n[Am]丙\n[Am]丁[G]戊').lines,
  )
  const am = parseChord('Am')
  score.request(0, false, true)
  assert.ok(score.matchStrum(am, true))
  for (let i = 0; i < 8; i++) assert.equal(score.matchStrum(am), false)
  assert.equal(score.current, 0)
  assert.ok(score.matchStrum(am, true))
  assert.equal(score.current, 1)
  assert.ok(score.matchStrum(am, true))
  assert.equal(score.cues[score.current].line, 1)
  assert.equal(score.matchStrum(parseChord('F')), false)
  assert.ok(score.matchStrum(parseChord('G')))
  assert.equal(score.current, 4)
  assert.equal(score.matchStrum(parseChord('G'), true), false)
  assert.ok(score.request(0, true))
  assert.equal(score.matchStrum(am), false)
  assert.ok(score.acknowledge(0))
  assert.equal(score.nextIndex, 1)
})
test('timed lyrics retain timestamp order, with no deduplication across lines', () => {
  const score = new FollowScore(
    parseLyrics('[00:03][F]甲\n[00:01][00:02][Am]乙').lines,
  )
  assert.deepEqual(
    score.cues.map((c) => c.chord.root),
    [9, 9, 5],
  )
})
function fingers(reach, scale = 1, touch = false) {
  const points = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }))
  for (const [i, tip] of [8, 12, 16, 20].entries()) {
    const x = (i - 1.5) * 0.3
    points[tip - 2] = { x: x * scale, y: 1.2 * scale, z: 0 }
    points[tip] = { x: x * scale, y: reach[i] * scale, z: 0 }
  }
  points[4] = touch ? points[8] : { x: -1.2 * scale, y: 0.8 * scale, z: 0 }
  return followPalmPose(points)
}
test('left palm follows finger curl regardless of thumb position or distance', () => {
  for (const scale of [0.03, 1, 2])
    for (const touch of [false, true]) {
      assert.equal(fingers([0.85, 0.7, 0.9, 0.94], scale, touch), 'gathered')
      assert.equal(fingers([1.8, 1.9, 1.7, 1.55], scale, touch), 'open')
      assert.equal(fingers([1.8, 1.9, 1.7, 1.25], scale, touch), 'open')
      assert.equal(fingers([1.8, 1.9, 0.8, 0.8], scale, touch), 'neutral')
      assert.equal(fingers([1.8, 0.8, 0.8, 0.8], scale, touch), 'neutral')
    }
  assert.equal(fingers([1.8, 1.9, 1.7, 1.55], 0), null)
})
function perform(steps, interval = 34) {
  const hand = new FollowPalm()
  const hits = []
  let now = 0
  for (const [pose, frames] of steps)
    for (let i = 0; i < frames; i++) {
      if (hand.update(pose, now)) hits.push(now)
      now += interval
    }
  return hits
}
test('opening requires a stable fist and cannot repeat while held', () => {
  for (const interval of [33, 42, 50, 80]) {
    assert.equal(
      perform(
        [
          ['open', 6],
          ['gathered', 4],
          ['neutral', 2],
          ['open', 30],
          ['gathered', 5],
          ['open', 8],
        ],
        interval,
      ).length,
      2,
    )
  }
})
test('a stray frame, jitter, brief curl, occlusion or stalled camera cannot advance', () => {
  assert.deepEqual(
    perform([
      ['gathered', 6],
      ['open', 1],
      ['neutral', 7],
      [null, 1],
      ['open', 6],
    ]),
    [],
  )
  assert.equal(
    perform([
      ['gathered', 5],
      ['open', 12],
      ['gathered', 1],
      ['open', 6],
      ['neutral', 10],
      ['open', 7],
    ]).length,
    1,
  )
  assert.equal(
    perform([
      ['gathered', 5],
      ['open', 2],
      ['gathered', 3],
      ['open', 12],
    ]).length,
    1,
  )
  const hand = new FollowPalm()
  hand.update('gathered', 0)
  hand.update('gathered', 70)
  assert.equal(hand.ready, true)
  hand.update('open', 300)
  assert.equal(hand.update('open', 340), false)
})
test('a half-finished opening expires, but a held fist stays armed', () => {
  assert.equal(
    perform([
      ['gathered', 4],
      ['neutral', 18],
      ['open', 6],
    ]).length,
    0,
  )
  assert.equal(
    perform([
      ['gathered', 60],
      ['neutral', 2],
      ['open', 20],
    ]).length,
    1,
  )
})
test('manual strum fires on first full open frame only after stable gathering', () => {
  const hand = new RightHandGestures()
  const poses = [
    'open',
    'gathered',
    'open',
    'gathered',
    'gathered',
    'open',
    'open',
    'gathered',
    'open',
    'open',
    'gathered',
    'gathered',
    'neutral',
    'open',
    'open',
  ]
  const events = poses.flatMap((p, i) =>
    hand.update(p, 34 * i, true) ? [i] : [],
  )
  assert.deepEqual(events, [5, 13])
  for (const lost of [[null], Array(16).fill('neutral'), Array(6).fill('v')]) {
    const sequence = ['gathered', 'gathered', ...lost, 'open', 'open']
    const right = new RightHandGestures()
    assert.ok(sequence.every((p, i) => !right.update(p, i * 33, true)))
  }
})
