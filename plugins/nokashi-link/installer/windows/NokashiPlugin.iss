; NOKASHI single-plugin Windows installer (Inno Setup 6, free).
; One installer per plugin. build-installer-windows.bat runs it five times:
;   iscc /DPlugName="NOKASHI EQ" /DSlug=EQ /DArt="fx\NokashiEQ_artefacts" /DAppGuid=... /DBuild=... /DOutDir=... NokashiPlugin.iss
; Installs every format that was built into the standard folders:
;   VST3 -> C:\Program Files\Common Files\VST3   AAX -> ...\Avid\Audio\Plug-Ins   CLAP -> ...\CLAP

#ifndef AppVersion
  #define AppVersion "1.0"
#endif
#ifndef Blurb
  #define Blurb "a free plugin by NOKASHI STUDIOS"
#endif
#define Rel AddBackslash(Build) + Art + "\Release\"

[Setup]
AppId={{{#AppGuid}}
AppName={#PlugName}
AppVersion={#AppVersion}
AppVerName={#PlugName} v{#AppVersion}
AppPublisher=NOKASHI STUDIOS
AppPublisherURL=https://audio-intelligence-platform.vercel.app
AppSupportURL=https://audio-intelligence-platform.vercel.app/projects/plugins
DefaultDirName={commonpf64}\NOKASHI STUDIOS\{#PlugName}
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutDir}
OutputBaseFilename=NOKASHI-{#Slug}-Windows
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
UninstallDisplayName={#PlugName}
CloseApplications=no

[Messages]
WelcomeLabel2=This installs {#PlugName} v{#AppVersion} - {#Blurb}.%n%nClose your DAW before you continue.

[InstallDelete]
Type: filesandordirs; Name: "{commoncf64}\Avid\Audio\Plug-Ins (Unused)\{#PlugName}.aaxplugin"

[Files]
#ifexist Rel + "VST3\" + PlugName + ".vst3\Contents\x86_64-win\" + PlugName + ".vst3"
Source: "{#Rel}VST3\{#PlugName}.vst3\*"; DestDir: "{commoncf64}\VST3\{#PlugName}.vst3"; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist Rel + "AAX\" + PlugName + ".aaxplugin\Contents\x64\" + PlugName + ".aaxplugin"
Source: "{#Rel}AAX\{#PlugName}.aaxplugin\*"; DestDir: "{commoncf64}\Avid\Audio\Plug-Ins\{#PlugName}.aaxplugin"; Flags: ignoreversion recursesubdirs createallsubdirs
#endif
#ifexist Rel + "CLAP\" + PlugName + ".clap"
Source: "{#Rel}CLAP\{#PlugName}.clap"; DestDir: "{commoncf64}\CLAP"; Flags: ignoreversion
#endif
#ifdef WebView2
Source: "{#WebView2}"; DestDir: "{tmp}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: deleteafterinstall; Check: NeedsWebView2
#endif

[Run]
#ifdef WebView2
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing the Microsoft Edge WebView2 Runtime (for the plugin window)..."; Check: NeedsWebView2; Flags: waituntilterminated
#endif

[Code]
function NeedsWebView2: Boolean;
var v: String;
begin
  Result := not (
    (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0')));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
    WizardForm.FinishedLabel.Caption :=
      '{#PlugName} is installed.' + #13#10#13#10 +
      'Open your DAW and rescan plug-ins if it asks, then insert {#PlugName}.' + #13#10 +
      'Pro Tools: the AAX loads in Pro Tools Developer until it is PACE-signed.';
end;
