import type { ElementKey, Elements } from './elements.js';

export interface RenderCtx {
  elements: Elements; duration: number; sceneNumber: number;
  characters: { ref: string; name: string; summary: string; hasReference: boolean; id: string }[];
}
export interface Rendered {
  prompt: string; negative: string;
  extras: { recommendedDuration: number; shots: number; camera: string; motion: string; audio: string; characterReference: string; warnings: string[] };
}
export interface PlatformAdapter {
  id: string; name: string;
  /** ช่วงความยาวคลิปโดยประมาณ (วินาที) — ค่ากำหนดเอง ผู้ใช้ต้องตรวจกับแพลตฟอร์มจริง */
  clip: { min: number; max: number };
  supportsNegative: boolean; supportsAudio: boolean;
  notes: string[];
  render(ctx: RenderCtx): Rendered;
}

const t = (c: RenderCtx, k: ElementKey) => c.elements[k]?.text.trim() ?? '';
const join = (...p: (string | false | undefined)[]) => p.filter(Boolean).join(' ');
const sentence = (s: string) => (s ? (/[.!?。]$/.test(s) ? s : s + '.') : '');
const label = (l: string, s: string) => (s ? `${l}: ${s}` : '');

function common(c: RenderCtx, a: PlatformAdapter) {
  const warnings: string[] = [];
  const shots = Math.max(1, Math.ceil(c.duration / a.clip.max - 1e-6));
  const rec = Math.round(Math.min(a.clip.max, Math.max(a.clip.min, c.duration)) * 10) / 10;
  if (shots > 1) warnings.push(`Scene ยาว ${c.duration.toFixed(1)} วินาที เกินคลิปสูงสุดโดยประมาณของ ${a.name} (${a.clip.max} วินาที) — แนะนำแบ่งเป็น ${shots} ช็อตแล้วใช้ Continuity Instructions เชื่อมต่อ`);
  if (c.duration < a.clip.min) warnings.push(`Scene สั้นกว่าคลิปขั้นต่ำโดยประมาณ (${a.clip.min} วินาที) — สร้างแล้วตัดต่อให้เหลือความยาวจริง`);
  const missing = (['cameraAngle', 'environment', 'lighting'] as ElementKey[]).filter((k) => !t(c, k));
  if (missing.length) warnings.push(`ยังไม่มีข้อมูล: ${missing.join(', ')} — ไปเติมที่ Scene Analyzer หรือแก้ในแท็บองค์ประกอบ`);
  const charRef = c.characters.length
    ? c.characters.map((x) => `${x.ref} ${x.name}${x.hasReference ? ' (มีภาพอ้างอิงจากเฟรมจริง — ต้องอัปโหลดเองที่แพลตฟอร์ม)' : ' (ยังไม่มีภาพอ้างอิง)'}: ${x.summary}`).join('\n')
    : '';
  const camera = join(sentence(t(c, 'cameraAngle')), sentence(t(c, 'cameraMovement') && `Camera movement: ${t(c, 'cameraMovement')}`));
  const motion = join(sentence(t(c, 'characterAction')), sentence(t(c, 'objectMovement')), sentence(t(c, 'motionDetails')));
  const audio = [label('Dialogue', t(c, 'dialogue')), label('Sound effects', t(c, 'soundEffects')), label('Music', t(c, 'backgroundMusic'))].filter(Boolean).join('\n');
  return { warnings, shots, rec, charRef, camera, motion, audio };
}

function mk(a: PlatformAdapter, c: RenderCtx, prompt: string, negative: string, warnings: string[], x: ReturnType<typeof common>): Rendered {
  return { prompt: prompt.replace(/\s+\n/g, '\n').trim(), negative, extras: { recommendedDuration: x.rec, shots: x.shots, camera: x.camera, motion: x.motion, audio: x.audio, characterReference: x.charRef, warnings } };
}

export const generic: PlatformAdapter = {
  id: 'generic', name: 'Generic AI Video Generator', clip: { min: 1, max: 10 }, supportsNegative: true, supportsAudio: true,
  notes: ['รูปแบบหัวข้อ: ค่า — ใช้กับเครื่องมือส่วนใหญ่ได้โดยปรับเอง', 'ช่วงความยาวคลิปเป็นค่าโดยประมาณทั่วไป — โปรดตรวจกับเครื่องมือที่ใช้'],
  render(c) {
    const x = common(c, this);
    const lines = [
      label('Subject', t(c, 'mainSubject')), label('Characters', t(c, 'characterAppearance')), label('Character consistency', t(c, 'characterConsistency')),
      label('Action', t(c, 'characterAction')), label('Object movement', t(c, 'objectMovement')), label('Motion', t(c, 'motionDetails')),
      label('Environment', t(c, 'environment')), label('Background', t(c, 'background')),
      label('Camera angle', t(c, 'cameraAngle')), label('Camera movement', t(c, 'cameraMovement')), label('Composition', t(c, 'composition')),
      label('Lighting', t(c, 'lighting')), label('Shadows', t(c, 'shadows')), label('Color grading', t(c, 'colorGrading')), label('Visual style', t(c, 'visualStyle')),
      label('Dialogue', t(c, 'dialogue')), label('Sound effects', t(c, 'soundEffects')), label('Background music', t(c, 'backgroundMusic')),
      label('Transition', t(c, 'sceneTransition')), label('Continuity', t(c, 'continuityInstructions')), `Duration: ${x.rec} seconds`,
    ].filter(Boolean);
    return mk(this, c, lines.join('\n'), t(c, 'negativePrompt'), x.warnings, x);
  },
};

export const veo: PlatformAdapter = {
  id: 'veo', name: 'Google Flow / Veo', clip: { min: 4, max: 8 }, supportsNegative: true, supportsAudio: true,
  notes: ['ย่อหน้าเดียวแบบภาพยนตร์ ใส่คำพูดในเครื่องหมายคำพูดและระบุเสียงในข้อความ', 'ความสามารถด้านเสียงและความยาวคลิปขึ้นกับเวอร์ชัน/แผนของ Veo — โปรดตรวจกับแพลตฟอร์มก่อนใช้'],
  render(c) {
    const x = common(c, this);
    const p = [
      sentence(join(t(c, 'cameraAngle'), t(c, 'cameraMovement') && `with ${t(c, 'cameraMovement')}`)),
      sentence(join(t(c, 'characterAppearance') || t(c, 'mainSubject'), t(c, 'characterAction'))),
      sentence(t(c, 'objectMovement')), sentence(t(c, 'motionDetails')),
      sentence(join(t(c, 'environment'), t(c, 'background') && `Background: ${t(c, 'background')}`)),
      sentence(join(t(c, 'lighting') && `Lighting: ${t(c, 'lighting')}`, t(c, 'shadows') && `Shadows: ${t(c, 'shadows')}`)),
      sentence(join(t(c, 'colorGrading') && `Color grade: ${t(c, 'colorGrading')}`, t(c, 'visualStyle') && `Style: ${t(c, 'visualStyle')}`)),
      sentence(t(c, 'composition')), sentence(t(c, 'characterConsistency')),
      t(c, 'dialogue') && `Dialogue — ${t(c, 'dialogue')}`, sentence(t(c, 'soundEffects') && `Sound effects: ${t(c, 'soundEffects')}`), sentence(t(c, 'backgroundMusic') && `Music: ${t(c, 'backgroundMusic')}`),
      sentence(t(c, 'sceneTransition') && `Transition: ${t(c, 'sceneTransition')}`), sentence(t(c, 'continuityInstructions')),
    ].filter(Boolean).join(' ');
    return mk(this, c, p, t(c, 'negativePrompt'), x.warnings, x);
  },
};

export const kling: PlatformAdapter = {
  id: 'kling', name: 'Kling AI', clip: { min: 5, max: 10 }, supportsNegative: true, supportsAudio: false,
  notes: ['Prompt กระชับ: ตัวแบบ + การกระทำ + ฉาก + กล้อง + แสง/สไตล์ และมีช่อง Negative แยก', 'เสียง/บทพูดแยกไว้ในช่อง “Audio” ไม่ได้ใส่ใน Prompt หลัก — โปรดตรวจว่าเวอร์ชัน Kling ที่ใช้รองรับเสียงหรือไม่'],
  render(c) {
    const x = common(c, this);
    const p = [
      sentence(t(c, 'characterAppearance') || t(c, 'mainSubject')), sentence(t(c, 'characterAction')), sentence(t(c, 'objectMovement')), sentence(t(c, 'motionDetails')),
      sentence(join(t(c, 'environment'), t(c, 'background'))),
      sentence(join(t(c, 'cameraAngle'), t(c, 'cameraMovement') && `${t(c, 'cameraMovement')}`)),
      sentence(join(t(c, 'lighting'), t(c, 'shadows'), t(c, 'colorGrading'))), sentence(join(t(c, 'visualStyle'), t(c, 'composition'))),
      sentence(t(c, 'characterConsistency')), sentence(t(c, 'continuityInstructions')),
    ].filter(Boolean).join(' ');
    const w = [...x.warnings];
    if (x.audio) w.push('บทพูด/เสียงไม่ถูกใส่ใน Prompt หลักของ Kling — ดูช่อง Audio Instructions');
    return mk(this, c, p, t(c, 'negativePrompt'), w, x);
  },
};

export const runway: PlatformAdapter = {
  id: 'runway', name: 'Runway', clip: { min: 5, max: 10 }, supportsNegative: false, supportsAudio: false,
  notes: ['เขียนเชิงบวกและกระชับ ขึ้นต้นด้วยกล้อง/ช็อต ไม่มีช่อง Negative แยก — รายการ Negative จึงแสดงไว้อ้างอิงเท่านั้น ไม่ถูกใส่ใน Prompt', 'ความสามารถ/ข้อจำกัดของ Runway เปลี่ยนตามรุ่น โปรดตรวจกับแพลตฟอร์ม'],
  render(c) {
    const x = common(c, this);
    const p = [
      sentence(join(t(c, 'cameraMovement') || t(c, 'cameraAngle'), t(c, 'cameraMovement') && t(c, 'cameraAngle') && `(${t(c, 'cameraAngle')})`)),
      sentence(t(c, 'characterAppearance') || t(c, 'mainSubject')), sentence(t(c, 'characterAction')), sentence(t(c, 'objectMovement')), sentence(t(c, 'motionDetails')),
      sentence(join(t(c, 'environment'), t(c, 'background'))), sentence(join(t(c, 'lighting'), t(c, 'colorGrading'))), sentence(join(t(c, 'visualStyle'), t(c, 'composition'))),
      sentence(t(c, 'characterConsistency')), sentence(t(c, 'continuityInstructions')),
    ].filter(Boolean).join(' ');
    const w = [...x.warnings, 'Runway ไม่มีช่อง Negative Prompt — ข้อความ Negative ไม่ถูกใส่ใน Prompt'];
    if (x.audio) w.push('บทพูด/เสียงไม่ถูกใส่ใน Prompt ของ Runway — ดูช่อง Audio Instructions');
    return mk(this, c, p, t(c, 'negativePrompt'), w, x);
  },
};

const registry = new Map<string, PlatformAdapter>();
export const registerAdapter = (a: PlatformAdapter) => { registry.set(a.id, a); };
export const getAdapter = (id: string) => registry.get(id);
export const listAdapters = () => [...registry.values()];
[generic, veo, kling, runway].forEach(registerAdapter);
