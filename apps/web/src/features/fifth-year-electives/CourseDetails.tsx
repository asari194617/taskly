import { BookOpen, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Course } from "./plan";

export const SLOT_LABELS = { front: "水曜 3・4限", back: "火曜 5・6限" };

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

export function CourseDetails({ course }: { course: Course }) {
  const { syllabus } = course;
  const note = enrollmentNotes[course.id];
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" aria-label={`${course.name}の詳細`}>
          <BookOpen aria-hidden="true" /> 詳細
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-lg" lang="ja">
        <DialogHeader className="pr-9">
          <DialogTitle className="text-xl leading-snug">{course.name}</DialogTitle>
          <DialogDescription>令和8年度（2026年度）シラバス</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{course.term}</Badge>
          <Badge variant="secondary">{course.credits}単位</Badge>
          <Badge variant="secondary">{course.selfStudy ? "学修単位" : "履修単位"}</Badge>
          {course.slot && <Badge variant="outline">{SLOT_LABELS[course.slot]}</Badge>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-muted/60 p-4">
          <dt className="text-muted-foreground">開講学科</dt><dd>{syllabus.department}</dd>
          <dt className="text-muted-foreground">授業形式</dt><dd>{syllabus.format}</dd>
          <dt className="text-muted-foreground">担当教員</dt><dd>{syllabus.instructors.join("、") || "記載なし"}</dd>
          {course.capacity && <><dt className="text-muted-foreground">令和9年度定員</dt><dd>{course.capacity}人</dd></>}
        </dl>
        <section className="space-y-1.5">
          <h3 className="font-semibold">授業の概要</h3>
          <p className="leading-relaxed">{syllabus.summary ?? "提供されたシラバスには授業の概要が記載されていません。"}</p>
        </section>
        {syllabus.evaluation && (
          <section className="space-y-2">
            <h3 className="font-semibold">評価割合</h3>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {Object.entries(syllabus.evaluation).map(([method, ratio]) => (
                <div key={method} className="contents">
                  <dt>{method}</dt><dd className="tabular-nums">{ratio}%</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {(note || course.programs) && (
          <section className="space-y-1.5">
            <h3 className="font-semibold">履修上の注意</h3>
            {note && <p className="text-muted-foreground">{note}</p>}
            {course.programs && (
              <p className="text-muted-foreground">
                {course.programs.map((program) => PROGRAMS[program]).join("・")}プログラムの対象科目です。
              </p>
            )}
          </section>
        )}
        <Button asChild variant="outline" className="justify-self-start">
          <a href={syllabus.url} target="_blank" rel="noopener noreferrer">
            公式シラバス（別タブ） <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
