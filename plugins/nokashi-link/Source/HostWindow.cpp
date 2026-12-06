#include "HostWindow.h"

#if JUCE_WINDOWS
 #include <windows.h>
#endif

namespace nk
{
juce::String sessionFromTitle (const juce::String& raw)
{
    auto clean = [] (juce::String name)
    {
        name = name.replace ("[modified]", "").replace ("(modified)", "").trim().trimCharactersAtEnd ("*").trimCharactersAtStart ("*").trim();
        const auto ext = name.fromLastOccurrenceOf (".", false, false).toLowerCase();
        for (auto* e : { "ptx", "logicx", "band", "als", "flp", "cpr", "npr", "song", "rpp", "bwproject", "reason", "cwp", "dpdoc", "aup3", "ardour" })
            if (ext == e) { name = name.upToLastOccurrenceOf (".", false, false); break; }   // "Song.cpr" → "Song"
        return name.trim();
    };
    auto t = raw.trim();
    if (t.isEmpty()) return {};
    // Pro Tools: "Edit: Song", "Mix: Song"
    for (auto* p : { "Edit:", "Mix:" })
        if (t.startsWithIgnoreCase (p))
            return clean (t.fromFirstOccurrenceOf (":", false, false));
    // every other DAW puts its name before or after the song: "Song - Logic Pro", "Song.flp - FL Studio 2024",
    // "Studio One - Song", "Bitwig Studio 5 - Song", "REAPER v7 - Song" …
    static const char* apps[] = { "Logic Pro", "GarageBand", "Cubase", "Nuendo", "Studio One", "REAPER", "Ableton Live", "FL Studio",
                                  "Bitwig Studio", "Reason", "Cakewalk", "SONAR", "Digital Performer", "Luna", "Waveform", "Mixbus",
                                  "Ardour", "Audition", "Samplitude", "Sequoia", "Pro Tools" };
    for (auto* app : apps)
    {
        const juce::String a (app);
        const auto i = t.indexOfIgnoreCase (a);
        if (i < 0) continue;
        if (i > 0)   // "Song - App…"
        {
            auto left = t.substring (0, i).trim();
            for (auto* sep : { " - ", " — ", " | " })
                if (left.endsWith (juce::String (sep).trimEnd())) left = left.dropLastCharacters (juce::String (sep).trimEnd().length()).trim();
            if (left.isNotEmpty()) return clean (left);
        }
        else         // "App … - Song"
        {
            for (auto* sep : { " - ", " — ", " | " })
                if (t.contains (sep)) { auto right = t.fromFirstOccurrenceOf (sep, false, false); if (right.isNotEmpty()) return clean (right); }
        }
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
