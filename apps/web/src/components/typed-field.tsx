'use client';

import { CalendarDays } from 'lucide-react';
import { type ComponentProps, useRef, useState } from 'react';
import { isDate } from '@/lib/time';
import { dateFormat, type Format, timeFormat, typedText } from '@/lib/typed';

type Input = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'className'> & {
  value: string;
  onChange: (value: string) => void;
};

/** While someone types, the field shows their own text. After that it shows the value the usual way. */
function TypedInput({ format, value, onChange, className, ...input }: Input & { format: Format; className: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const meaning = (text: string) => format.read(text) ?? text;
  return (
    <input
      {...input}
      type="text"
      autoComplete="off"
      maxLength={20}
      className={className}
      value={typed !== null && meaning(typed) === value ? typed : format.write(value)}
      onChange={(event) => {
        const text = typedText(event.target);
        setTyped(text);
        onChange(meaning(text));
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/** `value` is `HH:MM`, or what was typed when it is not a time. */
export const TimeField = (input: Input) => <TypedInput {...input} format={timeFormat} className="field" />;

/** Opens the browser's own calendar. */
export function CalendarButton({
  value,
  min,
  max,
  disabled,
  className,
  onPick,
}: {
  value: string;
  min?: string | undefined;
  max?: string | undefined;
  disabled?: boolean | undefined;
  className: string;
  onPick: (date: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="relative block">
      <button
        type="button"
        aria-label="اختار يوم من النتيجة"
        className={`grid size-touch place-items-center rounded-field text-ink-2 ${className}`}
        disabled={disabled}
        onClick={() => input.current?.showPicker()}
      >
        <CalendarDays aria-hidden className="size-icon" strokeWidth={1.5} />
      </button>
      <input
        ref={input}
        type="date"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-0"
        value={isDate(value) ? value : ''}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(event) => isDate(event.target.value) && onPick(event.target.value)}
      />
    </span>
  );
}

/** `value` is `YYYY-MM-DD`, or what was typed when it is not a date. */
export function DateField({ min, max, ...input }: Omit<Input, 'min' | 'max'> & { min?: string; max?: string }) {
  return (
    <span className="relative block">
      <TypedInput {...input} format={dateFormat} className="field pe-48" />
      <span className="absolute inset-y-0 end-0">
        <CalendarButton
          value={input.value}
          min={min}
          max={max}
          disabled={input.disabled}
          className="hover:bg-raised"
          onPick={input.onChange}
        />
      </span>
    </span>
  );
}
