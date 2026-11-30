import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SectionArrangement,
  chooseFill,
  fillNames,
  playFill,
  playPattern,
  playTransition,
  stringIndex,
} from '../src/guitar-arrangement.ts'

function score(slots, play) {
  const events = []
  for (let slot = 0; slot < slots; slot++) {
    play(slot, {
      pick: (finger, velocity, offset = 0) =>
        events.push([slot + offset, 'pick', finger, velocity]),
      strum: (up, velocity, offset = 0) =>
        events.push([slot + offset, 'strum', up, velocity]),
      damp: (offset) => events.push([slot + offset, 'damp']),
    })
  }
  return events
}

test('both guitar styles change rhythm or fingering between A and B', () => {
  for (const style of ['fingerpick', 'strum']) {
    const a = score(8, (slot, part) => playPattern(style, 'A', slot, part))
    const b = score(8, (slot, part) => playPattern(style, 'B', slot, part))
    assert.ok(b.filter((event) => event[1] !== 'damp').length > a.length)
    assert.ok(b.some(([time]) => time % 1 !== 0))
    if (style === 'fingerpick') {
      assert.deepEqual(
        a.map((e) => e[2]),
        ['root', 3, 2, 3, 1, 3, 2, 3],
      )
      assert.ok(b.some((e) => e[2] === 'alternate'))
    }
  }
  assert.equal(stringIndex('alternate', [48, 52, 55, 60, 64]), 2)
})

test('both dedicated pickups play before the destination downbeat', () => {
  const toB = score(2, (slot, part) => playTransition('B', slot, part))
  const toA = score(2, (slot, part) => playTransition('A', slot, part))
  assert.equal(toB[0][2], 'root')
  assert.equal(toB.at(-1)[1], 'strum')
  assert.equal(toA[0][2], 1)
  assert.equal(toA.at(-1)[1], 'damp')
  const arr = new SectionArrangement('A')
  assert.equal(arr.queueSection('B'), 2)
  arr.advance(6)
  assert.equal(arr.transition, 'B')
  assert.equal(arr.section, 'A')
  assert.equal(arr.queueSection('A'), 3)
  arr.advance(8)
  assert.equal(arr.section, 'B')
  arr.advance(14)
  assert.equal(arr.transition, 'A')
  assert.equal(arr.section, 'B')
  arr.advance(16)
  assert.equal(arr.section, 'A')
  assert.equal(arr.transition, null)
})

test('B strumming carries the backbeat chord through 2–3 and 4–1', () => {
  const events = score(9, (slot, part) =>
    playPattern('strum', 'B', slot % 8, part),
  )
  for (const backbeat of [2, 6]) {
    const throughDownbeat = events.filter(
      ([time]) => time >= backbeat && time <= backbeat + 2,
    )
    assert.deepEqual(
      throughDownbeat.map(([time, kind, up]) => [time - backbeat, kind, up]),
      [
        [0, 'strum', false],
        [1, 'strum', false],
        [1.5, 'strum', true],
        [2, 'strum', false],
      ],
    )
  }
})

test('late section requests wait for a full pickup; conflicting manual fill survives', () => {
  const arr = new SectionArrangement('A')
  arr.advance(6)
  assert.equal(arr.queueSection('B'), 3)
  arr.queueFill()
  arr.advance(8)
  assert.equal(arr.section, 'A')
  arr.advance(14)
  assert.equal(arr.transition, 'B')
  assert.equal(arr.fill, null)
  arr.advance(16)
  assert.equal(arr.section, 'B')
  arr.advance(22)
  assert.ok(fillNames.includes(arr.fill))
  arr.advance(24)
  arr.advance(30)
  assert.equal(arr.fill, null)
})

test('a pending section change can be canceled before the pickup', () => {
  const arr = new SectionArrangement('B')
  arr.queueSection('A')
  assert.equal(arr.queueSection('B'), null)
  arr.advance(6)
  arr.advance(8)
  assert.equal(arr.section, 'B')
  assert.equal(arr.transition, null)
})

test('fills range from two attacks through sextuplets, each fits exactly one beat', () => {
  const patterns = fillNames.map((name) =>
    score(2, (half, part) => playFill(name, half, part)),
  )
  assert.deepEqual(
    patterns.map((p) => p.length),
    [2, 3, 4, 6],
  )
  for (const events of patterns) {
    assert.ok(events.every(([time]) => time >= 0 && time < 2))
  }
  for (const previous of fillNames) {
    const next = chooseFill(previous)
    assert.ok(fillNames.includes(next))
    assert.notEqual(next, previous)
  }
})
