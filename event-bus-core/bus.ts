import { randomUUID } from 'crypto';
import { BrowserWindow, ipcMain } from 'electron';
import type { BusEvent, BusResponse, RequestOptions, WindowIdentity } from '../shared/protocol';
import { auditLog } from './audit';
import { assertSenderIdentity, BusError, toBusErrorCode, validateEvent } from './policy';
import { createRequestTracker } from './request-tracker';

/**
 * 事件总线（主进程）
 * 管线：replyTo 回包（校验授权 + 审计后结束） | 普通投递（校验 → 审计 → 主进程 handler → 分发 Renderer）
 */
export function createEventBus<EM extends Record<string, any> = Record<string, any>>() {
  const windows = new Map<string, BrowserWindow>();
  const senderIdentityByWebContentsId = new Map<number, WindowIdentity>();
  const handlers = new Map<string, Set<(event: BusEvent<any>) => void>>();
  const requestTracker = createRequestTracker({ capacity: 1000 });

  function registerWindow(name: string, win: BrowserWindow) {
    windows.set(name, win);
    senderIdentityByWebContentsId.set(win.webContents.id, name as WindowIdentity);
    win.on('closed', () => {
      windows.delete(name);
      senderIdentityByWebContentsId.delete(win.webContents.id);
    });
  }

  function on<K extends keyof EM & string>(type: K, handler: (event: BusEvent<EM[K]>) => void) {
    const set = handlers.get(type) ?? new Set();
    set.add(handler as (event: BusEvent<any>) => void);
    handlers.set(type, set);
    return () => {
      const current = handlers.get(type);
      if (!current) return;
      current.delete(handler as (event: BusEvent<any>) => void);
      if (current.size === 0) handlers.delete(type);
    };
  }

  function dispatch(event: BusEvent<any>) {
    if (event.target === 'main') return;
    if (event.target === '*') {
      windows.forEach((win) => win.webContents.send('bus:event', event));
      return;
    }
    windows.get(event.target || '')?.webContents.send('bus:event', event);
  }

  function emit<K extends keyof EM & string>(event: BusEvent<EM[K]>) {
    if (!event.id) event.id = randomUUID();

    if (event.replyTo) {
      const resolved = requestTracker.resolveReply({
        replyTo: event.replyTo,
        type: event.type,
        source: event.source,
        payload: event.payload,
      });
      if (!resolved) {
        throw new BusError('orphan_reply');
      }
      auditLog(event);
      return;
    }

    validateEvent(event);
    auditLog(event);

    if (!event.target || event.target === 'main' || event.target === '*') {
      handlers.get(event.type)?.forEach((fn) => {
        try {
          fn(event);
        } catch (err) {
          try { console.error('[bus][handler][error]', err); } catch {}
        }
      });
    }

    dispatch(event);
  }

  function request<T = any>(event: BusEvent<any>, options?: RequestOptions): Promise<BusResponse<T>> {
    const timeout = options?.timeout ?? 10000;
    if (!event.id) event.id = randomUUID();

    return new Promise<BusResponse<T>>((resolve) => {
      const expectedResponder = event.target;
      if (!expectedResponder || expectedResponder === '*') {
        resolve({ ok: false, error: 'invalid_target' });
        return;
      }

      const registration = requestTracker.register(
        event.id,
        timeout,
        resolve as any,
        { type: event.type, expectedResponder: String(expectedResponder) }
      );
      if (!registration.ok) {
        resolve(registration);
        return;
      }

      try {
        emit(event);
      } catch (err) {
        requestTracker.failPending(event.id, toBusErrorCode(err));
      }
    });
  }

  ipcMain.removeAllListeners('bus:emit');
  try { ipcMain.removeHandler('bus:ack'); } catch {}
  try { ipcMain.removeHandler('bus:request'); } catch {}

  ipcMain.on('bus:emit', (ipcEvent, event: BusEvent<any>) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      emit(event);
    } catch (err) {
      try { console.error('[bus][emit][error]', toBusErrorCode(err), err); } catch {}
    }
  });

  ipcMain.handle('bus:ack', async (ipcEvent, event: BusEvent<any>) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      if (!event.id) event.id = randomUUID();
      emit(event);
      return { id: event.id };
    } catch (err) {
      return { id: event?.id, error: toBusErrorCode(err) };
    }
  });

  ipcMain.handle('bus:request', async (ipcEvent, event: BusEvent<any>, options?: RequestOptions) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      return await request(event, options);
    } catch (err) {
      return { ok: false, error: toBusErrorCode(err) };
    }
  });

  return { registerWindow, on, emit, request };
}
