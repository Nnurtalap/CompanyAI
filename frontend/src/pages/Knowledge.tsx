import { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, FileText, Plus, RefreshCw, Trash2, Search } from 'lucide-react';
import { request } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date } from '../lib/utils';
import type { Department, WorkspaceDocument, Source } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/dialog';
import { Empty, ErrorBox, Field, Loading, PageTitle, Success } from '../components/common';
export function SourcePreview({ source, onClose }: { source: Source | null; onClose: () => void }) {
  return (
    <Modal
      open={!!source}
      onOpenChange={onClose}
      title={source?.name || 'Источник'}
      description={source ? source.locator + ' · версия ' + source.version : ''}
    >
      <p className="whitespace-pre-wrap text-sm leading-7">{source?.excerpt}</p>
      <p className="mt-4 text-xs text-muted-foreground">
        Фрагмент, использованный при подготовке этого ответа.
      </p>
    </Modal>
  );
}
function DocumentPreview({ item, close }: { item: WorkspaceDocument; close: () => void }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['document', item.id, item.version, page],
    queryFn: () => request<WorkspaceDocument>('/documents/' + item.id + '?page=' + page),
  });
  return (
    <Modal
      open
      onOpenChange={close}
      title={item.name}
      description={'Извлечённый текст · версия ' + item.version}
    >
      <ErrorBox error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : (
        <div className="max-h-96 space-y-4 overflow-auto">
          {query.data?.chunks?.map((c, i) => (
            <div key={i}>
              <p className="mb-1 text-xs font-medium text-primary">{c.locator}</p>
              <p className="whitespace-pre-wrap text-xs leading-6">{c.content}</p>
            </div>
          ))}
        </div>
      )}
      <div className="mt-5 flex justify-between gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page === 1}
          onClick={() => setPage((p) => p - 1)}
        >
          Назад
        </Button>
        <span className="text-xs text-muted-foreground">Страница {page}</span>
        <Button
          variant="outline"
          size="sm"
          disabled={page * 100 >= (query.data?.total_chunks || 0)}
          onClick={() => setPage((p) => p + 1)}
        >
          Далее
        </Button>
      </div>
    </Modal>
  );
}
export function Knowledge() {
  const { user } = useAuth(),
    admin = user?.role === 'admin',
    cache = useQueryClient();
  const [search, setSearch] = useState(''),
    [upload, setUpload] = useState(false),
    [replacing, setReplacing] = useState<WorkspaceDocument | null>(null),
    [preview, setPreview] = useState<WorkspaceDocument | null>(null),
    [removing, setRemoving] = useState<WorkspaceDocument | null>(null);
  const [file, setFile] = useState<File | null>(null),
    [department, setDepartment] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [success, setSuccess] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['knowledge', search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      request<WorkspaceDocument[]>(
        '/documents?kind=knowledge&search=' + encodeURIComponent(search) + '&page=' + pageParam,
      ),
    getNextPageParam: (last, all) => (last.length === 50 ? all.length + 1 : undefined),
  });
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: () => request<Department[]>('/departments'),
  });
  const openUpload = (doc: WorkspaceDocument | null = null) => {
    setReplacing(doc);
    setDepartment(doc?.department_id || '');
    setFile(null);
    setError(null);
    setUpload(true);
  };
  const save = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('kind', 'knowledge');
      if (department) form.append('department_id', department);
      await request('/documents' + (replacing ? '/' + replacing.id : ''), {
        method: replacing ? 'PUT' : 'POST',
        body: form,
      });
      setUpload(false);
      setSuccess(replacing ? 'Версия документа обновлена' : 'Документ добавлен в базу знаний');
      cache.invalidateQueries({ queryKey: ['knowledge'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle
        eyebrow="Знания команды"
        title="База знаний"
        description="Инструкции, регламенты и ответы с опорой на документы."
        action={
          admin ? (
            <Button onClick={() => openUpload()}>
              <Plus size={16} />
              Добавить документ
            </Button>
          ) : undefined
        }
      />
      <div className="feature-banner tone-teal">
        <BookOpen size={25} />
        <div>
          <p className="font-medium text-sm">Один источник знаний для команды</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            Включите «Базу знаний» в чате или помощнике. Ответ будет сопровождаться найденными
            источниками. Документы отдела доступны его сотрудникам и администраторам.
          </p>
        </div>
      </div>
      <div className="relative mb-6 max-w-md">
        <Search size={16} className="absolute left-3 top-3.5 text-muted-foreground" />
        <Input
          aria-label="Поиск документов"
          className="pl-9"
          placeholder="Найти документ по названию"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <ErrorBox error={!upload && (error || query.error || departments.error)} />
      {success && <Success>{success}</Success>}
      {query.isPending ? (
        <Loading />
      ) : query.data?.pages.flat().length ? (
        <div className="resource-list">
          {query.data.pages.flat().map((d) => (
            <div key={d.id} className="resource-row">
              <span className="resource-icon tone-teal">
                <FileText size={20} />
              </span>
              <button className="min-w-0 flex-1 text-left" onClick={() => setPreview(d)}>
                <p className="break-words text-sm font-medium">{d.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  v{d.version} · {Math.ceil(d.size / 1024)} КБ ·{' '}
                  {d.department_id
                    ? departments.data?.find((x) => x.id === d.department_id)?.name || 'Отдел'
                    : 'Вся компания'}{' '}
                  · {date(d.updated_at)}
                </p>
              </button>
              {admin && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={'Обновить ' + d.name}
                    onClick={() => openUpload(d)}
                  >
                    <RefreshCw size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={'Удалить ' + d.name}
                    onClick={() => setRemoving(d)}
                  >
                    <Trash2 size={16} />
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title="Здесь будут знания вашей команды"
          description={
            admin
              ? 'Загрузите первый документ и задайте вопрос в чате.'
              : 'Администратор может добавить документы для вас и вашего отдела.'
          }
        />
      )}
      {query.hasNextPage && (
        <Button
          className="mt-4"
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          Показать ещё
        </Button>
      )}
      <Modal
        open={upload}
        onOpenChange={(v) => {
          if (!busy) setUpload(v);
        }}
        title={replacing ? 'Обновить документ' : 'Добавить в базу знаний'}
        description="PDF, DOCX, XLSX, TXT, MD, CSV · до 10 МБ и 200 000 символов. Сканы требуют OCR."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Файл">
            <Input
              type="file"
              accept=".pdf,.docx,.xlsx,.txt,.md,.csv"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </Field>
          <Field label="Кому доступен документ">
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">Вся компания</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <ErrorBox error={error} />
          <Button className="w-full" disabled={!file || busy}>
            {busy ? 'Обрабатываем…' : replacing ? 'Обновить версию' : 'Загрузить документ'}
          </Button>
        </form>
      </Modal>
      {preview && (
        <DocumentPreview key={preview.id} item={preview} close={() => setPreview(null)} />
      )}
      <Modal
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title="Удалить документ?"
        description="Он перестанет участвовать в новых ответах. Источники предыдущих ответов останутся в личных чатах."
      >
        <ErrorBox error={error} />
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            if (!removing) return;
            setBusy(true);
            try {
              await request('/documents/' + removing.id, { method: 'DELETE' });
              setRemoving(null);
              cache.invalidateQueries({ queryKey: ['knowledge'] });
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Удалить документ
        </Button>
      </Modal>
    </div>
  );
}
