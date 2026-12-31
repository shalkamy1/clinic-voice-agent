'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Account } from '@/api/types';
import { callOutcome, errorWords, instantLabel } from '@/lib/words';
import { useData } from './dashboard';
import { FormField, focusFirstError } from './form-field';
import { PhoneNumber } from './phone-number';
import { Sheet } from './sheet';
import { Transcript } from './transcript';

type Errors = Partial<Record<'name' | 'phone' | 'password' | 'form', string>>;

function AccountForm({ isNew, onDone, onClose }: { isNew: boolean; onDone: (account: Account | null) => void; onClose: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  // After the fields know that they are wrong, also when the answer came later from the API.
  useEffect(() => focusFirstError(form.current), [errors]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong: Errors = {
      ...(!isNew || name.trim().length >= 2 ? {} : { name: 'اكتب اسمك، حرفين على الأقل.' }),
      ...(phone.trim() ? {} : { phone: 'اكتب رقم الموبايل.' }),
      ...([...password].length >= (isNew ? 8 : 1)
        ? {}
        : { password: isNew ? 'الباسورد لازم يكون 8 حروف أو أرقام على الأقل.' : 'اكتب الباسورد.' }),
    };
    if (Object.keys(wrong).length > 0) return setErrors(wrong);
    setErrors({});
    setBusy(true);
    try {
      const { account } = await (isNew
        ? api.register({ name: name.trim(), phone, password })
        : api.logIn({ phone, password }));
      onDone(account);
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('network');
      setBusy(false);
      const words = errorWords(error);
      setErrors(error.code === 'invalid_phone' || error.code === 'account_exists' ? { phone: words } : { form: words });
    }
  };

  return (
    <Sheet title={isNew ? 'حساب جديد' : 'تسجيل الدخول'} busy={busy} onClose={onClose}>
      <form ref={form} noValidate onSubmit={(event) => void send(event)} className="flex flex-col gap-16">
        {isNew && (
          <FormField id="account-name" label="اسمك" error={errors.name}>
            {(field) => (
              <input {...field} data-first className="field" autoComplete="off" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            )}
          </FormField>
        )}
        <FormField id="account-phone" label="رقم الموبايل" error={errors.phone}>
          {(field) => (
            <input
              {...field}
              data-first={isNew ? undefined : ''}
              type="tel"
              dir="ltr"
              className="field text-end"
              autoComplete="username"
              maxLength={30}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="account-password"
          label="الباسورد"
          error={errors.password}
          hint={isNew ? 'ألّف اسم ورقم وباسورد للتجربة، ومتكتبش باسورد بتستخدمه في مكان تاني.' : undefined}
        >
          {(field) => (
            <input
              {...field}
              type="password"
              dir="ltr"
              className="field text-end"
              autoComplete={isNew ? 'new-password' : 'current-password'}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </FormField>
        {errors.form && (
          <p role="alert" className="text-14 text-alarm">
            {errors.form}
          </p>
        )}
        <button className="button button-main self-start" disabled={busy}>
          {isNew ? 'اعمل الحساب' : 'ادخل'}
        </button>
      </form>
    </Sheet>
  );
}

export function History({ account }: { account: Account }) {
  const { data, error } = useData(`history ${account.id}`, async (signal) => (await api.accountCalls(signal)).calls);
  return (
    <section aria-labelledby="history" className="mt-32">
      <h2 id="history" className="mb-12 text-21">
        محادثاتك
      </h2>
      {!data ? (
        <p role="status" className="text-ink-2">
          {error ? 'مش عارفين نجيب محادثاتك. بنحاول تاني كل 3 ثواني.' : 'بنجيب محادثاتك'}
        </p>
      ) : data.length === 0 ? (
        <p className="text-ink-2">لسه مفيش محادثات محفوظة. اللي هتعمله من دلوقتي هيظهر هنا.</p>
      ) : (
        <ul className="box overflow-clip">
          {data.map((call) => (
            <li key={call.id} className="border-line-soft not-first:border-t">
              <Link
                href={`/patient/history/${call.id}`}
                className="flex min-h-line flex-wrap items-center justify-between gap-x-16 px-16 py-12 hover:bg-raised focus-visible:-outline-offset-2"
              >
                <span>{instantLabel(call.startedAt)}</span>
                <span className="font-medium">{callOutcome(call)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Who is calling: a guest or a patient with an account, and what was kept for them. */
export function useAccount() {
  const loaded = useData('account', api.account);
  const [changed, setChanged] = useState<{ account: Account | null } | null>(null);
  const known = changed ?? loaded.data;
  return { account: known?.account ?? null, isKnown: !!known, become: (account: Account | null) => setChanged({ account }) };
}

export function AccountRow({ account, become, locked }: { account: Account | null; become: (account: Account | null) => void; locked: boolean }) {
  const [form, setForm] = useState<'login' | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logOut = async () => {
    setError(null);
    try {
      become((await api.logOut()).account);
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
    }
  };
  return (
    <div className="mb-20 border-y border-line py-8">
      <div className="flex min-h-touch flex-wrap items-center justify-between gap-x-24">
        <p className="min-w-0 [overflow-wrap:anywhere]">
          {account ? (
            <>
              داخل باسم <span className="font-medium">{account.name}</span>، <PhoneNumber value={account.phone} />
            </>
          ) : (
            'إنت داخل كضيف، ومحادثاتك مش بتتحفظ ليك.'
          )}
        </p>
        {!locked && (
          <p className="flex gap-x-20">
            {account ? (
              <button type="button" className="link" onClick={() => void logOut()}>
                اخرج
              </button>
            ) : (
              <>
                <button type="button" className="link" onClick={() => setForm('login')}>
                  سجّل دخول
                </button>
                <button type="button" className="link" onClick={() => setForm('new')}>
                  اعمل حساب
                </button>
              </>
            )}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-14 text-alarm">
          {error}
        </p>
      )}
      {form && (
        <AccountForm
          isNew={form === 'new'}
          onClose={() => setForm(null)}
          onDone={(next) => {
            setForm(null);
            become(next);
          }}
        />
      )}
    </div>
  );
}

export function HistoryPage({ id }: { id: string }) {
  const { data, error } = useData(`history call ${id}`, (signal) => api.accountCall(id, signal));
  return (
    <article className="max-w-text">
      <Link href="/patient" className="link">
        ارجع لمحادثاتك
      </Link>
      <h1 className="text-30">{data ? `محادثة ${instantLabel(data.call.startedAt)}` : 'محادثة قديمة'}</h1>
      {data ? (
        <>
          <p className="mb-20 text-ink-2">{callOutcome(data.call)}</p>
          <Transcript call={data.call} transcript={data.transcript} caller="إنت" />
        </>
      ) : (
        <p role="status" className="mt-12">
          {!error
            ? 'بنفتح المحادثة'
            : error.code === 'not_logged_in'
              ? 'سجّل دخول الأول عشان تشوف محادثاتك.'
              : error.code === 'not_found' || error.code === 'validation_failed'
                ? 'المحادثة دي مش موجودة في حسابك.'
                : 'مش عارفين نفتح المحادثة. بنحاول تاني كل 3 ثواني.'}
        </p>
      )}
    </article>
  );
}
