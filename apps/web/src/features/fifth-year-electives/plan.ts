import catalog from "./catalog.json";

export const GROUPS = ["general-1", "general-2", "general-3"] as const;
export type GeneralGroup = (typeof GROUPS)[number];
export type CourseGroup = GeneralGroup | "specialty" | "open" | "internship";

export type Course = {
  id: string;
  name: string;
  group: CourseGroup;
  term: string;
  credits: number;
  selfStudy: boolean;
  capacity?: number;
  slot?: "front" | "back";
  programs?: ("vanguard" | "system" | "entrepreneur")[];
  syllabus: {
    department: string;
    format: string;
    instructors: string[];
    url: string;
    summary?: string;
    evaluation?: Record<string, number>;
  };
};

export const COURSES = catalog as Course[];
const byId = new Map(COURSES.map((course) => [course.id, course]));
export const REQUIREMENTS = { general: 2, specialty: 6, total: 13 };
export const FORM_URL = "https://forms.cloud.microsoft/r/RTYHD6zzyV";

export type Plan = {
  preferences: Record<GeneralGroup, string[]>;
  electives: string[];
};

export const EMPTY_PLAN: Plan = {
  preferences: { "general-1": [], "general-2": [], "general-3": [] },
  electives: [],
};

export function preferenceCount(group: GeneralGroup): number {
  return group === "general-3" ? 1 : 3;
}

export function storageKey(userId: number): string {
  return `taskly:fifth-year-electives:2027:${userId}`;
}

export function parsePlan(raw: string | null): Plan {
  if (!raw) return EMPTY_PLAN;

  try {
    const stored = JSON.parse(raw) as Partial<Plan> | null;
    const preferences = { ...EMPTY_PLAN.preferences };
    for (const group of GROUPS) {
      const ids = stored?.preferences?.[group];
      if (!Array.isArray(ids)) continue;
      preferences[group] = ids.slice(0, preferenceCount(group)).map((id) => (
        typeof id === "string" && byId.get(id)?.group === group ? id : ""
      ));
    }
    const electives: string[] = [];
    if (Array.isArray(stored?.electives)) {
      for (const id of new Set(stored.electives)) {
        const course = typeof id === "string" ? byId.get(id) : undefined;
        if (course && !isGeneral(course) && !findConflict(electives, course)) {
          electives.push(course.id);
        }
      }
    }
    return { preferences, electives };
  } catch {
    return EMPTY_PLAN;
  }
}

export function isGeneral(course: Course): boolean {
  return course.group.startsWith("general-");
}

export function isDeferred(course: Course): boolean {
  return course.group === "internship" || (course.group === "open" && !course.slot);
}

export function findConflict(electives: string[], course: Course): Course | undefined {
  if (!course.slot) return undefined;
  return electives.map((id) => byId.get(id)).find(
    (selected) => selected && selected.slot === course.slot && selected.id !== course.id,
  );
}

export function selectPreference(plan: Plan, group: GeneralGroup, rank: number, id: string): Plan {
  const ranks = Array.from({ length: preferenceCount(group) }, (_, index) => plan.preferences[group][index] ?? "");
  const previousRank = ranks.indexOf(id);
  const replaced = ranks[rank];
  // Move a ranked course without losing the choice already in the new position.
  for (let index = 0; index < ranks.length; index++) {
    if (ranks[index] === id) ranks[index] = "";
  }
  if (previousRank !== rank && replaced !== id) {
    if (previousRank >= 0) ranks[previousRank] = replaced;
    ranks[rank] = id;
  }
  return { ...plan, preferences: { ...plan.preferences, [group]: ranks } };
}

export function summarizePlan(plan: Plan) {
  const generalChoices = GROUPS.flatMap((group) => {
    const choices = plan.preferences[group].flatMap((id, index) => {
      const course = byId.get(id);
      return course?.group === group ? [{ course, rank: index + 1 }] : [];
    });
    return choices.length ? [{ group, choices, credits: choices[0].course.credits }] : [];
  });
  const electives = COURSES.filter((course) => plan.electives.includes(course.id));
  const general = generalChoices.reduce((total, choice) => total + choice.credits, 0);
  const specialty = electives.reduce((total, course) => total + course.credits, 0);
  const deferred = electives.filter(isDeferred).reduce((total, course) => total + course.credits, 0);
  return { generalChoices, electives, general, specialty, total: general + specialty, deferred };
}
