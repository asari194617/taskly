import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md py-16 text-center space-y-4">
      <div className="text-6xl font-bold">404</div>
      <div className="text-lg">お探しのページは見つかりませんでした。</div>
      <div className="text-sm text-muted-foreground">URLが正しいか確認してください。</div>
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
