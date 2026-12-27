import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { IcalSettingsLink } from "@/components/IcalSettingsLink";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useLang } from "@/react/LanguageProvider";
import { loadDestinations, loadTerms, loadTermView, type Cohort, type Course, type TermSummary, type TermView } from "./api";
import { academicCopy } from "./copy";
import { CourseDetails, SyllabusLink, SYLLAGET_URL } from "./CourseDetails";
import { CourseSearch } from "./CourseSearch";
import { addDays, schoolDateRange, todayInJapan, weekStart } from "./dates";
import { AnnualEvents, WeekEvents } from "./SchoolEvents";
import { EffectiveTimetable, RegularTimetable, type ClassSlot } from "./TimetableGrid";
import { AcademicListLoading, TimetableLoading } from "./TimetableLoading";

type Selection = { termId: string; cohortId: string; courseId?: string };
type Bootstrap = { terms: TermSummary[]; selection: Selection; unlinked: boolean; unavailableCohort: boolean };
const defaultCohortId = "ec4";
const blankSelection = { termId: "", cohortId: "" };
const selectTriggerClass = "w-full min-w-0 px-2.5 text-foreground data-[size=default]:h-10 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate";

function initialTerm(terms: TermSummary[], today: string) {
  return terms.find((term) => term.startsOn <= today && today <= term.endsOn)
    ?? [...terms].sort((a, b) => a.startsOn.localeCompare(b.startsOn)).find((term) => term.startsOn > today)
    ?? [...terms].sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
}

function requestedMonday(week: string | null) {
  if (week && /^\d{4}-\d{2}-\d{2}$/.test(week) && !Number.isNaN(Date.parse(week))) return weekStart(week);
}

function initialWeek(term: TermSummary, today: string, requested: string | null) {
  const monday = requestedMonday(requested);
  if (monday && monday <= term.endsOn && addDays(monday, 6) >= term.startsOn) return monday;
  if (today < term.startsOn) return weekStart(term.startsOn);
  if (today > term.endsOn) return weekStart(term.endsOn);
  return weekStart(today);
}

function WeekNavigation({ monday, today, term, onMove }: {
  monday: string;
  today: string;
  term?: TermSummary;
  onMove?: (date: string) => void;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const sunday = addDays(monday, 6);
  const currentWeek = weekStart(today);
  const pending = !term;
  const pendingButton = pending && "border-transparent bg-muted disabled:opacity-100";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="relative text-lg leading-tight font-semibold tracking-tight tabular-nums">
        <span className={cn(pending && "invisible")}>{schoolDateRange(monday, sunday, lang)}</span>
        {pending && <span data-slot="skeleton" className="absolute inset-x-0 inset-y-0.5 rounded-md bg-muted" />}
      </h2>
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="ghost" className={cn("h-10", pendingButton)}
          disabled={!term || monday === currentWeek || today < term.startsOn || today > term.endsOn}
          onClick={() => onMove?.(currentWeek)}
        ><span className={cn(pending && "invisible")}>{copy.thisWeek}</span></Button>
        <Button type="button" variant="outline" size="icon" className={cn("size-10", pendingButton)}
          aria-label={copy.previousWeek} disabled={!term || monday <= weekStart(term.startsOn)}
          onClick={() => onMove?.(addDays(monday, -7))}
        ><ChevronLeft aria-hidden="true" className={cn(pending && "invisible")} /></Button>
        <Button type="button" variant="outline" size="icon" className={cn("size-10", pendingButton)}
          aria-label={copy.nextWeek} disabled={!term || sunday >= term.endsOn}
          onClick={() => onMove?.(addDays(monday, 7))}
        ><ChevronRight aria-hidden="true" className={cn(pending && "invisible")} /></Button>
      </div>
    </div>
  );
}

function TimetableWorkspace({ term, cohort, today, initialCourse, requestedWeek, onChooseCohort }: {
  term: TermSummary;
  cohort: Cohort;
  today: string;
  initialCourse?: string;
  requestedWeek: string | null;
  onChooseCohort: (cohortId: string, courseId: string) => void;
}) {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const [tab, setTab] = useState("week");
  const [monday, setMonday] = useState(() => initialWeek(term, today, requestedWeek));
  const [showPlanned, setShowPlanned] = useState(false);
  const [active, setActive] = useState<{ courseId: string; slot?: ClassSlot } | null>(
    () => initialCourse ? { courseId: initialCourse } : null,
  );
  const [state, setState] = useState<{ view?: TermView; week?: string; failed?: boolean }>({});
  const [retry, setRetry] = useState(0);
  const trigger = useRef<HTMLElement | null>(null);
  const anchor = useRef<HTMLDivElement>(null);

  const sunday = addDays(monday, 6);
  useEffect(() => {
    const request = new AbortController();
    setState((current) => ({ view: current.view }));
    void loadTermView(term.id, cohort.id, monday, sunday, request.signal).then(
      (view) => { if (!request.signal.aborted) setState({ view, week: monday }); },
      () => { if (!request.signal.aborted) setState((current) => ({ view: current.view, week: monday, failed: true })); },
    );
    return () => request.abort();
  }, [cohort.id, monday, retry, sunday, term.id]);

  const view = state.view;
  const courses = new Map((view?.courses ?? []).map((course) => [course.id, course]));
  const activeCourse = active && courses.get(active.courseId);
  const selectedCodes = new Set(view?.selectedCourseCodes ?? []);
  const isSelected = (course: Course) => Boolean(course.courseCode && selectedCodes.has(course.courseCode));
  const visible = (slot: { courseId: string }) => {
    const course = courses.get(slot.courseId);
    // An unlinked elective cannot be matched safely to an elective plan.
    return !showPlanned || !course?.elective || !course.courseCode || isSelected(course);
  };
  const lessons = (view?.lessons ?? []).filter(visible);
  const occurrences = (view?.occurrences ?? []).filter(visible);
  const weekFresh = state.week === monday;

  function openCourse(course: Course, slot?: ClassSlot) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActive({ courseId: course.id, slot });
  }
  function restoreFocus() {
    if (trigger.current?.isConnected) trigger.current.focus();
    else anchor.current?.focus();
  }

  const grid = { courses, selectedCodes, onOpen: openCourse };
  const loadError = state.failed && weekFresh ? (
    <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
      <p role="alert" className="text-destructive">{copy.loadFailed}</p>
      <Button type="button" variant="outline" onClick={() => { setState({ view }); setRetry(retry + 1); }}>{dict.common.reload}</Button>
    </div>
  ) : null;

  return (
    <div ref={anchor} tabIndex={-1} className="space-y-4 outline-none">
      {view && active && !activeCourse && <p role="status" className="rounded-md border px-3 py-2 text-sm text-muted-foreground">{copy.unlinked}</p>}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b p-0 group-data-horizontal/tabs:h-auto sm:w-fit">
          <TabsTrigger value="week" className="min-h-9 px-2 sm:px-3">{copy.week}</TabsTrigger>
          <TabsTrigger value="regular" className="min-h-9 px-2 sm:px-3">{copy.regular}</TabsTrigger>
          <TabsTrigger value="courses" className="min-h-9 px-2 sm:px-3">{copy.courses}</TabsTrigger>
          <TabsTrigger value="events" className="min-h-9 px-2 sm:px-3">{copy.events}</TabsTrigger>
        </TabsList>

        {selectedCodes.size > 0 && (tab === "week" || tab === "regular") && (
          <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={showPlanned} onChange={(event) => setShowPlanned(event.currentTarget.checked)} />
            {copy.hideOtherElectives}
          </label>
        )}
        <TabsContent value="week" className="space-y-3 pt-3">
          <WeekNavigation monday={monday} today={today} term={term} onMove={setMonday} />
          {weekFresh && view && !state.failed ? (
            <>
              <EffectiveTimetable monday={monday} today={today} lessons={lessons} occurrences={occurrences} {...grid} />
              <WeekEvents events={view.events ?? []} />
            </>
          ) : loadError ?? <TimetableLoading lessons={view ? lessons : undefined} courses={courses} selectedCodes={selectedCodes} monday={monday} today={today} />}
        </TabsContent>
        <TabsContent value="regular" className="pt-3">
          {view ? <RegularTimetable lessons={lessons} {...grid} /> : loadError ?? <TimetableLoading />}
        </TabsContent>
        <TabsContent value="courses">
          {view ? (
            <CourseSearch courses={view.courses ?? []} cohorts={term.cohorts} cohortId={cohort.id} lessons={view.lessons ?? []} selectedCodes={selectedCodes} onOpen={openCourse} />
          ) : <div className="pt-3">{loadError ?? <AcademicListLoading search />}</div>}
        </TabsContent>
        <TabsContent value="events">
          <AnnualEvents term={term} cohort={cohort} />
        </TabsContent>
      </Tabs>
      {view && activeCourse && (
        <CourseDetails
          course={activeCourse}
          occurrence={active?.slot}
          term={term}
          cohort={cohort}
          lessons={view.lessons ?? []}
          selected={isSelected(activeCourse)}
          onClose={() => setActive(null)}
          onChooseCohort={(id) => onChooseCohort(id, activeCourse.id)}
          restoreFocus={restoreFocus}
        />
      )}
    </div>
  );
}

export default function TimetablePage() {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const { search } = useLocation();
  const [today] = useState(todayInJapan);
  const [bootstrap, setBootstrap] = useState<Bootstrap>();
  const [selection, setSelection] = useState<Selection>(blankSelection);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams(search);
    const subjectId = Number(params.get("subject") ?? params.get("subject_id"));
    const courseCode = params.get("courseCode") ?? params.get("course_code");
    const year = Number(params.get("year"));
    const hasDestination = Boolean(subjectId || courseCode);

    async function load() {
      try {
        const [terms, links] = await Promise.all([
          loadTerms(request.signal),
          hasDestination ? loadDestinations(request.signal) : undefined,
        ]);
        if (request.signal.aborted) return;
        const available = terms ?? [];
        const destination = links?.destinations?.find((entry) => (
          (!year || year === entry.academicYear) &&
          ((subjectId > 0 && entry.subjectId === subjectId) || (courseCode && entry.courseCode === courseCode))
        ));
        const requestedCohort = params.get("cohort");
        const preferredCohortId = requestedCohort || destination?.cohortId || defaultCohortId;
        const matchingTerm = available.find((term) => term.id === (params.get("term") ?? destination?.termId));
        const matchingYear = year ? available.filter((term) => term.academicYear === year) : available;
        const matchingCohort = matchingYear.filter((term) => term.cohorts.some((entry) => entry.id === preferredCohortId));
        const term = matchingTerm ?? initialTerm(matchingCohort, today) ?? initialTerm(matchingYear, today) ?? initialTerm(available, today);
        const classes = term?.cohorts ?? [];
        const preferredCohort = classes.find((candidate) => candidate.id === preferredCohortId);
        const unavailableCohort = Boolean(requestedCohort && !preferredCohort);
        const cohort = preferredCohort ?? (unavailableCohort ? undefined : classes[0]);
        const next = {
          termId: term?.id ?? "",
          cohortId: cohort?.id ?? "",
          courseId: matchingTerm ? (params.get("course") ?? destination?.courseId) : undefined,
        };
        setBootstrap({
          terms: available,
          selection: next,
          unavailableCohort,
          unlinked: (hasDestination && !destination) || Boolean(params.get("course") && !matchingTerm),
        });
        setSelection(next);
      } catch {
        if (!request.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => request.abort();
  }, [retry, search, today]);

  const term = bootstrap?.terms.find((term) => term.id === selection.termId);
  const cohort = term?.cohorts.find((cohort) => cohort.id === selection.cohortId);
  const requestedWeek = new URLSearchParams(search).get("week");
  const previewMonday = requestedMonday(requestedWeek) ?? weekStart(today);
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{dict.common.timetable}</h1>
        <div className="flex flex-wrap gap-2">
          <SyllabusLink url={SYLLAGET_URL} fallback />
          {cohort ? <IcalSettingsLink kind="timetable" cohortId={cohort.id} /> : !bootstrap && !failed && (
            <div inert aria-hidden="true" className="relative">
              <div className="invisible flex"><IcalSettingsLink kind="timetable" cohortId={defaultCohortId} /></div>
              <Skeleton className="absolute inset-0 animate-none" />
            </div>
          )}
        </div>
      </header>
      {bootstrap ? (
        bootstrap.terms.length ? (
          <>
            <div className="flex flex-wrap gap-3 border-b pb-4">
              <div className="grid min-w-36 flex-1 gap-1 text-xs font-medium text-muted-foreground sm:max-w-52">
                <label htmlFor="timetable-term">{copy.term}</label>
                <Select
                  value={selection.termId}
                  onValueChange={(termId) => {
                    const next = bootstrap.terms.find((entry) => entry.id === termId);
                    if (!next) return;
                    const preferred = next.cohorts.find((entry) => entry.id === selection.cohortId);
                    const fallback = next.cohorts.find((entry) => entry.id === defaultCohortId) ?? next.cohorts[0];
                    setSelection({ termId: next.id, cohortId: (preferred ?? fallback)?.id ?? "" });
                  }}
                >
                  <SelectTrigger id="timetable-term" className={selectTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    {bootstrap.terms.map((entry) => {
                      const year = lang === "ja" ? `${entry.academicYear}年度` : String(entry.academicYear);
                      return (
                        <SelectItem key={entry.id} value={entry.id}>
                          {entry.name.includes(String(entry.academicYear)) ? entry.name : `${year} ${entry.name}`}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid min-w-36 flex-1 gap-1 text-xs font-medium text-muted-foreground sm:max-w-60">
                <label htmlFor="timetable-cohort">{copy.cohort}</label>
                <Select
                  value={selection.cohortId}
                  disabled={!term?.cohorts.length}
                  onValueChange={(cohortId) => setSelection({
                    termId: selection.termId,
                    cohortId,
                    courseId: cohort ? undefined : selection.courseId,
                  })}
                >
                  <SelectTrigger id="timetable-cohort" className={selectTriggerClass}>
                    <SelectValue placeholder={term?.cohorts.length ? copy.chooseCohort : undefined} />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    {term?.cohorts.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {bootstrap.unlinked && bootstrap.selection.termId === selection.termId && (
              <p role="status" className="rounded-md border px-3 py-2 text-sm text-muted-foreground">{copy.unlinked}</p>
            )}
            {term && cohort ? (
              <TimetableWorkspace
                key={`${term.id}/${cohort.id}`}
                term={term}
                cohort={cohort}
                today={today}
                initialCourse={selection.courseId}
                requestedWeek={requestedWeek}
                onChooseCohort={(cohortId, courseId) => setSelection({ termId: term.id, cohortId, courseId })}
              />
            ) : (
              <p className="rounded-lg border px-4 py-6 text-sm text-muted-foreground">
                {bootstrap.unavailableCohort && term?.cohorts.length ? copy.unavailableCohort : copy.noCohorts}
              </p>
            )}
          </>
        ) : <p className="rounded-lg border px-4 py-6 text-sm text-muted-foreground">{copy.noTerms}</p>
      ) : failed ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <p role="alert" className="text-destructive">{copy.loadFailed}</p>
          <Button type="button" variant="outline" onClick={() => { setFailed(false); setRetry(retry + 1); }}>{dict.common.reload}</Button>
        </div>
      ) : <TimetableLoading
        initialControls={<WeekNavigation monday={previewMonday} today={today} />}
        monday={previewMonday} today={today}
      />}
    </div>
  );
}
