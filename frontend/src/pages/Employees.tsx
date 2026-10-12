import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Search, ArrowLeft, ArrowRight, Copy, Check } from 'lucide-react';
import { patch, post, request } from '../lib/api';
import { number, date } from '../lib/utils';
import type { Employee, Model, Quota, Department } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import {
  ResponsiveTable,
  Empty,
  ErrorBox,
  Field,
  Loading,
  PageTitle,
  Success,
} from '../components/common';
interface Invite {
  invitation_url: string;
  expires_at: string;
  email_sent: boolean;
  email_message: string;
}
export function InviteResult({ data }: { data: Invite }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="space-y-4">
      <Success>
        {data.email_sent ? 'Приглашение отправлено на почту' : 'Приглашение готово'}
      </Success>
      <p className="text-xs text-muted-foreground">{data.email_message}</p>
      <p className="text-sm text-muted-foreground">
        Передайте эту одноразовую ссылку сотруднику. Он сам установит пароль. Откройте ссылку в
        отдельном профиле браузера для демонстрации.
      </p>
      <Input value={data.invitation_url} readOnly aria-label="Ссылка приглашения" />
      <Button
        variant="outline"
        onClick={() =>
          navigator.clipboard
            .writeText(data.invitation_url)
            .then(() => setCopied(true))
            .catch(setError)
        }
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}Копировать ссылку
      </Button>
      <p className="text-xs text-muted-foreground">Действует до {date(data.expires_at)}</p>
      <ErrorBox error={error} />
    </div>
  );
}
const createSchema = z.object({
  full_name: z.string().min(1, 'Введите имя'),
  email: z.string().email('Укажите email'),
  role: z.enum(['employee', 'admin']),
  monthly_token_limit: z.coerce.number().int().min(0).max(2000000000),
});
export function Employees() {
  const cache = useQueryClient();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [invitation, setInvitation] = useState<Invite | null>(null);
  const [error, setError] = useState<unknown>(null);
  const form = useForm<z.infer<typeof createSchema>>({
    resolver: zodResolver(createSchema),
    defaultValues: { role: 'employee', monthly_token_limit: 100000 },
  });
  const params = new URLSearchParams({
    search,
    page: String(page),
    page_size: '12',
    ...(role ? { role } : {}),
    ...(active ? { active } : {}),
  });
  const list = useQuery({
    queryKey: ['employees', search, role, active, page],
    queryFn: () =>
      request<{ items: Employee[]; total: number; page_size: number }>('/employees?' + params),
  });
  const models = useQuery({ queryKey: ['models'], queryFn: () => request<Model[]>('/models') });
  const submit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      setInvitation(await post<Invite>('/employees', { ...values, model_ids: selected }));
      cache.invalidateQueries({ queryKey: ['employees'] });
      cache.invalidateQueries({ queryKey: ['overview'] });
    } catch (e) {
      setError(e);
    }
  });
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Команда"
        title="Сотрудники"
        description="Управляйте доступом к AI и месячными лимитами вашей команды."
        action={
          <Button
            onClick={() => {
              setModal(true);
              setInvitation(null);
              setError(null);
              setSelected([]);
              form.reset({
                full_name: '',
                email: '',
                role: 'employee',
                monthly_token_limit: 100000,
              });
            }}
          >
            <Plus size={17} />
            Добавить сотрудника
          </Button>
        }
      />
      <div className="card">
        <div className="flex flex-wrap gap-3 p-4">
          <div className="relative min-w-52 flex-1">
            <Search size={16} className="absolute left-3 top-3.5 text-muted-foreground" />
            <Input
              placeholder="Поиск по имени или email"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
          <select
            aria-label="Фильтр по роли"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
            className="max-w-44"
          >
            <option value="">Все роли</option>
            <option value="admin">Администраторы</option>
            <option value="employee">Сотрудники</option>
          </select>
          <select
            aria-label="Фильтр по статусу"
            value={active}
            onChange={(e) => {
              setActive(e.target.value);
              setPage(1);
            }}
            className="max-w-40"
          >
            <option value="">Все статусы</option>
            <option value="true">Активные</option>
            <option value="false">Отключённые</option>
          </select>
        </div>
        <ErrorBox error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : list.data?.items.length ? (
          <div className="table-scroll">
            <ResponsiveTable>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Роль / статус</th>
                  <th>Доступные модели</th>
                  <th>Токены за месяц</th>
                  <th>Добавлен</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <Link
                        className="font-medium hover:text-primary"
                        to={'/admin/employees/' + u.id}
                      >
                        {u.full_name}
                      </Link>
                      <p className="mt-1 text-xs text-muted-foreground">{u.email}</p>
                    </td>
                    <td>
                      <div className="text-xs">
                        {u.role === 'admin' ? 'Администратор' : 'Сотрудник'}
                      </div>
                      <div
                        className={
                          'mt-1 text-xs ' + (u.is_active ? 'text-primary' : 'text-muted-foreground')
                        }
                      >
                        {u.status === 'invited'
                          ? '◷ Ожидает принятия'
                          : u.is_active
                            ? '● Активен'
                            : '○ Отключён'}
                      </div>
                    </td>
                    <td>
                      <div className="flex max-w-60 flex-wrap gap-1">
                        {u.model_ids.map((id) => (
                          <span key={id} className="rounded-md bg-muted px-2 py-1 text-[11px]">
                            {models.data?.find((m) => m.id === id)?.display_name || id.slice(0, 8)}
                          </span>
                        ))}
                        {!u.model_ids.length && (
                          <span className="text-xs text-muted-foreground">Нет доступа</span>
                        )}
                      </div>
                    </td>
                    <td className="min-w-44">
                      <div className="text-xs">
                        {number(u.used_tokens)}{' '}
                        <span className="text-muted-foreground">
                          / {number(u.monthly_token_limit)}
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 rounded-full bg-muted">
                        <div
                          className="h-1.5 rounded-full bg-primary"
                          style={{
                            width:
                              Math.min(100, (u.used_tokens / (u.monthly_token_limit || 1)) * 100) +
                              '%',
                          }}
                        />
                      </div>
                    </td>
                    <td className="whitespace-nowrap text-xs text-muted-foreground">
                      {new Date(u.created_at).toLocaleDateString('ru-RU')}
                    </td>
                    <td>
                      <Button asChild variant="ghost" size="icon">
                        <Link
                          aria-label={'Настроить ' + u.full_name}
                          to={'/admin/employees/' + u.id}
                        >
                          <ArrowRight size={16} />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
          </div>
        ) : (
          <div className="p-5">
            <Empty
              title="Сотрудники не найдены"
              description="Измените фильтры или пригласите участника команды."
            />
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border px-5 py-4 text-xs text-muted-foreground">
          <span>
            Всего: {list.data?.total || 0} · Страница {page}
          </span>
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
        open={modal}
        onOpenChange={setModal}
        title={invitation ? 'Приглашение сотрудника' : 'Новый сотрудник'}
      >
        {invitation ? (
          <InviteResult data={invitation} />
        ) : (
          <form onSubmit={submit}>
            <Field label="Имя" error={form.formState.errors.full_name?.message}>
              <Input {...form.register('full_name')} />
            </Field>
            <Field label="Email" error={form.formState.errors.email?.message}>
              <Input type="email" {...form.register('email')} />
            </Field>
            <Field label="Роль">
              <select {...form.register('role')}>
                <option value="employee">Сотрудник</option>
                <option value="admin">Администратор</option>
              </select>
            </Field>
            <Field
              label="Месячный лимит токенов"
              error={form.formState.errors.monthly_token_limit?.message}
            >
              <Input type="number" {...form.register('monthly_token_limit')} />
            </Field>
            <p className="mb-2 text-sm font-medium">Доступные модели</p>
            <ModelChecks models={models.data || []} selected={selected} setSelected={setSelected} />
            <ErrorBox error={error} />
            <Button className="mt-5 w-full" disabled={form.formState.isSubmitting}>
              Создать приглашение
            </Button>
          </form>
        )}
      </Modal>
    </div>
  );
}
export function ModelChecks({
  models,
  selected,
  setSelected,
}: {
  models: Model[];
  selected: string[];
  setSelected: (ids: string[]) => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      {models.some((m) => selected.includes(m.id) && (!m.is_enabled || !m.provider_active)) && (
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
          Ранее назначенные отключённые модели можно оставить или убрать. В чате они недоступны до
          включения модели и её подключения.
        </p>
      )}
      {models.map((m) => (
        <label key={m.id} className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[hsl(var(--primary))]"
            checked={selected.includes(m.id)}
            disabled={
              (!m.is_enabled || !m.provider_active || !m.chat_compatible) &&
              !selected.includes(m.id)
            }
            onChange={(e) =>
              setSelected(
                e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id),
              )
            }
          />
          <span>
            {m.display_name}
            <span className="ml-2 text-xs text-muted-foreground">
              {m.provider}
              {!m.chat_compatible ? ' · специализированная модель' : ''}
              {!m.provider_active
                ? ' · подключение отключено'
                : !m.is_enabled
                  ? ' · модель выключена'
                  : ''}
            </span>
          </span>
        </label>
      ))}
      {!models.length && (
        <p className="text-sm text-muted-foreground">Сначала подключите модели провайдера.</p>
      )}
    </div>
  );
}
export function EmployeeDetails() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['employee', id],
    queryFn: () => request<Employee>('/employees/' + id),
  });
  const models = useQuery({ queryKey: ['models'], queryFn: () => request<Model[]>('/models') });
  const quota = useQuery({
    queryKey: ['quota', id],
    queryFn: () => request<Quota>('/employees/' + id + '/quota'),
  });
  if (query.isPending) return <Loading />;
  if (!query.data) return <ErrorBox error={query.error} />;
  return (
    <EmployeeEditor
      key={
        query.data.id +
        query.data.full_name +
        query.data.role +
        query.data.monthly_token_limit +
        query.data.model_ids.join()
      }
      employee={query.data}
      models={models.data || []}
      quota={quota.data}
    />
  );
}
function EmployeeEditor({
  employee: u,
  models,
  quota,
}: {
  employee: Employee;
  models: Model[];
  quota?: Quota;
}) {
  const cache = useQueryClient();
  const [name, setName] = useState(u.full_name);
  const [department, setDepartment] = useState(u.department_id || '');
  const [budget, setBudget] = useState(u.monthly_budget || '');
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: () => request<Department[]>('/departments'),
  });
  const [role, setRole] = useState(u.role);
  const [limit, setLimit] = useState(u.monthly_token_limit);
  const [selected, setSelected] = useState(u.model_ids);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [invitation, setInvitation] = useState<Invite | null>(null);
  const refresh = () => {
    cache.invalidateQueries({ queryKey: ['employee', u.id] });
    cache.invalidateQueries({ queryKey: ['employees'] });
    cache.invalidateQueries({ queryKey: ['quota'] });
    cache.invalidateQueries({ queryKey: ['available-models'] });
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    setSuccess('');
    try {
      if (!name.trim() || name.length > 120 || !Number.isInteger(limit) || limit < 0)
        throw new Error('Проверьте имя и целочисленный лимит');
      await request('/employees/' + u.id + '/settings', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: name,
          role,
          department_id: department || null,
          monthly_token_limit: limit,
          model_ids: selected,
          monthly_budget: budget === '' ? null : budget,
        }),
      });
      setSuccess('Изменения сохранены');
      refresh();
    } catch (e) {
      setError(e);
      refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-4xl">
      <Link
        to="/admin/employees"
        className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground"
      >
        <ArrowLeft size={15} />
        Все сотрудники
      </Link>
      <PageTitle eyebrow="Профиль сотрудника" title={u.full_name} description={u.email} />
      <ErrorBox error={error || departments.error} />
      {success && <Success>{success}</Success>}
      <div className="grid gap-5 md:grid-cols-2">
        <section className="card p-6">
          <h2 className="mb-5 font-semibold">Основные данные</h2>
          <Field label="Имя">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Роль">
            <select value={role} onChange={(e) => setRole(e.target.value as Employee['role'])}>
              <option value="employee">Сотрудник</option>
              <option value="admin">Администратор</option>
            </select>
          </Field>
          <Field label="Отдел">
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">Без отдела</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <p className="mb-5 text-xs text-muted-foreground">Добавлен {date(u.created_at)}</p>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await patch('/employees/' + u.id + '/status', { is_active: !u.is_active });
                refresh();
                setSuccess(u.is_active ? 'Доступ отключён' : 'Доступ восстановлен');
              } catch (e) {
                setError(e);
              }
            }}
          >
            {u.is_active ? 'Отключить доступ' : 'Восстановить доступ'}
          </Button>
          <div className="mt-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  setInvitation(await post<Invite>('/employees/' + u.id + '/invitation', {}));
                } catch (e) {
                  setError(e);
                }
              }}
            >
              Создать новую ссылку приглашения
            </Button>
          </div>
          <Button
            variant="ghost"
            className="mt-3 text-red-600"
            size="sm"
            onClick={() => setConfirm(true)}
          >
            Удалить сотрудника
          </Button>
        </section>
        <section className="card p-6">
          <h2 className="mb-5 font-semibold">Лимит и доступ</h2>
          <Field label="Месячный лимит токенов">
            <Input
              type="number"
              min={0}
              max={2000000000}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </Field>
          <p className="mb-6 text-xs text-muted-foreground">
            Использовано: {number(quota?.used_tokens || 0)} · Зарезервировано:{' '}
            {number(quota?.reserved_tokens || 0)}
            {quota && (
              <span className="mt-1 block">
                Период до {date(quota.period_end)} · {quota.timezone}
              </span>
            )}
          </p>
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
          <p className="mb-3 text-xs text-muted-foreground">Дополняется моделями отдела.</p>
          <ModelChecks models={models} selected={selected} setSelected={setSelected} />
        </section>
      </div>
      <div className="mt-6 flex justify-end">
        <Button onClick={save} disabled={busy}>
          {busy ? 'Сохранение…' : 'Сохранить изменения'}
        </Button>
      </div>
      <Modal
        open={confirm}
        onOpenChange={setConfirm}
        title="Удалить сотрудника?"
        description="Доступ будет отозван. История расхода сохранится для аналитики."
      >
        <Button
          variant="destructive"
          onClick={async () => {
            try {
              await request('/employees/' + u.id, { method: 'DELETE' });
              window.location.assign('/admin/employees');
            } catch (e) {
              setError(e);
              setConfirm(false);
            }
          }}
        >
          Удалить сотрудника
        </Button>
      </Modal>
      <Modal open={!!invitation} onOpenChange={() => setInvitation(null)} title="Приглашение">
        {invitation && <InviteResult data={invitation} />}
      </Modal>
    </div>
  );
}
