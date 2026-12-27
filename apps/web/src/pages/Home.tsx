import TasksList from "../react/TasksList";
import { useLang } from "@/react/LanguageProvider";

export default function HomePage() {
  const { dict } = useLang();
  return (
    <div className="max-w-5xl space-y-6 sm:space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-balance sm:text-3xl">{dict.home.title}</h1>
        <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{dict.home.description}</p>
      </header>
      <TasksList />
    </div>
  );
}
