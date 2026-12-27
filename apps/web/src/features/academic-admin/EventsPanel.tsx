import { useState } from "react";
import { Input } from "@/components/ui/input";
import type { SchoolEvent } from "@/features/academic/api";
import type { Term } from "./api";
import { EditDialog, Field } from "./controls";
import { CohortField, CollectionHeader, DateField, RowActions, RowTable, formText, saveRow, type SaveTerm } from "./rows";

type Editor = { mode: "add" } | { mode: "edit" | "delete"; item: SchoolEvent };

export function EventsPanel({ term, save }: { term: Term; save: SaveTerm }) {
  const [editor, setEditor] = useState<Editor>();
  const [query, setQuery] = useState("");
  const search = query.trim().normalize("NFKC").toLocaleLowerCase();
  const names = new Map(term.cohorts.map((item) => [item.id, item.name]));
  const events = term.events.filter((item) => item.name.normalize("NFKC").toLocaleLowerCase().includes(search))
    .sort((left, right) => left.startsOn.localeCompare(right.startsOn));
  const item = editor?.mode === "edit" ? editor.item : undefined;
  const academicYear = {
    startsOn: `${term.academicYear}-04-01`,
    endsOn: `${term.academicYear + 1}-03-31`,
  };

  return (
    <section className="space-y-4">
      <CollectionHeader title="年間行事" addLabel="行事を追加" onAdd={() => setEditor({ mode: "add" })}>
        この学期の授業カレンダーに掲載する行事を管理します。
      </CollectionHeader>
      <div className="max-w-lg">
        <Field label="行事を検索">
          <Input
            type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="行事名" className="h-9 rounded-md"
          />
        </Field>
      </div>
      <RowTable
        key={search}
        label="年間行事"
        items={events}
        columns={["日程", "行事名", "対象"]}
        empty="該当する行事がありません。"
        rowId={(row) => row.id}
        cells={(row) => [
          <span className="whitespace-nowrap tabular-nums">
            {row.startsOn}{row.endsOn !== row.startsOn && `〜${row.endsOn}`}
          </span>,
          <span className="font-medium">{row.name}</span>,
          row.cohortId ? names.get(row.cohortId) ?? row.cohortId : "全クラス",
        ]}
        actions={(row) => (
          <RowActions
            name={row.name}
            onEdit={() => setEditor({ mode: "edit", item: row })}
            onDelete={() => setEditor({ mode: "delete", item: row })}
          />
        )}
      />
      {editor && editor.mode !== "delete" && (
        <EditDialog
          title={item ? "行事を編集" : "行事を追加"}
          description="終了日を空欄にすると、開始日のみの行事になります。"
          onClose={() => setEditor(undefined)}
          onSave={async (form) => {
            const startsOn = formText(form, "startsOn");
            const next: SchoolEvent = {
              id: item?.id ?? crypto.randomUUID(),
              name: formText(form, "name"),
              startsOn,
              endsOn: formText(form, "endsOn") || startsOn,
              cohortId: formText(form, "cohortId") || undefined,
            };
            await save({ ...term, events: saveRow(term.events, next, (event) => event.id === next.id) });
          }}
        >
          <Field label="行事名">
            <Input name="name" defaultValue={item?.name} maxLength={255} required className="h-9 rounded-md" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <DateField name="startsOn" label="開始日" value={item?.startsOn} term={academicYear} />
            <DateField name="endsOn" label="終了日" value={item?.endsOn} term={academicYear} required={false} />
          </div>
          <CohortField cohorts={term.cohorts} defaultValue={item?.cohortId} optional />
        </EditDialog>
      )}
      {editor?.mode === "delete" && (
        <EditDialog
          title="行事を削除"
          description={`${editor.item.name}をこの学期の授業カレンダーから削除します。`}
          submitLabel="行事を削除"
          destructive
          onClose={() => setEditor(undefined)}
          onSave={() => save({ ...term, events: term.events.filter((row) => row.id !== editor.item.id) })}
        />
      )}
    </section>
  );
}
