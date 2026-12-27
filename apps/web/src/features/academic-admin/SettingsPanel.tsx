import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Cohort } from "@/features/academic/api";
import type { Term } from "./api";
import { EditDialog, Field } from "./controls";
import { CollectionHeader, DateField, RowActions, RowTable, formText, saveRow, type SaveTerm } from "./rows";

type Editor =
  | { mode: "term" | "notes" | "add-cohort" }
  | { mode: "edit-cohort" | "delete-cohort"; cohort: Cohort };

function TermFields({ term }: { term?: Term }) {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
  const currentYear = Number(jst.slice(0, 4)) - (jst.slice(5, 7) < "04" ? 1 : 0);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="年度">
          <Input
            name="academicYear" type="number" defaultValue={term?.academicYear ?? currentYear}
            min={2000} max={9998} required className="h-9 rounded-md"
          />
        </Field>
        <Field label="学期ID">
          <Input
            name="id" defaultValue={term?.id} placeholder="例 2027-first"
            readOnly={Boolean(term)} pattern="[a-z0-9][a-z0-9\-]{0,63}" maxLength={64}
            required className="h-9 rounded-md read-only:text-muted-foreground"
          />
        </Field>
      </div>
      <Field label="学期名">
        <Input
          name="name" defaultValue={term?.name} placeholder="例 2027年度 前期"
          maxLength={255} required className="h-9 rounded-md"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <DateField label="学期の開始日" name="startsOn" value={term?.startsOn} />
        <DateField label="学期の終了日" name="endsOn" value={term?.endsOn} />
      </div>
    </>
  );
}

function CohortFields({ cohort }: { cohort?: Cohort }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="クラスID">
        <Input
          name="cohortId" defaultValue={cohort?.id} placeholder="例 2-ec" readOnly={Boolean(cohort)}
          pattern="[a-z0-9][a-z0-9\-]{0,63}" maxLength={64} required
          className="h-9 rounded-md read-only:text-muted-foreground"
        />
      </Field>
      <Field label="クラス名">
        <Input
          name="cohortName" defaultValue={cohort?.name} placeholder="例 2年 EC科"
          maxLength={255} required className="h-9 rounded-md"
        />
      </Field>
    </div>
  );
}

function termFields(form: FormData) {
  return {
    id: formText(form, "id"),
    academicYear: Number(formText(form, "academicYear")),
    name: formText(form, "name"),
    startsOn: formText(form, "startsOn"),
    endsOn: formText(form, "endsOn"),
  };
}

function cohortFields(form: FormData): Cohort {
  return { id: formText(form, "cohortId"), name: formText(form, "cohortName") };
}

export function CreateTermDialog({ onClose, save }: { onClose: () => void; save: SaveTerm }) {
  return (
    <EditDialog
      title="学期を追加"
      description="新しい学期の期間と最初のクラスを入力してください。"
      submitLabel="学期を追加"
      onClose={onClose}
      onSave={(form) => save({
        ...termFields(form),
        cohorts: [cohortFields(form)],
        courses: [], lessons: [], events: [], dayRules: [], overrides: [], sources: [],
      })}
    >
      <TermFields />
      <div className="border-t pt-3">
        <CohortFields />
      </div>
    </EditDialog>
  );
}

export function SettingsPanel({ term, save }: { term: Term; save: SaveTerm }) {
  const [editor, setEditor] = useState<Editor>();

  return (
    <section className="space-y-6">
      <section className="space-y-3">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">学期設定</h2>
          <Button variant="outline" className="rounded-md" onClick={() => setEditor({ mode: "term" })}>
            学期の情報を編集
          </Button>
        </header>
        <dl className="grid gap-3 rounded-lg border p-4 text-sm sm:grid-cols-3">
          <div><dt className="text-muted-foreground">学期</dt><dd className="mt-1 font-medium">{term.name}</dd></div>
          <div><dt className="text-muted-foreground">学期ID</dt><dd className="mt-1 break-all">{term.id}</dd></div>
          <div><dt className="text-muted-foreground">期間</dt><dd className="mt-1 tabular-nums">{term.startsOn}〜{term.endsOn}</dd></div>
        </dl>
      </section>
      <section className="space-y-3">
        <CollectionHeader title="クラス" addLabel="クラスを追加" onAdd={() => setEditor({ mode: "add-cohort" })} />
        <RowTable
          label="クラス"
          items={term.cohorts}
          columns={["クラス名", "クラスID"]}
          empty="クラスがありません。"
          rowId={(item) => item.id}
          cells={(item) => [item.name, item.id]}
          actions={(item) => (
            <RowActions
              name={item.name}
              onEdit={() => setEditor({ mode: "edit-cohort", cohort: item })}
              onDelete={() => setEditor({ mode: "delete-cohort", cohort: item })}
            />
          )}
        />
      </section>
      <section className="space-y-3">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">出典・注記</h2>
          <Button variant="outline" className="rounded-md" onClick={() => setEditor({ mode: "notes" })}>
            注記を編集
          </Button>
        </header>
        <div className="space-y-3 rounded-lg border p-4 text-sm">
          {term.sources.length > 0 && (
            <ul className="space-y-1">
              {term.sources.map((source, index) => (
                <li key={`${source.name}/${index}`}>
                  {source.url ? (
                    <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
                      {source.name}<span className="sr-only">（別タブ）</span>
                    </a>
                  ) : source.name}
                </li>
              ))}
            </ul>
          )}
          {term.notes?.length ? (
            <ul className="list-disc space-y-1 ps-4 text-muted-foreground">
              {term.notes.map((note, index) => <li key={`${index}/${note}`}>{note}</li>)}
            </ul>
          ) : <p className="text-muted-foreground">注記はありません。</p>}
        </div>
      </section>
      {editor?.mode === "term" && (
        <EditDialog
          title="学期の情報を編集"
          description="学期の名前、年度、期間を更新します。"
          onClose={() => setEditor(undefined)}
          onSave={(form) => save({ ...term, ...termFields(form) })}
        >
          <TermFields term={term} />
        </EditDialog>
      )}
      {(editor?.mode === "add-cohort" || editor?.mode === "edit-cohort") && (
        <EditDialog
          title={editor.mode === "edit-cohort" ? "クラスを編集" : "クラスを追加"}
          description="各学期で同じクラスのカレンダーを配信する場合は、同じクラスIDを使用します。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const cohort = cohortFields(form);
            const original = editor.mode === "edit-cohort" ? editor.cohort.id : undefined;
            await save({ ...term, cohorts: saveRow(term.cohorts, cohort, (item) => item.id === original) });
          }}
        >
          <CohortFields cohort={editor.mode === "edit-cohort" ? editor.cohort : undefined} />
        </EditDialog>
      )}
      {editor?.mode === "delete-cohort" && (
        <EditDialog
          title="クラスを削除"
          description={`${editor.cohort.name}を削除します。授業・科目・行事で使われている場合は、先に該当データを編集してください。`}
          submitLabel="クラスを削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, cohorts: term.cohorts.filter((item) => item.id !== editor.cohort.id) })}
        />
      )}
      {editor?.mode === "notes" && (
        <EditDialog
          title="注記を編集"
          description="授業時間割を見る人に伝える補足を、1行につき1件入力します。"
          onClose={() => setEditor(undefined)}
          onSave={(form) => save({
            ...term,
            notes: formText(form, "notes").split(/\r?\n/).map((note) => note.trim()).filter(Boolean),
          })}
        >
          <Field label="注記">
            <Textarea name="notes" defaultValue={term.notes?.join("\n")} rows={4} />
          </Field>
        </EditDialog>
      )}
    </section>
  );
}
