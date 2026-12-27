import * as React from "react";
import { useLang } from "../LanguageProvider";
import TasksList from "../TasksList";

export default function HomePage() {
  const { dict } = useLang();
  const d = dict.home;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">{d.title}</h1>
      <div>
        <TasksList />
      </div>
    </div>
  );
}
