import type {
  HandLandmarker,
  HandLandmarkerResult,
} from '@mediapipe/tasks-vision'
import simdLoader from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'
import simdBinary from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'
import scalarLoader from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url'
import scalarBinary from '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url'

import {
  extended,
  handPose,
  pinchPose,
  PinchGesture,
  RightHandGestures,
  type HandGesture,
} from './gestures'
export type { HandGesture } from './gestures'
export interface HandPoint {
  x: number
  y: number
}

interface CameraCallbacks {
  control(): 'auto' | 'manual' | 'follow' | 'blocked'
  onPinch(point: HandPoint | null, ready: boolean, fired: boolean): void
  onPointer(point: HandPoint | null): void
  onRightPointer?(point: HandPoint | null, pointing: boolean): boolean | void
  onGesture(action: HandGesture): void
  onError(message: string): void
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
  private rightHand = new RightHandGestures()
  private pinch = new PinchGesture()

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
          frameRate: { ideal: 30 },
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
          now - lastInference >= (this.callbacks.control() === 'auto' ? 50 : 28)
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
    const mode = this.callbacks.control()
    if (mode === 'blocked') {
      this.pinch.update(null, now)
      this.rightHand.update(null, now)
      return
    }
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
    if (mode === 'follow') {
      const points = result.landmarks[left]
      const pose = points
        ? pinchPose(
            result.worldLandmarks[left],
            points,
            this.video.videoWidth / this.video.videoHeight,
          )
        : null
      const fired = this.pinch.update(pose, now)
      this.callbacks.onPinch(
        pose && points
          ? {
              x: 1 - (points[4].x + points[8].x) / 2,
              y: (points[4].y + points[8].y) / 2,
            }
          : null,
        this.pinch.ready,
        fired,
      )
    } else {
      const pointing = indexTip && extended(result.worldLandmarks[left], 8)
      this.callbacks.onPointer(
        pointing ? { x: 1 - indexTip.x, y: indexTip.y } : null,
      )
    }

    const rightTip = result.landmarks[right]?.[8]
    const rightHand = result.worldLandmarks[right]
    const pointingRight =
      !!rightHand &&
      extended(rightHand, 8) &&
      [12, 16, 20].every((tip) => !extended(rightHand, tip))
    const inLyricRail = this.callbacks.onRightPointer?.(
      rightTip ? { x: 1 - rightTip.x, y: rightTip.y } : null,
      pointingRight,
    )
    if (inLyricRail) {
      this.rightHand.update(null, now)
      return
    }
    const pose = rightTip
      ? handPose(
          result.worldLandmarks[right],
          result.landmarks[right],
          this.video.videoWidth / this.video.videoHeight,
        )
      : null
    const command = this.rightHand.update(pose, now, mode === 'manual')
    if (command) this.callbacks.onGesture(command)
  }

  private interrupt(message: string) {
    this.stop()
    this.callbacks.onError(message)
  }

  resetGestures() {
    this.rightHand = new RightHandGestures()
    this.pinch = new PinchGesture()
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
    this.rightHand = new RightHandGestures()
    this.callbacks.onPointer(null)
    this.callbacks.onRightPointer?.(null, false)
  }
}
