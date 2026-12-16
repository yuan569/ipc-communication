/**
 * 关键域审计日志：将 crm / risk / ticket 事件按天追加到 logs/ipc-audit-YYYY-MM-DD.log（JSONL）
 */
import * as fs from 'fs';
import * as path from 'path';
import type { BusEvent } from '../shared/protocol';

const AUDIT_DOMAINS = new Set(['crm', 'risk', 'ticket']);
const logDir = path.join(process.cwd(), 'logs');
// 惰性初始化目录Promise，避免模块导入（如运行单测）时产生磁盘副作用
let dirReady: Promise<void> | null = null;

function logFilePath(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return path.join(logDir, `ipc-audit-${yyyy}-${mm}-${dd}.log`);
}

/** 异步落盘审计事件（fire-and-forget，写入失败仅记录控制台不阻塞主流程） */
export function auditLog(event: BusEvent) {
  if (!AUDIT_DOMAINS.has(event.domain)) return;

  dirReady ??= fs.promises.mkdir(logDir, { recursive: true }).then(() => undefined);
  void dirReady
    .then(() => fs.promises.appendFile(logFilePath(), JSON.stringify(event) + '\n'))
    .catch((err) => {
      try { console.error('[audit][write_err]', err); } catch {}
    });
}
