import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { port: 5199, host: '127.0.0.1' } })
const browser = await chromium.launch({
  channel: process.env.BROWSER || 'chrome',
})
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 } })
  const errors = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const click = (s) => page.click(s)
  const value = (s) => page.inputValue(s)
  const text = (s) => page.innerText(s)
  const notes = () => page.locator('#wheel .note').allTextContents()
  const close = () => click('#dialog .dialog-head button')
  const shot = async (name) => {
    if (process.env.CAPTURE_UI)
      await page.screenshot({
        path: 'node_modules/' + name + '.png',
        fullPage: true,
      })
  }
  const range = async (selector, n) =>
    page.locator(selector).evaluate((input, n) => {
      input.value = String(n)
      input.dispatchEvent(new Event('input'))
    }, n)
  const importFile = async (file) => {
    await click('#lyrics-btn')
    await page.setInputFiles('#lyrics-file', file)
    await page.waitForFunction(
      () => document.querySelector('#lyrics-text').value.length > 0,
    )
  }
  // Follow the actual MP3 samples and playback rates to the Web Audio output.
  await page.addInitScript(() => {
    const samples = new WeakMap()
    const arrayBuffer = Response.prototype.arrayBuffer
    const decode = BaseAudioContext.prototype.decodeAudioData
    const start = AudioBufferSourceNode.prototype.start
    window.played = []
    Response.prototype.arrayBuffer = async function (...args) {
      const bytes = await arrayBuffer.apply(this, args)
      const note = this.url.match(/\/audio\/([A-G][2-4])\.mp3$/)?.[1]
      if (note)
        samples.set(
          bytes,
          { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[note[0]] +
            12 * (Number(note[1]) + 1),
        )
      return bytes
    }
    BaseAudioContext.prototype.decodeAudioData = async function (
      bytes,
      ...args
    ) {
      const result = await decode.call(this, bytes, ...args)
      if (samples.has(bytes)) samples.set(result, samples.get(bytes))
      return result
    }
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (samples.has(this.buffer))
        window.played.push(
          samples.get(this.buffer) +
            Math.round(12 * Math.log2(this.playbackRate.value)),
        )
      return start.apply(this, args)
    }
  })
  const clearNotes = () =>
    page.evaluate(() => {
      window.played = []
    })
  const lowest = () => page.evaluate(() => Math.min(...window.played))
  await page.goto(server.resolvedUrls.local[0])
  await click('#guide-enter')
  await click('#library')
  assert.equal(await page.isHidden('#book-form'), true)
  await close()
  const first = await notes()
  const source =
    '{title: 配环练习}\n{key: G}\n[G]甲[G/B]乙[D/F#]丙\n[Cadd9][Fmaj7][G/B][D/F♯][Bø7][E7(b9)]\n[Em7][Bb][C6/9/E][F#sus2][N.C.][C7alt]'
  await importFile({
    name: '练习.cho',
    mimeType: 'text/plain',
    buffer: Buffer.from(source),
  })
  await page.waitForSelector('#fit-preview:visible')
  assert.equal(await page.isChecked('#auto-wheel'), false)
  assert.match(await text('#fit-warning'), /C7alt/)
  assert.match(await text('#fit-count'), /11 格.*2 页/)
  await click('#lyrics-apply')
  assert.deepEqual(await notes(), first)
  await click('#fit-wheel')
  assert.ok(await page.isChecked('#auto-wheel'))
  await shot('fit')
  await click('#lyrics-apply')
  const expected = [
    'G',
    'G/B',
    'D/F#',
    'Cadd9',
    'Fmaj7',
    'Bm7b5',
    'E7b9',
    'Em7',
    'Bb',
  ]
  assert.deepEqual(await notes(), expected)
  assert.equal(await value('#key'), '7')
  await click('#next-wheel')
  assert.deepEqual(await notes(), ['C6/9/E', 'F#sus2'])
  assert.equal(await text('#current'), 'G')
  await page.keyboard.press('1')
  assert.equal(await text('#current'), 'C6/9/E')
  await page.keyboard.press('BracketLeft')
  assert.deepEqual(await notes(), expected)
  await page.keyboard.press('1')
  await range('#bpm', 106)
  await range('#lyric-rate', 31)
  await page.selectOption('#style', 'strum')
  await click('[data-section="B"]')
  await shot('stage-fit')
  await click('#play')
  await page.waitForSelector('#stage-state:text("伴奏进行中")')
  await clearNotes()
  await page.keyboard.press('2')
  await page.waitForFunction(
    () => document.querySelector('#current').textContent === 'G/B',
  )
  assert.equal(await lowest(), 47)
  await clearNotes()
  await page.keyboard.press('3')
  await page.waitForFunction(
    () => document.querySelector('#current').textContent === 'D/F#',
  )
  assert.equal(await lowest(), 42)
  assert.equal(await page.isDisabled('#fit-wheel'), true)
  await click('#play')
  await page.selectOption('#lyric-layout', 'single')
  await click('#save-song')
  assert.equal(await value('#book-name'), '配环练习')
  await click('#book-save')
  assert.match(await text('#book-message'), /已保存/)
  await page.fill('#book-name', '配环练习 · B')
  await click('#book-save')
  assert.equal(await page.locator('.book-entry').count(), 1)
  await page.fill('#book-name', '副本')
  await click('#book-copy')
  assert.equal(await page.locator('.book-entry').count(), 2)
  await shot('book')
  await close()
  await click('#edit')
  await shot('editor')
  await page.selectOption('[data-bass="0"]', '4')
  assert.equal(
    await page.locator('.editor-row strong').first().innerText(),
    'G/B',
  )
  await click('#apply')
  assert.equal(await text('#current'), 'G/B')
  await page.selectOption('#performance-mode', 'manual')
  await clearNotes()
  await click('#play')
  await page.waitForFunction(() => window.played.length >= 4)
  assert.equal(await lowest(), 47)
  await page.reload()
  await click('#guide-enter')
  assert.equal(await text('#current'), 'G/B')
  await click('#library')
  await page.fill('#book-search', '· B')
  assert.equal(await page.locator('.book-entry').count(), 1)
  await click('.load-song')
  assert.equal(await value('#performance-mode'), 'auto')
  assert.equal(await value('#lyric-layout'), 'single')
  assert.equal(await value('#lyric-rate'), '31')
  assert.equal(await value('#style'), 'strum')
  assert.equal(await value('#bpm'), '106')
  assert.equal(await value('#key'), '7')
  assert.equal(
    await page.getAttribute('[data-section="B"]', 'aria-pressed'),
    'true',
  )
  assert.deepEqual(await notes(), expected)
  await click('#lyrics-btn')
  assert.equal(await value('#lyrics-text'), source)
  await click('#scan-open')
  await page.fill('#scan-text', '[D/F#]甲[Am/G]乙')
  await page.check('#scan-wheel')
  await click('#scan-apply')
  assert.deepEqual(await notes(), ['D/F#', 'Am/G'])
  await page.selectOption('#style', 'fingerpick')
  await click('[data-section="A"]')
  await click('#play')
  await page.waitForSelector('#bar:text("1/4")')
  await clearNotes()
  await page.keyboard.press('2')
  await page.waitForFunction(
    () => document.querySelector('#current').textContent === 'Am/G',
  )
  assert.equal(await lowest(), 43)
  await click('#play')
  await page.setViewportSize({ width: 375, height: 800 })
  await click('#library')
  assert.equal(await text('#book-save'), '保存')
  await page.fill('#book-name', '校对谱')
  await click('#book-save')
  await shot('book-mobile')
  await page.fill('#book-search', '副本')
  page.once('dialog', (d) => d.dismiss())
  await click('.delete-song')
  assert.equal(await page.locator('.book-entry').count(), 1)
  page.once('dialog', (d) => d.accept())
  await click('.delete-song')
  assert.equal(await page.locator('.book-entry').count(), 0)
  await close()
  await click('#edit')
  await shot('editor-mobile')
  assert.ok(
    await page.evaluate(
      () =>
        document.querySelector('#dialog').scrollWidth <=
        document.querySelector('#dialog').clientWidth,
    ),
  )
  await close()
  await page.setViewportSize({ width: 1360, height: 960 })
  for (const file of process.argv.slice(2)) {
    await importFile(file)
    await page.waitForSelector('#fit-names:visible')
    console.log(
      'Local sample',
      await text('#fit-count'),
      await text('#fit-warning'),
    )
    await page.check('#auto-wheel')
    await click('#lyrics-apply')
    assert.ok((await notes()).length > 0)
  }
  assert.deepEqual(errors, [])
  console.log(
    'Library, automatic wheel, slash-chord playback and editor checks passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
