import { Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Appointment, Doctor } from '@/api/types';
import type { Book, Entry, Placed } from '@/lib/book';
import { attendanceWord, clock } from '@/lib/words';
import { BookFrame } from './book-frame';
import { PhoneNumber } from './phone-number';

/** What a press on a free time and on an appointment does. */
export interface BookActions {
  onBook: (doctor: Doctor, minute: number) => void;
  onOpen: (appointment: Appointment) => void;
}

/** The enamel nameplate. Only for a doctor named as a heading. */
export function Nameplate({ doctor, specialty }: { doctor: Doctor; specialty: string }) {
  return (
    <div className="flex h-full rounded-plate bg-enamel p-4 text-white">
      <div className="w-full min-w-0 rounded-mark border border-white/50 px-12 pt-4 pb-8 text-center">
        <h2 className="text-20 [overflow-wrap:anywhere]">{doctor.nameAr}</h2>
        <p className="text-13">{doctor.active ? specialty : `${specialty}، الحجز متوقف`}</p>
      </div>
    </div>
  );
}

function closedWords(entry: Extract<Entry, { kind: 'closed' }>): string {
  switch (entry.edge) {
    case 'before':
      return `الشغل بيبدأ ${clock(entry.workAt)}`;
    case 'between':
      return `راحة لحد ${clock(entry.workAt)}`;
    case 'after':
      return `الشغل لحد ${clock(entry.workAt)}`;
    case 'all_day':
      return 'مفيش شغل في اليوم ده';
  }
}

// A column, because a button puts its content in the middle of its height. Here it starts at the top,
// beside the time that the entry starts.
const CELL = 'flex h-full flex-col w-full min-w-0 px-12 py-4 text-start';
const PRESS = 'focus-visible:relative focus-visible:z-10 focus-visible:-outline-offset-2';

function AppointmentText({
  appointment,
  start,
  end,
  nowMs,
}: {
  appointment: Appointment;
  start: number;
  end: number;
  nowMs: number | undefined;
}) {
  const came = nowMs === undefined ? null : attendanceWord(appointment, nowMs);
  return (
    <>
      <span className="flex items-center gap-8">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{appointment.patientName}</span>
        {appointment.source === 'ai' && (
          <>
            <Phone aria-hidden className="size-icon shrink-0 text-enamel" strokeWidth={1.5} />
            <span className="sr-only">اتحجز بالتليفون</span>
          </>
        )}
      </span>
      <span className="block text-13 text-ink-3">
        <PhoneNumber value={appointment.patientPhone} />
        {came && <span>، {came}</span>}
        <span className="sr-only">{`، من ${clock(start)} لحد ${clock(end)}`}</span>
      </span>
    </>
  );
}

function EntryCell({
  entry,
  doctor,
  actions,
  selected,
  fresh,
  nowMs,
}: {
  entry: Entry;
  doctor: Doctor;
  actions: BookActions | undefined;
  selected: boolean;
  fresh: boolean;
  nowMs: number | undefined;
}): ReactNode {
  switch (entry.kind) {
    case 'appointment': {
      const { appointment } = entry;
      const text = <AppointmentText appointment={appointment} start={entry.start} end={entry.end} nowMs={nowMs} />;
      if (!actions) return <div className={CELL}>{text}</div>;
      return (
        <button
          type="button"
          onClick={() => actions.onOpen(appointment)}
          className={`${CELL} ${PRESS} ${selected ? 'bg-enamel-soft' : 'hover:bg-raised'} ${fresh ? 'animate-arrive' : ''}`}
        >
          {text}
        </button>
      );
    }
    case 'free':
      if (!actions) return null;
      return (
        <button
          type="button"
          aria-label={`احجز ${clock(entry.start)} مع ${doctor.nameAr}`}
          onClick={() => actions.onBook(doctor, entry.start)}
          className={`${CELL} ${PRESS} group text-14 text-ink-2 hover:bg-raised`}
        >
          <span className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100">
            احجز
          </span>
        </button>
      );
    case 'empty':
      return null;
    case 'closed':
      return <p className={`${CELL} bg-raised text-13 text-ink-3`}>{closedWords(entry)}</p>;
  }
}

function Line({ placed, children }: { placed: Placed; children: ReactNode }) {
  return (
    <li
      style={{ gridRow: `${placed.row + 1} / span ${placed.rows}` }}
      className={`min-w-0 ${placed.row > 0 ? 'border-t border-line-soft' : ''}`}
    >
      {children}
    </li>
  );
}

export function BookView({
  book,
  specialtyOf,
  actions,
  selectedId,
  freshIds,
  nowMs,
}: {
  book: Book;
  specialtyOf: (doctor: Doctor) => string;
  /** Without actions the book can only be read */
  actions?: BookActions;
  selectedId?: string | undefined;
  freshIds?: ReadonlySet<string> | undefined;
  /** Without it nothing is said about who came */
  nowMs?: number;
}) {
  // More doctors than fit side by side: the book scrolls sideways inside its own frame.
  const wide = book.columns.length > 4;
  const count = book.columns.length;
  const grid = {
    gridTemplateColumns: `var(--spacing-times) repeat(${count}, minmax(${wide ? 'var(--spacing-column)' : '0'}, 1fr))`,
    minWidth: wide ? `calc(var(--spacing-times) + ${count} * var(--spacing-column))` : undefined,
  };
  return (
    <BookFrame
      wide={wide}
      names={
        <div className="grid py-12" style={grid}>
          <span className="sticky start-0 z-10 bg-sheet" />
          {book.columns.map(({ doctor }) => (
            <div key={doctor.id} className="min-w-0 px-8">
              <Nameplate doctor={doctor} specialty={specialtyOf(doctor)} />
            </div>
          ))}
        </div>
      }
    >
      <div
        className="grid"
        // A line grows only when a long name needs it.
        style={{ ...grid, gridTemplateRows: `repeat(${book.lines.length}, minmax(var(--spacing-line), auto))` }}
      >
        <ol
          aria-label="الساعات"
          className="sticky start-0 z-20 grid grid-rows-subgrid border-e border-line-soft bg-sheet"
          style={{ gridColumn: 1, gridRow: '1 / -1' }}
        >
          {book.lines.map((line, index) => (
            <li
              key={line}
              id={actions && `t-${line}`}
              aria-current={index === book.nowLine ? 'time' : undefined}
              className={`py-4 ps-8 text-13 whitespace-nowrap ${index > 0 ? 'border-t border-line-soft' : ''} ${
                index === book.nowLine ? 'font-semibold text-ink' : 'text-ink-3'
              }`}
            >
              <span className="block">{clock(line)}</span>
              {index === book.nowLine && (
                <span className="inline-block rounded-mark bg-ink px-4 font-medium text-white">دلوقتي</span>
              )}
            </li>
          ))}
        </ol>
        {book.columns.map(({ doctor, entries }, column) => (
          <ol
            key={doctor.id}
            aria-label={`مواعيد ${doctor.nameAr}`}
            className={`grid min-w-0 grid-rows-subgrid ${column > 0 ? 'border-s border-line-soft' : ''}`}
            style={{ gridColumn: column + 2, gridRow: '1 / -1' }}
          >
            {entries.map((placed) => {
              const { entry } = placed;
              const id = entry.kind === 'appointment' ? entry.appointment.id : undefined;
              return (
                <Line key={id ?? `${entry.kind}-${entry.start}`} placed={placed}>
                  <EntryCell
                    entry={entry}
                    doctor={doctor}
                    actions={actions}
                    selected={!!id && id === selectedId}
                    fresh={!!id && !!freshIds?.has(id)}
                    nowMs={nowMs}
                  />
                </Line>
              );
            })}
          </ol>
        ))}
      </div>
    </BookFrame>
  );
}

/** Loading: the empty lines of the book. */
export function EmptyLines({ label }: { label: string }) {
  return (
    <div role="status" className="box overflow-clip">
      <span className="sr-only">{label}</span>
      {Array.from({ length: 10 }, (_, line) => (
        <div key={line} className={`h-line ${line > 0 ? 'border-t border-line-soft' : ''}`} />
      ))}
    </div>
  );
}
