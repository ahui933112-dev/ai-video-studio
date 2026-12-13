import { isCancelRequested } from './queue.js';
import { CancelledError } from '../ffmpeg.js';
import { eligibleProviders } from '../ai/gateway.js';
import { quotaStatus } from '../ai/usage.js';

/** AbortSignal ที่ยกเลิกเมื่อผู้ใช้กดยกเลิกงาน (โพลสถานะในฐานข้อมูล) */
export function cancelSignal(jobId: string) {
  const ctl = new AbortController();
  const t = setInterval(() => { if (isCancelRequested(jobId)) ctl.abort(); }, 500);
  return { signal: ctl.signal, stop: () => clearInterval(t), check: () => { if (ctl.signal.aborted || isCancelRequested(jobId)) throw new CancelledError(); } };
}

/** สรุป provider ที่จะถูกใช้ และต้องขออนุมัติหรือไม่ (ใช้ทั้งหน้า preview และตรวจก่อนเริ่มงาน) */
export function providerPlan(providerId: string | null | undefined, approved: string[]) {
  const { list, reasons } = eligibleProviders({ providerId, approvedProviders: approved });
  return {
    primary: list[0] ? { id: list[0].id, name: list[0].name, tier: list[0].tier, model: list[0].model, quota: quotaStatus(list[0]) } : null,
    fallbacks: list.slice(1).map((p) => ({ id: p.id, name: p.name, tier: p.tier })),
    reasons,
  };
}
