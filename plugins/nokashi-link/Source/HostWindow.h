// Reads the session title from the DAW's own windows. The plugin runs inside
// the DAW's process, so it can see their titles directly — Pro Tools names its
// windows "Edit: <session>" and "Mix: <session>". Plugins aren't told the
// session name any other way.
#pragma once
#include <juce_core/juce_core.h>

namespace nk
{
/** Session title from the host's window titles, or empty if it can't be found. */
juce::String findSessionTitle();
/** Parses one window title ("Edit: My Song", "Mix: My Song", "My Song - Logic Pro" …). */
juce::String sessionFromTitle (const juce::String& title);
}
