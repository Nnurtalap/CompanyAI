import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { request } from '../lib/api';
import { ErrorBox } from './common';
interface Step {
  id: string;
  label: string;
  description: string;
  to: string;
  done: boolean;
}
export function Setup() {
  const query = useQuery({
    queryKey: ['setup'],
    queryFn: () => request<{ steps: Step[] }>('/setup'),
    staleTime: 0,
  });
  if (query.isError) return <ErrorBox error={query.error} />;
  if (!query.data) return null;
  const steps = query.data.steps,
    completed = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <section className="setup-panel" aria-label="Первый запуск">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="section-kicker flex items-center gap-2">
            <Sparkles size={15} />
            Ваше пространство, готовое к работе
          </p>
          <h2 className="text-xl font-semibold tracking-tight">
            {next ? 'Настроим AI для вашей команды' : 'Всё готово. Создавайте больше.'}
          </h2>
          <p className="mt-2 text-xs text-muted-foreground">
            {completed} из {steps.length} шагов выполнено · прогресс обновляется автоматически
          </p>
        </div>
        {next && (
          <Link to={next.to} className="setup-next">
            {next.label}
            <ArrowRight size={15} />
          </Link>
        )}
      </div>
      <div className="setup-steps">
        {steps.map((s, i) => (
          <Link
            to={s.to}
            key={s.id}
            className={'setup-step ' + (s.done ? 'complete' : next?.id === s.id ? 'next' : '')}
          >
            <span className="step-number">{s.done ? <Check size={14} /> : i + 1}</span>
            <div>
              <p className="text-xs font-medium">{s.label}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{s.description}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
