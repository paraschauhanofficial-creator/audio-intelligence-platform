# NOKASHI Link

A small plugin for the **master** of your DAW. It connects your mix to **Mix Doctor Live**:

- **Only the master is measured.** Other sounds on the computer (YouTube, notifications) can't get into the readings.
- **The DAW's own details come with the audio:** session title, tempo, time signature, play/stop, playhead and loop range.
  The whole-song map then knows exactly where you are, and Loop focus uses your DAW's loop instead of guessing it.
- **The plugin window is Mix Doctor Live.** It shows the same page as the website, with every score, meter, the song map, loop focus,
  playback check, heat map and change log. You can open the page in a normal browser tab at the same time, for example on a second screen.

Audio passes through untouched. Nothing is uploaded: the analysis runs in the page on your own computer.

| | |
|---|---|
| Formats | AAX (Pro Tools), VST3 (Windows / macOS), AU (macOS) |
| Insert | last insert on the **Master Fader** (in Pro Tools master inserts are post-fader, so it measures after your limiter) |
| Browser link | WebSocket on `127.0.0.1:47811`, accepts only pages from your NOKASHI site or `localhost` |
| Settings | `%APPDATA%\NOKASHI\link-settings.json` (Windows) · `~/Library/Application Support/NOKASHI/link-settings.json` (macOS) |

## Works in every DAW

| DAW | Format the installer adds |
|---|---|
| Pro Tools | AAX (needs the Avid SDK at build time + PACE signing for retail Pro Tools) |
| Logic Pro, GarageBand | AU (macOS) |
| Ableton Live, FL Studio, Cubase, Nuendo, Studio One, Reason, Cakewalk, Digital Performer, Luna | VST3 (and AU on macOS where the DAW uses it) |
| Bitwig, REAPER, FL Studio 2024+, Studio One 7 | VST3, plus CLAP when built with `-DNK_CLAP=ON` |

- Any master: mono, stereo or surround (5.1, 7.1, Atmos beds); Logic's mono → stereo too. Mix Doctor hears L/R.
- Any sample rate (44.1–192 kHz) and buffer size; zero latency; audio untouched.
- The playhead works whether the host reports it in seconds, samples or only quarter notes.
- The session name is read from the DAW's window title: Pro Tools, Logic, GarageBand, Ableton, FL Studio, Cubase, Nuendo,
  Studio One, REAPER, Bitwig, Reason, Cakewalk, Digital Performer, Luna, Waveform, Mixbus, Ardour, Audition, Samplitude.

## NOKASHI EQ, Comp, Space and Echo (fx/)

The NOKASHI DAW's own effects as free plugins, built by the same CMake project (`-DNK_FX=OFF` skips them):

| Plugin | What it is | Port of |
|---|---|---|
| NOKASHI EQ | low cut · low shelf · low-mid bell · mid bell · high shelf · high cut, live curve with numbered points | the DAW channel EQ (Web Audio biquad formulas) |
| NOKASHI Comp | soft-knee feed-forward compressor, transfer curve, GR meter, parallel mix, sidechain HPF | `nk-comp` in public/worklets/nokashi-dsp.js |
| NOKASHI Space | generated-impulse reverb: Room, Chamber, Plate, Hall, Airy, Cosmic (mode loads its preset) | src/intelligence/daw/reverb.ts |
| NOKASHI Echo | stereo delay: tempo sync from the DAW (1/1…1/32, dotted, triplet), ping-pong, filters + warmth in the loop, modulation, width | buildDelay/applyDelay in src/intelligence/daw/graph.ts |

One source (`fx/Source/FxProcessor.*`, `FxEditor.*`, `FxDsp.h`), `NK_FX_KIND` picks the plugin. Mono or stereo, zero latency,
state saved with the session, double-click a knob to reset it. Tested in the cloud on Linux (VST3): EQ gains, compressor
gain reduction, reverb decay, echo times/feedback and ping-pong all measured as expected.

## Installers for users (free download on /projects/plugins)

| | |
|---|---|
| Windows | `build-installer-windows.bat` (one click, uses free Inno Setup) → `dist\NOKASHI-Link-Windows.exe`, also copied to `public\downloads\` so the website serves it after a push. Script: `installer/windows/NokashiLink.iss` |
| macOS | `installer/mac/build-pkg.sh <cmake build folder> <version>` → `NOKASHI-Plugins-macOS.pkg` (needs a Mac, or use GitHub Actions) |
| Both, automatically | GitHub Actions workflow `.github/workflows/nokashi-link.yml` on free Windows + macOS runners: Actions → Run workflow, or push a tag `link-v1.0` to publish a Release |

The installers put each format in the standard folder (VST3 / CLAP / AAX on Windows; AU / VST3 / CLAP / AAX on macOS),
add the WebView2 runtime on Windows if it's missing, and clear the download quarantine + refresh Audio Units on macOS.
The plugin is built with the live site address, so it connects with no setup.

**Unsigned builds:** Windows SmartScreen shows "More info → Run anyway"; macOS asks to allow the installer once
(right-click → Open). Signing removes these: a Windows code-signing certificate, and an Apple Developer ID ($99/year)
for signing + notarising (the macOS script and workflow already support it through secrets).

**Version:** `project(NOKASHI_LINK VERSION 1.0.0 …)` in CMakeLists.txt — minor update +0.1, major +1.0 — and keep
`link` in `src/lib/versions.ts` the same.

## Build on Windows

1. Install **Visual Studio 2022** (workload "Desktop development with C++"), **CMake 3.22+** and **Git**.
2. Install the **WebView2 SDK** package that JUCE uses for the plugin window. In PowerShell:
   ```powershell
   Register-PackageSource -provider NuGet -name nugetRepository -location https://www.nuget.org/api/v2
   Install-Package Microsoft.Web.WebView2 -Scope CurrentUser -RequiredVersion 1.0.1901.177 -Source nugetRepository
   ```
3. For Pro Tools, get the **AAX SDK**. Sign up at <https://developer.avid.com/aax>, download the SDK, and unzip it (for example to `C:\SDKs\aax-sdk`).
4. Build from this folder:
   ```powershell
   cmake -B build -G "Visual Studio 17 2022" -A x64 -DNOKASHI_SITE_URL=https://your-nokashi-site -DAAX_SDK_PATH=C:/SDKs/aax-sdk
   cmake --build build --config Release
   ```
   JUCE is downloaded automatically the first time. Leave out `-DAAX_SDK_PATH` to build only the VST3.
5. Install:
   - AAX: copy `build\NokashiLink_artefacts\Release\AAX\NOKASHI Link.aaxplugin` to `C:\Program Files\Common Files\Avid\Audio\Plug-Ins`
   - VST3: copy `build\NokashiLink_artefacts\Release\VST3\NOKASHI Link.vst3` to `C:\Program Files\Common Files\VST3`

### Pro Tools needs a signed AAX

Retail Pro Tools only loads AAX plugins that are signed with PACE's signing tools.

- **Signing tools:** Avid provides them free to registered AAX developers. Email Avid's developer team (devauth@avid.com) to ask for the PACE / Eden signing tools. You need an iLok.
- **Signing steps:** the exact steps are covered by Avid's developer agreement, so follow the PACE documentation you receive.
- **Before it's signed:** you can test the unsigned plugin in **Pro Tools Developer**, which you can request from Avid.

## Build on macOS

```bash
cmake -B build -G Xcode -DNOKASHI_SITE_URL=https://your-nokashi-site -DAAX_SDK_PATH=~/SDKs/aax-sdk
cmake --build build --config Release
```

This builds AU, VST3 and (with the SDK) AAX as universal binaries. To give it to other people, sign and notarise it with your Apple Developer ID. The AAX also needs PACE signing, as on Windows.

## Use

1. Put **NOKASHI Link** last on the Master Fader.
2. Open the plugin window. The first time, enter your NOKASHI site address; it's saved for next time.
   The window opens **Mix Doctor → Live** and connects by itself.
3. To use a browser tab instead, or as well, open Mix Doctor on your site, choose **Live from your DAW**, then **Connect NOKASHI Link**.
   Chrome may ask to allow access to devices on your local network: allow it, because that is the plugin on your own computer.

**Session title:** plugins aren't told the session name, so NOKASHI Link reads it from the DAW's own window titles.
Pro Tools uses "Edit: …" and "Mix: …"; Logic, Cubase, Studio One, Reaper and Live are recognised too. Each session keeps its own whole-song map.

**Several instances:** only one instance can serve browser tabs (port 47811). Every instance's own window always works.

## How it's built

| File | What it does |
|---|---|
| `Source/LinkProcessor.*` | Pass-through processor. Copies the master into a lock-free FIFO with the transport of each block. A sender thread packs ~40 ms chunks (16-bit PCM plus a JSON header) for the window and the WebSocket. |
| `Source/LinkEditor.*` | The window: a JUCE `WebBrowserComponent` (WebView2 / WKWebView) showing the site, with the setup page when no address is set or the site can't be reached. |
| `Source/LinkServer.*`, `Source/Sha1.h` | Minimal send-only WebSocket server with an Origin check. |
| `Source/HostWindow*` | Session title from the DAW's window titles (Windows `EnumWindows`, macOS `NSApp windows`). |

**Message format** (the same over both routes): `[u32 LE header length][header JSON][int16 LE interleaved stereo PCM]`.
The header is `{v, sr, ch, n, seq, play, ht, bpm, num, den, loop}`:
- `ht` is the DAW time of the first sample in seconds.
- `loop` is `[start, end]` in seconds while loop playback is on.

Session details are sent as text: `{"type":"session","host","session","track","sr","plugin"}`.
The page side is `src/intelligence/compare/link.ts`, plus the `nk-link-src` worklet in `public/worklets/nokashi-dsp.js`.
