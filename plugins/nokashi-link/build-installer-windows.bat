@echo off
setlocal EnableExtensions EnableDelayedExpansion
rem ===========================================================================
rem  NOKASHI Link - build the Windows INSTALLER for users (NOKASHI-Link-Windows.exe)
rem  Run setup-windows.bat once first (it installs CMake, the C++ tools and WebView2).
rem  This makes a Release build pointing at the live site, packs VST3 (+ AAX when
rem  the SDK is in C:\SDKs\aax-sdk) into one installer and puts it in:
rem     plugins\nokashi-link\dist\NOKASHI-Link-Windows.exe
rem     public\downloads\NOKASHI-Link-Windows.exe   (served by the website after a push)
rem ===========================================================================
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "HERE=%~dp0"
set "BUILD=%LOCALAPPDATA%\NOKASHI\link-release"
set "SITE=https://audio-intelligence-platform.vercel.app"
set "SDK=C:\SDKs\aax-sdk"
set "LOG=%HERE%installer-log.txt"
set "CMAKE=C:\Program Files\CMake\bin\cmake.exe"
set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
cd /d "%HERE%"
echo NOKASHI Link installer build - %DATE% %TIME% > "%LOG%"

if not exist "%CMAKE%" ( echo CMake missing - run setup-windows.bat first. & pause & exit /b 1 )

echo === 1/4 Inno Setup (free installer maker)
if not exist "%ISCC%" winget install --id JRSoftware.InnoSetup -e --silent --accept-package-agreements --accept-source-agreements >> "%LOG%" 2>&1
if not exist "%ISCC%" ( echo Inno Setup did not install - see installer-log.txt & pause & exit /b 1 )

echo === 2/4 Release build for %SITE%
set "AAXARG="
if exist "%SDK%\Interfaces" set "AAXARG=-DAAX_SDK_PATH=C:/SDKs/aax-sdk"
"%CMAKE%" -S "%HERE%." -B "%BUILD%" -G "Visual Studio 17 2022" -A x64 -DNOKASHI_SITE_URL=%SITE% %AAXARG% >> "%LOG%" 2>&1
if errorlevel 1 ( echo Configure failed - see installer-log.txt & pause & exit /b 1 )
"%CMAKE%" --build "%BUILD%" --config Release >> "%LOG%" 2>&1
if errorlevel 1 ( echo Build failed - see installer-log.txt & pause & exit /b 1 )

echo === 3/4 WebView2 runtime installer (added only on PCs that don't have it)
set "WV=%TEMP%\MicrosoftEdgeWebview2Setup.exe"
powershell -NoProfile -Command "Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile '%WV%'" >> "%LOG%" 2>&1

echo === 4/4 Making the installer
for /f "tokens=4 delims=( " %%v in ('findstr /c:"project(NOKASHI_LINK VERSION" "%HERE%CMakeLists.txt"') do set "FULLVER=%%v"
for /f "tokens=1,2 delims=." %%a in ("!FULLVER!") do set "VER=%%a.%%b"
"%ISCC%" /DAppVersion=!VER! "/DArt=%BUILD%\NokashiLink_artefacts\Release" "/DOutDir=%HERE%dist" "/DWebView2=%WV%" "%HERE%installer\windows\NokashiLink.iss" >> "%LOG%" 2>&1
if errorlevel 1 ( echo Installer failed - see installer-log.txt & pause & exit /b 1 )
if not exist "%HERE%..\..\public\downloads" mkdir "%HERE%..\..\public\downloads"
copy /Y "%HERE%dist\NOKASHI-Link-Windows.exe" "%HERE%..\..\public\downloads\NOKASHI-Link-Windows.exe" >nul
echo.
echo DONE - NOKASHI Link v!VER! installer:
echo    %HERE%dist\NOKASHI-Link-Windows.exe
echo    public\downloads\NOKASHI-Link-Windows.exe  (push to put it on the website)
pause
