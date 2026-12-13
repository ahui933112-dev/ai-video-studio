import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, Loader2, type LucideIcon } from 'lucide-react';

const cx = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  variant = 'secondary', loading, className, children, disabled, ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-gradient-to-r from-accent to-electric text-white hover:brightness-110 shadow-lg shadow-accent/20',
    secondary: 'bg-panel2 border border-line text-slate-200 hover:border-accent/60',
    ghost: 'text-muted hover:text-white hover:bg-panel2',
    danger: 'bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20',
  };
  return (
    <button
      {...p}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 min-h-11 text-sm font-medium transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        'disabled:opacity-50 disabled:cursor-not-allowed', styles[variant], className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('rounded-2xl border border-line bg-panel p-4 sm:p-5', className)}>{children}</section>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </header>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-panel2', className)} aria-hidden />;
}

export function EmptyState({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center rounded-2xl border border-dashed border-line px-6 py-12">
      <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-panel2 text-accent"><Icon className="size-7" /></div>
      <h3 className="font-medium">{title}</h3>
      {text && <p className="mt-1 max-w-sm text-sm text-muted">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center text-center rounded-2xl border border-red-500/30 bg-red-500/5 px-6 py-10">
      <AlertTriangle className="mb-3 size-8 text-red-400" />
      <p className="text-sm text-red-200">{message}</p>
      {onRetry && <Button className="mt-4" onClick={onRetry}>ลองใหม่</Button>}
    </div>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'accent'; children: ReactNode }) {
  const t = {
    neutral: 'bg-panel2 text-muted border-line',
    ok: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    warn: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
    bad: 'bg-red-500/10 text-red-300 border-red-500/30',
    accent: 'bg-accent/10 text-violet-300 border-accent/30',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs', t)}>{children}</span>;
}

export function ProgressBar({ value, indeterminate }: { value: number; indeterminate?: boolean }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-panel2" role="progressbar" aria-valuenow={indeterminate ? undefined : Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={cx('h-full rounded-full bg-gradient-to-r from-accent to-electric transition-[width]', indeterminate && 'w-1/3 animate-pulse')}
        style={indeterminate ? undefined : { width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export function ConfirmDialog({
  open, title, text, confirmLabel = 'ยืนยัน', danger, busy, onConfirm, onCancel,
}: { open: boolean; title: string; text: string; confirmLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', k);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => window.removeEventListener('keydown', k);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end sm:place-items-center bg-black/70 p-0 sm:p-4" onClick={onCancel}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="fade-up w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-line bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted">{text}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={onCancel} disabled={busy}>ยกเลิก</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl bg-panel2/60 px-3.5 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-0.5 break-words text-base font-medium">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted">{hint}</div>}
    </div>
  );
}
