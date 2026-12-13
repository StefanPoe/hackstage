@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo Error: python is required ^(Python 3.10+^).
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo Error: npm is required ^(Node.js 18+^).
  exit /b 1
)

if not exist "backend\.venv" (
  echo Creating Python virtual environment in backend\.venv...
  python -m venv backend\.venv
  if errorlevel 1 exit /b 1
)

echo Installing backend dependencies...
backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
if errorlevel 1 exit /b 1

if not exist "frontend\node_modules" (
  echo Installing frontend dependencies...
  call npm --prefix frontend install
  if errorlevel 1 exit /b 1
)

echo Starting SPONSURF...
echo   Frontend: http://127.0.0.1:5173
echo   Backend:  http://127.0.0.1:8000

start "SPONSURF Backend" cmd /k "backend\.venv\Scripts\uvicorn.exe main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload"
start "SPONSURF Frontend" cmd /k "npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173"

echo.
echo SPONSURF is running at http://127.0.0.1:5173
