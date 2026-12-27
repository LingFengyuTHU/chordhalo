import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { port: 5198, host: '127.0.0.1' } })
const browser = await chromium.launch({
  channel: process.env.BROWSER || 'chrome',
})
try {
  const page = await browser.newPage({ viewport: { width: 1350, height: 930 } })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(7000)
  const click = (s) => page.click(s)
  const key = (s) => page.keyboard.press(s)
  const text = (s) => page.innerText(s)
  const position = (i) =>
    page.waitForSelector(
      '#lyrics-line button[data-cue="' + i + '"][aria-current]',
    )
  const shot = async (name) => {
    if (process.env.CAPTURE_UI)
      await page
        .locator('.stage')
        .screenshot({ path: 'node_modules/' + name + '.png' })
  }
  // Exercise the real camera loop, gesture classifier, scheduler and DOM with
  // simulated landmarks and a live canvas video stream. No webcam required.
  await page.addInitScript(() => {
    const frames = document.createElement('canvas')
    frames.width = 640
    frames.height = 480
    const ctx = frames.getContext('2d')
    navigator.mediaDevices.getUserMedia = async () => {
      ctx.fillStyle = '#102c25'
      setInterval(() => ctx.fillRect(0, 0, 640, 480), 30)
      return frames.captureStream(30)
    }
    window.pose = {}
    window.seen = 0
    window.strings = 0
    const play = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 0.25) window.strings++
      return play.apply(this, args)
    }
    function hand(pose, right) {
      const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }))
      for (const [i, tip] of [8, 12, 16, 20].entries()) {
        const x = (i - 1.5) * 0.32
        world[tip - 3] = { x, y: 1, z: 0 }
        world[tip - 2] = { x, y: 1.25, z: 0 }
        world[tip] = { x, y: pose === 'gathered' ? 0.68 : 1.8, z: 0 }
      }
      world[4] = { ...world[8], x: pose === 'thumb' ? -0.54 : -1.25 }
      const image = world.map((p) => ({
        x: (right ? 0.25 : 0.75) + p.x * 0.08,
        y: 0.7 - p.y * 0.11,
        z: 0,
      }))
      return { world, image }
    }
    window.detect = () => {
      window.seen++
      const hands = []
      if (window.pose.left) hands.push(hand(window.pose.left, false))
      if (window.pose.right) hands.push(hand(window.pose.right, true))
      return {
        worldLandmarks: hands.map((h) => h.world),
        landmarks: hands.map((h) => h.image),
      }
    }
  })
  await page.route('**/vision_bundle-*.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export const FilesetResolver={isSimdSupported:()=>false}, HandLandmarker={createFromOptions:()=>({detectForVideo:window.detect,close(){}})}',
    }),
  )
  const pose = async (left, count = 5, right = '') => {
    await page.evaluate(
      (value) => {
        window.pose = value
        window.seen = 0
      },
      { left, right },
    )
    await page.waitForFunction((n) => window.seen >= n, count)
  }
  await page.goto(server.resolvedUrls.local[0])
  await click('#guide-enter')
  assert.ok(await page.isHidden('#follow-switch'))
  await click('#lyrics-btn')
  await page.fill(
    '#lyrics-text',
    '{title: 跟谱练习}\n[G]第一格 [G]同名和弦\n[D/F#]换行后 [Am7]继续\n这里保持\n[Cadd9][G/B]\n[F]最后一格',
  )
  await page.check('#import-follow')
  await click('#lyrics-apply')
  assert.ok(await page.isHidden('#wheel-wrap'))
  assert.ok(await page.isHidden('#speed-wrap'))
  assert.equal(await text('#current'), 'G')
  assert.equal(await text('#next-chord'), 'G')
  assert.equal(await text('#later-chord'), 'D/F#')
  await position(0)
  await click('#lyrics-line [data-cue="1"]')
  await position(1)
  await key('ArrowDown')
  await position(2)
  await shot('follow-stage')
  await key('ArrowDown')
  assert.equal(await text('.lyric-current'), '这里保持')
  assert.equal(await text('#current'), 'D/F#')
  await key('ArrowDown')
  await position(4)
  await click('#locate-cue')
  await click('.cue-list [data-cue="6"]')
  await position(6)
  assert.ok(await page.isDisabled('#next-cue'))
  await key('ArrowRight')
  await position(6)
  await key('ArrowLeft')
  await position(5)
  await page.setViewportSize({ width: 375, height: 800 })
  await shot('follow-mobile')
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  assert.ok(
    await page.evaluate(
      () =>
        document.querySelector('.stage-read').getBoundingClientRect().bottom <=
        document.querySelector('#lyrics-line').getBoundingClientRect().top,
    ),
  )
  await page.setViewportSize({ width: 1350, height: 930 })
  await key('Home')
  await position(0)
  await click('#camera')
  await page.waitForSelector('#camera:text("关闭摄像头")')
  await click('#play')
  await page.waitForSelector('#stage-state:text("伴奏进行中")')
  await pose('open', 7)
  assert.equal(await text('#input-state'), '左手轻握拳')
  await pose('thumb')
  await pose('open')
  await position(0)
  await pose('gathered')
  assert.equal(await text('#input-state'), '张掌换和弦')
  await pose('open', 3)
  await position(1)
  await pose('open', 25)
  await position(1)
  await pose('gathered')
  await pose('', 3)
  await pose('open')
  await position(1)
  await page.evaluate(() => {
    window.filled = false
    const fill = document.querySelector('#fill')
    new MutationObserver(() => {
      if (fill.textContent === '已预约加花') window.filled = true
    }).observe(fill, { childList: true })
  })
  await pose('gathered', 6, 'gathered')
  await pose('open', 5, 'open')
  await position(2)
  assert.ok(await page.evaluate(() => window.filled))
  await pose('')
  assert.equal(await text('#current'), 'D/F#')
  await page.evaluate(() => {
    document.querySelector('#next-cue').click()
    document.querySelector('#next-cue').click()
  })
  assert.equal(await text('#current'), 'D/F#')
  assert.match(await text('#pending'), /Am7/)
  await position(3)
  await click('#play')
  await page.selectOption('#lyric-layout', 'single')
  await page.uncheck('#show-chords')
  assert.ok(await page.isHidden('.stage-read'))
  await click('#save-song')
  await click('#book-save')
  await click('#dialog .dialog-head button')
  await click('#free-play')
  assert.ok(await page.isVisible('#wheel'))
  await page.selectOption('#performance-mode', 'manual')
  await pose('', 5, 'open')
  await page.evaluate(() => {
    window.strings = 0
  })
  await pose('', 5, 'gathered')
  await pose('', 3, 'open')
  const strings = await page.evaluate(() => window.strings)
  assert.equal(strings, 5)
  await pose('', 12, 'open')
  assert.equal(await page.evaluate(() => window.strings), strings)
  await click('#camera')
  await page.reload()
  await click('#guide-enter')
  await click('#library')
  await click('.load-song')
  await position(0)
  assert.equal(await page.inputValue('#lyric-layout'), 'single')
  assert.ok(await page.isHidden('.stage-read'))
  assert.ok(await page.isHidden('#wheel-wrap'))
  await click('#lyrics-btn')
  await page.fill('#lyrics-text', '只有歌词\n普通翻行')
  await click('#lyrics-apply')
  assert.ok(await page.isVisible('#wheel'))
  assert.ok(await page.isHidden('#follow-switch'))
  assert.ok(await page.isVisible('#speed-wrap'))
  assert.deepEqual(errors, [])
  console.log(
    'Verified follow navigation, left palm, simultaneous fill, beat sync, manual strum, library, mobile and wheel fallback',
  )
} finally {
  await browser.close()
  await server.close()
}
