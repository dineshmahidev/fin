const { app, BrowserWindow, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const WEB_URL = process.env.FINANCEPRO_WEB_URL || '';
const WEB_DIST = path.join(__dirname, '..', 'web', 'dist', 'index.html');

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: 'FinancePro',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (WEB_URL) {
    win.loadURL(WEB_URL);
  } else if (fs.existsSync(WEB_DIST)) {
    win.loadFile(WEB_DIST);
  } else {
    win.loadURL('http://localhost:5173');
  }

  win.on('closed', () => { /* allow GC */ });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
