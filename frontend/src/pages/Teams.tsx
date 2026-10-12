import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UsersRound, Plus, Pencil, Trash2, ArrowUpRight } from 'lucide-react';
import { request } from '../lib/api';
import type { Department, Model } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { Empty, ErrorBox, Field, Loading, PageTitle } from '../components/common';
import { ModelChecks } from './Employees';
export function Teams() {
  const cache = useQueryClient(),
    query = useQuery({
      queryKey: ['departments'],
      queryFn: () => request<Department[]>('/departments'),
    }),
    models = useQuery({ queryKey: ['models'], queryFn: () => request<Model[]>('/models') });
  const [open, setOpen] = useState(false),
    [editing, setEditing] = useState<Department | null>(null),
    [removing, setRemoving] = useState<Department | null>(null),
    [name, setName] = useState(''),
    [budget, setBudget] = useState(''),
    [ids, setIds] = useState<string[]>([]),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  const edit = (d: Department | null) => {
    setEditing(d);
    setName(d?.name || '');
    setBudget(d?.monthly_budget || '');
    setIds(d?.model_ids || []);
    setError(null);
    setOpen(true);
  };
  const refresh = () => {
    cache.invalidateQueries({ queryKey: ['departments'] });
    cache.invalidateQueries({ queryKey: ['budgets'] });
    cache.invalidateQueries({ queryKey: ['available-models'] });
  };
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle
        eyebrow="Структура команды"
        title="Отделы"
        description="Общий доступ к моделям и бюджет для каждой команды."
        action={
          <Button onClick={() => edit(null)}>
            <Plus size={16} />
            Создать отдел
          </Button>
        }
      />
      <div className="feature-banner tone-blue">
        <UsersRound size={25} />
        <div>
          <p className="text-sm font-medium">Настройте доступ один раз для всего отдела</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            Назначайте отдел в профиле сотрудника. Его модели дополняют индивидуальный доступ;
            денежные ограничения компании, отдела и сотрудника действуют одновременно.
          </p>
        </div>
      </div>
      <ErrorBox error={!open && (error || query.error || models.error)} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.length ? (
        <div className="assistant-grid">
          {query.data.map((d) => (
            <article className="assistant-card" key={d.id}>
              <div className="mb-4 flex items-start justify-between">
                <span className="resource-icon tone-blue">
                  <UsersRound size={22} />
                </span>
                <div className="flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={'Изменить ' + d.name}
                    onClick={() => edit(d)}
                  >
                    <Pencil size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={'Удалить ' + d.name}
                    onClick={() => setRemoving(d)}
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              </div>
              <h2 className="text-lg font-semibold">{d.name}</h2>
              <p className="mt-2 text-xs text-muted-foreground">
                {d.members} сотрудников ·{' '}
                {d.monthly_budget === null
                  ? 'Без бюджета USD'
                  : Number(d.monthly_budget).toFixed(2) + ' USD / месяц'}
              </p>
              <div className="my-5 flex flex-1 flex-wrap items-start gap-1">
                {d.model_ids.length ? (
                  d.model_ids.map((id) => (
                    <span className="soft-badge" key={id}>
                      {models.data?.find((m) => m.id === id)?.display_name || 'Модель'}
                    </span>
                  ))
                ) : (
                  <p className="text-xs text-muted-foreground">Доступ к моделям не назначен</p>
                )}
              </div>
              <Button asChild variant="outline" size="sm">
                <Link to="/admin/employees">
                  Управлять сотрудниками
                  <ArrowUpRight size={14} />
                </Link>
              </Button>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title="Объедините сотрудников в отделы"
          description="Например: продажи, поддержка или разработка. Затем назначьте отдел в профиле сотрудника."
        />
      )}
      <Modal
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
        title={editing ? 'Настройки отдела' : 'Новый отдел'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await request('/departments' + (editing ? '/' + editing.id : ''), {
                method: editing ? 'PUT' : 'POST',
                body: JSON.stringify({
                  name,
                  monthly_budget: budget === '' ? null : budget,
                  model_ids: ids,
                }),
              });
              setOpen(false);
              refresh();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Название отдела">
            <Input
              required
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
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
          <p className="mb-3 text-sm font-medium">Модели отдела</p>
          <ModelChecks models={models.data || []} selected={ids} setSelected={setIds} />
          <ErrorBox error={error} />
          <Button className="mt-5 w-full" disabled={busy || !name.trim()}>
            {busy ? 'Сохраняем…' : 'Сохранить отдел'}
          </Button>
        </form>
      </Modal>
      <Modal
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title="Удалить отдел?"
        description="Сотрудники останутся в компании. Документы и помощники, доступные только отделу, будут удалены. Отдел с историей расходов сохраняется."
      >
        <ErrorBox error={error} />
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            if (!removing) return;
            setBusy(true);
            try {
              await request('/departments/' + removing.id, { method: 'DELETE' });
              setRemoving(null);
              refresh();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Удалить отдел
        </Button>
      </Modal>
    </div>
  );
}
