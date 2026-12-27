import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Term } from "./api";
import { Field, SelectField } from "./controls";

export type SaveTerm = (term: Term) => Promise<void>;

const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];
const ROWS_PER_PAGE = 20;

export function weekdayLabel(day: number) {
  return day === 0 ? "授業なし" : `${WEEKDAYS[day - 1]}曜`;
}

export function WeekdayField({
  defaultValue,
  includeClosed,
  name = "weekday",
}: {
  defaultValue: number;
  includeClosed?: boolean;
  name?: string;
}) {
  return (
    <SelectField label={includeClosed ? "適用する時間割" : "曜日"} name={name} defaultValue={defaultValue}>
      {includeClosed && <option value={0}>授業なし</option>}
      {WEEKDAYS.map((day, index) => <option key={day} value={index + 1}>{day}曜</option>)}
    </SelectField>
  );
}

export function CohortField({
  cohorts,
  defaultValue,
  optional,
  label = "クラス",
}: {
  cohorts: Term["cohorts"];
  defaultValue?: string;
  optional?: boolean;
  label?: string;
}) {
  return (
    <SelectField label={label} name="cohortId" defaultValue={defaultValue || ""} required={!optional}>
      <option value="" disabled={!optional}>{optional ? "全クラス" : "選択してください"}</option>
      {cohorts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </SelectField>
  );
}

export function TimeField({ name, label, value, required }: {
  name: string;
  label: string;
  value?: string;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <Input name={name} type="time" defaultValue={value} required={required} className="h-9 rounded-md" />
    </Field>
  );
}

export function DateField({ name, label, value, term, required = true, onChange }: {
  name: string;
  label: string;
  value?: string;
  term?: Pick<Term, "startsOn" | "endsOn">;
  required?: boolean;
  onChange?: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <Input
        name={name}
        type="date"
        value={onChange ? value : undefined}
        defaultValue={onChange ? undefined : value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        min={term?.startsOn}
        max={term?.endsOn}
        required={required}
        className="h-9 rounded-md"
      />
    </Field>
  );
}

export function formText(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function saveRow<T>(rows: T[], row: T, match: (item: T) => boolean) {
  return rows.some(match) ? rows.map((item) => match(item) ? row : item) : [...rows, row];
}

export function RowActions({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex justify-end gap-1">
      <Button type="button" variant="ghost" size="icon" aria-label={`${name}を編集`} onClick={onEdit}>
        <Pencil aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon" aria-label={`${name}を削除`} onClick={onDelete}>
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  );
}

export function CollectionHeader({
  title,
  addLabel,
  onAdd,
  disabled,
  children,
}: {
  title: string;
  addLabel: string;
  onAdd: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {children && <p className="mt-1 text-sm text-muted-foreground">{children}</p>}
      </div>
      <Button type="button" variant="outline" className="rounded-md" onClick={onAdd} disabled={disabled}>
        <Plus aria-hidden="true" />{addLabel}
      </Button>
    </header>
  );
}

export function RowTable<T>({
  label,
  items,
  columns,
  empty,
  rowId,
  cells,
  actions,
}: {
  label: string;
  items: T[];
  columns: string[];
  empty: string;
  rowId: (row: T) => string;
  cells: (row: T) => ReactNode[];
  actions: (row: T) => ReactNode;
}) {
  const [selectedPage, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / ROWS_PER_PAGE));
  const page = Math.min(selectedPage, pages - 1);
  if (!items.length) {
    return <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">{empty}</p>;
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{label}</caption>
          <thead className="bg-muted/65 text-muted-foreground">
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">{column}</th>
              ))}
              <th scope="col" className="w-0 px-3 py-2.5 text-right font-medium whitespace-nowrap">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {items.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE).map((item) => (
              <tr key={rowId(item)} className="hover:bg-muted/30">
                {cells(item).map((cell, index) => (
                  <td key={columns[index]} className="px-3 py-2.5">{cell}</td>
                ))}
                <td className="px-2 py-1.5">{actions(item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label={`${label}のページ`} className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <p role="status" className="text-xs text-muted-foreground tabular-nums">
            {items.length}件中 {page * ROWS_PER_PAGE + 1}〜{Math.min((page + 1) * ROWS_PER_PAGE, items.length)}件
          </p>
          <div className="flex gap-1">
            <Button
              type="button" variant="ghost" size="icon" aria-label="前のページ"
              disabled={page === 0} onClick={() => setPage(page - 1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              type="button" variant="ghost" size="icon" aria-label="次のページ"
              disabled={page >= pages - 1} onClick={() => setPage(page + 1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
