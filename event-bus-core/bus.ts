import { randomUUID } from 'crypto';
import { BrowserWindow, ipcMain } from 'electron';
import type {
  BusEvent,
  BusResponse,
  EventMap,
  RequestMap,
  RequestOptions,
  ResponseMap,
  WindowIdentity,
} from '../shared/protocol';
import { auditLog } from './audit';
import { assertSenderIdentity, BusError, toBusErrorCode, validateEvent } from './policy';
import { createRequestTracker } from './request-tracker';

/**
 * 事件总线（主进程）
 * 管线：replyTo 回包（校验授权 + 审计后结束） | 普通投递（校验 → 审计 → 主进程 handler → 分发 Renderer）
 */
export function createEventBus<
  EM extends Record<string, unknown> = EventMap,
  Req extends Record<string, unknown> = RequestMap,
  Res extends Record<string, unknown> = ResponseMap
>() {
  const windows = new Map<string, BrowserWindow>();
  const senderIdentityByWebContentsId = new Map<number, WindowIdentity>();
  const handlers = new Map<string, Set<(event: BusEvent<unknown>) => void>>();
  const requestTracker = createRequestTracker({ capacity: 1000 });

  /** 注册业务窗体并绑定 webContents.id → identity，窗体关闭时清理映射防止残留 */
  function registerWindow(name: string, win: BrowserWindow) {
    windows.set(name, win);
    senderIdentityByWebContentsId.set(win.webContents.id, name as WindowIdentity);
    win.on('closed', () => {
      windows.delete(name);
      senderIdentityByWebContentsId.delete(win.webContents.id);
    });
  }

  /** 订阅主进程侧事件（如 target 为 'main' 的请求），返回取消订阅函数 */
  function on<K extends keyof EM & string>(type: K, handler: (event: BusEvent<EM[K], K>) => void) {
    const wrapped = (event: BusEvent<unknown>) => handler(event as BusEvent<EM[K], K>);
    const set = handlers.get(type) ?? new Set<(event: BusEvent<unknown>) => void>();
    set.add(wrapped);
    handlers.set(type, set);
    return () => {
      const current = handlers.get(type);
      if (!current) return;
      current.delete(wrapped);
      if (current.size === 0) handlers.delete(type);
    };
  }

  function dispatch(event: BusEvent<unknown>) {
    if (event.target === 'main') return;
    if (event.target === '*') {
      windows.forEach((win) => win.webContents.send('bus:event', event));
      return;
    }
    windows.get(event.target || '')?.webContents.send('bus:event', event);
  }

  function emitInternal(event: BusEvent<unknown>) {
    if (!event.id) event.id = randomUUID();

    // 阶段 1：带 replyTo 的消息视为回包，校验通过并审计后直接结束，避免被当作新事件二次广播
    if (event.replyTo) {
      const resolved = requestTracker.resolveReply({
        replyTo: event.replyTo,
        type: event.type,
        source: event.source,
        payload: event.payload,
      });
      if (!resolved) {
        // 无对应 pending 的回包（如已超时或伪造 replyTo）直接拒收，防止退化为普通投递
        throw new BusError('orphan_reply');
      }
      auditLog(event);
      return;
    }

    // 阶段 2：普通事件投递（策略校验 → 审计 → 主进程 handler → 转发目标 Renderer）
    validateEvent(event);
    auditLog(event);

    // 仅当目标指向主进程、广播或未指定时，触发主进程本地监听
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

  /** 发送普通事件（payload 匹配 EM[K]）或回包事件（带 replyTo 时 payload 匹配 Res[K]） */
  function emit<K extends keyof EM & string>(
    event:
      | (BusEvent<EM[K], K> & { replyTo?: never })
      | (K extends keyof Res ? BusEvent<Res[K], K> & { replyTo: string } : never)
  ) {
    emitInternal(event);
  }

  function requestInternal<T = unknown>(
    event: BusEvent<unknown>,
    options?: RequestOptions
  ): Promise<BusResponse<T>> {
    const timeout = options?.timeout ?? 10000;
    if (!event.id) event.id = randomUUID();

    return new Promise<BusResponse<T>>((resolve) => {
      const expectedResponder = event.target;
      if (!expectedResponder || expectedResponder === '*') {
        resolve({ ok: false, error: 'invalid_target' });
        return;
      }

      // 必须在 emit 之前注册 pending，防止主进程 handler 同步回包时找不到等待记录
      const registration = requestTracker.register<T>(
        event.id,
        timeout,
        resolve,
        { type: event.type, expectedResponder: String(expectedResponder) }
      );
      if (!registration.ok) {
        resolve(registration);
        return;
      }

      try {
        emitInternal(event);
      } catch (err) {
        requestTracker.failPending(event.id, toBusErrorCode(err));
      }
    });
  }

  /** 发起请求并等待目标窗体（或 'main'）通过 replyTo 回包 */
  function request<K extends keyof Req & keyof Res & string>(
    event: BusEvent<Req[K], K>,
    options?: RequestOptions
  ): Promise<BusResponse<Res[K]>> {
    return requestInternal<Res[K]>(event, options);
  }

  // 先清理旧监听，保证重复初始化总线时不会叠加 IPC handler
  ipcMain.removeAllListeners('bus:emit');
  try { ipcMain.removeHandler('bus:ack'); } catch {}
  try { ipcMain.removeHandler('bus:request'); } catch {}

  // IPC 入口统一先校验 sender 身份，再进入业务管线
  ipcMain.on('bus:emit', (ipcEvent, event: BusEvent<unknown>) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      emitInternal(event);
    } catch (err) {
      try { console.error('[bus][emit][error]', toBusErrorCode(err), err); } catch {}
    }
  });

  // 专供 client.respond() 使用：走 invoke 以便把校验/授权失败错误码回传给回包方
  ipcMain.handle('bus:ack', async (ipcEvent, event: BusEvent<unknown>) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      if (!event.id) event.id = randomUUID();
      emitInternal(event);
      return { id: event.id };
    } catch (err) {
      return { id: event?.id, error: toBusErrorCode(err) };
    }
  });

  ipcMain.handle('bus:request', async (ipcEvent, event: BusEvent<unknown>, options?: RequestOptions) => {
    try {
      assertSenderIdentity(senderIdentityByWebContentsId, ipcEvent.sender.id, event);
      return await requestInternal(event, options);
    } catch (err) {
      return { ok: false, error: toBusErrorCode(err) };
    }
  });

  return { registerWindow, on, emit, request };
}

export type EventBus = ReturnType<typeof createEventBus<EventMap>>;
