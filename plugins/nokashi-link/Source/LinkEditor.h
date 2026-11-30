// The plugin window IS the Mix Doctor Live page — the same scores, meters,
// whole-song map, loop focus, playback check, heat map and change log — shown
// in a built-in web view (WebView2 on Windows, WKWebView on macOS). The master
// feed and transport reach it directly through native events, no network.
#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

class LinkProcessor;

class LinkEditor : public juce::AudioProcessorEditor
{
public:
    explicit LinkEditor (LinkProcessor&);
    ~LinkEditor() override;

    void resized() override;
    void paint (juce::Graphics&) override;

    void sendAudio (const juce::String& base64Message);
    void sendSession (const juce::String& json);
    void openSite();
    void showSetup (const juce::String& error = {});

private:
    struct Browser : juce::WebBrowserComponent
    {
        Browser (LinkEditor& e, const Options& o) : juce::WebBrowserComponent (o), owner (e) {}
        bool pageLoadHadNetworkError (const juce::String& info) override;
        LinkEditor& owner;
    };
    std::optional<juce::WebBrowserComponent::Resource> serve (const juce::String& path);
    juce::WebBrowserComponent::Options options();

    LinkProcessor& proc;
    std::unique_ptr<Browser> web;
    juce::String setupError;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (LinkEditor)
};
