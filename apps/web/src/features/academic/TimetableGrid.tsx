import { useState } from "react";
import { CalendarClock, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLang } from "@/react/LanguageProvider";
import type { Course, Lesson, Occurrence } from "./api";
import { academicCopy } from "./copy";
import { addDays, clockTime, dayLabel, weekday } from "./dates";

type ClassSlot = Pick<Lesson, "id" | "courseId" | "period" | "startsAt" | "endsAt" | "room"> & {
  weekday: number;
  date?: string;
  changed?: boolean;
  reason?: string;
};

function periodSpan(period: string) {
  const match = /^(\d{1,2})(?:[–-](\d{1,2}))?$/.exec(period.normalize("NFKC"));
  if (!match) return null;
  const first = Number(match[1]);
  const last = Number(match[2] ?? match[1]);
  return first >= 1 && last >= first ? { first, last } : null;
}

function comparePeriods(a: string, b: string) {
  if (a === "SHR" || b === "SHR") return Number(b === "SHR") - Number(a === "SHR");
  return a.localeCompare(b, "ja", { numeric: true });
}

type PeriodCell = { first: number; last: number; slots: ClassSlot[] };

function tableLayout(days: number[], periods: string[], slots: ClassSlot[]) {
  const labels = new Set<string>();
  for (const period of periods) {
    const span = periodSpan(period);
    if (!span) {
      labels.add(period);
      continue;
    }
    for (let index = span.first; index <= span.last; index++) labels.add(String(index));
  }
  const rows = [...labels].sort(comparePeriods);
  const rowIndices = new Map(rows.map((label, index) => [label, index]));
  const columns = days.map((day) => {
    const intervals = slots.filter((slot) => slot.weekday === day).map((slot) => {
      const span = periodSpan(slot.period);
      const first = rowIndices.get(span ? String(span.first) : slot.period) ?? 0;
      const last = rowIndices.get(span ? String(span.last) : slot.period) ?? first;
      return { first, last, slot };
    }).sort((a, b) => a.first - b.first);
    const cells: PeriodCell[] = [];
    for (const interval of intervals) {
      const previous = cells.at(-1);
      // Elective options and moved classes can share a period or overlap.
      if (previous && interval.first <= previous.last) {
        previous.last = Math.max(previous.last, interval.last);
        previous.slots.push(interval.slot);
      } else {
        cells.push({ first: interval.first, last: interval.last, slots: [interval.slot] });
      }
    }
    return cells;
  });
  return { rows, columns };
}

function slotTime(slot: ClassSlot, fallback: string) {
  return slot.startsAt && slot.endsAt ? `${clockTime(slot.startsAt)}–${clockTime(slot.endsAt)}` : fallback;
}

function ClassButton({ slot, course, selected, onOpen }: {
  slot: ClassSlot;
  course: Course;
  selected: boolean;
  onOpen: (course: Course, occurrence?: ClassSlot) => void;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => onOpen(course, slot)}
      className={cn(
        "relative flex min-h-14 w-full flex-col items-start justify-center gap-1 rounded-md py-1.5 pr-2 pl-3 text-left text-xs outline-offset-2 before:pointer-events-none before:absolute before:inset-y-2 before:left-0 before:w-[3px] hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring sm:pr-2.5 sm:pl-3.5",
        slot.changed ? "bg-amber-500/9 before:bg-amber-600" : "bg-primary/7 before:bg-primary/55",
      )}
    >
      <span className="w-full wrap-break-word text-sm leading-snug font-semibold">{course.name}</span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span className="hidden font-medium lg:inline">{copy.periodNumber(slot.period)}</span>
        <span className="tabular-nums">{slotTime(slot, copy.notPublished)}</span>
        {slot.room && <span className="inline-flex items-center gap-0.5"><MapPin aria-hidden="true" className="size-3 shrink-0" />{slot.room}</span>}
        {slot.changed ? <span className="text-amber-800 dark:text-amber-300">{copy.changed}</span>
          : selected ? <span className="font-medium text-primary">{copy.selected}</span>
          : course.elective && <span>{copy.elective}</span>}
      </span>
    </button>
  );
}

export function EffectiveTimetable({ monday, today, lessons, occurrences, ...props }: {
  monday: string;
  today: string;
  lessons: Lesson[];
  occurrences: Occurrence[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen: (course: Course, occurrence?: ClassSlot) => void;
}) {
  const slots = occurrences.map((occurrence) => ({ ...occurrence, weekday: weekday(occurrence.date) }));
  return <TimetableGrid key={monday} slots={slots} periodsFrom={lessons} monday={monday} today={today} {...props} />;
}

export function RegularTimetable({ lessons, ...props }: {
  lessons: Lesson[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen: (course: Course, occurrence?: ClassSlot) => void;
}) {
  return <TimetableGrid slots={lessons} periodsFrom={lessons} {...props} />;
}

function TimetableGrid({ slots, periodsFrom, courses, selectedCodes, onOpen, monday, today }: {
  slots: ClassSlot[];
  periodsFrom: Lesson[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen: (course: Course, occurrence?: ClassSlot) => void;
  monday?: string;
  today?: string;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const lastDay = Math.max(5, ...slots.map((slot) => slot.weekday));
  const days = Array.from({ length: lastDay }, (_, index) => index + 1);
  const todayInWeek = Boolean(monday && today && today >= monday && today <= addDays(monday, lastDay - 1));
  const [activeDay, setActiveDay] = useState(todayInWeek && today ? weekday(today) : slots[0]?.weekday ?? 1);
  const periods = Array.from(new Set([...periodsFrom, ...slots].map((slot) => slot.period))).sort(comparePeriods);
  const sortedSlots = [...slots].sort((a, b) => comparePeriods(a.period, b.period) || a.startsAt.localeCompare(b.startsAt));
  const { rows, columns } = tableLayout(days, periods, sortedSlots);

  function dayDate(day: number) {
    return monday ? addDays(monday, day - 1) : undefined;
  }

  const entries = (entriesInPeriod: ClassSlot[]) => entriesInPeriod.map((slot) => {
    const course = courses.get(slot.courseId);
    if (!course) return null;
    return <ClassButton
      key={slot.id}
      slot={slot}
      course={course}
      selected={Boolean(course.courseCode && selectedCodes.has(course.courseCode))}
      onOpen={onOpen}
    />;
  });

  if (!slots.length) return (
    <p className="flex items-center gap-2 rounded-lg border px-4 py-6 text-sm text-muted-foreground">
      <CalendarClock aria-hidden="true" className="size-4" />
      {monday ? copy.noWeekClasses : copy.noRegularClasses}
    </p>
  );

  return (
    <>
      <div className="overflow-hidden rounded-lg border bg-card lg:hidden">
        <div className="grid divide-x border-b bg-muted/45" style={{ gridTemplateColumns: `repeat(${lastDay}, minmax(0,1fr))` }}>
          {days.map((day) => {
            const date = dayDate(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={day === activeDay}
                aria-current={date && date === today ? "date" : undefined}
                className="flex min-h-12 flex-col items-center justify-center px-1 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-primary/10 aria-pressed:text-primary"
                onClick={() => setActiveDay(day)}
              >
                <span>{copy.weekdays[day - 1]}</span>
                {date && <time className="text-sm tabular-nums" dateTime={date}>{dayLabel(date, lang, { day: "numeric" })}</time>}
              </button>
            );
          })}
        </div>
        {sortedSlots.some((slot) => slot.weekday === activeDay) ? (
          <ol className="divide-y">
            {periods.map((period) => {
              const slotsAtPeriod = sortedSlots.filter((slot) => slot.weekday === activeDay && slot.period === period);
              return slotsAtPeriod.length > 0 && (
                <li key={period} className="grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-3 p-2.5">
                  <p className="pt-1.5 text-center text-xs font-medium text-muted-foreground">{copy.periodNumber(period)}</p>
                  <div className="space-y-1">{entries(slotsAtPeriod)}</div>
                </li>
              );
            })}
          </ol>
        ) : <p className="px-4 py-6 text-sm text-muted-foreground">{copy.noClass}</p>}
      </div>

      <div className="hidden overflow-x-auto rounded-lg border bg-card lg:block">
        <table className="w-full min-w-[38rem] table-fixed border-collapse text-left">
          <caption className="sr-only">{monday ? copy.weekly : copy.regular}</caption>
          <thead className="bg-muted/45 text-xs">
            <tr className="divide-x border-b">
              <th scope="col" className="w-14 px-2 py-3 text-center font-medium text-muted-foreground">{copy.period}</th>
              {days.map((day) => {
                const date = dayDate(day);
                return (
                  <th
                    key={day}
                    scope="col"
                    aria-current={date && date === today ? "date" : undefined}
                    className={cn("px-2.5 py-3", date && date === today && "bg-primary/10 text-primary")}
                  >
                    <span className="text-sm">{copy.weekdays[day - 1]}</span>
                    {date && <time className="ml-1.5 font-medium tabular-nums" dateTime={date}>{dayLabel(date, lang, { month: "numeric", day: "numeric" })}</time>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((period, index) => (
              <tr key={period} className="h-11 border-b last:border-b-0">
                <th scope="row" className="bg-muted/25 px-1 text-center text-xs font-medium text-muted-foreground">
                  {copy.periodNumber(period)}
                </th>
                {days.map((day, column) => {
                  const covered = columns[column].find((cell) => cell.first <= index && index <= cell.last);
                  if (covered && covered.first < index) return null;
                  const date = dayDate(day);
                  return (
                    <td
                      key={day}
                      rowSpan={covered ? covered.last - covered.first + 1 : undefined}
                      className={cn("space-y-1 border-l p-1.5 align-top", date && date === today && "bg-primary/4")}
                    >
                      {covered && entries(covered.slots)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export type { ClassSlot };
