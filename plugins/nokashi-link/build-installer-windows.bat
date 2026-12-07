@echo off
setlocal EnableExtensions EnableDelayedExpansion
rem ===========================================================================
rem  NOKASHI plugins - build the Windows INSTALLERS, one per plugin:
rem     NOKASHI-Link-Windows.exe  NOKASHI-EQ-Windows.exe  NOKASHI-Comp-Windows.exe
rem     NOKASHI-Space-Windows.exe NOKASHI-Echo-Windows.exe
rem  Run setup-windows.bat once first (it installs CMake, the C++ tools and WebView2
rem  and makes the build this uses). The installers are saved in:
rem     plugins\NOKASHI Installers\          (next to the source)
rem     plugins\nokashi-link\dist\
rem     public\downloads\                    (served by the website after a push)
rem ===========================================================================
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "HERE=%~dp0"
rem same build folder as setup-windows.bat (already points at the live site) - no second JUCE download
set "BUILD=%LOCALAPPDATA%\NOKASHI\link-build"
set "SITE=https://audio-intelligence-platform.vercel.app"
set "SDK=C:\SDKs\aax-sdk"
set "LOG=%HERE%installer-log.txt"
set "CMAKE=C:\Program Files\CMake\bin\cmake.exe"
set "ISS=%HERE%installer\windows\NokashiPlugin.iss"
set "OUT=%HERE%dist"
set "SAVE=%HERE%..\NOKASHI Installers"
set "WEB=%HERE%..\..\public\downloads"
cd /d "%HERE%"
echo NOKASHI installers build - %DATE% %TIME% > "%LOG%"

if not exist "%CMAKE%" ( echo CMake missing - run setup-windows.bat first. & pause & exit /b 1 )

echo === 1/4 Inno Setup (free installer maker)
call :findiscc
if not defined ISCC winget install --id JRSoftware.InnoSetup -e --silent --accept-package-agreements --accept-source-agreements >> "%LOG%" 2>&1
call :findiscc
if not defined ISCC ( echo Inno Setup did not install - see installer-log.txt & pause & exit /b 1 )
echo    using "%ISCC%" >> "%LOG%"

echo === 2/4 Release build for %SITE% (quick - reuses the setup build)
set "AAXARG="
if exist "%SDK%\Interfaces" set "AAXARG=-DAAX_SDK_PATH=C:/SDKs/aax-sdk"
"%CMAKE%" -S "%HERE%." -B "%BUILD%" -G "Visual Studio 17 2022" -A x64 -DNOKASHI_SITE_URL=%SITE% -DNK_FX=ON %AAXARG% >> "%LOG%" 2>&1
if errorlevel 1 ( echo Configure failed - see installer-log.txt & pause & exit /b 1 )
"%CMAKE%" --build "%BUILD%" --config Release >> "%LOG%" 2>&1
if errorlevel 1 ( echo Build failed - see installer-log.txt & pause & exit /b 1 )

echo === 3/4 WebView2 runtime installer (for the NOKASHI Link window)
set "WV=%TEMP%\MicrosoftEdgeWebview2Setup.exe"
if not exist "%WV%" powershell -NoProfile -Command "Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile '%WV%'" >> "%LOG%" 2>&1

echo === 4/4 Making one installer per plugin
for /f "tokens=4 delims=( " %%v in ('findstr /c:"project(NOKASHI_LINK VERSION" "%HERE%CMakeLists.txt"') do set "FULLVER=%%v"
for /f "tokens=1,2 delims=." %%a in ("!FULLVER!") do set "VER=%%a.%%b"
if not exist "%SAVE%" mkdir "%SAVE%"
if not exist "%WEB%" mkdir "%WEB%"
set "FAILS=0"
call :one "NOKASHI Link"  Link  "NokashiLink_artefacts"    "7E3C2B1A-6E4D-4C8B-9B1E-5A0C4B11F2D1" "connects your DAW master to Mix Doctor Live" wv
call :one "NOKASHI EQ"    EQ    "fx\NokashiEQ_artefacts"    "2B8F6A10-3C4D-4E5F-8A9B-1C2D3E4F5A61" "equaliser"
call :one "NOKASHI Comp"  Comp  "fx\NokashiComp_artefacts"  "2B8F6A10-3C4D-4E5F-8A9B-1C2D3E4F5A62" "compressor"
call :one "NOKASHI Space" Space "fx\NokashiSpace_artefacts" "2B8F6A10-3C4D-4E5F-8A9B-1C2D3E4F5A63" "reverb"
call :one "NOKASHI Echo"  Echo  "fx\NokashiEcho_artefacts"  "2B8F6A10-3C4D-4E5F-8A9B-1C2D3E4F5A64" "delay"
echo.
if not "!FAILS!"=="0" ( echo !FAILS! installer^(s^) failed - see installer-log.txt & echo FAILED >> "%LOG%" ) else ( echo DONE >> "%LOG%" )
echo DONE - NOKASHI installers v!VER! are in:
echo    %SAVE%
echo    public\downloads   (push to put them on the website)
pause
exit /b

:findiscc
set "ISCC="
for %%d in ("%ProgramFiles(x86)%" "%ProgramFiles%" "%LOCALAPPDATA%\Programs") do if not defined ISCC if exist "%%~d\Inno Setup 6\ISCC.exe" set "ISCC=%%~d\Inno Setup 6\ISCC.exe"
exit /b

:one
set "WVARG="
if "%~6"=="wv" if exist "%WV%" set "WVARG=/DWebView2=%WV%"
echo    %~1 ...
"%ISCC%" /Q /DAppVersion=!VER! "/DPlugName=%~1" /DSlug=%~2 "/DArt=%~3" /DAppGuid=%~4 "/DBlurb=%~5" "/DBuild=%BUILD%" "/DOutDir=%OUT%" !WVARG! "%ISS%" >> "%LOG%" 2>&1
if errorlevel 1 ( echo      FAILED & set /a FAILS+=1 & exit /b )
copy /Y "%OUT%\NOKASHI-%~2-Windows.exe" "%SAVE%\NOKASHI-%~2-Windows.exe" >nul
copy /Y "%OUT%\NOKASHI-%~2-Windows.exe" "%WEB%\NOKASHI-%~2-Windows.exe" >nul
echo      NOKASHI-%~2-Windows.exe
echo    OK: NOKASHI-%~2-Windows.exe >> "%LOG%"
exit /b
