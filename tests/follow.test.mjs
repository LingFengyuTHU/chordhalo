import test from 'node:test'
import assert from 'node:assert/strict'
import { FollowScore } from '../src/follow.ts'
import { parseLyrics } from '../src/lyrics.ts'
import { PinchGesture, pinchPose, RightHandGestures } from '../src/gestures.ts'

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
test('timed lyrics retain timestamp order, with no deduplication across lines', () => {
  const score = new FollowScore(
    parseLyrics('[00:03][F]甲\n[00:01][00:02][Am]乙').lines,
  )
  assert.deepEqual(
    score.cues.map((c) => c.chord.root),
    [9, 9, 5],
  )
})
function classify(gap, depth = 0, scale = 1, reach = 1.6, aspect = 16 / 9) {
  const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }))
  world[5] = { x: -0.5, y: 1, z: 0 }
  world[9] = { x: 0, y: 1, z: 0 }
  world[17] = { x: 0.5, y: 1, z: 0 }
  world[8] = { x: -0.4, y: reach, z: 0 }
  world[4] = { x: -0.4 - gap, y: reach, z: depth }
  const image = world.map((p) => ({
    x: 0.5 + (p.x * 0.1 * scale) / aspect,
    y: 0.7 - p.y * 0.1 * scale,
    z: 0,
  }))
  return pinchPose(world, image, aspect)
}
test('pinch accounts for depth, aspect ratio, foreshortening and folded fingers', () => {
  for (const ratio of [4 / 3, 16 / 9, 9 / 16])
    for (const scale of [0.5, 1, 2]) {
      assert.equal(classify(0.7, 0, scale, 1.6, ratio), 'apart')
      assert.equal(classify(0.1, 0, scale, 1.6, ratio), 'touch')
      assert.equal(classify(0.4, 0, scale, 1.6, ratio), 'between')
    }
  assert.equal(classify(0.04, 0.75), 'between')
  assert.equal(classify(0.04, 0, 0.15), null)
  assert.equal(classify(0.04, 0, 1, 0.65), null)
})
function perform(steps, interval = 34) {
  const hand = new PinchGesture()
  const hits = []
  let now = 0
  for (const [pose, frames] of steps)
    for (let i = 0; i < frames; i++) {
      if (hand.update(pose, now)) hits.push(now)
      now += interval
    }
  return hits
}
test('must see release before first contact, never repeat on a long hold', () => {
  for (const interval of [33, 42, 50, 80]) {
    assert.equal(
      perform(
        [
          ['touch', 6],
          ['apart', 4],
          ['between', 2],
          ['touch', 30],
          ['apart', 5],
          ['touch', 8],
        ],
        interval,
      ).length,
      2,
    )
  }
})
test('a stray frame, jitter, short release, occlusion or stalled camera cannot advance', () => {
  assert.deepEqual(
    perform([
      ['apart', 6],
      ['touch', 1],
      ['between', 7],
      [null, 1],
      ['touch', 6],
    ]),
    [],
  )
  assert.equal(
    perform([
      ['apart', 5],
      ['touch', 12],
      ['apart', 1],
      ['touch', 6],
      ['between', 10],
      ['touch', 7],
    ]).length,
    1,
  )
  assert.equal(
    perform([
      ['apart', 5],
      ['touch', 2],
      ['apart', 3],
      ['touch', 12],
    ]).length,
    1,
  )
  const hand = new PinchGesture()
  hand.update('apart', 0)
  hand.update('apart', 70)
  assert.equal(hand.ready, true)
  hand.update('touch', 300)
  assert.equal(hand.update('touch', 340), false)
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
