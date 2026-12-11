import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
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
  const active = fields.some(({ key }) => filters[key] !== ALL);
  return (
    <div role="group" aria-label="科目の絞り込み" className="flex flex-wrap items-end gap-2">
      <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
        {fields.map(({ key, label, options }) => (
          <div key={key} className="min-w-0 space-y-1.5">
            <Label htmlFor={`elective-filter-${key}`} className="text-xs text-muted-foreground">{label}</Label>
            <Select value={filters[key]} onValueChange={(value) => onChange({ ...filters, [key]: value })}>
              <SelectTrigger id={`elective-filter-${key}`} className="w-full min-w-0 px-2.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectItem value={ALL}>すべて</SelectItem>
                {options.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      <Button
        type="button" variant="ghost" onClick={() => onChange(EMPTY_FILTERS)}
        disabled={!active}
        aria-label="絞り込みを解除" title="絞り込みを解除" className="shrink-0 max-sm:size-8 max-sm:p-0"
      >
        <RotateCcw aria-hidden="true" /><span className="hidden sm:inline">解除</span>
      </Button>
    </div>
  );
}
