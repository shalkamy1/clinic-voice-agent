'use client';

import { api } from '@/api/client';
import { attendanceWords, reasonWords } from '@/lib/words';
import { useData } from './dashboard';

function Table({ caption, head, rows }: { caption: string; head: string; rows: [string, number][] }) {
  return (
    <table className="box w-full border-separate border-spacing-0">
      <caption className="pb-8 text-start font-sign text-21 font-semibold">{caption}</caption>
      <thead className="text-13 text-ink-3">
        <tr>
          <th scope="col" className="px-16 py-8 text-start font-normal">
            {head}
          </th>
          <th scope="col" className="px-16 py-8 text-end font-normal">
            العدد
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <th scope="row" className="border-t border-line-soft px-16 py-12 text-start font-normal">
              {name}
            </th>
            <td className="border-t border-line-soft px-16 py-12 text-end font-medium">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TotalsPage() {
  const { data, error } = useData('stats', api.stats);
  return (
    <div className="max-w-text">
      <h1 className="mb-20 text-30">الإجمالي</h1>
      {!data ? (
        <p role="status" className="text-ink-2">
          {error ? 'مش عارفين نجيب الإجمالي. بنحاول تاني كل 3 ثواني.' : 'بنحسب الإجمالي'}
        </p>
      ) : (
        <div className="flex flex-col gap-32">
          <Table
            caption="من أول ما النسخة اتفتحت"
            head="النوع"
            rows={[
              ['مكالمات', data.calls],
              ['مواعيد حجزها موظف الاستقبال الآلي', data.bookings],
              ['طلبات مكالمة من حد في العيادة', data.handovers],
            ]}
          />
          {data.handoverReasons.length > 0 ? (
            <Table
              caption="ليه المكالمة راحت لحد من العيادة"
              head="السبب"
              rows={data.handoverReasons.map(({ reason, count }) => [reasonWords[reason], count])}
            />
          ) : (
            <p className="text-ink-2">
              مفيش مكالمة راحت لحد من العيادة لسه. لما ده يحصل، الأسباب هتظهر هنا بالأكتر.
            </p>
          )}
          <div>
            <Table
              caption="الحضور لحد دلوقتي"
              head="المواعيد اللي وقتها جه"
              rows={[
                [attendanceWords.attended, data.attendance.attended],
                [attendanceWords.missed, data.attendance.missed],
                [attendanceWords.none, data.attendance.notMarked],
              ]}
            />
            <p className="mt-8 text-13 text-ink-3">المواعيد التجريبية محسوبة هنا.</p>
          </div>
        </div>
      )}
    </div>
  );
}
