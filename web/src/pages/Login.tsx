import { useState, type FormEvent } from 'react';
import { Clapperboard, Eye, EyeOff } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Button } from '../components/ui';

export default function Login() {
  const { registrationOpen } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const reg = mode === 'register';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await (reg ? api.register(email, password) : api.login(email, password));
      window.location.assign('/');   // โหลดใหม่ให้ทุกหน้าเริ่มจากข้อมูลของบัญชีนี้
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }

  const input = 'mt-1.5 block w-full min-h-11 rounded-xl border border-line bg-panel2 px-3 text-base text-white placeholder:text-muted/70 focus-visible:outline-2 focus-visible:outline-accent';
  return (
    <div className="grid min-h-full place-items-center px-4 py-10">
      <div className="fade-up w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-accent to-electric"><Clapperboard className="size-6 text-white" /></div>
          <div className="leading-tight"><div className="font-semibold">AI Video Recreation Studio</div><div className="text-xs text-muted">ข้อมูลและ API key ของแต่ละบัญชีแยกกัน</div></div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-panel p-5" aria-labelledby="auth-title">
          <h1 id="auth-title" className="text-lg font-semibold">{reg ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ'}</h1>
          <label className="block text-sm">อีเมล
            <input className={input} type="email" name="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="block text-sm">รหัสผ่าน
            <div className="relative">
              <input className={input + ' pr-12'} type={show ? 'text' : 'password'} name="password" autoComplete={reg ? 'new-password' : 'current-password'} required minLength={reg ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={reg ? 'pw-hint' : undefined} />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} className="absolute right-1 top-1.5 grid size-11 place-items-center rounded-xl text-muted hover:text-white">
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {reg && <span id="pw-hint" className="mt-1 block text-xs text-muted">อย่างน้อย 8 ตัวอักษร และต้องไม่เหมือนอีเมล</span>}
          </label>
          {err && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
          <Button type="submit" variant="primary" loading={busy} className="w-full">{reg ? 'สมัครและเข้าใช้งาน' : 'เข้าสู่ระบบ'}</Button>
        </form>
        {registrationOpen ? (
          <p className="mt-4 text-center text-sm text-muted">
            {reg ? 'มีบัญชีอยู่แล้ว?' : 'ยังไม่มีบัญชี?'}{' '}
            <button type="button" className="min-h-11 px-1 text-accent underline-offset-2 hover:underline" onClick={() => { setMode(reg ? 'login' : 'register'); setErr(null); }}>
              {reg ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก'}
            </button>
          </p>
        ) : <p className="mt-4 text-center text-sm text-muted">ระบบปิดรับสมัครสมาชิกใหม่ ติดต่อผู้ดูแลเพื่อขอบัญชี</p>}
      </div>
    </div>
  );
}
