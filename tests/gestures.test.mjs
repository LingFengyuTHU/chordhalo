import assert from 'node:assert/strict'
import test from 'node:test'
import { handPose, RightHandGestures } from '../src/gestures.ts'

function landmarks(raised, touching = false) {
  const points = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }))
  for (const [index, tip] of [8, 12, 16, 20].entries()) {
    const x = (index - 1.5) * 0.32
    points[tip - 3] = { x, y: 0.85, z: 0 }
    points[tip - 2] = { x, y: 1.25, z: 0 }
    points[tip] = { x, y: raised.includes(tip) ? 1.95 : 0.7, z: 0 }
  }
  points[4] = touching ? points[8] : { x: -1.1, y: 0.65, z: 0 }
  return points
}

test('OK requires outer fingers, while V and open palm are distinct', () => {
  assert.equal(handPose(landmarks([], true)), 'gathered')
  assert.equal(handPose(landmarks([12, 16, 20], true)), 'ok')
  assert.equal(handPose(landmarks([8, 12])), 'v')
  assert.equal(handPose(landmarks([8, 12, 16, 20])), 'open')
})

// Each entry holds the pose continuously for the given number of 50 ms frames.
test('a projected OK loop survives depth error while an extended index stays open', () => {
  for (const indexRaised of [false, true]) {
    const world = landmarks(indexRaised ? [8, 12, 16, 20] : [12, 16, 20], true)
    world[4] = { ...world[8], z: 0.7 }
    const image = world.map((p) => ({ ...p, z: 0 }))
    assert.equal(handPose(world, image, 4 / 3), indexRaised ? 'open' : 'ok')
  }
})

function perform(...poses) {
  const hand = new RightHandGestures()
  const actions = []
  let time = 0
  for (const [pose, frames] of poses) {
    for (let i = 0; i < frames; i++) {
      const action = hand.update(pose, time)
      time += 50
      if (action) actions.push(action)
    }
  }
  return actions
}

test('a held or newly appearing open palm is silent', () => {
  assert.deepEqual(perform(['open', 15], [null, 8], ['open', 15]), [])
})

test('each continuous opening motion produces exactly one strum', () => {
  assert.deepEqual(
    perform(
      ['gathered', 8],
      ['neutral', 2],
      ['open', 15],
      ['gathered', 4],
      ['open', 8],
    ),
    ['strum', 'strum'],
  )
})

test('lost tracking or an expired preparation cannot strum on entry', () => {
  assert.deepEqual(perform(['gathered', 8], [null, 1], ['open', 9]), [])
  assert.deepEqual(perform(['gathered', 8], ['neutral', 20], ['open', 9]), [])
})

test('stationary V and OK fire once, and transition directly to each other', () => {
  assert.deepEqual(
    perform(['v', 12], [null, 5], ['v', 8], ['ok', 10], ['v', 8]),
    ['section', 'fill', 'section'],
  )
})

test('holding V/OK consumes any prepared sweep; brief intermediate poses are ignored', () => {
  assert.deepEqual(
    perform(['gathered', 8], ['v', 1], ['ok', 8], ['open', 7], ['ok', 8]),
    ['fill', 'fill'],
  )
})
