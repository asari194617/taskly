import { useState, type FormEvent } from "react";
import { FileJson, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { findPublication, type Term } from "./api";
import { EditDialog, ErrorNotice, Field, errorMessage } from "./controls";

type Preview = { term: Term; replaces: boolean; revision: number; filename: string };
const collections = [
  ["cohorts", "クラス"],
  ["courses", "科目"],
  ["lessons", "基本時間割"],
  ["events", "行事"],
  ["dayRules", "日程変更"],
  ["overrides", "授業変更"],
  ["sources", "出典"],
] as const;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

function parseTerm(input: string): Term {
  let file: unknown;
  try {
    file = JSON.parse(input.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("JSONを読み取れません。ファイルの形式を確認してください。");
  }
  if (!file || typeof file !== "object" || Array.isArray(file)) {
    throw new Error("学期のデータを含むJSONファイルを選択してください。");
  }
  const term = file as Record<string, unknown>;
  if (typeof term.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(term.id) ||
      typeof term.name !== "string" || !term.name.trim() ||
      typeof term.academicYear !== "number" || !Number.isInteger(term.academicYear) ||
      typeof term.startsOn !== "string" || typeof term.endsOn !== "string") {
    throw new Error("学期ID、学期名、年度、開始日、終了日を確認してください。");
  }
  for (const [key, label] of collections) {
    if (term[key] == null && key !== "cohorts") {
      term[key] = [];
    }
    const rows = term[key];
    if (!Array.isArray(rows) || rows.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
      throw new Error(`${label}のデータ形式を確認してください。`);
    }
  }
  return term as Term;
}

export function ImportPanel({ onPublish }: { onPublish: (term: Term, revision: number) => Promise<void> }) {
  const [preview, setPreview] = useState<Preview>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function loadFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const file = new FormData(event.currentTarget).get("file");
    if (!(file instanceof File) || !file.size) {
      setError("JSONファイルを選択してください。");
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setError("時間割のJSONファイルは2MBまでです。");
      return;
    }
    setPending(true);
    setError("");
    try {
      const term = parseTerm(await file.text());
      const existing = await findPublication(term.id);
      setPreview({ term, replaces: Boolean(existing), revision: existing?.revision ?? 0, filename: file.name });
    } catch (error) {
      setError(errorMessage(error, "取り込み内容を確認できませんでした。"));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-base font-semibold">データの取り込み</h2>
        <p className="mt-1 text-sm text-muted-foreground">時間割・年間行事・シラバスをまとめた、学期単位のJSONファイルを取り込みます。</p>
      </header>
      <form onSubmit={loadFile} className="grid max-w-2xl gap-4 rounded-lg border bg-card p-4 sm:p-5">
        <Field label="JSONファイル">
          <Input
            name="file" type="file" accept=".json,application/json" required disabled={pending}
            onChange={() => setError("")} className="h-auto min-h-9 rounded-md py-1.5"
          />
        </Field>
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <Button type="submit" className="justify-self-start rounded-md" disabled={pending}>
          <Upload aria-hidden="true" /> {pending ? "読み込み中…" : "取り込み内容を確認"}
        </Button>
      </form>
      {preview && (
        <EditDialog
          title="取り込み内容を確認"
          description={preview.replaces
            ? "同じ学期IDのデータが公開されています。保存済みの授業変更を含めて、このファイルの内容に置き換えます。"
            : "このデータを新しい学期として公開します。"}
          submitLabel={preview.replaces ? "時間割を置き換える" : "時間割を公開"}
          destructive={preview.replaces}
          onClose={() => setPreview(undefined)}
          onSave={() => onPublish(preview.term, preview.revision)}
        >
          <div className="min-w-0 rounded-md border bg-muted/40 p-3 text-sm">
            <div className="flex items-center gap-2">
              <FileJson aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-all font-medium">{preview.filename}</span>
            </div>
            <p className="mt-2 break-words font-medium">{preview.term.name}</p>
            <p className="mt-1 break-words text-muted-foreground">
              {preview.term.id}（{preview.term.startsOn}〜{preview.term.endsOn}）
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {collections.map(([key, label]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 font-medium tabular-nums">{preview.term[key].length}件</dd>
              </div>
            ))}
          </dl>
          {preview.replaces && (
            <label className="flex items-start gap-2 text-sm">
              <input name="replace" type="checkbox" required className="mt-0.5 size-4 shrink-0 accent-primary" />
              確認した学期のデータを置き換える
            </label>
          )}
        </EditDialog>
      )}
    </section>
  );
}
