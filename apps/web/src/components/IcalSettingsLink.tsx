import { CalendarPlus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useLang } from "@/react/LanguageProvider";

type IcalSettingsLinkProps = (
  | { kind: "tasks" | "events"; cohortId?: never }
  | { kind: "timetable"; cohortId: string }
) & { newTab?: boolean };

export function IcalSettingsLink({ kind, cohortId, newTab }: IcalSettingsLinkProps) {
  const { lang } = useLang();
  const labels = lang === "ja"
    ? { tasks: "課題のiCal設定", timetable: "時間割のiCal設定", events: "年間行事のiCal設定" }
    : { tasks: "Task iCal settings", timetable: "Timetable iCal settings", events: "School events iCal settings" };
  const params = new URLSearchParams({ kind });
  if (cohortId) params.set("cohort", cohortId);

  return (
    <Button asChild variant="outline" className="min-h-9">
      <Link
        to={`/settings/ical?${params}`}
        target={newTab ? "_blank" : undefined}
        rel={newTab ? "noopener noreferrer" : undefined}
      >
        <CalendarPlus aria-hidden="true" /> {labels[kind]}
        {newTab && <span className="sr-only">{lang === "ja" ? "（別タブ）" : "(new tab)"}</span>}
      </Link>
    </Button>
  );
}
