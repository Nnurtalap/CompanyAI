import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MessageSquare,
  Pencil,
  Trash2,
  Plus,
  Star,
  Pin,
  FolderInput,
  Download,
} from 'lucide-react';
import { patch, post, request } from '../lib/api';
import { exportChat } from '../lib/export';
import type { Chat, Folder } from '../types';
import { date } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { Empty, ErrorBox, Loading, PageTitle, Field } from '../components/common';
export function History() {
  const [search, setSearch] = useState(''),
    [folder, setFolder] = useState(''),
    [favorite, setFavorite] = useState(false),
    [editing, setEditing] = useState<Chat | null>(null),
    [title, setTitle] = useState(''),
    [removing, setRemoving] = useState<Chat | null>(null),
    [moving, setMoving] = useState<Chat | null>(null),
    [targetFolder, setTargetFolder] = useState('');
  const [folderOpen, setFolderOpen] = useState(false),
    [folderEdit, setFolderEdit] = useState<Folder | null>(null),
    [folderName, setFolderName] = useState(''),
    [folderRemove, setFolderRemove] = useState<Folder | null>(null);
  const [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false),
    cache = useQueryClient();
  const folders = useQuery({ queryKey: ['folders'], queryFn: () => request<Folder[]>('/folders') });
  const chats = useInfiniteQuery({
    queryKey: ['chats', 'history', search, folder, favorite],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      request<Chat[]>(
        '/chats?' +
          new URLSearchParams({
            search,
            page_size: '30',
            page: String(pageParam),
            ...(folder ? { folder_id: folder } : {}),
            ...(favorite ? { favorite: 'true' } : {}),
          }),
      ),
    getNextPageParam: (last, all) => (last.length === 30 ? all.length + 1 : undefined),
  });
  const items = chats.data?.pages.flat() || [],
    refresh = () => {
      cache.invalidateQueries({ queryKey: ['chats'] });
      cache.invalidateQueries({ queryKey: ['folders'] });
    };
  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const openFolder = (f: Folder | null = null) => {
    setFolderEdit(f);
    setFolderName(f?.name || '');
    setError(null);
    setFolderOpen(true);
  };
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle
        eyebrow="Рабочее пространство"
        title="История чатов"
        description="Ваши диалоги, папки и избранное. Поиск находит текст внутри сообщений."
        action={
          <Button asChild>
            <Link to="/chat">
              <Plus size={16} />
              Новый диалог
            </Link>
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Input
          className="min-w-48 flex-1"
          placeholder="Поиск по названию и сообщениям"
          aria-label="Поиск диалогов"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="w-auto min-w-40"
          aria-label="Папка диалогов"
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
        >
          <option value="">Все папки</option>
          {folders.data?.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <Button
          variant={favorite ? 'default' : 'outline'}
          aria-pressed={favorite}
          onClick={() => setFavorite((v) => !v)}
        >
          <Star size={15} />
          Избранное
        </Button>
        <Button variant="outline" onClick={() => openFolder()}>
          <Plus size={15} />
          Папка
        </Button>
      </div>
      {!!folders.data?.length && (
        <div className="mb-6 flex flex-wrap gap-2">
          {folders.data.map((f) => (
            <div className="flex items-center rounded-lg bg-muted px-2 py-1" key={f.id}>
              <button className="text-xs" onClick={() => setFolder(f.id)}>
                {f.name}
              </button>
              <Button
                size="icon"
                variant="ghost"
                className="ml-1 h-6 w-6"
                aria-label={'Переименовать папку ' + f.name}
                onClick={() => openFolder(f)}
              >
                <Pencil size={11} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={'Удалить папку ' + f.name}
                onClick={() => {
                  setError(null);
                  setFolderRemove(f);
                }}
              >
                <Trash2 size={11} />
              </Button>
            </div>
          ))}
        </div>
      )}
      <ErrorBox error={error || chats.error || folders.error} />
      {chats.isPending ? (
        <Loading />
      ) : items.length ? (
        <div className="history-list">
          {items.map((c) => (
            <div key={c.id} className="history-row">
              <MessageSquare size={19} className="shrink-0 text-primary" />
              <Link to={'/chat/' + c.id} className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {c.is_pinned && <Pin size={12} className="mr-1 inline" />}
                  {c.title}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {date(c.updated_at)}
                  {c.folder_id
                    ? ' · ' + (folders.data?.find((f) => f.id === c.folder_id)?.name || 'Папка')
                    : ''}
                </p>
              </Link>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={(c.is_favorite ? 'Убрать из избранного ' : 'В избранное ') + c.title}
                  onClick={() =>
                    action(async () => {
                      await patch('/chats/' + c.id, { is_favorite: !c.is_favorite });
                    })
                  }
                >
                  <Star
                    size={15}
                    className={c.is_favorite ? 'text-primary' : ''}
                    fill={c.is_favorite ? 'currentColor' : 'none'}
                  />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={(c.is_pinned ? 'Открепить ' : 'Закрепить ') + c.title}
                  onClick={() =>
                    action(async () => {
                      await patch('/chats/' + c.id, { is_pinned: !c.is_pinned });
                    })
                  }
                >
                  <Pin size={15} className={c.is_pinned ? 'text-primary' : ''} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={'Переместить ' + c.title}
                  onClick={() => {
                    setMoving(c);
                    setTargetFolder(c.folder_id || '');
                  }}
                >
                  <FolderInput size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={'Экспорт ' + c.title}
                  onClick={() =>
                    action(async () => {
                      exportChat(await request<Chat>('/chats/' + c.id), 'markdown');
                    })
                  }
                >
                  <Download size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={'Переименовать ' + c.title}
                  onClick={() => {
                    setEditing(c);
                    setTitle(c.title);
                  }}
                >
                  <Pencil size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={'Удалить ' + c.title}
                  onClick={() => setRemoving(c)}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title="Диалоги не найдены"
          description="Создайте чат или измените поиск и фильтры."
        />
      )}
      {chats.hasNextPage && (
        <Button
          className="mt-5"
          variant="outline"
          disabled={chats.isFetchingNextPage}
          onClick={() => chats.fetchNextPage()}
        >
          Показать ещё
        </Button>
      )}
      <Modal open={!!editing} onOpenChange={() => setEditing(null)} title="Название диалога">
        <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        <ErrorBox error={error} />
        <Button
          className="mt-5"
          disabled={busy || !title.trim()}
          onClick={() =>
            action(async () => {
              await patch('/chats/' + editing?.id, { title });
              setEditing(null);
            })
          }
        >
          Сохранить
        </Button>
      </Modal>
      <Modal
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title="Удалить диалог?"
        description="Переписка и вложения будут удалены. Данные расхода сохранятся."
      >
        <ErrorBox error={error} />
        <Button
          variant="destructive"
          disabled={busy}
          onClick={() =>
            action(async () => {
              await request('/chats/' + removing?.id, { method: 'DELETE' });
              setRemoving(null);
            })
          }
        >
          Удалить
        </Button>
      </Modal>
      <Modal open={!!moving} onOpenChange={() => setMoving(null)} title="Переместить диалог">
        <Field label="Папка">
          <select value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)}>
            <option value="">Без папки</option>
            {folders.data?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
        <ErrorBox error={error} />
        <Button
          disabled={busy}
          onClick={() =>
            action(async () => {
              await patch('/chats/' + moving?.id, { folder_id: targetFolder || null });
              setMoving(null);
            })
          }
        >
          Переместить
        </Button>
      </Modal>
      <Modal
        open={folderOpen}
        onOpenChange={setFolderOpen}
        title={folderEdit ? 'Переименовать папку' : 'Новая папка'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            action(async () => {
              if (folderEdit) await patch('/folders/' + folderEdit.id, { name: folderName });
              else await post('/folders', { name: folderName });
              setFolderOpen(false);
            });
          }}
        >
          <Field label="Название папки">
            <Input
              required
              maxLength={80}
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
            />
          </Field>
          <ErrorBox error={error} />
          <Button disabled={busy || !folderName.trim()}>Сохранить папку</Button>
        </form>
      </Modal>
      <Modal
        open={!!folderRemove}
        onOpenChange={() => setFolderRemove(null)}
        title="Удалить папку?"
        description="Диалоги сохранятся и будут доступны в общем списке."
      >
        <ErrorBox error={error} />
        <Button
          disabled={busy}
          variant="destructive"
          onClick={() =>
            action(async () => {
              await request('/folders/' + folderRemove?.id, { method: 'DELETE' });
              if (folder === folderRemove?.id) setFolder('');
              setFolderRemove(null);
            })
          }
        >
          Удалить папку
        </Button>
      </Modal>
    </div>
  );
}
