import { useEffect, useState } from "react";
import { CalendarDays, Check, ClipboardList, ExternalLink, Plus, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { gql } from "@/lib/graphql";
import { CourseDetails, SLOT_LABELS } from "./CourseDetails";
import {
  COURSES, EMPTY_PLAN, FORM_URL, GROUPS, REQUIREMENTS,
  findConflict, isDeferred, parsePlan, preferenceCount, storageKey, summarizePlan,
  type Course, type GeneralGroup, type Plan,
} from "./plan";

const GROUP_LABELS: Record<GeneralGroup, string> = {
  "general-1": "Ⅰ群",
  "general-2": "Ⅱ群",
  "general-3": "Ⅲ群",
};

const CATEGORIES = [
  { id: "general", label: "一般選択" },
  { id: "specialty", label: "専門選択" },
  { id: "open", label: "他学科開放" },
] as const;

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
        <span className="text-xs font-medium text-primary">
          {remaining ? `あと ${remaining} 単位` : "達成"}
        </span>
      </dd>
    </div>
  );
}

function CourseRow({
  course,
  preference,
  selected,
  conflict,
  onToggle,
}: {
  course: Course;
  preference?: string;
  selected?: boolean;
  conflict?: Course;
  onToggle?: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:flex-nowrap sm:px-5">
      <div className="min-w-44 flex-1">
        <p className="font-medium">{course.name}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {course.term} · {course.credits}単位
          {course.slot && ` · ${SLOT_LABELS[course.slot]}`}
          {course.group === "open" && ` · ${course.syllabus.department}`}
          {course.capacity && ` · 定員${course.capacity}人`}
        </p>
        {conflict && <p className="mt-1 text-xs text-muted-foreground">{conflict.name}と同じ開講枠</p>}
      </div>
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
        {preference && <Badge variant="secondary">{preference}</Badge>}
        <CourseDetails course={course} />
        {onToggle && (
          <Button
            variant={selected ? "secondary" : "outline"}
            type="button"
            onClick={onToggle}
            disabled={Boolean(conflict)}
            aria-pressed={selected}
            aria-label={`${course.name}${selected ? "を外す" : "を追加"}`}
          >
            {selected ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
            {selected ? "選択中" : "追加"}
          </Button>
        )}
      </div>
    </li>
  );
}

function GeneralSection({
  group, preferences, onChange,
}: {
  group: GeneralGroup;
  preferences: string[];
  onChange: (index: number, value: string) => void;
}) {
  const courses = COURSES.filter((course) => course.group === group);
  const isEnglish = group === "general-3";
  return (
    <Card className="gap-3 pb-0">
      <CardHeader>
        <h3 className="font-semibold">{GROUP_LABELS[group]} <span className="ml-1 text-xs font-normal text-muted-foreground">{courses[0].term} · {courses[0].credits}単位</span></h3>
        <CardDescription>{isEnglish
          ? "希望科目は1科目です。英語Ⅴの申請方法は学校の別紙をご確認ください。ⅤB・ⅤEは令和9年度休講です。"
          : "第3希望まで入力してください。履修できるのは群ごとに1科目です。"}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {Array.from({ length: preferenceCount(group) }, (_, index) => {
            const id = `${group}-preference-${index}`;
            return (
              <div key={id} className="flex min-w-0 items-center gap-2 sm:block sm:space-y-1.5">
                <Label htmlFor={id} className="shrink-0 text-xs">{isEnglish ? "希望科目" : `第${index + 1}希望`}</Label>
                <Select value={preferences[index] || "none"} onValueChange={(value) => onChange(index, value === "none" ? "" : value)}>
                  <SelectTrigger id={id} className="min-w-0 flex-1 sm:w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{index === 0 ? "希望しない" : "未選択"}</SelectItem>
                    {courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
      </CardContent>
      <ul className="divide-y border-t">
        {courses.map((course) => (
          <CourseRow
            key={course.id}
            course={course}
            preference={preferences
              .flatMap((id, index) => id === course.id ? [isEnglish ? "希望" : `第${index + 1}希望`] : [])
              .join("・") || undefined}
          />
        ))}
      </ul>
    </Card>
  );
}

function PlanSummary({ plan, onRemove, saved }: {
  plan: Plan;
  onRemove: (course: Course) => void;
  saved: boolean;
}) {
  const { firstChoices, electives, total, deferred } = summarizePlan(plan);
  const selected = [...firstChoices, ...electives];
  const unfinished = GROUPS.slice(0, 2).filter((group) => {
    const ids = plan.preferences[group];
    return ids.some(Boolean) && new Set(ids.filter(Boolean)).size !== preferenceCount(group);
  });

  return (
    <Card id="elective-plan" className="scroll-mt-4 self-start lg:sticky lg:top-4">
      <CardHeader>
        <h2 className="flex items-center gap-2 text-base font-semibold"><ClipboardList className="size-4 text-primary" aria-hidden="true" /> 履修プラン</h2>
        <CardDescription>{saved ? "選択内容はこのブラウザーに保存されます。" : "保存できませんでした。このページを閉じると変更が失われます。"}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
          <span>5年次の合計（必修{REQUIREMENTS.required}単位込み）</span>
          <span className="shrink-0 font-semibold tabular-nums">{total + REQUIREMENTS.required}単位</span>
        </div>
        {selected.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">希望する科目を選ぶと、ここに追加されます。</p>
        ) : (
          <ul className="max-h-72 divide-y overflow-y-auto">
            {selected.map((course) => {
              const group = GROUPS.find((group) => group === course.group);
              const alternatives = group && plan.preferences[group].slice(1).map((id, index) => ({
                rank: index + 2, course: COURSES.find((item) => item.id === id),
              }));
              return (
                <li key={course.id} className="flex items-center gap-2 py-1.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="wrap-break-word">{course.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {course.credits}単位{group && ` · ${GROUP_LABELS[group]}`}{isDeferred(course) && " · 後日申請"}
                    </p>
                    {alternatives && alternatives.map(({ rank, course }) => course && (
                      <p key={rank} className="text-xs text-muted-foreground">第{rank}希望 {course.name}</p>
                    ))}
                  </div>
                  <Button variant="ghost" size="icon-sm" onClick={() => onRemove(course)} aria-label={`${course.name}を履修プランから外す`}>
                    <X aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {deferred > 0 && (
          <p className="text-xs leading-relaxed text-muted-foreground">後日申請の{deferred}単位を含みます。今回のフォーム対象は{total - deferred}単位です。</p>
        )}
        {unfinished.length > 0 && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {unfinished.map((group) => GROUP_LABELS[group]).join("・")}の希望順位を確認してください。第2・第3希望がない場合や第1〜第3希望が同じ場合、定員超過時に別の科目へ割り振られることがあります。
          </p>
        )}
        <Button asChild size="lg" className="w-full">
          <a href={FORM_URL} target="_blank" rel="noopener noreferrer">
            受講申請フォームへ進む <ExternalLink aria-hidden="true" />
            <span className="sr-only">（別タブ）</span>
          </a>
        </Button>
        <p className="text-xs leading-relaxed text-muted-foreground">履修を申請するには、学校のフォームに希望科目を入力して送信してください。</p>
      </CardContent>
    </Card>
  );
}

export default function ElectivesPage() {
  const [accountStorageKey, setAccountStorageKey] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [plan, setPlan] = useState(EMPTY_PLAN);
  const [saved, setSaved] = useState(true);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("general");

  useEffect(() => {
    const controller = new AbortController();
    gql<{ me: { id: number } }>("query{ me{ id } }", undefined, {
      signal: controller.signal, redirectOnUnauthorized: false,
    }).then(({ me }) => {
      if (controller.signal.aborted) return;
      if (!me?.id) throw new Error("Missing session");
      const accountKey = storageKey(me.id);
      try {
        setPlan(parsePlan(localStorage.getItem(accountKey)));
      } catch {
        setSaved(false);
      }
      setAccountStorageKey(accountKey);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!accountStorageKey) return;
    function sync(event: StorageEvent) {
      if (event.key === accountStorageKey || event.key === null) {
        setPlan(parsePlan(event.key === null ? null : event.newValue));
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [accountStorageKey]);

  function update(next: Plan) {
    if (!accountStorageKey) return;
    setPlan(next);
    try {
      localStorage.setItem(accountStorageKey, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }

  function changePreference(group: GeneralGroup, index: number, value: string) {
    const preferences = [...plan.preferences[group]];
    while (preferences.length <= index) preferences.push("");
    preferences[index] = value;
    update({ ...plan, preferences: { ...plan.preferences, [group]: preferences } });
  }

  function toggle(course: Course) {
    if (findConflict(plan.electives, course)) return;
    const electives = plan.electives.includes(course.id)
      ? plan.electives.filter((id) => id !== course.id)
      : [...plan.electives, course.id];
    update({ ...plan, electives });
  }

  function remove(course: Course) {
    const { group } = course;
    if (group === "general-1" || group === "general-2" || group === "general-3") {
      changePreference(group, 0, "");
    } else {
      toggle(course);
    }
  }

  function electiveRows(courses: Course[]) {
    return courses.map((course) => (
      <CourseRow
        key={course.id}
        course={course}
        selected={plan.electives.includes(course.id)}
        conflict={findConflict(plan.electives, course)}
        onToggle={() => toggle(course)}
      />
    ));
  }

  const { general, specialty, total } = summarizePlan(plan);
  return (
    <div lang="ja" className="mx-auto max-w-6xl space-y-6 pb-8 sm:px-2">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-5">
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">長岡高専 電子制御工学科 · 令和9年度</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">5年次の選択科目</h1>
        </div>
        <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
          <CalendarDays aria-hidden="true" /> 受講申請締切 2027年1月8日（金）
        </Badge>
      </header>
      {!accountStorageKey ? (
        failed ? (
          <Alert variant="destructive"><AlertDescription>セッションを確認できません。ページを再読み込みしてください。</AlertDescription></Alert>
        ) : <p role="status" className="text-sm text-muted-foreground">履修プランを読み込み中…</p>
      ) : (
        <>
          <Card className="gap-3">
            <CardHeader><h2 className="text-base font-semibold">選択単位の見込み</h2></CardHeader>
            <CardContent>
              <dl aria-live="polite" className="grid grid-cols-3 gap-3 sm:gap-5">
                <CreditMeter title="一般選択" credits={general} target={REQUIREMENTS.general} />
                <CreditMeter title="専門選択" credits={specialty} target={REQUIREMENTS.specialty} />
                <CreditMeter title="選択合計" credits={total} target={REQUIREMENTS.total} />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">一般は各群の第1希望で計算しています。受講確定は学校のTeamsでご確認ください。</p>
            </CardContent>
          </Card>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <section aria-label="科目一覧" className="space-y-4">
              <nav aria-label="科目区分" className="flex flex-wrap items-center gap-1.5">
                {CATEGORIES.map(({ id, label }) => (
                  <Button
                    key={id} type="button" size="lg" aria-pressed={category === id}
                    variant={category === id ? "default" : "outline"} onClick={() => setCategory(id)}
                  >
                    {label}
                  </Button>
                ))}
                <Button asChild variant="ghost" className="ml-auto lg:hidden"><a href="#elective-plan">履修プランへ</a></Button>
              </nav>
              {category === "general" && GROUPS.map((group) => (
                <GeneralSection key={group} group={group} preferences={plan.preferences[group]} onChange={(index, value) => changePreference(group, index, value)} />
              ))}
              {category !== "general" && (
                <Card className="gap-3 pb-0">
                  <CardHeader>
                    <h3 className="font-semibold">{category === "open" ? "他学科開放選択科目" : "専門選択科目"}</h3>
                    {category === "open" && <CardDescription>前期は水曜3・4限、後期は火曜5・6限。自学科の科目を含め、同じ開講枠からは1科目を選べます。</CardDescription>}
                  </CardHeader>
                  <ul className="divide-y border-t">
                    {electiveRows(COURSES.filter((course) => category === "open" ? Boolean(course.slot) : course.group === category))}
                  </ul>
                </Card>
              )}
              {category !== "general" && (
                <Card className="gap-3 pb-0">
                  <CardHeader>
                    <h3 className="font-semibold">{category === "open" ? "4月以降に申請する科目" : "長期インターンシップ"}</h3>
                    <CardDescription>{category === "open"
                      ? "自学科の線形制御とコンピュータネットワークは「専門選択」から選べます。"
                      : "後日申請の科目です。履修プランの見込みに加えられます。"}</CardDescription>
                  </CardHeader>
                  <ul className="divide-y border-t">
                    {electiveRows(COURSES.filter((course) => isDeferred(course) && course.group === (category === "open" ? "open" : "internship")))}
                  </ul>
                </Card>
              )}
            </section>
            <PlanSummary plan={plan} onRemove={remove} saved={saved} />
          </div>
        </>
      )}
    </div>
  );
}
