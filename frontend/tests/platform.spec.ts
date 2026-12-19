import { test, expect, type Page } from '@playwright/test';
async function noOverflow(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}
async function register(page: Page, suffix: string) {
  await page.goto('/register');
  await page.getByLabel('Имя', { exact: true }).fill('Browser');
  await page.getByLabel('Фамилия', { exact: true }).fill('Admin');
  await page.getByLabel('Рабочий email').fill('browser-' + suffix + '@example.com');
  await page.getByLabel('Пароль', { exact: true }).fill('Browser-Test-Password!');
  await page.getByLabel('Подтверждение пароля').fill('Browser-Test-Password!');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByRole('heading', { name: 'Расскажите о компании' })).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByLabel('Имя', { exact: true })).toHaveValue('Browser');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByLabel('Название компании').fill('Browser Company ' + suffix);
  await page.getByRole('combobox', { name: 'Область или город', exact: true }).click();
  await page.getByLabel('Поиск: Область или город', { exact: true }).fill('Астана');
  await page.getByRole('option', { name: 'Астана', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Область или город' })).toHaveText('Астана');
  await expect(
    page.getByText('/company/browser-company-' + suffix, { exact: false }),
  ).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/registration-company.png', fullPage: true });
  await page.getByRole('button', { name: 'Создать компанию', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Компания создана' })).toBeVisible();
  await page.getByRole('button', { name: 'Перейти в админ-панель' }).click();
  await expect(page.getByRole('heading', { name: 'Browser Company ' + suffix })).toBeVisible();
}
test('administrator and employee: registration, connection, limits, streamed chat, analytics, responsive layouts', async ({
  page,
  browser,
}) => {
  const suffix = Date.now().toString();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await register(page, suffix);
  await page.getByRole('link', { name: 'API-подключения', exact: true }).click();
  await page.getByRole('button', { name: 'Проверить и выбрать модели' }).click();
  await expect(page.getByRole('dialog', { name: 'Каталог моделей' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('link', { name: 'Сотрудники', exact: true }).click();
  const invitations: string[] = [];
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Добавить сотрудника' }).click();
    const modal = page.getByRole('dialog');
    await modal.getByLabel('Имя', { exact: true }).fill('Employee ' + i);
    await modal
      .getByLabel('Email', { exact: true })
      .fill('employee-' + i + '-' + suffix + '@example.com');
    await modal.getByLabel('Месячный лимит токенов').fill(String(1000 * (i + 1)));
    await modal.getByRole('checkbox').nth(i).check();
    await modal.getByRole('button', { name: 'Создать приглашение' }).click();
    await expect(modal.getByLabel('Ссылка приглашения')).toBeVisible();
    invitations.push(await modal.getByLabel('Ссылка приглашения').inputValue());
    await modal.getByRole('button', { name: 'Закрыть', exact: true }).click();
  }
  await page.getByRole('link', { name: 'Лимиты', exact: true }).click();
  await page.getByRole('button', { name: 'Настроить лимит Employee 0' }).click();
  await page.getByRole('dialog').getByLabel('Месячный лимит токенов').fill('1200');
  await page.getByRole('dialog').getByRole('button', { name: 'Сохранить изменения' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'Employee 0' })
      .getByRole('cell', { name: '1 200', exact: true }),
  ).toHaveCount(2);
  await page.getByRole('link', { name: 'Настройки компании', exact: true }).click();
  await page.getByLabel('Город (необязательно)').fill('Астана');
  await page.getByRole('button', { name: 'Сохранить изменения' }).click();
  await expect(page.getByRole('status')).toContainText('сохранены');
  const companyLink = await page.getByLabel('Ссылка вашей компании').inputValue();
  await page.reload();
  await expect(page.getByLabel('Город (необязательно)')).toHaveValue('Астана');
  await page.getByRole('link', { name: 'AI-чат', exact: true }).click();
  await page.getByRole('link', { name: 'Админ-панель', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Browser Company ' + suffix })).toBeVisible();
  const employee = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const ep = await employee.newPage();
  ep.on('pageerror', (e) => errors.push(e.message));
  await ep.goto(invitations[0]);
  await ep.getByLabel('Пароль', { exact: true }).fill('Employee-Browser-Password!');
  await ep.getByRole('button', { name: 'Присоединиться' }).click();
  await expect(ep.getByRole('heading', { name: 'С чего начнём, Employee?' })).toBeVisible();
  await expect(ep.getByRole('link', { name: 'Управление компанией' })).toHaveCount(0);
  await expect(ep.getByRole('link', { name: 'Сотрудники', exact: true })).toHaveCount(0);
  await expect(ep.getByLabel('Модель чата').locator('option')).toHaveCount(1);
  await ep.getByLabel('Сообщение', { exact: true }).fill('Помоги составить рабочий план');
  await ep.getByRole('button', { name: 'Отправить сообщение' }).click();
  await expect(ep.getByText('Это MockProvider, а не настоящая LLM.')).toBeVisible();
  await expect(ep.getByRole('button', { name: 'Сгенерировать заново' })).toBeVisible();
  await ep.reload();
  await expect(ep.getByText('Это MockProvider, а не настоящая LLM.')).toBeVisible();
  await ep.screenshot({ path: '../docs/screenshots/chat-desktop.png', fullPage: true });
  await ep.goto('/admin');
  await expect(ep).toHaveURL(/\/chat$/);
  await ep.getByRole('link', { name: 'История чатов', exact: true }).click();
  await expect(ep.getByRole('link', { name: /Помоги составить рабочий план/ })).toBeVisible();
  for (const width of [1024, 768, 375]) {
    await ep.setViewportSize({ width, height: 844 });
    await noOverflow(ep, width);
    if (width < 1024) {
      await ep.getByRole('button', { name: 'Открыть меню', exact: true }).click();
    }
    await ep.getByRole('link', { name: 'AI-чат', exact: true }).click();
    await expect(ep.getByRole('button', { name: 'Отправить сообщение' })).toBeVisible();
    await noOverflow(ep, width);
    await ep.screenshot({ path: '../docs/screenshots/chat-' + width + '.png', fullPage: true });
    if (width < 1024) await ep.getByRole('button', { name: 'Открыть меню', exact: true }).click();
    await ep.getByRole('link', { name: 'История чатов', exact: true }).click();
  }
  await ep.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await ep.getByRole('link', { name: 'Настройки аккаунта', exact: true }).click();
  await ep.getByLabel('Оформление').selectOption('dark');
  await expect(ep.locator('html')).toHaveClass('dark');
  await ep.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await ep.getByRole('link', { name: 'AI-чат', exact: true }).click();
  await ep.screenshot({ path: '../docs/screenshots/chat-dark-mobile.png', fullPage: true });
  await employee.close();
  await page.getByRole('link', { name: 'Аналитика', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Employee 0', exact: true })).toBeVisible();
  await page.getByLabel('Период статистики').selectOption('7');
  await expect(page.getByRole('heading', { name: 'Токены за 7 дней' })).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/analytics.png', fullPage: true });
  await page.getByRole('link', { name: 'Обзор', exact: true }).click();
  await page.screenshot({ path: '../docs/screenshots/dashboard.png', fullPage: true });
  for (const width of [1024, 768, 375]) {
    await page.setViewportSize({ width, height: 1000 });
    await noOverflow(page, width);
    await page.screenshot({
      path: '../docs/screenshots/dashboard-' + width + '.png',
      fullPage: true,
    });
  }
  for (const [route, title] of [
    ['/admin/employees', 'Сотрудники'],
    ['/admin/models', 'Модели и разрешения'],
    ['/admin/providers', 'API-подключения'],
    ['/admin/limits', 'Лимиты и модели'],
    ['/admin/company', 'Настройки компании'],
    ['/admin/analytics', 'Аналитика использования'],
    ['/settings', 'Настройки аккаунта'],
  ]) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await noOverflow(page, 375);
    await expect
      .poll(() =>
        page
          .locator('.table-scroll')
          .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth)),
      )
      .toBe(true);
    await page.screenshot({
      path: '../docs/screenshots/' + route.replaceAll('/', '-').slice(1) + '-mobile.png',
      fullPage: true,
    });
  }
  await page.getByLabel('Оформление').selectOption('dark');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Browser Company ' + suffix })).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/dashboard-dark.png', fullPage: true });
  const visitor = await browser.newContext();
  const vp = await visitor.newPage();
  await vp.goto(companyLink);
  await expect(
    vp.getByRole('heading', { name: 'Вход в «Browser Company ' + suffix + '»' }),
  ).toBeVisible();
  await visitor.close();
  expect(errors).toEqual([]);
});
test('registration mobile: password errors, keyboard country search, non-Kazakhstan fallback', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/register');
  await page.getByLabel('Имя', { exact: true }).fill('Анна');
  await page.getByLabel('Фамилия', { exact: true }).fill('Тест');
  await page.getByLabel('Рабочий email').fill('fallback-' + Date.now() + '@example.com');
  await page.getByLabel('Пароль', { exact: true }).fill('Browser-Test-Password!');
  await page.getByLabel('Подтверждение пароля').fill('Incorrect-Password!');
  await page.getByRole('button', { name: 'Показать пароль' }).click();
  await expect(page.getByLabel('Пароль', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByText('Пароли не совпадают')).toBeVisible();
  await page.getByLabel('Подтверждение пароля').fill('Browser-Test-Password!');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByLabel('Название компании').fill('Fallback ' + Date.now());
  await page.getByRole('combobox', { name: 'Страна', exact: true }).click();
  await page.getByLabel('Поиск: Страна', { exact: true }).fill('Канада');
  await page.getByLabel('Поиск: Страна', { exact: true }).press('ArrowDown');
  await page.getByLabel('Поиск: Страна', { exact: true }).press('Enter');
  await expect(page.getByRole('combobox', { name: 'Страна', exact: true })).toContainText('Канада');
  await expect(
    page.getByText('Для этой страны справочник регионов пока недоступен.', { exact: false }),
  ).toBeVisible();
  await noOverflow(page, 375);
  await expect(page.getByRole('button', { name: 'Создать компанию', exact: true })).toBeEnabled();
  await page.screenshot({ path: '../docs/screenshots/registration-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Создать компанию', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Компания создана' })).toBeVisible();
});

test('disabled connection: retain old grants and assign a model from an active connection', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await register(page, Date.now().toString());
  await page.getByRole('link', { name: 'API-подключения', exact: true }).click();
  await page.getByRole('button', { name: 'Подключить провайдер' }).click();
  let modal = page.getByRole('dialog');
  await modal.getByLabel('Провайдер', { exact: true }).selectOption('mock');
  await modal.getByRole('button', { name: 'Подключить', exact: true }).click();
  modal = page.getByRole('dialog', { name: 'Каталог моделей' });
  await modal.getByRole('checkbox', { name: /^mock-standard/ }).check();
  await modal.getByRole('button', { name: 'Подключить выбранные (1)', exact: true }).click();
  await expect(modal).not.toBeVisible();
  await page
    .locator('.provider-row')
    .first()
    .getByRole('button', { name: 'Отключить', exact: true })
    .click();
  await expect(
    page.locator('.provider-row').first().getByText('○ Отключён', { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Лимиты', exact: true }).click();
  await page.getByRole('button', { name: 'Настроить лимит Browser Admin', exact: true }).click();
  modal = page.getByRole('dialog');
  await expect(modal.getByText('mock · подключение отключено', { exact: true })).toHaveCount(2);
  await expect(modal.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await modal.getByRole('checkbox', { name: /^mock-standard/ }).check();
  await modal.getByRole('button', { name: 'Сохранить изменения', exact: true }).click();
  await expect(modal).not.toBeVisible();
  await page.getByRole('link', { name: 'AI-чат', exact: true }).click();
  await expect(page.getByLabel('Модель чата').locator('option')).toHaveCount(1);
  await expect(page.getByLabel('Модель чата').locator('option')).toHaveText('mock-standard');
});

test('compare streamed replies, open history and export a separate demo report', async ({
  page,
}) => {
  await register(page, Date.now().toString());
  await page.getByRole('link', { name: 'Сравнить модели' }).first().click();
  await page.getByRole('button', { name: 'Поддержка' }).click();
  await page.getByRole('button', { name: 'Сравнить ответы' }).click();
  await expect(page.getByText('Готово', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Демо · готовый пример ответа')).toHaveCount(2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать Markdown' }).click();
  expect((await download).suggestedFilename()).toBe('companyai-comparison.md');
  await page.screenshot({ path: '../docs/screenshots/compare.png' });
  await page.setViewportSize({ width: 375, height: 844 });
  await noOverflow(page, 375);
  await expect
    .poll(() => page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('link', { name: 'Открыть чат' }).first().click();
  await expect(page.locator('.markdown').getByText('Демо · готовый пример ответа')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Демо · готовый пример ответа')).toBeVisible();
  await page.goto('/admin/report');
  await expect(page.getByText('За этот период нет запросов к рабочим моделям')).toBeVisible();
  await page.getByRole('button', { name: 'Демо', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.screenshot({ path: '../docs/screenshots/model-report.png' });
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать CSV' }).click();
  expect((await csv).suggestedFilename()).toContain('companyai-demo-');
  await page.setViewportSize({ width: 375, height: 844 });
  await noOverflow(page, 375);
});

test('only the failed side of a comparison is retried', async ({ page }) => {
  await register(page, Date.now().toString());
  await page.goto('/compare');
  let attempts = 0;
  const models: string[] = [];
  await page.route('**/api/v1/chats/*/stream', async (route) => {
    models.push(route.request().postDataJSON().model_id);
    attempts++;
    if (attempts === 1) {
      await route.fulfill({ status: 429, json: { detail: 'Превышена тестовая квота' } });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Продажи' }).click();
  await page.getByRole('button', { name: 'Сравнить ответы' }).click();
  await expect(page.getByText('Превышена тестовая квота')).toBeVisible();
  await expect(page.getByText('Готово', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Повторить запрос' }).click();
  await expect(page.getByText('Готово', { exact: true })).toHaveCount(2);
  expect(attempts).toBe(3);
  expect(models[0]).toEqual(models[2]);
  expect(models[1]).not.toEqual(models[0]);
});
