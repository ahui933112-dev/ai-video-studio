export const SCENE_FIELDS = [
  { key: 'description', label: 'คำอธิบาย Scene' },
  { key: 'characters', label: 'ตัวละคร' },
  { key: 'objects', label: 'วัตถุ' },
  { key: 'characterActions', label: 'การกระทำของตัวละคร' },
  { key: 'cameraAngle', label: 'มุมกล้อง' },
  { key: 'cameraMovement', label: 'การเคลื่อนไหวกล้อง' },
  { key: 'lighting', label: 'แสง' },
  { key: 'colorGrading', label: 'โทนสี / Color Grading' },
  { key: 'background', label: 'พื้นหลัง' },
  { key: 'environment', label: 'สภาพแวดล้อม' },
  { key: 'visualStyle', label: 'สไตล์ภาพ' },
  { key: 'audio', label: 'เสียง (เพลง/เอฟเฟกต์/บรรยากาศ)' },
  { key: 'dialogue', label: 'บทสนทนา' },
] as const;
export type SceneFieldKey = (typeof SCENE_FIELDS)[number]['key'];
export const TRANSITIONS = ['start', 'cut', 'fade', 'dissolve', 'wipe', 'match cut', 'other'];
