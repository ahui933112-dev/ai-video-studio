import type { Basis } from '../types';
import { Badge } from './ui';

export function BasisBadge({ basis, edited }: { basis?: Basis; edited?: boolean }) {
  if (edited) return <Badge tone="warn">ผู้ใช้แก้ไข</Badge>;
  if (!basis) return null;
  if (basis === 'observed') return <Badge tone="ok">สังเกตเห็นจากภาพ</Badge>;
  if (basis === 'inferred') return <Badge tone="accent">AI คาดการณ์</Badge>;
  if (basis === 'unknown') return <Badge>ไม่ทราบ</Badge>;
  return <Badge>AI (ไม่ระบุที่มา)</Badge>;
}
