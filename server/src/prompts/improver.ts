import { generate, LimitReachedError, type Policy } from '../ai/gateway.js';
import { parseModelJson } from '../ai/prompts.js';
import { ELEMENTS, type Elements } from './elements.js';
import { getAdapter } from './adapters.js';

export const FOCUS = ['camera', 'character', 'motion', 'lighting', 'environment', 'transition', 'missing'] as const;
export type Focus = (typeof FOCUS)[number];
const FOCUS_TEXT: Record<Focus, string> = {
  camera: 'camera angle / shot type / camera movement wording', character: 'character appearance and consistency across shots', motion: 'motion of characters and objects',
  lighting: 'lighting, shadows and color description', environment: 'environment and background description', transition: 'scene transition and continuity', missing: 'detecting details that are missing',
};

const SYSTEM = (mode: 'rewrite' | 'review') => `You are a prompt editor for AI video generators.
Strict rules:
- PRESERVE the meaning and intent of the original prompt. Do not change the story, the characters, the setting or the actions.
- NEVER invent facts. Do not add characters, objects, dialogue, colors, locations or camera moves that are not in the original prompt or the "scene facts" provided. If a useful detail is missing, do NOT make it up: list it under "missing" instead.
- Keep all character references (like C1, O2) and all quoted dialogue exactly as written.
- You may: reorder, tighten wording, make camera/motion/lighting/environment/transition/character-consistency statements more precise and unambiguous using only the given facts, remove duplicates and contradictions.
- Write in English unless the original is in another language.
Return ONLY JSON.
${mode === 'rewrite'
    ? 'Schema: {"improved": string, "changes": [{"area": string, "description": string}], "missing": [string]}'
    : 'Schema: {"issues": [{"area": string, "problem": string, "suggestion": string}], "missing": [string]}'}`;

export interface ImproveInput { platform: string; original: string; elements: Elements | null; focus: Focus[]; mode: 'rewrite' | 'review'; projectId: string }

/** ตรวจว่าข้อความที่ปรับแล้วยังคงของสำคัญ: รหัสตัวละคร/วัตถุ คำพูดในเครื่องหมายคำพูด ความยาวเป็นวินาที — ไม่ใช่การรับรองความหมายทั้งหมด */
export function preservationWarnings(original: string, improved: string, facts = ''): string[] {
  const w: string[] = [];
  const refs = (s: string) => new Set(s.match(/\b[CO]\d+\b/g) ?? []);
  const o = refs(original), i = refs(improved), f = refs(facts);
  for (const r of o) if (!i.has(r)) w.push(`ข้อความใหม่ไม่มี ${r} ที่มีในต้นฉบับ`);
  for (const r of i) if (!o.has(r) && !f.has(r)) w.push(`ข้อความใหม่เพิ่ม ${r} ที่ไม่มีในต้นฉบับ`);
  for (const m of original.matchAll(/"([^"]{2,})"/g)) if (!improved.includes(m[1]!)) w.push(`คำพูดหายไปหรือถูกแก้: “${m[1]!.slice(0, 40)}”`);
  for (const m of original.matchAll(/\b\d+(?:\.\d+)?\s?(?:s|sec|seconds)\b/gi)) if (!improved.includes(m[0])) w.push(`ตัวเลขความยาวหายไป: ${m[0]}`);
  const ratio = improved.length / Math.max(1, original.length);
  if (ratio > 1.8) w.push(`ข้อความใหม่ยาวกว่าเดิมมาก (${ratio.toFixed(1)} เท่า) — ตรวจว่ามีการเพิ่มรายละเอียดเกินข้อมูลจริงหรือไม่`);
  if (ratio < 0.5) w.push(`ข้อความใหม่สั้นกว่าเดิมมาก (${ratio.toFixed(2)} เท่า) — ตรวจว่ารายละเอียดสำคัญหายไปหรือไม่`);
  return w;
}

export async function improve(inp: ImproveInput, policy: Policy) {
  const a = getAdapter(inp.platform);
  const facts = inp.elements ? ELEMENTS.map((e) => (inp.elements![e.key]?.text ? `- ${e.key}: ${inp.elements![e.key]!.text}` : '')).filter(Boolean).join('\n') : '(none)';
  const prompt = [
    `Target platform: ${a?.name ?? inp.platform}. Style notes: ${(a?.notes ?? []).join(' ')}`,
    `Focus areas: ${(inp.focus.length ? inp.focus : (['camera', 'character', 'motion', 'lighting', 'environment', 'transition', 'missing'] as Focus[])).map((f) => FOCUS_TEXT[f]).join('; ')}.`,
    `Scene facts (the only facts you may rely on):\n${facts}`,
    `Original prompt:\n"""\n${inp.original}\n"""`,
  ].join('\n\n');
  const res = await generate({ purpose: inp.mode === 'rewrite' ? 'prompt_improve' : 'prompt_review', projectId: inp.projectId, system: SYSTEM(inp.mode), prompt, images: [], json: true, maxTokens: 1500 }, policy);
  let j: any;
  try { j = parseModelJson(res.text); } catch (e: any) { throw new Error(`โมเดลไม่ได้ตอบในรูปแบบที่ใช้ได้ (${e.message}) — ลองใหม่หรือเปลี่ยนโมเดล`); }
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  if (inp.mode === 'rewrite') {
    const improved = typeof j.improved === 'string' ? j.improved.trim() : '';
    if (!improved) throw new Error('โมเดลไม่ได้ส่งข้อความที่ปรับปรุงมา');
    return {
      res, improved,
      result: {
        changes: arr(j.changes).slice(0, 30).map((c: any) => ({ area: String(c?.area ?? ''), description: String(c?.description ?? '') })),
        missing: arr(j.missing).slice(0, 30).map(String), warnings: preservationWarnings(inp.original, improved, facts), focus: inp.focus,
      },
    };
  }
  return {
    res, improved: null as string | null,
    result: { issues: arr(j.issues).slice(0, 30).map((c: any) => ({ area: String(c?.area ?? ''), problem: String(c?.problem ?? ''), suggestion: String(c?.suggestion ?? '') })), missing: arr(j.missing).slice(0, 30).map(String), warnings: [], focus: inp.focus },
  };
}
export { LimitReachedError };
