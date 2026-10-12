import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, Plus, ArrowUpRight, Pencil, Trash2 } from 'lucide-react';
import { post, request } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Assistant, Department, Model, Chat } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { ErrorBox, Empty, Field, Loading, PageTitle } from '../components/common';
const blank = {
  name: '',
  description: '',
  instructions: 'Ты — полезный корпоративный AI-ассистент.',
  starter_prompt: '',
  model_id: '',
  use_knowledge: false,
  department_id: '',
  is_active: true,
};
export function Assistants() {
  const { user } = useAuth(),
    admin = user?.role === 'admin',
    cache = useQueryClient(),
    navigate = useNavigate();
  const query = useQuery({
    queryKey: ['assistants'],
    queryFn: () => request<Assistant[]>('/assistants'),
  });
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: () => request<Department[]>('/departments'),
  });
  const models = useQuery({
    queryKey: [admin ? 'models' : 'available-models'],
    queryFn: () => request<Model[]>(admin ? '/models' : '/models/available'),
  });
  const [editing, setEditing] = useState<Assistant | null>(null),
    [open, setOpen] = useState(false),
    [removing, setRemoving] = useState<Assistant | null>(null),
    [form, setForm] = useState(blank),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  const change = (key: string, value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  const edit = (a: Assistant | null) => {
    setEditing(a);
    setForm(a ? { ...a, model_id: a.model_id || '', department_id: a.department_id || '' } : blank);
    setError(null);
    setOpen(true);
  };
  const start = async (a: Assistant) => {
    setBusy(true);
    setError(null);
    try {
      const chat = await post<Chat>('/chats', { assistant_id: a.id, title: a.name });
      navigate('/chat/' + chat.id, { state: { starter: a.starter_prompt } });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle
        eyebrow="От задачи к результату"
        title="Помощники"
        description="Готовые сценарии и инструкции вашей компании."
        action={
          admin ? (
            <Button onClick={() => edit(null)}>
              <Plus size={16} />
              Создать помощника
            </Button>
          ) : undefined
        }
      />
      <div className="feature-banner tone-violet">
        <Sparkles size={25} />
        <div>
          <p className="text-sm font-medium">Меньше повторений. Больше полезной работы.</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            Выберите помощника для задачи. Он применит заданные инструкции; при необходимости
            подключит базу знаний. Доступ к модели проверяется для каждого сотрудника.
          </p>
        </div>
      </div>
      <ErrorBox error={!open && (error || query.error || models.error || departments.error)} />
      {query.isPending ? (
        <Loading />
      ) : query.data?.length ? (
        <div className="assistant-grid">
          {query.data.map((a, i) => (
            <article key={a.id} className="assistant-card">
              <div className="mb-5 flex items-start justify-between">
                <span
                  className={'resource-icon ' + ['tone-violet', 'tone-blue', 'tone-teal'][i % 3]}
                >
                  <Sparkles size={22} />
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {a.department_id
                    ? departments.data?.find((d) => d.id === a.department_id)?.name
                    : 'Для всей компании'}
                </span>
              </div>
              <h2 className="text-lg font-semibold">{a.name}</h2>
              <p className="mt-2 flex-1 text-xs leading-6 text-muted-foreground">
                {a.description || 'Помощник с инструкциями компании.'}
              </p>
              <div className="my-4 flex flex-wrap gap-2">
                <span className="soft-badge">
                  {a.model_id
                    ? models.data?.find((m) => m.id === a.model_id)?.display_name ||
                      'Модель назначена'
                    : 'Выбор модели в чате'}
                </span>
                {a.use_knowledge && <span className="soft-badge tone-teal">База знаний</span>}
                {!a.is_active && <span className="soft-badge">Отключён</span>}
              </div>
              <div className="flex items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !a.is_active}
                  onClick={() => start(a)}
                >
                  Начать
                  <ArrowUpRight size={14} />
                </Button>
                {admin && (
                  <div className="flex">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={'Изменить ' + a.name}
                      onClick={() => edit(a)}
                    >
                      <Pencil size={15} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={'Удалить ' + a.name}
                      onClick={() => setRemoving(a)}
                    >
                      <Trash2 size={15} />
                    </Button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title="Создайте первого помощника"
          description="Задайте инструкции, модель и пример запроса для вашей команды."
        />
      )}
      <Modal
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
        title={editing ? 'Изменить помощника' : 'Новый помощник'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await request('/assistants' + (editing ? '/' + editing.id : ''), {
                method: editing ? 'PUT' : 'POST',
                body: JSON.stringify({
                  ...form,
                  model_id: form.model_id || null,
                  department_id: form.department_id || null,
                }),
              });
              setOpen(false);
              cache.invalidateQueries({ queryKey: ['assistants'] });
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Название">
            <Input
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => change('name', e.target.value)}
            />
          </Field>
          <Field label="Описание задачи">
            <Input
              maxLength={500}
              value={form.description}
              onChange={(e) => change('description', e.target.value)}
            />
          </Field>
          <Field label="Инструкции помощника">
            <textarea
              required
              maxLength={4000}
              rows={5}
              className="form-textarea"
              value={form.instructions}
              onChange={(e) => change('instructions', e.target.value)}
            />
          </Field>
          <Field label="Начальный запрос (шаблон)">
            <textarea
              maxLength={12000}
              rows={3}
              className="form-textarea"
              value={form.starter_prompt}
              onChange={(e) => change('starter_prompt', e.target.value)}
            />
          </Field>
          <Field label="Модель">
            <select value={form.model_id} onChange={(e) => change('model_id', e.target.value)}>
              <option value="">Сотрудник выбирает в чате</option>
              {models.data
                ?.filter((m) => m.chat_compatible && m.is_enabled && m.provider_active)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Доступ">
            <select
              value={form.department_id}
              onChange={(e) => change('department_id', e.target.value)}
            >
              <option value="">Вся компания</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <label className="mb-4 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={form.use_knowledge}
              onChange={(e) => change('use_knowledge', e.target.checked)}
            />
            Использовать базу знаний
          </label>
          <label className="mb-4 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => change('is_active', e.target.checked)}
            />
            Помощник включён
          </label>
          <ErrorBox error={error} />
          <Button
            className="w-full"
            disabled={busy || !form.name.trim() || !form.instructions.trim()}
          >
            {busy ? 'Сохраняем…' : 'Сохранить помощника'}
          </Button>
        </form>
      </Modal>
      <Modal
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title="Удалить помощника?"
        description="Существующие диалоги сохранятся и продолжат работать как обычные чаты."
      >
        <ErrorBox error={error} />
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            if (!removing) return;
            setBusy(true);
            try {
              await request('/assistants/' + removing.id, { method: 'DELETE' });
              setRemoving(null);
              cache.invalidateQueries({ queryKey: ['assistants'] });
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Удалить помощника
        </Button>
      </Modal>
    </div>
  );
}
