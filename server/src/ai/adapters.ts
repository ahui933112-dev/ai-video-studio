import { apiKeyOf, redact, type ProviderRow } from './providers.js';

export interface GenRequest {
  system: string;
  prompt: string;
  images: Buffer[];
  json: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}
export interface GenResponse { text: string; inputTokens: number | null; outputTokens: number | null; rate?: RateInfo }
export interface RateInfo { remainingRequests?: number | null; remainingTokens?: number | null; resetAfterSec?: number | null; limitRequests?: number | null }

export class ProviderError extends Error {
  constructor(message: string, public status: number | null, public retryAfterSec: number | null = null, public quota = false) { super(message); }
}

const TIMEOUT_MS = 180_000;

async function http(p: ProviderRow, url: string, init: RequestInit & { signal?: AbortSignal }): Promise<{ res: Response; json: any }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  init.signal?.addEventListener('abort', () => ctl.abort());
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    if (!res.ok) {
      const ra = Number(res.headers.get('retry-after'));
      const detail = redact(String(json?.error?.message ?? json?.error ?? json?.message ?? text).slice(0, 300), p);
      const quota = res.status === 429 || /quota|rate.?limit|exhaust|resource_exhausted/i.test(detail);
      throw new ProviderError(`${p.name}: HTTP ${res.status} ${detail}`, res.status, Number.isFinite(ra) && ra > 0 ? ra : null, quota);
    }
    return { res, json: json ?? { raw: text } };
  } catch (e: any) {
    if (e instanceof ProviderError) throw e;
    if (init.signal?.aborted) throw new ProviderError('ถูกยกเลิก', null);
    if (e?.name === 'AbortError') throw new ProviderError(`${p.name}: หมดเวลารอการตอบกลับ`, null);
    throw new ProviderError(`${p.name}: เชื่อมต่อไม่ได้ (${redact(String(e?.cause?.code ?? e?.message ?? e), p)})`, null);
  } finally { clearTimeout(t); }
}

const b64 = (b: Buffer) => b.toString('base64');
const num = (v: any) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function rateFromHeaders(h: Headers): RateInfo | undefined {
  const r: RateInfo = {
    remainingRequests: num(h.get('x-ratelimit-remaining-requests')), remainingTokens: num(h.get('x-ratelimit-remaining-tokens')),
    limitRequests: num(h.get('x-ratelimit-limit-requests')),
  };
  return r.remainingRequests !== null || r.remainingTokens !== null || r.limitRequests !== null ? r : undefined;
}

const jsonNoFormat = new Set<string>(); // provider ที่ไม่รองรับ response_format

export async function generate(p: ProviderRow, req: GenRequest): Promise<GenResponse> {
  const key = apiKeyOf(p);
  if (p.kind === 'ollama') {
    const { res, json } = await http(p, `${p.base_url}/api/chat`, {
      method: 'POST', signal: req.signal,
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({
        model: p.model, stream: false, ...(req.json ? { format: 'json' } : {}),
        options: { temperature: 0.2, ...(req.maxTokens ? { num_predict: req.maxTokens } : {}) },
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt, ...(req.images.length ? { images: req.images.map(b64) } : {}) }],
      }),
    });
    const text = json?.message?.content;
    if (typeof text !== 'string') throw new ProviderError(`${p.name}: รูปแบบการตอบกลับไม่ถูกต้อง`, null);
    return { text, inputTokens: num(json.prompt_eval_count), outputTokens: num(json.eval_count), rate: rateFromHeaders(res.headers) };
  }

  if (p.kind === 'gemini') {
    if (!key) throw new ProviderError(`${p.name}: ยังไม่ได้ตั้งค่า API key`, null);
    const { res, json } = await http(p, `${p.base_url}/models/${encodeURIComponent(p.model)}:generateContent`, {
      method: 'POST', signal: req.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.prompt }, ...req.images.map((b) => ({ inline_data: { mime_type: 'image/jpeg', data: b64(b) } }))] }],
        generationConfig: { temperature: 0.2, ...(req.json ? { responseMimeType: 'application/json' } : {}), ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}) },
      }),
    });
    const text = (json?.candidates?.[0]?.content?.parts ?? []).map((x: any) => x.text ?? '').join('');
    if (!text) throw new ProviderError(`${p.name}: ไม่มีข้อความตอบกลับ (${json?.candidates?.[0]?.finishReason ?? json?.promptFeedback?.blockReason ?? 'unknown'})`, null);
    return { text, inputTokens: num(json.usageMetadata?.promptTokenCount), outputTokens: num(json.usageMetadata?.candidatesTokenCount), rate: rateFromHeaders(res.headers) };
  }

  // openai_compat
  const content: any[] = [{ type: 'text', text: req.prompt }, ...req.images.map((b) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64(b)}` } }))];
  const body = (withFormat: boolean) => JSON.stringify({
    model: p.model, temperature: 0.2, ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(withFormat && req.json ? { response_format: { type: 'json_object' } } : {}),
    messages: [{ role: 'system', content: req.system }, { role: 'user', content }],
  });
  const headers = { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
  let out;
  try {
    out = await http(p, `${p.base_url}/chat/completions`, { method: 'POST', headers, signal: req.signal, body: body(!jsonNoFormat.has(p.id)) });
  } catch (e) {
    if (e instanceof ProviderError && e.status === 400 && /response_format|json_object/i.test(e.message) && req.json) {
      jsonNoFormat.add(p.id);
      out = await http(p, `${p.base_url}/chat/completions`, { method: 'POST', headers, signal: req.signal, body: body(false) });
    } else throw e;
  }
  const text = out.json?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new ProviderError(`${p.name}: รูปแบบการตอบกลับไม่ถูกต้อง`, null);
  return { text, inputTokens: num(out.json.usage?.prompt_tokens), outputTokens: num(out.json.usage?.completion_tokens), rate: rateFromHeaders(out.res.headers) };
}

/** ดึงรายชื่อโมเดลจากผู้ให้บริการ (ใช้ตรวจการเชื่อมต่อด้วย โดยไม่เสียโควตาการสร้างข้อความ) */
export async function listModels(p: ProviderRow): Promise<string[]> {
  const key = apiKeyOf(p);
  if (p.kind === 'ollama') {
    const { json } = await http(p, `${p.base_url}/api/tags`, { method: 'GET', headers: key ? { authorization: `Bearer ${key}` } : {} });
    return (json?.models ?? []).map((m: any) => String(m.name ?? m.model));
  }
  if (p.kind === 'gemini') {
    if (!key) throw new ProviderError('ยังไม่ได้ตั้งค่า API key', null);
    const { json } = await http(p, `${p.base_url}/models?pageSize=200`, { method: 'GET', headers: { 'x-goog-api-key': key } });
    return (json?.models ?? []).filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m: any) => String(m.name).replace(/^models\//, ''));
  }
  const { json } = await http(p, `${p.base_url}/models`, { method: 'GET', headers: key ? { authorization: `Bearer ${key}` } : {} });
  return (json?.data ?? []).map((m: any) => String(m.id));
}
