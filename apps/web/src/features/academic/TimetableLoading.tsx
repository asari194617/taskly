import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useLang } from "@/react/LanguageProvider";

const weekdays = [1, 2, 3, 4, 5];
const periods = [1, 2, 3, 4, 5, 6];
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

export function TimetableLoading({ initial = false }: { initial?: boolean }) {
  return (
    <Loading className="space-y-3">
      {initial && (
        <>
          <div className="mb-5 flex flex-wrap gap-3 border-b pb-4">
            <div className="min-w-36 flex-1 space-y-1 sm:max-w-52">
              <Placeholder className="h-4 w-16" />
              <Placeholder className="h-10 w-full" />
            </div>
            <div className="min-w-36 flex-1 space-y-1 sm:max-w-60">
              <Placeholder className="h-4 w-16" />
              <Placeholder className="h-10 w-full" />
            </div>
          </div>
          <div className="flex gap-4 border-b px-2 py-2.5">
            {["week", "regular", "courses", "events"].map((tab) => (
              <Placeholder key={tab} className="h-4 w-14" />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Placeholder className="h-5 w-40" />
            <div className="flex gap-1.5">
              <Placeholder className="h-10 w-20" />
              <Placeholder className="size-10" />
              <Placeholder className="size-10" />
            </div>
          </div>
        </>
      )}
      <div className="overflow-hidden rounded-lg border bg-card lg:hidden">
        <div className="grid grid-cols-5 divide-x border-b bg-muted/45">
          {weekdays.map((day) => (
            <div key={day} className="grid h-12 place-items-center">
              <Placeholder className="h-5 w-6" />
            </div>
          ))}
        </div>
        <div className="divide-y">
          {listRows.map((period) => (
            <div key={period} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3 p-2.5">
              <Placeholder className="mx-auto mt-1.5 h-3 w-7" />
              <Placeholder className="h-14 w-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="hidden overflow-hidden rounded-lg border bg-card lg:block">
        <div className="grid h-11 grid-cols-[3.5rem_repeat(5,minmax(0,1fr))] divide-x border-b bg-muted/45">
          <div className="grid place-items-center"><Placeholder className="h-3 w-7" /></div>
          {weekdays.map((day) => (
            <div key={day} className="flex items-center px-2.5"><Placeholder className="h-4 w-12" /></div>
          ))}
        </div>
        {periods.map((period) => (
          <div key={period} className="grid h-11 grid-cols-[3.5rem_repeat(5,minmax(0,1fr))] divide-x border-b last:border-b-0">
            <div className="grid place-items-center bg-muted/25"><Placeholder className="h-3 w-7" /></div>
            {weekdays.map((day) => <div key={day} className="p-1.5"><Placeholder className="h-full w-full" /></div>)}
          </div>
        ))}
      </div>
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
