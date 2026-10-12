import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { patch, request } from '../lib/api';
import { date, number } from '../lib/utils';
import type { Organization, Quota, User } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { ErrorBox, Field, PageTitle, Success } from '../components/common';
import { PersonalUsage } from './Analytics';
export function Settings() {
  const auth = useAuth();
  const cache = useQueryClient();
  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () =>
      request<{ id: string; created_at: string; expires_at: string; current: boolean }[]>(
        '/auth/sessions',
      ),
  });
  const [name, setName] = useState(auth.user?.full_name || '');
  const [password, setPassword] = useState('');
  const [current, setCurrent] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'system');
  const quota = useQuery({ queryKey: ['quota'], queryFn: () => request<Quota>('/quotas/me') });
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => request<Organization>('/organizations/me'),
  });
  const applyTheme = (value: string) => {
    setTheme(value);
    localStorage.setItem('theme', value);
    document.documentElement.classList.toggle(
      'dark',
      value === 'dark' ||
        (value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches),
    );
  };
  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setSuccess('');
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-5xl">
      <PageTitle
        eyebrow="Личное пространство"
        title="Настройки аккаунта"
        description="Данные аккаунта, оформление и ваше использование AI."
      />
      <ErrorBox error={error || quota.error || org.error} />
      {success && <Success>{success}</Success>}
      <div className="mb-6 grid gap-5 md:grid-cols-2">
        <section className="section-surface">
          <h2 className="mb-5 font-semibold">Профиль</h2>
          <Field label="Имя">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Email">
            <Input value={auth.user?.email} readOnly />
          </Field>
          <Button
            disabled={busy || !name.trim()}
            onClick={() =>
              action(async () => {
                auth.update(await patch<User>('/auth/me', { full_name: name }));
                setSuccess('Профиль обновлён');
              })
            }
          >
            Сохранить профиль
          </Button>
          <div className="mt-6 border-t border-border pt-5">
            <Field label="Оформление">
              <select value={theme} onChange={(e) => applyTheme(e.target.value)}>
                <option value="system">Как в системе</option>
                <option value="light">Светлая тема</option>
                <option value="dark">Тёмная тема</option>
              </select>
            </Field>
          </div>
        </section>
        <section className="section-surface">
          <h2 className="mb-5 font-semibold">Ваша месячная квота</h2>
          {quota.data && (
            <>
              <p className="text-4xl font-semibold tracking-tight">
                {number(quota.data.remaining_tokens)}
              </p>
              <p className="mb-5 mt-2 text-sm text-muted-foreground">
                токенов доступно из {number(quota.data.monthly_token_limit)}
              </p>
              <div className="mb-5 h-2 rounded-full bg-muted">
                <div
                  className="h-2 rounded-full bg-primary"
                  style={{
                    width:
                      Math.min(
                        100,
                        ((quota.data.used_tokens + quota.data.reserved_tokens) /
                          (quota.data.monthly_token_limit || 1)) *
                          100,
                      ) + '%',
                  }}
                />
              </div>
              <p className="text-xs leading-6 text-muted-foreground">
                Использовано {number(quota.data.used_tokens)}
                <br />В резерве {number(quota.data.reserved_tokens)}
                <br />
                Новый период: {date(quota.data.period_end)}
                <br />
                Часовой пояс: {quota.data.timezone}
              </p>
            </>
          )}
          {auth.user?.role === 'admin' && (
            <Link to="/admin/company" className="mt-6 inline-block text-sm text-primary">
              Настройки компании →
            </Link>
          )}
        </section>
        <section className="section-surface md:col-span-2">
          <h2 className="mb-5 font-semibold">Смена пароля</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Текущий пароль">
              <Input
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </Field>
            <Field label="Новый пароль · минимум 12 символов">
              <Input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </div>
          <Button
            disabled={busy || password.length < 12 || !current}
            variant="outline"
            onClick={() =>
              action(async () => {
                await request('/auth/password', {
                  method: 'PUT',
                  body: JSON.stringify({ current_password: current, password }),
                });
                window.location.assign('/login');
              })
            }
          >
            Изменить пароль и завершить сессии
          </Button>
        </section>
      </div>
      <section className="settings-section">
        <div>
          <h2>Активные сессии</h2>
          <p>Завершите сеанс на другом устройстве, чтобы отозвать доступ.</p>
        </div>
        <div>
          <ErrorBox error={sessions.error} />
          {sessions.data?.map((s) => (
            <div
              key={s.id}
              className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-3"
            >
              <div>
                <p className="text-xs font-medium">
                  {s.current ? 'Текущая сессия' : 'Другая сессия'}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Создана {date(s.created_at)} · до {date(s.expires_at)}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    await request('/auth/sessions/' + s.id, { method: 'DELETE' });
                    if (s.current) window.location.assign('/login');
                    else cache.invalidateQueries({ queryKey: ['sessions'] });
                  })
                }
              >
                Завершить
              </Button>
            </div>
          ))}
        </div>
      </section>
      <PersonalUsage />
    </div>
  );
}
