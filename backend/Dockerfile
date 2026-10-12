FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 RUFF_CACHE_DIR=/tmp/ruff-cache PYTEST_ADDOPTS="-o cache_dir=/tmp/companyai-pytest-cache"
WORKDIR /app
COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir ".[dev]" && useradd --uid 10001 --create-home appuser && mkdir -p /run/companyai && chown appuser:appuser /run/companyai
COPY alembic ./alembic
COPY alembic.ini bootstrap.py ./
COPY tests ./tests
COPY scripts ./scripts
USER appuser
EXPOSE 8000
CMD ["python", "bootstrap.py"]
