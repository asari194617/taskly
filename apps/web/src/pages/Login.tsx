import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { checkSession, postLoginRedirect } from "@/lib/auth-guard";
import { oauthStartURL } from "@/lib/login-redirect";

export default function LoginPage() {
  const location = useLocation();
  // Query parameters are available after hydration.
  const [search, setSearch] = useState("");
  useEffect(() => setSearch(location.search), [location.search]);
  const oauthURL = oauthStartURL(import.meta.env.PUBLIC_AUTH_OAUTH_START_URL, search);
  const authError = new URLSearchParams(search).has("auth_error");
  useEffect(() => {
    if (search !== location.search || authError || !oauthURL) return;
    let active = true;
    void checkSession().then((authenticated) => {
      if (!active) return;
      window.location.replace(postLoginRedirect(authenticated, search) || oauthURL);
    });
    return () => {
      active = false;
    };
  }, [authError, oauthURL, search, location.search]);

  let title = "ログインしています";
  let message = "認証ページに移動しています。";
  if (authError) {
    title = "ログインを完了できませんでした";
    message = "認証が中断されました。もう一度お試しください。";
  } else if (!oauthURL) {
    title = "ログインを開始できませんでした";
    message = "認証サービスの設定を確認してください。";
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center" aria-live="polite">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">{message}</p>
      {authError && oauthURL && (
        <a
          className="mt-6 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
          href={oauthURL}
        >
          もう一度ログインする
        </a>
      )}
    </div>
  );
}
