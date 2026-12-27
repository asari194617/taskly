import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { IcalSettingsLink } from "@/components/IcalSettingsLink";
import { Button } from "@/components/ui/button";
import { useLang } from "@/react/LanguageProvider";
import { loadTermView, type Cohort, type SchoolEvent, type TermSummary } from "./api";
import { academicCopy } from "./copy";
import { dayLabel, schoolDateRange } from "./dates";

function EventRange({ event }: { event: SchoolEvent }) {
  const { lang } = useLang();
  return <time dateTime={event.startsOn} className="text-xs font-medium text-muted-foreground tabular-nums">
    {schoolDateRange(event.startsOn, event.endsOn, lang)}
  </time>;
}

export function WeekEvents({ events }: { events: SchoolEvent[] }) {
  const { lang } = useLang();
  const copy = academicCopy(lang);
  if (!events.length) return null;

  return (
    <section className="grid gap-2 rounded-lg border bg-muted/25 px-3 py-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-5 sm:px-4">
      <h2 className="flex items-start gap-2 pt-0.5 text-sm font-semibold">
        <CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /> {copy.weekEvents}
      </h2>
      <ul className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {events.map((event) => (
          <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
            <EventRange event={event} /><span className="wrap-break-word">{event.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AnnualEvents({ term, cohort }: { term: TermSummary; cohort: Cohort }) {
  const { lang, dict } = useLang();
  const copy = academicCopy(lang);
  const [state, setState] = useState<{ events?: SchoolEvent[]; failed?: boolean }>({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState({});
    const year = term.academicYear;
    void loadTermView(term.id, cohort.id, `${year}-04-01`, `${year + 1}-03-31`, request.signal).then(
      (view) => { if (!request.signal.aborted) setState({ events: view.events ?? [] }); },
      () => { if (!request.signal.aborted) setState({ failed: true }); },
    );
    return () => request.abort();
  }, [cohort.id, term.id, term.academicYear, retry]);

  const months = new Map<string, SchoolEvent[]>();
  for (const event of [...(state.events ?? [])].sort((a, b) => a.startsOn.localeCompare(b.startsOn))) {
    const month = event.startsOn.slice(0, 7);
    const list = months.get(month);
    if (list) list.push(event);
    else months.set(month, [event]);
  }
  return (
    <section className="space-y-4 pt-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{copy.eventYear(term.academicYear)}</h2>
        <IcalSettingsLink kind="events" />
      </header>
      {state.failed ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive">{copy.eventsFailed}</p>
          <Button type="button" variant="outline" onClick={() => setRetry(retry + 1)}>{dict.common.reload}</Button>
        </div>
      ) : state.events ? (
        months.size > 0 ? (
          <div className="overflow-hidden rounded-lg border bg-card">
            {Array.from(months, ([month, events]) => (
              <section key={month} className="border-b last:border-b-0">
                <h3 className="border-b bg-muted/45 px-4 py-2 text-sm font-semibold">
                  {dayLabel(`${month}-01`, lang, { year: "numeric", month: "long" })}
                </h3>
                <ul className="divide-y">
                  {events.map((event) => (
                    <li key={event.id} className="grid grid-cols-[minmax(5rem,auto)_1fr] items-baseline gap-3 px-4 py-2.5 text-sm sm:grid-cols-[10rem_1fr]">
                      <EventRange event={event} /><span className="wrap-break-word">{event.name}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : <p className="rounded-lg border px-4 py-6 text-muted-foreground">{copy.noEvents}</p>
      ) : <p role="status" className="px-1 py-2 text-muted-foreground">{dict.common.loading}…</p>}
    </section>
  );
}
