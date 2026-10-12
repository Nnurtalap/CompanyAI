import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { KeyRound, Layers3, ArrowLeft } from 'lucide-react';
import { post } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { ErrorBox, Field, Success } from '../components/common';
export function Recovery() {
  const location = useLocation(),
    reset = location.pathname === '/reset-password';
  const [token] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get('token') || '',
  );
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [success, setSuccess] = useState('');
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  return (
    <div className="auth-page">
      <header className="auth-header">
        <Link to="/login" className="brand">
          <Layers3 size={25} />
          CompanyAI
        </Link>
        <Link to="/login" className="text-xs text-muted-foreground">
          Вернуться ко входу
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <span className="resource-icon tone-violet mb-6">
            <KeyRound size={24} />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight">
            {reset ? 'Новый пароль' : 'Восстановление доступа'}
          </h1>
          <p className="mb-7 mt-3 text-sm leading-6 text-muted-foreground">
            {reset
              ? 'Задайте новый пароль. После восстановления активные сессии будут завершены.'
              : 'Отправим ссылку на email вашего аккаунта. Она действует 30 минут.'}
          </p>
          <ErrorBox error={error} />
          {success ? (
            <>
              <Success>{success}</Success>
              <Button asChild className="mt-4 w-full">
                <Link to="/login">Перейти ко входу</Link>
              </Button>
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  if (reset) {
                    if (password !== confirm) throw new Error('Пароли не совпадают');
                    if (!token) throw new Error('Откройте ссылку из письма');
                    await post('/auth/reset-password', { token, password });
                    setSuccess('Пароль изменён. Войдите с новым паролем.');
                  } else {
                    const result = await post<{ message: string }>('/auth/forgot-password', {
                      email,
                    });
                    setSuccess(result.message);
                  }
                } catch (e) {
                  setError(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {reset ? (
                <>
                  <Field label="Новый пароль · минимум 12 символов">
                    <Input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={12}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </Field>
                  <Field label="Повторите пароль">
                    <Input
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={12}
                      maxLength={128}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                    />
                  </Field>
                </>
              ) : (
                <Field label="Email">
                  <Input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
              )}
              <Button className="w-full" disabled={busy}>
                {busy ? 'Подождите…' : reset ? 'Сохранить пароль' : 'Отправить ссылку'}
              </Button>
            </form>
          )}
          <Link to="/login" className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <ArrowLeft size={14} />
            Назад ко входу
          </Link>
        </div>
      </main>
    </div>
  );
}
