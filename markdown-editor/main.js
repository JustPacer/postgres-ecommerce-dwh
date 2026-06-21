const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    titleBarStyle: 'hiddenInset', // Sleek macOS style titlebar if run on Mac
    backgroundColor: '#1e1e1e',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      devTools: true
    }
  });

  mainWindow.loadFile('index.html');

  mainWindow.on('closed', function () {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// IPC handlers for File Operations

// Open File Dialog
ipcMain.handle('open-file-dialog', async () => {
  const result = dialog.showOpenDialogSync(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Markdown Files', extensions: ['md', 'markdown', 'txt'] }]
  });

  if (result && result.length > 0) {
    const filePath = result[0];
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return { filePath, content, success: true };
    } catch (err) {
      return { error: err.message, success: false };
    }
  }
  return { success: false, cancelled: true };
});

// Save File
ipcMain.handle('save-file', async (event, { filePath, content }) => {
  let targetPath = filePath;

  if (!targetPath) {
    targetPath = dialog.showSaveDialogSync(mainWindow, {
      title: 'Save Markdown File',
      defaultPath: 'untitled.md',
      filters: [{ name: 'Markdown Files', extensions: ['md'] }]
    });
  }

  if (targetPath) {
    try {
      fs.writeFileSync(targetPath, content, 'utf-8');
      return { filePath: targetPath, success: true };
    } catch (err) {
      return { error: err.message, success: false };
    }
  }
  return { success: false, cancelled: true };
});

// Read File by Path (for Drag and Drop)
ipcMain.handle('read-file', async (event, filePath) => {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    return { filePath, content, success: true };
  } catch (err) {
    return { error: err.message, success: false };
  }
});
