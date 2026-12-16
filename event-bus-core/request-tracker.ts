/**
 * 请求-响应追踪器（纯逻辑，不依赖 Electron，便于独立单测）
 * 职责：管理 pending 请求、超时销毁、容量上限及回包身份防劫持校验
 */
import type { BusErrorCode, BusResponse } from '../shared/protocol';
import { BusError } from './policy';

export type PendingRequestMeta = {
  type: string;
  /** 唯一允许回包的身份：窗口 identity 或 'main' */
  expectedResponder: string;
};

type PendingEntry = PendingRequestMeta & {
  resolve: (res: BusResponse<unknown>) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type RegisterErrorCode = Extract<
  BusErrorCode,
  'over_capacity' | 'duplicate_request' | 'invalid_event' | 'invalid_target'
>;

export type RegisterResult =
  | { ok: true }
  | { ok: false; error: RegisterErrorCode };

export type ResolveReplyInput = {
  replyTo: string | undefined;
  type: string;
  source: string;
  payload: unknown;
};

export function createRequestTracker(options: { capacity: number }) {
  const pending = new Map<string, PendingEntry>();

  function size() {
    return pending.size;
  }

  /** 统一结束 pending：清定时器 → 移出队列 → 通知调用方（防止超时与回包竞态双重回调） */
  function disposePending(id: string, response: BusResponse<unknown>): boolean {
    const entry = pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(response);
    return true;
  }

  /** 注册一条待回包请求；超过容量、id 重复或目标为广播 '*' 时立即拒绝 */
  function register<T = unknown>(
    id: string,
    timeout: number,
    resolve: (res: BusResponse<T>) => void,
    meta: PendingRequestMeta
  ): RegisterResult {
    if (pending.size >= options.capacity) {
      return { ok: false, error: 'over_capacity' };
    }
    if (pending.has(id)) {
      return { ok: false, error: 'duplicate_request' };
    }
    if (!meta.type || !meta.expectedResponder) {
      return { ok: false, error: 'invalid_event' };
    }
    if (meta.expectedResponder === '*') {
      return { ok: false, error: 'invalid_target' };
    }

    const timer = setTimeout(() => {
      disposePending(id, { ok: false, error: 'timeout' });
    }, timeout);

    pending.set(id, {
      resolve: resolve as (res: BusResponse<unknown>) => void,
      timer,
      type: meta.type,
      expectedResponder: meta.expectedResponder,
    });

    return { ok: true };
  }

  /**
   * 尝试用回包完成对应的 pending 请求
   * - 返回 false：无此 pending（由上层判定为 orphan_reply）
   * - 返回 true：校验通过并完成 resolve
   */
  function resolveReply(input: ResolveReplyInput): boolean {
    const { replyTo, type, source, payload } = input;
    if (!replyTo || !pending.has(replyTo)) return false;

    const entry = pending.get(replyTo)!;
    // 有 pending 但回包不合法：抛错且不消费 pending，防止错配/伪造请求把合法槽位占掉
    if (entry.type !== type) {
      throw new BusError('reply_type_mismatch');
    }
    if (entry.expectedResponder !== source) {
      throw new BusError('unauthorized_reply');
    }

    disposePending(replyTo, { ok: true, data: payload });
    return true;
  }

  /** 在派发阶段同步失败时立即结束 pending，避免调用方干等超时 */
  function failPending(id: string, error: BusErrorCode): boolean {
    return disposePending(id, { ok: false, error });
  }

  return { size, register, resolveReply, failPending };
}
