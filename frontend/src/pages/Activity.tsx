import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, History } from 'lucide-react';
import { patch, request } from '../lib/api';
import { date } from '../lib/utils';
import type { Notice } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Empty, ErrorBox, Loading, PageTitle } from '../components/common';
const actions: Record<string, string> = {
  'employee.create': 'Добавлен сотрудник',
  'employee.update': 'Изменён сотрудник',
  'employee.status': 'Изменён статус сотрудника',
  'employee.delete': 'Удалён сотрудник',
  'employee.invitation': 'Обновлено приглашение',
  'employee.settings': 'Лимит и доступ сохранены',
  'employee.model_access': 'Изменён доступ к моделям',
  'employee.quota': 'Изменена квота',
  'provider.create': 'Подключён провайдер',
  'provider.update': 'Изменено подключение',
  'model.add': 'Добавлены модели',
  'model.update': 'Изменена модель',
  'department.save': 'Сохранён отдел',
  'department.delete': 'Удалён отдел',
  'budget.organization': 'Изменён бюджет компании',
  'budget.reconcile': 'Уточнены расходы без цены',
  'assistant.save': 'Сохранён помощник',
  'assistant.delete': 'Удалён помощник',
  'knowledge.create': 'Добавлен документ',
  'knowledge.update': 'Обновлён документ',
  'knowledge.delete': 'Удалён документ',
  'session.revoke': 'Завершена сессия',
  'password.reset': 'Пароль восстановлен',
  'organization.update': 'Изменены настройки компании',
};
interface AuditItem {
  id: string;
  actor_name: string;
  action: string;
  target: string;
  details: Record<string, unknown>;
  created_at: string;
}
export function Audit() {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['audit', search, page],
    queryFn: () =>
      request<{ items: AuditItem[]; total: number }>(
        '/audit?search=' + encodeURIComponent(search) + '&page=' + page,
      ),
  });
  return (
    <div className="mx-auto max-w-5xl">
      <PageTitle
        eyebrow="История управления"
        title="Журнал изменений"
        description="Кто менял доступ, лимиты, подключения и документы компании."
      />
      <Input
        className="mb-6 max-w-md"
        aria-label="Поиск событий"
        placeholder="Имя, действие или объект"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
      />
      <ErrorBox error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.items.length ? (
        <div className="resource-list">
          {query.data.items.map((r) => (
            <div className="resource-row items-start" key={r.id}>
              <span className="resource-icon tone-blue">
                <History size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{actions[r.action] || r.action}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.actor_name} · {date(r.created_at)}
                </p>
                <p className="mt-1 break-all text-[11px] text-muted-foreground">
                  Объект: {r.target}
                </p>
                {Object.keys(r.details).length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-primary">Подробности</summary>
                    <pre className="mt-2 whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-[11px]">
                      {JSON.stringify(r.details, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title="Изменений пока нет"
          description="Здесь появятся административные действия после обновления приложения."
        />
      )}
      <div className="mt-5 flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          {query.data?.total || 0} событий · страница {page}
        </span>
        <div className="flex gap-2">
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
            disabled={page * 30 >= (query.data?.total || 0)}
            onClick={() => setPage((p) => p + 1)}
          >
            Далее
          </Button>
        </div>
      </div>
    </div>
  );
}
export function Notifications() {
  const cache = useQueryClient(),
    [page, setPage] = useState(1),
    [error, setError] = useState<unknown>(null);
  const query = useQuery({
    queryKey: ['notifications', page],
    queryFn: () => request<{ items: Notice[]; unread: number }>('/notifications?page=' + page),
    refetchInterval: 30000,
  });
  return (
    <div className="mx-auto max-w-4xl">
      <PageTitle
        eyebrow="Держите расход под контролем"
        title="Уведомления"
        description="Пороги денежных бюджетов и вашей месячной квоты."
      />
      <ErrorBox error={error || query.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.items.length ? (
        <div className="resource-list">
          {query.data.items.map((n) => (
            <div key={n.id} className={'resource-row ' + (!n.is_read ? 'notice-unread' : '')}>
              <span className="resource-icon tone-violet">
                <Bell size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{n.title}</p>
                <p className="mt-1 text-xs leading-6 text-muted-foreground">{n.body}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{date(n.created_at)}</p>
              </div>
              {!n.is_read && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={'Прочитано: ' + n.title}
                  onClick={async () => {
                    try {
                      await patch('/notifications/' + n.id, {});
                      cache.invalidateQueries({ queryKey: ['notifications'] });
                    } catch (e) {
                      setError(e);
                    }
                  }}
                >
                  <Check size={16} />
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title="Всё спокойно"
          description="Сообщим здесь, когда использование достигнет заданного порога."
        />
      )}
      <div className="mt-5 flex justify-end gap-2">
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
          disabled={(query.data?.items.length || 0) < 30}
          onClick={() => setPage((p) => p + 1)}
        >
          Далее
        </Button>
      </div>
    </div>
  );
}
