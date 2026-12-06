; NOKASHI Link — Windows installer (Inno Setup 6, free: https://jrsoftware.org/isinfo.php)
;
;   iscc /DAppVersion=1.0 /DArt="C:\path\to\NokashiLink_artefacts\Release" /DWebView2="C:\path\MicrosoftEdgeWebview2Setup.exe" NokashiLink.iss
;
; Installs every format that was built into the standard folders, so every DAW finds it after a plug-in rescan:
;   VST3  → C:\Program Files\Common Files\VST3            (Ableton Live, FL Studio, Cubase/Nuendo, Studio One, REAPER, Bitwig, Reason, Cakewalk …)
;   CLAP  → C:\Program Files\Common Files\CLAP            (Bitwig, REAPER, FL Studio 2024+, Studio One 7)
;   AAX   → C:\Program Files\Common Files\Avid\Audio\Plug-Ins   (Pro Tools)
; The plugin window needs the Microsoft Edge WebView2 Runtime (already on Windows 11 and most Windows 10 PCs);
; if it's missing the installer adds it.

#ifndef AppVersion
  #define AppVersion "1.0"
#endif
#ifndef Art
  #define Art "..\..\build\NokashiLink_artefacts\Release"
#endif
#ifndef OutDir
  #define OutDir "..\..\dist"
#endif

[Setup]
AppId={{7E3C2B1A-6E4D-4C8B-9B1E-5A0C4B11F2D1}
AppName=NOKASHI Link
AppVersion={#AppVersion}
AppVerName=NOKASHI Link v{#AppVersion}
AppPublisher=NOKASHI STUDIOS
AppPublisherURL=https://audio-intelligence-platform.vercel.app
AppSupportURL=https://audio-intelligence-platform.vercel.app/projects/plugins
DefaultDirName={commonpf64}\NOKASHI STUDIOS\NOKASHI Link
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutDir}
OutputBaseFilename=NOKASHI-Link-Windows
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
UninstallDisplayName=NOKASHI Link
CloseApplications=no
SetupLogging=yes

[Messages]
WelcomeLabel2=This installs NOKASHI Link v{#AppVersion} — the free master-bus plugin that connects your DAW to Mix Doctor Live.%n%nClose your DAW before you continue.

[Types]
Name: "full"; Description: "Every format (recommended)"
Name: "custom"; Description: "Choose formats"; Flags: iscustom

[Components]
Name: "vst3"; Description: "VST3 — Ableton Live, FL Studio, Cubase, Nuendo, Studio One, REAPER, Bitwig, Reason, Cakewalk"; Types: full custom
#ifexist AddBackslash(Art) + "CLAP\NOKASHI Link.clap"
Name: "clap"; Description: "CLAP — Bitwig, REAPER, FL Studio 2024+, Studio One 7"; Types: full
#endif
#ifexist AddBackslash(Art) + "AAX\NOKASHI Link.aaxplugin\Contents\x64\NOKASHI Link.aaxplugin"
Name: "aax"; Description: "AAX — Pro Tools"; Types: full
#endif

[Files]
Source: "{#Art}\VST3\NOKASHI Link.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI Link.vst3"; Components: vst3; Flags: ignoreversion recursesubdirs createallsubdirs
#ifexist AddBackslash(Art) + "CLAP\NOKASHI Link.clap"
Source: "{#Art}\CLAP\NOKASHI Link.clap"; DestDir: "{commoncf64}\CLAP"; Components: clap; Flags: ignoreversion
#endif
#ifexist AddBackslash(Art) + "AAX\NOKASHI Link.aaxplugin\Contents\x64\NOKASHI Link.aaxplugin"
Source: "{#Art}\AAX\NOKASHI Link.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI Link.aaxplugin"; Components: aax; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifdef WebView2
Source: "{#WebView2}"; DestDir: "{tmp}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: deleteafterinstall; Check: NeedsWebView2
#endif

[Run]
#ifdef WebView2
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing the Microsoft Edge WebView2 Runtime (for the plugin window)…"; Check: NeedsWebView2; Flags: waituntilterminated
#endif
Filename: "https://audio-intelligence-platform.vercel.app/projects/plugins?installed=link"; Description: "Open the setup guide (put it last on your master)"; Flags: postinstall shellexec nowait skipifsilent

[Code]
function NeedsWebView2: Boolean;
var v: String;
begin
  // Microsoft's documented check: a non-empty, non-0.0.0.0 "pv" value means the runtime is installed
  Result := not (
    (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
    WizardForm.FinishedLabel.Caption :=
      'NOKASHI Link is installed.' + #13#10#13#10 +
      '1. Open your DAW and rescan plug-ins if it asks.' + #13#10 +
      '2. Put NOKASHI Link as the LAST insert on your master.' + #13#10 +
      '3. Open the plugin window, sign in once, and press play - Mix Doctor Live connects by itself.';
end;
