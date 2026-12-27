import { ArrowUpRight, BookOpen, BriefcaseBusiness, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLang } from "@/react/LanguageProvider";

export default function MorePage() {
  const { dict } = useLang();
  const services = [
    {
      href: "https://learn.taskly.iy0306.com/",
      title: "Taskly Learn",
      description: dict.more.learnDescription,
      icon: BookOpen,
    },
    {
      href: "https://nnct-corp-guidance-2026.taskly.iy0306.com/",
      title: dict.more.guidanceTitle,
      description: dict.more.guidanceDescription,
      icon: BriefcaseBusiness,
    },
  ];

  return (
    <div className="max-w-4xl space-y-6 sm:space-y-8">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold sm:text-3xl">{dict.more.title}</h1>
        <Button asChild variant="outline" className="min-h-11">
          <a href="/settings/overview">
            <Settings2 aria-hidden="true" />
            {dict.settings.title}
          </a>
        </Button>
      </header>
      <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        {services.map(({ href, title, description, icon: Icon }) => (
          <li key={href}>
            <a
              href={href}
              className="block h-full rounded-xl border bg-card p-4 text-card-foreground hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-5"
            >
              <div className="mb-3 flex items-start justify-between gap-3">
                <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </div>
              <h2 className="font-semibold">{title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-pretty text-muted-foreground">{description}</p>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
