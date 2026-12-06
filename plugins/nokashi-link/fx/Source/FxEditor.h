// NOKASHI FX window: header (name, version), a live display for the plugin, and its controls.
#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "FxProcessor.h"

class FxLook : public juce::LookAndFeel_V4
{
public:
    explicit FxLook (juce::Colour accent);
    void drawRotarySlider (juce::Graphics&, int x, int y, int w, int h, float pos, float start, float end, juce::Slider&) override;
    void drawToggleButton (juce::Graphics&, juce::ToggleButton&, bool highlighted, bool down) override;
    juce::Colour accent;
};

class FxDisplay : public juce::Component, private juce::Timer
{
public:
    explicit FxDisplay (FxProcessor& p, juce::Colour accent);
    void paint (juce::Graphics&) override;
private:
    void timerCallback() override { repaint(); }
    FxProcessor& proc; juce::Colour accent;
    float grSmooth = 0;
};

class FxEditor : public juce::AudioProcessorEditor
{
public:
    explicit FxEditor (FxProcessor&);
    ~FxEditor() override;
    void paint (juce::Graphics&) override;
    void resized() override;
private:
    struct Control
    {
        juce::String id; juce::Label label;
        std::unique_ptr<juce::Slider> slider; std::unique_ptr<juce::ComboBox> combo; std::unique_ptr<juce::ToggleButton> toggle;
        std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> sa;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> ca;
        std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> ba;
    };
    FxProcessor& proc;
    juce::Colour accent;
    FxLook look;
    FxDisplay display;
    std::vector<std::unique_ptr<Control>> controls;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (FxEditor)
};
