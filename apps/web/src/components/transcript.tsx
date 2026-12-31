import type { CallDetail } from '@/api/types';
import { timeOf } from '@/lib/time';
import { clock } from '@/lib/words';

/** What was said, with the time of each line. */
export function Transcript({ call, transcript, caller }: { call: Pick<CallDetail['call'], 'state'>; transcript: CallDetail['transcript']; caller: string }) {
  if (transcript.length === 0) {
    return (
      <p className="text-ink-2">
        {call.state === 'in_progress'
          ? 'المكالمة لسه شغالة. الكلام هيظهر هنا أول ما تخلص.'
          : 'مفيش كلام محفوظ للمكالمة دي.'}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-16">
      {transcript.map((line, index) => (
        <li key={index}>
          <p className="flex justify-between gap-8 text-13 text-ink-3">
            <span className="font-medium text-ink-2">{line.speaker === 'caller' ? caller : 'موظف الاستقبال الآلي'}</span>
            {clock(timeOf(line.at))}
          </p>
          <p dir="auto" className="[overflow-wrap:anywhere] whitespace-pre-wrap">
            {line.text}
          </p>
        </li>
      ))}
    </ol>
  );
}
