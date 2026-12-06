#!/bin/bash
# NOKASHI Plugins — macOS installer (.pkg): NOKASHI Link + the free EQ, Comp, Space and Echo.
#
#   installer/mac/build-pkg.sh <cmake build folder> <version> [output folder]
#
# Installs every format that was built into the standard folders, so every DAW finds it after a rescan:
#   AU   → /Library/Audio/Plug-Ins/Components      (Logic Pro, GarageBand, Ableton Live, Digital Performer, Luna)
#   VST3 → /Library/Audio/Plug-Ins/VST3            (Ableton Live, Cubase/Nuendo, Studio One, REAPER, Bitwig, FL Studio, Reason)
#   CLAP → /Library/Audio/Plug-Ins/CLAP            (Bitwig, REAPER, FL Studio 2024+, Studio One 7)
#   AAX  → /Library/Application Support/Avid/Audio/Plug-Ins   (Pro Tools)
#
# Signing: with MAC_APP_IDENTITY / MAC_INSTALLER_IDENTITY (Developer ID) set, bundles and the pkg are signed,
# and with NOTARY_APPLE_ID / NOTARY_PASSWORD / NOTARY_TEAM_ID the pkg is notarised. Without them the bundles
# are ad-hoc signed (needed on Apple silicon) and the pkg is unsigned: macOS then asks the user to allow it once.
set -euo pipefail
BUILD="${1:?cmake build folder}"; VER="${2:-1.0}"; OUT="${3:-$(pwd)/dist}"
HERE="$(cd "$(dirname "$0")" && pwd)"
chmod +x "$HERE/scripts/"* 2>/dev/null || true   # Windows checkouts lose the executable bit
WORK="$(mktemp -d)"; mkdir -p "$OUT"
APP_ID="${MAC_APP_IDENTITY:--}"

sign() { codesign --force --deep --timestamp --options runtime -s "$APP_ID" "$1" 2>/dev/null || codesign --force --deep -s - "$1"; }

CHOICES=""; OUTLINE=""
add() {   # add <id> <bundle path> <install location> <title> <description>
  local id="$1" src="$2" loc="$3" title="$4" desc="$5"
  [ -e "$src" ] || return 0
  local root="$WORK/root-$id"; mkdir -p "$root"
  ditto "$src" "$root/$(basename "$src")"
  sign "$root/$(basename "$src")"
  pkgbuild --root "$root" --install-location "$loc" --identifier "studio.nokashi.$id" --version "$VER" \
           --scripts "$HERE/scripts" "$WORK/$id.pkg" >/dev/null
  OUTLINE+="    <line choice=\"$id\"/>"$'\n'
  CHOICES+="  <choice id=\"$id\" title=\"$title\" description=\"$desc\"><pkg-ref id=\"studio.nokashi.$id\"/></choice>"$'\n'
  CHOICES+="  <pkg-ref id=\"studio.nokashi.$id\" version=\"$VER\" onConclusion=\"none\">$id.pkg</pkg-ref>"$'\n'
  echo "  + $title"
}

echo "Packing NOKASHI Plugins v$VER"
for spec in "link|NokashiLink|NOKASHI Link" "eq|fx/NokashiEQ|NOKASHI EQ" "comp|fx/NokashiComp|NOKASHI Comp" "space|fx/NokashiSpace|NOKASHI Space" "echo|fx/NokashiEcho|NOKASHI Echo"; do
  IFS="|" read -r id dir name <<< "$spec"
  ART="$BUILD/${dir}_artefacts/Release"
  add "$id-au"   "$ART/AU/$name.component"  "/Library/Audio/Plug-Ins/Components" "$name (AU)"   "Logic Pro, GarageBand, Ableton Live, Digital Performer, Luna"
  add "$id-vst3" "$ART/VST3/$name.vst3"     "/Library/Audio/Plug-Ins/VST3"       "$name (VST3)" "Ableton Live, Cubase, Nuendo, Studio One, REAPER, Bitwig, FL Studio, Reason"
  add "$id-clap" "$ART/CLAP/$name.clap"     "/Library/Audio/Plug-Ins/CLAP"       "$name (CLAP)" "Bitwig, REAPER, FL Studio 2024+, Studio One 7"
  add "$id-aax"  "$ART/AAX/$name.aaxplugin" "/Library/Application Support/Avid/Audio/Plug-Ins" "$name (AAX)" "Pro Tools"
done
[ -n "$CHOICES" ] || { echo "Nothing to pack in $ART"; exit 1; }

mkdir -p "$WORK/res"
cat > "$WORK/res/welcome.html" <<HTML
<html><body style="font-family:-apple-system,Helvetica;font-size:13px">
<h2>NOKASHI Plugins v$VER</h2>
<p>The free NOKASHI plugins: <b>NOKASHI Link</b> (connects your DAW to Mix Doctor Live), <b>EQ</b>, <b>Comp</b>, <b>Space</b> (reverb) and <b>Echo</b> (delay). Choose <i>Customize</i> to pick which.</p>
<p>Close your DAW before you continue.</p></body></html>
HTML
cat > "$WORK/res/conclusion.html" <<HTML
<html><body style="font-family:-apple-system,Helvetica;font-size:13px">
<h2>The NOKASHI plugins are installed</h2>
<ol><li>Open your DAW and rescan plug-ins if it asks (Logic checks Audio Units by itself).</li>
<li>NOKASHI Link: <b>last insert on your master</b> — open its window, sign in once, press play.</li>
<li>EQ, Comp, Space and Echo: insert them on any track, bus or the master.</li></ol>
<p>Guide: audio-intelligence-platform.vercel.app/projects/plugins</p></body></html>
HTML
cat > "$WORK/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>NOKASHI Plugins v$VER</title>
  <organization>studio.nokashi</organization>
  <welcome file="welcome.html"/>
  <conclusion file="conclusion.html"/>
  <options customize="allow" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_localSystem="true"/>
  <os-version min="10.15"/>
  <choices-outline>
$OUTLINE  </choices-outline>
$CHOICES</installer-gui-script>
XML

PKG="$OUT/NOKASHI-Plugins-macOS.pkg"
if [ -n "${MAC_INSTALLER_IDENTITY:-}" ]; then
  productbuild --distribution "$WORK/distribution.xml" --resources "$WORK/res" --package-path "$WORK" --sign "$MAC_INSTALLER_IDENTITY" "$PKG"
  if [ -n "${NOTARY_APPLE_ID:-}" ]; then
    xcrun notarytool submit "$PKG" --apple-id "$NOTARY_APPLE_ID" --password "$NOTARY_PASSWORD" --team-id "$NOTARY_TEAM_ID" --wait
    xcrun stapler staple "$PKG"
  fi
else
  productbuild --distribution "$WORK/distribution.xml" --resources "$WORK/res" --package-path "$WORK" "$PKG"
fi
rm -rf "$WORK"
echo "Done: $PKG"
