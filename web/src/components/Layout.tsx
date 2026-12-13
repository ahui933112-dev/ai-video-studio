import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Menu, X, Clapperboard, LogOut } from 'lucide-react';
import { useAuth } from '../auth';
import { NAV } from '../nav';

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <div className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-accent to-electric"><Clapperboard className="size-5 text-white" /></div>
      <div className="leading-tight">
        <div className="text-sm font-semibold">AI Video</div>
        <div className="text-[11px] text-muted">Recreation Studio</div>
      </div>
    </div>
  );
}

function AccountBar() {
  const { authRequired, user, logout } = useAuth();
  if (!authRequired || !user) return null;
  return (
    <div className="flex items-center gap-2 border-t border-line p-2">
      <div className="min-w-0 flex-1 truncate px-2 text-xs text-muted" title={user.email}>{user.email}</div>
      <button onClick={logout} aria-label="ออกจากระบบ" className="grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-panel2 hover:text-white"><LogOut className="size-[18px]" /></button>
    </div>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="เมนูหลัก">
      <ul className="space-y-0.5">
        {NAV.map(({ to, label, icon: Icon, phase }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={to === '/'}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition ${
                  isActive ? 'bg-accent/15 text-white ring-1 ring-accent/40' : 'text-muted hover:bg-panel2 hover:text-white'
                }`
              }
            >
              <Icon className="size-[18px] shrink-0" />
              <span className="flex-1 truncate">{label}</span>
              {phase && <span className="rounded-md bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">P{phase}</span>}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  return (
    <div className="flex h-full">
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-line bg-panel/60 pt-5">
        <Brand />
        <NavList />
        <AccountBar />
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="เมนู">
          <div className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} />
          <aside className="fade-up absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-panel pt-5">
            <button aria-label="ปิดเมนู" onClick={() => setOpen(false)} className="absolute right-2 top-2 grid size-11 place-items-center rounded-xl text-muted hover:text-white"><X className="size-5" /></button>
            <Brand />
            <NavList onNavigate={() => setOpen(false)} />
            <AccountBar />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-panel/60 px-3 lg:hidden pt-[env(safe-area-inset-top)]">
          <button aria-label="เปิดเมนู" onClick={() => setOpen(true)} className="grid size-11 place-items-center rounded-xl text-slate-200 hover:bg-panel2"><Menu className="size-5" /></button>
          <Brand />
        </div>
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
