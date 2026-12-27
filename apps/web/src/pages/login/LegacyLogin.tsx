import { useEffect } from "react";
import { legacyLoginURL } from "@/lib/login-redirect";

export default function LegacyLoginPage() {
  useEffect(() => {
    location.replace(legacyLoginURL(location.search));
  }, []);

  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">認証ページに移動しています</h1>
      <p className="mt-3 text-sm text-muted-foreground">ログインの方法は認証ページで選択できます。</p>
      <a
        className="mt-6 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
        href="/login"
      >
        ログインに進む
      </a>
    </div>
  );
}
