import type { Accompaniment } from './music'
import { captureStage } from './stage-video'

function duration(start: number) {
  const seconds = Math.floor((performance.now() - start) / 1000)
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop())
}

export function setupRecording(stage: HTMLElement, music: Accompaniment) {
  const record = document.querySelector<HTMLButtonElement>('#record')!
  const mic = document.querySelector<HTMLInputElement>('#record-mic')!
  const status = document.getElementById('record-status')!
  const last = document.querySelector<HTMLButtonElement>('#last-video')!
  const result = document.querySelector<HTMLDialogElement>('#record-result')!
  const preview = document.querySelector<HTMLVideoElement>('#record-preview')!
  const download =
    document.querySelector<HTMLAnchorElement>('#record-download')!
  const info = document.getElementById('record-info')!
  let url = ''
  let stop: (() => void) | undefined
  let session = 0

  function message(text: string) {
    status.hidden = !text
    status.textContent = text
  }

  function idle() {
    stop = undefined
    record.disabled = false
    mic.disabled = false
    record.textContent = '录制画面'
    record.setAttribute('aria-pressed', 'false')
    last.hidden = !url
  }

  function showVideo(blob: Blob, elapsed: string) {
    const extension = blob.type.includes('mp4') ? 'mp4' : 'webm'
    if (url) URL.revokeObjectURL(url)
    url = URL.createObjectURL(blob)
    preview.src = download.href = url
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    download.download = 'ChordHalo-' + stamp + '.' + extension
    info.textContent = [
      elapsed,
      extension.toUpperCase(),
      (blob.size / 1048576).toFixed(1) + ' MB',
    ].join(' · ')
    last.hidden = false
    result.showModal()
  }

  last.onclick = () => result.showModal()
  result.onclose = () => preview.pause()

  async function start() {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      message('此浏览器无法录制舞台，请使用新版 Chrome 或 Edge。')
      return
    }

    const id = ++session
    let input: MediaStream | undefined
    let audio: Awaited<ReturnType<Accompaniment['recordingAudio']>> | undefined
    let video: Awaited<ReturnType<typeof captureStage>> | undefined
    let timer = 0
    let issue = ''
    function release() {
      clearInterval(timer)
      stopTracks(input)
      audio?.disconnect()
      video?.stop()
    }
    function interrupt(reason: string) {
      if (id !== session) return
      issue = reason
      stop?.()
    }

    last.hidden = true
    record.disabled = true
    record.textContent = '准备中…'
    mic.disabled = true
    message('')
    try {
      if (mic.checked) {
        message('等待麦克风授权。建议戴耳机，避免重复录入伴奏。')
        // A permission prompt may never resolve. Allow cancellation, and close
        // any late grant without starting a new recording.
        stop = () => {
          session++
          stopTracks(input)
          message('')
          idle()
        }
        record.disabled = false
        record.textContent = '取消录制'
        input = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        })
        if (id !== session) return stopTracks(input)
        message('麦克风已开启，正在准备录制。')
        record.textContent = '准备中…'
        record.disabled = true
      }
      audio = await music.recordingAudio(input)
      if (id !== session) return release()
      video = await captureStage(stage, () =>
        interrupt('画面合成中断，已停止录制。'),
      )
      if (id !== session) return release()
      const stream = video.stream
      stream.addTrack(audio.track)
      const mimeType = [
        'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 4_000_000,
      })
      const started = () => id === session && recorder.state === 'recording'
      const chunks: Blob[] = []
      const startTime = performance.now()
      let ready = false
      let cancelled = false
      const update = () => {
        record.textContent = '停止录制 ' + duration(startTime)
      }
      // On a cold start the video encoder can take longer than the audio
      // encoder. An early stop may otherwise yield an audio-only MP4.
      recorder.onstart = () => {
        if (!started() || cancelled) return
        clearTimeout(timer)
        ready = true
        record.setAttribute('aria-pressed', 'true')
        update()
        timer = window.setInterval(update, 250)
        message(
          '正在录制舞台和伴奏' +
            (input ? '，含麦克风人声' : '，未开启麦克风') +
            '。请保持此页可见，演奏结束后点击停止录制。',
        )
      }
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data)
      }
      recorder.onerror = () => interrupt('浏览器编码中断，录制可能不完整。')
      recorder.onstop = () => {
        release()
        if (id !== session) return
        idle()
        if (cancelled) {
          message(issue)
          return
        }
        if (!chunks.length) {
          message(issue || '未录到有效画面，请稍后重试。')
          return
        }
        message(issue)
        const type = chunks[0].type || recorder.mimeType
        showVideo(new Blob(chunks, { type }), duration(startTime))
      }
      recorder.start(1000)
      stop = () => {
        cancelled = !ready
        record.disabled = true
        record.textContent = '正在生成…'
        clearInterval(timer)
        if (recorder.state !== 'inactive') recorder.stop()
        stopTracks(input)
      }
      timer = window.setTimeout(
        () => interrupt('录制启动超时，请重试。'),
        10000,
      )
      message('正在启动录制，看到红色计时器后即可开始演奏。')
      record.disabled = false
      record.textContent = '取消录制'
      if (input) {
        const voice = input.getAudioTracks()[0]
        const disconnected = () => interrupt('麦克风已断开，已停止录制。')
        voice.onended = disconnected
        if (voice.readyState === 'ended') return disconnected()
      }
    } catch {
      release()
      if (id !== session) return
      idle()
      message(
        mic.checked && !input
          ? '未能开启麦克风。请检查设备和网站权限，或取消勾选后仅录舞台与伴奏。'
          : '录制启动失败，请用新版 Chrome 或 Edge 重试。',
      )
    }
  }

  record.onclick = () => (stop ? stop() : void start())
  window.addEventListener('pagehide', () => {
    stop?.()
    session++
    if (url) URL.revokeObjectURL(url)
    url = ''
    preview.removeAttribute('src')
    result.close()
    idle()
    message('')
  })
}
