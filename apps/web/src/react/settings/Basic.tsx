"use client";
import * as React from "react";
import SettingsShell from "@/react/SettingsShell";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { getApiBase, webFetch } from "@/lib/api";
import { gql } from "@/lib/graphql";
import { useLang } from "@/react/LanguageProvider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ACCOUNT_DATA_URL = "https://policies.taskly.iy0306.com/account-data/";

export default function SettingsBasic() {
  const authProfileURL = import.meta.env.PUBLIC_AUTH_PROFILE_URL?.trim();
  const [displayName, setDisplayName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [notificationLang, setNotificationLang] = React.useState<"ja" | "en">(
    "ja"
  );
  const [loading, setLoading] = React.useState(false);
  const [closureOpen, setClosureOpen] = React.useState(false);
  const [closingAccount, setClosingAccount] = React.useState(false);
  const { toast } = useToast();
  const { dict } = useLang();

  React.useEffect(() => {
    async function fetchMe() {
      try {
        const data = await gql<{
          me: { display_name?: string; email: string };
        }>(`query{ me{ display_name email } }`);
        setDisplayName(data.me.display_name || "");
        setEmail(data.me.email || "");
      } catch {}
    }
    async function fetchLang() {
      try {
        const base = getApiBase();
        const res = await webFetch(`${base}/settings/lang`, {
          headers: {
            "X-Client-Platform": "web",
          },
        });
        if (res.ok) {
          const json = await res.json();
          if (
            json?.notification_lang === "ja" ||
            json?.notification_lang === "en"
          ) {
            setNotificationLang(json.notification_lang);
          }
        }
      } catch {}
    }
    if (!authProfileURL) fetchMe();
    fetchLang();
  }, [authProfileURL]);

  async function save() {
    setLoading(true);
    try {
      if (!authProfileURL) {
        await gql<{ updateMe: boolean }>(
          `mutation($name:String!){ updateMe(display_name:$name) }`,
          { name: displayName }
        );
      }
      const base = getApiBase();
      const res = await webFetch(`${base}/settings/lang`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
        },
        body: JSON.stringify({ notification_lang: notificationLang }),
      });
      if (!res.ok) throw new Error(dict.settingsBasic.emailLanguageSaveFailed);
      toast({ title: dict.settingsBasic.saved });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsBasic.saveFailed,
        description: e?.message,
      });
    } finally {
      setLoading(false);
    }
  }

  async function deleteAccount() {
    if (closingAccount) return;
    setClosingAccount(true);
    try {
      await gql<{ deleteMe: boolean }>(`mutation{ deleteMe }`);
      location.href = "/";
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: dict.settingsBasic.deleteFailed,
        description: e?.message || undefined,
      });
    } finally {
      setClosingAccount(false);
    }
  }

  return (
    <SettingsShell
      title={dict.settingsBasic.heading}
      path="/settings/basic"
    >
      <div className="space-y-6">
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {!authProfileURL && (
            <>
              <div className="grid max-w-lg gap-2">
                <Label htmlFor="email">{dict.settingsBasic.email}</Label>
                <Input id="email" className="min-h-11" value={email} disabled readOnly />
              </div>
              <div className="grid max-w-lg gap-2">
                <Label htmlFor="display_name">
                  {dict.settingsBasic.displayName}
                </Label>
                <Input
                  id="display_name"
                  className="min-h-11"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
            </>
          )}
          <div className="grid max-w-lg gap-2">
            <Label htmlFor="notification_lang">
              {dict.settingsBasic.notificationLang}
            </Label>
            <Select
              value={notificationLang}
              onValueChange={(value) => {
                if (value === "ja" || value === "en") {
                  setNotificationLang(value);
                }
              }}
            >
              <SelectTrigger id="notification_lang" className="min-h-11 w-full">
                <SelectValue placeholder={dict.tasks.selectPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ja">{dict.common.japanese}</SelectItem>
                <SelectItem value="en">{dict.common.english}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" className="min-h-11" disabled={loading}>
            {loading ? dict.common.saving : dict.common.save}
          </Button>
        </form>
        <Card className="mt-8 space-y-4 border-destructive/25 p-4 shadow-none sm:p-5">
          <div className="space-y-2">
            <h2 className="font-medium">
              {dict.settingsBasic.deleteAccount}
            </h2>
            <p className="text-sm text-muted-foreground">
              {dict.settingsBasic.closureSummary}
            </p>
            <p className="text-sm">
              <a className="text-muted-foreground underline underline-offset-4 hover:text-foreground" href={ACCOUNT_DATA_URL}>
                {dict.settingsBasic.erasureLink}
              </a>
            </p>
          </div>
          <AlertDialog open={closureOpen} onOpenChange={(open) => {
            if (!closingAccount) setClosureOpen(open);
          }}>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" className="min-h-11 w-fit">
                {dict.settingsBasic.startClosure}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {dict.settingsBasic.deleteConfirmTitle}
                </AlertDialogTitle>
                <AlertDialogDescription className="text-left">
                  <span className="block">{dict.settingsBasic.closureAccess}</span>
                  <span className="mt-2 block">{dict.settingsBasic.closureData}</span>
                  <a className="mt-2 inline-block" href={ACCOUNT_DATA_URL}>{dict.settingsBasic.erasureLink}</a>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={closingAccount}>{dict.common.cancel}</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={closingAccount}
                  onClick={(event) => {
                    event.preventDefault();
                    void deleteAccount();
                  }}
                >
                  {closingAccount ? dict.settingsBasic.closingAccount : dict.settingsBasic.deleteAccount}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </Card>
      </div>
    </SettingsShell>
  );
}
