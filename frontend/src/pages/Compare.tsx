import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  Columns2,
  Copy,
  Download,
  Loader2,
  RotateCcw,
  Square,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '../components/ui/button';
import { Loading, ErrorBox, PageTitle } from '../components/common';
import { post, request, stream } from '../lib/api';
import { useAuth } from '../lib/auth';
import { saveFile } from '../lib/export';
import { number, money } from '../lib/utils';
import type { Chat, Model, Usage } from '../types';

type Result = {
  model: Model;
  content: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  chat?: string;
  error?: string;
  usage?: Usage;
};
const samples = [
  [
    'Поддержка',
    'Клиент просит перенести доставку на пятницу. Напиши ответ до 50 слов. Уточни удобное время и не обещай перенос до подтверждения склада.',
  ],
  [
    'Продажи',
    'Компания из Алматы тестирует сервис для 12 менеджеров. Составь короткое письмо с предложением провести пилот на одном отделе. Укажи, как измерить результат.',
  ],
  [
    'План встречи',
    'За 30 минут нужно выбрать подрядчика, согласовать бюджет и назначить ответственных. Подготовь повестку с разбивкой по минутам.',
  ],
];
const states = { running: 'Генерация', done: 'Готово', failed: 'Ошибка', stopped: 'Остановлено' };
function caption(m: Model) {
  return m.provider === 'mock' ? m.display_name : m.provider + ' / ' + m.model_identifier;
}
function metrics(u: Usage) {
  return [
    u.duration_ms === null ? '' : (u.duration_ms / 1000).toFixed(2) + ' с',
    number(u.total_tokens) + ' токенов' + (u.is_estimated ? ' (оценка)' : ''),
    u.estimated_cost === null ? 'Цена не задана' : money(u.estimated_cost),
  ]
    .filter(Boolean)
    .join(' · ');
}
export default function Compare() {
  const { user } = useAuth();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['available-models'],
    queryFn: () => request<Model[]>('/models/available'),
    staleTime: 0,
  });
  const models = (query.data || [])
    .filter((m) => m.chat_compatible)
    .sort((a, b) => Number(a.provider === 'mock') - Number(b.provider === 'mock'));
  const [ids, setIds] = useState(['', '']);
  const first = models.find((m) => m.id === ids[0]) || models[0];
  const second =
    models.find((m) => m.id === ids[1] && m.id !== first?.id) ||
    models.find((m) => m.provider !== first?.provider && m.provider !== 'mock') ||
    models.find((m) => m.id !== first?.id);
  const [prompt, setPrompt] = useState('');
  const [editing, setEditing] = useState(true);
  const [sent, setSent] = useState('');
  const [results, setResults] = useState<(Result | null)[]>([null, null]);
  const controllers = useRef(new Map<number, AbortController>());
  const [copied, setCopied] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const busy = results.some((r) => r?.status === 'running');
  useEffect(
    () => () => {
      for (const control of controllers.current.values()) control.abort();
    },
    [],
  );
  async function run(index: number, model: Model, content: string) {
    const active = controllers.current;
    if (active.has(index)) return;
    const control = new AbortController();
    active.set(index, control);
    const result: Result = { model, status: 'running', content: '' };
    function publish() {
      const snapshot = { ...result };
      setResults((old) => old.map((v, i) => (i === index ? snapshot : v)));
    }
    publish();
    try {
      const chat = await post<Chat>('/chats', {
        selected_model_id: model.id,
        title:
          Array.from(caption(model)).slice(0, 42).join('') +
          ' · ' +
          Array.from(content).slice(0, 65).join(''),
      });
      result.chat = chat.id;
      if (control.signal.aborted) {
        result.status = 'stopped';
        return;
      }
      await stream(
        '/chats/' + chat.id + '/stream',
        {
          content,
          model_id: model.id,
          idempotency_key: crypto.randomUUID(),
          max_output_tokens: 512,
        },
        control.signal,
        (name, data) => {
          if (name === 'delta') result.content += String(data.text);
          if (name === 'usage') result.usage = data as unknown as Usage;
          if (name === 'error') {
            result.error = String(data.message);
            result.status = 'failed';
          }
          if (name === 'done') result.status = 'done';
          publish();
        },
      );
    } catch (e) {
      result.status = control.signal.aborted ? 'stopped' : 'failed';
      if (!control.signal.aborted)
        result.error = e instanceof Error ? e.message : 'Ошибка подключения';
    } finally {
      active.delete(index);
      publish();
      for (const key of [
        'chats',
        'history',
        'quota',
        'usage',
        'overview',
        'analytics',
        'analytics-models',
        'quality',
        'model-report',
        'setup',
        'budgets',
        'notifications',
      ]) {
        void cache.invalidateQueries({ queryKey: [key] });
      }
    }
  }
  function compare() {
    if (controllers.current.size || !first || !second || !prompt.trim()) return;
    const text = prompt.trim();
    setEditing(false);
    setSent(text);
    setCopied(null);
    setNotice('');
    void run(0, first, text);
    void run(1, second, text);
  }
  function save() {
    const parts = results.map(
      (r) =>
        r &&
        [
          '## ' + caption(r.model),
          states[r.status],
          r.content,
          r.error,
          r.usage && metrics(r.usage),
        ]
          .filter(Boolean)
          .join('\n\n'),
    );
    saveFile(
      ['# CompanyAI · Сравнение моделей', sent, ...parts].join('\n\n'),
      'companyai-comparison.md',
      'text/markdown;charset=utf-8',
    );
  }
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorBox error={query.error} />;
  if (!first || !second)
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="text-2xl font-semibold">Сравнение моделей</h1>
        <p className="my-5">
          Для сравнения нужны две доступные текстовые модели.{' '}
          {user?.role === 'admin'
            ? 'Подключите модели и назначьте себе доступ.'
            : 'Обратитесь к администратору компании.'}
        </p>
        <Button asChild>
          <Link to={user?.role === 'admin' ? '/admin/providers' : '/chat'}>
            {user?.role === 'admin' ? 'API-подключения' : 'В чат'}
          </Link>
        </Button>
      </div>
    );
  const pair = [first, second];
  return (
    <div className="mx-auto max-w-7xl">
      <PageTitle
        eyebrow="Рабочее пространство"
        title="Сравнение моделей"
        description="Один запрос, два независимых диалога. Сравните текст, время ответа и расход."
        action={
          sent &&
          !busy && (
            <Button variant="outline" onClick={save}>
              <Download size={16} />
              Скачать Markdown
            </Button>
          )
        }
      />
      {editing && (
        <form
          className="compare-form"
          onSubmit={(e) => {
            e.preventDefault();
            compare();
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            {pair.map((model, i) => (
              <label key={i} className="min-w-0 text-xs font-medium">
                <span className={'model-mark side-' + i} />
                {i === 0 ? 'Первая модель' : 'Вторая модель'}
                <select
                  className="mt-2"
                  disabled={busy}
                  value={model.id}
                  onChange={(e) => {
                    const value = e.target.value;
                    const other = pair[1 - i].id;
                    const swap = other === value ? model.id : other;
                    setIds(i === 0 ? [value, swap] : [swap, value]);
                  }}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {caption(m)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <textarea
            aria-label="Общий запрос"
            className="compare-input"
            disabled={busy}
            maxLength={12000}
            rows={3}
            placeholder="Опишите задачу для обеих моделей…"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <div className="flex flex-wrap gap-2">
              {samples.map(([label, example]) => (
                <Button
                  type="button"
                  key={label}
                  disabled={busy}
                  variant="outline"
                  size="sm"
                  onClick={() => setPrompt(example)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button type="submit" disabled={!prompt.trim()}>
              <Columns2 size={16} />
              Сравнить ответы
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            {pair.some((m) => m.provider === 'mock')
              ? 'Модели Demo имитируют ответ локально. '
              : ''}
            Для каждой модели создаётся отдельный чат. Запросы учитываются в квоте и бюджете.
          </p>
        </form>
      )}
      {sent && (
        <section className="compare-summary">
          <div className="flex justify-between items-center gap-2 flex-wrap">
            <strong className="text-xs">{editing ? 'Предыдущее сравнение' : 'Общий запрос'}</strong>
            {busy ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => controllers.current.forEach((c) => c.abort())}
              >
                <Square size={14} />
                Остановить
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setEditing(!editing)}>
                {editing ? 'К результатам' : 'Изменить запрос'}
              </Button>
            )}
          </div>
          <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {sent}
          </p>
        </section>
      )}
      <div className="compare-pair">
        {results.map(
          (r, i) =>
            r && (
              <article key={i} className={'compare-output side-' + i}>
                <div className="flex flex-wrap justify-between gap-2 items-center">
                  <h2 className="font-semibold break-all">{caption(r.model)}</h2>
                  <span
                    role="status"
                    className="inline-flex gap-2 items-center text-xs text-muted-foreground"
                  >
                    {r.status === 'running' && <Loader2 size={14} className="animate-spin" />}
                    {states[r.status]}
                  </span>
                </div>
                {r.usage && (
                  <p className="mt-3 text-xs text-muted-foreground tabular-nums">
                    {metrics(r.usage)}
                  </p>
                )}
                <ErrorBox error={r.error} />
                <div className="compare-answer">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{r.content}</ReactMarkdown>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {r.content && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(r.content);
                          setCopied(i);
                          setNotice('');
                        } catch {
                          setNotice('Скопируйте текст вручную или скачайте Markdown.');
                        }
                      }}
                    >
                      {copied === i ? <Check size={14} /> : <Copy size={14} />}
                      {copied === i ? 'Скопировано' : 'Копировать'}
                    </Button>
                  )}
                  {!editing && !busy && r.status !== 'done' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCopied(null);
                        void run(i, r.model, sent);
                      }}
                    >
                      <RotateCcw size={14} />
                      Повторить запрос
                    </Button>
                  )}
                  {!busy && r.chat && (
                    <Button size="sm" variant="ghost" asChild>
                      <Link to={'/chat/' + r.chat}>
                        Открыть чат
                        <ArrowUpRight size={14} />
                      </Link>
                    </Button>
                  )}
                </div>
              </article>
            ),
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
