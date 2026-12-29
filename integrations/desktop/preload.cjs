const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('motionDesktop', {
  openSchool: (url, code) => ipcRenderer.invoke('school:open', url, code),
  findCourses: code => ipcRenderer.invoke('school:discover', code),
  onCoursesDiscovered: listener => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('school:discovered', wrapped);
    return () => ipcRenderer.removeListener('school:discovered', wrapped);
  },
  checkSchoolConnections: () => ipcRenderer.invoke('school:check'),
  scanCourses: (ids, materials, grades, watch) => ipcRenderer.invoke('school:scan', ids, materials, grades, watch),
  openConsent: url => ipcRenderer.invoke('provider:consent', url),
  windowCommand: command => ipcRenderer.invoke('workspace:window-command', command)
});
