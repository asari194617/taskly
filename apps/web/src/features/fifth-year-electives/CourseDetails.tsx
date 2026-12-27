import { CalendarDays, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ELECTIVE_PLAN_YEAR, type Course } from "./plan";

const PROGRAMS = {
  vanguard: "ヴァンガード・エンジニア育成",
  system: "システムデザイン教育",
  entrepreneur: "アントレプレナー育成",
};

const enrollmentNotes: Record<string, string> = {
  "14-0116": "4年次に「材料力学Ⅰ」を履修していることが望ましい科目です。",
  "17-0026": "4年次にこの科目の単位を修得した場合、5年次には受講できません。",
  "16-0105": "定員を超えた場合、環境都市工学科の5年生が優先されます。",
};

export type TimetableLink = { year: number; href: string };

export function CourseDetails({ course, timetable }: { course: Course; timetable?: TimetableLink }) {
  const { syllabus } = course;
  const note = enrollmentNotes[course.id];
  return (
    <div className="grid gap-4 border-t bg-muted/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">令和8年度シラバス</h4>
        <Badge variant="outline">{syllabus.format}</Badge>
        <Badge variant="outline">{course.selfStudy ? "学修単位" : "履修単位"}</Badge>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2">
          <h5 className="text-sm font-medium">授業の概要</h5>
          <p className="text-sm leading-relaxed">{syllabus.summary ?? "概要の記載なし"}</p>
          <p className="text-xs text-muted-foreground">{syllabus.instructors.join("、") || "担当教員の記載なし"}</p>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
          {course.programs && (
            <p className="text-xs text-muted-foreground">
              {course.programs.map((program) => PROGRAMS[program]).join("・")}プログラムの対象科目
            </p>
          )}
        </section>
        {syllabus.evaluation && (
          <section className="space-y-2">
            <h5 className="text-sm font-medium">評価割合</h5>
            <dl className="space-y-2">
              {Object.entries(syllabus.evaluation).map(([method, ratio]) => (
                <div key={method} className="grid grid-cols-[minmax(0,1fr)_minmax(2rem,1fr)_3rem] items-center gap-2 text-xs">
                  <dt>{method}</dt>
                  <dd aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-primary/10">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${ratio}%` }} />
                  </dd>
                  <dd className="text-right tabular-nums">{ratio}%</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href={syllabus.url} target="_blank" rel="noopener noreferrer">
            公式シラバス <ExternalLink aria-hidden="true" /><span className="sr-only">（別タブ）</span>
          </a>
        </Button>
        {timetable && (
          <Button asChild variant="outline">
            <a href={timetable.href}>
              <CalendarDays aria-hidden="true" />
              {timetable.year === ELECTIVE_PLAN_YEAR ? "時間割を見る" : `${timetable.year}年度の時間割（参考）`}
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
