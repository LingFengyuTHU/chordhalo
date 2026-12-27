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
    if (path) await page.setInputFiles('#score-file', path)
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
  async function fixtureFile(mode, reverse = false) {
    const data = await page.evaluate(
      ({ mode, reverse }) => {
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
            for (let j = 0; j < 5; j++)
              ctx.fillRect(20 + j * 185, y + 58, 1, 46)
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
          ctx.fillText(
            reverse ? [...text].reverse().join('') : text,
            50,
            y + gap - 63,
          )
        }
        return c.toDataURL().split(',')[1]
      },
      { mode, reverse },
    )
    return {
      name: mode + (reverse ? '-b' : '') + '.png',
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    }
  }
  async function fixture(mode) {
    return scan(await fixtureFile(mode))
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
  const first = await fixtureFile('plain')
  const second = await fixtureFile('plain', true)
  const other = await scan(second)
  assert.notEqual(other, data)
  assert.ok(other)
  await page.click('#scan-undo')
  assert.equal(await source.inputValue(), beforeAppend)
  const tabs = page.locator('#scan-tabs button')
  // Repeated screenshot pastes, a multi-file drop and a picker addition
  // should collect a single batch without touching the corrected text.
  await page.evaluate((base64) => {
    const modal = document.querySelector('#score-dialog')
    const pixels = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    function transfer(...names) {
      const dt = new DataTransfer()
      for (const name of names)
        dt.items.add(new File([pixels], name, { type: 'image/png' }))
      return dt
    }
    for (const file of ['1.png', '2.png'])
      modal.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer(file) }),
      )
    modal.dispatchEvent(
      new DragEvent('drop', { dataTransfer: transfer('3.png', '4.png') }),
    )
  }, first.buffer.toString('base64'))
  assert.equal(await tabs.count(), 4)
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.click('#scan-add'),
  ])
  assert.ok(picker.isMultiple())
  await picker.setFiles(second)
  assert.equal(await tabs.count(), 5)
  assert.equal(await source.inputValue(), beforeAppend)
  const five = [
    second,
    first,
    await fixtureFile('numbers'),
    await fixtureFile('tab'),
    second,
  ]
  await page.setInputFiles('#score-file', five)
  assert.equal(await tabs.count(), 5)
  assert.ok(await page.isDisabled('#scan-add'))
  await page.click('#scan-later')
  assert.equal(await tabs.nth(1).getAttribute('aria-pressed'), 'true')
  await page.setInputFiles('#score-file', [...five, first])
  assert.match(await page.innerText('#scan-status'), /最多 5 张/)
  assert.equal(await tabs.count(), 5)
  assert.equal(await source.inputValue(), beforeAppend)
  await page.evaluate(() => {
    const step = document.querySelector('#scan-step')
    const watch = new MutationObserver(() => {
      if (step.textContent.includes('第 2 / 5')) {
        watch.disconnect()
        document.querySelector('#scan-run').click()
      }
    })
    watch.observe(step, { childList: true })
  })
  await page.click('#scan-run')
  await page.waitForSelector('#scan-status:text("已停止识别")')
  assert.equal(await source.inputValue(), beforeAppend)
  assert.match(await page.innerText('#scan-status'), /已停止/)
  const merged = [data, other, data, data, other].join('\n')
  assert.equal(await scan(), merged)
  assert.match(await page.innerText('#scan-status'), /合并 5 \/ 5 页/)
  await page.locator('.scan-index').nth(8).click()
  await page.waitForSelector('#scan-highlight')
  assert.equal(await tabs.nth(4).getAttribute('aria-pressed'), 'true')
  await page.locator('.scan-index').first().click()
  await page.waitForSelector('#scan-highlight')
  assert.equal(await tabs.first().getAttribute('aria-pressed'), 'true')
  if (process.env.CAPTURE_UI)
    await page
      .locator('#score-dialog')
      .screenshot({ path: 'node_modules/scan-pages.png' })
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(
    await page
      .locator('#score-dialog')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  )
  if (process.env.CAPTURE_UI)
    await page
      .locator('#score-dialog')
      .screenshot({ path: 'node_modules/scan-mobile.png' })
  await page.setViewportSize({ width: 1400, height: 920 })
  const [batchDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#scan-export'),
  ])
  assert.equal(
    (await readFile(await batchDownload.path(), 'utf8')).trim(),
    merged,
  )
  await page.click('#scan-undo')
  assert.equal(await source.inputValue(), beforeAppend)
  const broken = {
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('invalid'),
  }
  assert.equal(await scan([broken, broken]), beforeAppend)
  assert.match(await page.innerText('#scan-status'), /原有内容已保留/)
  await page.check('#scan-append')
  assert.equal(
    await scan([first, broken, second]),
    [beforeAppend, data, other].join('\n'),
  )
  assert.match(await page.innerText('#scan-status'), /第 2 页未识别/)
  assert.ok(await tabs.nth(1).evaluate((b) => b.classList.contains('failed')))
  await page.click('#scan-undo')
  await tabs.nth(1).click()
  await page.click('#scan-remove')
  assert.equal(await tabs.count(), 2)
  await tabs.first().click()
  await page.waitForSelector('#scan-image canvas')
  const bounds = await page.locator('#scan-image canvas').boundingBox()
  await page.mouse.move(bounds.x + 2, bounds.y + 2)
  await page.mouse.down()
  await page.mouse.move(
    bounds.x + bounds.width - 5,
    bounds.y + bounds.height * 0.48,
  )
  await page.mouse.up()
  await tabs.nth(1).click()
  await page.waitForSelector('#scan-image canvas')
  assert.ok(await page.isHidden('#scan-region'))
  await tabs.first().click()
  await page.waitForSelector('#scan-region')
  const combined = [beforeAppend, data.split('\n')[0], other].join('\n')
  assert.equal(await scan(), combined)
  await page.click('#scan-apply')
  assert.equal(
    await page.locator('.lyric-current .chord-symbol').first().innerText(),
    'Cmaj7',
  )
  assert.deepEqual(errors, [])
  await page.click('#lyrics-btn')
  assert.equal(await page.inputValue('#lyrics-text'), combined)
  console.log(
    'Verified five-page recognition, ordering, limits, cancellation, partial failure, crops and merged export/import',
  )
  console.log('Verified OCR, drag, undo, rename, export and stage import')
} finally {
  await browser.close()
  await server.close()
}
