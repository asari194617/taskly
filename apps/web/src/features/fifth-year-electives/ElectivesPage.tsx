import { useState, type ReactNode } from "react";
import { CalendarDays, Check, ChevronDown, ExternalLink, Plus, X } from "lucide-react";
import { useSearchParams } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useAcademicLinks } from "@/features/academic-links";
import { toast } from "@/hooks/use-toast";
import { CourseDetails, type TimetableLink } from "./CourseDetails";
import { CourseFilters, EMPTY_FILTERS, matchesFilters } from "./CourseFilters";
import {
  COURSES, ELECTIVE_PLAN_YEAR, ELECTIVE_REFERENCE_YEAR, FORM_URL, GROUPS, REQUIREMENTS,
  findConflict, isDeferred, isGeneral, preferenceCount, selectPreference, summarizePlan,
  type Course, type GeneralGroup, type Plan,
} from "./plan";
import { useElectivePlan } from "./useElectivePlan";

const GROUP_LABELS: Record<GeneralGroup, string> = {
  "general-1": "Ⅰ群",
  "general-2": "Ⅱ群",
  "general-3": "Ⅲ群",
};

function CreditMeter({ title, credits, target }: { title: string; credits: number; target: number }) {
  const remaining = Math.max(0, target - credits);
  return (
    <div className="min-w-0 space-y-2 border-border sm:border-l sm:pl-5 sm:first:border-l-0 sm:first:pl-0">
      <dt className="text-xs font-medium text-muted-foreground sm:text-sm">{title}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-2xl font-semibold tabular-nums">{credits}</span>
        <span className="text-xs tabular-nums text-muted-foreground">/ {target}単位</span>
      </dd>
      <dd className="space-y-1">
        <progress
          aria-label={title}
          max={target}
          value={Math.min(credits, target)}
          className="block h-1.5 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary"
        />
        <span className="text-xs font-medium text-primary">{remaining ? `あと ${remaining} 単位` : "達成"}</span>
      </dd>
    </div>
  );
}

function CourseRow({ course, actions, initiallyExpanded = false, timetable }: {
  course: Course;
  actions: ReactNode;
  initiallyExpanded?: boolean;
  timetable?: TimetableLink;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const detailId = `details-${course.id}`;
  return (
    <li>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
        <div className="min-w-28 flex-1">
          <p className="text-sm font-medium">{course.name}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {course.term} · {course.credits}単位
            {course.group === "open" && ` · ${course.syllabus.department}`}
            {course.capacity && ` · 定員${course.capacity}人`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <Button
            variant="ghost" size="icon" aria-expanded={expanded} aria-controls={detailId}
            aria-label={`${course.name}の詳細`} onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown aria-hidden="true" className={expanded ? "rotate-180" : ""} />
          </Button>
        </div>
      </div>
      <div id={detailId} hidden={!expanded}>{expanded && <CourseDetails course={course} timetable={timetable} />}</div>
    </li>
  );
}

function GeneralSection({ group, courses, plan, onChange, focusedCourse, timetables }: {
  group: GeneralGroup;
  courses: Course[];
  plan: Plan;
  onChange: (plan: Plan) => void;
  focusedCourse?: Course;
  timetables: ReadonlyMap<string, TimetableLink>;
}) {
  const english = group === "general-3";
  return (
    <Card className="gap-3 pb-0">
      <CardHeader>
        <h3 className="font-semibold">{GROUP_LABELS[group]} <span className="ml-1 text-xs font-normal text-muted-foreground">{courses[0].term} · {courses[0].credits}単位</span></h3>
        {english && <CardDescription>英語ⅤB・ⅤEは休講。申請方法は学校の別紙を参照。</CardDescription>}
      </CardHeader>
      <ul className="divide-y border-t">
        {courses.map((course) => (
          <CourseRow key={course.id} course={course} initiallyExpanded={course === focusedCourse} timetable={timetables.get(course.id)} actions={
            Array.from({ length: preferenceCount(group) }, (_, rank) => {
              const selected = plan.preferences[group][rank] === course.id;
              const label = english ? "希望" : `第${rank + 1}希望`;
              return (
                <Button
                  key={label} variant={selected ? "default" : "outline"}
                  aria-pressed={selected} aria-label={`${course.name}を${label}にする`}
                  onClick={() => onChange(selectPreference(plan, group, rank, course.id))}
                  className="h-8 px-2 sm:px-3"
                >
                  {label}
                </Button>
              );
            })
          } />
        ))}
      </ul>
    </Card>
  );
}

function SelectedCredits({ plan, onChange, status, retry, reload }: {
  plan: Plan;
  onChange: (plan: Plan) => void;
  status: ReturnType<typeof useElectivePlan>["status"];
  retry: () => void;
  reload: () => void;
}) {
  const { generalChoices, electives, total, deferred } = summarizePlan(plan);

  return (
    <Card id="selected-credits" className="scroll-mt-4 self-start">
      <CardHeader>
        <h2 className="text-base font-semibold">選択した単位</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        {total === 0 ? <p className="text-sm text-muted-foreground">選択した科目はありません。</p> : (
          <ul className="divide-y text-sm">
            {generalChoices.map(({ group, choices, credits }) => (
              <li key={group} className="py-2">
                <p className="flex justify-between gap-2 font-medium">
                  <span>{GROUP_LABELS[group]}</span><span className="shrink-0 tabular-nums">{credits}単位</span>
                </p>
                <ul>{choices.map(({ course, rank }) => (
                  <li key={rank} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                      {group !== "general-3" && `第${rank}希望 `}{course.name}
                    </span>
                    <Button
                      variant="ghost" size="icon-sm"
                      onClick={() => {
                        const preferences = [...plan.preferences[group]];
                        preferences[rank - 1] = "";
                        onChange({ ...plan, preferences: { ...plan.preferences, [group]: preferences } });
                      }}
                      aria-label={`${course.name}の${group === "general-3" ? "希望" : `第${rank}希望`}を外す`}
                    ><X aria-hidden="true" /></Button>
                  </li>
                ))}</ul>
              </li>
            ))}
            {electives.map((course) => (
              <li key={course.id} className="flex items-center gap-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="wrap-break-word">{course.name}</p>
                  <p className="text-xs text-muted-foreground">{course.credits}単位{isDeferred(course) && " · 後日申請"}</p>
                </div>
                <Button
                  variant="ghost" size="icon-sm"
                  onClick={() => onChange({ ...plan, electives: plan.electives.filter((id) => id !== course.id) })}
                  aria-label={`${course.name}を選択から外す`}
                ><X aria-hidden="true" /></Button>
              </li>
            ))}
          </ul>
        )}
        {deferred > 0 && <p className="text-xs text-muted-foreground">今回の申請 {total - deferred}単位 · 後日申請 {deferred}単位</p>}
        {status === "saving" && <p role="status" className="text-xs text-muted-foreground">保存中…</p>}
        {status === "failed" && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-xs text-destructive">選択内容を保存できませんでした。</p>
            <Button variant="outline" size="sm" onClick={retry}>再試行</Button>
          </div>
        )}
        {status === "conflict" && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-xs text-destructive">別の画面で選択内容が更新されました。</p>
            <Button variant="outline" size="sm" onClick={reload}>最新の選択を読み込む</Button>
          </div>
        )}
        <Button asChild size="lg" className="w-full">
          <a href={FORM_URL} target="_blank" rel="noopener noreferrer">
            受講申請フォームへ進む <ExternalLink aria-hidden="true" />
            <span className="sr-only">（別タブ）</span>
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

export default function ElectivesPage() {
  const { plan, status, update, retry, reload } = useElectivePlan();
  const [searchParams, setSearchParams] = useSearchParams();
  const academicLinks = useAcademicLinks();
  const timetables = new Map<string, TimetableLink>();
  for (const { academicYear, courseCode, termId, cohortId, courseId } of academicLinks?.destinations ?? []) {
    if (!courseCode || !cohortId || (academicYear !== ELECTIVE_PLAN_YEAR && academicYear !== ELECTIVE_REFERENCE_YEAR)) continue;
    const current = timetables.get(courseCode);
    if (current && current.year >= academicYear) continue;
    const params = new URLSearchParams({ courseCode, year: String(academicYear), term: termId, cohort: cohortId, course: courseId });
    timetables.set(courseCode, { year: academicYear, href: `/timetable?${params}` });
  }
  const focusedCourse = COURSES.find((course) => course.id === searchParams.get("course_code"));
  const initialTab = !focusedCourse || isGeneral(focusedCourse)
    ? "general"
    : focusedCourse.group === "open" ? "open" : "specialty";

  function electiveRows(courses: Course[]) {
    return courses.map((course) => {
      const selected = plan.electives.includes(course.id);
      const conflict = findConflict(plan.electives, course);
      const conflictMessage = conflict && `「${conflict.name}」と時間割が重なっています。`;
      const button = (
        <Button
          type="button"
          variant={selected ? "secondary" : "outline"}
          className="aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
          onClick={() => {
            if (conflictMessage) {
              toast({
                variant: "destructive",
                className: "bg-popover",
                title: "追加できません",
                description: conflictMessage,
              });
              return;
            }
            update({
              ...plan,
              electives: selected ? plan.electives.filter((id) => id !== course.id) : [...plan.electives, course.id],
            });
          }}
          aria-disabled={conflict ? true : undefined}
          aria-description={conflictMessage || undefined}
          aria-pressed={selected}
          aria-label={`${course.name}${selected ? "を外す" : "を追加"}`}
        >
          {selected ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
          {selected ? "選択中" : "追加"}
        </Button>
      );
      return (
        <CourseRow key={course.id} course={course} initiallyExpanded={course === focusedCourse} timetable={timetables.get(course.id)} actions={conflictMessage ? (
          <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{conflictMessage}</TooltipContent>
          </Tooltip>
        ) : button} />
      );
    });
  }

  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const matchingCourses = focusedCourse ? [focusedCourse] : COURSES.filter((course) => matchesFilters(course, filters));
  const generalGroups = GROUPS.map((group) => ({
    group, courses: matchingCourses.filter((course) => course.group === group),
  })).filter(({ courses }) => courses.length > 0);
  const sections: Record<"specialty" | "open", { title: string; courses: Course[]; description?: string }[]> = {
    specialty: [
      { title: "専門選択科目", courses: matchingCourses.filter((course) => course.group === "specialty") },
      { title: "長期インターンシップ", description: "後日申請の科目", courses: matchingCourses.filter((course) => course.group === "internship") },
    ],
    open: [
      { title: "他学科開放選択科目", courses: matchingCourses.filter((course) => course.slot) },
      { title: "4月以降に申請する科目", courses: matchingCourses.filter((course) => course.group === "open" && isDeferred(course)) },
    ],
  };
  const noResults = <p role="status" className="py-4 text-sm text-muted-foreground">条件に合う科目はありません。</p>;
  const { general, specialty, total } = summarizePlan(plan);
  const generalContent = generalGroups.length > 0 ? (
    <>
      <p className="text-sm text-muted-foreground">各群から1科目のみ履修できます。</p>
      {generalGroups.map(({ group, courses }) => (
        <GeneralSection key={group} group={group} courses={courses} plan={plan} onChange={update} focusedCourse={focusedCourse} timetables={timetables} />
      ))}
    </>
  ) : noResults;

  function electiveContent(tab: "specialty" | "open") {
    const visibleSections = sections[tab].filter(({ courses }) => courses.length > 0);
    return visibleSections.length > 0 ? visibleSections.map(({ title, description, courses }) => (
      <Card key={title} className="gap-3 pb-0">
        <CardHeader>
          <h3 className="font-semibold">{title}</h3>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <ul className="divide-y border-t">
          <TooltipProvider>{electiveRows(courses)}</TooltipProvider>
        </ul>
      </Card>
    )) : noResults;
  }

  return (
    <div lang="ja" className="mx-auto max-w-6xl space-y-6 pb-8 sm:px-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-5">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">5年次の選択科目</h1>
        <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
          <CalendarDays aria-hidden="true" /> 申請締切 2027年1月8日（金）
        </Badge>
      </header>
      {status === "loading" ? (
        <p role="status" className="text-sm text-muted-foreground">読み込み中…</p>
      ) : status === "unavailable" ? (
        <Alert variant="destructive">
          <AlertDescription>
            選択内容を読み込めませんでした。
            <Button variant="outline" size="sm" onClick={() => void reload()}>再試行</Button>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Card className="gap-3">
            <CardHeader><h2 className="text-base font-semibold">単位数</h2></CardHeader>
            <CardContent>
              <dl aria-live="polite" className="grid grid-cols-3 gap-3 sm:gap-5">
                <CreditMeter title="一般選択" credits={general} target={REQUIREMENTS.general} />
                <CreditMeter title="専門選択" credits={specialty} target={REQUIREMENTS.specialty} />
                <CreditMeter title="選択合計" credits={total} target={REQUIREMENTS.total} />
              </dl>
            </CardContent>
          </Card>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
            {focusedCourse ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button variant="outline" onClick={() => setSearchParams((current) => {
                    const next = new URLSearchParams(current);
                    next.delete("course_code");
                    return next;
                  })}>すべての選択科目を表示</Button>
                  <Button asChild variant="ghost" className="lg:hidden"><a href="#selected-credits">選択した単位へ</a></Button>
                </div>
                {initialTab === "general" ? generalContent : electiveContent(initialTab)}
              </div>
            ) : (
              <Tabs defaultValue="general" className="gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <TabsList aria-label="科目区分">
                    <TabsTrigger value="general">一般選択</TabsTrigger>
                    <TabsTrigger value="specialty">専門選択</TabsTrigger>
                    <TabsTrigger value="open">他学科開放</TabsTrigger>
                  </TabsList>
                  <div className="flex items-center justify-between gap-2 max-sm:w-full sm:ml-auto">
                    <CourseFilters filters={filters} onChange={setFilters} />
                    <Button asChild variant="ghost" className="lg:hidden"><a href="#selected-credits">選択した単位へ</a></Button>
                  </div>
                </div>
                <TabsContent value="general" className="space-y-4">{generalContent}</TabsContent>
                {(["specialty", "open"] as const).map((tab) => (
                  <TabsContent key={tab} value={tab} className="space-y-4">
                    {electiveContent(tab)}
                  </TabsContent>
                ))}
              </Tabs>
            )}
            <SelectedCredits plan={plan} onChange={update} status={status} retry={() => void retry()} reload={() => void reload()} />
          </div>
        </>
      )}
    </div>
  );
}
