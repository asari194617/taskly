import { useEffect, useState } from "react";
import { CalendarDays, Plus, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TermSummary } from "@/features/academic/api";
import { loadPublication, loadTerms, findPublication, publishTerm, type Publication, type Term } from "./api";
import { ChangesPanel } from "./ChangesPanel";
import { ErrorNotice, SelectField, errorMessage } from "./controls";
import { CoursesPanel } from "./CoursesPanel";
import { EventsPanel } from "./EventsPanel";
import { ImportPanel } from "./ImportPanel";
import { LessonsPanel } from "./LessonsPanel";
import { CreateTermDialog, SettingsPanel } from "./SettingsPanel";

function sortTerms(terms: TermSummary[]) {
  return terms.sort((left, right) => right.startsOn.localeCompare(left.startsOn));
}

function preferredTerm(terms: TermSummary[]) {
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return terms.find(({ startsOn, endsOn }) => startsOn <= today && today <= endsOn)?.id ?? terms[0]?.id ?? "";
}

export default function AcademicAdminPage() {
  const [terms, setTerms] = useState<TermSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [publication, setPublication] = useState<Publication>();
  const [reload, setReload] = useState(0);
  const [loadingTerms, setLoadingTerms] = useState(true);
  const [loadingTerm, setLoadingTerm] = useState(false);
  const [termsError, setTermsError] = useState("");
  const [termError, setTermError] = useState("");
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState("lessons");
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setTermsError("");
    setLoadingTerms(true);
    loadTerms(controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      const ordered = sortTerms(items);
      setTerms(ordered);
      setSelectedId((previous) => ordered.some((item) => item.id === previous) ? previous : preferredTerm(ordered));
    }).catch((error) => {
      if (!controller.signal.aborted) setTermsError(errorMessage(error, "学期一覧を読み込めませんでした。"));
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingTerms(false);
    });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setTermError("");
    setLoadingTerm(true);
    loadPublication(selectedId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPublication(result);
    }).catch((error) => {
      if (!controller.signal.aborted) setTermError(errorMessage(error, "学期のデータを読み込めませんでした。"));
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingTerm(false);
    });
    return () => controller.abort();
  }, [selectedId, reload]);

  async function save(term: Term, revision: number, message: string) {
    const published = await publishTerm(term, revision);
    const { id, academicYear, name, startsOn, endsOn, cohorts } = published.term;
    const item: TermSummary = { id, academicYear, name, startsOn, endsOn, cohorts, revision: published.revision };
    setPublication(published);
    setSelectedId(id);
    setTerms((current) => sortTerms([item, ...current.filter((entry) => entry.id !== id)]));
    setStatus(message);
  }

  const current = !loadingTerm && !termError && publication?.term.id === selectedId ? publication : undefined;
  const term = current?.term;
  const saveCurrent = (next: Term) => {
    if (!current) throw new Error("学期を再読み込みしてください。");
    return save(next, current.revision, "変更を公開しました。");
  };

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-lg border bg-primary/10 text-primary">
            <CalendarDays className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">授業時間割の管理</h1>
            <p className="mt-1 text-sm text-muted-foreground">学期ごとの時間割と学生向けのカレンダーを更新します。</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button" variant="outline" className="rounded-md" disabled={loadingTerms || loadingTerm}
            onClick={() => { setStatus(""); setReload((value) => value + 1); }}
          >
            <RotateCw aria-hidden="true" />再読み込み
          </Button>
          <Button type="button" className="rounded-md" onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" />学期を追加
          </Button>
        </div>
      </header>
      <div className="grid items-end gap-3 rounded-lg border bg-card p-4 sm:grid-cols-[minmax(12rem,1fr)_2fr]">
        <SelectField
          label="編集する学期"
          value={selectedId}
          disabled={loadingTerms || !terms.length}
          onChange={(event) => { setSelectedId(event.target.value); setStatus(""); }}
        >
          {!selectedId && <option value="">{loadingTerms ? "読み込み中…" : "登録済みの学期がありません"}</option>}
          {terms.map(({ id, academicYear, name }) => {
            const year = `${academicYear}年度`;
            return <option key={id} value={id}>{name.includes(year) ? name : `${year} ${name}`}</option>;
          })}
        </SelectField>
        {term && (
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm sm:pb-2">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">授業期間</dt>
              <dd className="tabular-nums">{term.startsOn}〜{term.endsOn}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-muted-foreground">公開版</dt>
              <dd className="tabular-nums">{current.revision === 0 ? "初期データ" : current.revision}</dd>
            </div>
          </dl>
        )}
      </div>
      {termsError && <ErrorNotice>{termsError}</ErrorNotice>}
      {termError && <ErrorNotice>{termError}</ErrorNotice>}
      {status && <p role="status" className="rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-sm">{status}</p>}
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <div className="overflow-x-auto border-b px-1 pb-1.5">
          <TabsList aria-label="授業時間割の管理項目" variant="line" className="px-0">
            <TabsTrigger value="lessons" className="px-3">基本時間割</TabsTrigger>
            <TabsTrigger value="changes" className="px-3">日付ごとの変更</TabsTrigger>
            <TabsTrigger value="courses" className="px-3">科目・シラバス</TabsTrigger>
            <TabsTrigger value="events" className="px-3">年間行事</TabsTrigger>
            <TabsTrigger value="settings" className="px-3">学期設定</TabsTrigger>
            <TabsTrigger value="import" className="px-3">データの取り込み</TabsTrigger>
          </TabsList>
        </div>
        {!term && tab !== "import" && (
          <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground" role="status">
            {loadingTerms || loadingTerm ? "学期のデータを読み込んでいます。"
              : termsError || termError ? "再読み込みして学期のデータを取得してください。"
              : "学期を追加するか、JSONファイルからデータを取り込んでください。"}
          </p>
        )}
        <TabsContent value="lessons">{term && <LessonsPanel key={term.id} term={term} save={saveCurrent} />}</TabsContent>
        <TabsContent value="changes">{term && <ChangesPanel key={term.id} term={term} save={saveCurrent} />}</TabsContent>
        <TabsContent value="courses">{term && <CoursesPanel key={term.id} term={term} save={saveCurrent} />}</TabsContent>
        <TabsContent value="events">{term && <EventsPanel key={term.id} term={term} save={saveCurrent} />}</TabsContent>
        <TabsContent value="settings">{term && <SettingsPanel key={term.id} term={term} save={saveCurrent} />}</TabsContent>
        <TabsContent value="import">
          <ImportPanel onPublish={(next, revision) => save(next, revision, "取り込んだ時間割を公開しました。")} />
        </TabsContent>
      </Tabs>
      {createOpen && (
        <CreateTermDialog
          onClose={() => setCreateOpen(false)}
          save={async (next) => {
            if (await findPublication(next.id)) throw new Error("同じ学期IDが既に使われています。");
            await save(next, 0, "学期を追加しました。");
            setTab("settings");
          }}
        />
      )}
    </section>
  );
}
