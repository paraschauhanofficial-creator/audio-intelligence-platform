// macOS: the plugin lives in the DAW's process, so the DAW's own NSWindows are
// readable without any permission prompt.
#include "HostWindow.h"
#import <AppKit/AppKit.h>

namespace nk
{
juce::String findSessionTitle()
{
    __block juce::String found;
    auto scan = ^{
        for (NSWindow* w in [NSApp windows])
        {
            NSString* t = [w title];
            if (t == nil) continue;
            found = sessionFromTitle (juce::String::fromUTF8 ([t UTF8String]));
            if (found.isNotEmpty()) break;
        }
    };
    if ([NSThread isMainThread]) scan();
    else dispatch_sync (dispatch_get_main_queue(), scan);
    return found;
}
} // namespace nk
