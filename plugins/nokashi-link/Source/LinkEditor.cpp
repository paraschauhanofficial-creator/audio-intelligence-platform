#include "LinkEditor.h"
#include "LinkProcessor.h"

#if JUCE_WINDOWS
 #include <cstdlib>
#endif

namespace
{
const juce::Colour bg (0xff03171a);

// shown when the site address isn't set yet, or the site can't be reached
const char* setupHtml = R"HTML(<!doctype html><html><head><meta charset="utf-8">
<style>
  body{margin:0;background:#03171A;color:#E3FBF7;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;display:grid;place-items:center;height:100vh}
  .c{width:min(520px,90vw);background:#072529;border:1px solid #15474D;border-radius:16px;padding:28px}
  h1{font-size:20px;margin:0 0 6px} p{color:#86B5AF;margin:0 0 16px}
  input{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid #15474D;background:#0B3036;color:#E3FBF7;font-size:14px}
  button{margin-top:12px;width:100%;height:44px;border:0;border-radius:12px;background:#2DD4BF;color:#032024;font-weight:700;font-size:14px;cursor:pointer}
  .e{color:#F59E0B;font-size:12px;margin-top:10px;min-height:1em}
  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2DD4BF;margin-right:8px}
</style></head><body><div class="c">
  <h1><span class="dot"></span>NOKASHI Link</h1>
  <p>Enter the address of your NOKASHI site. This window then shows Mix Doctor Live for your master, with the session, tempo and playhead from your DAW.</p>
  <input id="u" placeholder="https://your-nokashi-site" value="%SITE%" autofocus>
  <button onclick="save()">Open Mix Doctor Live</button>
  <div class="e">%ERROR%</div>
</div><script>
  function save(){ const v=document.getElementById('u').value.trim(); if(!v) return; window.__JUCE__.backend.emitEvent('nkSetSite',{site:v}); }
  document.getElementById('u').addEventListener('keydown',e=>{ if(e.key==='Enter') save(); });
</script></body></html>)HTML";
}

LinkEditor::LinkEditor (LinkProcessor& p) : juce::AudioProcessorEditor (p), proc (p)
{
   #if JUCE_WINDOWS
    // the analysis starts its audio engine without a click inside the plugin window
    if (std::getenv ("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") == nullptr)
        _putenv_s ("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--autoplay-policy=no-user-gesture-required");
   #endif
    web = std::make_unique<Browser> (*this, options());
    addAndMakeVisible (*web);

    setResizable (true, true);
    setResizeLimits (760, 480, 3000, 2000);
    setSize (1280, 820);

    if (proc.siteUrl().isEmpty()) showSetup();
    else openSite();
    proc.editorOpen = true;
}

LinkEditor::~LinkEditor()
{
    proc.editorOpen = false;
}

juce::WebBrowserComponent::Options LinkEditor::options()
{
    using O = juce::WebBrowserComponent::Options;
    return O {}
        .withBackend (O::Backend::webview2)
        .withWinWebView2Options (O::WinWebView2 {}
                                     .withUserDataFolder (juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
                                                              .getChildFile ("NOKASHI").getChildFile ("LinkWebView"))
                                     .withBackgroundColour (bg)
                                     .withStatusBarDisabled())
        .withNativeIntegrationEnabled()
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withResourceProvider ([this] (const juce::String& path) { return serve (path); })
        .withEventListener ("nkSetSite", [this] (const juce::var& v)
        {
            proc.setSiteUrl (v.getProperty ("site", {}).toString());
            openSite();
        });
}

std::optional<juce::WebBrowserComponent::Resource> LinkEditor::serve (const juce::String&)
{
    auto html = juce::String (setupHtml)
                    .replace ("%SITE%", proc.siteUrl().replace ("\"", "&quot;").replace ("<", "&lt;"))
                    .replace ("%ERROR%", setupError.replace ("<", "&lt;"));
    const auto utf8 = html.toStdString();
    return juce::WebBrowserComponent::Resource { std::vector<std::byte> ((const std::byte*) utf8.data(), (const std::byte*) utf8.data() + utf8.size()), "text/html" };
}

void LinkEditor::openSite()
{
    setupError.clear();
    web->goToURL (proc.pageUrl());
}

void LinkEditor::showSetup (const juce::String& error)
{
    setupError = error;
    web->goToURL (juce::WebBrowserComponent::getResourceProviderRoot());
}

bool LinkEditor::Browser::pageLoadHadNetworkError (const juce::String& info)
{
    // offline or a wrong address: show the setup page with the reason instead of a blank window
    juce::MessageManager::callAsync ([sp = juce::Component::SafePointer<LinkEditor> (&owner), info]
    {
        if (sp != nullptr) sp->showSetup ("Couldn't open the site (" + info + "). Check the address and your internet connection.");
    });
    return false;
}

void LinkEditor::sendAudio (const juce::String& b64) { web->emitEventIfBrowserIsVisible ("nkAudio", b64); }
void LinkEditor::sendSession (const juce::String& json) { web->emitEventIfBrowserIsVisible ("nkSession", json); }

void LinkEditor::paint (juce::Graphics& g) { g.fillAll (bg); }
void LinkEditor::resized() { web->setBounds (getLocalBounds()); }
