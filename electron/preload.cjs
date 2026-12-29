const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('desktop', {
  account: (action, data) => ipcRenderer.invoke('account', action, data),
  library: (action, data) => ipcRenderer.invoke('library', action, data),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  openRelease: (version) => ipcRenderer.invoke('open-release', version),
  installRelease: (version) => ipcRenderer.invoke('install-release', version),
  control: (action) => ipcRenderer.invoke('window', action),
  onMaximizedChange: (callback) => {
    let initial = true
    const listener = (_event, maximized) => {
      initial = false
      callback(maximized)
    }
    ipcRenderer.on('window-maximized', listener)
    ipcRenderer.invoke('window', 'isMaximized').then((value) => {
      if (initial) callback(value)
    })
    return () => {
      initial = false
      ipcRenderer.removeListener('window-maximized', listener)
    }
  },
  font: (family, bold, italic) => ipcRenderer.invoke('font', family, bold, italic),
  remember: (file) => ipcRenderer.invoke('remember', webUtils.getPathForFile(file)),
  reopen: (id) => ipcRenderer.invoke('reopen', id),
  forget: (ids) => ipcRenderer.invoke('forget', ids),
  save: (name, bytes, locale) => ipcRenderer.invoke('save', name, bytes, locale),
})
