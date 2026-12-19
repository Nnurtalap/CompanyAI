import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Layers3,
  Columns2,
  FileChartColumn,
  LayoutDashboard,
  Users,
  Plug,
  Cpu,
  BarChart3,
  MessageSquare,
  Settings,
  LogOut,
  Menu,
  X,
  Gauge,
  Building2,
  History,
  BookOpen,
  Sparkles,
  UsersRound,
  Wallet,
  Bell,
  ScrollText,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { request } from '../lib/api';
import type { Organization, Notice } from '../types';
import { Button } from './ui/button';
import { ErrorBox } from './common';

const adminLinks = [
  { to: '/admin', label: 'Обзор', icon: LayoutDashboard, end: true },
  { to: '/admin/employees', label: 'Сотрудники', icon: Users },
  { to: '/admin/teams', label: 'Отделы', icon: UsersRound },
  { to: '/admin/models', label: 'AI-модели', icon: Cpu },
  { to: '/admin/providers', label: 'API-подключения', icon: Plug },
  { to: '/admin/limits', label: 'Лимиты', icon: Gauge },
  { to: '/admin/budgets', label: 'Бюджеты', icon: Wallet },
  { to: '/admin/audit', label: 'Журнал изменений', icon: ScrollText },
  { to: '/admin/analytics', label: 'Аналитика', icon: BarChart3 },
  { to: '/admin/report', label: 'Отчёт по моделям', icon: FileChartColumn },
  { to: '/admin/company', label: 'Настройки компании', icon: Building2 },
];
export function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const location = useLocation();
  useEffect(() => {
    const media = matchMedia('(min-width:1024px)');
    const close = () => {
      if (media.matches) setOpen(false);
    };
    media.addEventListener('change', close);
    return () => media.removeEventListener('change', close);
  }, []);
  const org = useQuery({
    queryKey: ['organization'],
    queryFn: () => request<Organization>('/organizations/me'),
  });
  const notices = useQuery({
    queryKey: ['notifications', 1],
    queryFn: () => request<{ items: Notice[]; unread: number }>('/notifications?page=1'),
    refetchInterval: 30000,
  });
  const isChat = location.pathname.startsWith('/chat');
  const title =
    adminLinks.find((l) =>
      l.end ? location.pathname === l.to : location.pathname.startsWith(l.to),
    )?.label ||
    (isChat
      ? 'AI-чат'
      : {
          '/compare': 'Сравнение моделей',
          '/history': 'История чатов',
          '/assistants': 'Помощники',
          '/knowledge': 'База знаний',
          '/notifications': 'Уведомления',
        }[location.pathname] || 'Настройки аккаунта');
  const nav = (to: string, label: string, Icon: typeof MessageSquare, end = false) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      onClick={() => setOpen(false)}
      className={({ isActive }) => 'nav-item ' + (isActive ? 'is-active' : '')}
    >
      <Icon size={18} strokeWidth={1.8} />
      <span>{label}</span>
    </NavLink>
  );
  const content = (
    <>
      <Link
        to={user?.role === 'admin' ? '/admin' : '/chat'}
        className="brand sidebar-brand"
        onClick={() => setOpen(false)}
      >
        <Layers3 size={25} />
        <span>CompanyAI</span>
      </Link>
      <nav className="sidebar-navigation" aria-label="Основная навигация">
        <p className="nav-section">Рабочее пространство</p>
        {nav('/chat', 'AI-чат', MessageSquare)}
        {nav('/compare', 'Сравнить модели', Columns2)}
        {nav('/history', 'История чатов', History)}
        {nav('/assistants', 'Помощники', Sparkles)}
        {nav('/knowledge', 'База знаний', BookOpen)}
        {user?.role === 'admin' && (
          <>
            <p className="nav-section mt-7">Управление компанией</p>
            {adminLinks.map((l) => nav(l.to, l.label, l.icon, l.end || false))}
          </>
        )}
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-company">
          <span className="company-monogram">{org.data?.name.slice(0, 1) || 'C'}</span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{org.data?.name || 'Компания'}</p>
            <p className="text-[11px] text-muted-foreground">
              {user?.role === 'admin' ? 'Администратор' : 'Сотрудник'}
            </p>
          </div>
        </div>
        {nav('/settings', 'Настройки аккаунта', Settings)}
        <div className="sidebar-profile">
          <span className="user-avatar">{user?.full_name.slice(0, 2).toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">{user?.full_name}</p>
            <p className="truncate text-[11px] text-muted-foreground">{user?.email}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Выйти"
            onClick={() => logout().catch(setError)}
          >
            <LogOut size={16} />
          </Button>
        </div>
        <ErrorBox error={error} />
      </div>
    </>
  );
  return (
    <div className="app-shell">
      <aside className="app-sidebar hidden lg:flex">{content}</aside>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35 lg:hidden" />
          <Dialog.Content className="mobile-sidebar lg:hidden">
            <Dialog.Title className="sr-only">Навигация</Dialog.Title>
            <Dialog.Description className="sr-only">
              Разделы рабочего пространства и управления компанией
            </Dialog.Description>
            <Dialog.Close
              className="absolute right-3 top-5 rounded-md p-2"
              aria-label="Закрыть меню"
            >
              <X size={18} />
            </Dialog.Close>
            {content}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="app-toolbar">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setOpen(true)}
              aria-label="Открыть меню"
            >
              <Menu size={19} />
            </Button>
            <span className="truncate text-sm font-medium">{title}</span>
            {user?.role === 'admin' && isChat && (
              <NavLink to="/admin" className="toolbar-admin">
                <LayoutDashboard size={14} />
                Админ-панель
              </NavLink>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:block">{org.data?.name}</span>
            <Link
              to="/notifications"
              className="notification-button"
              aria-label={
                'Уведомления' +
                (notices.data?.unread ? ': ' + notices.data.unread + ' непрочитанных' : '')
              }
            >
              <Bell size={18} />
              {!!notices.data?.unread && <span className="notification-dot" />}
            </Link>
          </div>
        </header>
        <main className={isChat ? 'min-h-0 flex-1 overflow-hidden' : 'app-content'}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
