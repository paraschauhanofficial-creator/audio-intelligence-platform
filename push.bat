@echo off
rem NOKASHI - save and push everything to GitHub (Vercel deploys from there). Double-click to run.
cd /d E:\Development\audio-intelligence-platform
rem never push secrets: stop if .env.local isn't ignored by git
if exist .env.local (
  git check-ignore -q .env.local
  if errorlevel 1 ( echo STOP: .env.local is not in .gitignore - nothing was pushed. & pause & exit /b 1 )
)
if not exist .github\workflows mkdir .github\workflows
copy /Y plugins\nokashi-link\installer\github-workflow.yml .github\workflows\nokashi-link.yml >nul
git add -A
git commit -m "NOKASHI update %DATE% %TIME:~0,5%"
git push origin main
echo.
echo Pushed. Vercel will deploy in a minute or two.
pause
