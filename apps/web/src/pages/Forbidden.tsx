import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-md py-16 text-center space-y-4">
      <div className="text-6xl font-bold">403</div>
      <div className="text-lg">アクセスが拒否されました</div>
      <div className="text-sm text-muted-foreground">このページはご利用いただけません。</div>
      <div className="pt-4">
        <Button asChild>
          <a href="/">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            ホームへ戻る
          </a>
        </Button>
      </div>
    </div>
  );
}
