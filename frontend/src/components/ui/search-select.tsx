import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Command } from 'cmdk';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Button } from './button';
export interface SelectOption {
  value: string;
  label: string;
}
export function SearchSelect({
  id,
  value,
  onChange,
  options,
  label,
  placeholder = 'Выберите',
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: SelectOption[];
  label: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          disabled={disabled}
          className="h-11 w-full justify-between bg-background font-normal"
        >
          <span className="truncate">
            {options.find((o) => o.value === value)?.label || placeholder}
          </span>
          <ChevronsUpDown size={14} className="shrink-0 text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={5}
          align="start"
          className="select-popover z-[60] rounded-xl border border-border bg-card p-1.5 shadow-md"
        >
          <Command label={'Поиск: ' + label}>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search size={15} className="text-muted-foreground" />
              <Command.Input
                aria-label={'Поиск: ' + label}
                placeholder="Найти…"
                className="h-11 w-full bg-transparent text-sm outline-none"
              />
            </div>
            <Command.List aria-label="Варианты" className="max-h-64 overflow-auto py-1">
              <Command.Empty className="p-4 text-sm text-muted-foreground">
                Ничего не найдено
              </Command.Empty>
              {options.map((o) => (
                <Command.Item
                  key={o.value}
                  value={o.label}
                  keywords={[o.value]}
                  onSelect={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-2.5 text-sm outline-none data-[selected=true]:bg-muted"
                >
                  <span>{o.label}</span>
                  {value === o.value && <Check size={15} className="shrink-0 text-primary" />}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
