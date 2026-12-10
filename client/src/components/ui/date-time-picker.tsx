import { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface DateTimePickerProps {
  value: number | null;
  onChange: (timestampMs: number) => void;
  placeholder?: string;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function formatEnglishDateTime(ts: number): string {
  const d = new Date(ts);
  const mon = MONTHS[d.getMonth()].slice(0, 3);
  const day = String(d.getDate()).padStart(2, '0');
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day}, ${year} · ${hh}:${mm}`;
}

export function DateTimePicker({
  value,
  onChange,
  placeholder = 'Select date & time',
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);

  const initialDate = useMemo(() => (value ? new Date(value) : new Date()), [value]);
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());

  useEffect(() => {
    if (value) {
      const d = new Date(value);
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth());
    }
  }, [value]);

  const selectedDate = value ? new Date(value) : null;
  const selectedHour = selectedDate
    ? String(selectedDate.getHours()).padStart(2, '0')
    : '00';
  const selectedMinute = selectedDate
    ? String(selectedDate.getMinutes()).padStart(2, '0')
    : '00';

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const handleSelectDay = (day: number) => {
    const base = selectedDate ? new Date(selectedDate.getTime()) : new Date();
    base.setFullYear(viewYear, viewMonth, day);
    if (!selectedDate) {
      base.setMinutes(Math.ceil(base.getMinutes() / 5) * 5, 0, 0);
    } else {
      base.setSeconds(0, 0);
    }
    onChange(base.getTime());
  };

  const handleTimeChange = (hourStr: string, minuteStr: string) => {
    const base = selectedDate ? new Date(selectedDate.getTime()) : new Date();
    base.setHours(Number(hourStr), Number(minuteStr), 0, 0);
    onChange(base.getTime());
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const today = new Date();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs transition-colors hover:border-[#2e2e34] focus:outline-none focus:border-[#10b981] focus:ring-1 focus:ring-[#05d7a0]/40',
            value ? 'text-zinc-100' : 'text-zinc-500',
          )}
        >
          <span className="truncate font-mono">
            {value ? formatEnglishDateTime(value) : placeholder}
          </span>
          <Calendar className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-72 p-3">
        {/* Month Navigation */}
        <div className="mb-2.5 flex items-center justify-between">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="Previous month"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[#222226] bg-[#09090b] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-100"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="text-xs font-semibold text-zinc-100">
            {MONTHS[viewMonth]} {viewYear}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="Next month"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[#222226] bg-[#09090b] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-100"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Weekday Headers */}
        <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-zinc-500">
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-1">
              {w}
            </div>
          ))}
        </div>

        {/* Days Grid */}
        <div className="grid grid-cols-7 gap-1 text-center">
          {calendarCells.map((day, idx) => {
            if (day === null) {
              return <div key={`empty-${idx}`} />;
            }
            const isSelected =
              selectedDate !== null &&
              selectedDate.getFullYear() === viewYear &&
              selectedDate.getMonth() === viewMonth &&
              selectedDate.getDate() === day;
            const isToday =
              today.getFullYear() === viewYear &&
              today.getMonth() === viewMonth &&
              today.getDate() === day;

            return (
              <button
                key={day}
                type="button"
                onClick={() => handleSelectDay(day)}
                className={cn(
                  'flex h-7 w-full items-center justify-center rounded-md font-mono text-xs transition-colors',
                  isSelected
                    ? 'bg-[#10b981] font-semibold text-zinc-950 hover:bg-[#05d7a0]'
                    : isToday
                      ? 'border border-[#10b981]/60 bg-[#18181b] text-zinc-100 hover:bg-[#222226]'
                      : 'text-zinc-300 hover:bg-[#18181b] hover:text-zinc-100',
                )}
              >
                {day}
              </button>
            );
          })}
        </div>

        {/* Time Row (24h English) */}
        <div className="mt-3 flex items-center gap-2 border-t border-[#222226] pt-3">
          <Clock className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <div className="flex flex-1 items-center gap-1.5">
            <Select
              value={selectedHour}
              onValueChange={(h) => handleTimeChange(h, selectedMinute)}
            >
              <SelectTrigger className="h-8 font-mono text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HOURS.map((h) => (
                  <SelectItem key={h} value={h}>
                    {h}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="font-mono text-xs text-zinc-500">:</span>
            <Select
              value={selectedMinute}
              onValueChange={(m) => handleTimeChange(selectedHour, m)}
            >
              <SelectTrigger className="h-8 font-mono text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MINUTES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <button
            type="button"
            onClick={() => {
              const now = new Date();
              now.setSeconds(0, 0);
              setViewYear(now.getFullYear());
              setViewMonth(now.getMonth());
              onChange(now.getTime());
            }}
            className="h-8 rounded-md border border-[#222226] bg-[#18181b] px-2 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-[#222226] hover:text-white"
          >
            Now
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface DateOnlyPickerProps {
  value: string | null;
  onChange: (isoDate: string | null) => void;
  placeholder?: string;
}

/**
 * Dark-themed date-only picker storing YYYY-MM-DD (used for Service Started Date).
 */
export function DateOnlyPicker({
  value,
  onChange,
  placeholder = 'Not set (optional)',
}: DateOnlyPickerProps) {
  const [open, setOpen] = useState(false);

  const parsed = useMemo(() => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split('-').map(Number);
    return { year: y, month: (m || 1) - 1, day: d || 1 };
  }, [value]);

  const now = new Date();
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth());

  useEffect(() => {
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [parsed]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const handleSelectDay = (day: number) => {
    const mm = String(viewMonth + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    onChange(`${viewYear}-${mm}-${dd}`);
    setOpen(false);
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs transition-colors hover:border-[#2e2e34] focus:outline-none focus:border-[#10b981] focus:ring-1 focus:ring-[#05d7a0]/40',
              value ? 'text-zinc-100' : 'text-zinc-500',
            )}
          >
            <span className="truncate font-mono">{value || placeholder}</span>
            <Calendar className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          </button>
        </PopoverTrigger>

        <PopoverContent align="start" className="w-72 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Previous month"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#222226] bg-[#09090b] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-100"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="text-xs font-semibold text-zinc-100">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Next month"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#222226] bg-[#09090b] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-100"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-zinc-500">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {calendarCells.map((day, idx) => {
              if (day === null) return <div key={`empty-${idx}`} />;
              const isSelected =
                parsed !== null &&
                parsed.year === viewYear &&
                parsed.month === viewMonth &&
                parsed.day === day;
              const isToday =
                now.getFullYear() === viewYear &&
                now.getMonth() === viewMonth &&
                now.getDate() === day;

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => handleSelectDay(day)}
                  className={cn(
                    'flex h-7 w-full items-center justify-center rounded-md font-mono text-xs transition-colors',
                    isSelected
                      ? 'bg-[#10b981] font-semibold text-zinc-950 hover:bg-[#05d7a0]'
                      : isToday
                        ? 'border border-[#10b981]/60 bg-[#18181b] text-zinc-100 hover:bg-[#222226]'
                        : 'text-zinc-300 hover:bg-[#18181b] hover:text-zinc-100',
                  )}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>

      {value && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Clear date"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#222226] bg-[#09090b] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
