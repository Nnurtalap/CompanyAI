import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { download, request } from '../lib/api';
import { date, money, number } from '../lib/utils';
import type { AnalyticsRow, Overview, Usage } from '../types';
import { Button } from '../components/ui/button';
import { ResponsiveTable, Empty, ErrorBox, Loading, PageTitle } from '../components/common';
import { Distribution, UsageChart, PeriodSelect } from './Dashboard';
export function Analytics() {
  const [group, setGroup] = useState('employees');
  const [period, setPeriod] = useState(30);
  const [exportError, setExportError] = useState<unknown>(null);
  const quality = useQuery({
    queryKey: ['quality', period],
    queryFn: () =>
      request<{
        current: {
          requests: number;
          tokens: number;
          errors: number;
          cancelled: number;
          average_ms: number | null;
          cost: string | null;
        };
        previous: {
          requests: number;
          tokens: number;
          errors: number;
          cancelled: number;
          average_ms: number | null;
          cost: string | null;
        };
      }>('/analytics/quality?period=' + period),
  });
  const overview = useQuery({
    queryKey: ['overview', period],
    staleTime: 0,
    queryFn: () => request<Overview>('/analytics/overview?period=' + period),
  });
  const rows = useQuery({
    queryKey: ['analytics', group, period],
    staleTime: 0,
    queryFn: () => request<AnalyticsRow[]>('/analytics/' + group + '?period=' + period),
  });
  const models = useQuery({
    queryKey: ['analytics-models', period],
    staleTime: 0,
    queryFn: () => request<AnalyticsRow[]>('/analytics/models?period=' + period),
  });
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Расход и активность"
        title="Аналитика использования"
        description="Входящие сообщения, ответы и итоговый расход по команде и моделям."
        action={
          <div className="flex flex-wrap gap-2">
            <PeriodSelect value={period} onChange={setPeriod} />
            <Button
              variant="outline"
              onClick={() =>
                download(
                  '/analytics/export?period=' + period + '&group=' + group,
                  'companyai-analytics.csv',
                ).catch(setExportError)
              }
            >
              Экспорт CSV
            </Button>
          </div>
        }
      />
      <ErrorBox
        error={overview.error || rows.error || models.error || quality.error || exportError}
      />
      {quality.data && (
        <div className="quality-strip">
          {[
            [
              'Запросы',
              number(quality.data.current.requests),
              'Предыдущий период: ' + number(quality.data.previous.requests),
            ],
            [
              'Оценка расхода',
              money(quality.data.current.cost),
              'Предыдущий период: ' + money(quality.data.previous.cost),
            ],
            [
              'Время ответа',
              quality.data.current.average_ms === null
                ? '—'
                : (quality.data.current.average_ms / 1000).toFixed(1) + ' с',
              'Предыдущий период: ' +
                (quality.data.previous.average_ms === null
                  ? '—'
                  : (quality.data.previous.average_ms / 1000).toFixed(1) + ' с'),
            ],
            [
              'Ошибки',
              quality.data.current.requests
                ? Math.round((quality.data.current.errors / quality.data.current.requests) * 100) +
                  '%'
                : '0%',
              quality.data.current.errors +
                ' ошибок · ' +
                quality.data.current.cancelled +
                ' отмен',
            ],
          ].map(([label, value, caption]) => (
            <div className="quality-card" key={label}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="my-2 text-2xl font-semibold">{value}</p>
              <p className="text-[11px] text-muted-foreground">{caption}</p>
            </div>
          ))}
        </div>
      )}
      <div className="analytics-grid mb-8">
        <section className="section-surface">
          <h2 className="font-semibold">Токены за {period} дней</h2>
          {overview.isPending ? <Loading /> : <UsageChart days={overview.data?.days || []} />}
        </section>
        <section className="section-surface">
          <h2 className="mb-6 font-semibold">Запросы по моделям</h2>
          <Distribution rows={models.data || []} />
        </section>
      </div>
      <div className="card">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <Button
            variant={group === 'employees' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setGroup('employees')}
          >
            По сотрудникам
          </Button>
          <Button
            variant={group === 'models' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setGroup('models')}
          >
            По моделям
          </Button>
          <Button
            variant={group === 'departments' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setGroup('departments')}
          >
            По отделам
          </Button>
        </div>
        {rows.isPending ? (
          <Loading />
        ) : rows.data?.length ? (
          <div className="table-scroll">
            <ResponsiveTable>
              <thead>
                <tr>
                  <th>
                    {group === 'employees'
                      ? 'Сотрудник'
                      : group === 'departments'
                        ? 'Отдел'
                        : 'Модель'}
                  </th>
                  <th>Запросы</th>
                  <th>Input tokens</th>
                  <th>Output tokens</th>
                  <th>Всего</th>
                  <th>Оценка, USD</th>
                </tr>
              </thead>
              <tbody>
                {rows.data.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium">{r.label}</td>
                    <td>{number(r.requests)}</td>
                    <td>{number(r.input_tokens)}</td>
                    <td>{number(r.output_tokens)}</td>
                    <td className="font-medium">{number(r.total_tokens)}</td>
                    <td>{money(r.estimated_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
          </div>
        ) : (
          <div className="p-5">
            <Empty
              title="Статистика появится после первого запроса"
              description="Попробуйте демомодель в AI-чате."
            />
          </div>
        )}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Расходы рассчитаны по ценам, заданным для моделей. Если цена неизвестна, стоимость не
        показывается. Оценочные токены после прерываний включены в итоговый расход.
      </p>
    </div>
  );
}
export function PersonalUsage() {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['usage', page],
    queryFn: () => request<Usage[]>('/usage/me?page=' + page),
  });
  return (
    <section className="section-surface">
      <h2 className="mb-5 font-semibold">Моя история использования</h2>
      <ErrorBox error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.length ? (
        <div className="table-scroll">
          <ResponsiveTable>
            <thead>
              <tr>
                <th>Дата / модель</th>
                <th>Input</th>
                <th>Output</th>
                <th>Всего</th>
                <th>Учёт</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((u) => (
                <tr key={u.id}>
                  <td className="text-xs">
                    {date(u.created_at)}
                    <p className="mt-1 text-muted-foreground">{u.model_label}</p>
                  </td>
                  <td>{number(u.input_tokens)}</td>
                  <td>{number(u.output_tokens)}</td>
                  <td>{number(u.total_tokens)}</td>
                  <td className="text-xs">{u.is_estimated ? 'Оценка' : 'От провайдера'}</td>
                  <td className="text-xs">{u.status}</td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </div>
      ) : (
        <Empty
          title="Нет запросов"
          description="Ваша история расходов появится после работы с AI."
        />
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page === 1}
          onClick={() => setPage((p) => p - 1)}
        >
          Назад
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={(query.data?.length || 0) < 20}
          onClick={() => setPage((p) => p + 1)}
        >
          Далее
        </Button>
      </div>
    </section>
  );
}
