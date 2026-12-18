import type { ReactNode } from "react";
import { ArrowUpRight, ChevronDown, LayoutList } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLang } from "./LanguageProvider";
import { settingsNavigation } from "./settings/navigation";

export default function SettingsShell({
  title,
  description,
  path,
  action,
  children,
}: {
  title: string;
  description?: string;
  path?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { dict } = useLang();

  return (
    <div className="max-w-4xl space-y-6 sm:space-y-8">
      <header>
        {path && (
          <div className="mb-4 md:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-11 w-full justify-between">
                  <span className="flex items-center gap-2">
                    <LayoutList aria-hidden="true" />
                    {dict.settings.sections}
                  </span>
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
                {settingsNavigation(dict).map(({ label, items }, index) => (
                  <DropdownMenuGroup key={label}>
                    {index > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuLabel>{label}</DropdownMenuLabel>
                    {items.map(({ href, label, icon: Icon, path: itemPath }) => (
                      <DropdownMenuItem key={href} asChild className="min-h-11 aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold">
                        <a href={href} aria-current={itemPath === path ? "page" : undefined}>
                          <Icon aria-hidden="true" />
                          <span className="flex-1">{label}</span>
                          {itemPath !== href && <ArrowUpRight aria-hidden="true" />}
                        </a>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold text-balance sm:text-3xl">{title}</h1>
            {description && <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      </header>
      {children}
    </div>
  );
}
