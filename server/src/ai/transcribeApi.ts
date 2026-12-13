import { apiKeyOf, redact, type ProviderRow } from './providers.js';
import { ProviderError } from './adapters.js';

export interface AsrSegment { start: number; end: number; text: string; noSpeechProb?: number | null }
export interface AsrResult { segments: AsrSegment[]; language: string | null; inputSeconds: number }

const TIMEOUT_MS = 300_000;

/** ถอดเสียงผ่าน endpoint แบบ OpenAI (/audio/transcriptions) — ใช้ได้กับ OpenAI, Groq และบริการที่เข้ากันได้ */
export async function transcribeChunk(p: ProviderRow, audio: Buffer, filename: string, mime: string, opts: { language?: string | null; signal?: AbortSignal }): Promise<AsrResult> {
  if (!p.audio_model) throw new ProviderError(`${p.name}: ยังไม่ได้ตั้งโมเดลถอดเสียง`, null);
  const key = apiKeyOf(p);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), filename);
  form.append('model', p.audio_model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  if (opts.language) form.append('language', opts.language);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  opts.signal?.addEventListener('abort', () => ctl.abort());
  try {
    const res = await fetch(`${p.base_url}/audio/transcriptions`, { method: 'POST', headers: key ? { authorization: `Bearer ${key}` } : {}, body: form, signal: ctl.signal });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    if (!res.ok) {
      const ra = Number(res.headers.get('retry-after'));
      const detail = redact(String(json?.error?.message ?? json?.error ?? text).slice(0, 300), p);
      throw new ProviderError(`${p.name}: HTTP ${res.status} ${detail}`, res.status, Number.isFinite(ra) && ra > 0 ? ra : null, res.status === 429 || /quota|rate.?limit/i.test(detail));
    }
    const segs: AsrSegment[] = Array.isArray(json?.segments)
      ? json.segments.map((s: any) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text ?? '').trim(), noSpeechProb: s.no_speech_prob ?? null }))
      : [];
    if (!segs.length && typeof json?.text === 'string' && json.text.trim()) {
      // ผู้ให้บริการไม่ส่ง timestamp รายช่วง — ใช้ทั้งช่วงเป็นหนึ่ง segment (ไม่ได้ระบุเวลาละเอียด)
      segs.push({ start: 0, end: Number(json.duration) || -1, text: json.text.trim(), noSpeechProb: null });
    }
    if (!Array.isArray(json?.segments) && typeof json?.text !== 'string') throw new ProviderError(`${p.name}: รูปแบบการตอบกลับไม่ถูกต้อง`, null);
    return { segments: segs.filter((s) => s.text), language: typeof json?.language === 'string' ? json.language : null, inputSeconds: Number(json?.duration) || 0 };
  } catch (e: any) {
    if (e instanceof ProviderError) throw e;
    if (opts.signal?.aborted) throw new ProviderError('ถูกยกเลิก', null);
    if (e?.name === 'AbortError') throw new ProviderError(`${p.name}: หมดเวลารอการตอบกลับ`, null);
    throw new ProviderError(`${p.name}: เชื่อมต่อไม่ได้ (${redact(String(e?.cause?.code ?? e?.message ?? e), p)})`, null);
  } finally { clearTimeout(t); }
}
