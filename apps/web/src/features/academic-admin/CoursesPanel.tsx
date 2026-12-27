import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Course } from "@/features/academic/api";
import { gql } from "@/lib/graphql";
import type { Term } from "./api";
import { EditDialog, Field, SelectField } from "./controls";
import { CollectionHeader, RowActions, RowTable, formText, saveRow, type SaveTerm } from "./rows";

type Editor = { mode: "add" } | { mode: "edit" | "delete"; course: Course };
type Subject = { id: number; name_ja: string };

function listFrom(form: FormData, field: string) {
  return formText(form, field).split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
}

export function CoursesPanel({ term, save }: { term: Term; save: SaveTerm }) {
  const [editor, setEditor] = useState<Editor>();
  const [search, setSearch] = useState("");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectStatus, setSubjectStatus] = useState<"loading" | "loaded" | "error">("loading");
  const query = search.trim().normalize("NFKC").toLocaleLowerCase();
  const course = editor?.mode === "edit" ? editor.course : undefined;

  useEffect(() => {
    const controller = new AbortController();
    gql<{ adminSubjects: Subject[] }>(
      "query{ adminSubjects(include_expired:true){ id name_ja } }",
      undefined,
      { signal: controller.signal, redirectOnUnauthorized: false },
    ).then((result) => {
      if (controller.signal.aborted) return;
      setSubjects(result.adminSubjects ?? []);
      setSubjectStatus("loaded");
    }).catch(() => {
      if (!controller.signal.aborted) setSubjectStatus("error");
    });
    return () => controller.abort();
  }, []);

  const subjectNames = new Map(subjects.map((subject) => [subject.id, subject.name_ja]));
  const courses = term.courses.filter((item) => [
    item.name, item.courseCode, ...(item.aliases ?? []), ...(item.instructors ?? []),
  ].some((name) => (name ?? "").normalize("NFKC").toLocaleLowerCase().includes(query)))
    .sort((left, right) => left.name.localeCompare(right.name, "ja"));

  return (
    <section className="space-y-4">
      <CollectionHeader title="科目・シラバス" addLabel="科目を追加" onAdd={() => setEditor({ mode: "add" })}>
        シラバス、Tasklyの教科、選択科目コードを登録します。
      </CollectionHeader>
      <div className="max-w-xl">
        <Field label="科目を検索">
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="科目名・科目コード・担当教員"
            className="h-9 rounded-md"
          />
        </Field>
      </div>
      <RowTable
        key={query}
        label="科目・シラバス"
        items={courses}
        columns={["科目", "科目コード", "Tasklyの教科", "シラバス"]}
        empty="該当する科目がありません。"
        rowId={(item) => item.id}
        cells={(item) => [
          <div>
            <span className="font-medium">{item.name}</span>
            {item.elective && <span className="ms-2 text-xs text-muted-foreground">選択</span>}
          </div>,
          <span className="whitespace-nowrap tabular-nums">{item.courseCode || "—"}</span>,
          item.subjectId ? subjectNames.get(item.subjectId) || `教科ID ${item.subjectId}` : "—",
          item.syllabusUrl ? (
            <a
              className="inline-flex items-center gap-1 whitespace-nowrap text-primary hover:underline focus-visible:outline-ring"
              href={item.syllabusUrl} target="_blank" rel="noopener noreferrer"
              aria-label={`${item.name}のシラバスを別タブで開く`}
            >
              開く <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          ) : "—",
        ]}
        actions={(item) => (
          <RowActions
            name={item.name}
            onEdit={() => setEditor({ mode: "edit", course: item })}
            onDelete={() => setEditor({ mode: "delete", course: item })}
          />
        )}
      />
      {editor && editor.mode !== "delete" && (
        <EditDialog
          title={course ? "科目・シラバスを編集" : "科目を追加"}
          description="選択科目計画と紐付ける場合は、選択科目にチェックして同じ科目コードを入力します。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const next: Course = {
              id: course?.id ?? crypto.randomUUID(),
              name: formText(form, "name"),
              courseCode: formText(form, "courseCode") || undefined,
              syllabusUrl: formText(form, "syllabusUrl") || undefined,
              subjectId: subjectStatus === "loaded"
                ? Number(formText(form, "subjectId")) || undefined
                : course?.subjectId,
              elective: form.has("elective"),
              cohortIds: form.getAll("cohortIds").map(String),
              aliases: listFrom(form, "aliases"),
              instructors: listFrom(form, "instructors"),
            };
            await save({ ...term, courses: saveRow(term.courses, next, (item) => item.id === next.id) });
          }}
        >
          <Field label="科目名">
            <Input name="name" defaultValue={course?.name} required maxLength={255} className="h-9 rounded-md" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="科目コード">
              <Input
                name="courseCode" defaultValue={course?.courseCode} placeholder="例 14-0100"
                pattern="[0-9]{2}-[0-9]{4}" className="h-9 rounded-md"
              />
            </Field>
            <SelectField
              label="Tasklyの教科"
              name="subjectId"
              defaultValue={course?.subjectId ?? ""}
              disabled={subjectStatus !== "loaded"}
            >
              <option value="">{subjectStatus === "loading" ? "読み込み中…" : "紐付けなし"}</option>
              {course?.subjectId && !subjectNames.has(course.subjectId) && (
                <option value={course.subjectId}>教科ID {course.subjectId}</option>
              )}
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>{subject.name_ja}（{subject.id}）</option>
              ))}
            </SelectField>
          </div>
          {subjectStatus === "error" && (
            <p role="status" className="text-sm text-muted-foreground">教科一覧を取得できませんでした。再読み込みしてから教科の紐付けを編集してください。</p>
          )}
          <Field label="シラバスのURL">
            <Input
              name="syllabusUrl" type="url" defaultValue={course?.syllabusUrl}
              placeholder="https://syllaget.crystaworld.dev/…" maxLength={2048} className="h-9 rounded-md"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="別名（1行に1件）">
              <Textarea name="aliases" defaultValue={course?.aliases?.join("\n")} rows={2} />
            </Field>
            <Field label="担当教員（1行に1件）">
              <Textarea name="instructors" defaultValue={course?.instructors?.join("\n")} rows={2} />
            </Field>
          </div>
          <label className="flex w-fit items-center gap-2 text-sm">
            <input name="elective" type="checkbox" defaultChecked={course?.elective} className="size-4 accent-primary" />
            選択科目
          </label>
          <fieldset className="space-y-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">対象クラス</legend>
            <p className="text-xs text-muted-foreground">空欄の場合は、基本時間割で科目を使っているクラスに表示します。</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {term.cohorts.map((cohort) => (
                <label key={cohort.id} className="flex min-w-0 items-start gap-2 text-sm">
                  <input
                    name="cohortIds" value={cohort.id} type="checkbox"
                    defaultChecked={course?.cohortIds?.includes(cohort.id)} className="mt-0.5 size-4 shrink-0 accent-primary"
                  />
                  {cohort.name}
                </label>
              ))}
            </div>
          </fieldset>
        </EditDialog>
      )}
      {editor?.mode === "delete" && (
        <EditDialog
          title="科目を削除"
          description={`${editor.course.name}をこの学期の科目一覧から削除します。基本時間割にある場合は、先に授業を削除してください。`}
          submitLabel="科目を削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, courses: term.courses.filter((item) => item.id !== editor.course.id) })}
        />
      )}
    </section>
  );
}
