@echo off
REM Arquivo propositalmente em ASCII puro, sem BOM e com fim de linha CRLF:
REM o cmd.exe le .bat por posicao de byte, e LF + UTF-8 (BOM, caracteres de
REM desenho de caixa) faziam ele "pular" pedacos de linha - inclusive a que
REM inicia o backend.
setlocal

echo.
echo ============================================================
echo   RQShop - Sistema ERP
echo ============================================================
echo.

REM -- Verifica Node.js ----------------------------------------------
node --version >nul 2>&1
if %ERRORLEVEL% neq 0 (
    echo [ERRO] Node.js nao foi encontrado.
    echo Baixe e instale em: https://nodejs.org
    echo.
    pause
    exit /b 1
)
echo [OK] Node.js encontrado.

REM -- Verifica .env -------------------------------------------------
if not exist "%~dp0..\Backend\.env" (
    echo.
    echo [AVISO] Arquivo .env nao encontrado em Backend\.env
    echo Copie o arquivo .env.example e configure suas credenciais MySQL:
    echo.
    echo   copy "%~dp0..\Backend\.env.example" "%~dp0..\Backend\.env"
    echo.
    echo Depois edite o .env com usuario/senha do seu MySQL.
    echo.
    pause
    exit /b 1
)
echo [OK] Arquivo .env encontrado.

REM -- Le a porta (PORT) do Backend\.env - padrao 3000 ---------------
set "PORTA=3000"
for /f "usebackq tokens=1,* delims==" %%A in ("%~dp0..\Backend\.env") do (
    if /i "%%A"=="PORT" set "PORTA=%%B"
)
set "PORTA=%PORTA: =%"
echo [OK] Porta configurada: %PORTA%

REM -- Verifica node_modules -----------------------------------------
if not exist "%~dp0..\Backend\node_modules" (
    echo.
    echo [INFO] Instalando dependencias - npm install...
    cd /d "%~dp0..\Backend"
    call npm install
    if errorlevel 1 (
        echo [ERRO] Falha ao instalar dependencias.
        pause
        exit /b 1
    )
    echo [OK] Dependencias instaladas.
)

REM -- Inicia o backend em nova janela -------------------------------
echo.
echo [INICIANDO] Servidor backend...
start "RQShop Backend" cmd /k "cd /d "%~dp0..\Backend" && node server.js"

REM -- Aguarda o servidor subir --------------------------------------
timeout /t 3 /nobreak >nul

REM -- Abre o navegador ----------------------------------------------
echo [ABRINDO] Navegador em http://localhost:%PORTA%/app
start "" "http://localhost:%PORTA%/app"

echo.
echo ============================================================
echo   Sistema iniciado com sucesso!
echo.
echo   URL de acesso: http://localhost:%PORTA%/app
echo   Health check:  http://localhost:%PORTA%/health
echo.
echo   Login: ADMIN_LOGIN / ADMIN_PASSWORD definidos em Backend\.env
echo   (padrao do .env.example: admin / admin123)
echo.
echo   Nao feche a janela do backend (RQShop Backend).
echo ============================================================
echo.
pause
