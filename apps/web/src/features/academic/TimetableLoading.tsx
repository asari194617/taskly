import type { ComponentProps, ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useLang } from "@/react/LanguageProvider";
import { TimetableGridSkeleton } from "./TimetableGrid";

const listRows = [1, 2, 3];

function Placeholder({ className }: { className: string }) {
  return <Skeleton className={cn("animate-none rounded-md", className)} />;
}

function Loading({ children, className }: { children: ReactNode; className?: string }) {
  const { dict } = useLang();
  return (
    <div role="status">
      <span className="sr-only">{dict.common.loading}</span>
      <div aria-hidden="true" className={className}>{children}</div>
    </div>
  );
}

export function TimetableLoading({ initialControls, ...grid }: ComponentProps<typeof TimetableGridSkeleton> & { initialControls?: ReactNode }) {
  return (
    <Loading className={initialControls ? "space-y-5" : undefined}>
      {initialControls && (
        <div className="flex flex-wrap gap-3 border-b pb-4">
          <div className="min-w-36 flex-1 space-y-1 sm:max-w-52">
            <Placeholder className="h-4 w-16" />
            <Placeholder className="h-10 w-full rounded-2xl" />
          </div>
          <div className="min-w-36 flex-1 space-y-1 sm:max-w-60">
            <Placeholder className="h-4 w-16" />
            <Placeholder className="h-10 w-full rounded-2xl" />
          </div>
        </div>
      )}
      {initialControls ? (
        <div>
          <div className="flex w-full items-center gap-4 border-b px-2 sm:w-fit">
            {["week", "regular", "courses", "events"].map((tab) => (
              <div key={tab} className="flex h-9 items-center">
                <Placeholder className="h-4 w-14" />
              </div>
            ))}
          </div>
          <div className="space-y-3 pt-5">
            {initialControls}
            <TimetableGridSkeleton {...grid} />
          </div>
        </div>
      ) : <TimetableGridSkeleton {...grid} />}
    </Loading>
  );
}

export function AcademicListLoading({ search = false }: { search?: boolean }) {
  return (
    <Loading className="space-y-4">
      {search && (
        <>
          <Placeholder className="h-10 w-full max-w-lg" />
          <Placeholder className="h-3 w-16" />
        </>
      )}
      <div className="divide-y overflow-hidden rounded-lg border bg-card">
        {listRows.map((row) => (
          <div key={row} className="flex items-center justify-between gap-4 px-3 py-3">
            <Placeholder className="h-4 w-2/5" />
            <Placeholder className="h-3 w-1/5 max-w-24" />
          </div>
        ))}
      </div>
    </Loading>
  );
}
