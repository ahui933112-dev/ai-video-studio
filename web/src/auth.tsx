import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type AuthState } from './api';

type Ctx = AuthState & { loading: boolean; error: string | null; logout: () => Promise<void> };
const AuthCtx = createContext<Ctx>({ authRequired: false, registrationOpen: false, user: null, loading: true, error: null, logout: async () => {} });
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<AuthState>({ authRequired: false, registrationOpen: false, user: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.me().then((s) => { setSt(s); setError(null); }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  // เซสชันหมดอายุ/ถูกเตะออกระหว่างใช้งาน -> กลับไปหน้าเข้าสู่ระบบ
  useEffect(() => {
    const h = () => setSt((s) => (s.authRequired ? { ...s, user: null } : s));
    window.addEventListener('auth-required', h);
    return () => window.removeEventListener('auth-required', h);
  }, []);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* ออกจากหน้าอยู่แล้ว */ }
    window.location.assign('/');   // โหลดใหม่ทั้งหน้า ล้างข้อมูลในหน่วยความจำของผู้ใช้เดิม
  }, []);

  return <AuthCtx.Provider value={{ ...st, loading, error, logout }}>{children}</AuthCtx.Provider>;
}
