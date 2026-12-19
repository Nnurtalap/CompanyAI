import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, MessageSquare, Columns2, FileChartColumn } from 'lucide-react';
import { request } from '../lib/api';
import { Setup } from '../components/Setup';
import { number } from '../lib/utils';
import type { Overview, AnalyticsRow, Organization } from '../types';
import { Button } from '../components/ui/button';
import { Empty, ErrorBox, Loading, PageTitle } from '../components/common';
export function PeriodSelect({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <select
      className="period-select"
      aria-label="Период статистики"
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      <option value={7}>За 7 дней</option>
      <option value={30}>За 30 дней</option>
      <option value={90}>За 90 дней</option>
    </select>
  );
}
export function UsageChart({ days }: { days: Overview['days'] }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setWidth] = useState(680);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(260, element.clientWidth)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const max = Math.max(...days.map((d) => d.tokens), 1),
    h = 180;
  const x = (i: number) => 66 + (i * (w - 78)) / Math.max(days.length - 1, 1);
  const y = (n: number) => h - 15 - (n / max) * (h - 40);
  const points = days.map((d, i) => x(i) + ',' + y(d.tokens)).join(' ');
  return (
    <div className="usage-chart" ref={box}>
      <svg
        viewBox={'0 0 ' + w + ' 200'}
        role="img"
        aria-label={
          'Токены за ' + days.length + ' дней: ' + number(days.reduce((a, d) => a + d.tokens, 0))
        }
      >
        <title>Использование токенов по дням</title>
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line
              x1={66}
              y1={y(max * v)}
              x2={w - 12}
              y2={y(max * v)}
              stroke="currentColor"
              opacity=".1"
            />
            <text x={0} y={y(max * v) + 4} fill="currentColor" opacity=".55" fontSize={10}>
              {new Intl.NumberFormat('ru-RU', {
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(Math.round(max * v))}
            </text>
          </g>
        ))}
        {days.length > 0 && (
          <>
            <polygon
              points={
                x(0) + ',' + (h - 15) + ' ' + points + ' ' + x(days.length - 1) + ',' + (h - 15)
              }
              fill="hsl(var(--primary))"
              opacity=".06"
            />
            <polyline
              points={points}
              fill="none"
              stroke="hsl(var(--primary))"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {days.map((d, i) => (
              <circle
                key={d.date}
                cx={x(i)}
                cy={y(d.tokens)}
                r={days.length <= 30 ? 3 : 2}
                fill="hsl(var(--primary))"
              >
                <title>
                  {d.date + ': ' + number(d.tokens) + ' токенов, ' + d.requests + ' запросов'}
                </title>
              </circle>
            ))}
            <text x={40} y={198} fontSize={10} fill="currentColor" opacity=".55">
              {new Date(days[0].date).toLocaleDateString('ru-RU', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
              })}
            </text>
            <text
              x={w - 12}
              y={198}
              textAnchor="end"
              fontSize={10}
              fill="currentColor"
              opacity=".55"
            >
              {new Date(days[days.length - 1].date).toLocaleDateString('ru-RU', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
              })}
            </text>
          </>
        )}
      </svg>
      {!days.some((d) => d.tokens > 0) && (
        <p className="mt-3 text-xs text-muted-foreground">
          В этом периоде токены ещё не использовались.
        </p>
      )}
    </div>
  );
}
export function Distribution({ rows }: { rows: AnalyticsRow[] }) {
  const total = rows.reduce((a, r) => a + r.requests, 0);
  return (
    <div className="space-y-5">
      {rows.length ? (
        rows.map((r) => (
          <div key={r.id}>
            <div className="mb-2 flex justify-between gap-3 text-sm">
              <span className="truncate">{r.label}</span>
              <span className="shrink-0 text-muted-foreground">
                {number(r.requests)} · {Math.round((r.requests / (total || 1)) * 100)}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-muted">
              <div
                className="h-1.5 rounded-full bg-primary"
                style={{ width: (r.requests / (total || 1)) * 100 + '%' }}
              />
            </div>
          </div>
        ))
      ) : (
        <Empty
          title="Пока нет запросов"
          description="Статистика появится после работы в AI-чате."
        />
      )}
    </div>
  );
}
export function Dashboard() {
  const [period, setPeriod] = useState(30);
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => request<Organization>('/organizations/me'),
  });
  const overview = useQuery({
    queryKey: ['overview', period],
    staleTime: 0,
    queryFn: () => request<Overview>('/analytics/overview?period=' + period),
  });
  const models = useQuery({
    queryKey: ['analytics-models', period],
    staleTime: 0,
    queryFn: () => request<AnalyticsRow[]>('/analytics/models?period=' + period),
  });
  if (overview.isPending) return <Loading />;
  if (!overview.data) return <ErrorBox error={overview.error} />;
  const d = overview.data;
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Управление компанией"
        title={org.data?.name || 'Обзор компании'}
        description="Доступ сотрудников и активность команды"
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to="/compare">
                <Columns2 size={16} />
                Сравнить модели
              </Link>
            </Button>
            <Button asChild>
              <Link to="/chat">
                <MessageSquare size={16} />
                Открыть AI-чат
                <ArrowUpRight size={16} />
              </Link>
            </Button>
          </div>
        }
      />
      <ErrorBox error={org.error} />
      <Setup />
      <div className="stats-strip">
        {[
          ['Сотрудники', number(d.employees), number(d.active_employees) + ' активных'],
          ['Запросы', number(d.requests), 'За всё время'],
          ['Токены', number(d.tokens), number(d.month_tokens) + ' за этот месяц'],
          ['AI-модели', number(d.available_models), 'Включены для компании'],
        ].map(([label, value, caption]) => (
          <div key={label}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-3 text-3xl font-semibold tracking-tight">{value}</p>
            <p className="mt-2 text-xs text-muted-foreground">{caption}</p>
          </div>
        ))}
      </div>
      <div className="mb-6 mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">Активность команды</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/admin/report">
              <FileChartColumn size={15} />
              Отчёт по моделям
            </Link>
          </Button>
          <PeriodSelect value={period} onChange={setPeriod} />
        </div>
      </div>
      <div className="analytics-grid">
        <section className="section-surface">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold">Использование токенов</h3>
            <span className="text-xs text-muted-foreground">
              {number(d.period_tokens)} за период
            </span>
          </div>
          <UsageChart days={d.days} />
          <p className="mt-3 text-xs text-muted-foreground">
            {number(d.period_requests)} запросов · часовой пояс компании
          </p>
        </section>
        <section className="section-surface">
          <h3 className="mb-6 text-sm font-semibold">Модели команды</h3>
          <ErrorBox error={models.error} />
          {models.isPending ? <Loading /> : <Distribution rows={models.data || []} />}
        </section>
      </div>
      <section className="mt-10">
        <h2 className="mb-3 text-xl font-semibold tracking-tight">Управление пространством</h2>
        <div className="action-list">
          {[
            ['/admin/employees', 'Пригласить команду', 'Сотрудники, роли и индивидуальный доступ'],
            ['/admin/providers', 'Подключить AI', 'Ключи вашей компании и проверка подключения'],
            ['/admin/limits', 'Настроить лимиты', 'Месячные квоты и доступные модели'],
          ].map(([to, label, description]) => (
            <Link key={to} to={to}>
              <div>
                <p className="text-sm font-medium">{label}</p>
                <p className="mt-1 text-xs text-muted-foreground">{description}</p>
              </div>
              <ArrowUpRight size={18} className="text-primary" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
