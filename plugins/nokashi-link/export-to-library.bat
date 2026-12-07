@echo off
setlocal EnableExtensions
rem Copies the built NOKASHI plugins (Link, EQ, Comp, Space, Echo) into the
rem NOKASHI Studios plugin library. Run after building (setup-windows.bat runs it too).
set "HERE=%~dp0"
rem build outside the web project, so the dev server never sees the JUCE build tree
set "BUILD=%LOCALAPPDATA%\NOKASHI\link-build"
if not "%~2"=="" set "BUILD=%~2"
set "LIB=E:\softwares\Nokashi Studios Plugins_Protools"
if not exist "%BUILD%\NokashiLink_artefacts\Release" (
  echo The plugins haven't been built yet - run setup-windows.bat first.
  if /i not "%~1"=="quiet" pause
  exit /b 1
)
call :one "NOKASHI Link"  "%BUILD%\NokashiLink_artefacts\Release"
call :one "NOKASHI EQ"    "%BUILD%\fx\NokashiEQ_artefacts\Release"
call :one "NOKASHI Comp"  "%BUILD%\fx\NokashiComp_artefacts\Release"
call :one "NOKASHI Space" "%BUILD%\fx\NokashiSpace_artefacts\Release"
call :one "NOKASHI Echo"  "%BUILD%\fx\NokashiEcho_artefacts\Release"
echo %DATE% %TIME% > "%HERE%export-log.txt"
echo Done - the plugins are in "%LIB%".
if /i not "%~1"=="quiet" pause
exit /b

:one
set "N=%~1"
set "ART=%~2"
if not exist "%LIB%\%N%" mkdir "%LIB%\%N%"
if exist "%ART%\AAX\%N%.aaxplugin" (
  rmdir /S /Q "%LIB%\%N%\AAX\%N%.aaxplugin" 2>nul
  xcopy /E /I /Y /Q "%ART%\AAX\%N%.aaxplugin" "%LIB%\%N%\AAX\%N%.aaxplugin" >nul
)
if exist "%ART%\VST3\%N%.vst3" (
  rmdir /S /Q "%LIB%\%N%\VST3\%N%.vst3" 2>nul
  xcopy /E /I /Y /Q "%ART%\VST3\%N%.vst3" "%LIB%\%N%\VST3\%N%.vst3" >nul
  echo %DATE% %TIME% > "%LIB%\%N%\built.txt"
  echo   %N% copied
) else echo   %N% - not in this build
exit /b
