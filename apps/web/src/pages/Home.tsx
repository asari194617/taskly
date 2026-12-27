import { IcalSettingsLink } from "@/components/IcalSettingsLink";
import { useLang } from "@/react/LanguageProvider";
import TasksList from "../react/TasksList";

export default function HomePage() {
  const { dict } = useLang();
  return (
    <div className="max-w-5xl space-y-6 sm:space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <h1 className="text-2xl font-semibold text-balance sm:text-3xl">{dict.home.title}</h1>
        <IcalSettingsLink kind="tasks" />
      </header>
      <TasksList />
    </div>
  );
}
