import * as React from "react";
import { Avatar, AvatarFallback } from "../components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  BookOpen,
  ChevronDown,
  FileCode2,
  GitBranch,
  GraduationCap,
  Languages,
  ListTodo,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  ScrollText,
  Settings,
  Shield,
  Sun,
  User as UserIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { gql } from "@/lib/graphql";
import { toast } from "@/hooks/use-toast";
import { useLang } from "./LanguageProvider";
import { useThemeMode } from "./hooks/useThemeMode";

type Me = { id: number; email: string; display_name?: string | null; is_admin: boolean; is_manager: boolean };

const itemClass = "min-h-10 cursor-pointer";

export default function UserMenu({ workspace = false }: { workspace?: boolean }) {
  const [me, setMe] = React.useState<Me | null | undefined>(undefined);
  const [open, setOpen] = React.useState(false);
  const { lang, setLang, dict } = useLang();
  const { theme, setTheme } = useThemeMode();
  const d = dict.common;

  React.useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      gql<{ me: Me }>(`query{ me{ id email display_name is_admin is_manager } }`, undefined, {
        redirectOnUnauthorized: false,
        signal: request.signal,
      })
        .then((data) => { if (!request.signal.aborted) setMe(data.me ?? null); })
        .catch(() => { if (!request.signal.aborted) setMe(null); });
    };
    const close = () => setOpen(false);
    refresh();
    document.addEventListener("astro:before-preparation", close);
    document.addEventListener("astro:page-load", refresh);
    return () => {
      controller?.abort();
      document.removeEventListener("astro:before-preparation", close);
      document.removeEventListener("astro:page-load", refresh);
    };
  }, []);

  const logout = async () => {
    try {
      const result = await gql<{ logout: boolean }>(`mutation{ logout }`);
      if (!result.logout) throw new Error("logout failed");
      toast({ title: dict.toast.loggedOut });
      const authLogout = import.meta.env.PUBLIC_AUTH_LOGOUT_URL;
      window.location.href = authLogout || "/login";
    } catch {
      toast({
        variant: "destructive",
        title: dict.toast.logoutFailed,
      });
    }
  };

  const rawName = me?.display_name?.trim() || me?.email || "";
  const name = rawName || (me ? d.user : d.menu);
  const initials = rawName
    .split(/\s+|@/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase())
    .join("");
  const themes = [
    { value: "light", label: d.themeLight, icon: Sun },
    { value: "dark", label: d.themeDark, icon: Moon },
    { value: "system", label: d.themeSystem, icon: Monitor },
  ] as const;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={me ? `${d.accountMenu}: ${name}` : d.accountMenu}
          className={cn(
            "flex min-h-11 max-w-44 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring sm:max-w-60",
            workspace && "md:w-full md:max-w-none",
          )}
        >
          <Avatar aria-hidden="true" className="size-8">
            <AvatarFallback className="bg-primary/10 font-semibold text-foreground">
              {initials || <UserIcon className="size-4" />}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={workspace ? "top" : "bottom"}
        align="end"
        collisionPadding={12}
        className="w-64 max-w-[calc(100vw-1.5rem)]"
      >
        {me && (
          <>
            <DropdownMenuLabel className="space-y-1">
              <span className="block break-words text-sm font-medium text-foreground">{name}</span>
              {me.email && me.email !== name && <span className="block break-all">{me.email}</span>}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {!workspace && (
              <>
                <DropdownMenuItem asChild className={itemClass}>
                  <a href="/home"><ListTodo aria-hidden="true" /> {dict.home.title}</a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className={itemClass}>
                  <a href="/settings"><Settings aria-hidden="true" /> {d.settings}</a>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem asChild className={itemClass}>
              <a href="/fifth-year-electives"><GraduationCap aria-hidden="true" /> {d.fifthYearElectives}</a>
            </DropdownMenuItem>
            {(me.is_admin || me.is_manager) && (
              <DropdownMenuItem asChild className={itemClass}>
                <a href="/admin"><Shield aria-hidden="true" /> {d.admin}</a>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {me === null && (
          <>
            <DropdownMenuItem asChild className={itemClass}>
              <a href="/login"><LogIn aria-hidden="true" /> {d.login}</a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className={itemClass}>
            <Languages aria-hidden="true" /> {d.language}
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent collisionPadding={12} className="w-36">
              <DropdownMenuRadioGroup value={lang} onValueChange={(value) => {
                if (value === "ja" || value === "en") setLang(value);
              }}>
                <DropdownMenuRadioItem value="ja" className={itemClass}>{d.japanese}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="en" className={itemClass}>English</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className={itemClass}>
            <Monitor aria-hidden="true" /> {d.theme}
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent collisionPadding={12} className="w-36">
              <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                {themes.map(({ value, label, icon: Icon }) => (
                  <DropdownMenuRadioItem key={value} value={value} className={itemClass}>
                    <Icon aria-hidden="true" /> {label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={itemClass}>
          <a href="/guide"><BookOpen aria-hidden="true" /> {d.guide}</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <a href="https://cdn.taskly.iy0306.com/docs/api/index.html"><FileCode2 aria-hidden="true" /> {d.apiDocumentation}</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <a href="https://policies.taskly.iy0306.com/"><ScrollText aria-hidden="true" /> {d.termsAndPolicies}</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={itemClass}>
          <a href="https://github.com/asari194617/taskly"><GitBranch aria-hidden="true" /> GitHub</a>
        </DropdownMenuItem>
        {me && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" className={itemClass} onSelect={logout}>
              <LogOut aria-hidden="true" /> {d.logout}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
