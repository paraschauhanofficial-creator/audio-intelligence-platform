; NOKASHI Plugins — Windows installer (Inno Setup 6, free: https://jrsoftware.org/isinfo.php)
;
;   iscc /DAppVersion=1.0 /DBuild="C:\path\to\cmake-build-dir" /DWebView2="C:\path\MicrosoftEdgeWebview2Setup.exe" NokashiLink.iss
;
; One installer for every free NOKASHI plugin (NOKASHI Link, EQ, Comp, Space, Echo); the user ticks which to install.
; Every format that was built goes to the standard folder, so every DAW finds it after a plug-in rescan:
;   VST3  → C:\Program Files\Common Files\VST3            (Ableton Live, FL Studio, Cubase/Nuendo, Studio One, REAPER, Bitwig, Reason, Cakewalk …)
;   CLAP  → C:\Program Files\Common Files\CLAP            (Bitwig, REAPER, FL Studio 2024+, Studio One 7)
;   AAX   → C:\Program Files\Common Files\Avid\Audio\Plug-Ins   (Pro Tools)
; NOKASHI Link's window needs the Microsoft Edge WebView2 Runtime (on Windows 11 and most Windows 10 PCs); added if missing.

#ifndef AppVersion
  #define AppVersion "1.0"
#endif
#ifndef Build
  #define Build "..\..\build"
#endif
#ifndef OutDir
  #define OutDir "..\..\dist"
#endif

[Setup]
AppId={{7E3C2B1A-6E4D-4C8B-9B1E-5A0C4B11F2D1}
AppName=NOKASHI Plugins
AppVersion={#AppVersion}
AppVerName=NOKASHI Plugins v{#AppVersion}
AppPublisher=NOKASHI STUDIOS
AppPublisherURL=https://audio-intelligence-platform.vercel.app
AppSupportURL=https://audio-intelligence-platform.vercel.app/projects/plugins
DefaultDirName={commonpf64}\NOKASHI STUDIOS\NOKASHI Plugins
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutDir}
OutputBaseFilename=NOKASHI-Plugins-Windows
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
UninstallDisplayName=NOKASHI Plugins
CloseApplications=no
SetupLogging=yes

[Messages]
WelcomeLabel2=This installs the free NOKASHI plugins v{#AppVersion}: NOKASHI Link (connects your DAW to Mix Doctor Live), EQ, Comp, Space (reverb) and Echo (delay).%n%nClose your DAW before you continue.

[Types]
Name: "full"; Description: "Every plugin (recommended)"
Name: "custom"; Description: "Choose plugins"; Flags: iscustom

[Components]
#ifexist AddBackslash(Build) + "NokashiLink_artefacts\Release\VST3\NOKASHI Link.vst3\Contents\x86_64-win\NOKASHI Link.vst3"
Name: "link"; Description: "Link — sends your master to Mix Doctor Live"; Types: full
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEQ_artefacts\Release\VST3\NOKASHI EQ.vst3\Contents\x86_64-win\NOKASHI EQ.vst3"
Name: "eq"; Description: "EQ — graphical EQ"; Types: full
#endif
#ifexist AddBackslash(Build) + "fx\NokashiComp_artefacts\Release\VST3\NOKASHI Comp.vst3\Contents\x86_64-win\NOKASHI Comp.vst3"
Name: "comp"; Description: "Comp — compressor"; Types: full
#endif
#ifexist AddBackslash(Build) + "fx\NokashiSpace_artefacts\Release\VST3\NOKASHI Space.vst3\Contents\x86_64-win\NOKASHI Space.vst3"
Name: "space"; Description: "Space — reverb"; Types: full
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEcho_artefacts\Release\VST3\NOKASHI Echo.vst3\Contents\x86_64-win\NOKASHI Echo.vst3"
Name: "echo"; Description: "Echo — delay"; Types: full
#endif

[Files]
#ifexist AddBackslash(Build) + "NokashiLink_artefacts\Release\VST3\NOKASHI Link.vst3\Contents\x86_64-win\NOKASHI Link.vst3"
Source: "{#Build}\NokashiLink_artefacts\Release\VST3\NOKASHI Link.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI Link.vst3"; Components: link; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "NokashiLink_artefacts\Release\CLAP\NOKASHI Link.clap"
Source: "{#Build}\NokashiLink_artefacts\Release\CLAP\NOKASHI Link.clap"; DestDir: "{commoncf64}\CLAP"; Components: link; Flags: ignoreversion
#endif
#ifexist AddBackslash(Build) + "NokashiLink_artefacts\Release\AAX\NOKASHI Link.aaxplugin\Contents\x64\NOKASHI Link.aaxplugin"
Source: "{#Build}\NokashiLink_artefacts\Release\AAX\NOKASHI Link.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI Link.aaxplugin"; Components: link; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEQ_artefacts\Release\VST3\NOKASHI EQ.vst3\Contents\x86_64-win\NOKASHI EQ.vst3"
Source: "{#Build}\fx\NokashiEQ_artefacts\Release\VST3\NOKASHI EQ.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI EQ.vst3"; Components: eq; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEQ_artefacts\Release\CLAP\NOKASHI EQ.clap"
Source: "{#Build}\fx\NokashiEQ_artefacts\Release\CLAP\NOKASHI EQ.clap"; DestDir: "{commoncf64}\CLAP"; Components: eq; Flags: ignoreversion
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEQ_artefacts\Release\AAX\NOKASHI EQ.aaxplugin\Contents\x64\NOKASHI EQ.aaxplugin"
Source: "{#Build}\fx\NokashiEQ_artefacts\Release\AAX\NOKASHI EQ.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI EQ.aaxplugin"; Components: eq; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiComp_artefacts\Release\VST3\NOKASHI Comp.vst3\Contents\x86_64-win\NOKASHI Comp.vst3"
Source: "{#Build}\fx\NokashiComp_artefacts\Release\VST3\NOKASHI Comp.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI Comp.vst3"; Components: comp; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiComp_artefacts\Release\CLAP\NOKASHI Comp.clap"
Source: "{#Build}\fx\NokashiComp_artefacts\Release\CLAP\NOKASHI Comp.clap"; DestDir: "{commoncf64}\CLAP"; Components: comp; Flags: ignoreversion
#endif
#ifexist AddBackslash(Build) + "fx\NokashiComp_artefacts\Release\AAX\NOKASHI Comp.aaxplugin\Contents\x64\NOKASHI Comp.aaxplugin"
Source: "{#Build}\fx\NokashiComp_artefacts\Release\AAX\NOKASHI Comp.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI Comp.aaxplugin"; Components: comp; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiSpace_artefacts\Release\VST3\NOKASHI Space.vst3\Contents\x86_64-win\NOKASHI Space.vst3"
Source: "{#Build}\fx\NokashiSpace_artefacts\Release\VST3\NOKASHI Space.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI Space.vst3"; Components: space; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiSpace_artefacts\Release\CLAP\NOKASHI Space.clap"
Source: "{#Build}\fx\NokashiSpace_artefacts\Release\CLAP\NOKASHI Space.clap"; DestDir: "{commoncf64}\CLAP"; Components: space; Flags: ignoreversion
#endif
#ifexist AddBackslash(Build) + "fx\NokashiSpace_artefacts\Release\AAX\NOKASHI Space.aaxplugin\Contents\x64\NOKASHI Space.aaxplugin"
Source: "{#Build}\fx\NokashiSpace_artefacts\Release\AAX\NOKASHI Space.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI Space.aaxplugin"; Components: space; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEcho_artefacts\Release\VST3\NOKASHI Echo.vst3\Contents\x86_64-win\NOKASHI Echo.vst3"
Source: "{#Build}\fx\NokashiEcho_artefacts\Release\VST3\NOKASHI Echo.vst3\*"; DestDir: "{commoncf64}\VST3\NOKASHI Echo.vst3"; Components: echo; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEcho_artefacts\Release\CLAP\NOKASHI Echo.clap"
Source: "{#Build}\fx\NokashiEcho_artefacts\Release\CLAP\NOKASHI Echo.clap"; DestDir: "{commoncf64}\CLAP"; Components: echo; Flags: ignoreversion
#endif
#ifexist AddBackslash(Build) + "fx\NokashiEcho_artefacts\Release\AAX\NOKASHI Echo.aaxplugin\Contents\x64\NOKASHI Echo.aaxplugin"
Source: "{#Build}\fx\NokashiEcho_artefacts\Release\AAX\NOKASHI Echo.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\NOKASHI Echo.aaxplugin"; Components: echo; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifdef WebView2
Source: "{#WebView2}"; DestDir: "{tmp}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: deleteafterinstall; Check: NeedsWebView2
#endif

[Run]
#ifdef WebView2
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing the Microsoft Edge WebView2 Runtime (for the NOKASHI Link window)…"; Check: NeedsWebView2; Flags: waituntilterminated
#endif
Filename: "https://audio-intelligence-platform.vercel.app/projects/plugins?installed=link"; Description: "Open the setup guide"; Flags: postinstall shellexec nowait skipifsilent

[Code]
function NeedsWebView2: Boolean;
var v: String;
begin
  // only NOKASHI Link uses a web view; Microsoft's documented check: a non-empty, non-0.0.0.0 "pv" value means installed
  Result := WizardIsComponentSelected('link') and not (
    (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
    WizardForm.FinishedLabel.Caption :=
      'The NOKASHI plugins are installed.' + #13#10#13#10 +
      '1. Open your DAW and rescan plug-ins if it asks.' + #13#10 +
      '2. NOKASHI Link: last insert on your master - open its window, sign in once, press play.' + #13#10 +
      '3. EQ, Comp, Space and Echo: insert them on any track, bus or the master.';
end;
