import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Subject } from "./api";

type Props = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  subjects: Subject[];
  language: "ja" | "en";
  searchLabel: string;
  emptyLabel: string;
  placeholder: string;
};

export function SubjectSelect({
  id,
  value,
  onChange,
  subjects,
  language,
  searchLabel,
  emptyLabel,
  placeholder,
}: Props) {
  const [open, setOpen] = React.useState(false);
  const displayName = React.useCallback(
    (subject: Subject) =>
      language === "en" && subject.name_en ? subject.name_en : subject.name_ja,
    [language],
  );
  const selected = subjects.find((subject) => String(subject.id) === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          type="button"
          className="h-11 w-full justify-between text-base md:h-9 md:text-sm"
        >
          <span className="truncate">
            {selected ? displayName(selected) : placeholder}
          </span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="h-4 w-4 opacity-60"
          >
            <path d="M12 15.5 6 9.5 7.5 8l4.5 4.5L16.5 8 18 9.5z" />
          </svg>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={searchLabel}
        className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) p-1"
      >
        <Command
          label={searchLabel}
          filter={(_, query, keywords) =>
            keywords?.[0]?.toLocaleLowerCase().includes(query.toLocaleLowerCase()) ? 1 : 0
          }
        >
          <CommandInput
            className="text-base focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring md:text-sm"
            placeholder={searchLabel}
          />
          <CommandList label={searchLabel} className="mt-1 max-h-60">
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            {subjects.map((subject) => (
              <CommandItem
                key={subject.id}
                value={String(subject.id)}
                keywords={[displayName(subject)]}
                data-checked={subject === selected}
                className="aria-selected:outline-2 aria-selected:outline-solid aria-selected:-outline-offset-2 aria-selected:outline-ring"
                onSelect={(id) => {
                  onChange(id);
                  setOpen(false);
                }}
              >
                {displayName(subject)}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
