import type {
  HandLandmarker,
  HandLandmarkerResult,
} from '@mediapipe/tasks-vision'
import simdLoader from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import simdBinary from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import scalarLoader from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url'
import scalarBinary from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url'

export type HandGesture = 'section' | 'fill'
export interface HandPoint {
  x: number
  y: number
}

interface CameraCallbacks {
  onPointer(point: HandPoint | null): void
  onGesture(action: HandGesture): void
  onError(message: string): void
}

type Landmarks = HandLandmarkerResult['landmarks'][number]
type SpatialPoint = Landmarks[number]

function distance(a: SpatialPoint, b: SpatialPoint) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// Use metric world coordinates for finger geometry, so rotating a hand or
// changing the video aspect ratio doesn't change the gesture threshold.
function extended(points: SpatialPoint[], tip: number) {
  return (
    distance(points[tip], points[0]) >
    1.18 * distance(points[tip - 2], points[0])
  )
}

function readGesture(points: SpatialPoint[]): HandGesture | null {
  const palmWidth = distance(points[5], points[17])
  if (distance(points[4], points[8]) < palmWidth * 0.32) return 'fill'
  if (
    extended(points, 8) &&
    extended(points, 12) &&
    !extended(points, 16) &&
    !extended(points, 20)
  ) {
    return 'section'
  }
  return null
}

function cameraMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError')
      return '摄像头权限受限。请在浏览器的网站权限中允许使用后重试。'
    if (error.name === 'NotFoundError')
      return '没有检测到摄像头。连接摄像头后可以重试。'
    if (error.name === 'NotReadableError')
      return '摄像头暂时无法读取。请检查设备或关闭占用它的程序。'
  }
  return error instanceof Error ? error.message : '手势识别启动失败，请重试。'
}

async function loadDetector() {
  const { FilesetResolver, HandLandmarker } = await import(
    '@mediapipe/tasks-vision'
  )
  const simd = await FilesetResolver.isSimdSupported()
  const files = {
    wasmLoaderPath: simd ? simdLoader : scalarLoader,
    wasmBinaryPath: simd ? simdBinary : scalarBinary,
  }
  const modelAssetPath = new URL(
    import.meta.env.BASE_URL + 'models/hand_landmarker.task',
    document.baseURI,
  ).href
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath },
    runningMode: 'VIDEO',
    numHands: 2,
    minTrackingConfidence: 0.55,
  })
}

export class HandCamera {
  private generation = 0
  private frame = 0
  private stream: MediaStream | null = null
  private detector: HandLandmarker | null = null
  private candidate: HandGesture | null = null
  private candidateSince = 0
  private latched = false

  constructor(
    private video: HTMLVideoElement,
    private callbacks: CameraCallbacks,
  ) {}

  /** Resolves when tracking starts. Startup failures reject with a user-facing message.
   * onError is reserved for interruptions after the camera was opened. */
  async start(): Promise<void> {
    this.stop()
    const session = this.generation
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('摄像头需要 HTTPS 或 localhost，请检查当前网址。')
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24 },
        },
      })
      if (session !== this.generation) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      this.stream = stream
      this.video.muted = true
      this.video.playsInline = true
      this.video.srcObject = stream
      stream.getVideoTracks()[0].onended = () =>
        this.interrupt('摄像头已断开，可以重新连接。')
      await this.video.play()
      if (session !== this.generation) return
      const detector = await loadDetector()
      if (session !== this.generation) {
        detector.close()
        return
      }
      this.detector = detector
      let lastInference = -Infinity
      let lastVideoTime = -1
      const tick = (now: number) => {
        if (session !== this.generation) return
        if (
          this.video.readyState >= 2 &&
          this.video.currentTime !== lastVideoTime &&
          now - lastInference >= 50
        ) {
          lastInference = now
          lastVideoTime = this.video.currentTime
          try {
            this.track(detector.detectForVideo(this.video, now), now)
          } catch {
            this.interrupt('手部跟踪中断，请重新开启摄像头。')
            return
          }
        }
        this.frame = requestAnimationFrame(tick)
      }
      this.frame = requestAnimationFrame(tick)
    } catch (error) {
      if (session !== this.generation) return
      this.stop()
      throw new Error(cameraMessage(error))
    }
  }

  private track(result: HandLandmarkerResult, now: number) {
    // Assign by mirror-space wrist position. The control regions stay stable
    // when handedness labels are uncertain; ambiguous hands perform no action.
    const wrists = result.landmarks.map((hand) => 1 - hand[0].x)
    const left =
      wrists.filter((x) => x < 0.48).length === 1
        ? wrists.findIndex((x) => x < 0.48)
        : -1
    const right =
      wrists.filter((x) => x > 0.52).length === 1
        ? wrists.findIndex((x) => x > 0.52)
        : -1
    const indexTip = result.landmarks[left]?.[8]
    const pointing = indexTip && extended(result.worldLandmarks[left], 8)
    this.callbacks.onPointer(
      pointing ? { x: 1 - indexTip.x, y: indexTip.y } : null,
    )

    if (right < 0) {
      // A tracking dropout cannot prove the performer released a held gesture.
      this.candidate = null
      this.candidateSince = now
      return
    }
    const pose = readGesture(result.worldLandmarks[right])
    if (pose !== this.candidate) {
      this.candidate = pose
      this.candidateSince = now
    }
    const held = now - this.candidateSince
    if (!pose && held >= 180) this.latched = false
    if (pose && held >= 150 && !this.latched) {
      this.latched = true
      this.callbacks.onGesture(pose)
    }
  }

  private interrupt(message: string) {
    this.stop()
    this.callbacks.onError(message)
  }

  stop(): void {
    ++this.generation
    cancelAnimationFrame(this.frame)
    this.stream?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    this.stream = null
    this.video.pause()
    this.video.srcObject = null
    this.detector?.close()
    this.detector = null
    this.candidate = null
    this.candidateSince = 0
    this.latched = false
    this.callbacks.onPointer(null)
  }
}
