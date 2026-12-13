import {
  LayoutDashboard, FilePlus2, ScanSearch, Film, Clapperboard, LayoutGrid, Users, Box, AudioLines,
  Wand2, Sparkles, GitCompare, PackageOpen, KeyRound, History, GanttChart, type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** phase ที่จะพัฒนา; undefined = พร้อมใช้งานแล้ว */
  phase?: number;
  /** ต้องเลือกโปรเจกต์ก่อน -> /projects/:id/<suffix> */
  scoped?: string;
  blurb?: string;
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/new', label: 'New Video Project', icon: FilePlus2 },
  { to: '/analyzer', label: 'Video Analyzer', icon: ScanSearch },
  { to: '/frames', scoped: 'frames', label: 'Frame Explorer', icon: Film, blurb: 'แยกเฟรมด้วย FFmpeg และดู Timeline ของเฟรมทั้งหมด' },
  { to: '/scenes', scoped: 'scenes', label: 'Scene Analyzer', icon: Clapperboard, blurb: 'ตรวจจับการตัดต่ออัตโนมัติและแบ่งวิดีโอเป็น Scene' },
  { to: '/storyboard', scoped: 'storyboard', label: 'Storyboard', icon: LayoutGrid, blurb: 'สร้าง Storyboard จากผลวิเคราะห์ Scene' },
  { to: '/characters', scoped: 'characters', label: 'Character Library', icon: Users, blurb: 'ติดตามตัวละครข้าม Scene เพื่อรักษาความต่อเนื่อง' },
  { to: '/objects', scoped: 'objects', label: 'Object Library', icon: Box, blurb: 'ติดตามวัตถุสำคัญที่ปรากฏในหลาย Scene' },
  { to: '/audio', scoped: 'audio', label: 'Audio Analyzer', icon: AudioLines, blurb: 'ถอดเสียงด้วย Whisper พร้อม Timestamp' },
  { to: '/prompts', scoped: 'prompts', label: 'Prompt Generator', icon: Wand2, blurb: 'สร้าง Prompt แยกตาม Scene สำหรับ Veo / Kling / Runway' },
  { to: '/improver', scoped: 'improver', label: 'Prompt Improver', icon: Sparkles, blurb: 'ตรวจและปรับปรุง Prompt พร้อมเทียบก่อน-หลัง' },
  { to: '/timeline', scoped: 'timeline', label: 'Timeline Editor', icon: GanttChart, blurb: 'แกนเวลา Scene / เสียง / ตัวละคร / Prompt' },
  { to: '/checker', scoped: 'checker', label: 'Recreation Checker', icon: GitCompare, blurb: 'เทียบวิดีโอที่สร้างใหม่กับต้นฉบับ' },
  { to: '/export', scoped: 'export', label: 'Export Center', icon: PackageOpen, blurb: 'ส่งออก TXT / JSON / CSV / ZIP' },
  { to: '/settings', label: 'API Settings', icon: KeyRound, blurb: 'ตั้งค่า Provider, โควตา และการควบคุมค่าใช้จ่าย' },
  { to: '/history', label: 'Project History', icon: History },
];
