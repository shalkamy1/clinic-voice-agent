'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/api/client';
import type { FollowUpCallback, Task } from '@/api/types';
import { dueWords } from '@/lib/words';
import { CallbackRow, Emergencies } from './callbacks';
import { useData, useDashboard } from './dashboard';
import { ClosedTask, CloseTask, wordsOf } from './follow-up';
import { PhoneNumber } from './phone-number';

const isUrgent = (callback: FollowUpCallback) => callback.reason === 'emergency' && callback.status !== 'done';

function TaskItem({ task, onEnd }: { task: Task; onEnd: () => void }) {
  const { now } = useDashboard();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-16 gap-y-8 border-line-soft p-16 not-first:border-t">
      <div className="min-w-0 flex-1 basis-1/2">
        <p className="flex flex-wrap items-center gap-x-12 gap-y-4">
          <Link href={`/patients/${task.patientId}`} className="link font-medium [overflow-wrap:anywhere]">
            {task.patientName}
          </Link>
          <a href={`tel:${task.patientPhone}`} className="text-14 text-ink-2 hover:text-ink">
            <PhoneNumber value={task.patientPhone} />
          </a>
        </p>
        <p dir="auto" className="text-start text-14 text-ink-2 [overflow-wrap:anywhere]">
          {wordsOf(task)}
        </p>
        <p className={`text-13 ${task.dueOn < now.date ? 'font-medium text-ink' : 'text-ink-3'}`}>
          {dueWords(task.dueOn, now.date)}
        </p>
      </div>
      <button type="button" className="button button-plain" onClick={onEnd}>
        اقفل المهمة
      </button>
    </li>
  );
}

function Group({
  id,
  title,
  callbacks = [],
  tasks = [],
  onEnd,
}: {
  id: string;
  title: string;
  callbacks?: FollowUpCallback[];
  tasks?: Task[];
  onEnd: (task: Task) => void;
}) {
  if (callbacks.length === 0 && tasks.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-12 text-21">
        {title}
      </h2>
      <ul className="box overflow-clip">
        {callbacks.map((callback) => (
          <CallbackRow key={callback.id} callback={callback} linkPatient />
        ))}
        {tasks.map((task) => (
          <TaskItem key={task.id} task={task} onEnd={() => onEnd(task)} />
        ))}
      </ul>
    </section>
  );
}

/** Unified follow-up view: emergencies first, then overdue, then today, then later (FR-FUP-4). */
export function FollowUpPage() {
  const { now } = useDashboard();
  const { data, error } = useData('follow-up', api.followUp);
  const [closing, setClosing] = useState<Task | null>(null);

  const urgent = data?.callbacks.filter(isUrgent) ?? [];
  const openCallbacks = data?.callbacks.filter((callback) => !isUrgent(callback) && callback.status !== 'done') ?? [];
  const doneCallbacks = data?.callbacks.filter((callback) => callback.status === 'done') ?? [];

  const openTasks = data?.tasks.filter(({ status }) => status === 'open') ?? [];
  const doneTasks = data?.tasks.filter(({ status }) => status === 'done') ?? [];
  const overdue = openTasks.filter(({ dueOn }) => dueOn < now.date);
  const todayTasks = openTasks.filter(({ dueOn }) => dueOn === now.date);
  const later = openTasks.filter(({ dueOn }) => dueOn > now.date);

  const nothingOpen =
    data !== undefined &&
    urgent.length === 0 &&
    openCallbacks.length === 0 &&
    overdue.length === 0 &&
    todayTasks.length === 0 &&
    later.length === 0;
  const doneCount = doneCallbacks.length + doneTasks.length;

  return (
    <div className="flex max-w-text flex-col gap-24">
      <h1 className="text-30">المتابعة</h1>

      <Emergencies callbacks={data?.callbacks} linkPatient />

      {!data ? (
        <p role="status" className="box p-16 text-ink-2">
          {error ? 'مش عارفين نجيب المتابعة. بنحاول تاني كل 3 ثواني.' : 'بنجيب المتابعة'}
        </p>
      ) : nothingOpen ? (
        <p className="box p-16 text-ink-2">
          مفيش حاجة محتاجة متابعة دلوقتي. لما متصل يطلب مكالمة أو مريض يغيب عن ميعاده، هيظهر هنا.
        </p>
      ) : (
        <>
          <Group id="overdue" title="متأخرة" tasks={overdue} onEnd={setClosing} />
          <Group id="today" title="النهارده" callbacks={openCallbacks} tasks={todayTasks} onEnd={setClosing} />
          <Group id="later" title="بعدين" tasks={later} onEnd={setClosing} />
        </>
      )}

      {doneCount > 0 && (
        <details className="box overflow-clip">
          <summary className="min-h-touch px-16 py-12 text-14 text-ink-2">خلصوا ({doneCount})</summary>
          <ul>
            {doneCallbacks.map((callback) => (
              <CallbackRow key={callback.id} callback={callback} linkPatient />
            ))}
            {doneTasks.map((task) => (
              <ClosedTask key={task.id} task={task} />
            ))}
          </ul>
        </details>
      )}

      {closing && <CloseTask task={closing} onClose={() => setClosing(null)} />}
    </div>
  );
}
