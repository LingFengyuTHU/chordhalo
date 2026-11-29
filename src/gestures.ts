export type HandGesture = 'section' | 'fill' | 'strum'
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
  if (Number(index) + outerFingers <= 1) return 'gathered'
  return 'neutral'
}

export class RightHandGestures {
  private candidate: HandPose | null = null
  private since = 0
  private lastFrame = -Infinity
  private lastCommand: HandGesture | null = null
  private openDeadline = -Infinity

  update(pose: HandPose | null, now: number): HandGesture | null {
    if (pose === null || now - this.lastFrame > 260) {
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
    if (pose === 'gathered' && held >= 90) {
      this.openDeadline = now + 650
      this.lastCommand = null
    }
    if (pose === 'open' && held >= 45 && now <= this.openDeadline) {
      this.openDeadline = -Infinity
      this.lastCommand = 'strum'
      return 'strum'
    }
    if ((pose === 'open' || pose === 'neutral') && held >= 160)
      this.lastCommand = null
    if (held >= 150 && (pose === 'ok' || pose === 'v')) {
      this.openDeadline = -Infinity
      const command = pose === 'ok' ? 'fill' : 'section'
      if (command !== this.lastCommand) {
        this.lastCommand = command
        return command
      }
    }
    return null
  }
}
