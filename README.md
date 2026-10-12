# CompanyAI

Корпоративная AI-платформа: компании, сотрудники и отделы, разрешённые модели, квоты и бюджеты USD, потоковый чат с документами, база знаний, помощники, история и аналитика. Python/FastAPI backend и React/TypeScript frontend. Бесплатный сценарий через явно обозначенный MockProvider.

Все новые функции, способы использования и ограничения: [docs/FEATURES.md](docs/FEATURES.md).

## Запуск

Нужны Docker Desktop с Linux containers и Docker Compose v2.

```bash
docker compose up --build
```

- Интерфейс: http://localhost:3000
- Swagger: http://localhost:8000/docs
- Health: http://localhost:8000/health

Alembic применяется автоматически. **Без .env** случайные JWT/Fernet секреты генерируются один раз и сохраняются в Docker volume. Готовых аккаунтов/паролей нет — создайте компанию через интерфейс. Для явных настроек скопируйте .env.example в .env; пустые секреты включают локальную автоматическую генерацию. PostgreSQL и Redis доступны только на loopback:55432/56379.

## Демонстрация

1. Нажмите «Создать компанию». На первом шаге укажите имя, фамилию, email и пароль от 12 символов. На втором — компанию, страну и регион. Ссылка /company/<slug> создаётся автоматически; своё короткое имя можно задать в дополнительных настройках. После подтверждения откройте админ-панель.
2. Создайте двух сотрудников в разделе «Сотрудники»: назначьте разные Demo-модели и лимиты, например 1000 и 2000 токенов.
3. Передайте одноразовые приглашения. Для демонстрации откройте их в другом профиле/приватном окне и установите пароль: один профиль браузера использует общую cookie-сессию.
4. Войдите сотрудником, создайте чат, отправьте сообщение. Видны поток, Markdown и отметка «Демо».
5. Обновите страницу: история сохранена. Проверьте переименование, копирование, повторную генерацию и остановку.
6. Повторяйте запросы до 429. В квоте резервируются история и максимальный ответ, поэтому блокировка возможна **до** нулевого остатка. Output limit уменьшается в параметрах чата.
7. Откройте администратором аналитику. Прямые запросы к запрещённым моделям также дают 403.
8. Зарегистрируйте другую компанию: чужие сотрудники, ключи, модели, чаты и статистика недоступны.

## Реальные модели

Подключите OpenAI, Anthropic или Gemini со своим ключом в «API-подключения». Каталог загружается из провайдера; выберите текстовые модели, затем назначьте сотрудникам в разделе «Лимиты» или отделу. Каталог помечает несовместимые audio/image/embeddings и запрещает их новое назначение текстовому чату. Подключение ключа запрашивает каталог; генерация в реальной модели использует тариф провайдера.

API не возвращает ключи. Их можно заменить. OpenAI-compatible Base URL разрешён только для origin из серверного ALLOWED_OPENAI_ORIGINS и пути /v1; allowlist задаёт оператор. Anthropic/Gemini используют фиксированные официальные адреса. Названия реальных моделей в код не зашиты. Temperature выключена по умолчанию; включайте для поддерживаемой модели. Цены за 1M input/output tokens задаются вручную для оценки стоимости.

Ollama устанавливается на хост; загрузите модель через ollama pull <model> и подключите интеграцию. Docker использует OLLAMA_ORIGIN=http://host.docker.internal:11434. Ollama должна слушать доступный контейнеру интерфейс: например, OLLAMA_HOST=0.0.0.0:11434 с firewall, разрешающим только нужный доступ из Docker. Для локального Python допустим http://127.0.0.1:11434. Каталог приходит из /api/tags.

## Проверки

Backend тестируется на **настоящем PostgreSQL** без платных ключей. Тесты создают отдельную companyai_test и применяют миграции; имя тестовой БД обязательно оканчивается _test. Очищается только тестовая БД. Redis тестов использует DB 15.

```bash
docker compose exec backend pytest -q
docker compose exec backend ruff check .
docker compose exec backend ruff format --check .
```

Покрытие: регистрация, login/refresh/logout/CSRF, приглашения и восстановление пароля, RBAC, tenant isolation, права документов и отделов, версия источников, папки, SSE, usage, конкурентное резервирование токенов и USD, снимки тарифов и пересчёт, отмена, ошибки, идемпотентность, защита ключей, SSRF, timezone, аналитика/CSV, адаптеры на httpx MockTransport.

```bash
cd frontend
npm ci
npm run build
npm audit
npm run format:check
# Windows с Microsoft Edge:
npm run test:e2e
# Linux/macOS:
npx playwright install chromium
PLAYWRIGHT_CHANNEL=chromium npm run test:e2e
```

E2E создаёт компанию, двух сотрудников с разными моделями/лимитами, принимает приглашение в отдельном контексте, проверяет поток и сохранение истории, аналитику и мобильный экран. Требуется работающий localhost:3000; другой адрес — E2E_URL. Скриншоты — docs/screenshots. Созданные тестовые данные остаются в демонстрационной базе.

## Локальная разработка

```bash
docker compose up -d postgres redis
python -m venv .venv
# Activate the venv in your shell:
pip install -e './backend[dev]'
python -c "import secrets; print(secrets.token_urlsafe(48))"
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# Save generated JWT_SECRET and ENCRYPTION_KEY in .env
alembic -c backend/alembic.ini upgrade head
uvicorn app.main:app --port 8000 --no-access-log
# Another terminal:
cd frontend
npm ci
npm run dev
```

.env.example содержит DATABASE_URL для loopback PostgreSQL. Compose задаёт внутренний адрес postgres независимо от DATABASE_URL в .env. Vite проксирует /api на localhost:8000.

## Структура

```text
backend/
  app/
    api/           # REST + SSE
    schemas/       # Pydantic v2
    models/        # SQLAlchemy 2 Mapped + relationships
    repositories/  # scoped data access
    services/      # бизнес-логика и транзакции
    security/      # Argon2, JWT, Fernet
    llm/           # Mock, OpenAI, Claude, Gemini, Ollama
  alembic/versions/
  tests/
frontend/
  src/pages/
  src/components/ui/  # shadcn/ui + Radix
  src/lib/
  tests/              # Playwright
  nginx.conf
docs/
  ARCHITECTURE.md
  VERIFICATION.md
docker-compose.yml
```

[Отчёт о доработке интерфейса и регистрации](docs/REDESIGN.md). [Архитектура и решения](docs/ARCHITECTURE.md). [Фактические результаты проверок](docs/VERIFICATION.md).

Access JWT хранится в памяти браузера; refresh — HttpOnly cookie с ротацией и отзывом. Argon2id для паролей, Fernet для ключей, организация из авторизованного User. Квоты — PostgreSQL conditional UPDATE в транзакции. Остаток резерва возвращается при точном usage. Неизвестный расход после отправки учитывается как оценка всего резерва. Сотрудник видит только свои чаты, включая запрет администратору на чтение его переписки.

## Production и границы

Для production нужны ENVIRONMENT=production, явные случайные JWT_SECRET и ENCRYPTION_KEY, сильный POSTGRES_PASSWORD и HTTPS FRONTEND_ORIGIN. Требуются HTTPS ingress, backup БД/ключа, закрытая сеть БД/Redis, настройка rate limit и proxy под схему развёртывания. Локальный Compose предназначен для демонстрации.

Денежные бюджеты, SMTP, SSO, RAG, файлы и изображения отсутствуют в MVP. Стоимость — оценка по заданным ценам, не финансовый биллинг. OpenAI GPT-4o mini проверен двумя реальными запросами; тестовый ключ после проверки удалён и подключение отключено. Anthropic/Gemini/Ollama проверяются тестовыми HTTP-ответами; для живой проверки нужны соответствующие ключи или запущенная модель. Cookie-сессии требуют same-site frontend/API и точного Origin на refresh/logout. localStorage содержит только тему, токенов там нет.

Остановка: docker compose down; тома сохраняются. Удаление томов уничтожает данные и ключи — выполняйте только при намеренном сбросе.

## Документация интеграций

- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [Claude streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)
- [Gemini Generate Content](https://ai.google.dev/api/generate-content)
- [Ollama Chat](https://docs.ollama.com/api/chat)
#   C o m p a n y A I  
 