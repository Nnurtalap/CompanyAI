import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Wallet, ArrowUpRight } from 'lucide-react';
import { post, request } from '../lib/api';
import { date } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Modal } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import {
  ErrorBox,
  Field,
  Loading,
  PageTitle,
  ResponsiveTable,
  Success,
} from '../components/common';
interface BudgetRow {
  kind: string;
  id: string;
  name: string;
  monthly_budget: string | null;
  used: string;
  reserved: string;
  unknown_requests: number;
}
interface BudgetData {
  items: BudgetRow[];
  alert_percent: number;
  period_start: string;
  period_end: string;
  mail_configured: boolean;
}
const usd = (v: string | number) =>
  Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 6 }) + ' USD';
export function Budgets() {
  const cache = useQueryClient(),
    query = useQuery({
      queryKey: ['budgets'],
      queryFn: () => request<BudgetData>('/budgets'),
      refetchInterval: 30000,
    });
  const [reconcile, setReconcile] = useState(false);
  const [value, setValue] = useState(''),
    [threshold, setThreshold] = useState(80),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [success, setSuccess] = useState('');
  useEffect(() => {
    if (query.data) {
      setValue(query.data.items[0]?.monthly_budget || '');
      setThreshold(query.data.alert_percent);
    }
  }, [query.data?.items[0]?.monthly_budget, query.data?.alert_percent]);
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle
        eyebrow="Контроль расходов"
        title="Бюджеты"
        description="Денежные ограничения рядом с токенами. Все суммы в USD."
      />
      <div className="feature-banner tone-teal">
        <Wallet size={25} />
        <div>
          <p className="text-sm font-medium">Расход виден до отправки запроса</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            Приложение резервирует оценку стоимости и уточняет её после ответа. Тариф задаётся в
            настройках модели. Это учёт расходов в CompanyAI; баланс API-провайдера проверяется в
            его кабинете.
          </p>
        </div>
      </div>
      <ErrorBox error={error || query.error} />
      {success && <Success>{success}</Success>}
      {query.isPending ? (
        <Loading />
      ) : (
        query.data && (
          <>
            <section className="settings-section">
              <div>
                <h2>Бюджет компании</h2>
                <p>
                  Период до {date(query.data.period_end)}. Уведомления появляются внутри приложения.
                  Порог применяется также к бюджетам отделов и сотрудников.
                </p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  setError(null);
                  try {
                    await request('/budgets/organization', {
                      method: 'PUT',
                      body: JSON.stringify({
                        monthly_budget: value === '' ? null : value,
                        alert_percent: threshold,
                      }),
                    });
                    cache.invalidateQueries({ queryKey: ['budgets'] });
                    setSuccess('Бюджет и порог уведомлений сохранены');
                  } catch (e) {
                    setError(e);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Field label="Месячный бюджет USD (пусто — без ограничения)">
                  <Input
                    type="number"
                    min={0}
                    max={1000000}
                    step="0.000001"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </Field>
                <Field label="Уведомить при использовании, %">
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                  />
                </Field>
                <Button disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить бюджет'}</Button>
              </form>
            </section>
            <div className="card mt-6">
              <ResponsiveTable>
                <thead>
                  <tr>
                    <th>Компания / отдел / сотрудник</th>
                    <th>Учтено</th>
                    <th>В резерве</th>
                    <th>Бюджет</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((r) => (
                    <tr key={r.kind + r.id}>
                      <td>
                        <p className="text-sm font-medium">{r.name}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {
                            {
                              organization: 'Компания',
                              department: 'Отдел',
                              employee: 'Сотрудник',
                            }[r.kind]
                          }
                        </p>
                        {r.unknown_requests > 0 && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                            {r.unknown_requests} запросов без цены
                          </p>
                        )}
                      </td>
                      <td>{usd(r.used)}</td>
                      <td>{usd(r.reserved)}</td>
                      <td>
                        {r.monthly_budget === null ? 'Без ограничения' : usd(r.monthly_budget)}
                        {r.monthly_budget !== null && (
                          <div className="mt-2 h-1.5 rounded bg-muted">
                            <div
                              className="h-full rounded bg-primary"
                              style={{
                                width:
                                  Math.min(
                                    100,
                                    ((Number(r.used) + Number(r.reserved)) /
                                      Math.max(Number(r.monthly_budget), 0.000001)) *
                                      100,
                                  ) + '%',
                              }}
                            />
                          </div>
                        )}
                      </td>
                      <td>
                        {r.kind !== 'organization' && (
                          <Button asChild variant="ghost" size="sm">
                            <Link
                              to={
                                r.kind === 'department'
                                  ? '/admin/teams'
                                  : '/admin/employees/' + r.id
                              }
                            >
                              Настроить
                              <ArrowUpRight size={13} />
                            </Link>
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
            </div>
            <p className="mt-4 text-xs leading-6 text-muted-foreground">
              Если часть запросов не имеет цены, общий расход неполон и новый денежный бюджет не
              включается до уточнения данных. При отмене с неизвестным расходом резерв учитывается
              консервативно. Запросы остаются в истории того отдела, к которому относились при
              отправке.
            </p>
            {query.data.items[0]?.unknown_requests > 0 && (
              <Button
                className="mt-3"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setReconcile(true);
                }}
              >
                Уточнить расходы без цены
              </Button>
            )}
          </>
        )
      )}
      <Modal
        open={reconcile}
        onOpenChange={setReconcile}
        title="Уточнить расходы без цены?"
        description="Сначала укажите обе цены модели в разделе AI-модели. Для запросов этого месяца, у которых ещё нет оценки, применим текущие тарифы. Уже рассчитанные расходы сохранятся."
      >
        <ErrorBox error={error} />
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const result = await post<{ updated: number; remaining: number }>(
                '/budgets/reconcile',
                {},
              );
              setReconcile(false);
              setSuccess(
                'Рассчитано запросов: ' +
                  result.updated +
                  '. Без цены осталось: ' +
                  result.remaining,
              );
              cache.invalidateQueries({ queryKey: ['budgets'] });
              cache.invalidateQueries({ queryKey: ['overview'] });
              cache.invalidateQueries({ queryKey: ['analytics'] });
              cache.invalidateQueries({ queryKey: ['quality'] });
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Рассчитать по текущим тарифам
        </Button>
      </Modal>
    </div>
  );
}
