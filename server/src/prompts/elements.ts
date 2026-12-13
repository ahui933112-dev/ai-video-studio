import { db } from '../db.js';
import * as ent from '../entities.js';
import * as sr from '../scenesRepo.js';
import * as tr from '../transcriptRepo.js';

/** 21 องค์ประกอบของ Prompt ต่อ Scene ตาม Part 9 ของสเปก */
export const ELEMENTS = [
  { key: 'mainSubject', th: 'Main Subject' }, { key: 'characterAppearance', th: 'Character Appearance' }, { key: 'characterConsistency', th: 'Character Consistency' },
  { key: 'environment', th: 'Environment' }, { key: 'background', th: 'Background' }, { key: 'characterAction', th: 'Character Action' },
  { key: 'objectMovement', th: 'Object Movement' }, { key: 'cameraAngle', th: 'Camera Angle' }, { key: 'cameraMovement', th: 'Camera Movement' },
  { key: 'lighting', th: 'Lighting' }, { key: 'shadows', th: 'Shadows' }, { key: 'colorGrading', th: 'Color Grading' },
  { key: 'visualStyle', th: 'Visual Style' }, { key: 'composition', th: 'Composition' }, { key: 'motionDetails', th: 'Motion Details' },
  { key: 'dialogue', th: 'Dialogue' }, { key: 'soundEffects', th: 'Sound Effects' }, { key: 'backgroundMusic', th: 'Background Music' },
  { key: 'sceneTransition', th: 'Scene Transition' }, { key: 'negativePrompt', th: 'Negative Prompt' }, { key: 'continuityInstructions', th: 'Continuity Instructions' },
] as const;
export type ElementKey = (typeof ELEMENTS)[number]['key'];
export type ElBasis = 'analysis' | 'transcript' | 'derived' | 'default' | 'user' | 'unspecified';
export interface El { text: string; basis: ElBasis; edited?: boolean }
export type Elements = Record<ElementKey, El>;
export const ELEMENT_KEYS = ELEMENTS.map((e) => e.key) as ElementKey[];

export const DEFAULT_NEGATIVE = 'blurry, low quality, distorted faces, deformed hands, extra limbs, inconsistent character appearance, flickering, watermark, subtitles, text artifacts';

const EMPTY = /^(unknown|unspecified|n\/a|none|-|—|ไม่ระบุ|ไม่ทราบ)$/i;
const clean = (v: unknown) => { const t = String(v ?? '').trim(); return EMPTY.test(t) ? '' : t; };
const un = (): El => ({ text: '', basis: 'unspecified' });
const fromData = (v: unknown): El => { const t = clean(v); return t ? { text: t, basis: 'analysis' } : un(); };

function entitiesInScene(pid: string, sceneId: string, kind: 'character' | 'object') {
  const rows = db.prepare(
    `SELECT DISTINCT e.id FROM entity_appearances a JOIN entities e ON e.id = a.entity_id WHERE e.project_id = ? AND e.kind = ? AND a.scene_id = ?`,
  ).all(pid, kind, sceneId) as { id: string }[];
  return rows.map((r) => ent.getEntity(pid, r.id)!).filter(Boolean).sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)));
}

export function sceneCharacters(pid: string, sceneId: string) {
  return entitiesInScene(pid, sceneId, 'character').map((e) => {
    const d = JSON.parse(e.data) as Record<string, any>;
    return { id: e.id, ref: e.ref, name: e.name, summary: ent.summaryOf(e), hasReference: !!d.reference };
  });
}

const stripTs = (s: string) => s.split('\n').map((l) => l.replace(/^\[\d{1,3}:\d{2}(?:\.\d)?\]\s*/, '').trim()).filter(Boolean);
const quoteLine = (l: string) => { const m = l.match(/^([^:"]{1,40}):\s*(.+)$/); return m ? `${m[1]}: "${m[2]}"` : `"${l}"`; };

/** ประกอบ 21 องค์ประกอบจากข้อมูลจริงของ Scene/ตัวละคร/Transcript — ช่องที่ไม่มีข้อมูลคงเป็น unspecified ไม่เดาเอง */
export function composeElements(pid: string, scene: sr.SceneRow): Elements {
  const d = JSON.parse(scene.data) as Record<string, any>;
  const all = sr.listScenes(pid);
  const i = all.findIndex((s) => s.id === scene.id);
  const prev = all[i - 1], next = all[i + 1];
  const chars = entitiesInScene(pid, scene.id, 'character');
  const objs = entitiesInScene(pid, scene.id, 'object');
  const segs = tr.listSegs(pid).filter((g) => Math.min(g.end_ts, scene.end_ts) - Math.max(g.start_ts, scene.start_ts) > 0);
  const label = (kind: string) => segs.filter((g) => g.kind === kind).map((g) => g.text.trim() || (kind === 'music' ? 'music' : 'sound effect')).join('; ');

  const el = {} as Elements;
  const ctext = chars.map((e) => `${e.ref} ${e.name}`).join(', ');
  const otext = objs.map((e) => `${e.ref} ${e.name}`).join(', ');
  el.mainSubject = ctext ? { text: ctext, basis: 'derived' } : otext ? { text: otext, basis: 'derived' } : fromData(String(d.description ?? '').split(/(?<=[.!?。])\s/)[0]);
  el.characterAppearance = chars.length ? { text: chars.map((e) => `${e.ref} ${e.name}: ${ent.summaryOf(e)}`).join(' | '), basis: 'analysis' } : fromData(d.characters);
  el.characterConsistency = chars.length
    ? { text: `Keep ${chars.map((e) => e.ref).join(', ')} visually identical to their appearance description in every shot (same face, hair, clothing, proportions).${chars.some((e) => (JSON.parse(e.data) as any).reference) ? ' Use the attached character reference image.' : ''}`, basis: 'derived' }
    : un();
  el.environment = fromData(d.environment);
  el.background = fromData(d.background);
  el.characterAction = fromData(d.characterActions);
  el.objectMovement = fromData(d.objectMovement);
  el.cameraAngle = fromData(d.cameraAngle);
  el.cameraMovement = fromData(d.cameraMovement);
  el.lighting = fromData(d.lighting);
  el.shadows = fromData(d.shadows);
  el.colorGrading = fromData(d.colorGrading);
  el.visualStyle = fromData(d.visualStyle);
  el.composition = fromData(d.composition);
  el.motionDetails = fromData(d.motionDetails ?? d.motionChanges);
  const lines = clean(d.dialogue) ? stripTs(String(d.dialogue)) : [];
  el.dialogue = lines.length ? { text: lines.map(quoteLine).join(' '), basis: 'transcript' } : un();
  const sfx = label('sfx'), music = label('music');
  el.soundEffects = sfx ? { text: sfx, basis: 'user' } : un();
  el.backgroundMusic = music ? { text: music, basis: 'user' } : un();
  const enter = scene.transition && scene.transition !== 'start' ? `enters with a ${scene.transition}` : '';
  const exit = next?.transition ? `exits with a ${next.transition}` : '';
  const tx = [enter, exit].filter(Boolean).join('; ');
  el.sceneTransition = tx ? { text: tx, basis: 'derived' } : un();
  el.negativePrompt = { text: DEFAULT_NEGATIVE, basis: 'default' };
  const cont: string[] = [];
  if (prev) {
    const pd = JSON.parse(prev.data) as Record<string, any>;
    const pdesc = clean(pd.description);
    cont.push(`Continues directly from Scene ${prev.idx + 1}${pdesc ? ` (${pdesc.slice(0, 160)})` : ''}.`);
    for (const [k, l] of [['lighting', 'lighting'], ['colorGrading', 'color grading'], ['visualStyle', 'visual style']] as const) {
      if (clean(pd[k]) && clean(pd[k]) === clean(d[k])) cont.push(`Maintain the same ${l} as the previous scene.`);
    }
    const shared = chars.filter((e) => entitiesInScene(pid, prev.id, 'character').some((x) => x.id === e.id)).map((e) => e.ref);
    if (shared.length) cont.push(`${shared.join(', ')} appear in the previous scene: keep position/screen direction consistent where possible.`);
  }
  el.continuityInstructions = cont.length ? { text: cont.join(' '), basis: 'derived' } : un();
  return el;
}

export const missingKeys = (el: Elements) => ELEMENT_KEYS.filter((k) => !el[k]?.text.trim() && k !== 'negativePrompt');
