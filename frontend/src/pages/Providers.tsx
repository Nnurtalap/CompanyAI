import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, ShieldCheck, KeyRound, Plug, Cpu, FlaskConical } from 'lucide-react';
import { patch, post, request } from '../lib/api';
import { date, money } from '../lib/utils';
import type { Provider, Model, CatalogModel } from '../types';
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
const schema = z.object({
  provider: z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'mock']),
  api_key: z.string().max(4096),
  base_url: z.string().max(500),
});
export function Providers() {
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['providers'],
    queryFn: () => request<Provider[]>('/providers'),
  });
  const [create, setCreate] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState('');
  const [catalog, setCatalog] = useState<{
    provider: Provider;
    models: string[];
    details: CatalogModel[];
  } | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [grantSelf, setGrantSelf] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [rotate, setRotate] = useState<Provider | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<string, { ok: boolean; at: string }>>({});
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { provider: 'openai', api_key: '', base_url: '' },
  });
  const type = form.watch('provider');
  const invalidate = () => {
    cache.invalidateQueries({ queryKey: ['providers'] });
    cache.invalidateQueries({ queryKey: ['models'] });
    cache.invalidateQueries({ queryKey: ['available-models'] });
    cache.invalidateQueries({ queryKey: ['setup'] });
    cache.invalidateQueries({ queryKey: ['employees'] });
    cache.invalidateQueries({ queryKey: ['overview'] });
  };
  const inspect = async (p: Provider) => {
    setBusy(true);
    setError(null);
    try {
      const result = await post<{
        valid: boolean;
        available_models: string[];
        catalog: CatalogModel[];
      }>('/providers/' + p.id + '/test', {});
      setChecks((previous) => ({
        ...previous,
        [p.id]: {
          ok: result.valid,
          at: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        },
      }));
      setSelection([]);
      setGrantSelf(p.provider !== 'mock');
      setSearch('');
      setCatalog({ provider: p, models: result.available_models, details: result.catalog });
      setShowAll(false);
      invalidate();
      setSuccess('Подключение проверено. Выберите модели из каталога.');
    } catch (e) {
      setChecks((previous) => ({
        ...previous,
        [p.id]: {
          ok: false,
          at: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        },
      }));
      setError(e);
    } finally {
      invalidate();
      setBusy(false);
    }
  };
  const submit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const provider = await post<Provider>('/providers', {
        ...values,
        api_key: ['mock', 'ollama'].includes(values.provider) ? '' : values.api_key.trim(),
        base_url: ['openai', 'ollama'].includes(values.provider)
          ? values.base_url.trim() || null
          : null,
        models: [],
      });
      setCreate(false);
      form.reset();
      invalidate();
      await inspect(provider);
    } catch (e) {
      setError(e);
    }
  });
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Интеграции"
        title="API-подключения"
        description="Подключите провайдера и выберите модели для вашей команды."
        action={
          <Button
            onClick={() => {
              setCreate(true);
              setError(null);
            }}
          >
            <Plus size={17} />
            Подключить провайдер
          </Button>
        }
      />
      <div className="mb-6 flex items-start gap-3 border-b border-border pb-5">
        <ShieldCheck size={19} className="mt-0.5 shrink-0 text-primary" />
        <div>
          <p className="text-sm font-medium">Ключи защищены</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Ключи шифруются перед сохранением и не возвращаются в браузер. Внешние адреса ограничены
            серверным списком.
          </p>
        </div>
      </div>
      <ErrorBox error={error || query.error} />
      {success && <Success>{success}</Success>}
      {query.isPending ? (
        <Loading />
      ) : (
        <div className="provider-list">
          {query.data?.map((p) => (
            <section className="provider-row" key={p.id}>
              <div className="mb-5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-muted p-2.5 text-muted-foreground">
                    {p.provider === 'mock' ? <FlaskConical size={23} /> : <Plug size={23} />}
                  </div>
                  <div>
                    <h2 className="font-semibold capitalize">{p.provider}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {p.provider === 'mock'
                        ? 'Демонстрационная интеграция'
                        : p.provider === 'ollama'
                          ? 'Локальная модель'
                          : 'Собственный API-ключ'}
                    </p>
                  </div>
                </div>
                <span
                  className={
                    'text-[11px] ' + (p.is_active ? 'text-primary' : 'text-muted-foreground')
                  }
                >
                  {p.is_active ? '● Включён' : '○ Отключён'}
                </span>
              </div>
              <div className="mb-5 space-y-2 text-xs text-muted-foreground">
                <p>
                  Моделей: <span className="text-foreground">{p.models.length}</span>
                </p>
                <p className="truncate" title={p.base_url || ''}>
                  {p.base_url || 'Без внешних запросов'}
                </p>
                <p>Подключён {date(p.created_at)}</p>
                <p>
                  {p.last_checked_at
                    ? (p.check_ok ? 'Каталог проверен' : 'Ошибка подключения') +
                      ' · ' +
                      date(p.last_checked_at)
                    : checks[p.id]
                      ? (checks[p.id].ok ? 'Каталог проверен' : 'Ошибка проверки') +
                        ' · ' +
                        checks[p.id].at
                      : 'Подключение ещё не проверено'}
                </p>
                {p.check_message && (
                  <p className={!p.check_ok ? 'text-amber-700 dark:text-amber-300' : ''}>
                    {p.check_message}
                  </p>
                )}
              </div>
              <div className="mb-5 flex flex-wrap gap-1">
                {p.models.map((m) => (
                  <span key={m.id} className="rounded-md bg-muted px-2 py-1 text-[11px]">
                    {m.display_name}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => inspect(p)}>
                  Проверить и выбрать модели
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await patch('/providers/' + p.id, { is_active: !p.is_active });
                      invalidate();
                    } catch (e) {
                      setError(e);
                    }
                  }}
                >
                  {p.is_active ? 'Отключить' : 'Включить'}
                </Button>
                {!['mock', 'ollama'].includes(p.provider) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setRotate(p);
                      setKey('');
                    }}
                  >
                    <KeyRound size={14} />
                    Заменить ключ
                  </Button>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
      <Modal open={create} onOpenChange={setCreate} title="Подключение провайдера">
        <form onSubmit={submit}>
          <Field label="Провайдер">
            <select
              {...form.register('provider', {
                onChange: () => {
                  form.setValue('api_key', '');
                  form.setValue('base_url', '');
                },
              })}
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="gemini">Google Gemini</option>
              <option value="ollama">Ollama · локально</option>
              <option value="mock">Mock · демонстрация</option>
            </select>
          </Field>
          {!['mock', 'ollama'].includes(type) && (
            <Field label="API-ключ" error={form.formState.errors.api_key?.message}>
              <Input type="password" autoComplete="off" {...form.register('api_key')} />
            </Field>
          )}
          {['openai', 'ollama'].includes(type) && (
            <Field label="Base URL (необязательно)">
              <Input
                placeholder={
                  type === 'ollama' ? 'Адрес из OLLAMA_ORIGIN' : 'https://api.openai.com/v1'
                }
                {...form.register('base_url')}
              />
            </Field>
          )}
          <p className="mb-4 text-xs text-muted-foreground">
            После проверки подключения выберите доступные текстовые модели из каталога.
          </p>
          <ErrorBox error={error} />
          <Button className="w-full" disabled={form.formState.isSubmitting}>
            Подключить
          </Button>
        </form>
      </Modal>
      <Modal
        open={!!catalog}
        onOpenChange={() => setCatalog(null)}
        title="Каталог моделей"
        description="Выберите текстовые модели, совместимые с чатом. Каталог загружен напрямую из вашего провайдера."
      >
        {catalog && (
          <>
            <Input
              placeholder="Поиск модели"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="mb-4"
            />
            <label className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Показать специализированные модели
            </label>
            <div className="max-h-64 space-y-3 overflow-auto rounded-lg border border-border p-3">
              {catalog.models
                .filter(
                  (m) =>
                    m.toLowerCase().includes(search.toLowerCase()) &&
                    (showAll || catalog.details.find((d) => d.identifier === m)?.chat_compatible),
                )
                .map((m) => {
                  const exists = catalog.provider.models.some((x) => x.model_identifier === m);
                  const info = catalog.details.find((d) => d.identifier === m);
                  return (
                    <label key={m} className="flex items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        disabled={exists || !info?.chat_compatible}
                        checked={exists || selection.includes(m)}
                        onChange={(e) =>
                          setSelection(
                            e.target.checked ? [...selection, m] : selection.filter((s) => s !== m),
                          )
                        }
                      />
                      <span className="break-all">
                        {m}
                        <span className="ml-2 soft-badge">
                          {info?.chat_compatible ? 'Текстовый чат' : info?.capability}
                        </span>
                        {!info?.chat_compatible && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {info?.reason}
                          </span>
                        )}
                        {exists && (
                          <span className="ml-2 text-xs text-muted-foreground">Подключена</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              {!catalog.models.length && (
                <p className="text-sm text-muted-foreground">
                  Каталог пуст. Для Ollama сначала загрузите локальную модель.
                </p>
              )}
            </div>
            <label className="my-4 flex gap-2 text-sm items-center">
              <input
                type="checkbox"
                checked={grantSelf}
                onChange={(e) => setGrantSelf(e.target.checked)}
              />
              Дать мне доступ к выбранным моделям
            </label>
            <ErrorBox error={error} />
            <Button
              className="mt-5 w-full"
              disabled={!selection.length || selection.length > 50 || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await post(
                    '/providers/' + catalog.provider.id + '/models?grant_self=' + grantSelf,
                    selection.map((model_identifier) => ({
                      model_identifier,
                      display_name: model_identifier,
                      supports_temperature: false,
                    })),
                  );
                  invalidate();
                  setCatalog(null);
                  setSuccess(
                    grantSelf
                      ? 'Модели добавлены. Перейдите в AI-чат или сравните ответы.'
                      : 'Модели подключены. Назначьте доступ сотрудникам.',
                  );
                } catch (e) {
                  setError(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Подключить выбранные ({selection.length})
            </Button>
          </>
        )}
      </Modal>
      <Modal open={!!rotate} onOpenChange={() => setRotate(null)} title="Заменить API-ключ">
        <Field label="Новый ключ">
          <Input
            type="password"
            value={key}
            autoComplete="off"
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
        <Button
          disabled={!key || busy}
          onClick={async () => {
            if (!rotate) return;
            setBusy(true);
            try {
              await patch('/providers/' + rotate.id, { api_key: key });
              setKey('');
              setRotate(null);
              setSuccess('Ключ обновлён. Проверьте подключение.');
              invalidate();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Сохранить ключ
        </Button>
        <ErrorBox error={error} />
      </Modal>
    </div>
  );
}
export function Models() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ['models'], queryFn: () => request<Model[]>('/models') });
  const [editing, setEditing] = useState<Model | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [temperature, setTemperature] = useState(false);
  const refresh = () => {
    cache.invalidateQueries({ queryKey: ['models'] });
    cache.invalidateQueries({ queryKey: ['available-models'] });
  };
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Контроль доступа"
        title="Модели и разрешения"
        description="Настройте каталог организации. Доступ сотрудников назначается в разделе «Лимиты»."
        action={
          <Button asChild variant="outline">
            <Link to="/admin/limits">
              <Cpu size={17} />
              Назначить доступ
            </Link>
          </Button>
        }
      />
      <ErrorBox error={error || query.error} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.length ? (
        <div className="card table-scroll">
          <ResponsiveTable>
            <thead>
              <tr>
                <th>Модель</th>
                <th>Провайдер</th>
                <th>Цена за 1M токенов</th>
                <th>Temperature</th>
                <th>Статус</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {query.data.map((m) => (
                <tr key={m.id}>
                  <td>
                    <p className="font-medium">{m.display_name}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{m.model_identifier}</p>
                    {!m.chat_compatible && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        {m.capability_reason}
                      </p>
                    )}
                  </td>
                  <td className="capitalize">{m.provider}</td>
                  <td className="text-xs">
                    Input: {money(m.input_price)}
                    <br />
                    Output: {money(m.output_price)}
                  </td>
                  <td className="text-xs">
                    {m.supports_temperature ? 'Поддерживается' : 'Не передаётся'}
                  </td>
                  <td>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        try {
                          await patch('/models/' + m.id, { is_enabled: !m.is_enabled });
                          refresh();
                        } catch (e) {
                          setError(e);
                        }
                      }}
                    >
                      {m.is_enabled ? '● Включена' : '○ Выключена'}
                    </Button>
                    {!m.provider_active && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        API-подключение отключено
                      </p>
                    )}
                  </td>
                  <td>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditing(m);
                        setName(m.display_name);
                        setInput(m.input_price ?? '');
                        setOutput(m.output_price ?? '');
                        setTemperature(m.supports_temperature);
                      }}
                    >
                      Настроить
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </div>
      ) : (
        <Empty
          title="Нет подключённых моделей"
          description="Добавьте модели из каталога в настройках провайдеров."
        />
      )}
      <Modal open={!!editing} onOpenChange={() => setEditing(null)} title="Настройки модели">
        <Field label="Название">
          <Input value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Цена input, USD за 1M токенов">
          <Input
            type="number"
            min="0"
            step="0.000001"
            value={input}
            placeholder="Не задана"
            onChange={(e) => setInput(e.target.value)}
          />
        </Field>
        <Field label="Цена output, USD за 1M токенов">
          <Input
            type="number"
            min="0"
            step="0.000001"
            value={output}
            placeholder="Не задана"
            onChange={(e) => setOutput(e.target.value)}
          />
        </Field>
        <label className="mb-4 flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={temperature}
            onChange={(e) => setTemperature(e.target.checked)}
          />
          Модель поддерживает temperature
        </label>
        <p className="mb-4 text-xs text-muted-foreground">
          Включайте только для моделей, у которых провайдер поддерживает этот параметр. Цены
          задаются администратором и дают оценку расходов.
        </p>
        <ErrorBox error={error} />
        <Button
          disabled={busy || !name.trim()}
          onClick={async () => {
            if (!editing) return;
            setBusy(true);
            try {
              await patch('/models/' + editing.id, {
                display_name: name,
                supports_temperature: temperature,
                input_price: input === '' ? null : Number(input),
                output_price: output === '' ? null : Number(output),
              });
              setEditing(null);
              refresh();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Сохранить
        </Button>
      </Modal>
    </div>
  );
}
