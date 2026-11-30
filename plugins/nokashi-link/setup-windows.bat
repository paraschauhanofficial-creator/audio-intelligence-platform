@echo off
setlocal EnableExtensions EnableDelayedExpansion
rem ===========================================================================
rem  NOKASHI Link - one-click setup for Windows
rem  Installs CMake, the Visual Studio 2022 C++ Build Tools and the WebView2
rem  package, unzips Pro Tools Developer from Downloads, builds the AAX + VST3
rem  plugin and copies it into the Avid and VST3 plug-in folders.
rem  Progress is written to setup-log.txt next to this file.
rem ===========================================================================

rem --- run as administrator (Windows asks once) ---
net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

set "HERE=%~dp0"
rem build outside the web project, so the dev server never sees the JUCE build tree
set "BUILD=%LOCALAPPDATA%\NOKASHI\link-build"
set "LOG=%HERE%setup-log.txt"
set "SDK=C:\SDKs\aax-sdk"
set "SITE=http://localhost:3000"
cd /d "%HERE%"
echo NOKASHI Link setup - %DATE% %TIME% > "%LOG%"

call :step "1/7 Checking the AAX SDK"
if not exist "%SDK%\Interfaces" (
  call :fail "AAX SDK not found in %SDK% (the Interfaces folder is missing)"
  goto :end
)
call :ok "AAX SDK found"

call :step "2/7 Allowing long file paths (needed for the Pro Tools Developer zip)"
reg add HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f >> "%LOG%" 2>&1
call :ok "long paths on"

call :step "3/7 Installing CMake"
set "CMAKE=C:\Program Files\CMake\bin\cmake.exe"
if exist "%CMAKE%" (
  call :ok "CMake already installed"
) else (
  winget install --id Kitware.CMake -e --silent --accept-package-agreements --accept-source-agreements >> "%LOG%" 2>&1
  if not exist "%CMAKE%" ( call :fail "CMake did not install" & goto :end )
  call :ok "CMake installed"
)

call :step "4/7 Installing the Visual Studio 2022 C++ Build Tools (large download, can take 10-30 minutes)"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "HAVEVC="
if exist "%VSWHERE%" (
  for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "HAVEVC=%%i"
)
if defined HAVEVC (
  call :ok "C++ build tools already installed: !HAVEVC!"
) else (
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --silent --accept-package-agreements --accept-source-agreements --override "--wait --quiet --norestart --nocache --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended" >> "%LOG%" 2>&1
  if exist "%VSWHERE%" (
    for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "HAVEVC=%%i"
  )
  if not defined HAVEVC ( call :fail "C++ build tools did not install" & goto :end )
  call :ok "C++ build tools installed: !HAVEVC!"
)

call :step "5/7 Installing the WebView2 package (for the plugin window)"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; if (-not (Get-PackageSource -Name nugetRepository -ErrorAction SilentlyContinue)) { Register-PackageSource -ProviderName NuGet -Name nugetRepository -Location https://www.nuget.org/api/v2 -Force | Out-Null }; if (-not (Get-Package -Name Microsoft.Web.WebView2 -RequiredVersion 1.0.1901.177 -ErrorAction SilentlyContinue)) { Install-Package Microsoft.Web.WebView2 -Scope CurrentUser -RequiredVersion 1.0.1901.177 -Source nugetRepository -Force | Out-Null }; 'WebView2 package ready'" >> "%LOG%" 2>&1
if errorlevel 1 ( call :fail "WebView2 package did not install" & goto :end )
call :ok "WebView2 package ready"

call :step "6/7 Building NOKASHI Link (the first build downloads JUCE)"
"%CMAKE%" -S "%HERE%." -B "%BUILD%" -G "Visual Studio 17 2022" -A x64 -DNOKASHI_SITE_URL=%SITE% -DAAX_SDK_PATH=C:/SDKs/aax-sdk >> "%LOG%" 2>&1
if errorlevel 1 ( call :fail "configure step failed - see setup-log.txt" & goto :end )
"%CMAKE%" --build "%BUILD%" --config Release >> "%LOG%" 2>&1
if errorlevel 1 ( call :fail "build failed - see setup-log.txt" & goto :end )
call :ok "plugin built"

call :step "7/7 Installing the plugin and unzipping Pro Tools Developer"
set "AAX=%BUILD%\NokashiLink_artefacts\Release\AAX\NOKASHI Link.aaxplugin"
set "VST=%BUILD%\NokashiLink_artefacts\Release\VST3\NOKASHI Link.vst3"
if exist "%AAX%" (
  xcopy /E /I /Y "%AAX%" "%CommonProgramFiles%\Avid\Audio\Plug-Ins\NOKASHI Link.aaxplugin" >> "%LOG%" 2>&1
  call :ok "AAX copied to %CommonProgramFiles%\Avid\Audio\Plug-Ins"
) else (
  call :fail "AAX file not found after the build"
)
if exist "%VST%" (
  xcopy /E /I /Y "%VST%" "%CommonProgramFiles%\VST3\NOKASHI Link.vst3" >> "%LOG%" 2>&1
  call :ok "VST3 copied to %CommonProgramFiles%\VST3"
)

set "PTZIP="
for %%z in ("%USERPROFILE%\Downloads\*Pro*Tools*Dev*.zip" "%USERPROFILE%\Downloads\*ProTools*Dev*.zip" "%USERPROFILE%\Downloads\*Pro_Tools*.zip") do if not defined PTZIP set "PTZIP=%%~fz"
if not defined PTZIP (
  call :ok "no Pro Tools Developer zip found in Downloads - skipped"
) else (
  if not exist "C:\PT" mkdir "C:\PT"
  echo Unzipping "!PTZIP!" to C:\PT ... >> "%LOG%"
  tar -xf "!PTZIP!" -C "C:\PT" >> "%LOG%" 2>&1
  if errorlevel 1 ( call :fail "could not unzip Pro Tools Developer" ) else ( call :ok "Pro Tools Developer unzipped to C:\PT" & start "" explorer "C:\PT" )
)

call "%HERE%export-to-library.bat" quiet >> "%LOG%" 2>&1
call :ok "copied into the NOKASHI Studios plugin library"

call :step "DONE"
echo ALL DONE >> "%LOG%"

:end
echo.
echo Finished. The full log is in "%LOG%".
pause
exit /b

:step
echo.
echo === %~1
echo. >> "%LOG%"
echo === %~1 >> "%LOG%"
exit /b
:ok
echo     OK: %~1
echo     OK: %~1 >> "%LOG%"
exit /b
:fail
echo     FAILED: %~1
echo     FAILED: %~1 >> "%LOG%"
exit /b
