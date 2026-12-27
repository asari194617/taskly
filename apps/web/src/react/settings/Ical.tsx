import { formatYmdHm } from "@/lib/utils";
import { expiryFromLocalInput, expiryToLocalInput, InvalidTokenExpiryError } from "@/lib/token-expiry";
("use client");
import * as React from "react";
import { useSearchParams } from "react-router";
import SettingsShell from "@/react/SettingsShell";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { gql } from "@/lib/graphql";
import { toast } from "@/hooks/use-toast";
import { useLang } from "@/react/LanguageProvider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CircleHelp as CircleQuestionMark } from "lucide-react";
import { loadTerms, type Cohort } from "@/features/academic/api";

type FeedKind = "tasks" | "timetable" | "events";

type IItem = {
  id: number;
  description?: string | null;
  url: string;
  created_at: string;
  expires_at?: string | null;
  kind?: FeedKind;
  cohort_id?: string | null;
};

type CohortState = { status: "loading" | "failed" } | { status: "ready"; cohorts: Cohort[] };

const selectTriggerClass = "w-full min-w-0 data-[size=default]:h-9 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate";
const tokenFields = "id description url created_at expires_at";

function selectedFeedKind(value: string | null): FeedKind {
  return value === "timetable" || value === "events" ? value : "tasks";
}

async function loadTokens() {
  try {
    const data = await gql<{ icalTokens: IItem[] }>(`query{ icalTokens{ ${tokenFields} kind cohort_id } }`);
    return { items: data.icalTokens, supportsKinds: true };
  } catch (error) {
    // The Web release can become active before the API release.
    if (!(error instanceof Error) || !error.message.includes('Cannot query field "kind" on type "IcalToken"')) throw error;
    const data = await gql<{ icalTokens: IItem[] }>(`query{ icalTokens{ ${tokenFields} } }`);
    return { items: data.icalTokens, supportsKinds: false };
  }
}

export default function SettingsIcal() {
  const { dict } = useLang();
  const copy = dict.settingsIcal;
  const [params] = useSearchParams();
  const [items, setItems] = React.useState<IItem[]>([]);
  const [supportsKinds, setSupportsKinds] = React.useState(true);
  const [kind, setKind] = React.useState(() => selectedFeedKind(params.get("kind")));
  const [cohortId, setCohortId] = React.useState(() => params.get("cohort") ?? "");
  const [cohortState, setCohortState] = React.useState<CohortState>({ status: "loading" });
  const [cohortRetry, setCohortRetry] = React.useState(0);
  const [creating, setCreating] = React.useState(false);
  const [desc, setDesc] = React.useState("");
  const cohorts = cohortState.status === "ready" ? cohortState.cohorts : [];
  const cohort = cohorts.find((entry) => entry.id === cohortId);
  const canCreate = !creating && (kind === "tasks" || (supportsKinds && (kind === "events" || cohort != null)));
  const HELP_URL =
    "https://ritzy-lift-e38.notion.site/290a3874f8c880a6b1f6e67cef05ae56?source=copy_link";

  async function load() {
    try {
      const response = await loadTokens();
      setItems(response.items ?? []);
      setSupportsKinds(response.supportsKinds);
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsDetail.loadFailed,
        description: e?.message,
      });
    }
  }
  React.useEffect(() => {
    load();
  }, []);
  React.useEffect(() => {
    const controller = new AbortController();
    setCohortState({ status: "loading" });
    loadTerms(controller.signal).then((terms) => {
      if (controller.signal.aborted) return;
      const byId = new Map<string, Cohort>();
      for (const term of terms) {
        for (const entry of term.cohorts) {
          if (!byId.has(entry.id)) byId.set(entry.id, entry);
        }
      }
      setCohortState({ status: "ready", cohorts: [...byId.values()] });
    }).catch(() => {
      if (!controller.signal.aborted) setCohortState({ status: "failed" });
    });
    return () => controller.abort();
  }, [cohortRetry]);
  const [expires, setExpires] = React.useState<string>(""); // local "yyyy-MM-ddTHH:mm"
  async function create(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    try {
      const fields = { d: desc || undefined, e: expiryFromLocalInput(expires) };
      if (kind === "tasks") {
        await gql(`mutation($d:String,$e:String){ icalCreate(description:$d,expires_at:$e){ id url } }`, fields);
      } else {
        await gql(
          `mutation($d:String,$e:String,$k:String,$c:String){ icalCreate(description:$d,expires_at:$e,kind:$k,cohort_id:$c){ id url } }`,
          { ...fields, k: kind, c: kind === "timetable" ? cohort?.id : undefined },
        );
      }
      setDesc("");
      setExpires("");
      await load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsIcal.createFailed,
        description: e instanceof InvalidTokenExpiryError ? dict.settingsDetail.invalidExpiry : e?.message,
      });
    } finally {
      setCreating(false);
    }
  }
  async function revoke(id: number) {
    try {
      await gql<{ icalDelete: boolean }>(
        `mutation($id:Int!){ icalDelete(id:$id) }`,
        { id }
      );
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsDetail.deleteFailed,
        description: e?.message,
      });
    }
  }
  const [editId, setEditId] = React.useState<number | null>(null);
  const [editExpires, setEditExpires] = React.useState<string>(""); // local
  async function updateExpiry(id: number, value: string, original?: string | null) {
    try {
      await gql<{ icalUpdate: boolean }>(
        `mutation($id:Int!,$e:String){ icalUpdate(id:$id, expires_at:$e) }`,
        { id, e: expiryFromLocalInput(value, { update: true, original }) }
      );
      setEditId(null);
      setEditExpires("");
      load();
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsDetail.updateFailed,
        description: e instanceof InvalidTokenExpiryError ? dict.settingsDetail.invalidExpiry : e?.message,
      });
    }
  }
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteId, setDeleteId] = React.useState<number | null>(null);
  return (
    <SettingsShell
      title={dict.settingsIcal.heading}
      path="/settings/ical"
      action={HELP_URL && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="outline" size="icon" aria-label={dict.settingsDetail.help}>
                <a href={HELP_URL} target="_blank" rel="noreferrer"><CircleQuestionMark aria-hidden="true" /></a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{dict.settingsDetail.help}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    >
      <div className="space-y-6">
        <Alert>
          <AlertTitle>{dict.common.warning}</AlertTitle>
          <AlertDescription>{dict.settingsIcal.shareWarning}</AlertDescription>
        </Alert>
        <Card className="p-4">
          <form onSubmit={create}>
            <fieldset disabled={creating} className="min-w-0 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid min-w-0 content-start gap-1.5">
                  <label htmlFor="ical-feed-kind">{copy.feedKind}</label>
                  <Select value={kind} disabled={creating} onValueChange={(value) => setKind(selectedFeedKind(value))}>
                    <SelectTrigger id="ical-feed-kind" className={selectTriggerClass}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start">
                      <SelectItem value="tasks">{copy.kinds.tasks}</SelectItem>
                      <SelectItem value="timetable" disabled={!supportsKinds}>{copy.kinds.timetable}</SelectItem>
                      <SelectItem value="events" disabled={!supportsKinds}>{copy.kinds.events}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {kind === "timetable" && supportsKinds && (
                  <div className="grid min-w-0 gap-1.5">
                    <label htmlFor="ical-cohort">{copy.cohort}</label>
                    <Select
                      value={cohort?.id ?? ""}
                      onValueChange={setCohortId}
                      disabled={creating || cohortState.status !== "ready" || !cohorts.length}
                      required
                    >
                      <SelectTrigger id="ical-cohort" className={selectTriggerClass}>
                        <SelectValue placeholder={cohortState.status === "loading" ? dict.common.loading : copy.chooseCohort} />
                      </SelectTrigger>
                      <SelectContent position="popper" align="start">
                        <SelectItem value="">{copy.chooseCohort}</SelectItem>
                        {cohorts.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {cohortState.status === "failed" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <p role="alert" className="text-sm text-destructive">{copy.cohortsFailed}</p>
                        <Button size="sm" type="button" variant="outline" onClick={() => setCohortRetry((retry) => retry + 1)}>{dict.common.reload}</Button>
                      </div>
                    )}
                    {cohortState.status === "ready" && !cohorts.length && <p className="text-sm text-muted-foreground">{copy.noCohorts}</p>}
                  </div>
                )}
              </div>
              {!supportsKinds && <p role="status" className="text-sm text-muted-foreground">{copy.kindsUnavailable}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5">
                  {copy.descOptional}
                  <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={copy.exampleDescription} />
                </label>
                <div className="grid gap-1.5">
                  <span>{dict.settingsDetail.expiryOptional}</span>
                  <DateTimePicker value={expires} onChange={setExpires} placeholder={dict.settingsDetail.selectDateTime} />
                </div>
              </div>
              <div className="sm:flex sm:justify-end">
                <Button className="w-full sm:w-auto" type="submit" disabled={!canCreate}>{copy.issueUrl}</Button>
              </div>
            </fieldset>
          </form>
        </Card>
        <Card className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{dict.settingsIcal.table.id}</TableHead>
                <TableHead>{copy.feedKind}</TableHead>
                <TableHead>{dict.settingsIcal.table.description}</TableHead>
                <TableHead>{dict.settingsIcal.table.url}</TableHead>
                <TableHead>{dict.settingsIcal.table.createdAt}</TableHead>
                <TableHead>{dict.settingsDetail.expiry}</TableHead>
                <TableHead className="text-right">
                  {dict.settingsIcal.table.actions}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((it) => (
                <TableRow key={it.id}>
                  <TableCell>{it.id}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {copy.kinds[it.kind ?? "tasks"]}
                    {it.cohort_id && <div className="text-xs text-muted-foreground">{cohorts.find((entry) => entry.id === it.cohort_id)?.name ?? it.cohort_id}</div>}
                  </TableCell>
                  <TableCell className="max-w-[240px] truncate">
                    {it.description || "-"}
                  </TableCell>
                  <TableCell className="max-w-[360px] truncate font-mono text-xs">
                    {it.url}
                  </TableCell>
                  <TableCell>{formatYmdHm(it.created_at)}</TableCell>
                  <TableCell className="space-x-2">
                    {it.expires_at ? (
                      <>
                        <span>{formatYmdHm(it.expires_at)}</span>
                        {new Date(it.expires_at) <= new Date() && (
                          <Badge variant="destructive">{dict.settingsDetail.expired}</Badge>
                        )}
                      </>
                    ) : (
                      "-"
                    )}
                  </TableCell>
                  <TableCell className="text-right flex gap-2 justify-end">
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(it.url);
                          toast({ title: dict.common.copied });
                        } catch (e) {
                          toast({
                            variant: "destructive",
                            title: dict.settingsDetail.copyFailed,
                          });
                        }
                      }}
                    >
                      {dict.common.copy}
                    </Button>
                    <Dialog
                      onOpenChange={(open) => {
                        if (open) {
                          setEditId(it.id);
                          setEditExpires(
                            expiryToLocalInput(it.expires_at)
                          );
                        } else {
                          setEditId(null);
                          setEditExpires("");
                        }
                      }}
                    >
                      <DialogTrigger asChild>
                        <Button variant="outline">{dict.settingsDetail.updateExpiry}</Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>{dict.settingsDetail.expiryDialog}</DialogTitle>
                          <DialogDescription>
                            {dict.settingsDetail.clearExpiryHint}
                          </DialogDescription>
                        </DialogHeader>
                        <DateTimePicker
                          value={editExpires}
                          onChange={setEditExpires}
                          placeholder={dict.settingsDetail.selectDateTime}
                        />
                        <DialogFooter>
                          <Button
                            onClick={() => updateExpiry(editId!, editExpires, it.expires_at)}
                          >
                            {dict.common.save}
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                    <Button
                      variant="destructive"
                      onClick={() => {
                        setDeleteId(it.id);
                        setDeleteOpen(true);
                      }}
                    >
                      {dict.common.delete}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
        {/* Delete confirm dialog */}
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{dict.settingsDetail.deleteConfirm}</DialogTitle>
              <DialogDescription>
                {dict.settingsIcal.deleteUrlConfirm}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>
                {dict.common.cancel}
              </Button>
              <Button
                variant="destructive"
                onClick={async () => {
                  if (deleteId != null) await revoke(deleteId);
                  setDeleteOpen(false);
                  setDeleteId(null);
                }}
              >
                {dict.settingsIcal.deleteUrl}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </SettingsShell>
  );
}
