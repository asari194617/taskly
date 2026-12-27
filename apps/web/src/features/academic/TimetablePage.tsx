import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { CalendarPlus, ChevronLeft, ChevronRight, Clipboard, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLang } from "@/react/LanguageProvider";
import { calendarURL, loadDestinations, loadTerms, loadTermView, type Cohort, type Course, type TermSummary, type TermView } from "./api";
import { academicCopy } from "./copy";
import { copyAcademicLink, CourseDetails, SyllabusLink, SYLLAGET_URL } from "./CourseDetails";
import { CourseSearch } from "./CourseSearch";
import { addDays, schoolDateRange, todayInJapan, weekStart } from "./dates";
import { AnnualEvents, WeekEvents } from "./SchoolEvents";
import { EffectiveTimetable, RegularTimetable, type ClassSlot } from "./TimetableGrid";

type Selection = { termId: string; cohortId: string; courseId?: string };
type Bootstrap = { terms: TermSummary[]; selection: Selection; unlinked: boolean; unavailableCohort: boolean };
const defaultCohortId = "ec4";
const blankSelection = { termId: "", cohortId: "" };
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring";

function initialTerm(terms: TermSummary[], today: string) {
  return terms.find((term) => term.startsOn <= today && today <= term.endsOn)
    ?? [...terms].sort((a, b) => a.startsOn.localeCompare(b.startsOn)).find((term) => term.startsOn > today)
    ?? [...terms].sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
}

function initialWeek(term: TermSummary, today: string, requested: string | null) {
  if (requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && !Number.isNaN(Date.parse(requested))) {
    const monday = weekStart(requested);
    if (monday <= term.endsOn && addDays(monday, 6) >= term.startsOn) return monday;
  }
  if (today < term.startsOn) return weekStart(term.startsOn);
  if (today > term.endsOn) return weekStart(term.endsOn);
  return weekStart(today);
}

function Subscribe({ cohort }: { cohort: Cohort }) {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const url = calendarURL(cohort.id);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-9"><CalendarPlus aria-hidden="true" /> {copy.calendar}</Button>
      </DialogTrigger>
      <DialogContent className="motion-reduce:animate-none">
        <DialogHeader className="pr-8">
          <DialogTitle>{copy.calendar}</DialogTitle>
          <DialogDescription>{copy.calendarScope(cohort.name)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input readOnly value={url} aria-label={copy.calendarURL} onFocus={(event) => event.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-9" onClick={() => void copyAcademicLink(url, dict.common.copied, copy.clipboardFailed)}>
              <Clipboard aria-hidden="true" /> {copy.calendarCopy}
            </Button>
            <Button variant="outline" asChild className="min-h-9"><a href="/guide/calendar">{copy.calendarGuide}</a></Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TermSources({ view }: { view: TermView }) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const notes = view.notes ?? [];
  const sources = view.sources ?? [];
  if (!sources.length && !notes.length) return null;
  return (
    <details className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-ring">{copy.source}</summary>
      <ul className="mt-2 space-y-1 leading-relaxed">
        {sources.map((source) => (
          <li key={`${source.name}/${source.url ?? ""}`}>
            {source.url ? (
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {source.name} <ExternalLink aria-hidden="true" className="inline size-3" /><span className="sr-only">{copy.newTab}</span>
              </a>
            ) : source.name}
          </li>
        ))}
        {notes.map((note) => <li key={note}>{note}</li>)}
      </ul>
    </details>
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
  const move = (count: number) => setMonday(addDays(monday, count));
  const currentWeek = weekStart(today);
  const canGoBack = monday > weekStart(term.startsOn);
  const canGoForward = sunday < term.endsOn;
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg leading-tight font-semibold tracking-tight tabular-nums">{schoolDateRange(monday, sunday, lang)}</h2>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                className="h-10"
                disabled={monday === currentWeek || today < term.startsOn || today > term.endsOn}
                onClick={() => setMonday(currentWeek)}
              >{copy.thisWeek}</Button>
              <Button type="button" variant="outline" size="icon" className="size-10" aria-label={copy.previousWeek} disabled={!canGoBack} onClick={() => move(-7)}>
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button type="button" variant="outline" size="icon" className="size-10" aria-label={copy.nextWeek} disabled={!canGoForward} onClick={() => move(7)}>
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </div>
          {weekFresh && !state.failed && view && (
            <>
              <WeekEvents events={view.events ?? []} />
              <EffectiveTimetable monday={monday} today={today} lessons={lessons} occurrences={occurrences} {...grid} />
            </>
          )}
        </TabsContent>
        <TabsContent value="regular" className="pt-3">
          {view && <RegularTimetable lessons={lessons} {...grid} />}
        </TabsContent>
        <TabsContent value="courses">
          {view && <CourseSearch courses={view.courses ?? []} cohorts={term.cohorts} cohortId={cohort.id} lessons={view.lessons ?? []} selectedCodes={selectedCodes} onOpen={openCourse} />}
        </TabsContent>
        <TabsContent value="events">
          <AnnualEvents term={term} cohort={cohort} />
        </TabsContent>
      </Tabs>
      {tab !== "events" && (!view || (tab === "week" && (!weekFresh || state.failed))) && (
        state.failed && weekFresh ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <p role="alert" className="text-destructive">{copy.loadFailed}</p>
            <Button type="button" variant="outline" onClick={() => { setState({ view }); setRetry(retry + 1); }}>{dict.common.reload}</Button>
          </div>
        ) : <p role="status" className="px-1 py-2 text-sm text-muted-foreground">{dict.common.loading}…</p>
      )}
      {view && <TermSources view={view} />}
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
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{dict.common.timetable}</h1>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SyllabusLink url={SYLLAGET_URL} fallback />
          {cohort && <Subscribe cohort={cohort} />}
        </div>
      </header>
      {bootstrap ? (
        bootstrap.terms.length ? (
          <>
            <div className="flex flex-wrap gap-3 border-b pb-4">
              <label className="grid min-w-[9rem] flex-1 gap-1 text-xs font-medium text-muted-foreground sm:max-w-52">
                {copy.term}
                <select
                  className={selectClass}
                  value={selection.termId}
                  onChange={(event) => {
                    const next = bootstrap.terms.find((entry) => entry.id === event.currentTarget.value);
                    if (!next) return;
                    const preferred = next.cohorts.find((entry) => entry.id === selection.cohortId);
                    const fallback = next.cohorts.find((entry) => entry.id === defaultCohortId) ?? next.cohorts[0];
                    setSelection({ termId: next.id, cohortId: (preferred ?? fallback)?.id ?? "" });
                  }}
                >
                  {bootstrap.terms.map((entry) => {
                    const year = lang === "ja" ? `${entry.academicYear}年度` : String(entry.academicYear);
                    return <option key={entry.id} value={entry.id}>{entry.name.includes(String(entry.academicYear)) ? entry.name : `${year} ${entry.name}`}</option>;
                  })}
                </select>
              </label>
              <label className="grid min-w-[9rem] flex-1 gap-1 text-xs font-medium text-muted-foreground sm:max-w-60">
                {copy.cohort}
                <select
                  className={selectClass}
                  value={selection.cohortId}
                  disabled={!term?.cohorts.length}
                  onChange={(event) => setSelection({
                    termId: selection.termId,
                    cohortId: event.currentTarget.value,
                    courseId: cohort ? undefined : selection.courseId,
                  })}
                >
                  {!cohort && term?.cohorts.length ? <option value="" disabled>{copy.chooseCohort}</option> : null}
                  {(term?.cohorts ?? []).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
              </label>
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
                requestedWeek={new URLSearchParams(search).get("week")}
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
      ) : <p role="status" className="text-sm text-muted-foreground">{dict.common.loading}…</p>}
    </div>
  );
}
