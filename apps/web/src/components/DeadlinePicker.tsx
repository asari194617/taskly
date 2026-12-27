"use client";
import * as React from "react";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { format, isValid, parseISO } from "date-fns";
import { enUS, ja } from "react-day-picker/locale";
import { useLang } from "@/react/LanguageProvider";
import { Calendar } from "@/components/ui/calendar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type DeadlineMeta =
  | { kind: "none" }
  | { kind: "outside"; slot: "朝" | "昼休み" | "放課後" }
  | { kind: "one"; period: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 }
  | { kind: "two"; pair: "1,2" | "3,4" | "5,6" | "7,8" | "9,10" }
  | {
      kind: "range";
      start: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
      end: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
    };

type Props = {
  id: string;
  date: string;
  meta: DeadlineMeta | null;
  onChange: (date: string, meta: DeadlineMeta | null) => void;
};

const OUTSIDE_SLOTS = ["朝", "昼休み", "放課後"] as const;
const ONE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const TWO_OPTIONS = ["1,2", "3,4", "5,6", "7,8", "9,10"] as const;

export function DeadlinePicker({
  id,
  date,
  meta,
  onChange,
}: Props) {
  const { lang, dict } = useLang();
  const japanese = lang === "ja";
  const locale = japanese ? ja : enUS;
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [tab, setTab] = React.useState<"outside" | "one" | "two" | "range">(
    meta?.kind === "outside"
      ? "outside"
      : meta?.kind === "one"
        ? "one"
        : meta?.kind === "two"
          ? "two"
          : meta?.kind === "range"
            ? "range"
            : "outside",
  );
  const [selectingRangeEnd, setSelectingRangeEnd] = React.useState(false);
  const [tmpDate, setTmpDate] = React.useState(date);
  const [outside, setOutside] = React.useState<"朝" | "昼休み" | "放課後">(
    meta?.kind === "outside" ? meta.slot : "朝",
  );
  const [one, setOne] = React.useState<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10>(
    meta?.kind === "one" ? meta.period : 1,
  );
  const [two, setTwo] = React.useState<"1,2" | "3,4" | "5,6" | "7,8" | "9,10">(
    meta?.kind === "two" ? meta.pair : "1,2",
  );
  const [start, setStart] = React.useState<
    1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
  >(meta?.kind === "range" ? meta.start : 1);
  const [end, setEnd] = React.useState<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10>(
    meta?.kind === "range" ? meta.end : 2,
  );

  React.useEffect(() => {
    setSelectingRangeEnd(false);
    setTmpDate(date);
    setTab(meta?.kind && meta.kind !== "none" ? meta.kind : "outside");
    setOutside(meta?.kind === "outside" ? meta.slot : "朝");
    setOne(meta?.kind === "one" ? meta.period : 1);
    setTwo(meta?.kind === "two" ? meta.pair : "1,2");
    setStart(meta?.kind === "range" ? meta.start : 1);
    setEnd(meta?.kind === "range" ? meta.end : 2);
  }, [date, meta, open]);
  const displayedDate = open ? tmpDate : date;
  const parsedDate = parseISO(displayedDate);
  const selected = isValid(parsedDate) ? parsedDate : undefined;
  const weekday = selected?.getDay();
  const year = selected?.getFullYear() ?? new Date().getFullYear();
  const enums = sinceUntilFromMeta(date, meta);
  const periodLabel = deriveLabelFromEnums(
    date, enums.deadline_since, enums.deadline_until, lang,
  );

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function commit() {
    let m: DeadlineMeta | null = null;
    if (tmpDate) {
      if (tab === "outside") m = { kind: "outside", slot: outside };
      if (tab === "one") m = { kind: "one", period: one } as DeadlineMeta;
      if (tab === "two") m = { kind: "two", pair: two } as DeadlineMeta;
      if (tab === "range") m = { kind: "range", start, end } as DeadlineMeta;
    }
    onChange(tmpDate, m);
    close();
  }

  const editor = (
    <div id={`${id}-editor`} className="space-y-3">
      <Calendar
        className="mx-auto w-full max-w-sm bg-transparent p-0"
        locale={locale}
        weekStartsOn={0}
        mode="single"
        required
        selected={selected}
        defaultMonth={selected}
        onSelect={(day) => setTmpDate(format(day, "yyyy-MM-dd"))}
        showOutsideDays={false}
        captionLayout="dropdown"
        navLayout="after"
        startMonth={new Date(Math.min(1900, year), 0)}
        endMonth={new Date(Math.max(2100, year), 11)}
        formatters={{
          formatMonthDropdown: (month) => format(month, japanese ? "MM月" : "MMM", { locale }),
        }}
        modifiers={{
          sunday: { dayOfWeek: 0 },
          saturday: { dayOfWeek: 6 },
        }}
        modifiersClassNames={{
          sunday: "[&>button:not([data-selected-single=true])]:text-red-700! dark:[&>button:not([data-selected-single=true])]:text-red-400! [&>button[data-selected-single=true]]:bg-destructive! [&>button[data-selected-single=true]]:text-destructive-foreground!",
          saturday: "[&>button:not([data-selected-single=true])]:text-primary!",
        }}
        classNames={{
          root: "w-full",
          month: "flex w-full flex-col gap-2",
          month_caption: "flex min-h-11 items-center pr-24",
          dropdowns: "flex items-center gap-2",
          dropdown_root: "relative rounded-lg focus-within:ring-2 focus-within:ring-ring",
          dropdown: "absolute inset-0 h-full w-full cursor-pointer bg-popover opacity-0",
          caption_label: "flex min-h-11 items-center gap-0.5 px-1 text-sm font-semibold tabular-nums [&>svg]:size-3.5 [&>svg]:text-muted-foreground",
          nav: "absolute top-0 right-0 flex gap-1",
          button_previous: "flex size-11 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-40",
          button_next: "flex size-11 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-40",
          month_grid: "w-full table-fixed",
          weekdays: "",
          weekday: "pb-1 text-center text-xs font-medium text-muted-foreground",
          week: "",
          day: "text-center align-middle",
          day_button: "mx-auto max-w-11 rounded-full text-base tabular-nums data-[selected-single=true]:bg-primary! data-[selected-single=true]:text-primary-foreground!",
          today: "[&>button:not([data-selected-single=true])]:ring-1 [&>button:not([data-selected-single=true])]:ring-inset [&>button:not([data-selected-single=true])]:ring-border",
        }}
      />
      <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
        <button
          type="button"
          aria-pressed={tab === "outside"}
          onClick={() => setTab("outside")}
          className={`min-h-11 px-2 py-1 rounded ${
            tab === "outside" ? "bg-accent text-accent-foreground" : ""
          }`}
        >
          {japanese ? "授業外" : "Outside class"}
        </button>
        <button
          type="button"
          aria-pressed={tab === "one"}
          onClick={() => setTab("one")}
          className={`min-h-11 px-2 py-1 rounded ${
            tab === "one" ? "bg-accent text-accent-foreground" : ""
          }`}
        >
          {japanese ? "1コマ" : "1 period"}
        </button>
        <button
          type="button"
          aria-pressed={tab === "two"}
          onClick={() => setTab("two")}
          className={`min-h-11 px-2 py-1 rounded ${
            tab === "two" ? "bg-accent text-accent-foreground" : ""
          }`}
        >
          {japanese ? "2コマ" : "2 periods"}
        </button>
        <button
          type="button"
          aria-pressed={tab === "range"}
          onClick={() => setTab("range")}
          className={`min-h-11 px-2 py-1 rounded ${
            tab === "range" ? "bg-accent text-accent-foreground" : ""
          }`}
        >
          {japanese ? "範囲選択" : "Period range"}
        </button>
      </div>
      {tab === "outside" && (
        <div>
          <Label htmlFor={`${id}-time`}>{japanese ? "時間帯" : "Time of day"}</Label>
          <div className="mt-1">
            <Select
              value={outside}
              onValueChange={(v: string) => setOutside(v as any)}
            >
              <SelectTrigger id={`${id}-time`} className="min-h-11 w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OUTSIDE_SLOTS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {japanese ? s : { 朝: "Morning", 昼休み: "Lunch", 放課後: "After school" }[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {tab === "one" && (
        <div>
          <Label htmlFor={`${id}-time`}>{japanese ? "コマ" : "Period"}</Label>
          <div className="mt-1">
            <Select
              value={String(one)}
              onValueChange={(v: string) => setOne(parseInt(v, 10) as any)}
            >
              <SelectTrigger id={`${id}-time`} className="min-h-11 w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ONE_OPTIONS.map((s) => (
                  <SelectItem key={s} value={String(s)}>
                    {japanese ? `${s}限` : s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {tab === "two" && (
        <div>
          <Label htmlFor={`${id}-time`}>{japanese ? "コマ" : "Period"}</Label>
          <div className="mt-1">
            <Select value={two} onValueChange={(v: string) => setTwo(v as any)}>
              <SelectTrigger id={`${id}-time`} className="min-h-11 w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TWO_OPTIONS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {japanese ? `${s.replace(",", "〜")}限` : s.replace(",", "–")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {tab === "range" && (
        <div>
          <Label>{japanese ? "範囲" : "Range"}</Label>
          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {ONE_OPTIONS.map((s) => {
              const selected = s >= start && s <= end;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={selected}
                  className={
                    "h-11 rounded-md border text-sm px-2 " +
                    (selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-background")
                  }
                  onClick={() => {
                    if (!selectingRangeEnd) {
                      setStart(s);
                      setEnd(s);
                      setSelectingRangeEnd(true);
                    } else {
                      setStart(Math.min(start, s) as typeof start);
                      setEnd(Math.max(start, s) as typeof end);
                      setSelectingRangeEnd(false);
                    }
                  }}
                >
                  {japanese ? `${s}限` : s}
                </button>
              );
            })}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            {japanese
              ? "開始と終了のコマを順に選択"
              : "Select the start period, then the end period."}
          </div>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" className="min-h-11" onClick={close}>
          {dict.common.close}
        </Button>
        <Button type="button" className="min-h-11" disabled={!selected} onClick={commit}>
          {japanese ? "適用" : "Apply"}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="text-muted-foreground">{dict.tasks.deadline}</Label>
        <Button
          ref={triggerRef}
          id={id}
          type="button"
          variant="ghost"
          aria-expanded={open}
          aria-controls={open ? `${id}-editor` : undefined}
          aria-describedby={`${id}-value`}
          className={`min-h-11 h-auto w-2/3 flex-col gap-0.5 rounded-2xl px-3 py-2 text-base font-semibold tabular-nums ${
            open
              ? "aria-expanded:bg-foreground aria-expanded:text-background hover:bg-foreground dark:hover:bg-foreground"
              : "bg-muted hover:bg-accent"
          }`}
          onClick={() => setOpen(!open)}
        >
          <span id={`${id}-value`}>
            {selected ? (
              <>
                {format(selected, "yyyy/MM/dd")}{" "}
                <span className={
                  weekday === 0
                    ? (open ? "text-red-400 dark:text-red-700" : "text-red-700 dark:text-red-400")
                    : weekday === 6
                      ? (open ? "text-blue-300 dark:text-blue-700" : "text-primary")
                      : undefined
                }>
                  ({format(selected, "EEE", { locale })})
                </span>
                {!open && periodLabel && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {periodLabel}
                  </span>
                )}
              </>
            ) : (
              japanese ? "日付を選択" : "Choose a date"
            )}
          </span>
        </Button>
      </div>
      {open && editor}
    </div>
  );
}

// Utility to compute a representative RFC3339 moment if needed
// rfc3339FromMeta removed — server uses date + enums

// Compute deadline_since and deadline_until from date + meta, following the server’s mapping
export function sinceUntilFromMeta(
  date: string,
  meta: DeadlineMeta | null,
): { deadline_since?: string; deadline_until?: string } {
  if (!date || !meta) return {};
  // Map to enums: NONE|MORNING|P1..P6
  const toEnum = (period: number) => `P${period}`;
  switch (meta.kind) {
    case "outside": {
      if (meta.slot === "朝") {
        return { deadline_until: "MORNING" };
      }
      if (meta.slot === "昼休み") {
        return { deadline_until: "LUNCH" };
      }
      if (meta.slot === "放課後") {
        return { deadline_until: "AFTER_SCHOOL" };
      }
      return { deadline_since: "NONE", deadline_until: "NONE" };
    }
    case "one": {
      const p = Math.min(10, Math.max(1, meta.period));
      return { deadline_since: toEnum(p), deadline_until: toEnum(p) };
    }
    case "two": {
      const map: Record<string, [number, number]> = {
        "1,2": [1, 2],
        "3,4": [3, 4],
        "5,6": [5, 6],
        "7,8": [7, 8],
        "9,10": [9, 10],
      };
      const [s, e] = map[meta.pair];
      return { deadline_since: toEnum(s), deadline_until: toEnum(e) };
    }
    case "range": {
      const s = Math.min(10, Math.max(1, meta.start));
      const e = Math.min(10, Math.max(1, meta.end));
      const [ss, ee] = s <= e ? [s, e] : [e, s];
      return { deadline_since: toEnum(ss), deadline_until: toEnum(ee) };
    }
    default:
      return {};
  }
}

// Friendly label for UI from since/until
export function deriveLabelFromEnums(
  date: string,
  since?: string | null,
  until?: string | null,
  lang?: "ja" | "en",
): string {
  const l = lang || "ja";
  const norm = (s?: string | null) => (s || "").toUpperCase();
  const s = norm(since);
  const u = norm(until);
  if (u === "MORNING") return l === "ja" ? `朝まで` : `until morning`;
  if (u === "LUNCH") return l === "ja" ? `昼休みまで` : `until lunch`;
  if (u === "AFTER_SCHOOL")
    return l === "ja" ? `放課後まで` : `until after school`;
  const toNum = (v: string) =>
    v.startsWith("P") ? parseInt(v.slice(1), 10) : 0;
  const ps = toNum(s);
  const pu = toNum(u);
  if (pu && ps) {
    return ps === pu
      ? l === "ja"
        ? `${pu}限まで`
        : `until period ${pu}`
      : l === "ja"
        ? `${ps}〜${pu}限まで`
        : `period ${ps} to ${pu}`;
  }
  if (pu) return l === "ja" ? `${pu}限まで` : `until period ${pu}`;
  return "";
}
