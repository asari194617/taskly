import type { Course, Lesson, SchoolEvent, Source, TermSummary } from "@/features/academic/api";
import { getApiBase, webFetch } from "@/lib/api";

export type DayRule = {
  date: string;
  cohortId?: string;
  weekday: number;
  reason?: string;
};

export type LessonOverride = {
  lessonId: string;
  date: string;
  moveTo?: string;
  startsAt?: string;
  endsAt?: string;
  room?: string;
  reason?: string;
  cancelled?: boolean;
};

export type Term = Omit<TermSummary, "revision"> & {
  courses: Course[];
  lessons: Lesson[];
  events: SchoolEvent[];
  dayRules: DayRule[];
  overrides: LessonOverride[];
  sources: Source[];
  notes?: string[];
};

export type Publication = {
  term: Term;
  revision: number;
  updatedAt: string;
};

class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await webFetch(`${getApiBase()}/admin/academic/terms${path}`, { cache: "no-store", ...options });
  if (!response.ok) {
    if (response.status === 409) {
      throw new RequestError(409, "別の操作で更新されました。画面で再読み込みし、変更内容を確認してください。");
    }
    if (response.status === 401 || response.status === 403) {
      throw new RequestError(response.status, "授業時間割を管理する権限が必要です。");
    }
    const body: { error?: unknown } = await response.json().catch(() => ({}));
    const message = typeof body.error === "string" ? body.error : `通信エラー（${response.status}）`;
    throw new RequestError(response.status, message);
  }
  return response.json();
}

function normalize(publication: Publication): Publication {
  const term = publication.term;
  return {
    ...publication,
    term: {
      ...term,
      cohorts: term.cohorts ?? [],
      courses: term.courses ?? [],
      lessons: term.lessons ?? [],
      events: term.events ?? [],
      dayRules: term.dayRules ?? [],
      overrides: term.overrides ?? [],
      sources: term.sources ?? [],
    },
  };
}

export async function loadTerms(signal?: AbortSignal) {
  return (await request<TermSummary[]>("", { signal })) ?? [];
}

export async function loadPublication(id: string, signal?: AbortSignal) {
  return normalize(await request<Publication>(`/${encodeURIComponent(id)}`, { signal }));
}

export async function findPublication(id: string) {
  try {
    return await loadPublication(id);
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) return undefined;
    throw error;
  }
}

export async function publishTerm(term: Term, revision: number) {
  const publication = await request<Publication>(`/${encodeURIComponent(term.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ term, revision }),
  });
  return normalize(publication);
}
