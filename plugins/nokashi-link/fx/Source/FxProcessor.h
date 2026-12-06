// NOKASHI FX — one processor class, four plugins. NK_FX_KIND (set per target in CMake) picks which:
//   1 = NOKASHI EQ · 2 = NOKASHI Comp · 3 = NOKASHI Space (reverb) · 4 = NOKASHI Echo (delay)
#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_dsp/juce_dsp.h>
#include "FxDsp.h"

#ifndef NK_FX_KIND
 #define NK_FX_KIND 1
#endif

class FxProcessor : public juce::AudioProcessor, private juce::Timer, private juce::AudioProcessorValueTreeState::Listener
{
public:
    FxProcessor();
    ~FxProcessor() override;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    void reset() override;   // host stopped / jumped: clear tails and filter memory
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using juce::AudioProcessor::processBlock;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }
    const juce::String getName() const override { return JucePlugin_Name; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override;
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int) override;

    juce::AudioProcessorValueTreeState apvts;
    float p (const char* id) const { return apvts.getRawParameterValue (id)->load(); }
    double rate() const { return sr; }

    // for the window
    nkfx::Compressor comp;                       // gain-reduction meter (Comp)
    std::atomic<float> hostBpm { 0 };            // Echo sync
    juce::CriticalSection irLock; std::vector<float> irEnvelope; double irLengthSec = 0;   // Space display
    double echoSeconds() const;

private:
    static juce::AudioProcessorValueTreeState::ParameterLayout layout();
    void timerCallback() override;
    void parameterChanged (const juce::String& id, float v) override;
    void rebuildImpulse();

    double sr = 48000;
    nkfx::Biquad eq[7];                         // hpf, lpf, low shelf, low-mid bell, mid bell, high shelf
    nkfx::Biquad revLowCut, revHighCut;
    juce::dsp::Convolution conv;
    juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear> preDelay { 48000 };
    juce::AudioBuffer<float> wetBuf;
    nkfx::Echo echo;
    juce::String irKey; int irDirtyTicks = 0; std::atomic<int> pendingMode { -1 };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (FxProcessor)
};
