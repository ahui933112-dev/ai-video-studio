// สร้างไฟล์ส่งออก (TXT/JSON/CSV/SRT/Markdown) จากข้อมูลจริงในฐานข้อมูล — ไม่มี AI ไม่มีข้อมูลจำลอง
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import * as repo from '../repo.js';
import * as sr from '../scenesRepo.js';
import * as tr from '../transcriptRepo.js';
import * as en from '../entities.js';
import * as ps from '../prompts/service.js';
import { listAdapters } from '../prompts/adapters.js';
import { ELEMENTS } from '../prompts/elements.js';
import * as cr from '../checker/repo.js';
import { METHODOLOGY } from '../checker/report.js';
import { db } from '../db.js';

export type Item = 'storyboard' | 'prompts' | 'characters' | 'objects' | 'transcript' | 'report' | 'checker';
export const ITEMS: Item[] = ['storyboard', 'prompts', 'characters', 'objects', 'transcript', 'report', 'checker'];
export const ITEM_TH: Record<Item, string> = { storyboard: 'Storyboard', prompts: 'Scene Prompts', characters: 'Character Reference', objects: 'Object Reference', transcript: 'Audio Transcript', report: 'Analysis Report', checker: 'Recreation Check Report' };
export const ITEM_FORMATS: Record<Item, string[]> = { storyboard: ['txt', 'json', 'csv'], prompts: ['txt', 'json', 'csv'], characters: ['txt', 'json', 'csv'], objects: ['txt', 'json', 'csv'], transcript: ['txt', 'srt', 'json', 'csv'], report: ['md', 'json'], checker: ['md', 'json'] };

export interface OutFile { name: string; mime: string; text?: string; file?: string }
export class ExportError extends Error { constructor(m: string, public status = 400) { super(m); } }

const SCENE_FIELDS: [string, string][] = [['description', 'คำอธิบาย'], ['characters', 'ตัวละคร'], ['objects', 'วัตถุ'], ['characterActions', 'การกระทำของตัวละคร'], ['cameraAngle', 'มุมกล้อง'], ['cameraMovement', 'การเคลื่อนกล้อง'], ['lighting', 'แสง'], ['colorGrading', 'โทนสี'], ['background', 'พื้นหลัง'], ['environment', 'สภาพแวดล้อม'], ['visualStyle', 'สไตล์ภาพ'], ['dialogue', 'บทสนทนา'], ['audio', 'เสียง']];
const MIME = { txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json; charset=utf-8', csv: 'text/csv; charset=utf-8', srt: 'application/x-subrip; charset=utf-8' } as Record<string, string>;
const T = (s: number, ms = false) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; const f = ms ? x.toFixed(3).padStart(6, '0') : String(Math.floor(x)).padStart(2, '0'); return `${h ? h + ':' : ''}${String(m).padStart(2, '0')}:${f}`; };
const srtT = (s: number) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, x = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };

/** CSV ที่ Excel เปิดภาษาไทยได้ (BOM) และกัน CSV/formula injection (เซลล์ที่ขึ้นต้นด้วย = + - @ TAB CR) */
export function csv(rows: (string | number | null | undefined)[][]) {
  const cell = (v: unknown) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
const safe = (s: string) => s.replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').trim().slice(0, 60) || 'project';

function projectOrThrow(pid: string) { const p = repo.getProject(pid); if (!p) throw new ExportError('ไม่พบโปรเจกต์', 404); return p; }
const scenesOf = (pid: string) => sr.listScenes(pid).map(sr.mapScene);

function storyboard(pid: string) {
  const sc = scenesOf(pid); if (!sc.length) throw new ExportError('ยังไม่มี Scene ให้ส่งออก', 409);
  const rows = sc.map((s) => ({ scene: s.idx + 1, start: s.start, end: s.end, duration: s.duration, transition: s.transition, ...Object.fromEntries(SCENE_FIELDS.map(([k]) => [k, String(s.data[k] ?? '')])) }));
  const aiBasis = (s: any) => Object.fromEntries(Object.entries((s.data.ai?.fields ?? {}) as Record<string, { basis: string }>).map(([k, v]) => [k, v.basis]));
  return {
    txt: sc.map((s) => [`Scene ${s.idx + 1} [${T(s.start, true)} – ${T(s.end, true)}] (${s.duration.toFixed(2)} วินาที)`, ...SCENE_FIELDS.map(([k, l]) => (s.data[k] ? `${l}: ${s.data[k]}` : '')).filter(Boolean)].join('\n')).join('\n\n') + '\n',
    json: JSON.stringify({ scenes: sc.map((s) => ({ scene: s.idx + 1, id: s.id, start: s.start, end: s.end, duration: s.duration, transition: s.transition, fields: Object.fromEntries(SCENE_FIELDS.map(([k]) => [k, String(s.data[k] ?? '')])), aiBasis: aiBasis(s), aiProvider: s.data.ai?.provider ?? null, aiModel: s.data.ai?.model ?? null })), note: 'aiBasis: observed=สังเกตจากภาพ inferred=AI อนุมาน unknown=ไม่ทราบ — ช่องว่างหมายถึงไม่มีข้อมูล' }, null, 2),
    csv: csv([['scene', 'start', 'end', 'duration', 'transition', ...SCENE_FIELDS.map(([k]) => k)], ...rows.map((r) => [r.scene, r.start, r.end, r.duration, r.transition, ...SCENE_FIELDS.map(([k]) => (r as any)[k])])]),
  };
}

export function promptPlatforms(pid: string) { return listAdapters().filter((a) => ps.listOutputs(pid, a.id).length > 0).map((a) => a.id); }
function promptsFor(pid: string, platform: string) {
  const a = listAdapters().find((x) => x.id === platform); if (!a) throw new ExportError('ไม่รู้จักแพลตฟอร์มนี้');
  const outs = new Map(ps.listOutputs(pid, platform).map((o) => [o.scene_id, o]));
  const sc = scenesOf(pid).filter((s) => outs.has(s.id)); if (!sc.length) throw new ExportError(`ยังไม่ได้สร้าง Prompt สำหรับ ${a.name}`, 409);
  const rows = sc.map((s) => { const o = outs.get(s.id)!; const x = JSON.parse(o.extras); return { s, o, x }; });
  return {
    platform: a.id, name: a.name,
    txt: rows.map(({ s, o, x }) => [`=== Scene ${s.idx + 1} (${T(s.start)}–${T(s.end)}, ${s.duration.toFixed(1)}s; แนะนำ ${x.recommendedDuration}s${x.shots > 1 ? `, ${x.shots} ช็อต` : ''}) ===`, o.prompt, o.negative ? `\nNegative: ${o.negative}` : '', x.audio ? `\nAudio:\n${x.audio}` : ''].filter((v) => v !== '').join('\n')).join('\n\n') + '\n',
    json: JSON.stringify({ platform: a.id, platformName: a.name, note: 'ข้อความ Prompt ที่ระบบสร้างให้ — ไม่ได้ส่งไปยังแพลตฟอร์มใด ๆ กรุณาตรวจกับเครื่องมือที่ใช้', scenes: rows.map(({ s, o, x }) => ({ scene: s.idx + 1, start: s.start, end: s.end, prompt: o.prompt, negative: o.negative, edited: !!o.text_edited, source: o.source, extras: x })) }, null, 2),
    csv: csv([['scene', 'start', 'end', 'recommendedDuration', 'shots', 'prompt', 'negative', 'camera', 'motion', 'audio', 'edited'], ...rows.map(({ s, o, x }) => [s.idx + 1, s.start, s.end, x.recommendedDuration, x.shots, o.prompt, o.negative, x.camera, x.motion, x.audio, o.text_edited ? 'yes' : 'no'])]),
  };
}

const refPath = (pid: string, eid: string) => path.join(paths.project(pid), 'refs', `${eid}.jpg`);
function entities(pid: string, kind: 'character' | 'object') {
  const list = en.listEntities(pid, kind).map(en.mapEntity); if (!list.length) throw new ExportError(`ยังไม่มี${kind === 'character' ? 'ตัวละคร' : 'วัตถุ'}`, 409);
  const label = kind === 'character' ? 'ตัวละคร' : 'วัตถุ';
  const attrKeys = [...new Set(list.flatMap((e) => Object.keys(e.data).filter((k) => typeof e.data[k] === 'string')))];
  const hasRef = (e: any) => fs.existsSync(refPath(pid, e.id));
  return {
    list, hasRef,
    txt: list.map((e) => [`${e.ref} — ${e.name} (${e.source === 'manual' ? 'เพิ่มเอง' : 'AI'})`, ...attrKeys.map((k) => (e.data[k] ? `  ${k}: ${e.data[k]}` : '')).filter(Boolean), `  ปรากฏใน Scene: ${e.appearances.map((a) => (a.sceneIdx ?? -1) + 1).join(', ') || '-'}`, hasRef(e) ? `  ภาพอ้างอิง: reference_images/${e.ref}.jpg (ตัดจากเฟรมวิดีโอจริง)` : '  ภาพอ้างอิง: ไม่มี'].join('\n')).join('\n\n') + '\n',
    json: JSON.stringify({ kind, label, note: 'ภาพอ้างอิงเป็นภาพที่ตัดจากเฟรมของวิดีโอจริง ไม่ใช่ภาพที่ AI สร้าง', items: list.map((e) => ({ ref: e.ref, name: e.name, source: e.source, attributes: Object.fromEntries(attrKeys.filter((k) => e.data[k]).map((k) => [k, e.data[k]])), scenes: e.appearances.map((a) => ({ scene: (a.sceneIdx ?? -1) + 1, start: a.start, end: a.end })), referenceImage: hasRef(e) ? `reference_images/${e.ref}.jpg` : null, referenceSource: e.data.reference ? { frameTime: e.data.reference.ts, source: e.data.reference.source } : null })) }, null, 2),
    csv: csv([['ref', 'name', 'source', ...attrKeys, 'scenes', 'referenceImage'], ...list.map((e) => [e.ref, e.name, e.source, ...attrKeys.map((k) => e.data[k] ?? ''), e.appearances.map((a) => (a.sceneIdx ?? -1) + 1).join(' '), hasRef(e) ? `reference_images/${e.ref}.jpg` : ''])]),
  };
}

function transcript(pid: string) {
  const segs = tr.listSegs(pid).map(tr.mapSeg); if (!segs.length) throw new ExportError('ยังไม่มี Transcript', 409);
  const an = tr.getAnalysis(pid);
  const spoken = segs.filter((s) => s.kind === 'speech' && s.text.trim());
  const KIND: Record<string, string> = { speech: 'เสียงพูด', music: 'ดนตรี', sfx: 'เอฟเฟกต์', ambient: 'บรรยากาศ', silence: 'ช่วงเงียบ', sound: 'เสียงที่ยังไม่จัดประเภท' };
  return {
    txt: segs.map((s) => `[${T(s.start, true)} – ${T(s.end, true)}] ${KIND[s.kind] ?? s.kind}${s.speaker ? ` (${s.speaker})` : ''}${s.text ? `: ${s.text}` : ''}`).join('\n') + '\n',
    srt: spoken.map((s, i) => `${i + 1}\n${srtT(s.start)} --> ${srtT(s.end)}\n${s.speaker ? s.speaker + ': ' : ''}${s.text.trim()}\n`).join('\n'),
    json: JSON.stringify({ engine: an ? { engine: an.engine, model: an.model, provider: an.provider_name, language: an.language, partial: !!an.partial, note: an.note } : null, segments: segs }, null, 2),
    csv: csv([['start', 'end', 'kind', 'speaker', 'text', 'emotion', 'source', 'edited'], ...segs.map((s) => [s.start, s.end, s.kind, s.speaker, s.text, s.emotion, s.source, s.edited ? 'yes' : 'no'])]),
  };
}

function report(pid: string) {
  const p = projectOrThrow(pid); if (!p.video) throw new ExportError('โปรเจกต์ยังไม่มีวิดีโอ', 409);
  const v = p.video; const sc = scenesOf(pid);
  const frames = (db.prepare('SELECT COUNT(*) c FROM frames WHERE project_id = ?').get(pid) as any).c as number;
  const analyzed = (db.prepare('SELECT COUNT(*) c FROM frame_analysis WHERE project_id = ?').get(pid) as any).c as number;
  const chars = en.listEntities(pid, 'character').map(en.mapEntity), objs = en.listEntities(pid, 'object').map(en.mapEntity);
  const segs = tr.listSegs(pid).map(tr.mapSeg); const an = tr.getAnalysis(pid);
  const usage = db.prepare("SELECT COALESCE(provider_name,'-') n, COUNT(*) c, SUM(ok=0) f, SUM(cached) h FROM api_usage WHERE project_id = ? GROUP BY n").all(pid) as any[];
  const checks = cr.listChecks(pid);
  const md: string[] = [`# รายงานวิเคราะห์: ${p.name}`, '', `สร้างเมื่อ ${new Date().toISOString()} โดย AI Video Recreation Studio`, '',
    '> ข้อมูลทุกส่วนมาจากการประมวลผลจริงของวิดีโอนี้ ช่องที่ว่างหรือ “ไม่ระบุ” หมายถึงไม่มีข้อมูล ระบบไม่เดาให้ ผลจาก AI มีป้ายบอกฐาน: **สังเกตจากภาพ / AI อนุมาน / ไม่ทราบ**', '',
    '## วิดีโอต้นฉบับ', `- ไฟล์: ${v.originalName ?? '-'}`, `- ความยาว: ${v.duration.toFixed(2)} วินาที · ${v.displayWidth}×${v.displayHeight} · ${v.fps ? v.fps.toFixed(2) + ' fps' : 'ไม่ทราบ fps'}`, `- เสียง: ${v.hasAudio ? 'มี' : 'ไม่มี'}`, '',
    '## สรุปการประมวลผล', `- เฟรมที่แยกไว้: ${frames}`, `- เฟรมที่วิเคราะห์ด้วย AI: ${analyzed}`, `- Scene: ${sc.length}`, `- ตัวละคร: ${chars.length} · วัตถุ: ${objs.length}`, `- Transcript: ${segs.length ? `${segs.filter((s) => s.kind === 'speech').length} ช่วงเสียงพูด${an ? ` (${an.engine}${an.model ? ' / ' + an.model : ''}${an.partial ? ', ถอดได้บางส่วน' : ''})` : ''}` : 'ยังไม่ได้ถอดเสียง'}`, ''];
  if (usage.length) { md.push('## การเรียกใช้ AI ของโปรเจกต์นี้', ...usage.map((u) => `- ${u.n}: ${u.c} คำขอ (ล้มเหลว ${u.f ?? 0}, ใช้แคช ${u.h ?? 0})`), ''); }
  md.push('## Scene');
  for (const s of sc) {
    md.push('', `### Scene ${s.idx + 1} · ${T(s.start, true)} – ${T(s.end, true)} (${s.duration.toFixed(2)} วินาที)`);
    const basis = (s.data.ai?.fields ?? {}) as Record<string, { basis: string }>; const BT: Record<string, string> = { observed: 'สังเกตจากภาพ', inferred: 'AI อนุมาน', unknown: 'ไม่ทราบ', unspecified: 'ไม่ระบุ' };
    for (const [k, l] of SCENE_FIELDS) if (s.data[k]) md.push(`- **${l}**: ${s.data[k]}${basis[k] ? ` _(${BT[basis[k]!.basis] ?? basis[k]!.basis})_` : ''}`);
    if (!SCENE_FIELDS.some(([k]) => s.data[k])) md.push('- (ยังไม่มีข้อมูลวิเคราะห์ของ Scene นี้)');
  }
  for (const [title, list] of [['ตัวละคร', chars], ['วัตถุ', objs]] as const) if (list.length) { md.push('', `## ${title}`); for (const e of list) md.push(`- **${e.ref} ${e.name}** — ${en.summaryOf({ data: JSON.stringify(e.data) } as any)} (Scene ${e.appearances.map((a) => (a.sceneIdx ?? -1) + 1).join(', ') || '-'})`); }
  if (checks.length) { const c = cr.getCheck(pid, checks[0]!.id)!; md.push('', '## ผลเทียบวิดีโอที่สร้างใหม่ล่าสุด', `คะแนนรวม ${c.overall ?? '-'} / 100 (ตัวเลขทางสถิติของภาพ ไม่ใช่การประเมินแบบมนุษย์ — ดูรายงาน Recreation Check สำหรับวิธีคำนวณและข้อจำกัด)`); }
  md.push('', '## ข้อจำกัด', '- ผลวิเคราะห์ภาพ/เสียงที่มาจาก AI อาจผิดพลาดได้ ควรตรวจกับวิดีโอจริง', '- ระบบนี้ไม่ได้เชื่อมต่อหรือสั่งงาน Veo / Kling / Runway — เป็นการสร้างข้อความ Prompt เท่านั้น');
  const json = { generatedAt: new Date().toISOString(), project: { name: p.name, description: p.description }, video: { duration: v.duration, width: v.displayWidth, height: v.displayHeight, fps: v.fps, hasAudio: !!v.hasAudio }, counts: { frames, analyzedFrames: analyzed, scenes: sc.length, characters: chars.length, objects: objs.length, transcriptSegments: segs.length }, scenes: sc.map((s) => ({ scene: s.idx + 1, start: s.start, end: s.end, data: s.data })), characters: chars.map((e) => ({ ref: e.ref, name: e.name, data: e.data })), objects: objs.map((e) => ({ ref: e.ref, name: e.name, data: e.data })) };
  return { md: md.join('\n') + '\n', json: JSON.stringify(json, null, 2) };
}

function checker(pid: string) {
  const list = cr.listChecks(pid); if (!list.length) throw new ExportError('ยังไม่มีผลเทียบวิดีโอที่สร้างใหม่', 409);
  const c = cr.getCheck(pid, list[0]!.id)!; const r = c.result;
  const md = [`# ผลเทียบวิดีโอที่สร้างใหม่`, '', `ไฟล์: ${r.recreation?.originalName ?? '-'} · เทียบเมื่อ ${c.createdAt} · เครื่องมือ ${r.engine}`, '', `**คะแนนรวม: ${c.overall ?? '-'} / 100**`, '',
    '> คะแนนเป็นตัวเลขทางสถิติของพิกเซลและไม่ใช่การประเมินความเหมือนแบบมนุษย์ — อ่านวิธีคำนวณและข้อจำกัดด้านล่างก่อนใช้', '',
    '## วิธีคำนวณ', ...METHODOLOGY.steps.map((x) => `- ${x}`), '', '## ข้อจำกัด', ...METHODOLOGY.limitations.map((x) => `- ${x}`), '', '## ข้อสังเกตทั่วไป', ...(r.general.length ? r.general.map((g: any) => `- ${g.text}`) : ['- ไม่มี']), '', '## รายฉาก'];
  for (const s of r.scenes) md.push('', `### Scene ${s.idx + 1}: ${s.score ?? '-'} / 100`, ...(s.error ? [`- ${s.error}`] : [`- ${Object.entries(s.dims).map(([k, v]: any) => `${k} ${Math.round(v * 100)}`).join(' · ')}`, ...s.findings.map((f: any) => `- ⚠ ${f.text}`)]));
  md.push('', '## คำแนะนำ (ประมวลจากตัวเลข ไม่ใช่ความเห็นของ AI)', ...(r.suggestions.length ? r.suggestions.map((s: any) => `- ${s.text}`) : ['- ไม่มี']), '', `## ไม่ได้ประเมิน`, ...r.notEvaluated.map((x: string) => `- ${x}`));
  return { md: md.join('\n') + '\n', json: JSON.stringify({ check: c, methodology: METHODOLOGY }, null, 2) };
}

export function manifest(pid: string) {
  const p = projectOrThrow(pid); const has = (fn: () => unknown) => { try { fn(); return { available: true as const }; } catch (e: any) { return { available: false as const, reason: e.message as string }; } };
  const plats = promptPlatforms(pid);
  return {
    project: { id: p.id, name: p.name },
    items: ITEMS.map((i) => ({ id: i, label: ITEM_TH[i], formats: ITEM_FORMATS[i], ...(i === 'prompts' ? (plats.length ? { available: true as const } : { available: false as const, reason: 'ยังไม่ได้สร้าง Prompt — ไปที่ Prompt Generator' }) : has(() => single(pid, i, ITEM_FORMATS[i]![0]!))), ...(i === 'prompts' ? { platforms: plats } : {}) })),
    platforms: listAdapters().map((a) => ({ id: a.id, name: a.name })),
  };
}

/** ไฟล์เดียว: item + format (+ platform สำหรับ prompts) */
export function single(pid: string, item: string, format: string, platform = 'generic'): OutFile {
  if (!(ITEMS as string[]).includes(item)) throw new ExportError('ไม่รู้จักรายการส่งออก');
  if (!ITEM_FORMATS[item as Item]!.includes(format)) throw new ExportError(`รายการนี้รองรับรูปแบบ: ${ITEM_FORMATS[item as Item]!.join(', ')}`);
  const p = projectOrThrow(pid); const base = safe(p.name);
  let data: Record<string, string>; let stem: string = item;
  switch (item as Item) {
    case 'storyboard': data = storyboard(pid); break;
    case 'prompts': { const x = promptsFor(pid, platform); data = x; stem = `prompts-${x.platform}`; break; }
    case 'characters': data = entities(pid, 'character') as any; break;
    case 'objects': data = entities(pid, 'object') as any; break;
    case 'transcript': data = transcript(pid); break;
    case 'report': data = report(pid); stem = 'analysis-report'; break;
    case 'checker': data = checker(pid); stem = 'recreation-check'; break;
  }
  return { name: `${base}-${stem}.${format}`, mime: MIME[format]!, text: data[format]! };
}

/** ZIP: เลือกรายการ + ภาพอ้างอิงจริง (+ วิดีโอต้นฉบับถ้าขอ) พร้อม README/manifest ที่ระบุสิ่งที่ข้าม */
export function bundle(pid: string, items: Item[], opts: { video?: boolean } = {}) {
  const p = projectOrThrow(pid); const files: OutFile[] = []; const skipped: { item: string; reason: string }[] = [];
  const put = (name: string, mime: string, text: string) => files.push({ name, mime, text });
  for (const it of items) {
    try {
      if (it === 'prompts') {
        const plats = promptPlatforms(pid); if (!plats.length) throw new ExportError('ยังไม่ได้สร้าง Prompt', 409);
        for (const pl of plats) for (const f of ITEM_FORMATS.prompts!) { const o = single(pid, 'prompts', f, pl); put(`prompts/${o.name.slice(o.name.indexOf('prompts-'))}`, o.mime, o.text!); }
      } else {
        for (const f of ITEM_FORMATS[it]!) { const o = single(pid, it, f); put(`${it === 'report' || it === 'checker' ? 'reports' : it}/${o.name.slice(safe(p.name).length + 1)}`, o.mime, o.text!); }
      }
      if (it === 'characters' || it === 'objects') {
        const x = entities(pid, it === 'characters' ? 'character' : 'object');
        for (const e of x.list) if (x.hasRef(e)) files.push({ name: `${it}/reference_images/${e.ref}.jpg`, mime: 'image/jpeg', file: refPath(pid, e.id) });
      }
    } catch (e: any) { if (e instanceof ExportError) skipped.push({ item: it, reason: e.message }); else throw e; }
  }
  if (opts.video) { const v = repo.getVideoFiles(pid); if (v) files.push({ name: `original_video/${path.basename(v.original_name).replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '_')}`, mime: v.mime, file: path.join(paths.project(pid), v.stored_name) }); else skipped.push({ item: 'video', reason: 'ไม่มีวิดีโอ' }); }
  put('README.txt', MIME.txt!, [`AI Video Recreation Studio — ส่งออกโปรเจกต์ "${p.name}"`, `สร้างเมื่อ: ${new Date().toISOString()}`, '', 'ไฟล์ในชุดนี้:', ...files.map((f) => `- ${f.name}`), '', skipped.length ? 'รายการที่ข้าม (ไม่มีข้อมูล):' : '', ...skipped.map((s) => `- ${s.item}: ${s.reason}`), '', 'หมายเหตุ:', '- ข้อมูลทั้งหมดมาจากการประมวลผลจริง ช่องว่างคือไม่มีข้อมูล ไม่มีการเดาเติม', '- ภาพอ้างอิงตัวละคร/วัตถุตัดจากเฟรมวิดีโอจริง ไม่ใช่ภาพที่ AI สร้าง', '- Prompt เป็นข้อความสำหรับนำไปใช้เอง ระบบไม่ได้เชื่อมต่อ Veo/Kling/Runway', '- ไม่มี API key หรือข้อมูลลับอยู่ในไฟล์ส่งออก'].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n') + '\n');
  put('manifest.json', MIME.json!, JSON.stringify({ project: p.name, generatedAt: new Date().toISOString(), files: files.map((f) => f.name), skipped }, null, 2));
  return { files, skipped, zipName: `${safe(p.name)}-export.zip` };
}
