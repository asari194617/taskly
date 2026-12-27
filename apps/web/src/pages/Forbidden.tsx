import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-md py-16 text-center space-y-4">
      <div className="text-6xl font-bold">403</div>
      <div className="text-lg">アクセスが拒否されました</div>
      <div className="text-sm text-muted-foreground">このページはご利用いただけません。</div>
      <div className="pt-4">
        <a href="/">
          <Button className="inline-flex items-center gap-2">
            <ArrowLeft className="h-4 w-4" />
            ホームへ戻る
          </Button>
        </a>
      </div>
    </div>
  );
}
