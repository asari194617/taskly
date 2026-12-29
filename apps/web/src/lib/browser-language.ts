import type { Lang } from "./i18n";

// Keep this self-contained so it can also run before the client bundle loads.
export function readBrowserLanguage(browser: Pick<Navigator, "language" | "languages">): Lang {
  const preferred = browser.languages?.length ? browser.languages : [browser.language || "ja"];
  for (const language of preferred) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "ja" || base === "en") return base;
  }
  return "en";
}
