export type HandGesture = 'v' | 'ok' | 'palm'
type HandPose = 'v' | 'ok' | 'open' | 'gathered' | 'neutral'
interface Point3D {
  x: number
  y: number
  z: number
}

function distance(a: Point3D, b: Point3D) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// MediaPipe world landmarks are metric. These ratios are independent of
// camera dimensions, hand size and rotations in the plane of the screen.
export function extended(points: Point3D[], tip: number) {
  return (
    distance(points[tip], points[0]) >
    1.18 * distance(points[tip - 2], points[0])
  )
}

export function handPose(
  points: Point3D[],
  imagePoints?: Point3D[],
  aspect = 1,
): HandPose {
  const palm = distance(points[5], points[17])
  const index = extended(points, 8)
  const middle = extended(points, 12)
  const ring = extended(points, 16)
  const little = extended(points, 20)
  const outerFingers = Number(middle) + Number(ring) + Number(little)
  // OK has a thumb/index loop and at least two raised outer fingers.
  // A fist also brings the thumb and index tips close together.
  if (outerFingers >= 2) {
    const gap = distance(points[4], points[8])
    if (gap < 0.38 * palm) return 'ok'
    // Depth estimates can separate touching tips when one occludes the
    // other. Accept the projected loop only when the index is curled.
    if (!index && imagePoints && gap < palm) {
      const projected = (a: number, b: number) =>
        Math.hypot(
          (imagePoints[a].x - imagePoints[b].x) * aspect,
          imagePoints[a].y - imagePoints[b].y,
        )
      if (projected(4, 8) < 0.46 * projected(5, 17)) return 'ok'
    }
  }
  if (
    index &&
    middle &&
    !ring &&
    !little &&
    distance(points[8], points[12]) > 0.33 * palm
  )
    return 'v'
  if (index && outerFingers === 3) return 'open'
  if (!index && outerFingers <= 1) return 'gathered'
  return 'neutral'
}

export class RightHandGestures {
  private candidate: HandPose | null = null
  private since = 0
  private lastFrame = -Infinity
  private lastCommand: HandGesture | null = null
  private openDeadline = -Infinity
  private lastStrum = -Infinity

  update(
    pose: HandPose | null,
    now: number,
    manual = false,
  ): HandGesture | null {
    if (pose === null || now - this.lastFrame > (manual ? 160 : 260)) {
      this.candidate = null
      this.openDeadline = -Infinity
    }
    this.lastFrame = now
    if (!pose) return null
    if (pose !== this.candidate) {
      this.candidate = pose
      this.since = now
    }
    const held = now - this.since
    if (manual) {
      // Confirm the preparation over two or more frames, then play on the
      // first fully open frame. Holding a palm or entering open is silent.
      if (pose === 'gathered' && held >= 30 && now - this.lastStrum >= 95)
        this.openDeadline = now + 450
      if (pose === 'open' && now <= this.openDeadline) {
        this.openDeadline = -Infinity
        this.lastStrum = now
        return 'palm'
      }
      if ((pose === 'v' || pose === 'ok') && held >= 100)
        this.openDeadline = -Infinity
      return null
    }
    if (pose === 'gathered' && held >= 90) {
      this.openDeadline = now + 650
      this.lastCommand = null
    }
    if (pose === 'open' && held >= 45 && now <= this.openDeadline) {
      this.openDeadline = -Infinity
      this.lastCommand = 'palm'
      return 'palm'
    }
    if ((pose === 'open' || pose === 'neutral') && held >= 160)
      this.lastCommand = null
    if (held >= 150 && (pose === 'ok' || pose === 'v')) {
      this.openDeadline = -Infinity
      const command = pose === 'ok' ? 'ok' : 'v'
      if (command !== this.lastCommand) {
        this.lastCommand = command
        return command
      }
    }
    return null
  }
}

// Distinct thresholds for contact and release leave a dead band for jitter.
// A bent fist can bring the tips close together inside the palm. Reject it
// before measuring the gap. Image coordinates are corrected for aspect ratio.
export function pinchPose(world: Point3D[], image: Point3D[], aspect: number) {
  const width = distance(world[5], world[17])
  const length = distance(world[0], world[9])
  const scale = Math.max(width, 0.75 * length)
  const projected = (a: number, b: number) =>
    Math.hypot((image[a].x - image[b].x) * aspect, image[a].y - image[b].y)
  const visible = Math.max(projected(5, 17), 0.75 * projected(0, 9))
  if (
    !(scale > 0 && length > 0 && visible > 0.035) ||
    distance(world[0], world[8]) < length * 1.04
  )
    return null
  const gap = distance(world[4], world[8]) / scale
  const screen = projected(4, 8) / visible
  if (gap >= 0.58 && screen >= 0.48) return 'apart'
  if ((gap < 0.32 && screen < 0.34) || (gap < 0.46 && screen < 0.18))
    return 'touch'
  return 'between'
}

export class PinchGesture {
  private armed = false
  private since = 0
  private lastFrame = -Infinity
  private lastPinch = -Infinity
  private candidate: ReturnType<typeof pinchPose> = null

  get ready() {
    return this.armed
  }
  update(pose: ReturnType<typeof pinchPose>, now: number): boolean {
    if (!pose || now - this.lastFrame > 160) {
      this.armed = false
      this.candidate = null
    }
    this.lastFrame = now
    if (!pose) return false
    if (this.candidate !== pose) {
      this.since = now
      this.candidate = pose
    }
    const held = now - this.since
    if (pose === 'apart' && held >= 60 && now - this.lastPinch >= 125)
      this.armed = true
    if (pose === 'touch' && this.armed && held >= 26) {
      // Consume even a too-fast contact. A held pinch must never fire later.
      this.armed = false
      if (now - this.lastPinch < 210) return false
      this.lastPinch = now
      return true
    }
    return false
  }
}
