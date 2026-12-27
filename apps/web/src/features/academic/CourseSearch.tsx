import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronRight, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useLang } from "@/react/LanguageProvider";
import type { Cohort, Course, Lesson } from "./api";
import { academicCopy } from "./copy";

const PAGE_SIZE = 32;
const normalize = (value: string) => value.normalize("NFKC").toLowerCase();

export function CourseSearch({ courses, cohorts, cohortId, lessons, selectedCodes, onOpen }: {
  courses: Course[];
  cohorts: Cohort[];
  cohortId: string;
  lessons: Lesson[];
  selectedCodes: Set<string>;
  onOpen: (course: Course) => void;
}) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  const [query, setQuery] = useState("");
  const [cohortOnly, setCohortOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinel = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
    const scheduledCourses = new Set(lessons.map((lesson) => lesson.courseId));
    return courses.filter((course) => {
      if (cohortOnly && !course.cohortIds?.includes(cohortId) && !scheduledCourses.has(course.id)) return false;
      const searchable = normalize([course.name, course.courseCode, ...(course.aliases ?? []), ...(course.instructors ?? [])].join(" "));
      return terms.every((term) => searchable.includes(term));
    }).sort((a, b) => a.name.localeCompare(b.name, "ja"));
  }, [cohortId, cohortOnly, courses, lessons, query]);

  useEffect(() => {
    const tail = sentinel.current;
    if (!tail) return;
    if (typeof IntersectionObserver === "undefined") {
      setLimit(matches.length);
      return;
    }
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || !entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setLimit(Math.min(limit + PAGE_SIZE, matches.length));
    }, { rootMargin: "0px 0px 240px 0px" });
    observer.observe(tail);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [limit, matches]);
  return (
    <div className="space-y-4 pt-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="relative w-full max-w-lg">
          <span className="sr-only">{copy.find}</span>
          <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" />
          <Input
            type="search"
            className="h-10 pl-9"
            value={query}
            onChange={(event) => { setQuery(event.currentTarget.value); setLimit(PAGE_SIZE); }}
            placeholder={copy.find}
          />
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={cohortOnly}
            onChange={(event) => { setCohortOnly(event.currentTarget.checked); setLimit(PAGE_SIZE); }}
            className="size-4 accent-primary"
          />
          {copy.cohortOnly}
        </label>
      </div>

      <p aria-live="polite" className="text-xs text-muted-foreground">{copy.count(matches.length)}</p>
      {matches.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {matches.slice(0, limit).map((course) => {
            const courseCohorts = cohorts.filter((cohort) => course.cohortIds?.includes(cohort.id)).map((cohort) => cohort.name);
            const selected = Boolean(course.courseCode && selectedCodes.has(course.courseCode));
            const metadata = [course.courseCode, ...courseCohorts, course.instructors?.join("、"), selected ? copy.selected : course.elective && copy.elective].filter(Boolean);
            return (
              <li key={course.id}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => onOpen(course)}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4"
                >
                  <BookOpen aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-break-word text-sm font-semibold">{course.name}</span>
                    {metadata.length > 0 && <span className="mt-0.5 block wrap-break-word text-xs text-muted-foreground">{metadata.join(" / ")}</span>}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="rounded-lg border px-4 py-6 text-sm text-muted-foreground">{copy.noCourses}</p>}
      {matches.length > limit && <div ref={sentinel} aria-hidden="true" className="h-px" />}
    </div>
  );
}
