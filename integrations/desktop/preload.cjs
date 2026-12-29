const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('motionDesktop', {
  openSchool: url => ipcRenderer.invoke('school:open', url),
  findCourses: code => ipcRenderer.invoke('school:discover', code),
  scanCourses: (ids, materials, grades, watch) => ipcRenderer.invoke('school:scan', ids, materials, grades, watch),
  openConsent: url => ipcRenderer.invoke('provider:consent', url)
});
