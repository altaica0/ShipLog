// Puts a "ShipLog" shortcut on the desktop and in the Start menu: `npm run shortcuts`.
// The shortcuts open this copy of the app directly (the last build in out/), with no console window.
// Run it again if you move the project folder.
const { app, shell } = require('electron')
const path = require('node:path')

const root = path.resolve(__dirname, '..')

app.whenReady().then(() => {
  if (process.platform !== 'win32') {
    console.log('Shortcuts are only made on Windows.')
    return app.quit()
  }
  const options = {
    target: process.execPath, // this project's electron.exe
    args: `"${root}"`,
    cwd: root,
    description: 'ShipLog: a nautical map of your projects and ideas',
    icon: path.join(root, 'assets', 'icon.ico'),
    iconIndex: 0,
    appUserModelId: 'io.github.altaica0.shiplog', // same as src/main/index.ts & electron-builder.yml
  }
  const places = [
    path.join(app.getPath('desktop'), 'ShipLog.lnk'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'ShipLog.lnk'),
  ]
  let failed = false
  for (const file of places) {
    const ok = shell.writeShortcutLink(file, 'create', options) // creates or overwrites
    console.log(`${ok ? 'made' : 'could not make'} ${file}`)
    failed ||= !ok
  }
  app.exit(failed ? 1 : 0)
})
