#include "HostWindow.h"

#if JUCE_WINDOWS
 #include <windows.h>
#endif

namespace nk
{
juce::String sessionFromTitle (const juce::String& raw)
{
    auto t = raw.trim();
    // Pro Tools: "Edit: Song", "Mix: Song"
    for (auto* p : { "Edit:", "Mix:" })
        if (t.startsWithIgnoreCase (p))
            return t.fromFirstOccurrenceOf (":", false, false).trim().trimCharactersAtEnd ("*").trim();
    // Logic / Cubase / Studio One / Reaper style: "Song - Logic Pro", "Song.cpr - Cubase", "Song [modified] - REAPER"
    for (auto* app : { " - Logic Pro", " - Cubase", " - Nuendo", " - Studio One", " - REAPER", " - Ableton Live" })
        if (t.containsIgnoreCase (app))
        {
            auto name = t.upToFirstOccurrenceOf (app, false, true).replace ("[modified]", "").trimCharactersAtEnd ("*").trim();
            const auto ext = name.fromLastOccurrenceOf (".", false, false);
            if (name.containsChar ('.') && ext.length() <= 4) name = name.upToLastOccurrenceOf (".", false, false); // "Song.cpr" → "Song"
            return name;
        }
    return {};
}

#if JUCE_WINDOWS
namespace
{
struct Search { DWORD pid; juce::String found; };

void check (HWND h, Search& s)
{
    if (s.found.isNotEmpty()) return;
    wchar_t buf[512] {};
    if (GetWindowTextW (h, buf, 511) > 0)
        s.found = sessionFromTitle (juce::String (buf));
}

BOOL CALLBACK onChild (HWND h, LPARAM lp)
{
    auto& s = *reinterpret_cast<Search*> (lp);
    check (h, s);
    return s.found.isEmpty();
}

BOOL CALLBACK onTop (HWND h, LPARAM lp)
{
    auto& s = *reinterpret_cast<Search*> (lp);
    DWORD pid = 0;
    GetWindowThreadProcessId (h, &pid);
    if (pid == s.pid)
    {
        check (h, s);
        if (s.found.isEmpty()) EnumChildWindows (h, onChild, lp);
    }
    return s.found.isEmpty();
}
} // namespace

juce::String findSessionTitle()
{
    Search s { GetCurrentProcessId(), {} };
    EnumWindows (onTop, reinterpret_cast<LPARAM> (&s));
    return s.found;
}
#elif ! JUCE_MAC
juce::String findSessionTitle() { return {}; }
#endif
} // namespace nk
