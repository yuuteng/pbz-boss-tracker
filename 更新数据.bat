@echo off
chcp 65001 >nul
cd /d "%~dp0"
node update.mjs
if errorlevel 1 goto failed

rem Build dist\, the only folder wrangler uploads (see wrangler.jsonc): the page, the data and the
rem local-only portraits. The site must stay behind Cloudflare Access while portraits are in it.
if exist dist rmdir /s /q dist
mkdir dist
copy /y index.html dist\ >nul
copy /y data.js dist\ >nul
if exist portraits xcopy /e /i /q /y portraits dist\portraits >nul
call npx --yes wrangler deploy
if errorlevel 1 goto failed

rem Keep the code and data history on GitHub (no portraits).
git add data.js
git diff --cached --quiet
if errorlevel 1 (
  git commit -q -m "Update boss records"
  git push -q
)

start "" "https://pbz-boss-tracker.yuuteng.workers.dev/"
exit /b 0

:failed
echo.
echo Update failed. See the error above.
pause
exit /b 1
