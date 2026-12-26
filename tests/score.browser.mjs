import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'

const server = await preview({ preview: { port: 5196, host: '127.0.0.1' } })
const browser = await chromium.launch({
  channel: process.env.BROWSER || 'chrome',
})
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 920 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('requestfailed', (r) => console.log('Failed', r.url().slice(0, 140)))
  await page.goto(server.resolvedUrls.local[0])
  await page.click('#guide-enter')
  await page.click('#lyrics-btn')
  await page.click('#scan-open')
  const source = page.locator('#scan-text')
  async function scan(path) {
    await page.setInputFiles('#score-file', path)
    await page.waitForFunction(
      () => !document.querySelector('#scan-run').disabled,
    )
    await page.click('#scan-run')
    await page.waitForFunction(
      () => document.querySelector('#scan-run').textContent === '开始识别',
      null,
      { timeout: 120000 },
    )
    console.log(
      await page.innerText('#scan-status'),
      await page.innerText('#scan-count'),
    )
    return source.inputValue()
  }
  async function fixture(mode) {
    const data = await page.evaluate((mode) => {
      const c = document.createElement('canvas')
      c.width = 800
      const gap = mode === 'tab' ? 260 : mode === 'numbers' ? 173 : 113
      c.height = gap * 2 + 24
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#111'
      for (const [row, text] of [
        '微风吹过河岸星光',
        '白云悄悄飘过天空',
      ].entries()) {
        const y = row * gap + 44
        ctx.font = 'bold 29px Arial'
        ctx.fillText(['C', 'Am7'][row], 50, y)
        ctx.fillText(['G/B', 'F'][row], 210, y)
        if (mode === 'tab') {
          for (let j = 0; j < 6; j++) ctx.fillRect(20, y + 58 + j * 9, 760, 1)
          for (let j = 0; j < 5; j++) ctx.fillRect(20 + j * 185, y + 58, 1, 46)
          ctx.font = '18px Arial'
          ctx.fillText('TAB', 24, y + 84)
        }
        if (mode !== 'plain') {
          ctx.font = '26px Arial'
          ctx.fillText(
            '|  1   2   3   4   |  5   6   7   0  |',
            50,
            y + gap - 115,
          )
          ctx.fillRect(78, y + gap - 110, 54, 2)
        }
        ctx.font = '40px Microsoft YaHei'
        ctx.fillText(text, 50, y + gap - 63)
      }
      return c.toDataURL().split(',')[1]
    }, mode)
    return scan({
      name: mode + '.png',
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    })
  }
  const data = await fixture('plain')
  assert.equal(data, '[C]微风吹过[G/B]河岸星光\n[Am7]白云悄悄[F]飘过天空')
  assert.equal(await fixture('numbers'), data)
  assert.equal(await fixture('tab'), data)
  const chip = page.locator('.scan-chord').first()
  const cell = page.locator('[data-row="0"][data-offset="2"] .scan-letter')
  await chip.dragTo(cell)
  assert.match(await source.inputValue(), /^微风\[C\]吹/)
  await page.click('#scan-undo')
  assert.equal(await source.inputValue(), data)
  await chip.click()
  await page.fill('#scan-name', 'Cmaj7')
  await page.click('#scan-edit .primary')
  assert.match(await source.inputValue(), /^\[Cmaj7\]/)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#scan-export'),
  ])
  assert.ok(download.suggestedFilename().endsWith('.cho'))
  assert.equal(
    (await readFile(await download.path(), 'utf8')).trim(),
    await source.inputValue(),
  )
  const beforeAppend = await source.inputValue()
  await page.check('#scan-append')
  assert.equal(await fixture('plain'), beforeAppend + '\n' + data)
  await page.click('#scan-undo')
  assert.equal(await source.inputValue(), beforeAppend)
  await page.uncheck('#scan-append')
  await cell.click()
  await page.fill('#scan-name', 'Dm7')
  await page.click('#scan-edit .primary')
  assert.match(await source.inputValue(), /微风\[Dm7\]吹/)
  await page.getByRole('button', { name: 'Dm7', exact: true }).click()
  await page.click('#scan-delete')
  assert.equal(await source.inputValue(), beforeAppend)
  await chip.dragTo(
    page.locator('[data-row="1"][data-offset="2"] .scan-letter'),
  )
  assert.match(await source.inputValue(), /白云\[Cmaj7\]悄/)
  await page.click('#scan-undo')
  const box = await page.locator('#scan-image canvas').boundingBox()
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 5, box.y + box.height * 0.48)
  await page.mouse.up()
  assert.ok(await page.isVisible('#scan-region'))
  await page.click('#scan-run')
  await page.waitForFunction(
    () => document.querySelector('#scan-run').textContent === '开始识别',
  )
  assert.equal(await source.inputValue(), data.split('\n')[0])
  await page.click('#scan-undo')
  await page.click('#scan-reset')
  await page.click('#scan-run')
  await page.click('#scan-run')
  assert.equal(await source.inputValue(), beforeAppend)
  await page.click('#scan-apply')
  assert.equal(
    await page.locator('.lyric-current .chord-symbol').first().innerText(),
    'Cmaj7',
  )
  assert.deepEqual(errors, [])
  console.log('Verified OCR, drag, undo, rename, export and stage import')
} finally {
  await browser.close()
  await server.close()
}
