// Shared setup for the end-to-end tests. Each test drives the built app against a fresh temp copy
// of the made-up board in e2e/fixture, so your own data folder is never read or written.
const { _electron } = require('playwright-core')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const FIXTURE = path.join(__dirname, 'fixture')
const SHOTS = path.join(os.tmpdir(), 'shiplog-e2e-shots')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

/** The profile folder the app gives a SHIPLOG_DATA_DIR run (see src/main/index.ts). */
const profileFor = (dataDir) =>
  path.join(os.tmpdir(), 'shiplog-sessions', crypto.createHash('sha1').update(path.resolve(dataDir)).digest('hex').slice(0, 12))

async function launch() {
  const temps = []
  const tempDir = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `shiplog-e2e-${name}-`))
    temps.push(dir)
    return dir
  }
  const dataDir = tempDir('data')
  fs.cpSync(FIXTURE, dataDir, { recursive: true })
  fs.mkdirSync(SHOTS, { recursive: true })

  const env = { ...process.env, SHIPLOG_DATA_DIR: dataDir, SHIPLOG_E2E: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [ROOT],
    cwd: ROOT,
    env,
  })
  const win = await app.firstWindow()

  let failures = 0
  const check = (ok, message) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`)
    if (!ok) failures++
  }
  win.on('pageerror', (err) => check(false, `no errors in the page (${err.message})`))
  win.on('console', (m) => m.type() === 'error' && console.log(`[console.error] ${m.text()}`))

  return {
    app,
    win,
    dataDir,
    check,
    sleep,
    tempDir,
    read: (file) => fs.readFileSync(path.join(dataDir, file), 'utf8').replace(/\r\n/g, '\n'),
    write: (file, text) => fs.writeFileSync(path.join(dataDir, file), text),
    shot: (name) => win.screenshot({ path: path.join(SHOTS, name) }),
    async finish() {
      await app.close().catch(() => {})
      const profile = profileFor(dataDir)
      for (const dir of [...temps, profile]) remove(dir)
      try {
        fs.rmdirSync(path.dirname(profile)) // only goes if no other run is using it
      } catch {}
      return failures
    },
  }
}

module.exports = { launch, SHOTS }
