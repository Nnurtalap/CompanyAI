@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
  echo Start Docker Desktop and run this file again.
  pause
  exit /b 1
)
docker compose up --build -d --wait
if errorlevel 1 (
  docker compose ps
  echo Check Docker and run "docker compose logs --tail 40" in this directory.
  pause
  exit /b 1
)
start "" "http://localhost:3000"
