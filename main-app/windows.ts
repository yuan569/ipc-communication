import { app, BrowserWindow } from 'electron';
import * as path from 'path';
import type { WindowIdentity } from '../shared/protocol';

type WindowSpec = {
  id: WindowIdentity;
  title: string;
  size: { width: number; height: number };
  html: string;
};

const WINDOW_SPECS: readonly WindowSpec[] = [
  {
    id: 'workbench',
    title: 'Workbench',
    size: { width: 1100, height: 800 },
    html: 'renderer/workbench/index.html',
  },
  {
    id: 'dialer',
    title: 'Dialer',
    size: { width: 480, height: 600 },
    html: 'renderer/dialer/index.html',
  },
  {
    id: 'partner:auto',
    title: 'Partner - Auto',
    size: { width: 560, height: 620 },
    html: 'renderer/partner/auto/index.html',
  },
];

type WindowBus = {
  registerWindow: (name: string, win: BrowserWindow) => void;
};

function bindDevtoolsShortcut(win: BrowserWindow) {
  if (app.isPackaged) return;
  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))
    ) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

export async function createMainWindows(bus: WindowBus) {
  const root = app.getAppPath();
  const webPreferences = {
    contextIsolation: true,
    nodeIntegration: false,
    preload: path.join(root, 'event-bus-client/preload.js'),
  } as const;

  const windows: BrowserWindow[] = [];
  for (const spec of WINDOW_SPECS) {
    const win = new BrowserWindow({
      width: spec.size.width,
      height: spec.size.height,
      title: spec.title,
      webPreferences,
    });
    bindDevtoolsShortcut(win);
    bus.registerWindow(spec.id, win);
    await win.loadFile(path.join(root, spec.html));
    windows.push(win);
  }
  return windows;
}
