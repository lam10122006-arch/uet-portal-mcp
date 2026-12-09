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
set "UET_NODE_PATH="
for /f "delims=" %%F in ('where.exe $PATH:node.exe 2^>nul') do if not defined UET_NODE_PATH set "UET_NODE_PATH=%%F"
if not defined UET_NODE_PATH goto node_required
"%UET_NODE_PATH%" -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 1 ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto node_required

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

:node_required
echo Hãy cài Node.js 22.1 trở lên rồi mở lại tệp này. https://nodejs.org/en/download

:failed
if /i not "%~1"=="--no-open" pause
exit /b 1
