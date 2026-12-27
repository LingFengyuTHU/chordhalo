import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import wasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url'
import mjs from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url'
import { makeSheet, findRows, assemble, type Region, type Word } from './score'

env.wasm.numThreads = 1
env.logLevel = 'error'
env.wasm.wasmPaths = {
  wasm: new URL(wasm, self.location.href).href,
  mjs: new URL(mjs, self.location.href).href,
}

async function load(base: string) {
  const [session, dict] = await Promise.all([
    InferenceSession.create(base + 'pp-ocrv5-rec.onnx', {
      executionProviders: ['wasm'],
    }),
    fetch(base + 'pp-ocrv5-dict.json').then(
      (r) => r.json() as Promise<string[]>,
    ),
  ])
  return { session, dict }
}

// PP-OCRv5 CTC output. Keep the horizontal location of each winning token
// before blank/repeat removal, so unevenly spaced lyrics stay aligned.
function decode(
  output: Tensor,
  dict: string[],
  box: Region,
  scale: number,
  pad: number,
): Word {
  const [, steps, classes] = output.dims
  if (classes !== dict.length) throw Error('识别字典与模型不匹配。')
  const data = output.data as Float32Array
  let last = 0,
    score = 0,
    text = ''
  const centers: number[] = []
  for (let i = 0; i < steps; i++) {
    const start = i * classes
    let winner = 0
    for (let j = 1; j < classes; j++)
      if (data[start + j] > data[start + winner]) winner = j
    if (winner && winner !== last) {
      const char = dict[winner]
      if (char.trim() || text) {
        text += char
        score += data[start + winner]
        centers.push(box.x + ((i + 0.5) * 8 - pad) / scale)
      }
    }
    last = winner
  }
  return {
    ...box,
    text: text.trim(),
    centers,
    score: score / Math.max(1, centers.length),
  }
}

// A worker lives for one batch. Its pages share the same ONNX session.
let recognizer: Awaited<ReturnType<typeof load>> | undefined

async function recognize(image: ImageData, base: string) {
  const sheet = makeSheet(image.width, image.height, image.data)
  const { rows, staffCount } = findRows(sheet)
  const total = rows.reduce((n, r) => n + r.boxes.length, 0)
  if (!total) throw Error('未找到清晰的文字，请裁剪到谱面或手动输入。')
  if (total > 480) throw Error('图片中的小区域过多，请框选一部分再试。')
  recognizer ??= await load(base)
  const { session, dict } = recognizer
  const source = new OffscreenCanvas(sheet.width, sheet.height).getContext(
    '2d',
  )!
  for (let i = 0; i < sheet.gray.length; i++) {
    image.data[i * 4] =
      image.data[i * 4 + 1] =
      image.data[i * 4 + 2] =
        sheet.gray[i]
    image.data[i * 4 + 3] = 255
  }
  source.putImageData(image, 0, 0)
  const canvas = new OffscreenCanvas(320, 48)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const read: Word[][] = []
  let done = 0
  for (const row of rows) {
    const words: Word[] = []
    for (const box of row.boxes) {
      const scale = Math.min(36 / box.h, 2032 / box.w)
      const pad = 6
      const width = Math.max(96, Math.ceil((box.w * scale + 2 * pad) / 8) * 8)
      canvas.width = width
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, width, 48)
      ctx.drawImage(
        source.canvas,
        box.x,
        box.y,
        box.w,
        box.h,
        pad,
        6,
        box.w * scale,
        36,
      )
      const pixels = ctx.getImageData(0, 0, width, 48).data
      const size = width * 48
      const values = new Float32Array(size * 3)
      for (let i = 0; i < size; i++) values[i] = pixels[i * 4] / 127.5 - 1
      values.copyWithin(size, 0, size)
      values.copyWithin(2 * size, 0, size)
      const input = new Tensor('float32', values, [1, 3, 48, width])
      const out = await session.run({ [session.inputNames[0]]: input })
      const output = out[session.outputNames[0]]
      const word = decode(output, dict, box, scale, pad)
      // Verify the case of an isolated M against the printed glyph height.
      // A genuine capital M can indicate a major chord.
      if (/^[A-G][b#]?M$/.test(word.text)) {
        const left = box.x + Math.floor(box.w * 0.6)
        let height = 0
        for (let y = box.y; y < box.y + box.h; y++) {
          const row = y * sheet.width
          if (sheet.ink.subarray(row + left, row + box.x + box.w).includes(1))
            height++
        }
        if (height < box.h * 0.8) {
          word.text = word.text.slice(0, -1) + 'm'
          word.score = Math.min(word.score, 0.79)
        }
      }
      words.push(word)
      input.dispose()
      output.dispose()
      self.postMessage({ done: ++done, total })
    }
    read.push(words)
  }
  return { rows: assemble(read, rows), staffCount }
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage(await recognize(data.image, data.base))
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : '识别失败，请尝试裁剪图片。',
    })
  }
}
