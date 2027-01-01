'use client';

import { Phone } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Role } from '@/api/types';
import { errorWords, instantLabel } from '@/lib/words';
import { DashboardProvider, useDashboard } from './dashboard';
import { StartButton } from './start-button';

const PAGES = [
  { href: '/schedule', name: 'المواعيد' },
  { href: '/patients', name: 'المرضى' },
  { href: '/follow-up', name: 'المتابعة' },
  { href: '/calls', name: 'المكالمات' },
  { href: '/totals', name: 'الإجمالي' },
  { href: '/settings', name: 'الإعدادات' },
];

const isAt = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

function RolePicker() {
  const { session, setSession, refresh } = useDashboard();
  const [error, setError] = useState<string | null>(null);
  const change = async (role: Role) => {
    setError(null);
    try {
      setSession(await api.setRole(role));
      refresh();
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
    }
  };
  return (
    <div className="flex items-center gap-8">
      <label htmlFor="role" className="text-14 text-ink-3 max-tablet:sr-only">
        بتشوف النسخة كـ
      </label>
      <select
        id="role"
        className="h-touch rounded-field border border-ink-3 bg-sheet px-8 text-14"
        value={session.role}
        onChange={(event) => void change(event.target.value as Role)}
        aria-describedby={error ? 'role-error' : undefined}
      >
        <option value="manager">مدير</option>
        <option value="receptionist">موظف استقبال</option>
      </select>
      {error && (
        <p id="role-error" role="alert" className="text-13 text-alarm">
          {error}
        </p>
      )}
    </div>
  );
}

function Header() {
  const { session } = useDashboard();
  const path = usePathname();
  return (
    <header className="border-b border-line bg-sheet">
      <div className="mx-auto flex max-w-page flex-wrap items-center gap-x-32 px-16 max-desk:pt-8 tablet:px-24 desk:h-header desk:flex-nowrap">
        <p className="min-w-0 flex-1 truncate py-8 font-sign text-21 font-semibold desk:flex-none">
          {session.clinicNameAr}
        </p>
        <nav aria-label="الأقسام" className="order-last w-full desk:order-none desk:h-full desk:w-auto">
          <ul className="flex min-h-touch flex-wrap max-tablet:gap-x-8 tablet:gap-8 desk:h-full desk:flex-nowrap">
            {PAGES.map(({ href, name }) => {
              const here = isAt(path, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={here ? 'page' : undefined}
                    className={`flex min-h-touch items-center border-b-2 px-8 max-tablet:px-4 max-tablet:text-14 desk:h-full desk:px-12 ${
                      here ? 'border-ink font-medium' : 'border-transparent text-ink-2 hover:text-ink'
                    }`}
                  >
                    {name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="ms-auto flex items-center gap-x-8 desk:gap-x-16">
          {/* Not a section of the staff: here you are the patient. */}
          <Link
            href="/patient"
            aria-current={isAt(path, '/patient') ? 'page' : undefined}
            className="flex min-h-touch min-w-touch items-center justify-center gap-8 rounded-field px-8 whitespace-nowrap text-enamel hover:bg-raised aria-[current=page]:bg-enamel-soft"
          >
            <Phone aria-hidden className="size-icon shrink-0" strokeWidth={1.5} />
            <span className="max-tablet:sr-only">كلّم العيادة</span>
          </Link>
          <RolePicker />
        </div>
      </div>
    </header>
  );
}

/** Nothing here is worth seeing before an emergency, whatever page is open. */
function EmergencyBar() {
  const { openEmergencies } = useDashboard();
  const path = usePathname();
  const hidden = path.startsWith('/schedule') || path.startsWith('/follow-up');
  const some = openEmergencies.length > 0;
  return (
    <div role="alert" className={hidden ? 'sr-only' : undefined}>
      {some && (
        <p className="flex flex-wrap items-center justify-center gap-x-16 bg-alarm px-16 text-white">
          <span className="py-8 font-medium">
            {openEmergencies.length === 1
              ? 'احتمال طوارئ، ومحدش كلم المريض لسه.'
              : `احتمال طوارئ عند ${openEmergencies.length} مرضى، ومحدش كلمهم لسه.`}
          </span>
          {!hidden && (
            <Link href="/schedule" className="flex min-h-touch items-center underline underline-offset-4">
              افتح طلبات المكالمة
            </Link>
          )}
        </p>
      )}
    </div>
  );
}

function StaleNote() {
  const { stale } = useDashboard();
  return (
    <div role="status">
      {stale && (
        <p className="border-b border-line bg-raised px-16 py-8 text-center text-14 text-alarm">
          الاتصال مقطوع، واللي قدامك ممكن يكون قديم. بنحاول تاني كل 3 ثواني.
        </p>
      )}
    </div>
  );
}

function CopyNote() {
  const { session } = useDashboard();
  return (
    <footer className="mx-auto max-w-page px-16 pb-24 text-13 text-ink-3 tablet:px-24">
      نسخة تجريبية، كل اللي فيها من تأليفنا. بتتقفل وتتمسح {instantLabel(session.expiresAt)}.
    </footer>
  );
}

export function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-text px-16 py-48">
      <h1 className="text-30">{title}</h1>
      {children}
    </main>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <DashboardProvider
      fallback={(phase) => {
        if (phase === 'loading') {
          return (
            <p role="status" className="px-24 py-20 text-ink-3">
              بنفتح النسخة
            </p>
          );
        }
        if (phase === 'offline') {
          return (
            <Message title="مش عارفين نوصل للسيرفر">
              <p className="mt-8">بنحاول تاني كل 3 ثواني، والصفحة هتفتح لوحدها أول ما يرد.</p>
            </Message>
          );
        }
        return (
          <Message title="مفيش نسخة مفتوحة">
            <p className="mt-8 mb-24">كل نسخة بتعيش 24 ساعة وبعدها بتتمسح. افتح نسخة جديدة وابدأ من الأول.</p>
            <StartButton />
          </Message>
        );
      }}
    >
      <EmergencyBar />
      <StaleNote />
      <Header />
      <main className="mx-auto max-w-page px-16 py-16 tablet:p-24">{children}</main>
      <CopyNote />
    </DashboardProvider>
  );
}
