import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import {
  ArrowUp,
  Square,
  Plus,
  Search,
  MessageSquare,
  Pencil,
  Trash2,
  Copy,
  RotateCcw,
  Layers3,
  PanelLeft,
  ChevronDown,
  SlidersHorizontal,
  Check,
  Loader2,
  FileText,
  Code2,
  Lightbulb,
  Paperclip,
  BookOpen,
  Download,
  Printer,
  X,
  Sparkles,
} from 'lucide-react';
import { patch, post, request, stream } from '../lib/api';
import { useAuth } from '../lib/auth';
import { number } from '../lib/utils';
import type {
  Chat as ChatType,
  Message,
  Model,
  Quota,
  Assistant,
  WorkspaceDocument,
  Source,
} from '../types';
import { SourcePreview } from './Knowledge';
import { exportChat } from '../lib/export';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { ErrorBox, Field, Loading } from '../components/common';
export function ChatPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const cache = useQueryClient();
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [sidebar, setSidebar] = useState(false);
  const [modelId, setModelId] = useState('');
  const [prompt, setPrompt] = useState<string>(location.state?.starter || '');
  const [assistantId, setAssistantId] = useState('');
  const [useKnowledge, setUseKnowledge] = useState(false);
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [drafts, setDrafts] = useState<Message[] | null>(null);
  const [maxOutput, setMaxOutput] = useState(512);
  const [system, setSystem] = useState('Ты — полезный корпоративный AI-ассистент.');
  const [temperature, setTemperature] = useState('');
  const [rename, setRename] = useState<ChatType | null>(null);
  const [title, setTitle] = useState('');
  const [remove, setRemove] = useState<ChatType | null>(null);
  const [copied, setCopied] = useState('');
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const chats = useInfiniteQuery({
    queryKey: ['chats', search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      request<ChatType[]>(
        '/chats?search=' + encodeURIComponent(search) + '&page_size=30&page=' + pageParam,
      ),
    getNextPageParam: (last, all) => (last.length === 30 ? all.length + 1 : undefined),
  });
  const chatItems = chats.data?.pages.flat() || [];
  const models = useQuery({
    queryKey: ['available-models'],
    queryFn: () => request<Model[]>('/models/available'),
  });
  const detail = useQuery({
    queryKey: ['chat', id],
    queryFn: () => request<ChatType>('/chats/' + id),
    enabled: !!id,
    refetchOnWindowFocus: false,
  });
  const assistants = useQuery({
    queryKey: ['assistants'],
    queryFn: () => request<Assistant[]>('/assistants'),
  });
  const attachments = useQuery({
    queryKey: ['attachments', id],
    queryFn: () => request<WorkspaceDocument[]>('/documents?kind=attachment&chat_id=' + id),
    enabled: !!id,
  });
  useEffect(() => {
    setDocumentIds([]);
    setAssistantId('');
    setUseKnowledge(false);
  }, [id]);
  useEffect(() => {
    if (detail.data) {
      setAssistantId(detail.data.assistant_id || '');
      setUseKnowledge(detail.data.use_knowledge);
    }
  }, [detail.data?.id, detail.data?.assistant_id, detail.data?.use_knowledge]);
  const quota = useQuery({ queryKey: ['quota'], queryFn: () => request<Quota>('/quotas/me') });
  const selected = models.data?.find((m) => m.id === modelId);
  const messages = drafts ?? detail.data?.messages ?? [];
  useEffect(() => {
    if (models.data?.length && !models.data.some((m) => m.id === modelId))
      setModelId((models.data.find((m) => m.provider !== 'mock') || models.data[0]).id);
  }, [models.data, modelId]);
  useEffect(() => {
    if (
      detail.data?.selected_model_id &&
      models.data?.some((m) => m.id === detail.data?.selected_model_id)
    )
      setModelId(detail.data.selected_model_id);
  }, [detail.data?.id, detail.data?.selected_model_id, models.data]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, messages[messages.length - 1]?.content]);
  useEffect(() => () => controller.current?.abort(), []);
  const invalidate = async (chatId: string) => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['chat', chatId] }),
      cache.invalidateQueries({ queryKey: ['chats'] }),
      cache.invalidateQueries({ queryKey: ['quota'] }),
      cache.invalidateQueries({ queryKey: ['usage'] }),
      cache.invalidateQueries({ queryKey: ['overview'] }),
      cache.invalidateQueries({ queryKey: ['analytics'] }),
      cache.invalidateQueries({ queryKey: ['quality'] }),
      cache.invalidateQueries({ queryKey: ['model-report'] }),
      cache.invalidateQueries({ queryKey: ['setup'] }),
      cache.invalidateQueries({ queryKey: ['budgets'] }),
      cache.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
  };
  const send = async (regenerate = false) => {
    if (running.current || uploading || !modelId || (!regenerate && !prompt.trim())) return;
    running.current = true;
    setBusy(true);
    setError(null);
    let chatId = id;
    const content = prompt.trim();
    let localMessages = [...(detail.data?.messages || [])];
    if (regenerate && localMessages.at(-1)?.role === 'assistant') localMessages.pop();
    if (!regenerate)
      localMessages.push({
        id: 'optimistic-user',
        role: 'user',
        content,
        created_at: new Date().toISOString(),
      });
    localMessages.push({
      id: 'optimistic-assistant',
      role: 'assistant',
      content: '',
      created_at: new Date().toISOString(),
    });
    setDrafts(localMessages);
    setPrompt('');
    controller.current = new AbortController();
    try {
      if (!chatId) {
        const chat = await post<ChatType>('/chats', {
          selected_model_id: modelId,
          assistant_id: assistantId || null,
          use_knowledge: useKnowledge,
        });
        chatId = chat.id;
        navigate('/chat/' + chatId);
      }
      await stream(
        '/chats/' + chatId + '/stream',
        {
          content,
          model_id: modelId,
          max_output_tokens: maxOutput,
          system_prompt: system,
          temperature:
            selected?.supports_temperature && temperature !== '' ? Number(temperature) : null,
          idempotency_key: crypto.randomUUID(),
          regenerate,
          document_ids: documentIds,
          use_knowledge: useKnowledge,
        },
        controller.current.signal,
        (event, data) => {
          if (event === 'delta') {
            localMessages = localMessages.map((m, i) =>
              i === localMessages.length - 1 ? { ...m, content: m.content + String(data.text) } : m,
            );
            setDrafts(localMessages);
          }
          if (event === 'error') setError(String(data.message));
        },
      );
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setError(e);
        if (!regenerate) setPrompt(content);
      }
    } finally {
      if (chatId) await invalidate(chatId);
      setDrafts(null);
      setBusy(false);
      running.current = false;
      controller.current = null;
    }
  };
  const uploadAttachment = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setError('Файл больше 10 МБ');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      let chatId = id;
      if (!chatId) {
        const chat = await post<ChatType>('/chats', {
          selected_model_id: modelId || null,
          assistant_id: assistantId || null,
          use_knowledge: useKnowledge,
        });
        chatId = chat.id;
        navigate('/chat/' + chatId);
      }
      const body = new FormData();
      body.append('file', file);
      body.append('kind', 'attachment');
      body.append('chat_id', chatId);
      const doc = await request<WorkspaceDocument>('/documents', { method: 'POST', body });
      setDocumentIds((ids) => [...ids, doc.id].slice(-5));
      await cache.invalidateQueries({ queryKey: ['attachments', chatId] });
    } catch (e) {
      setError(e);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  const copy = async (m: Message) => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(m.id);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <div className="relative flex h-full">
      <aside
        className={
          'absolute inset-y-0 left-0 z-20 flex w-60 shrink-0 flex-col border-r border-border bg-card xl:static ' +
          (sidebar ? 'flex' : 'hidden xl:flex')
        }
      >
        <div className="p-4">
          <Button
            variant="outline"
            className="w-full justify-start"
            disabled={busy}
            onClick={() => {
              setDrafts(null);
              setError(null);
              setPrompt('');
              navigate('/chat');
              setSidebar(false);
            }}
          >
            <Plus size={17} />
            Новый диалог
          </Button>
          <div className="relative mt-4">
            <Search size={14} className="absolute left-3 top-3.5 text-muted-foreground" />
            <Input
              className="h-10 pl-9 text-xs"
              placeholder="Поиск диалогов"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <p className="px-5 py-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Ваши диалоги
        </p>
        <div className="scrollbar min-h-0 flex-1 overflow-y-auto px-2">
          <ErrorBox error={chats.error} />
          {chatItems.map((c) => (
            <div
              className={
                'group mb-1 flex items-center rounded-lg ' +
                (id === c.id ? 'bg-primary/10' : 'hover:bg-muted')
              }
              key={c.id}
            >
              <Link
                to={'/chat/' + c.id}
                onClick={(e) => {
                  if (busy) {
                    e.preventDefault();
                    return;
                  }
                  setDrafts(null);
                  setError(null);
                  setSidebar(false);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-3 text-xs"
              >
                <MessageSquare size={14} className="shrink-0 text-muted-foreground" />
                <span className="truncate">{c.title}</span>
              </Link>
              <div className="flex shrink-0 pr-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                <button
                  disabled={busy}
                  onClick={() => {
                    setRename(c);
                    setTitle(c.title);
                  }}
                  className="rounded p-1 hover:bg-card"
                  aria-label={'Переименовать ' + c.title}
                >
                  <Pencil size={12} />
                </button>
                <button
                  disabled={busy}
                  onClick={() => setRemove(c)}
                  className="rounded p-1 hover:bg-card"
                  aria-label={'Удалить ' + c.title}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
          {!chats.isPending && chatItems.length === 0 && (
            <p className="p-4 text-xs text-muted-foreground">Диалогов пока нет</p>
          )}
          {chats.hasNextPage && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              disabled={chats.isFetchingNextPage}
              onClick={() => chats.fetchNextPage()}
            >
              Показать ещё
            </Button>
          )}
        </div>
        <div className="border-t border-border p-4">
          <p className="mb-2 text-xs font-medium">Месячная квота</p>
          <div className="h-1.5 rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary"
              style={{
                width: quota.data
                  ? Math.min(
                      100,
                      ((quota.data.used_tokens + quota.data.reserved_tokens) /
                        (quota.data.monthly_token_limit || 1)) *
                        100,
                    ) + '%'
                  : '0%',
              }}
            />
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {number(quota.data?.remaining_tokens || 0)} токенов доступно
          </p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-4">
          <Button
            variant="ghost"
            size="icon"
            className="xl:hidden"
            onClick={() => setSidebar((v) => !v)}
            aria-label="История чатов"
          >
            <PanelLeft size={18} />
          </Button>
          <select
            className="h-9 min-w-0 max-w-44 border-0 bg-transparent font-medium sm:max-w-64"
            value={modelId}
            aria-label="Модель чата"
            disabled={busy}
            onChange={(e) => setModelId(e.target.value)}
          >
            {!models.data?.length && <option value="">Нет доступных моделей</option>}
            {models.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
          {selected?.provider === 'mock' && (
            <span className="rounded-md bg-amber-100 px-2 py-1 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              ДЕМО
            </span>
          )}
          <span className="ml-auto text-right text-[10px] text-muted-foreground sm:text-xs">
            {quota.data
              ? number(quota.data.remaining_tokens) + ' токенов осталось'
              : 'Загружаем квоту…'}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/60 px-4 py-2">
          <Sparkles size={14} className="text-muted-foreground" />
          <select
            aria-label="Помощник в чате"
            className="h-8 w-auto min-w-0 max-w-52 border-0 bg-transparent text-xs"
            value={assistantId}
            disabled={busy || uploading}
            onChange={async (e) => {
              const value = e.target.value,
                assistant = assistants.data?.find((a) => a.id === value);
              try {
                if (id)
                  await patch('/chats/' + id, {
                    assistant_id: value || null,
                    use_knowledge: !!assistant?.use_knowledge,
                  });
                setAssistantId(value);
                setUseKnowledge(!!assistant?.use_knowledge);
                if (assistant?.starter_prompt && !messages.length)
                  setPrompt(assistant.starter_prompt);
                if (assistant?.model_id && models.data?.some((m) => m.id === assistant.model_id))
                  setModelId(assistant.model_id);
                if (id) cache.invalidateQueries({ queryKey: ['chat', id] });
              } catch (e) {
                setError(e);
              }
            }}
          >
            <option value="">Обычный чат</option>
            {assistants.data
              ?.filter((a) => a.is_active)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          {id && (
            <div className="ml-auto flex gap-1">
              <Button
                variant="ghost"
                size="icon"
                disabled={busy || !detail.data}
                aria-label="Экспорт Markdown"
                onClick={() => {
                  try {
                    if (detail.data) exportChat(detail.data, 'markdown');
                  } catch (e) {
                    setError(e);
                  }
                }}
              >
                <Download size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={busy || !detail.data}
                aria-label="Печать или PDF"
                onClick={() => {
                  try {
                    if (detail.data) exportChat(detail.data, 'pdf');
                  } catch (e) {
                    setError(e);
                  }
                }}
              >
                <Printer size={15} />
              </Button>
            </div>
          )}
        </div>
        <div className="scrollbar min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-5 py-8">
            <ErrorBox
              error={
                error ||
                detail.error ||
                models.error ||
                quota.error ||
                assistants.error ||
                attachments.error
              }
            />
            {id && detail.isPending && !drafts ? (
              <Loading />
            ) : messages.length ? (
              messages.map((m, i) => (
                <div key={m.id} className="mb-7">
                  <div className="mb-3 flex items-center gap-2.5">
                    <span
                      className={
                        'flex h-7 w-7 items-center justify-center rounded-lg ' +
                        (m.role === 'assistant'
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-foreground')
                      }
                    >
                      {m.role === 'assistant' ? (
                        <Layers3 size={16} />
                      ) : (
                        <span className="text-[10px] font-semibold">
                          {user?.full_name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="text-xs font-semibold">
                      {m.role === 'assistant' ? 'CompanyAI' : user?.full_name}
                    </span>
                    {m.role === 'assistant' && selected?.provider === 'mock' && (
                      <span className="text-[10px] text-muted-foreground">Демонстрация</span>
                    )}
                  </div>
                  <div
                    className={
                      'ml-9 ' + (m.role === 'user' ? 'rounded-xl bg-muted/60 px-4 py-3' : '')
                    }
                  >
                    <div className="markdown">
                      {m.content ? (
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          rehypePlugins={[rehypeHighlight]}
                          components={{
                            a: (props) => (
                              <a {...props} target="_blank" rel="noopener noreferrer" />
                            ),
                          }}
                        >
                          {m.content}
                        </ReactMarkdown>
                      ) : (
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 size={14} className="animate-spin" />
                          Генерация…
                        </span>
                      )}
                    </div>
                    {!!m.sources?.length && (
                      <div className="mt-3 flex flex-wrap gap-2" aria-label="Источники ответа">
                        {m.sources.map((s, i) => (
                          <button
                            key={s.document_id + s.locator + i}
                            type="button"
                            className="source-chip"
                            onClick={() => setSource(s)}
                          >
                            <BookOpen size={12} />
                            <span className="truncate">
                              [{s.index}] {s.name} · {s.locator}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {m.role === 'assistant' && m.content && !busy && (
                      <div className="mt-3 flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => copy(m)}
                          aria-label="Копировать ответ"
                        >
                          {copied === m.id ? <Check size={15} /> : <Copy size={15} />}
                        </Button>
                        {i === messages.length - 1 && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => send(true)}
                            aria-label="Сгенерировать заново"
                          >
                            <RotateCcw size={15} />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="chat-welcome flex flex-col items-start text-left">
                <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-primary">
                  <Layers3 size={23} />
                </div>
                <p className="mb-3 text-xs font-medium text-muted-foreground">
                  Ваш рабочий AI-ассистент
                </p>
                <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                  С чего начнём, {user?.full_name.split(' ')[0]}?
                </h1>
                <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground">
                  От первой идеи до готового результата. Выберите модель и расскажите, над чем
                  работаете.
                </p>
                <div className="mt-8 flex w-full flex-col text-left">
                  {[
                    [
                      FileText,
                      'Подготовить текст',
                      'Помоги составить письмо клиенту с предложением сотрудничества.',
                    ],
                    [
                      Code2,
                      'Разобраться с кодом',
                      'Объясни, как спроектировать асинхронное API на Python.',
                    ],
                    [
                      Lightbulb,
                      'Обсудить идею',
                      'Предложи план улучшения рабочего процесса нашей команды.',
                    ],
                  ].map(([Icon, label, text]) => {
                    const I = Icon as typeof FileText;
                    return (
                      <button
                        key={String(label)}
                        className="flex items-start gap-4 border-t border-border py-4 text-left hover:bg-muted/40"
                        onClick={() => {
                          setPrompt(String(text));
                          textarea.current?.focus();
                        }}
                      >
                        <I size={18} className="mt-0.5 shrink-0 text-muted-foreground" />
                        <div>
                          <p className="text-xs font-medium">{String(label)}</p>
                          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                            {String(text)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {!models.isPending && !models.data?.length && (
                  <p className="mt-6 text-sm text-amber-700">
                    Администратор должен назначить вам доступ к моделям.
                  </p>
                )}
              </div>
            )}
            <div ref={bottom} />
          </div>
        </div>
        <div className="shrink-0 px-4 pb-4 pt-2">
          <div className="mx-auto max-w-3xl">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="chat-composer rounded-xl border border-border bg-card p-3 focus-within:border-primary/40"
            >
              {!!attachments.data?.length && (
                <div className="attachment-strip">
                  {attachments.data.map((d) => (
                    <div
                      className="flex max-w-full items-center gap-1 rounded-lg border border-border px-2 py-1"
                      key={d.id}
                    >
                      <label className="flex min-w-0 items-center gap-2 text-[11px]">
                        <input
                          type="checkbox"
                          disabled={
                            busy ||
                            uploading ||
                            (!documentIds.includes(d.id) && documentIds.length >= 5)
                          }
                          checked={documentIds.includes(d.id)}
                          onChange={(e) =>
                            setDocumentIds((ids) =>
                              e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id),
                            )
                          }
                        />
                        <span className="truncate" title={d.name}>
                          {d.name}
                        </span>
                      </label>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        disabled={busy || uploading}
                        aria-label={'Удалить вложение ' + d.name}
                        onClick={async () => {
                          try {
                            await request('/documents/' + d.id, { method: 'DELETE' });
                            setDocumentIds((ids) => ids.filter((x) => x !== d.id));
                            cache.invalidateQueries({ queryKey: ['attachments', id] });
                          } catch (e) {
                            setError(e);
                          }
                        }}
                      >
                        <X size={12} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <textarea
                ref={textarea}
                value={prompt}
                disabled={busy}
                maxLength={12000}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                aria-label="Сообщение"
                placeholder="Напишите сообщение…"
                rows={2}
                className="max-h-44 min-h-14 w-full resize-y bg-transparent px-2 py-1 text-sm outline-none disabled:opacity-50"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".pdf,.docx,.xlsx,.txt,.md,.csv"
                    className="sr-only"
                    aria-label="Файл для чата"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadAttachment(f);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={busy || uploading}
                    aria-label="Прикрепить документ"
                    onClick={() => fileInput.current?.click()}
                  >
                    {uploading ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Paperclip size={16} />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant={useKnowledge ? 'outline' : 'ghost'}
                    size="sm"
                    disabled={
                      busy ||
                      uploading ||
                      !!assistants.data?.find((a) => a.id === assistantId)?.use_knowledge
                    }
                    aria-pressed={useKnowledge}
                    onClick={async () => {
                      const value = !useKnowledge;
                      try {
                        if (id) await patch('/chats/' + id, { use_knowledge: value });
                        setUseKnowledge(value);
                        if (id) cache.invalidateQueries({ queryKey: ['chat', id] });
                      } catch (e) {
                        setError(e);
                      }
                    }}
                  >
                    <BookOpen size={14} />
                    <span className="text-[11px]">База знаний</span>
                  </Button>
                  <details className="relative">
                    <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground">
                      <SlidersHorizontal size={14} />
                      Параметры
                      <ChevronDown size={12} />
                    </summary>
                    <div className="absolute bottom-10 left-0 z-10 w-72 rounded-xl border border-border bg-card p-4 shadow-lg">
                      <Field label="Максимум output tokens">
                        <Input
                          type="number"
                          min={32}
                          max={4096}
                          value={maxOutput}
                          disabled={busy}
                          onChange={(e) =>
                            setMaxOutput(Math.min(4096, Math.max(32, Number(e.target.value))))
                          }
                        />
                      </Field>
                      <Field label="System prompt">
                        <textarea
                          value={system}
                          maxLength={2000}
                          disabled={busy}
                          onChange={(e) => setSystem(e.target.value)}
                          className="h-24 w-full rounded-lg border border-border bg-background p-2 text-xs"
                        />
                      </Field>
                      {selected?.supports_temperature && (
                        <Field label="Temperature (необязательно)">
                          <Input
                            type="number"
                            min={0}
                            max={2}
                            step={0.1}
                            value={temperature}
                            disabled={busy}
                            onChange={(e) => setTemperature(e.target.value)}
                          />
                        </Field>
                      )}
                      <p className="text-[10px] text-muted-foreground">
                        История и максимальный ответ резервируются в квоте до отправки.
                      </p>
                    </div>
                  </details>
                </div>
                {busy ? (
                  <Button
                    type="button"
                    size="icon"
                    onClick={() => controller.current?.abort()}
                    aria-label="Остановить генерацию"
                  >
                    <Square size={15} fill="currentColor" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    size="icon"
                    disabled={!prompt.trim() || !modelId || uploading || !!(id && detail.isPending)}
                    aria-label="Отправить сообщение"
                  >
                    <ArrowUp size={19} />
                  </Button>
                )}
              </div>
            </form>
            <p className="mt-2 text-center text-[10px] text-muted-foreground">
              {selected?.provider === 'mock'
                ? 'Демомодель · без обращения к внешнему API.'
                : 'AI может ошибаться. Проверяйте важную информацию.'}{' '}
              · Enter — отправить, Shift+Enter — новая строка
            </p>
          </div>
        </div>
      </div>
      <SourcePreview source={source} onClose={() => setSource(null)} />
      <Modal open={!!rename} onOpenChange={() => setRename(null)} title="Переименовать диалог">
        <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        <Button
          className="mt-4"
          disabled={!title.trim()}
          onClick={async () => {
            try {
              await patch('/chats/' + rename?.id, { title });
              setRename(null);
              cache.invalidateQueries({ queryKey: ['chats'] });
            } catch (e) {
              setError(e);
            }
          }}
        >
          Сохранить
        </Button>
      </Modal>
      <Modal
        open={!!remove}
        onOpenChange={() => setRemove(null)}
        title="Удалить диалог?"
        description="Сообщения будут удалены. Записи расхода сохранятся."
      >
        <Button
          variant="destructive"
          onClick={async () => {
            try {
              await request('/chats/' + remove?.id, { method: 'DELETE' });
              if (remove?.id === id) navigate('/chat');
              setRemove(null);
              cache.invalidateQueries({ queryKey: ['chats'] });
            } catch (e) {
              setError(e);
            }
          }}
        >
          Удалить диалог
        </Button>
      </Modal>
    </div>
  );
}
