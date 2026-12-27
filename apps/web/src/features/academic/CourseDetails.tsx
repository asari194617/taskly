import { useEffect, useState } from "react";
import { BookOpen, Clipboard, ExternalLink, ListTodo, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { loadTasks, type Task } from "@/features/tasks/api";
import { toast } from "@/hooks/use-toast";
import { useLang } from "@/react/LanguageProvider";
import type { Cohort, Course, Lesson, TermSummary } from "./api";
import { academicCopy } from "./copy";
import { clockTime, schoolDateRange } from "./dates";
import type { ClassSlot } from "./TimetableGrid";

export const SYLLAGET_URL = "https://syllaget.crystaworld.dev/";

export function SyllabusLink({ url, fallback = false }: { url: string; fallback?: boolean }) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  return (
    <Button asChild variant="outline" className="min-h-9">
      <a href={url} target="_blank" rel="noopener noreferrer">
        <BookOpen aria-hidden="true" />
        {fallback ? copy.syllabusAll : copy.syllabus}
        <ExternalLink aria-hidden="true" />
        <span className="sr-only">{copy.newTab}</span>
      </a>
    </Button>
  );
}

export async function copyAcademicLink(link: string, success: string, failure: string) {
  try {
    await navigator.clipboard.writeText(link);
    toast({ title: success });
  } catch {
    toast({ title: failure, variant: "destructive" });
  }
}

function Assignments({ subjectId }: { subjectId: number }) {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const [state, setState] = useState<{ tasks?: Task[]; failed?: boolean }>({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState({});
    void loadTasks({ subjectId, limit: 5, upcomingOnly: true, signal: request.signal }).then(
      ({ items }) => {
        if (!request.signal.aborted) setState({ tasks: items });
      },
      () => {
        if (!request.signal.aborted) setState({ failed: true });
      },
    );
    return () => request.abort();
  }, [subjectId, retry]);

  return (
    <div className="space-y-2">
      {state.failed ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{copy.courseTasksFailed}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setRetry(retry + 1)}>{dict.common.reload}</Button>
        </div>
      ) : state.tasks ? (
        state.tasks.length ? (
          <ul className="divide-y rounded-md border">
            {state.tasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
                <span className="min-w-0 wrap-break-word font-medium">{task.title}</span>
                {task.deadline && (
                  <time className="shrink-0 text-xs text-muted-foreground" dateTime={task.deadline}>
                    {schoolDateRange(task.deadline.slice(0, 10), task.deadline.slice(0, 10), lang)}
                  </time>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{copy.noAssignments}</p>
      ) : <p role="status" className="text-sm text-muted-foreground">{dict.common.loading}…</p>}
      <Button asChild variant="outline" className="min-h-9">
        <a href={`/home?subject_id=${subjectId}`}><ListTodo aria-hidden="true" /> {copy.courseTasks}</a>
      </Button>
    </div>
  );
}

function ClassTime({ slot }: { slot: ClassSlot | Lesson }) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="font-medium">{copy.weekdays[slot.weekday - 1]} {copy.periodNumber(slot.period)}</span>
      <span className="tabular-nums text-muted-foreground">
        {slot.startsAt && slot.endsAt ? `${clockTime(slot.startsAt)}–${clockTime(slot.endsAt)}` : copy.notPublished}
      </span>
      {slot.room && <span><MapPin aria-hidden="true" className="mr-0.5 inline size-3" />{slot.room}</span>}
    </p>
  );
}

export function CourseDetails({ course, occurrence, term, cohort, lessons, selected, onClose, onChooseCohort, restoreFocus }: {
  course: Course;
  occurrence?: ClassSlot;
  term: TermSummary;
  cohort: Cohort;
  lessons: Lesson[];
  selected: boolean;
  onClose: () => void;
  onChooseCohort: (id: string) => void;
  restoreFocus: () => void;
}) {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const courseLessons = lessons.filter((lesson) => lesson.courseId === course.id);
  const metadata = [course.courseCode, course.elective && copy.elective, selected && copy.selected, course.instructors?.join("、")].filter(Boolean);
  const plannerCode = term.academicYear === 2027 && course.elective ? course.courseCode : undefined;
  const otherCohorts = term.cohorts.filter((entry) => entry.id !== cohort.id && course.cohortIds?.includes(entry.id));
  function handleShare() {
    const params = new URLSearchParams({ term: term.id, cohort: cohort.id, course: course.id });
    void copyAcademicLink(new URL(`/timetable?${params}`, location.origin).href, dict.common.copied, copy.clipboardFailed);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto motion-reduce:animate-none sm:max-w-lg"
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}
      >
        <DialogHeader className="pr-8">
          <DialogTitle className="text-xl leading-tight">{course.name}</DialogTitle>
          <DialogDescription>{metadata.join(" / ") || term.name}</DialogDescription>
        </DialogHeader>
        {occurrence?.changed && (
          <div className="space-y-1 rounded-md border border-amber-500/45 bg-amber-500/8 px-3 py-2.5 text-sm">
            <p className="font-medium text-amber-800 dark:text-amber-300">{occurrence.reason || copy.changed}</p>
            <ClassTime slot={occurrence} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <SyllabusLink url={course.syllabusUrl || SYLLAGET_URL} fallback={!course.syllabusUrl} />
          {plannerCode && (
            <Button asChild variant="outline" className="min-h-9">
              <a href={`/fifth-year-electives?course_code=${encodeURIComponent(plannerCode)}`}>{copy.planner}</a>
            </Button>
          )}
        </div>
        <section className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">{copy.courseSchedule}</h3>
          {courseLessons.length ? (
            <ul className="space-y-1.5 text-sm">
              {courseLessons.map((lesson) => <li key={lesson.id}><ClassTime slot={lesson} /></li>)}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{copy.missingCourseSchedule}</p>}
          {otherCohorts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {otherCohorts.map((entry) => (
                <Button key={entry.id} type="button" variant="outline" className="min-h-9" onClick={() => onChooseCohort(entry.id)}>
                  {copy.otherTimetable(entry.name)}
                </Button>
              ))}
            </div>
          )}
        </section>
        <section className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">{copy.assignments}</h3>
          {course.subjectId ? <Assignments key={course.subjectId} subjectId={course.subjectId} />
            : <p className="text-sm text-muted-foreground">{copy.noLinkedSubject}</p>}
        </section>
        <div>
          <Button type="button" variant="ghost" className="min-h-9" onClick={handleShare}>
            <Clipboard aria-hidden="true" /> {copy.shareCourse}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
