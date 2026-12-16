import { randomUUID } from 'crypto';
import type { BusEvent, EventMap } from '../shared/protocol';

type MainBus = {
  on: <K extends keyof EventMap & string>(type: K, handler: (event: BusEvent<EventMap[K]>) => void) => () => void;
  emit: (event: BusEvent<any>) => void;
};

/**
 * 注册主进程侧业务处理器（target 为 'main' 的事件）
 * 约定：通过 bus.emit 发送 source='main' 且 replyTo=event.id 的事件完成请求回包
 */
export function registerMainHandlers(bus: MainBus) {
  const lockedCustomers = new Map<string, string>();
  const riskCache = new Map<string, { passed: boolean; score: number; amount: number; ts: number }>();

  bus.on('LOCK_CUSTOMER', (event) => {
    console.log('[main][LOCK_CUSTOMER][req]', event.payload);
    setTimeout(() => {
      const customerId = event.payload.customerId;
      const locked = Boolean(customerId);
      if (locked) lockedCustomers.set(customerId, event.source);
      bus.emit({
        id: randomUUID(),
        type: event.type,
        domain: event.domain,
        source: 'main',
        payload: { locked, customerId, ts: Date.now() },
        ts: Date.now(),
        replyTo: event.id,
      });
    }, 200);
  });

  bus.on('RISK_CHECK', (event) => {
    console.log('[main][RISK_CHECK][req]', event.payload);
    setTimeout(() => {
      const amount = Number(event.payload.amount) || 0;
      const key = `${event.payload.customerId || 'na'}:${amount}`;
      let cached = riskCache.get(key);
      if (!cached) {
        const passed = amount <= 10000;
        const score = Math.max(0, Math.min(100, Math.round(100 - amount / 150)));
        cached = { passed, score, amount, ts: Date.now() };
        riskCache.set(key, cached);
      }
      bus.emit({
        id: randomUUID(),
        type: event.type,
        domain: event.domain,
        source: 'main',
        payload: cached,
        ts: Date.now(),
        replyTo: event.id,
      });
    }, 300);
  });
}
