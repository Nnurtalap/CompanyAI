import { test, expect, type Page } from '@playwright/test';
test.use({ reducedMotion: 'reduce' });
async function noOverflow(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}
test('workspace: departments, knowledge versions, assistant, attachments, sources, folders, exports and mobile themes', async ({
  page,
  context,
}) => {
  const suffix = Date.now().toString(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const registration = await context.request.post('/api/v1/auth/register', {
    data: {
      email: 'features-' + suffix + '@example.com',
      password: 'Feature-Test-Password!',
      full_name: 'Feature Admin',
      organization_name: 'Studio ' + suffix,
      slug: 'features-' + suffix,
      timezone: 'Asia/Qyzylorda',
    },
  });
  expect(registration.status()).toBe(201);
  const auth = await registration.json(),
    headers = { Authorization: 'Bearer ' + auth.access_token };
  const models = await (await context.request.get('/api/v1/models', { headers })).json();
  for (const model of models) {
    expect(
      (
        await context.request.patch('/api/v1/models/' + model.id, {
          headers,
          data: { input_price: null, output_price: null },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Настроим AI для вашей команды' })).toBeVisible();
  await page.goto('/admin/teams');
  await page.getByRole('button', { name: 'Создать отдел' }).click();
  let modal = page.getByRole('dialog');
  await modal.getByLabel('Название отдела').fill('Финансы');
  await modal.getByLabel('Месячный бюджет USD (пусто — без ограничения)').fill('10');
  await modal.getByRole('checkbox').first().check();
  await modal.getByRole('button', { name: 'Сохранить отдел' }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByRole('heading', { name: 'Финансы' })).toBeVisible();
  await page.goto('/knowledge');
  await page.getByRole('button', { name: 'Добавить документ' }).click();
  modal = page.getByRole('dialog');
  await modal.getByLabel('Файл', { exact: true }).setInputFiles({
    name: 'policy.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Премия сотруднику составляет 4200 тенге. Регламент расчёта премии.'),
  });
  await modal.getByRole('button', { name: 'Загрузить документ' }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByRole('button', { name: /^policy.txt/ })).toBeVisible();
  await page.getByRole('button', { name: 'Обновить policy.txt' }).click();
  modal = page.getByRole('dialog');
  await modal.getByLabel('Файл', { exact: true }).setInputFiles({
    name: 'policy.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Премия сотруднику составляет 5000 тенге. Новый регламент расчёта премии.'),
  });
  await modal.getByRole('button', { name: 'Обновить версию' }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.getByText(/v2 ·/)).toBeVisible();
  await page.goto('/assistants');
  await expect(page.getByRole('heading', { name: 'Ответ клиенту', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Создать помощника' }).click();
  modal = page.getByRole('dialog');
  await modal.getByLabel('Название', { exact: true }).fill('Эксперт по премиям');
  await modal.getByLabel('Описание задачи').fill('Ответы по регламенту команды.');
  await modal
    .getByLabel('Инструкции помощника')
    .fill('Отвечай по регламенту компании и ссылайся на документы.');
  await modal.getByLabel('Начальный запрос (шаблон)').fill('Премия');
  await modal.getByRole('checkbox', { name: 'Использовать базу знаний' }).check();
  await modal.getByRole('button', { name: 'Сохранить помощника' }).click();
  await expect(modal).not.toBeVisible();
  await page
    .locator('article')
    .filter({ hasText: 'Эксперт по премиям' })
    .getByRole('button', { name: 'Начать' })
    .click();
  await expect(page.getByRole('combobox', { name: 'Помощник в чате' })).toHaveValue(/.+/);
  await expect(page.getByRole('textbox', { name: 'Сообщение' })).toHaveValue('Премия');
  await page.getByRole('button', { name: 'Отправить сообщение' }).click();
  await expect(page.getByRole('button', { name: 'Копировать ответ' })).toBeVisible();
  const source = page.getByRole('button', { name: /\[1\] policy\.txt/ });
  await expect(source).toBeVisible();
  await source.click();
  await expect(page.getByRole('dialog')).toContainText('версия 2');
  await expect(page.getByRole('dialog')).toContainText('5000');
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByLabel('Файл для чата', { exact: true }).setInputFiles({
    name: 'report.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Премия в отчёте: 5000 тенге. План 2026.'),
  });
  await expect(page.getByRole('checkbox', { name: 'report.txt' })).toBeChecked();
  await page.getByRole('textbox', { name: 'Сообщение' }).fill('UNIQUE_REPORT_MESSAGE: премия');
  await page.getByRole('button', { name: 'Отправить сообщение' }).click();
  await expect(page.getByRole('button', { name: 'Копировать ответ' })).toHaveCount(2);
  await expect(page.locator('.source-chip').filter({ hasText: 'report.txt' }).last()).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Экспорт Markdown' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('companyai-chat.md');
  await page.screenshot({ path: '../docs/screenshots/features-chat.png', fullPage: true });
  await page.goto('/history');
  await page.getByRole('button', { name: 'Папка', exact: true }).click();
  modal = page.getByRole('dialog');
  await modal.getByLabel('Название папки').fill('Отчёты');
  await modal.getByRole('button', { name: 'Сохранить папку' }).click();
  await expect(modal).not.toBeVisible();
  await page.getByRole('button', { name: 'В избранное Эксперт по премиям' }).click();
  await page.getByRole('button', { name: 'Закрепить Эксперт по премиям' }).click();
  await page.getByRole('button', { name: 'Переместить Эксперт по премиям' }).click();
  modal = page.getByRole('dialog');
  await modal.getByLabel('Папка', { exact: true }).selectOption({ label: 'Отчёты' });
  await modal.getByRole('button', { name: 'Переместить', exact: true }).click();
  await expect(modal).not.toBeVisible();
  await page.getByLabel('Поиск диалогов').fill('UNIQUE_REPORT_MESSAGE');
  await expect(page.getByRole('link', { name: /^Эксперт по премиям/ })).toBeVisible();
  await page.getByRole('button', { name: 'Избранное', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Эксперт по премиям/ })).toBeVisible();
  await page.goto('/admin/budgets');
  for (const model of models) {
    expect(
      (
        await context.request.patch('/api/v1/models/' + model.id, {
          headers,
          data: { input_price: '1', output_price: '2' },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await page.getByRole('button', { name: 'Уточнить расходы без цены' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Рассчитать по текущим тарифам' })
    .click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('status')).toContainText('Без цены осталось: 0');
  await page.getByLabel('Месячный бюджет USD (пусто — без ограничения)').fill('20');
  await page.getByRole('button', { name: 'Сохранить бюджет' }).click();
  await expect(page.getByRole('status')).toContainText('сохранены');
  await page.goto('/admin/analytics');
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Экспорт CSV' }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe('companyai-analytics.csv');
  await expect(page.getByText('Время ответа', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'По отделам' }).click();
  await expect(page.getByRole('cell', { name: 'Без отдела', exact: true })).toBeVisible();
  await page.goto('/admin/audit');
  await expect(page.getByText('Обновлён документ', { exact: true })).toBeVisible();
  const departments = await (await context.request.get('/api/v1/departments', { headers })).json();
  expect(departments[0].name).toBe('Финансы');
  for (const route of [
    '/assistants',
    '/knowledge',
    '/admin/teams',
    '/admin/budgets',
    '/admin/audit',
    '/history',
    '/admin/analytics',
    '/settings',
    '/notifications',
  ]) {
    await page.goto(route);
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Загрузка…', { exact: true })).toHaveCount(0);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    for (const width of [768, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await noOverflow(page, width);
    }
    await page.screenshot({
      path: '../docs/screenshots/features-' + route.replaceAll('/', '-') + '-mobile.png',
      fullPage: true,
    });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await noOverflow(page, 375);
    await page.screenshot({
      path: '../docs/screenshots/features-' + route.replaceAll('/', '-') + '-dark-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
  }
  await page.goto('/settings');
  await page.getByLabel('Оформление').selectOption('dark');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/assistants');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('heading', { name: 'Ответ клиенту', exact: true })).toBeVisible();
  await page.screenshot({
    path: '../docs/screenshots/features-assistants-dark.png',
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('password recovery displays service state without exposing a token', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Забыли пароль?' }).click();
  await page.getByLabel('Email', { exact: true }).fill('unknown@example.com');
  await page.getByRole('button', { name: 'Отправить ссылку' }).click();
  await expect(page.getByRole('alert')).toContainText('не настроено');
  await page.setViewportSize({ width: 375, height: 812 });
  await noOverflow(page, 375);
});
