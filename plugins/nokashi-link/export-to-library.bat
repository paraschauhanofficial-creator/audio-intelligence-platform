@echo off
setlocal EnableExtensions
rem Copies the built NOKASHI Link plugin into the NOKASHI Studios plugin library,
rem next to its installer. Run after building (setup-windows.bat runs it too).
set "HERE=%~dp0"
rem build outside the web project, so the dev server never sees the JUCE build tree
set "BUILD=%LOCALAPPDATA%\NOKASHI\link-build"
set "LIB=E:\softwares\Nokashi Studios Plugins_Protools\NOKASHI Link"
set "ART=%BUILD%\NokashiLink_artefacts\Release"
if not exist "%ART%\AAX\NOKASHI Link.aaxplugin" (
  echo The plugin hasn't been built yet - run setup-windows.bat first.
  pause & exit /b 1
)
if not exist "%LIB%" mkdir "%LIB%"
echo Copying NOKASHI Link into "%LIB%" ...
xcopy /E /I /Y /Q "%ART%\AAX\NOKASHI Link.aaxplugin" "%LIB%\AAX\NOKASHI Link.aaxplugin" >nul
xcopy /E /I /Y /Q "%ART%\VST3\NOKASHI Link.vst3" "%LIB%\VST3\NOKASHI Link.vst3" >nul
echo %DATE% %TIME% > "%LIB%\built.txt"
echo Done. > "%HERE%export-log.txt"
echo Done - the plugin is in "%LIB%".
if /i not "%~1"=="quiet" pause
