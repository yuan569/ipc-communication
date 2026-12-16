/**
 * 主进程入口（Electron Main）
 */
import { app, BrowserWindow } from 'electron';
import { createEventBus } from './event-bus-core';
import { registerMainHandlers } from './main-app/handlers';
import { createMainWindows } from './main-app/windows';
import type { EventMap } from './shared/protocol';

const bus = createEventBus<EventMap>();
registerMainHandlers(bus);

app.whenReady().then(() => createMainWindows(bus));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void createMainWindows(bus);
});
