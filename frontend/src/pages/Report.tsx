import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Download, Printer, RefreshCw } from 'lucide-react';
import { request } from '../lib/api';
import { saveFile } from '../lib/export';
import { number } from '../lib/utils';
import { Button } from '../components/ui/button';
import { ErrorBox, Loading } from '../components/common';
import { PeriodSelect } from './Dashboard';

interface Row {
  model: string;
  requests: number;
  completed: number;
  errors: number;
  cancelled: number;
  tokens: number;
  p50_ms: number | null;
  p95_ms: number | null;
  estimated_tokens_requests: number;
  missing_prices: number;
  priced_cost: string;
}
interface ReportData {
  organization: string;
  timezone: string;
  first_day: string;
  last_day: string;
  rows: Row[];
}
const date = (day: string) => day.split('-').reverse().join('.');
const usd = (n: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 8,
  }).format(n);
const time = (ms: number | null) =>
  ms === null ? '—' : ms < 1000 ? ms + ' мс' : (ms / 1000).toFixed(2) + ' с';
const percent = (a: number, b: number) =>
  b ? ((a / b) * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—';
function exportReport(data: ReportData, demo: boolean) {
  const rows = [
    [
      'Период с',
      'По',
      'Часовой пояс',
      'Режим',
      'Модель',
      'Запросы',
      'Успешно',
      'Ошибки',
      'Отменено',
      'Токены',
      'Медиана, мс',
      'P95, мс',
      'Оценочных запросов',
      'Без цены',
      'По заданным ценам, USD',
    ],
    ...data.rows.map((r) => [
      data.first_day,
      data.last_day,
      data.timezone,
      demo ? 'Демо' : 'Рабочие',
      r.model,
      r.requests,
      r.completed,
      r.errors,
      r.cancelled,
      r.tokens,
      r.p50_ms,
      r.p95_ms,
      r.estimated_tokens_requests,
      r.missing_prices,
      r.priced_cost,
    ]),
  ];
  const csv = rows
    .map((row) => row.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(';'))
    .join('\r\n');
  saveFile(
    '\ufeff' + csv,
    'companyai-' + (demo ? 'demo-' : '') + data.last_day + '.csv',
    'text/csv;charset=utf-8',
  );
}
export default function Report() {
  const [period, setPeriod] = useState(30);
  const [demo, setDemo] = useState(false);
  const query = useQuery({
    queryKey: ['model-report', period, demo],
    queryFn: () =>
      request<ReportData>('/analytics/model-report?period=' + period + '&demo=' + demo),
    staleTime: 0,
  });
  const data = query.data;
  const rows = data?.rows || [];
  const sum = (f: (r: Row) => number) => rows.reduce((s, r) => s + f(r), 0);
  const requests = sum((r) => r.requests),
    complete = sum((r) => r.completed),
    missing = sum((r) => r.missing_prices),
    estimated = sum((r) => r.estimated_tokens_requests);
  const range = data
    ? date(data.first_day) + ' — ' + date(data.last_day) + ' · ' + data.timezone
    : '';
  return (
    <div className="performance mx-auto max-w-7xl">
      <header className="flex flex-wrap gap-4 items-center justify-between">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            {data?.organization} · {demo ? 'Демонстрационные данные' : 'Рабочие модели'}
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Отчёт по моделям</h1>
          <p className="mt-2 text-sm text-muted-foreground">{range}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button
            variant="outline"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            aria-label="Обновить отчёт"
          >
            <RefreshCw size={15} />
          </Button>
          <Button
            variant="outline"
            onClick={() => data && exportReport(data, demo)}
            disabled={!rows.length}
          >
            <Download size={15} />
            Скачать CSV
          </Button>
          <Button onClick={() => window.print()} disabled={!rows.length}>
            <Printer size={15} />
            Печать / PDF
          </Button>
        </div>
      </header>
      <div className="my-7 flex flex-wrap gap-3 justify-between print:hidden">
        <div className="flex gap-1 rounded-xl bg-muted p-1">
          {[false, true].map((v) => (
            <Button
              key={String(v)}
              variant={demo === v ? 'outline' : 'ghost'}
              size="sm"
              aria-pressed={demo === v}
              onClick={() => setDemo(v)}
            >
              {v ? 'Демо' : 'Рабочие модели'}
            </Button>
          ))}
        </div>
        <PeriodSelect value={period} onChange={setPeriod} />
      </div>
      <ErrorBox error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : data && !rows.length ? (
        <div className="report-empty">
          <h2 className="text-xl font-semibold">
            {demo
              ? 'Запросов в деморежиме пока нет'
              : 'За этот период нет запросов к рабочим моделям'}
          </h2>
          <p className="text-sm my-4 text-muted-foreground">
            {demo
              ? 'Выполните сравнение на двух моделях Demo.'
              : 'Подключите провайдера и отправьте сообщение. Для просмотра тестовых запросов выберите «Демо».'}
          </p>
          <Button asChild>
            <Link to={demo ? '/compare' : '/admin/providers'}>
              {demo ? 'Сравнить модели' : 'API-подключения'}
              <ArrowUpRight size={16} />
            </Link>
          </Button>
        </div>
      ) : (
        data && (
          <>
            <div className="report-metrics">
              {[
                ['Запросы', number(requests), number(sum((r) => r.tokens)) + ' токенов'],
                [
                  'Успешные ответы',
                  percent(complete, requests),
                  number(complete) + ' из ' + number(requests),
                ],
                [
                  'Ошибки',
                  number(sum((r) => r.errors)),
                  'Отменено пользователями · ' + number(sum((r) => r.cancelled)),
                ],
                [
                  missing ? 'Частичная оценка' : 'Оценка расхода',
                  missing === requests ? 'Нет цен' : usd(sum((r) => Number(r.priced_cost))),
                  missing ? 'Без цены · ' + number(missing) : 'По сохранённым тарифам',
                ],
              ].map(([label, value, caption]) => (
                <div key={label}>
                  <p>{label}</p>
                  <strong>{value}</strong>
                  <p>{caption}</p>
                </div>
              ))}
            </div>
            {missing > 0 && (
              <p className="my-4 text-sm">
                Для части запросов отсутствуют тарифы.{' '}
                <Link className="underline print:hidden" to="/admin/budgets">
                  Проверить бюджет и пересчитать расходы
                </Link>
              </p>
            )}
            <h2 className="mt-9 mb-4 text-xl font-semibold">Надёжность и скорость</h2>
            <div className="performance-table">
              <table>
                <thead>
                  <tr>
                    {[
                      'Модель',
                      'Запросы',
                      'Успех',
                      'Ошибки',
                      'Токены',
                      'Медиана',
                      'P95',
                      'Расход, USD',
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.model}>
                      <th scope="row">
                        {r.model}
                        <div className="report-bar">
                          <span style={{ width: (r.requests / requests) * 100 + '%' }} />
                        </div>
                      </th>
                      <td>{number(r.requests)}</td>
                      <td>{percent(r.completed, r.requests)}</td>
                      <td>{r.errors}</td>
                      <td>{number(r.tokens)}</td>
                      <td>{time(r.p50_ms)}</td>
                      <td>{time(r.p95_ms)}</td>
                      <td>
                        {r.missing_prices === r.requests
                          ? 'Нет цен'
                          : usd(Number(r.priced_cost)) + (r.missing_prices ? ' *' : '')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="report-notes">
              <p>
                Длина полосы показывает долю запросов. Для скорости учитываются успешные ответы с
                измеренным временем. 95% из них завершились за время P95 или быстрее.
              </p>
              <p>
                В отчёт входят завершённые попытки, включая ошибки и отмены. Расход токенов оценён
                для {number(estimated)} из {number(requests)} запросов.{' '}
                {missing > 0 &&
                  'Звёздочка означает, что сумма учитывает только запросы с известной ценой.'}
              </p>
              {demo && (
                <p>
                  Деморежим использует локальные тестовые ответы. Эти показатели позволяют проверить
                  интерфейс и учёт запросов.
                </p>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
