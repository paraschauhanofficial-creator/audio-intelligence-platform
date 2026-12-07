@echo off
rem NOKASHI - run the app locally at http://localhost:3000 (keep this window open). Double-click to run.
cd /d E:\Development\audio-intelligence-platform
title NOKASHI dev server - http://localhost:3000
rem clear the dev cache first - a stale cache makes every /api route answer 404
if exist .next rmdir /s /q .next
npm run dev
pause
