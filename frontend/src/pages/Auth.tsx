import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, ArrowLeft, Eye, EyeOff, Layers3, Check, Loader2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ApiError, post, request } from '../lib/api';
import { useGeography } from '../lib/geography';
import type { User } from '../types';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { SearchSelect } from '../components/ui/search-select';
import { ErrorBox, Field } from '../components/common';

export function AuthPage({
  companySlug,
  companyName,
}: {
  companySlug?: string;
  companyName?: string;
}) {
  const location = useLocation();
  const isRegister = location.pathname === '/register';
  const invite = location.pathname === '/accept-invite';
  const auth = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [completed, setCompleted] = useState(false);
  const [custom, setCustom] = useState(false);
  const [invitation] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get('token') || '',
  );
  const schema = z
    .object({
      first_name: isRegister
        ? z.string().trim().min(1, 'Введите имя').max(60)
        : z.string().optional(),
      last_name: isRegister
        ? z.string().trim().min(1, 'Введите фамилию').max(59)
        : z.string().optional(),
      email: invite ? z.string().optional() : z.string().trim().email('Введите корректный email'),
      password: z
        .string()
        .min(
          isRegister || invite ? 12 : 1,
          isRegister || invite ? 'Минимум 12 символов' : 'Введите пароль',
        )
        .max(128),
      confirm_password: isRegister ? z.string().min(1, 'Повторите пароль') : z.string().optional(),
      organization_name: isRegister
        ? z.string().trim().min(1, 'Введите название компании').max(120)
        : z.string().optional(),
      country_code: z.string(),
      region_code: z.string(),
      region_name: z.string().max(120),
      city: z.string().max(120),
      slug: z.string().max(80),
    })
    .superRefine((v, ctx) => {
      if (isRegister && v.password !== v.confirm_password)
        ctx.addIssue({
          code: 'custom',
          path: ['confirm_password'],
          message: 'Пароли не совпадают',
        });
      if (isRegister && v.country_code === 'KZ' && !v.region_code)
        ctx.addIssue({
          code: 'custom',
          path: ['region_code'],
          message: 'Выберите регион из списка',
        });
    });
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      first_name: '',
      last_name: '',
      email: '',
      password: '',
      confirm_password: '',
      organization_name: '',
      country_code: 'KZ',
      region_code: '',
      region_name: '',
      city: '',
      slug: '',
    },
  });
  const country = form.watch('country_code');
  const name = form.watch('organization_name') || '';
  const slug = form.watch('slug');
  const geo = useGeography(country);
  const [linkQuery, setLinkQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setLinkQuery(new URLSearchParams({ name, ...(custom && slug ? { slug } : {}) }).toString()),
      350,
    );
    return () => clearTimeout(timer);
  }, [name, slug, custom]);
  const preview = useQuery({
    queryKey: ['company-link', linkQuery],
    queryFn: () =>
      request<{ slug: string; url: string; available: boolean }>(
        '/organizations/link?' + linkQuery,
      ),
    enabled: isRegister && step === 2 && !!name && !!linkQuery,
    retry: false,
  });
  const linkPending =
    linkQuery !== new URLSearchParams({ name, ...(custom && slug ? { slug } : {}) }).toString() ||
    preview.isFetching;
  useEffect(() => {
    if ((!custom || !form.getValues('slug')) && preview.data?.slug)
      form.setValue('slug', preview.data.slug);
  }, [preview.data, custom, form]);
  if (auth.user && !completed)
    return <Navigate to={auth.user.role === 'admin' ? '/admin' : '/chat'} replace />;
  const submit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const body = invite
        ? { token: invitation, password: values.password }
        : isRegister
          ? {
              email: values.email,
              password: values.password,
              full_name: values.first_name + ' ' + values.last_name,
              organization_name: values.organization_name,
              slug: values.slug || null,
              country_code: values.country_code,
              region_code: values.region_code || null,
              region_name: values.region_name || null,
              city: values.city || null,
              timezone:
                values.country_code === 'KZ'
                  ? 'Asia/Qyzylorda'
                  : Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : { email: values.email, password: values.password, company_slug: companySlug };
      const data = await post<{ access_token: string; user: User }>(
        '/auth/' + (invite ? 'accept-invite' : isRegister ? 'register' : 'login'),
        body,
      );
      if (isRegister) setCompleted(true);
      auth.accept(data);
      if (!isRegister) navigate(data.user.role === 'admin' ? '/admin' : '/chat', { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.field) {
        form.setError(e.field as 'email' | 'slug', { message: e.message });
        if (e.field === 'email') setStep(1);
        if (e.field === 'slug') {
          setError(e);
          await preview.refetch();
        }
      } else setError(e);
    }
  });
  const next = async () => {
    if (await form.trigger(['first_name', 'last_name', 'email', 'password', 'confirm_password'])) {
      setStep(2);
      setError(null);
    }
  };
  return (
    <div className="auth-page">
      <header className="auth-header">
        <Link to="/login" className="brand">
          <Layers3 size={25} />
          <span>CompanyAI</span>
        </Link>
        <span className="hidden text-xs text-muted-foreground sm:block">
          Рабочее пространство вашей команды
        </span>
      </header>
      <main className="auth-main">
        <div className="auth-shell">
          <div className="auth-intro">
            <p className="section-kicker">
              {isRegister
                ? 'Для вашей компании'
                : invite
                  ? 'Добро пожаловать в команду'
                  : 'Для команд и отделов'}
            </p>
            <h1>
              {completed
                ? 'Всё готово.'
                : invite
                  ? 'Начните с пароля.'
                  : isRegister
                    ? 'Создайте рабочее пространство'
                    : 'AI для вашей команды'}
            </h1>
            <p>
              {isRegister
                ? 'Настройте доступ к моделям, добавьте документы и пригласите коллег.'
                : invite
                  ? 'Установите личный пароль. Доступ к моделям уже настроен вашим администратором.'
                  : 'Сравнивайте ответы моделей, работайте с документами и отслеживайте расходы каждого отдела.'}
            </p>
            <div className="auth-note">
              <p>Поддерживаемые интеграции</p>
              <div className="provider-names">
                {['OpenAI', 'Claude', 'Gemini', 'Ollama'].map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
            </div>
          </div>
          <section className="auth-form-panel">
            {completed ? (
              <div role="status" className="space-y-5">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Check size={23} />
                </div>
                <h2 className="text-2xl font-semibold">Компания создана</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Вы — администратор «{name}». Пригласите сотрудников, подключите модели и настройте
                  лимиты в панели управления.
                </p>
                <Button className="w-full" onClick={() => navigate('/admin', { replace: true })}>
                  Перейти в админ-панель
                  <ArrowRight size={16} />
                </Button>
              </div>
            ) : (
              <>
                {isRegister && (
                  <div className="registration-steps" aria-label={'Шаг ' + step + ' из 2'}>
                    <span className={step === 1 ? 'active' : 'complete'}>
                      {step === 2 ? <Check size={13} /> : 1}
                    </span>
                    <p>Аккаунт</p>
                    <i />
                    <span className={step === 2 ? 'active' : ''}>2</span>
                    <p>Компания</p>
                  </div>
                )}
                <h2 className="mb-2 text-2xl font-semibold tracking-tight">
                  {invite
                    ? 'Установите пароль'
                    : isRegister
                      ? step === 1
                        ? 'Создайте аккаунт'
                        : 'Расскажите о компании'
                      : companyName
                        ? 'Вход в «' + companyName + '»'
                        : 'Вход в CompanyAI'}
                </h2>
                <p className="mb-7 text-sm text-muted-foreground">
                  {invite
                    ? 'Приглашение действует 48 часов.'
                    : isRegister
                      ? step === 1
                        ? 'Несколько данных — и вы готовы начать.'
                        : 'Ссылку для сотрудников создадим автоматически.'
                      : 'Войдите с вашим рабочим email.'}
                </p>
                <form
                  onSubmit={
                    isRegister && step === 1
                      ? (e) => {
                          e.preventDefault();
                          next();
                        }
                      : submit
                  }
                >
                  {isRegister && step === 1 && (
                    <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                      <Field label="Имя" error={form.formState.errors.first_name?.message}>
                        <Input autoComplete="given-name" {...form.register('first_name')} />
                      </Field>
                      <Field label="Фамилия" error={form.formState.errors.last_name?.message}>
                        <Input autoComplete="family-name" {...form.register('last_name')} />
                      </Field>
                    </div>
                  )}
                  {(!isRegister || step === 1) && (
                    <>
                      {!invite && (
                        <Field label="Рабочий email" error={form.formState.errors.email?.message}>
                          <Input
                            type="email"
                            autoComplete="email"
                            maxLength={254}
                            {...form.register('email')}
                          />
                        </Field>
                      )}
                      <Field label="Пароль" error={form.formState.errors.password?.message}>
                        <div className="relative">
                          <Input
                            className="pr-11"
                            type={show ? 'text' : 'password'}
                            autoComplete={
                              isRegister || invite ? 'new-password' : 'current-password'
                            }
                            maxLength={128}
                            {...form.register('password')}
                          />
                          <button
                            type="button"
                            className="absolute right-3 top-3.5 text-muted-foreground"
                            aria-label={show ? 'Скрыть пароль' : 'Показать пароль'}
                            onClick={() => setShow((v) => !v)}
                          >
                            {show ? <EyeOff size={17} /> : <Eye size={17} />}
                          </button>
                        </div>
                      </Field>
                      {isRegister && (
                        <>
                          <p className="mb-4 -mt-2 text-xs text-muted-foreground">
                            Минимум 12 символов.
                          </p>
                          <Field
                            label="Подтверждение пароля"
                            error={form.formState.errors.confirm_password?.message}
                          >
                            <Input
                              type={show ? 'text' : 'password'}
                              autoComplete="new-password"
                              maxLength={128}
                              {...form.register('confirm_password')}
                            />
                          </Field>
                        </>
                      )}
                    </>
                  )}
                  {isRegister && step === 2 && (
                    <>
                      <Field
                        label="Название компании"
                        error={form.formState.errors.organization_name?.message}
                      >
                        <Input
                          autoComplete="organization"
                          maxLength={120}
                          {...form.register('organization_name')}
                        />
                      </Field>
                      <Field label="Страна">
                        <SearchSelect
                          label="Страна"
                          value={country}
                          onChange={(v) => {
                            form.setValue('country_code', v);
                            form.setValue('region_code', '');
                            form.setValue('region_name', '');
                          }}
                          options={geo.countries}
                        />
                      </Field>
                      {country === 'KZ' ? (
                        <Field
                          label="Область или город"
                          error={form.formState.errors.region_code?.message}
                        >
                          <SearchSelect
                            label="Область или город"
                            value={form.watch('region_code')}
                            onChange={(v) =>
                              form.setValue('region_code', v, { shouldValidate: true })
                            }
                            options={geo.regions}
                          />
                        </Field>
                      ) : (
                        <Field label="Регион (необязательно)">
                          <Input maxLength={120} {...form.register('region_name')} />
                          <p className="mt-2 text-xs font-normal text-muted-foreground">
                            Для этой страны справочник регионов пока недоступен.
                          </p>
                        </Field>
                      )}
                      <Field label="Город (необязательно)">
                        <Input maxLength={120} {...form.register('city')} />
                      </Field>
                      <div className="company-link mb-5">
                        <p className="mb-2 text-xs font-medium">Ссылка вашей компании</p>
                        <p className="break-all text-sm text-primary">
                          {linkPending
                            ? 'Создаём ссылку…'
                            : preview.data?.url || 'Введите название компании'}
                        </p>
                        {!linkPending && preview.data && !preview.data.available && (
                          <p className="mt-2 text-xs text-red-600">
                            Эта ссылка уже занята. Измените короткое имя.
                          </p>
                        )}
                      </div>
                      <details className="mb-5">
                        <summary className="cursor-pointer text-xs text-muted-foreground">
                          Настроить ссылку вручную
                        </summary>
                        <label className="my-3 flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={custom}
                            onChange={(e) => setCustom(e.target.checked)}
                          />
                          Задать короткое имя
                        </label>
                        {custom && (
                          <Field
                            label="Короткое имя компании"
                            error={form.formState.errors.slug?.message}
                          >
                            <Input maxLength={80} {...form.register('slug')} />
                            <p className="mt-2 text-xs text-muted-foreground">
                              Латиница, цифры и дефисы · от 3 до 80 символов.
                            </p>
                          </Field>
                        )}
                      </details>
                    </>
                  )}
                  <ErrorBox
                    error={error || (isRegister && step === 2 && (preview.error || geo.error))}
                  />
                  <div className="mt-6 flex gap-3">
                    {isRegister && step === 2 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setStep(1);
                          setError(null);
                        }}
                      >
                        <ArrowLeft size={16} />
                        Назад
                      </Button>
                    )}
                    <Button
                      className="flex-1"
                      disabled={
                        form.formState.isSubmitting ||
                        (invite && !invitation) ||
                        (isRegister && step === 2 && (!preview.data?.available || linkPending))
                      }
                    >
                      {form.formState.isSubmitting ? (
                        <>
                          <Loader2 className="animate-spin" size={16} />
                          {isRegister ? 'Создаём…' : 'Входим…'}
                        </>
                      ) : isRegister ? (
                        step === 1 ? (
                          <>
                            Продолжить
                            <ArrowRight size={16} />
                          </>
                        ) : (
                          'Создать компанию'
                        )
                      ) : invite ? (
                        'Присоединиться'
                      ) : (
                        'Войти'
                      )}
                    </Button>
                  </div>
                </form>
                {!isRegister && !invite && (
                  <Link
                    to="/forgot-password"
                    className="mt-4 block text-center text-xs text-primary"
                  >
                    Забыли пароль?
                  </Link>
                )}
                {!invite && (
                  <p className="mt-6 text-center text-sm text-muted-foreground">
                    {isRegister ? 'Уже есть аккаунт?' : 'Впервые здесь?'}{' '}
                    <Link
                      className="font-medium text-primary"
                      to={isRegister ? '/login' : '/register'}
                    >
                      {isRegister ? 'Войти' : 'Создать компанию'}
                    </Link>
                  </p>
                )}
                {invite && !invitation && (
                  <ErrorBox error="В ссылке нет токена приглашения. Получите новую ссылку у администратора." />
                )}
              </>
            )}
          </section>
        </div>
      </main>
      <footer className="auth-footer">CompanyAI · AI для вашей команды</footer>
    </div>
  );
}
