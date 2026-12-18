import * as React from "react";
import { gql } from "@/lib/graphql";

export default function HeaderLogoLink({
  children,
  path,
}: {
  children: React.ReactNode;
  path: string;
}) {
  const [href, setHref] = React.useState("/");

  React.useEffect(() => {
    let active = true;
    gql<{ me: { id: number } }>("query{ me{ id } }", undefined, {
      redirectOnUnauthorized: false,
    })
      .then((data) => {
        if (active) setHref(data.me?.id ? "/home" : "/");
      })
      .catch(() => {
        // Keep the public top page as a usable fallback for signed-out users
        // and while the authentication service is unavailable.
        if (active) setHref("/");
      });
    return () => {
      active = false;
    };
  }, [path]);

  return (
    <a href={href} className="font-semibold" aria-label="Taskly">
      {children}
    </a>
  );
}
