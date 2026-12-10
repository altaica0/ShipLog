import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { sanitizeProject } from '../shared/format'
import type { Change, Layout, Snapshot } from '../shared/types'
import { isSafeId, ShipLogStore } from './store'

const isDev = !app.isPackaged
/** Set by the end-to-end tests (npm run test:e2e). */
const isE2E = !!process.env.SHIPLOG_E2E
const envDataDir = process.env.SHIPLOG_DATA_DIR
let win: BrowserWindow | null = null
let store: ShipLogStore | null = null

interface Settings {
  dataDir?: string
}

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')

async function readSettings(): Promise<Settings> {
  try {
    return JSON.parse(await fsp.readFile(settingsFile(), 'utf8')) as Settings
  } catch {
    return {}
  }
}

async function writeSettings(settings: Settings): Promise<void> {
  await fsp.mkdir(path.dirname(settingsFile()), { recursive: true })
  await fsp.writeFile(settingsFile(), JSON.stringify(settings, null, 2), 'utf8')
}

/** SHIPLOG_DATA_DIR wins (handy for testing), then the saved choice, then Documents/ShipLog. */
async function resolveDataDir(): Promise<string> {
  if (envDataDir) return path.resolve(envDataDir)
  return (await readSettings()).dataDir ?? path.join(app.getPath('documents'), 'ShipLog')
}

async function openStore(dataDir: string): Promise<ShipLogStore> {
  store?.close()
  const next = new ShipLogStore(dataDir, (change: Change) => win?.webContents.send('shiplog:changed', change))
  await next.open()
  store = next
  return next
}

function requireStore(): ShipLogStore {
  if (!store) throw new Error('Data folder is not open yet')
  return store
}

function requireId(id: unknown): string {
  if (!isSafeId(id)) throw new Error(`Invalid project id: ${String(id)}`)
  return id
}

function registerIpc(): void {
  ipcMain.handle('shiplog:load', (): Promise<Snapshot> => requireStore().snapshot())
  ipcMain.handle('shiplog:save', (_e, project: unknown) => {
    const clean = sanitizeProject(project)
    requireId(clean.id)
    return requireStore().save(clean)
  })
  ipcMain.handle('shiplog:create', (_e, title: unknown) => requireStore().create(typeof title === 'string' ? title : ''))
  ipcMain.handle('shiplog:trash', (_e, id: unknown) => requireStore().trash(requireId(id)))
  ipcMain.handle('shiplog:saveLayout', (_e, layout: Layout) => requireStore().saveLayout(layout))
  ipcMain.handle('shiplog:openFile', async (_e, id: unknown) => {
    const error = await shell.openPath(requireStore().filePath(requireId(id)))
    if (error) throw new Error(error)
  })
  ipcMain.handle('shiplog:openFolder', async () => {
    const error = await shell.openPath(requireStore().dataDir)
    if (error) throw new Error(error)
  })
  ipcMain.handle('shiplog:chooseFolder', async (): Promise<Snapshot | null> => {
    const options: Electron.OpenDialogOptions = {
      title: 'Choose the folder that holds your projects',
      // Start one level up, so the current folder is one of the choices and "New folder" makes a sibling.
      defaultPath: store ? path.dirname(store.dataDir) : undefined,
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    const opened = await openStore(picked)
    if (!envDataDir) await writeSettings({ ...(await readSettings()), dataDir: picked })
    return opened.snapshot()
  })
}

function appIconPath(): string {
  const file = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const base = app.isPackaged ? process.resourcesPath : app.getAppPath()
  return path.join(base, 'assets', file)
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 820,
    minHeight: 520,
    show: false,
    title: 'ShipLog',
    icon: appIconPath(),
    backgroundColor: '#26baa8',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Test windows may sit behind other windows; keep them rendering at full speed.
      backgroundThrottling: !isE2E,
    },
  })

  // Under test the window opens without taking focus, so a test run doesn't steal your keyboard.
  win.once('ready-to-show', () => (isE2E ? win?.showInactive() : win?.show()))
  win.on('closed', () => {
    win = null
  })

  // Links open in the real browser; the app window itself never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== new URL(win?.webContents.getURL() || url).origin) event.preventDefault()
  })

  if (isDev) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'F12') win?.webContents.toggleDevTools()
      else if (input.control && input.key.toLowerCase() === 'r') win?.webContents.reload()
      else return
      event.preventDefault()
    })
  }

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (isDev && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

// The whole interface is pixel art, including its typeface. Coloured sub-pixel smoothing would put a
// fringe on every letter, so text is drawn with plain smoothing, which leaves whole pixels untouched.
app.commandLine.appendSwitch('disable-lcd-text')

// Matches the Start menu and desktop shortcuts (scripts/shortcuts.cjs) and installer appId,
// so Windows groups the window with them on the taskbar and shows the ShipLog icon.
if (process.platform === 'win32' && !isE2E) app.setAppUserModelId('io.github.altaica0.shiplog')

// A SHIPLOG_DATA_DIR run (tests, a second folder) gets its own profile, so it opens next to the
// everyday window instead of being folded into it by the single-instance lock.
if (envDataDir) {
  const id = createHash('sha1').update(path.resolve(envDataDir)).digest('hex').slice(0, 12)
  app.setPath('userData', path.join(app.getPath('temp'), 'shiplog-sessions', id))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    registerIpc()
    try {
      await openStore(await resolveDataDir())
    } catch (err) {
      dialog.showErrorBox('ShipLog could not open its data folder', String(err))
    }
    createWindow()
  })

  app.on('window-all-closed', () => {
    store?.close()
    app.quit()
  })
}
