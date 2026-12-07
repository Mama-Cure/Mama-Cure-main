import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { getLocalDateKey } from '@/utils/nutritionAnalysis';

type NutritionCalendarPopoverProps = {
  selectedDateKey: string;
  todayKey: string;
  loggedDateKeys: Set<string>;
  onSelectDate: (dateKey: string) => void;
};

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateKey.split('-').map(Number);
  return {
    year: y || new Date().getFullYear(),
    month: (m || 1) - 1,
    day: d || 1,
  };
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const { year, month, day } = parseDateKey(dateKey);
  return getLocalDateKey(new Date(year, month, day + deltaDays));
}

function formatReadableDate(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Today';
  if (dateKey === shiftDateKey(todayKey, -1)) return 'Yesterday';
  const parsed = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export default function NutritionCalendarPopover({
  selectedDateKey,
  todayKey,
  loggedDateKeys,
  onSelectDate,
}: NutritionCalendarPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const initialParsed = parseDateKey(selectedDateKey);
  const [viewYear, setViewYear] = useState(initialParsed.year);
  const [viewMonth, setViewMonth] = useState(initialParsed.month);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const parsed = parseDateKey(selectedDateKey);
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
  }, [selectedDateKey]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ dateKey: string; day: number } | null> = [];

    for (let blank = 0; blank < firstDayOfMonth; blank += 1) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        day,
        dateKey: getLocalDateKey(new Date(viewYear, viewMonth, day)),
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const todayParsed = parseDateKey(todayKey);
  const isAtCurrentMonth = viewYear > todayParsed.year
    || (viewYear === todayParsed.year && viewMonth >= todayParsed.month);

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const handleStepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1 rounded-full border border-[#e9ded5] bg-[#fbf5f0] p-1">
        <button
          type="button"
          onClick={() => onSelectDate(shiftDateKey(selectedDateKey, -1))}
          aria-label="Previous day"
          className="rounded-full p-2 text-[#6b655d] transition-colors hover:bg-white hover:text-[#c97b76]"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          onClick={() => setIsOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium text-[#4a4540] transition-colors hover:bg-white hover:text-[#c97b76]"
        >
          <Calendar className="h-4 w-4 text-[#c97b76]" />
          <span>{formatReadableDate(selectedDateKey, todayKey)}</span>
        </button>

        <button
          type="button"
          disabled={selectedDateKey >= todayKey}
          onClick={() => onSelectDate(shiftDateKey(selectedDateKey, 1))}
          aria-label="Next day"
          className="rounded-full p-2 text-[#6b655d] transition-colors hover:bg-white hover:text-[#c97b76] disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        {selectedDateKey !== todayKey && (
          <button
            type="button"
            onClick={() => {
              onSelectDate(todayKey);
              setIsOpen(false);
            }}
            className="mr-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#c97b76] shadow-sm hover:bg-[#f7e8e0]"
          >
            Today
          </button>
        )}
      </div>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Choose date"
          className="absolute right-0 top-full z-40 mt-2 w-72 rounded-2xl border border-[#e9ded5] bg-white p-4 shadow-xl sm:w-80"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              aria-label="Previous month"
              className="rounded-full p-1.5 text-[#6b655d] hover:bg-[#fbf5f0] hover:text-[#c97b76]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-display text-sm font-medium text-[#4a4540]">
              {monthTitle}
            </span>
            <button
              type="button"
              disabled={isAtCurrentMonth}
              onClick={() => handleStepMonth(1)}
              aria-label="Next month"
              className="rounded-full p-1.5 text-[#6b655d] hover:bg-[#fbf5f0] hover:text-[#c97b76] disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#8a8278]">
            {WEEKDAY_HEADERS.map((weekday) => (
              <span key={weekday} className="py-1">
                {weekday}
              </span>
            ))}
          </div>

          <div className="mt-1 grid grid-cols-7 gap-1 text-center">
            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <span key={`blank-${idx}`} className="h-9" />;
              }
              const isFuture = cell.dateKey > todayKey;
              const isSelected = cell.dateKey === selectedDateKey;
              const isToday = cell.dateKey === todayKey;
              const hasLogs = loggedDateKeys.has(cell.dateKey);

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  disabled={isFuture}
                  onClick={() => {
                    onSelectDate(cell.dateKey);
                    setIsOpen(false);
                  }}
                  className={`relative flex h-9 flex-col items-center justify-center rounded-xl text-xs font-medium transition-colors ${
                    isSelected
                      ? 'bg-[#c97b76] text-white'
                      : isToday
                        ? 'border border-[#e8a5a0] bg-[#fbf5f0] text-[#c97b76]'
                        : 'text-[#4a4540] hover:bg-[#fbf5f0]'
                  } disabled:cursor-not-allowed disabled:opacity-30`}
                >
                  <span>{cell.day}</span>
                  {hasLogs && (
                    <span
                      className={`mt-0.5 h-1 w-1 rounded-full ${
                        isSelected ? 'bg-white' : 'bg-[#6f9a78]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[#f0e6de] pt-2.5 text-[11px] text-[#6b655d]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#6f9a78]" />
              Days with logged intake
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectDate(todayKey);
                setIsOpen(false);
              }}
              className="font-medium text-[#c97b76] hover:underline"
            >
              Jump to today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

