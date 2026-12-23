const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 800, height: 600, show: process.env.MODE !== 'hidden' });
  void w.loadURL('data:text/html,<button onclick="window.r=confirm(\'yes?\');document.title=\'r=\'+window.r">go</button>');
});
