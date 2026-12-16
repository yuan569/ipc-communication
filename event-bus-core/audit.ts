import * as fs from 'fs';
import * as path from 'path';
import type { BusEvent } from '../shared/protocol';

const AUDIT_DOMAINS = new Set(['crm', 'risk', 'ticket']);
const logDir = path.join(process.cwd(), 'logs');
let dirReady: Promise<void> | null = null;

function logFilePath(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return path.join(logDir, `ipc-audit-${yyyy}-${mm}-${dd}.log`);
}

export function auditLog(event: BusEvent) {
  if (!AUDIT_DOMAINS.has(event.domain)) return;

  dirReady ??= fs.promises.mkdir(logDir, { recursive: true }).then(() => undefined);
  void dirReady
    .then(() => fs.promises.appendFile(logFilePath(), JSON.stringify(event) + '\n'))
    .catch((err) => {
      try { console.error('[audit][write_err]', err); } catch {}
    });
}
