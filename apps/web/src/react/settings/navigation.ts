import { Bell, Boxes, Calendar, Key, Shield, SlidersHorizontal, User } from "lucide-react";
import type { t } from "@/lib/i18n";

export function settingsNavigation(dict: ReturnType<typeof t>) {
  const d = dict.settings;
  const profileURL = import.meta.env.PUBLIC_AUTH_PROFILE_URL?.trim();
  const securityURL = import.meta.env.PUBLIC_AUTH_SECURITY_URL?.trim();

  return [
    {
      label: d.accountAndNotifications,
      items: [
        ...(profileURL ? [{
          href: profileURL, path: null, label: d.profile, description: d.profileDesc, icon: User,
        }] : []),
        {
          href: "/settings/basic", path: "/settings/basic", label: d.basic,
          description: profileURL ? d.basicDesc : d.basicLegacyDesc, icon: SlidersHorizontal,
        },
        {
          href: securityURL || "/settings/security", path: "/settings/security", label: d.security,
          description: d.securityDesc, icon: Shield,
        },
        {
          href: "/settings/notifications", path: "/settings/notifications", label: d.notifications,
          description: d.notificationsDesc, icon: Bell,
        },
      ],
    },
    {
      label: d.integrations,
      items: [
        {
          href: "/settings/ical", path: "/settings/ical", label: d.ical,
          description: d.icalDesc, icon: Calendar,
        },
        {
          href: "/settings/api-keys", path: "/settings/api-keys", label: d.apiKeys,
          description: d.apiKeysDesc, icon: Key,
        },
        {
          href: "/settings/mcp", path: "/settings/mcp", label: d.mcp,
          description: d.mcpDesc, icon: Boxes,
        },
      ],
    },
  ];
}
