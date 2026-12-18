import * as React from "react";

type ThemeMode = "light" | "dark" | "system";

function readTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem("theme");
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function applyTheme(theme: ThemeMode) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function useThemeMode() {
  const [theme, setMode] = React.useState<ThemeMode>("system");

  React.useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const mode = readTheme();
      setMode(mode);
      applyTheme(mode);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "theme" || event.key === null) update();
    };
    update();
    media.addEventListener("change", update);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function setTheme(value: string) {
    if (value !== "light" && value !== "dark" && value !== "system") return;
    try {
      if (value === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", value);
    } catch {}
    setMode(value);
    applyTheme(value);
  }

  return { theme, setTheme };
}
