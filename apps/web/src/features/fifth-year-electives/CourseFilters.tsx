import { useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COURSES, type Course } from "./plan";

const ALL = "all";

export const EMPTY_FILTERS = { term: ALL, unitType: ALL, credits: ALL };
type Filters = typeof EMPTY_FILTERS;

const TERMS = [...new Set(COURSES.map((course) => course.term))];
const CREDITS = [...new Set(COURSES.map((course) => course.credits))].sort((a, b) => a - b);

function unitType(course: Course) {
  return course.selfStudy ? "学修単位" : "履修単位";
}

const fields = [
  { key: "term", label: "開講期", options: TERMS.map((term) => ({ value: term, label: term })) },
  { key: "unitType", label: "単位種別", options: ["学修単位", "履修単位"].map((label) => ({ value: label, label })) },
  { key: "credits", label: "単位数", options: CREDITS.map((credits) => ({ value: String(credits), label: `${credits}単位` })) },
] as const;

export function matchesFilters(course: Course, filters: Filters) {
  return (filters.term === ALL || filters.term === course.term)
    && (filters.unitType === ALL || filters.unitType === unitType(course))
    && (filters.credits === ALL || Number(filters.credits) === course.credits);
}

export function CourseFilters({ filters, onChange }: {
  filters: Filters;
  onChange: (filters: Filters) => void;
}) {
  const [open, setOpen] = useState(false);
  const activeCount = fields.filter(({ key }) => filters[key] !== ALL).length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button" variant="outline"
          aria-description={activeCount ? `${activeCount}件の条件を適用中` : undefined}
        >
          <SlidersHorizontal aria-hidden="true" />
          絞り込み
          {activeCount > 0 && (
            <span aria-hidden="true" className="rounded-full bg-primary/10 px-1.5 text-xs text-primary">{activeCount}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end" sideOffset={6} collisionPadding={8}
        aria-label="科目の絞り込み"
        className="max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] overflow-y-auto"
        onInteractOutside={(event) => {
          // Select menus have their own portal but belong to this popup.
          if (event.target instanceof Element && event.target.closest("[data-elective-filter-options]")) {
            event.preventDefault();
          }
        }}
      >
        <div className="grid gap-3">
          {fields.map(({ key, label, options }) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`elective-filter-${key}`} className="text-xs text-muted-foreground">{label}</Label>
              <Select value={filters[key]} onValueChange={(value) => onChange({ ...filters, [key]: value })}>
                <SelectTrigger id={`elective-filter-${key}`} className="w-full min-w-0 px-2.5">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start" data-elective-filter-options="">
                  <SelectItem value={ALL}>すべて</SelectItem>
                  {options.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={() => onChange(EMPTY_FILTERS)} disabled={!activeCount}>
            <RotateCcw aria-hidden="true" />絞り込みを解除
          </Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>閉じる</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
