import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Button, Card, PageHeader } from '../components/ui';

export default function NewProject() {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('กรุณาตั้งชื่อโปรเจกต์');
    setBusy(true); setError(null);
    try {
      const p = await api.createProject(name.trim(), desc.trim() || undefined);
      localStorage.setItem('lastProject', p.id);
      nav(`/projects/${p.id}/analyzer`);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  const field = 'w-full rounded-xl border border-line bg-panel2 px-3.5 min-h-11 text-sm outline-none focus:border-accent placeholder:text-muted/60';
  return (
    <div className="fade-up mx-auto max-w-xl">
      <PageHeader title="โปรเจกต์วิดีโอใหม่" subtitle="ตั้งชื่อโปรเจกต์ แล้วไปอัปโหลดวิดีโอต้นฉบับในขั้นถัดไป" />
      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted">ชื่อโปรเจกต์</span>
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus placeholder="เช่น โฆษณากาแฟ 15 วินาที" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted">บันทึกช่วยจำ (ไม่บังคับ)</span>
            <textarea className={field + ' py-2.5 min-h-24'} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={2000} />
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-auto">สร้างและไปอัปโหลดวิดีโอ</Button>
        </form>
      </Card>
    </div>
  );
}
