/**
 * 渲染进程事件总线客户端
 * 对外 API：emit（单向）/ request（请求响应）/ respond（回包）/ on（订阅）
 */
import type {
  BusAck,
  BusEvent,
  BusResponse,
  RequestMap,
  RequestOptions,
  ResponseMap,
} from '../shared/protocol';

declare global {
  interface Window {
    __bus: {
      emit: (e: any) => void;
      on: (cb: (e: any) => void) => (() => void) | void;
      ack: (e: any) => Promise<BusAck>;
      request: (e: any, options?: RequestOptions) => Promise<BusResponse<any>>;
    };
  }
}

type ClientInput<T> = Omit<BusEvent<T>, 'id' | 'source' | 'ts'> & { id?: string };

/**
 * 生成事件唯一 id：优先使用原生 randomUUID，非安全上下文下回退至 getRandomValues 构造 UUIDv4
 */
function nextId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createBusClient<
  EM extends Record<string, any> = Record<string, any>,
  Req extends Record<string, any> = RequestMap,
  Res extends Record<string, any> = ResponseMap
>(identity: string) {
  type Handler<K extends keyof EM & string> = (event: BusEvent<EM[K]>) => void;
  const registry = new Map<string, Set<(e: BusEvent<any>) => void>>();

  let unsubscribeBridge: (() => void) | null = null;

  /** 自动补全缺省 id、当前窗口 identity 与发送时间戳 */
  function enrich<T>(event: ClientInput<T>): BusEvent<T> {
    return {
      ...(event as any),
      id: event.id ?? nextId(),
      source: identity,
      ts: Date.now(),
    };
  }

  /** 懒注册：仅挂载一次底层 __bus.on 监听器，在客户端内按 event.type 二次分发 */
  function ensureSubscribed() {
    if (unsubscribeBridge) return;
    const maybeOff = window.__bus.on((event: BusEvent<any>) => {
      registry.get(event.type)?.forEach((fn) => fn(event));
    });
    if (typeof maybeOff === 'function') {
      unsubscribeBridge = maybeOff;
    }
  }

  /** 单向发送事件（fire-and-forget） */
  function emit<K extends keyof EM & string>(event: ClientInput<EM[K]>) {
    window.__bus.emit(enrich(event));
  }

  /** 发起请求并等待目标端同 type + replyTo 回包 */
  function request<K extends keyof Req & string>(
    event: ClientInput<Req[K]>,
    options?: RequestOptions
  ) {
    return window.__bus.request(enrich(event), options) as Promise<BusResponse<Res[K]>>;
  }

  /** 对收到的请求回包：经内部 __bus.ack（invoke）发送，以便感知 orphan/越权等错误码 */
  function respond<K extends keyof EM & string, R = any>(to: BusEvent<EM[K]>, payload: R) {
    return window.__bus.ack(
      enrich({
        type: to.type,
        domain: to.domain,
        payload,
        replyTo: to.id,
      })
    ) as Promise<BusAck>;
  }

  /** 按事件类型订阅主进程推送的消息，返回取消订阅函数（全部取消后自动解绑底层监听） */
  function on<K extends keyof EM & string>(type: K, handler: Handler<K>) {
    ensureSubscribed();
    const set = registry.get(type) ?? new Set();
    set.add(handler as (e: BusEvent<any>) => void);
    registry.set(type, set);
    return () => {
      const current = registry.get(type);
      if (!current) return;
      current.delete(handler as (e: BusEvent<any>) => void);
      if (current.size === 0) registry.delete(type);
      if (registry.size === 0 && unsubscribeBridge) {
        unsubscribeBridge();
        unsubscribeBridge = null;
      }
    };
  }

  return { emit, request, respond, on };
}
