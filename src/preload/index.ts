import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Change, ShipLogApi } from '../shared/types'

const api: ShipLogApi = {
  load: () => ipcRenderer.invoke('shiplog:load'),
  save: (project) => ipcRenderer.invoke('shiplog:save', project),
  create: (title) => ipcRenderer.invoke('shiplog:create', title),
  trash: (id) => ipcRenderer.invoke('shiplog:trash', id),
  saveLayout: (layout) => ipcRenderer.invoke('shiplog:saveLayout', layout),
  openFile: (id) => ipcRenderer.invoke('shiplog:openFile', id),
  openFolder: () => ipcRenderer.invoke('shiplog:openFolder'),
  chooseFolder: () => ipcRenderer.invoke('shiplog:chooseFolder'),
  onChange: (listener) => {
    const handler = (_event: IpcRendererEvent, change: Change) => listener(change)
    ipcRenderer.on('shiplog:changed', handler)
    return () => {
      ipcRenderer.removeListener('shiplog:changed', handler)
    }
  },
}

contextBridge.exposeInMainWorld('shiplog', api)
