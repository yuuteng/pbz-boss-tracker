@echo off
chcp 65001 >nul
cd /d "%~dp0"
node update.mjs
if errorlevel 1 goto failed

git add data.js
git diff --cached --quiet
if not errorlevel 1 (
  echo No change since the last update.
  goto open
)
git commit -q -m "Update boss records"
if errorlevel 1 goto failed
git push -q
if errorlevel 1 goto failed
echo Pushed. The page updates in about one minute.

:open
start "" "https://yuuteng.github.io/pbz-boss-tracker/"
exit /b 0

:failed
echo.
echo Update failed. See the error above.
pause
exit /b 1
