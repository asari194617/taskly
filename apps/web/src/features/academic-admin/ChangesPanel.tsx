import { useState } from "react";
import { Input } from "@/components/ui/input";
import type { Lesson } from "@/features/academic/api";
import type { DayRule, LessonOverride, Term } from "./api";
import { EditDialog, Field, SelectField } from "./controls";
import {
  CohortField,
  CollectionHeader,
  DateField,
  RowActions,
  RowTable,
  TimeField,
  WeekdayField,
  formText,
  saveRow,
  weekdayLabel,
  type SaveTerm,
} from "./rows";

type Editor =
  | { mode: "rule"; item?: DayRule }
  | { mode: "override"; item?: LessonOverride }
  | { mode: "delete-rule"; item: DayRule }
  | { mode: "delete-override"; item: LessonOverride };

function ruleKey(item: DayRule) {
  return `${item.date}/${item.cohortId ?? ""}`;
}

function overrideKey(item: LessonOverride) {
  return `${item.date}/${item.lessonId}`;
}

function OverrideFields({
  term,
  item,
  describeLesson,
}: {
  term: Term;
  item?: LessonOverride;
  describeLesson: (lesson: Lesson) => string;
}) {
  const [date, setDate] = useState(item?.date ?? "");
  const [lessonId, setLessonId] = useState(item?.lessonId ?? "");
  const [cancelled, setCancelled] = useState(Boolean(item?.cancelled));
  const selectedWeekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const commonDay = term.dayRules.find((rule) => rule.date === date && !rule.cohortId)?.weekday;
  const classDays = new Map(term.dayRules.filter((rule) => rule.date === date && rule.cohortId)
    .map((rule) => [rule.cohortId, rule.weekday]));
  const choices = date ? term.lessons.filter((lesson) =>
    (classDays.get(lesson.cohortId) ?? commonDay ?? selectedWeekday) === lesson.weekday,
  ) : [];

  return (
    <>
      <DateField
        name="date" label="変更前の授業日" value={date} term={term}
        onChange={(value) => { setDate(value); setLessonId(""); }}
      />
      <SelectField label="変更する授業" name="lessonId" required value={lessonId} onChange={(event) => setLessonId(event.target.value)}>
        <option value="" disabled>{date ? "授業を選択してください" : "授業日を選択してください"}</option>
        {choices.map((lesson) => <option key={lesson.id} value={lesson.id}>{describeLesson(lesson)}</option>)}
      </SelectField>
      {date && !choices.length && <p className="text-sm text-muted-foreground">この日に予定されている授業はありません。</p>}
      <label className="flex w-fit items-center gap-2 text-sm">
        <input
          name="cancelled" type="checkbox" checked={cancelled}
          onChange={(event) => setCancelled(event.target.checked)} className="size-4 accent-primary"
        />
        休講にする
      </label>
      <fieldset disabled={cancelled} className="grid grid-cols-2 gap-3">
        <DateField name="moveTo" label="振替日" value={item?.moveTo} term={term} required={false} />
        <Field label="変更後の教室">
          <Input name="room" defaultValue={item?.room} maxLength={255} className="h-9 rounded-md" />
        </Field>
        <TimeField name="startsAt" label="変更後の開始時刻" value={item?.startsAt} />
        <TimeField name="endsAt" label="変更後の終了時刻" value={item?.endsAt} />
      </fieldset>
      <Field label="理由">
        <Input name="reason" defaultValue={item?.reason} maxLength={255} className="h-9 rounded-md" />
      </Field>
    </>
  );
}

export function ChangesPanel({ term, save }: { term: Term; save: SaveTerm }) {
  const [editor, setEditor] = useState<Editor>();
  const [cohort, setCohort] = useState("");
  const names = new Map(term.cohorts.map((item) => [item.id, item.name]));
  const courses = new Map(term.courses.map((item) => [item.id, item.name]));
  const lessons = new Map(term.lessons.map((item) => [item.id, item]));
  const describeLesson = (lesson: Lesson) =>
    `${names.get(lesson.cohortId) ?? lesson.cohortId} ${lesson.period} ${courses.get(lesson.courseId) ?? lesson.courseId}`;
  const overrideLesson = (item: LessonOverride) => {
    const lesson = lessons.get(item.lessonId);
    return lesson ? describeLesson(lesson) : item.lessonId;
  };
  const rules = term.dayRules.filter((item) => !cohort || !item.cohortId || item.cohortId === cohort)
    .sort((left, right) => left.date.localeCompare(right.date));
  const overrides = term.overrides.filter((item) => !cohort || lessons.get(item.lessonId)?.cohortId === cohort)
    .sort((left, right) => left.date.localeCompare(right.date));

  return (
    <section className="space-y-6">
      <div className="max-w-64">
        <SelectField label="クラスで絞り込み" value={cohort} onChange={(event) => setCohort(event.target.value)}>
          <option value="">全クラス</option>
          {term.cohorts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </SelectField>
      </div>
      <section className="space-y-3">
        <CollectionHeader title="一日の時間割" addLabel="日程変更を追加" onAdd={() => setEditor({ mode: "rule" })}>
          指定日の授業を休みにするか、別の曜日の時間割に切り替えます。
        </CollectionHeader>
        <RowTable
          key={cohort}
          label="日程変更"
          items={rules}
          columns={["日付", "対象", "時間割", "理由"]}
          empty="日程変更は登録されていません。"
          rowId={ruleKey}
          cells={(item) => [
            <span className="whitespace-nowrap tabular-nums">{item.date}</span>,
            item.cohortId ? names.get(item.cohortId) ?? item.cohortId : "全クラス",
            weekdayLabel(item.weekday),
            item.reason || "—",
          ]}
          actions={(item) => (
            <RowActions
              name={`${item.date}の日程変更`}
              onEdit={() => setEditor({ mode: "rule", item })}
              onDelete={() => setEditor({ mode: "delete-rule", item })}
            />
          )}
        />
      </section>
      <section className="space-y-3">
        <CollectionHeader
          title="授業ごとの変更" addLabel="授業変更を追加" disabled={!term.lessons.length}
          onAdd={() => setEditor({ mode: "override" })}
        >
          授業単位で休講、振替、時刻、教室を変更します。
        </CollectionHeader>
        <RowTable
          key={cohort}
          label="授業変更"
          items={overrides}
          columns={["変更前の日付", "授業", "変更内容", "理由"]}
          empty="授業変更は登録されていません。"
          rowId={overrideKey}
          cells={(item) => [
            <span className="whitespace-nowrap tabular-nums">{item.date}</span>,
            <span className="font-medium">{overrideLesson(item)}</span>,
            item.cancelled ? "休講" : [
              item.moveTo && `${item.moveTo}に振替`,
              item.startsAt && item.endsAt && `${item.startsAt}〜${item.endsAt}`,
              item.room && `教室 ${item.room}`,
            ].filter(Boolean).join(" / ") || "注記",
            item.reason || "—",
          ]}
          actions={(item) => (
            <RowActions
              name={`${item.date} ${overrideLesson(item)}の変更`}
              onEdit={() => setEditor({ mode: "override", item })}
              onDelete={() => setEditor({ mode: "delete-override", item })}
            />
          )}
        />
      </section>
      {editor?.mode === "rule" && (
        <EditDialog
          title={editor.item ? "日程変更を編集" : "日程変更を追加"}
          description="クラス別の指定は、同じ日の全クラスの指定より優先されます。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const next: DayRule = {
              date: formText(form, "date"),
              cohortId: formText(form, "cohortId") || undefined,
              weekday: Number(formText(form, "weekday")),
              reason: formText(form, "reason") || undefined,
            };
            const original = editor.item;
            const rows = saveRow(term.dayRules, next, (item) => Boolean(original && ruleKey(item) === ruleKey(original)));
            await save({ ...term, dayRules: rows });
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <DateField name="date" label="日付" value={editor.item?.date} term={term} />
            <CohortField cohorts={term.cohorts} defaultValue={editor.item ? editor.item.cohortId : cohort} optional />
          </div>
          <WeekdayField defaultValue={editor.item?.weekday ?? 0} includeClosed />
          <Field label="理由">
            <Input name="reason" defaultValue={editor.item?.reason} maxLength={255} className="h-9 rounded-md" />
          </Field>
        </EditDialog>
      )}
      {editor?.mode === "override" && (
        <EditDialog
          title={editor.item ? "授業変更を編集" : "授業変更を追加"}
          description="変更する項目だけ入力します。時刻を変更するときは開始時刻と終了時刻を入力してください。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const next: LessonOverride = {
              lessonId: formText(form, "lessonId"),
              date: formText(form, "date"),
              moveTo: formText(form, "moveTo") || undefined,
              startsAt: formText(form, "startsAt") || undefined,
              endsAt: formText(form, "endsAt") || undefined,
              room: formText(form, "room") || undefined,
              reason: formText(form, "reason") || undefined,
              cancelled: form.has("cancelled"),
            };
            if (!next.cancelled && !next.moveTo && !next.startsAt && !next.endsAt && !next.room && !next.reason) {
              throw new Error("変更内容または理由を入力してください。");
            }
            const original = editor.item;
            const rows = saveRow(term.overrides, next, (item) => Boolean(original && overrideKey(item) === overrideKey(original)));
            await save({ ...term, overrides: rows });
          }}
        >
          <OverrideFields term={term} item={editor.item} describeLesson={describeLesson} />
        </EditDialog>
      )}
      {editor?.mode === "delete-rule" && (
        <EditDialog
          title="日程変更を削除"
          description={`${editor.item.date}に適用する曜日・休業日の指定を取り消します。`}
          submitLabel="日程変更を削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, dayRules: term.dayRules.filter((item) => ruleKey(item) !== ruleKey(editor.item)) })}
        />
      )}
      {editor?.mode === "delete-override" && (
        <EditDialog
          title="授業変更を削除"
          description={`${editor.item.date}の${overrideLesson(editor.item)}の変更を取り消します。`}
          submitLabel="授業変更を削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, overrides: term.overrides.filter((item) => overrideKey(item) !== overrideKey(editor.item)) })}
        />
      )}
    </section>
  );
}
