import { CalendarPlus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useLang } from "@/react/LanguageProvider";

type IcalSettingsLinkProps = {
  kind: "tasks" | "timetable" | "events";
};

export function IcalSettingsLink({ kind }: IcalSettingsLinkProps) {
  const { lang } = useLang();
  const labels = lang === "ja"
    ? { tasks: "課題のiCal設定", timetable: "時間割のiCal設定", events: "年間行事のiCal設定" }
    : { tasks: "Task iCal settings", timetable: "Timetable iCal settings", events: "School events iCal settings" };
  const params = new URLSearchParams({ kind });

  return (
    <Button asChild variant="outline" className="min-h-9">
      <Link to={`/settings/ical?${params}`}>
        <CalendarPlus aria-hidden="true" /> {labels[kind]}
      </Link>
    </Button>
  );
}
