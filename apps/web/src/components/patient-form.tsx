'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { Patient } from '@/api/types';
import { errorWords } from '@/lib/words';
import { useDashboard } from './dashboard';
import { FormField, focusFirstError } from './form-field';
import { Sheet } from './sheet';

/** Adds a patient, or corrects the name and number of one. */
export function PatientForm({ old, onSaved, onClose }: { old?: Patient; onSaved: (patient: Patient) => void; onClose: () => void }) {
  const { refresh } = useDashboard();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(old?.name ?? '');
  const [phone, setPhone] = useState(old?.phone ?? '');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});
  const [twin, setTwin] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // After the fields know that they are wrong, also when the answer came later from the API.
  useEffect(() => focusFirstError(form.current), [errors]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const wrong = {
      ...(name.trim().length >= 2 ? {} : { name: 'اكتب اسم المريض، حرفين على الأقل.' }),
      ...(phone.trim() ? {} : { phone: 'اكتب رقم موبايل المريض.' }),
    };
    setErrors(wrong);
    setTwin(null);
    if (Object.keys(wrong).length > 0) return;
    const body = { name: name.trim(), phone };
    if (old && body.name === old.name && phone === old.phone) return onClose();
    setSaving(true);
    try {
      const saved = await (old ? api.changePatient(old.id, body) : api.addPatient(body));
      refresh();
      onSaved(saved);
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('network');
      setSaving(false);
      setErrors(error.code === 'invalid_phone' ? { phone: errorWords(error) } : { form: errorWords(error) });
      setTwin(error.code === 'patient_exists' ? (error.details.patientId ?? null) : null);
    }
  };

  return (
    <Sheet title={old ? 'تعديل الاسم والرقم' : 'مريض جديد'} busy={saving} onClose={onClose}>
      <form ref={form} noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-16">
        <FormField id="patient-name" label="اسم المريض" error={errors.name}>
          {(field) => (
            <input {...field} data-first className="field" autoComplete="off" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          )}
        </FormField>
        <FormField
          id="patient-phone"
          label="رقم الموبايل"
          error={errors.phone}
          hint={
            old
              ? 'المواعيد الجاية هتاخد التعديل. القديمة بتفضل بالاسم والرقم اللي اتحجزت بيهم.'
              : 'اكتب اسم ورقم من خيالك، دي نسخة تجريبية.'
          }
        >
          {(field) => (
            <input
              {...field}
              type="tel"
              dir="ltr"
              className="field text-end"
              autoComplete="off"
              maxLength={30}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          )}
        </FormField>
        {errors.form && (
          <div role="alert" className="text-14 text-alarm">
            {errors.form}
            {twin && (
              <p>
                <Link href={`/patients/${twin}`} className="link" onClick={onClose}>
                  افتح صفحته
                </Link>
              </p>
            )}
          </div>
        )}
        <button className="button button-main self-start" disabled={saving}>
          {saving ? 'بنحفظ' : old ? 'احفظ التعديل' : 'ضيف المريض'}
        </button>
      </form>
    </Sheet>
  );
}
