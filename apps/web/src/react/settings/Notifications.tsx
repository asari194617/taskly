"use client";
import { AlertCircleIcon } from "lucide-react";
import * as React from "react";
import SettingsShell from "@/react/SettingsShell";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useLang } from "@/react/LanguageProvider";
import { toast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { webFetch } from "@/lib/api";
import { applyNotificationSetting, saveNotificationSetting } from "@/features/notifications/settings";

const apiBase =
  (import.meta as any).env.PUBLIC_API_URL || "http://localhost:3063";

function supportsWebPush() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function getPushRegistration() {
  // Register directly on settings pages, including client-side navigation.
  const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  if (registration.active) return registration;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Service Worker registration timed out")), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function NotificationSwitch({
  label,
  ...props
}: React.ComponentProps<typeof Switch> & { label: string }) {
  return (
    <div className="flex items-center gap-4 px-3 sm:px-4">
      <label htmlFor={props.id} className="flex min-h-12 flex-1 cursor-pointer items-center py-2 text-sm font-medium">
        {label}
      </label>
      <Switch {...props} />
    </div>
  );
}

function urlB64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function applicationServerKeysMatch(
  subscription: PushSubscription,
  expected: Uint8Array
) {
  const current = subscription.options.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return (
    bytes.length === expected.length &&
    bytes.every((value, index) => value === expected[index])
  );
}

export default function SettingsNotifications() {
  const { dict } = useLang();
  const [isOpenWebPushModal, setIsOpenWebPushModal] = React.useState(false);
  const [emailOn, setEmailOn] = React.useState(true);
  const [pushOn, setPushOn] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [supported, setSupported] = React.useState(true);
  const [checking, setChecking] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [perm, setPerm] = React.useState<NotificationPermission>("default");
  const [typeTask, setTypeTask] = React.useState<boolean>(true);
  const [typeMorning, setTypeMorning] = React.useState<boolean>(true);
  const [typeEvening, setTypeEvening] = React.useState<boolean>(true);
  const [typeDayShift, setTypeDayShift] = React.useState<boolean>(true);
  const [devices, setDevices] = React.useState<
    Array<{ id: number; name: string; is_enabled: boolean }>
  >([]);
  const vapidKeyRef = React.useRef<Promise<string> | null>(null);
  const renewalEndpoint = React.useRef<string | null>(null);

  const loadDevices = React.useCallback(async () => {
    try {
      const res = await webFetch(`${apiBase}/push/devices`, {
        headers: {
          "X-Client-Platform": "web",
        },
      });
      if (!res.ok) return;
      const items = await res.json();
      if (Array.isArray(items)) setDevices(items);
    } catch {}
  }, []);

  React.useEffect(() => {
    (async () => {
      try {
        const h = {
          "X-Client-Platform": "web",
        } as any;
        // methods
        const m = await webFetch(`${apiBase}/settings/notification-methods`, {
          headers: h,
        });
        if (m.ok) {
          const j = await m.json();
          if (typeof j.email === "boolean") setEmailOn(j.email);
        }
        // types
        const t = await webFetch(`${apiBase}/settings/notification-types`, {
          headers: h,
        });
        if (t.ok) {
          const jj = await t.json();
          setTypeTask(jj?.TASK !== false);
          setTypeMorning(jj?.TASK_MORNING !== false);
          setTypeEvening(jj?.TASK_EVENING !== false);
          setTypeDayShift(jj?.DAYSHIFT !== false);
        }
        await loadDevices();
      } catch {}
    })();
  }, [loadDevices]);
  const fetchVapidKey = React.useCallback(async (): Promise<string> => {
    const res = await webFetch(`${apiBase}/push/vapidPublicKey`);
    if (!res.ok) throw new Error(dict.settingsNotifications.errorVapidFetch);
    const data = await res.json();
    if (!data?.publicKey) throw new Error(dict.settingsNotifications.errorVapidEmpty);
    return data.publicKey as string;
  }, [dict.settingsNotifications.errorVapidFetch, dict.settingsNotifications.errorVapidEmpty]);

  React.useEffect(() => {
    // Warm the public key while the user reads the page. This keeps the click
    // handler focused on the browser permission/subscription operations.
    vapidKeyRef.current = fetchVapidKey().catch((error) => {
      vapidKeyRef.current = null;
      throw error;
    });
    void vapidKeyRef.current.catch(() => {});
  }, [fetchVapidKey]);

  const refreshPushStatus = React.useCallback(async () => {
    const available = supportsWebPush();
    setSupported(available);
    if (!available) {
      setPushOn(false);
      return;
    }
    setPerm(Notification.permission);
    const reg = await getPushRegistration();
    const sub = await reg.pushManager.getSubscription();
    if (!sub || Notification.permission !== "granted") {
      setPushOn(false);
      return;
    }
    const vapid = await (vapidKeyRef.current || fetchVapidKey());
    if (!applicationServerKeysMatch(sub, urlB64ToUint8Array(vapid))) {
      setPushOn(false);
      return;
    }
    const res = await webFetch(`${apiBase}/push/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    if (!res.ok) throw new Error(dict.settingsNotifications.errorFetchSubs);
    const result = await res.json();
    // A retired subscription may still exist in the browser. Registering
    // that endpoint again would repeat the same 404/410 delivery failure.
    renewalEndpoint.current = result.registered === false ? sub.endpoint : null;
    setPushOn(result.enabled === true);
  }, [dict.settingsNotifications.errorFetchSubs, fetchVapidKey]);

  React.useEffect(() => {
    refreshPushStatus().catch(() => {
      setPushOn(false);
    }).finally(() => setLoading(false));
  }, [refreshPushStatus]);

  const subscribe = async () => {
    try {
      if (!supportsWebPush())
        throw new Error(dict.settingsNotifications.errorPushUnsupported);
      let permission: NotificationPermission =
        typeof Notification !== "undefined"
          ? Notification.permission
          : "default";
      // Permission must be requested before any network await so browsers keep
      // this operation associated with the user's switch click.
      if (permission === "default") {
        permission = await Notification.requestPermission();
        setPerm(permission);
      }
      if (permission !== "granted")
        throw new Error(dict.settingsNotifications.errorNotAllowed);

      const [swReg, vapid] = await Promise.all([
        getPushRegistration(),
        vapidKeyRef.current || fetchVapidKey(),
      ]);
      const appServerKey = urlB64ToUint8Array(vapid);
      const existing = await swReg.pushManager.getSubscription();
      let sub: PushSubscription | null = existing;

      // Reuse a valid browser subscription and re-sync it to the API. Replacing
      // every subscription made the setting fragile and could discard a
      // working subscription before the replacement succeeded.
      if (existing && (
        !applicationServerKeysMatch(existing, appServerKey) ||
        existing.endpoint === renewalEndpoint.current
      )) {
        const remove = await webFetch(`${apiBase}/push/unsubscribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: existing.endpoint }),
        });
        if (!remove.ok) throw new Error(dict.settingsNotifications.errorServerRegister);
        await existing.unsubscribe();
        sub = null;
      }

      if (!sub) {
        sub = await swReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      }
      if (!sub) throw new Error("subscription failed");
      const key = sub.toJSON() as any;
      const res = await webFetch(`${apiBase}/push/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
        },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          P256dh: key.keys?.p256dh,
          Auth: key.keys?.auth,
        }),
      });
      if (!res.ok)
        throw new Error(dict.settingsNotifications.errorServerRegister);
      renewalEndpoint.current = null;
      setPushOn(true);
      await loadDevices();
      toast({ title: dict.settingsNotifications.enabledMsg });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: e.message || dict.settingsNotifications.errorGeneric,
      });
      throw e;
    }
  };

  const unsubscribe = async () => {
    if (!("serviceWorker" in navigator)) return;
    const reg = await getPushRegistration();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      const res = await webFetch(`${apiBase}/push/unsubscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
        },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      if (!res.ok)
        throw new Error(dict.settingsNotifications.errorServerRegister);
      setPushOn(false);
      await sub.unsubscribe();
    }
    setPushOn(false);
    await loadDevices();
    toast({ title: dict.settingsNotifications.disabledMsg });
  };

  const togglePush = async (next: boolean) => {
    setLoading(true);
    try {
      if (next) {
        // Subscribe first so permission and PushManager calls remain tied to
        // the user's click. The subscription endpoint enables this device.
        await subscribe();
      } else {
        await unsubscribe();
      }
    } catch (e: any) {
      if (!next) {
        toast({
          variant: "destructive",
          title: e.message || dict.settingsNotifications.errorGeneric,
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleEmail = async (next: boolean) => {
    setSaving(true);
    try {
      await applyNotificationSetting(emailOn, next, setEmailOn, () =>
        saveNotificationSetting(apiBase, "notification-methods", { email: next }));
    } catch (e: any) {
      toast({ variant: "destructive", title: e?.message || dict.settingsNotifications.errorGeneric });
    } finally {
      setSaving(false);
    }
  };

  const toggleType = async (
    key: "TASK" | "TASK_MORNING" | "TASK_EVENING" | "DAYSHIFT",
    previous: boolean,
    next: boolean,
    publish: (value: boolean) => void,
  ) => {
    setSaving(true);
    try {
      await applyNotificationSetting(previous, next, publish, () =>
        saveNotificationSetting(apiBase, "notification-types", { [key]: next }));
    } catch (e: any) {
      toast({ variant: "destructive", title: e?.message || dict.settingsNotifications.errorGeneric });
    } finally {
      setSaving(false);
    }
  };

  const toggleDevice = async (id: number, next: boolean) => {
    setLoading(true);
    try {
      const res = await webFetch(`${apiBase}/push/devices/${id}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
        },
        body: JSON.stringify({ is_enabled: next }),
      });
      if (!res.ok) throw new Error(dict.settingsNotifications.errorServerRegister);
      await loadDevices();
      await refreshPushStatus();
    } catch (e: any) {
      toast({ variant: "destructive", title: e.message || dict.settingsNotifications.errorGeneric });
    } finally {
      setLoading(false);
    }
  };

  const testPush = async () => {
    setChecking(true);
    try {
      const reg = await getPushRegistration();
      const sub = await reg.pushManager.getSubscription();
      if (!sub) throw new Error(dict.settingsNotifications.testSentZeroHint);
      const res = await webFetch(`${apiBase}/push/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      if (!res.ok) throw new Error(dict.settingsNotifications.errorTestSend);
      const data = await res.json();
      if (data.sent !== 1) throw new Error(dict.settingsNotifications.testSentZeroHint);
      toast({ title: dict.settingsNotifications.testSent.replace("{n}", "1") });
    } catch (e: any) {
      toast({
        variant: "destructive",
        title: e.message || dict.settingsNotifications.errorGeneric,
      });
    } finally {
      await refreshPushStatus().catch(() => setPushOn(false));
      await loadDevices();
      setChecking(false);
    }
  };

  const d = dict.settingsNotifications;

  return (
    <SettingsShell title={d.heading} description={dict.settings.notificationsDesc} path="/settings/notifications">
      <div className="max-w-3xl space-y-7">
        <section aria-labelledby="notification-methods">
          <h2 id="notification-methods" className="mb-3 text-sm font-semibold text-balance">{d.methods}</h2>
          <div className="divide-y rounded-lg border">
            <NotificationSwitch
              id="notification-email"
              label={d.email}
              checked={emailOn}
              onCheckedChange={toggleEmail}
              disabled={saving}
            />
            <div>
              <NotificationSwitch
                id="notification-web-push"
                label={d.webPushLabel}
                checked={pushOn}
                onCheckedChange={togglePush}
                disabled={loading || checking || !supported || perm === "denied"}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 sm:px-4">
                <p className="text-sm text-muted-foreground">{d.currentBrowserDescription}</p>
                {!supported && <p className="text-sm text-destructive">{d.unsupported}</p>}
                {perm === "denied" && <p className="text-sm text-destructive">{d.blocked}</p>}
                <Dialog open={isOpenWebPushModal} onOpenChange={setIsOpenWebPushModal}>
                  <DialogTrigger asChild>
                    <Button variant="outline" className="min-h-11" disabled={loading}>
                      {d.deviceSettings}
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>{d.deviceSettings}</DialogTitle>
                      <DialogDescription>{d.devicesDescription}</DialogDescription>
                    </DialogHeader>
                    {devices.length > 0 ? (
                      <div className="divide-y rounded-lg border">
                        {devices.map((device) => (
                          <NotificationSwitch
                            key={device.id}
                            id={`notification-device-${device.id}`}
                            label={device.name || d.defaultDevice}
                            checked={!!device.is_enabled}
                            disabled={loading || checking}
                            onCheckedChange={(value) => toggleDevice(device.id, value)}
                          />
                        ))}
                      </div>
                    ) : <p className="text-sm text-muted-foreground">{d.noDevices}</p>}
                    <DialogFooter>
                      <DialogClose asChild>
                        <Button type="button" variant="secondary">{dict.common.close}</Button>
                      </DialogClose>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="notification-types">
          <h2 id="notification-types" className="mb-3 text-sm font-semibold text-balance">{d.types}</h2>
          <div className="divide-y rounded-lg border">
            <div>
              <NotificationSwitch
                id="notification-task"
                label={d.taskDue}
                checked={typeTask}
                disabled={saving}
                onCheckedChange={(value) => toggleType("TASK", typeTask, value, setTypeTask)}
              />
              <div className="mx-3 divide-y border-l bg-muted/50 sm:mx-4">
                <NotificationSwitch
                  id="notification-morning"
                  label={d.morning}
                  checked={typeMorning}
                  disabled={saving || !typeTask}
                  onCheckedChange={(value) => toggleType("TASK_MORNING", typeMorning, value, setTypeMorning)}
                />
                <NotificationSwitch
                  id="notification-evening"
                  label={d.evening}
                  checked={typeEvening}
                  disabled={saving || !typeTask}
                  onCheckedChange={(value) => toggleType("TASK_EVENING", typeEvening, value, setTypeEvening)}
                />
              </div>
            </div>
            <NotificationSwitch
              id="notification-day-shift"
              label={d.dayShift}
              checked={typeDayShift}
              disabled={saving}
              onCheckedChange={(value) => toggleType("DAYSHIFT", typeDayShift, value, setTypeDayShift)}
            />
          </div>
          <Alert className="mt-3">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{d.requirements}</AlertTitle>
            <AlertDescription>{d.requirementsDescription}</AlertDescription>
          </Alert>
        </section>

        <section aria-labelledby="notification-test">
          <h2 id="notification-test" className="mb-3 text-sm font-semibold text-balance">{d.testLabel}</h2>
          <Button variant="outline" className="min-h-11" onClick={testPush} disabled={!pushOn || loading || checking}>
            {d.sendTest}
          </Button>
        </section>
      </div>
    </SettingsShell>
  );
}
