import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ReactElement,
} from 'react';
import { Input } from './ui/input';
import { SearchSelect } from './ui/search-select';
export function Loading() {
  return (
    <div className="flex min-h-48 items-center justify-center gap-2 text-muted-foreground">
      <Loader2 className="animate-spin" size={20} />
      Загрузка…
    </div>
  );
}
export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="my-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
    >
      <AlertCircle size={17} className="mt-0.5 shrink-0" />
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}
export function Success({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="my-4 flex items-center gap-2 rounded-lg bg-primary/10 p-3 text-sm text-primary"
    >
      <CheckCircle2 size={17} />
      {children}
    </div>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="mb-3 text-xs font-medium text-muted-foreground">{eyebrow}</p>
        <h1 className="text-[30px] font-semibold leading-tight tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}
export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  const id = useId();
  let assigned = false;
  const connect = (nodes: ReactNode): ReactNode =>
    Children.map(nodes, (node) => {
      if (!isValidElement(node)) return node;
      const child = node as ReactElement<Record<string, unknown>>;
      if (
        !assigned &&
        (child.type === Input ||
          child.type === SearchSelect ||
          (typeof child.type === 'string' && ['input', 'select', 'textarea'].includes(child.type)))
      ) {
        assigned = true;
        return cloneElement(child, {
          id,
          'aria-labelledby': id + '-label',
          'aria-invalid': !!error,
          'aria-describedby': error ? id + '-error' : undefined,
        });
      }
      return child.props.children
        ? cloneElement(child, { children: connect(child.props.children as ReactNode) })
        : child;
    });
  return (
    <div className="mb-4 block text-sm font-medium">
      <label id={id + '-label'} htmlFor={id} className="mb-2 block">
        {label}
      </label>
      {connect(children)}
      {error && (
        <span
          id={id + '-error'}
          role="alert"
          className="mt-1 block text-xs text-red-600 dark:text-red-400"
        >
          {error}
        </span>
      )}
    </div>
  );
}
export function Empty({ title, description }: { title: string; description: string }) {
  return (
    <div className="py-8 text-sm">
      <h3 className="font-medium">{title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

export function ResponsiveTable({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const labels = Array.from(table.current?.querySelectorAll('thead th') || []).map(
      (cell) => cell.textContent?.trim() || '',
    );
    table.current?.querySelectorAll('tbody tr').forEach((row) =>
      Array.from(row.children).forEach((cell, i) => {
        (cell as HTMLElement).dataset.label = labels[i] || '';
      }),
    );
  }, [children]);
  return (
    <table ref={table} className="responsive-table">
      {children}
    </table>
  );
}
