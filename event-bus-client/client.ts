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

  function enrich<T>(event: ClientInput<T>): BusEvent<T> {
    return {
      ...(event as any),
      id: event.id ?? nextId(),
      source: identity,
      ts: Date.now(),
    };
  }

  function ensureSubscribed() {
    if (unsubscribeBridge) return;
    const maybeOff = window.__bus.on((event: BusEvent<any>) => {
      registry.get(event.type)?.forEach((fn) => fn(event));
    });
    if (typeof maybeOff === 'function') {
      unsubscribeBridge = maybeOff;
    }
  }

  function emit<K extends keyof EM & string>(event: ClientInput<EM[K]>) {
    window.__bus.emit(enrich(event));
  }

  function request<K extends keyof Req & string>(
    event: ClientInput<Req[K]>,
    options?: RequestOptions
  ) {
    return window.__bus.request(enrich(event), options) as Promise<BusResponse<Res[K]>>;
  }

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
