import { ArrowUpRight, ChevronRight } from "lucide-react";
import SettingsShell from "@/react/SettingsShell";
import { useLang } from "@/react/LanguageProvider";
import { settingsNavigation } from "@/react/settings/navigation";

export default function SettingsPage() {
  const { dict } = useLang();

  return (
    <SettingsShell title={dict.settings.title} description={dict.settings.description}>
      <div className="space-y-7">
        {settingsNavigation(dict).map(({ label, items }) => (
          <section key={label}>
            <h2 className="mb-3 text-sm font-semibold text-balance">{label}</h2>
            <ul className="divide-y rounded-lg border">
              {items.map(({ href, label, description, icon: Icon, path }) => (
                <li key={href} className="first:rounded-t-lg last:rounded-b-lg">
                  <a
                    href={href}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[inherit] px-3 py-3.5 hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="mt-0.5 block text-sm leading-relaxed text-pretty text-muted-foreground">{description}</span>
                    </span>
                    {path === href
                      ? <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                      : <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </SettingsShell>
  );
}
