@echo off
rem 以无障碍模式重启 Edge，让答题工具能读到网页里的题目和选项。
rem 会关闭当前所有 Edge 窗口，再用 --restore-last-session 恢复上次会话。
taskkill /IM msedge.exe /F >nul 2>&1
timeout /t 2 /nobreak >nul
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --force-renderer-accessibility --restore-last-session
) else (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --force-renderer-accessibility --restore-last-session
)
exit /b 0
