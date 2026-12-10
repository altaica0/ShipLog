// The ShipLog sea chart: isometric ships, parchment inspector edits, creating vessels,
// external markdown edits, dragging ships, zoom/fit, Trash prompt, and switching boards.
const fs = require('node:fs')
const path = require('node:path')

module.exports = async ({ app, win, dataDir, check, read, write, shot, sleep, tempDir }) => {
  const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('.md'))
  const ship = (id) => win.locator(`.ship-marker[data-id="${id}"]`)

  await win.waitForSelector('.shiplog-view.shown .ship-marker', { timeout: 20000 })
  await sleep(700)
  await shot('shiplog-1-sea.png')
  check((await win.locator('.ship-marker').count()) === files.length, `all ${files.length} vessels are on the sea`)
  check((await win.locator('.counts .count', { hasText: '2 shipped' }).count()) === 1, 'shipped fleet count is shown')
  check((await ship('kite-photos').getAttribute('data-status')) === 'dropped', 'dropped projects carry dropped status')
  check((await ship('weather-station').getAttribute('data-status')) === 'blocked', 'blocked projects carry blocked status')

  // ---- edit a vessel in the parchment details panel ----
  await ship('weather-station').click()
  await win.waitForSelector('.details')
  await win.locator('.status-seg button', { hasText: 'Active' }).click()
  await win.getByLabel('Next step').fill('order a new humidity sensor')
  await sleep(900)
  const station = read('weather-station.md')
  check(
    station.includes('status: active') && station.includes('next: order a new humidity sensor'),
    'panel edits are written to the markdown file',
  )
  check(station.includes('The humidity readings creep upward'), 'notes survive the rewrite')
  check((await ship('weather-station').getAttribute('data-status')) === 'active', 'vessel updates status live')

  // ---- Tab indents in the notes instead of leaving them ----
  const notes = win.getByLabel('Notes')
  await notes.click()
  await win.keyboard.press('Control+End')
  await win.keyboard.type('\n- [ ] check the housing\n- [ ] dry it out')
  await win.keyboard.press('Home')
  await win.keyboard.press('Tab')
  check(await notes.evaluate((el) => document.activeElement === el), 'Tab keeps focus in the notes')
  await win.keyboard.press('End')
  await win.keyboard.type(' first')
  await sleep(900)
  check(
    read('weather-station.md').endsWith('\n- [ ] check the housing\n\t- [ ] dry it out first\n'),
    'Tab nests a checklist item with a real tab in the file',
  )
  await win.keyboard.press('Shift+Tab')
  check((await notes.inputValue()).endsWith('\n- [ ] dry it out first'), 'Shift+Tab takes the indent back off')
  await win.keyboard.press('Control+z')
  check((await notes.inputValue()).endsWith('\n\t- [ ] dry it out first'), 'Ctrl+Z undoes Shift+Tab')
  await shot('shiplog-2-panel.png')
  await win.keyboard.press('Escape')
  check((await win.locator('.details').count()) === 0, 'Esc closes the parchment panel')
  await win.getByLabel('Fit view').click()
  await sleep(400)

  // ---- double-click open water in the middle of the bay to add a project ----
  const box = await win.locator('.sea-canvas').boundingBox()
  const cx = box.x + box.width * 0.5
  const cy = box.y + box.height * 0.5
  check(
    await win.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('sea-canvas') === true, {
      x: cx,
      y: cy,
    }),
    'the middle of the bay is open water',
  )
  await win.mouse.dblclick(cx, cy)
  await win.waitForSelector('.draft input', { timeout: 3000 })
  await sleep(600)
  check((await win.locator('.draft input').count()) === 1, 'the name box stays open after double-clicking the sea')
  check(await win.evaluate(() => document.activeElement?.closest('.draft') !== null), 'the name box has keyboard focus')
  await win.keyboard.type('Test Project')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.ship-marker[data-id="test-project"]')
  await sleep(600)
  check(fs.existsSync(path.join(dataDir, 'test-project.md')), 'the new project is saved as test-project.md')
  check(read('test-project.md').includes('stage: idea\nstatus: paused\n'), 'a new project starts as a paused idea buoy')
  check((await win.locator('.details-title').inputValue()) === 'Test Project', 'the panel opens on the new vessel')
  await win.keyboard.press('Escape')
  await sleep(400)
  check(!!JSON.parse(read('.shiplog/layout.json')).positions['test-project'], 'its sea position is saved to .shiplog/layout.json')

  // ---- external file edit updates live ----
  write('chess-engine.md', read('chess-engine.md').replace('status: paused', 'status: blocked'))
  await win.waitForSelector('.ship-marker[data-id="chess-engine"][data-status="blocked"]', { timeout: 5000 }).then(
    () => check(true, 'outside edits show up live'),
    () => check(false, 'outside edits show up live'),
  )

  // ---- dragging a vessel saves its new world position ----
  const before = JSON.parse(read('.shiplog/layout.json')).positions['trail-guide']
  const trail = await ship('trail-guide').boundingBox()
  await win.mouse.move(trail.x + trail.width / 2, trail.y + trail.height / 2)
  await win.mouse.down()
  await win.mouse.move(trail.x + trail.width / 2 + 90, trail.y + trail.height / 2 + 45, { steps: 10 })
  await win.mouse.up()
  await sleep(700)
  const after = JSON.parse(read('.shiplog/layout.json')).positions['trail-guide']
  check(after.x !== before.x && after.y !== before.y, 'dragging a vessel saves its new position')

  // ---- zoom controls adjust crisp pixel scale ----
  const zoomBefore = await win.locator('.zoom-readout').innerText()
  await win.getByLabel('Zoom in').click()
  await sleep(150)
  const zoomAfter = await win.locator('.zoom-readout').innerText()
  check(zoomBefore !== zoomAfter, 'zoom controls change the pixel scale')
  await win.getByLabel('Fit view').click()
  await sleep(250)

  // ---- Trash prompt asks first; cancelling keeps the file ----
  await ship('test-project').click()
  await win.waitForSelector('.details')
  win.once('dialog', (d) => d.dismiss())
  await win.locator('.danger-btn').click()
  await sleep(300)
  check(fs.existsSync(path.join(dataDir, 'test-project.md')), 'cancelling the Trash prompt keeps the file')
  await win.keyboard.press('Escape')
  await sleep(300)
  await shot('shiplog-3-final.png')

  // ---- Change folder -> empty folder creates a fresh chart ----
  const empty = tempDir('new-chart')
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, empty)
  await win.locator('button', { hasText: 'Change' }).click()
  await win.waitForSelector('.ship-marker[data-id="welcome"]', { timeout: 8000 }).catch(() => {})
  await sleep(700)
  check((await win.locator('.ship-marker').count()) === 1, 'an empty folder starts a new chart with just the welcome vessel')
  check(fs.existsSync(path.join(empty, 'welcome.md')), 'the welcome project is written into that folder')
  await shot('shiplog-4-new-chart.png')
}
