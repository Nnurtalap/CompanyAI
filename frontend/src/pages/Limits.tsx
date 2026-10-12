import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { request } from '../lib/api';
import { number, date } from '../lib/utils';
import type { Employee, Model, Quota } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { ResponsiveTable, Empty, ErrorBox, Field, Loading, PageTitle } from '../components/common';
import { ModelChecks } from './Employees';
export function Limits() {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<Employee | null>(null);
  const list = useQuery({
    queryKey: ['employees', 'limits', search, page],
    queryFn: () =>
      request<{ items: Employee[]; total: number }>(
        '/employees?' + new URLSearchParams({ search, page: String(page), page_size: '12' }),
      ),
  });
  const models = useQuery({ queryKey: ['models'], queryFn: () => request<Model[]>('/models') });
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Управление доступом"
        title="Лимиты и модели"
        description="Месячная квота каждого сотрудника. Использование включает токены входящих сообщений и ответов."
      />
      <div className="card">
        <div className="relative m-4 max-w-md">
          <Search size={16} className="absolute left-3 top-3.5 text-muted-foreground" />
          <Input
            className="pl-9"
            aria-label="Поиск сотрудников"
            placeholder="Имя или email"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <ErrorBox error={list.error || models.error} />
        {list.isPending ? (
          <Loading />
        ) : list.data?.items.length ? (
          <div className="table-scroll">
            <ResponsiveTable>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Месячный лимит</th>
                  <th>Использовано / в резерве</th>
                  <th>Осталось</th>
                  <th>Доступные модели</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((u) => (
                  <LimitRow
                    key={u.id}
                    employee={u}
                    models={models.data || []}
                    onEdit={() => setSelected(u)}
                  />
                ))}
              </tbody>
            </ResponsiveTable>
          </div>
        ) : (
          <Empty
            title="Сотрудники не найдены"
            description="Измените поиск или добавьте сотрудника в разделе «Сотрудники»."
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4">
          <p className="text-xs text-muted-foreground">
            Всего: {list.data?.total || 0} · Страница {page}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Назад
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page * 12 >= (list.data?.total || 0)}
              onClick={() => setPage((p) => p + 1)}
            >
              Далее
            </Button>
          </div>
        </div>
      </div>
      <Modal
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) setSelected(null);
        }}
        title="Лимит и доступ к моделям"
        description={selected?.full_name}
      >
        {selected && (
          <LimitEditor
            key={selected.id}
            employee={selected}
            models={models.data || []}
            onDone={() => setSelected(null)}
          />
        )}
      </Modal>
    </div>
  );
}
function LimitRow({
  employee: u,
  models,
  onEdit,
}: {
  employee: Employee;
  models: Model[];
  onEdit: () => void;
}) {
  const quota = useQuery({
    queryKey: ['quota', u.id],
    queryFn: () => request<Quota>('/employees/' + u.id + '/quota'),
    refetchInterval: 30000,
  });
  return (
    <tr>
      <td>
        <p className="font-medium">{u.full_name}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {u.email}
          {!u.is_active ? ' · Отключён' : ''}
        </p>
      </td>
      <td>{number(u.monthly_token_limit)}</td>
      <td>
        {quota.data ? (
          <>
            <p>{number(quota.data.used_tokens)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {number(quota.data.reserved_tokens)} в резерве
            </p>
          </>
        ) : quota.isError ? (
          <span className="text-xs text-red-600">Не удалось загрузить квоту</span>
        ) : (
          <span className="text-muted-foreground">Загрузка…</span>
        )}
      </td>
      <td className="font-medium">{quota.data ? number(quota.data.remaining_tokens) : '—'}</td>
      <td>
        <div className="flex max-w-60 flex-wrap gap-1">
          {u.model_ids.map((id) => (
            <span key={id} className="rounded bg-muted px-2 py-1 text-xs">
              {models.find((m) => m.id === id)?.display_name || 'Модель'}
            </span>
          ))}
          {!u.model_ids.length && (
            <span className="text-xs text-muted-foreground">Нет доступа</span>
          )}
        </div>
      </td>
      <td>
        <Button
          variant="outline"
          size="sm"
          onClick={onEdit}
          aria-label={'Настроить лимит ' + u.full_name}
        >
          Настроить
        </Button>
      </td>
    </tr>
  );
}
function LimitEditor({
  employee: u,
  models,
  onDone,
}: {
  employee: Employee;
  models: Model[];
  onDone: () => void;
}) {
  const cache = useQueryClient(),
    [limit, setLimit] = useState(u.monthly_token_limit),
    [ids, setIds] = useState(u.model_ids),
    [budget, setBudget] = useState(u.monthly_budget || ''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  const quota = useQuery({
    queryKey: ['quota', u.id],
    queryFn: () => request<Quota>('/employees/' + u.id + '/quota'),
  });
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!Number.isInteger(limit) || limit < 0 || limit > 2000000000)
        throw new Error('Введите целое число от 0 до 2 000 000 000');
      await request('/employees/' + u.id + '/settings', {
        method: 'PUT',
        body: JSON.stringify({
          monthly_token_limit: limit,
          model_ids: ids,
          monthly_budget: budget === '' ? null : budget,
        }),
      });
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['employees'] }),
        cache.invalidateQueries({ queryKey: ['quota'] }),
        cache.invalidateQueries({ queryKey: ['available-models'] }),
      ]);
      setBusy(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label="Месячный лимит токенов">
        <Input
          type="number"
          min={0}
          max={2000000000}
          step={1}
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
        />
      </Field>
      {quota.data && (
        <p className="mb-5 text-xs leading-relaxed text-muted-foreground">
          Использовано {number(quota.data.used_tokens)} · В резерве{' '}
          {number(quota.data.reserved_tokens)}
          <br />
          Следующий период: {date(quota.data.period_end)}. Изменение лимита не обнуляет расход.
        </p>
      )}
      <Field label="Месячный бюджет USD (пусто — без ограничения)">
        <Input
          type="number"
          min={0}
          max={1000000}
          step="0.000001"
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
      </Field>
      <p className="mb-3 text-sm font-medium">Индивидуальный доступ к моделям</p>
      <p className="mb-3 text-xs text-muted-foreground">
        Модели отдела добавляются к этому доступу автоматически.
      </p>
      <ModelChecks models={models} selected={ids} setSelected={setIds} />
      <ErrorBox error={error || quota.error} />
      <Button className="mt-5 w-full" disabled={busy}>
        {busy ? 'Сохраняем…' : 'Сохранить изменения'}
      </Button>
    </form>
  );
}
