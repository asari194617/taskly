import { useLang } from "@/react/LanguageProvider";
export default function LandingPage() {
  const { dict } = useLang();
  return (
    <div className="mx-auto max-w-5xl space-y-10">
      {/* Hero */}
      <div className="space-y-3">
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight">{dict.landing.hero.title}</h1>
        <p className="text-muted-foreground">{dict.landing.hero.tagline}</p>
        <div className="flex items-center gap-3 pt-1">
          <a
            href="/login"
            className="inline-flex h-9 items-center justify-center rounded-2xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            {dict.landing.hero.loginCta}
          </a>
          <a
            href="/settings/overview"
            className="inline-flex h-9 items-center justify-center rounded-2xl border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-muted"
          >
            {dict.landing.hero.settingsCta}
          </a>
        </div>
      </div>

      {/* Features */}
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{dict.landing.features.title}</h2>
        <div className="grid md:grid-cols-3 gap-4">
          <div className="rounded-lg border p-4 bg-card">
            <div className="font-medium">{dict.landing.features.fast.title}</div>
            <p className="text-sm text-muted-foreground mt-1">{dict.landing.features.fast.desc}</p>
          </div>
          <div className="rounded-lg border p-4 bg-card">
            <div className="font-medium">{dict.landing.features.push.title}</div>
            <p className="text-sm text-muted-foreground mt-1">{dict.landing.features.push.desc}</p>
          </div>
          <div className="rounded-lg border p-4 bg-card">
            <div className="font-medium">{dict.landing.features.api.title}</div>
            <p className="text-sm text-muted-foreground mt-1">{dict.landing.features.api.desc}</p>
          </div>
          <div className="rounded-lg border p-4 bg-card">
            <div className="font-medium">{dict.landing.features.ical.title}</div>
            <p className="text-sm text-muted-foreground mt-1">{dict.landing.features.ical.desc}</p>
          </div>
          <div className="rounded-lg border p-4 bg-card">
            <div className="font-medium">{dict.landing.features.security.title}</div>
            <p className="text-sm text-muted-foreground mt-1">{dict.landing.features.security.desc}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
