import { ArrowUpRight, CalendarDays, Ellipsis, ListTodo } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLang } from "./LanguageProvider";
import { settingsNavigation } from "./settings/navigation";

const linkClass = "flex min-h-11 min-w-0 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-ring md:min-h-9";

export default function WorkspaceNavigation({ path }: { path: string }) {
  const { dict } = useLang();
  const isSettings = path.startsWith("/settings/");
  const isMore = path === "/settings" || isSettings;
  const isTimetable = path === "/timetable";
  const links = [
    { href: "/home", label: dict.home.title, icon: ListTodo, selected: !isMore && !isTimetable },
    { href: "/timetable", label: dict.common.timetable, icon: CalendarDays, selected: isTimetable },
    { href: "/settings", label: dict.more.title, icon: Ellipsis, selected: isMore },
  ];

  return (
    <div className="px-3 py-1 md:px-4 md:py-3">
      <nav aria-label={dict.common.mainNavigation} className="grid grid-cols-3 gap-1 md:grid-cols-1">
        {links.map(({ href, label, icon: Icon, selected }) => (
          <a
            key={href}
            href={href}
            aria-current={path === href ? "page" : selected ? "location" : undefined}
            className={cn(
              linkClass,
              "min-h-14 flex-col justify-center gap-1 px-1 text-xs md:min-h-9 md:flex-row md:justify-start md:gap-2 md:px-3 md:text-sm",
              selected && "bg-primary/10 font-semibold text-foreground hover:bg-primary/10 hover:text-foreground",
            )}
          >
            <Icon className={cn("size-5 shrink-0 md:size-4", selected && "text-primary")} aria-hidden="true" />
            {label}
          </a>
        ))}
      </nav>
      {isSettings && (
        <nav aria-label={dict.settings.sections} className="mt-5 hidden space-y-5 border-t border-sidebar-border pt-5 md:block">
          {settingsNavigation(dict).map(({ label, items }) => (
            <div key={label}>
              <p className="mb-1 px-3 text-xs font-medium text-muted-foreground">{label}</p>
              <ul className="space-y-1">
                {items.map(({ href, path: itemPath, icon: Icon, label }) => (
                  <li key={href}>
                    <a
                      href={href}
                      aria-current={itemPath === path ? "page" : undefined}
                      className={cn(linkClass, itemPath === path && "bg-sidebar-accent font-semibold text-sidebar-foreground")}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1">{label}</span>
                      {itemPath !== href && <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      )}
    </div>
  );
}
