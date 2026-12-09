@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul

set "UET_PLUGIN_LINK=codex://plugins/install/uet-portal-mcp?marketplace=uet-portal"
set "UET_CODEX_PATH="
for /f "delims=" %%F in ('where.exe $PATH:codex.exe 2^>nul') do if not defined UET_CODEX_PATH set "UET_CODEX_PATH=%%F"
if not defined UET_CODEX_PATH for /f "delims=" %%F in ('where.exe $PATH:codex.cmd 2^>nul') do if not defined UET_CODEX_PATH set "UET_CODEX_PATH=%%F"
if not defined UET_CODEX_PATH if exist "%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe" set "UET_CODEX_PATH=%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe"
if not defined UET_CODEX_PATH (
    echo Hãy cài hoặc cập nhật Codex desktop rồi mở lại tệp này.
    goto failed
)

where.exe /q $PATH:git.exe
if errorlevel 1 (
    echo Hãy cài Git cho Windows rồi mở lại tệp này. https://git-scm.com/install/windows
    goto failed
)
call "%UET_CODEX_PATH%" plugin marketplace add lam10122006-arch/uet-portal-mcp --ref main
if errorlevel 1 (
    echo Codex chưa thêm được nguồn GitHub UET Portal. Hãy kiểm tra kết nối Internet hoặc cập nhật Codex rồi thử lại.
    goto failed
)

if /i "%~1"=="--no-open" (
    echo %UET_PLUGIN_LINK%
    exit /b 0
)

start "" "%UET_PLUGIN_LINK%"
if errorlevel 1 (
    echo Hãy mở Codex desktop, vào Plugin, chọn nguồn UET Portal rồi bấm Cài.
    goto failed
)
exit /b 0

:failed
if /i not "%~1"=="--no-open" pause
exit /b 1
