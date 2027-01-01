'use client';

import { type FormEvent, useState } from 'react';
import { api, ApiError } from '@/api/client';
import type { PatientDetail } from '@/api/types';
import { errorWords, patientStatusWords } from '@/lib/words';
import { useDashboard, useData } from './dashboard';
import { PhoneNumber } from './phone-number';
import { Sheet } from './sheet';

function RecordSummary({ detail }: { detail: PatientDetail }) {
  const openTasks = detail.tasks.filter(({ status }) => status === 'open').length;
  return (
    <span className="block text-14 text-ink-2">
      <span className="block font-medium text-ink [overflow-wrap:anywhere]">{detail.patient.name}</span>
      <span className="block">
        <PhoneNumber value={detail.patient.phone} />، {patientStatusWords[detail.patient.status]}
      </span>
      <span className="block text-13 text-ink-3">
        {detail.upcoming.length} جاية، {detail.earlier.length} سابقة، {detail.calls.length} مكالمة،{' '}
        {detail.notes.length} ملاحظة، {openTasks} مهمة مفتوحة
      </span>
    </span>
  );
}

/** Manager review & merge of two duplicate patient records (FR-PAT-10). */
export function MergeSheet({
  current,
  otherId,
  onClose,
  onMerged,
}: {
  current: PatientDetail;
  otherId: string;
  onClose: () => void;
  onMerged: (keptId: string) => void;
}) {
  const { refresh } = useDashboard();
  const { data: other, error: loadError } = useData(`patient ${otherId}`, (signal) => api.patient(otherId, signal));
  const [keepId, setKeepId] = useState(current.patient.id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !other) return;
    const fromId = keepId === current.patient.id ? other.patient.id : current.patient.id;
    setSaving(true);
    setError(undefined);
    try {
      const merged = await api.mergePatient(keepId, fromId);
      refresh();
      onMerged(merged.id);
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
      setSaving(false);
    }
  };

  return (
    <Sheet title="دمج ملفين" under="اختار الملف اللي يفضل. كل المواعيد والمكالمات والملاحظات والمهام هتتنقل له." busy={saving} onClose={onClose}>
      {!other ? (
        <p role="status" className="text-ink-2">
          {loadError ? 'مش عارفين نفتح الملف التاني دلوقتي.' : 'بنفتح الملف التاني'}
        </p>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-16">
          <fieldset className="flex flex-col gap-12">
            <legend className="mb-4 text-14 text-ink-2">أنهي ملف يفضل؟</legend>
            <div className="grid gap-12 tablet:grid-cols-2">
              {[current, other].map((record, index) => (
                <label
                  key={record.patient.id}
                  className={`flex min-h-touch cursor-pointer items-start gap-8 rounded-field border p-12 ${
                    keepId === record.patient.id ? 'border-ink bg-raised' : 'border-line'
                  }`}
                >
                  <input
                    type="radio"
                    name="keep"
                    data-first={index === 0 || undefined}
                    className="mt-4 size-icon shrink-0 accent-ink"
                    checked={keepId === record.patient.id}
                    onChange={() => setKeepId(record.patient.id)}
                  />
                  <RecordSummary detail={record} />
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-14 text-ink-2">
            الملف التاني هيتمسح بعد النقل. المواعيد الجاية هتاخد اسم ورقم الملف اللي فضل، والسابقة هتفضل زي ما اتحجزت.
          </p>
          {error && (
            <p role="alert" className="text-14 text-alarm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-12">
            <button type="submit" className="button button-main" disabled={saving}>
              {saving ? 'بندمج' : 'ادمج الملفين'}
            </button>
            <button type="button" className="button button-plain" disabled={saving} onClick={onClose}>
              سيبهم زي ما هما
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

/** Manager deletion of a patient record (FR-PAT-11). */
export function DeletePatientSheet({
  detail,
  onClose,
  onDeleted,
}: {
  detail: PatientDetail;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { refresh } = useDashboard();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const blocked = detail.upcoming.length > 0;

  const confirm = async () => {
    if (saving || blocked) return;
    setSaving(true);
    setError(undefined);
    try {
      await api.deletePatient(detail.patient.id);
      refresh();
      onDeleted();
    } catch (reason) {
      setError(errorWords(reason instanceof ApiError ? reason : new ApiError('network')));
      setSaving(false);
    }
  };

  return (
    <Sheet title={`مسح ${detail.patient.name}؟`} busy={saving} onClose={onClose}>
      {blocked ? (
        <div className="flex flex-col gap-16">
          <p>مينفعش تمسح المريض ده عشان عنده مواعيد جاية. الغيها الأول وبعدين امسحه.</p>
          <button type="button" data-first className="button button-plain self-start" onClick={onClose}>
            ارجع لصفحة المريض
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-16">
          <p>
            هيتمسح ملف {detail.patient.name} بمواعيده السابقة وملاحظاته ومهامه، والمكالمات هتفضل في سجل المكالمات من غير
            ربط بالمريض. المسح نهائي ومش هيرجع.
          </p>
          {error && (
            <p role="alert" className="text-14 text-alarm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-12">
            <button type="button" data-first className="button button-plain" disabled={saving} onClick={onClose}>
              سيبه زي ما هو
            </button>
            <button
              type="button"
              className="button bg-alarm text-white hover:opacity-90"
              disabled={saving}
              onClick={() => void confirm()}
            >
              {saving ? 'بنمسح' : 'امسح المريض نهائي'}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
