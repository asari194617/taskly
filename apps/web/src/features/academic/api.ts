import { getApiBase, webFetch } from "@/lib/api";

export type Cohort = { id: string; name: string };

export type TermSummary = {
  id: string;
  academicYear: number;
  name: string;
  startsOn: string;
  endsOn: string;
  cohorts: Cohort[];
  revision: number;
};

export type Course = {
  id: string;
  name: string;
  courseCode?: string;
  syllabusUrl?: string;
  subjectId?: number;
  elective?: boolean;
  cohortIds?: string[];
  aliases?: string[];
  instructors?: string[];
};

export type Lesson = {
  id: string;
  cohortId: string;
  courseId: string;
  weekday: number;
  period: string;
  startsAt: string;
  endsAt: string;
  room?: string;
};

export type Occurrence = {
  id: string;
  lessonId: string;
  courseId: string;
  date: string;
  period: string;
  startsAt: string;
  endsAt: string;
  room?: string;
  changed?: boolean;
  reason?: string;
};

export type SchoolEvent = { id: string; name: string; startsOn: string; endsOn: string; cohortId?: string };
export type Source = { name: string; url?: string };

export type TermView = {
  term: TermSummary;
  cohort: Cohort;
  courses: Course[];
  lessons: Lesson[];
  occurrences: Occurrence[];
  events: SchoolEvent[];
  sources: Source[];
  selectedCourseCodes: string[];
  notes?: string[];
};

type CourseDestination = {
  termId: string;
  cohortId?: string;
  courseId: string;
  subjectId?: number;
  courseCode?: string;
  academicYear: number;
};

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await webFetch(`${getApiBase()}${path}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Academic request failed (${response.status})`);
  return response.json();
}

export function loadTerms(signal: AbortSignal) {
  return get<TermSummary[]>("/academic/terms", signal);
}

export function loadDestinations(signal: AbortSignal) {
  return get<{ destinations: CourseDestination[] }>("/academic/links", signal);
}

export function loadTermView(termId: string, cohort: string, from: string, to: string, signal: AbortSignal) {
  const params = new URLSearchParams({ cohort, from, to });
  return get<TermView>(`/academic/terms/${encodeURIComponent(termId)}?${params}`, signal);
}

export function calendarURL(cohortId: string) {
  return `${getApiBase()}/academic/calendar/${encodeURIComponent(cohortId)}.ics`;
}
