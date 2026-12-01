@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "SITE=https://pbz-boss-tracker.yuuteng.workers.dev"

node update.mjs
if errorlevel 1 goto failed

rem The portraits are for private viewing only. Refuse to upload unless Cloudflare Access still
rem answers an anonymous request with a redirect to its login page (HTTP 302).
set "CODE="
for /f %%c in ('curl -s -o nul -w "%%{http_code}" "%SITE%/"') do set "CODE=%%c"
if not "%CODE%"=="302" (
  echo Cloudflare Access check failed: anonymous request returned "%CODE%", expected 302.
  echo Nothing was uploaded.
  goto failed
)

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
