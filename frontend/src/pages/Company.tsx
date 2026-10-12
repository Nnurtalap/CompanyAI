import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Check, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { patch, request } from '../lib/api';
import { useGeography } from '../lib/geography';
import type { Organization } from '../types';
import { AuthPage } from './Auth';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { SearchSelect } from '../components/ui/search-select';
import { ErrorBox, Field, Loading, PageTitle, Success } from '../components/common';

export function CompanyAccess() {
  const { slug } = useParams();
  const auth = useAuth();
  const company = useQuery({
    queryKey: ['public-company', slug],
    queryFn: () => request<{ name: string; slug: string }>('/organizations/public/' + slug),
    retry: false,
  });
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => request<Organization>('/organizations/me'),
    enabled: !!auth.user,
  });
  if (company.isPending || auth.loading || (auth.user && org.isPending)) return <Loading />;
  if (!company.data)
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorBox error={company.error} />
        <Button asChild variant="outline">
          <Link to="/login">Вернуться ко входу</Link>
        </Button>
      </div>
    );
  if (auth.user && org.data?.slug === slug)
    return <Navigate to={auth.user.role === 'admin' ? '/admin' : '/chat'} replace />;
  if (auth.user)
    return (
      <div className="mx-auto max-w-md space-y-5 p-8">
        <h1 className="text-2xl font-semibold">{company.data.name}</h1>
        <p className="text-sm text-muted-foreground">
          Вы вошли в другую компанию. Для доступа используйте аккаунт сотрудника этой компании.
        </p>
        <Button onClick={() => auth.logout()}>Выйти и сменить аккаунт</Button>
        <Button asChild variant="outline">
          <Link to="/">Моя компания</Link>
        </Button>
      </div>
    );
  return <AuthPage companySlug={slug} companyName={company.data.name} />;
}
export function CompanySettings() {
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => request<Organization>('/organizations/me'),
  });
  if (org.isPending) return <Loading />;
  if (!org.data) return <ErrorBox error={org.error} />;
  return <CompanyEditor key={org.data.id} organization={org.data} />;
}
function CompanyEditor({ organization: org }: { organization: Organization }) {
  const cache = useQueryClient();
  const [name, setName] = useState(org.name);
  const [country, setCountry] = useState(org.country_code || 'KZ');
  const [region, setRegion] = useState(org.region_code || '');
  const [regionName, setRegionName] = useState(org.region_name || '');
  const [city, setCity] = useState(org.city || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState(false);
  const [copied, setCopied] = useState(false);
  const geo = useGeography(country);
  const url = window.location.origin + '/company/' + org.slug;
  const save = async () => {
    setBusy(true);
    setError(null);
    setSuccess(false);
    try {
      await patch('/organizations/me', {
        name,
        country_code: country,
        region_code: country === 'KZ' ? region : null,
        region_name: country === 'KZ' ? null : regionName || null,
        city: city || null,
      });
      await cache.invalidateQueries({ queryKey: ['organization'] });
      setSuccess(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-4xl">
      <PageTitle
        eyebrow="Управление компанией"
        title="Настройки компании"
        description="Данные организации и ссылка для вашей команды."
      />
      <div className="settings-section">
        <div>
          <h2>Компания</h2>
          <p>Эти данные относятся ко всему рабочему пространству.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="Название компании">
            <Input
              value={name}
              required
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Страна">
            <SearchSelect
              label="Страна"
              value={country}
              onChange={(v) => {
                setCountry(v);
                setRegion('');
                setRegionName('');
              }}
              options={geo.countries}
            />
          </Field>
          {country === 'KZ' ? (
            <Field label="Область или город">
              <SearchSelect
                label="Область или город"
                value={region}
                onChange={setRegion}
                options={geo.regions}
              />
            </Field>
          ) : (
            <Field label="Регион (необязательно)">
              <Input value={regionName} onChange={(e) => setRegionName(e.target.value)} />
              <span className="mt-2 block text-xs font-normal text-muted-foreground">
                Справочник для этой страны пока недоступен.
              </span>
            </Field>
          )}
          <Field label="Город (необязательно)">
            <Input value={city} maxLength={120} onChange={(e) => setCity(e.target.value)} />
          </Field>
          <ErrorBox error={error || geo.error} />
          {success && <Success>Данные компании сохранены</Success>}
          <Button disabled={busy || !name.trim() || (country === 'KZ' && !region)}>
            {busy ? 'Сохраняем…' : 'Сохранить изменения'}
          </Button>
        </form>
      </div>
      <div className="settings-section">
        <div>
          <h2>Ссылка вашей компании</h2>
          <p>По ней сотрудники могут открыть страницу входа в вашу компанию.</p>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <Input readOnly value={url} aria-label="Ссылка вашей компании" />
            <Button
              variant="outline"
              size="icon"
              aria-label="Копировать ссылку компании"
              onClick={() =>
                navigator.clipboard
                  .writeText(url)
                  .then(() => setCopied(true))
                  .catch(setError)
              }
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </Button>
          </div>
          <Button asChild variant="ghost" size="sm" className="mt-3">
            <Link to={'/company/' + org.slug} target="_blank">
              Открыть ссылку
              <ArrowUpRight size={14} />
            </Link>
          </Button>
        </div>
      </div>
      <div className="settings-section">
        <div>
          <h2>Период квот</h2>
          <p>Токенные лимиты обновляются каждый календарный месяц.</p>
        </div>
        <div>
          <p className="text-sm font-medium">{org.timezone}</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Часовой пояс выбран при регистрации. Его изменение отключено, чтобы сохранить
            корректность текущих квот.
          </p>
        </div>
      </div>
    </div>
  );
}
