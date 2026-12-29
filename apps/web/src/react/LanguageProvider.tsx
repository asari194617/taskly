import * as React from "react";
import { t, type Lang } from "@/lib/i18n";

const defaultLanguage = "ja";
const LangContext = React.createContext<{ lang: Lang; dict: ReturnType<typeof t> }>({
  lang: defaultLanguage,
  dict: t(defaultLanguage),
});

function readBrowserLanguage(): Lang {
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language || defaultLanguage];
  for (const language of preferred) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "ja" || base === "en") return base;
  }
  return "en";
}

function subscribe(listener: () => void) {
  window.addEventListener("languagechange", listener);
  return () => window.removeEventListener("languagechange", listener);
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const lang = React.useSyncExternalStore<Lang>(subscribe, readBrowserLanguage, () => defaultLanguage);
  const value = React.useMemo(() => ({ lang, dict: t(lang) }), [lang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return React.useContext(LangContext);
}
