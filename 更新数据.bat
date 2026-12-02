@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "SITE=https://pbz-boss-tracker.yuuteng.workers.dev"

node update.mjs
if errorlevel 1 goto failed

rem Build dist\, the only folder wrangler uploads (see wrangler.jsonc).
if exist dist rmdir /s /q dist
mkdir dist
copy /y index.html dist\ >nul
copy /y data.js dist\ >nul
if exist details.js copy /y details.js dist\ >nul
copy /y favicon.png dist\ >nul
copy /y apple-touch-icon.png dist\ >nul
if exist portraits xcopy /e /i /q /y portraits dist\portraits >nul
if exist icons xcopy /e /i /q /y icons dist\icons >nul
call npx --yes wrangler deploy
if errorlevel 1 goto failed

rem Keep the code and data history on GitHub (no portraits).
git add data.js
git diff --cached --quiet
if errorlevel 1 (
  git commit -q -m "Update boss records"
  git push -q
)

if not defined PBZ_NO_OPEN start "" "%SITE%/"
exit /b 0

:failed
echo.
echo Update failed. See the error above.
if not defined PBZ_NO_OPEN pause
exit /b 1
