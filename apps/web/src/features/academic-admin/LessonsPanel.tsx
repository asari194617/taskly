import { useState } from "react";
import { Input } from "@/components/ui/input";
import type { Lesson } from "@/features/academic/api";
import type { Term } from "./api";
import { EditDialog, Field, SelectField } from "./controls";
import {
  CohortField,
  CollectionHeader,
  RowActions,
  RowTable,
  TimeField,
  WeekdayField,
  formText,
  saveRow,
  weekdayLabel,
  type SaveTerm,
} from "./rows";

type Editor = { mode: "add" } | { mode: "edit" | "delete"; lesson: Lesson };

export function LessonsPanel({ term, save }: { term: Term; save: SaveTerm }) {
  const [editor, setEditor] = useState<Editor>();
  const [cohort, setCohort] = useState("");
  const [weekday, setWeekday] = useState("");
  const [query, setQuery] = useState("");
  const courseNames = new Map(term.courses.map((course) => [course.id, course.name]));
  const cohortNames = new Map(term.cohorts.map((item) => [item.id, item.name]));
  const search = query.trim().normalize("NFKC").toLocaleLowerCase();
  const lessons = term.lessons.filter((lesson) =>
    (!cohort || lesson.cohortId === cohort) &&
    (!weekday || lesson.weekday === Number(weekday)) &&
    [courseNames.get(lesson.courseId), lesson.room].some(
      (name) => (name ?? "").normalize("NFKC").toLocaleLowerCase().includes(search),
    )
  ).sort((left, right) => left.weekday - right.weekday || left.startsAt.localeCompare(right.startsAt));
  const lesson = editor?.mode === "edit" ? editor.lesson : undefined;
  const courses = [...term.courses].sort((left, right) => left.name.localeCompare(right.name, "ja"));

  return (
    <section className="space-y-4">
      <CollectionHeader
        title="基本時間割"
        addLabel="授業を追加"
        onAdd={() => setEditor({ mode: "add" })}
        disabled={!term.cohorts.length || !term.courses.length}
      >
        学期内で毎週繰り返す授業を管理します。
      </CollectionHeader>
      <div className="grid gap-3 sm:grid-cols-[minmax(8rem,1fr)_minmax(7rem,0.7fr)_minmax(12rem,2fr)]">
        <SelectField label="クラスで絞り込み" value={cohort} onChange={(event) => setCohort(event.target.value)}>
          <option value="">全クラス</option>
          {term.cohorts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </SelectField>
        <SelectField label="曜日で絞り込み" value={weekday} onChange={(event) => setWeekday(event.target.value)}>
          <option value="">全曜日</option>
          {Array.from({ length: 7 }, (_, index) => (
            <option key={index + 1} value={index + 1}>{weekdayLabel(index + 1)}</option>
          ))}
        </SelectField>
        <Field label="授業を検索">
          <Input
            type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="科目名・教室" className="h-9 rounded-md"
          />
        </Field>
      </div>
      <RowTable
        key={JSON.stringify([cohort, weekday, search])}
        label="基本時間割"
        items={lessons}
        columns={["曜日・時限", "クラス", "科目", "時刻", "教室"]}
        empty={term.cohorts.length && term.courses.length
          ? "条件に合う授業がありません。"
          : "授業を追加するには、学期設定でクラスを作り、科目を登録してください。"}
        rowId={(row) => row.id}
        cells={(row) => [
          <span className="whitespace-nowrap">{weekdayLabel(row.weekday)} {row.period}</span>,
          cohortNames.get(row.cohortId) || row.cohortId,
          <span className="font-medium">{courseNames.get(row.courseId) || row.courseId}</span>,
          <span className="whitespace-nowrap tabular-nums">
            {row.startsAt && row.endsAt ? `${row.startsAt}〜${row.endsAt}` : "未指定"}
          </span>,
          row.room || "—",
        ]}
        actions={(row) => (
          <RowActions
            name={`${cohortNames.get(row.cohortId) ?? row.cohortId} ${weekdayLabel(row.weekday)} ${row.period} ${courseNames.get(row.courseId) ?? "授業"}`}
            onEdit={() => setEditor({ mode: "edit", lesson: row })}
            onDelete={() => setEditor({ mode: "delete", lesson: row })}
          />
        )}
      />
      {editor && editor.mode !== "delete" && (
        <EditDialog
          title={lesson ? "授業を編集" : "授業を追加"}
          description="この学期の基本時間割に反映します。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const row: Lesson = {
              id: lesson?.id ?? crypto.randomUUID(),
              cohortId: formText(form, "cohortId"),
              courseId: formText(form, "courseId"),
              weekday: Number(formText(form, "weekday")),
              period: formText(form, "period"),
              startsAt: formText(form, "startsAt"),
              endsAt: formText(form, "endsAt"),
              room: formText(form, "room") || undefined,
            };
            await save({ ...term, lessons: saveRow(term.lessons, row, (item) => item.id === row.id) });
          }}
        >
          <SelectField label="科目" name="courseId" defaultValue={lesson?.courseId || ""} required>
            <option value="" disabled>科目を選択してください</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}{course.courseCode ? `（${course.courseCode}）` : ""}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-2 gap-3">
            <CohortField cohorts={term.cohorts} defaultValue={lesson?.cohortId ?? cohort} />
            <WeekdayField defaultValue={lesson?.weekday || Number(weekday) || 1} />
            <Field label="時限">
              <Input name="period" placeholder="例 1・2限" maxLength={40} defaultValue={lesson?.period} required className="h-9 rounded-md" />
            </Field>
            <Field label="教室">
              <Input name="room" defaultValue={lesson?.room} className="h-9 rounded-md" />
            </Field>
            <TimeField name="startsAt" label="開始時刻" value={lesson?.startsAt} />
            <TimeField name="endsAt" label="終了時刻" value={lesson?.endsAt} />
          </div>
        </EditDialog>
      )}
      {editor?.mode === "delete" && (
        <EditDialog
          title="授業を削除"
          description={`${courseNames.get(editor.lesson.courseId) ?? "授業"}（${weekdayLabel(editor.lesson.weekday)} ${editor.lesson.period}）を基本時間割から削除します。`}
          submitLabel="授業を削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, lessons: term.lessons.filter((item) => item.id !== editor.lesson.id) })}
        />
      )}
    </section>
  );
}
