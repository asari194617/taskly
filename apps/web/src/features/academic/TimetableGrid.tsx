import { useState } from "react";
import { CalendarClock, MapPin } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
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

type OpenCourse = (course: Course, occurrence?: ClassSlot) => void;

const standardPeriods = ["1–2", "3–4", "5–6", "7–8"];
const standardSlots: ClassSlot[] = [1, 2, 3, 4, 5].flatMap((weekday) => (
  (weekday === 1 ? ["SHR", ...standardPeriods] : standardPeriods).map((period) => ({
    id: `${weekday}/${period}`, courseId: "", weekday, period, startsAt: "", endsAt: "",
  }))
));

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

function ClassCard({ slot, course, selected, onOpen }: {
  slot: ClassSlot;
  course?: Course;
  selected: boolean;
  onOpen?: OpenCourse;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const interactive = course && onOpen;
  const period = periodSpan(slot.period);
  const Card = interactive ? "button" : "div";
  return (
    <Card
      type={interactive ? "button" : undefined}
      aria-haspopup={interactive ? "dialog" : undefined}
      onClick={course && onOpen ? () => onOpen(course, slot) : undefined}
      className={cn(
        "relative flex min-h-14 w-full flex-col items-start justify-center gap-1 rounded-md py-1.5 pr-2 pl-3 text-left text-xs sm:pr-2.5 sm:pl-3.5",
        (!period || period.first === period.last) && "lg:min-h-17.5",
        interactive && "outline-offset-2 before:pointer-events-none before:absolute before:inset-y-2 before:left-0 before:w-[3px] hover:bg-primary/12 focus-visible:outline-2 focus-visible:outline-ring",
        interactive && (slot.changed ? "bg-amber-500/9 before:bg-amber-600" : "bg-primary/7 before:bg-primary/55"),
        !interactive && "[&>span]:invisible",
      )}
    >
      {course && (
        <>
          <span className="w-full wrap-break-word text-sm leading-snug font-semibold">{course.name}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-foreground/75">
            <span className="hidden font-medium lg:inline">{copy.periodNumber(slot.period)}</span>
            <span className="tabular-nums">{slotTime(slot, copy.notPublished)}</span>
            {slot.room && <span className="inline-flex items-center gap-0.5"><MapPin aria-hidden="true" className="size-3 shrink-0" />{slot.room}</span>}
            {slot.changed ? <span className="text-amber-800 dark:text-amber-300">{copy.changed}</span>
              : selected ? <span className="font-medium text-primary">{copy.selected}</span>
              : course.elective && <span>{copy.elective}</span>}
          </span>
        </>
      )}
      {!interactive && <Skeleton className="absolute inset-0 animate-none rounded-md" />}
    </Card>
  );
}

export function EffectiveTimetable({ monday, today, lessons, occurrences, ...props }: {
  monday: string;
  today: string;
  lessons: Lesson[];
  occurrences: Occurrence[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen: OpenCourse;
}) {
  const slots = occurrences.map((occurrence) => ({ ...occurrence, weekday: weekday(occurrence.date) }));
  return <TimetableGrid key={monday} slots={slots} periodsFrom={lessons} monday={monday} today={today} {...props} />;
}

export function RegularTimetable({ lessons, ...props }: {
  lessons: Lesson[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen: OpenCourse;
}) {
  return <TimetableGrid slots={lessons} periodsFrom={lessons} {...props} />;
}

const emptyCourses = new Map<string, Course>();
const emptySelection = new Set<string>();

export function TimetableGridSkeleton({ lessons, courses = emptyCourses, selectedCodes = emptySelection, monday, today }: {
  lessons?: Lesson[];
  courses?: Map<string, Course>;
  selectedCodes?: Set<string>;
  monday?: string;
  today?: string;
}) {
  const slots = lessons ?? standardSlots;
  return <TimetableGrid key={monday} slots={slots} periodsFrom={slots} courses={courses} selectedCodes={selectedCodes} monday={monday} today={today} />;
}

function TimetableGrid({ slots, periodsFrom, courses, selectedCodes, onOpen, monday, today }: {
  slots: ClassSlot[];
  periodsFrom: ClassSlot[];
  courses: Map<string, Course>;
  selectedCodes: Set<string>;
  onOpen?: OpenCourse;
  monday?: string;
  today?: string;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const loading = !onOpen;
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
    if (!course && !loading) return null;
    return <ClassCard
      key={slot.id}
      slot={slot}
      course={course}
      selected={Boolean(course?.courseCode && selectedCodes.has(course.courseCode))}
      onOpen={onOpen}
    />;
  });

  if (!slots.length) return (
    <div className="relative flex items-center gap-2 rounded-lg border px-4 py-6 text-sm text-muted-foreground">
      {loading && <Skeleton className="absolute top-1/2 left-4 h-4 w-48 -translate-y-1/2 animate-none" />}
      <span className={cn("flex items-center gap-2", loading && "invisible")}>
        <CalendarClock aria-hidden="true" className="size-4" />
        {monday ? copy.noWeekClasses : copy.noRegularClasses}
      </span>
    </div>
  );

  return (
    <>
      <div data-timetable-grid="day" className="overflow-hidden rounded-lg border bg-card lg:hidden">
        <div className="grid divide-x border-b bg-muted/45" style={{ gridTemplateColumns: `repeat(${lastDay}, minmax(0,1fr))` }}>
          {days.map((day) => {
            const date = dayDate(day);
            return (
              <button
                key={day}
                type="button"
                disabled={loading}
                aria-pressed={day === activeDay}
                aria-current={date && date === today ? "date" : undefined}
                className={cn("relative flex min-h-12 flex-col items-center justify-center border-b-3 border-b-transparent px-1 text-xs font-medium text-muted-foreground", !loading
                  && "hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-b-current aria-pressed:bg-primary/10 aria-pressed:text-primary")}
                onClick={() => setActiveDay(day)}
              >
                <span className={cn(loading && "invisible")}>{copy.weekdays[day - 1]}</span>
                {date && <time className={cn("text-sm tabular-nums", loading && "invisible")} dateTime={date}>{dayLabel(date, lang, { day: "numeric" })}</time>}
                {loading && <span data-slot="skeleton" className="absolute h-5 w-6 rounded-md bg-muted" />}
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
                  <div className="relative pt-1.5 text-center text-xs font-medium text-muted-foreground">
                    <span className={cn(loading && "invisible")}>{copy.periodNumber(period)}</span>
                    {loading && <Skeleton className="absolute inset-x-2.5 top-2 h-3 animate-none" />}
                  </div>
                  <div className="space-y-1">{entries(slotsAtPeriod)}</div>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="relative px-4 py-6 text-sm text-muted-foreground">
            <span className={cn(loading && "invisible")}>{copy.noClass}</span>
            {loading && <Skeleton className="absolute top-1/2 left-4 h-4 w-44 -translate-y-1/2 animate-none" />}
          </div>
        )}
      </div>

      <div data-timetable-grid="week" className="hidden overflow-x-auto rounded-lg border bg-card lg:block">
        <table className="w-full min-w-[38rem] table-fixed border-collapse text-left">
          <caption className="sr-only">{monday ? copy.weekly : copy.regular}</caption>
          <thead className="bg-muted/45 text-xs">
            <tr className="divide-x border-b">
              <th scope="col" className="relative w-14 px-2 py-3 text-center font-medium text-muted-foreground">
                <span className={cn(loading && "invisible")}>{copy.period}</span>
                {loading && <Skeleton className="absolute inset-x-3.5 top-1/2 h-3 -translate-y-1/2 animate-none" />}
              </th>
              {days.map((day) => {
                const date = dayDate(day);
                return (
                  <th
                    key={day}
                    scope="col"
                    aria-current={date && date === today ? "date" : undefined}
                    className={cn("relative px-2.5 py-3", !loading && date && date === today && "bg-primary/10 text-primary", loading && "[&>span]:invisible [&>time]:invisible")}
                  >
                    <span className="text-sm">{copy.weekdays[day - 1]}</span>
                    {date && <time className="ml-1.5 font-medium tabular-nums" dateTime={date}>{dayLabel(date, lang, { month: "numeric", day: "numeric" })}</time>}
                    {loading && <Skeleton className="absolute top-1/2 left-2.5 h-4 w-12 -translate-y-1/2 animate-none" />}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((period, index) => (
              <tr key={period} className="h-17 border-b last:border-b-0 2xl:h-13">
                <th scope="row" className="relative bg-muted/25 px-1 text-center text-xs font-medium text-muted-foreground">
                  <span className={cn(loading && "invisible")}>{copy.periodNumber(period)}</span>
                  {loading && <Skeleton className="absolute inset-x-3.5 top-1/2 h-3 -translate-y-1/2 animate-none" />}
                </th>
                {days.map((day, column) => {
                  const covered = columns[column].find((cell) => cell.first <= index && index <= cell.last);
                  if (covered && covered.first < index) return null;
                  const date = dayDate(day);
                  return (
                    <td
                      key={day}
                      rowSpan={covered ? covered.last - covered.first + 1 : undefined}
                      className={cn("space-y-1 border-l p-1.5 align-top", !loading && date && date === today && "bg-primary/4")}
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
