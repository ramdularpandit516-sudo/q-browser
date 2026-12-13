const { app, BrowserWindow, shell, session, ipcMain, Menu } = require('electron');
const path = require('path');

const APP_URL = process.env.QBROWSER_URL || 'https://q-browser.onrender.com';
let mainWindow;

// Single instance: app dobara kholne par dusri window nahi, wahi focus hogi
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    title: 'Q Browser',
    backgroundColor: '#0a0f1e',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: true,
      partition: 'persist:qbrowser'
    }
  });

  mainWindow.loadURL(APP_URL);

  // Internet band ho to offline page dikhao (blank window nahi)
  mainWindow.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (!isMainFrame) return;
    if (url && url.startsWith(APP_URL)) {
      mainWindow.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
    }
  });

  // Open external target=_blank in same window as new BrowserWindow? Better open in default browser only when explicitly external.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // allow about:blank etc
    if (url === 'about:blank') return { action: 'allow' };
    // Open in a new app window (independent, same partition)
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 1200,
        height: 800,
        backgroundColor: '#0a0f1e',
        autoHideMenuBar: true,
        icon: path.join(__dirname, 'icon.png'),
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: true,
          partition: 'persist:qbrowser'
        }
      }
    };
  });

  mainWindow.webContents.on('will-navigate', (e, url) => {
    // keep navigation inside app
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  // Set a clean UA
  session.fromPartition('persist:qbrowser').setUserAgent(
    session.defaultSession.getUserAgent().replace(/Electron\/[^\s]+/, 'QBrowser/1.0')
  );

  // Basic permissions deny by default
  session.fromPartition('persist:qbrowser').setPermissionRequestHandler((wc, permission, callback) => {
    const allowed = ['fullscreen', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('qb-open-external', async (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('qb-toggle-fullscreen', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return false;
  win.setFullScreen(!win.isFullScreen());
  return win.isFullScreen();
});

ipcMain.handle('qb-is-electron', async () => true);
