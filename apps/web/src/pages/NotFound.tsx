import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md py-16 text-center space-y-4">
      <div className="text-6xl font-bold">404</div>
      <div className="text-lg">お探しのページは見つかりませんでした。</div>
      <div className="text-sm text-muted-foreground">URLが正しいか確認してください。</div>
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
