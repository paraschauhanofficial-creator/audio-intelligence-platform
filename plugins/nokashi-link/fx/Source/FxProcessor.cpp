#include "FxProcessor.h"
#include "FxEditor.h"

using namespace nkfx;
using APVTS = juce::AudioProcessorValueTreeState;

namespace
{
std::unique_ptr<juce::AudioParameterFloat> fp (const char* id, const char* name, float lo, float hi, float def, const char* unit, float skewCentre = 0, float step = 0.01f)
{
    juce::NormalisableRange<float> r (lo, hi, step);
    if (skewCentre > lo && skewCentre < hi) r.setSkewForCentre (skewCentre);
    const int dp = step >= 1 ? 0 : (hi - lo) >= 10 ? 1 : 2;   // 120 Hz · 2.0 s · 0.35
    return std::make_unique<juce::AudioParameterFloat> (juce::ParameterID { id, 1 }, name, r, def,
        juce::AudioParameterFloatAttributes().withLabel (unit).withStringFromValueFunction ([dp] (float v, int) { return juce::String (v, dp); }));
}
}

APVTS::ParameterLayout FxProcessor::layout()
{
    APVTS::ParameterLayout l;
#if NK_FX_KIND == 1   // ── NOKASHI EQ: the DAW's channel EQ (HPF · LPF · low shelf · 2 bells · high shelf)
    l.add (fp ("hpf", "Low cut", 20, 1000, 20, "Hz", 120, 1));
    l.add (fp ("lowGain", "Low shelf", -18, 18, 0, "dB"));
    l.add (fp ("lowFreq", "Low freq", 30, 500, 120, "Hz", 120, 1));
    l.add (fp ("lowMidGain", "Low-mid", -18, 18, 0, "dB"));
    l.add (fp ("lowMidFreq", "Low-mid freq", 100, 1000, 350, "Hz", 350, 1));
    l.add (fp ("lowMidQ", "Low-mid Q", 0.3f, 6, 1.2f, "", 1.2f));
    l.add (fp ("midGain", "Mid", -18, 18, 0, "dB"));
    l.add (fp ("midFreq", "Mid freq", 300, 8000, 1000, "Hz", 1500, 1));
    l.add (fp ("midQ", "Mid Q", 0.3f, 6, 0.9f, "", 1.2f));
    l.add (fp ("highGain", "High shelf", -18, 18, 0, "dB"));
    l.add (fp ("highFreq", "High freq", 2000, 16000, 8000, "Hz", 7000, 1));
    l.add (fp ("lpf", "High cut", 1000, 22000, 22000, "Hz", 8000, 1));
    l.add (fp ("out", "Output", -12, 12, 0, "dB"));
#elif NK_FX_KIND == 2 // ── NOKASHI Comp: nk-comp
    l.add (fp ("threshold", "Threshold", -60, 0, -18, "dB"));
    l.add (fp ("ratio", "Ratio", 1, 20, 2, ":1", 4));
    l.add (fp ("attack", "Attack", 0.1f, 300, 10, "ms", 15));
    l.add (fp ("release", "Release", 5, 3000, 120, "ms", 200));
    l.add (fp ("knee", "Knee", 0, 24, 6, "dB"));
    l.add (fp ("makeup", "Makeup", -24, 24, 0, "dB"));
    l.add (fp ("mix", "Mix", 0, 1, 1, ""));
    l.add (fp ("schpf", "Sidechain HPF", 0, 2000, 0, "Hz", 200, 1));
#elif NK_FX_KIND == 3 // ── NOKASHI Space: generated-impulse reverb (reverb.ts)
    l.add (std::make_unique<juce::AudioParameterChoice> (juce::ParameterID { "mode", 1 }, "Mode", juce::StringArray { "Room", "Chamber", "Plate", "Hall", "Airy", "Cosmic" }, 2));
    l.add (fp ("preDelay", "Pre-delay", 0, 250, 18, "ms", 40, 0.1f));
    l.add (fp ("size", "Size", 0, 1, 0.35f, ""));
    l.add (fp ("decay", "Decay", 0.2f, 12, 2.0f, "s", 2.5f));
    l.add (fp ("damping", "Damping", 500, 20000, 9000, "Hz", 5000, 1));
    l.add (fp ("diffusion", "Diffusion", 0, 1, 1, ""));
    l.add (fp ("early", "Early", 0, 1, 0.15f, ""));
    l.add (fp ("width", "Width", 0, 1.5f, 1.1f, ""));
    l.add (fp ("mod", "Movement", 0, 1, 0.15f, ""));
    l.add (fp ("lowCut", "Low cut", 20, 1000, 180, "Hz", 180, 1));
    l.add (fp ("highCut", "High cut", 2000, 20000, 14000, "Hz", 8000, 1));
    l.add (fp ("mix", "Mix", 0, 1, 0.3f, ""));
    l.add (fp ("out", "Output", -24, 12, 0, "dB"));
#else                 // ── NOKASHI Echo: the DAW's delay
    l.add (std::make_unique<juce::AudioParameterBool> (juce::ParameterID { "sync", 1 }, "Tempo sync", true));
    l.add (std::make_unique<juce::AudioParameterChoice> (juce::ParameterID { "note", 1 }, "Note", juce::StringArray { "1/1", "1/2", "1/4", "1/8", "1/16", "1/32" }, 3));
    l.add (std::make_unique<juce::AudioParameterChoice> (juce::ParameterID { "feel", 1 }, "Feel", juce::StringArray { "Straight", "Dotted (D)", "Triplet (T)" }, 1));
    l.add (fp ("ms", "Time", 5, 3900, 375, "ms", 400, 1));
    l.add (fp ("feedback", "Feedback", 0, 0.95f, 0.32f, ""));
    l.add (std::make_unique<juce::AudioParameterBool> (juce::ParameterID { "pingPong", 1 }, "Ping-pong", false));
    l.add (fp ("hpf", "Low cut", 20, 2000, 150, "Hz", 200, 1));
    l.add (fp ("lpf", "High cut", 200, 20000, 5000, "Hz", 4000, 1));
    l.add (fp ("drive", "Warmth", 0, 1, 0.1f, ""));
    l.add (fp ("modRate", "Mod rate", 0.05f, 8, 0.4f, "Hz", 1));
    l.add (fp ("modDepth", "Mod depth", 0, 20, 0, "ms", 4));
    l.add (fp ("width", "Width", 0, 1, 1, ""));
    l.add (fp ("mix", "Mix", 0, 1, 0.3f, ""));
    l.add (fp ("out", "Output", -24, 12, 0, "dB"));
#endif
    return l;
}

FxProcessor::FxProcessor()
    : juce::AudioProcessor (BusesProperties()
                                .withInput ("Input", juce::AudioChannelSet::stereo(), true)
                                .withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      apvts (*this, nullptr, "NOKASHI", layout())
{
#if NK_FX_KIND == 3
    apvts.addParameterListener ("mode", this);
    startTimerHz (10);
#endif
}

FxProcessor::~FxProcessor()
{
#if NK_FX_KIND == 3
    apvts.removeParameterListener ("mode", this);
#endif
    stopTimer();
}

bool FxProcessor::isBusesLayoutSupported (const BusesLayout& l) const
{
    // mono or stereo tracks, buses and masters in every DAW; mono → stereo for Logic
    const auto in = l.getMainInputChannelSet(), out = l.getMainOutputChannelSet();
    if (out != juce::AudioChannelSet::mono() && out != juce::AudioChannelSet::stereo()) return false;
    return in == out || (in == juce::AudioChannelSet::mono() && out == juce::AudioChannelSet::stereo());
}

double FxProcessor::getTailLengthSeconds() const
{
#if NK_FX_KIND == 3
    return 15.0;
#elif NK_FX_KIND == 4
    return 8.0;
#else
    return 0.0;
#endif
}

void FxProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    sr = sampleRate;
    setLatencySamples (0);
    for (auto& f : eq) f.reset();
    comp.reset();
    const juce::dsp::ProcessSpec spec { sampleRate, (juce::uint32) juce::jmax (1, samplesPerBlock), 2 };
#if NK_FX_KIND == 3
    conv.prepare (spec);
    preDelay.prepare (spec);
    preDelay.setMaximumDelayInSamples ((int) std::ceil (sampleRate * 0.26));
    revLowCut.reset(); revHighCut.reset();
    wetBuf.setSize (2, juce::jmax (1, samplesPerBlock));
    irKey.clear();
    rebuildImpulse();
#elif NK_FX_KIND == 4
    echo.prepare (sampleRate);
#endif
    juce::ignoreUnused (spec);
}

void FxProcessor::reset()
{
    for (auto& f : eq) f.reset();
    comp.reset();
    revLowCut.reset(); revHighCut.reset();
#if NK_FX_KIND == 3
    conv.reset(); preDelay.reset();
#elif NK_FX_KIND == 4
    echo.prepare (sr);
#endif
}

double FxProcessor::echoSeconds() const
{
#if NK_FX_KIND == 4
    const float bpm = hostBpm.load() > 0 ? hostBpm.load() : 120.0f;
    if (p ("sync") >= 0.5f) return 60.0 / bpm * noteBeats ((int) p ("note")) * feelMult ((int) p ("feel"));
    return p ("ms") / 1000.0;
#else
    return 0;
#endif
}

void FxProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;
    const int n = buffer.getNumSamples();
    if (n <= 0) return;
    // mono in, stereo out: copy the input to both sides first
    if (getTotalNumInputChannels() == 1 && buffer.getNumChannels() > 1) buffer.copyFrom (1, 0, buffer, 0, 0, n);
    const int nc = juce::jmin (2, buffer.getNumChannels()); juce::ignoreUnused (nc);

#if NK_FX_KIND == 1
    using T = Biquad::Type;
    const double nyq = sr * 0.5;
    eq[0].set (T::highpass, sr, juce::jmax (10.0f, p ("hpf")), 0.707, 0);
    eq[1].set (T::lowpass, sr, juce::jmin (nyq * 0.98, (double) p ("lpf")), 0.707, 0);
    eq[2].set (T::lowshelf, sr, p ("lowFreq"), 0, p ("lowGain"));
    eq[3].set (T::peaking, sr, p ("lowMidFreq"), p ("lowMidQ"), p ("lowMidGain"));
    eq[4].set (T::peaking, sr, p ("midFreq"), p ("midQ"), p ("midGain"));
    eq[5].set (T::highshelf, sr, juce::jmin (nyq * 0.95, (double) p ("highFreq")), 0, p ("highGain"));
    const bool hpOn = p ("hpf") > 20.5f, lpOn = p ("lpf") < 21900;
    const float g = juce::Decibels::decibelsToGain (p ("out"));
    for (int c = 0; c < nc; ++c)
    {
        float* d = buffer.getWritePointer (c);
        for (int i = 0; i < n; ++i)
        {
            float x = d[i];
            if (hpOn) x = eq[0].process (x, c);
            if (lpOn) x = eq[1].process (x, c);
            for (int b = 2; b < 6; ++b) x = eq[b].process (x, c);
            d[i] = x * g;
        }
    }
#elif NK_FX_KIND == 2
    comp.process (buffer, sr, p ("threshold"), p ("ratio"), p ("attack"), p ("release"), p ("knee"), p ("makeup"), p ("mix"), p ("schpf"));
#elif NK_FX_KIND == 3
    // wet path: pre-delay → low cut → high cut → impulse (as in the DAW's send return), equal-power mix
    wetBuf.setSize (2, n, false, false, true);
    for (int c = 0; c < 2; ++c) wetBuf.copyFrom (c, 0, buffer, juce::jmin (c, nc - 1), 0, n);
    preDelay.setDelay ((float) (juce::jlimit (0.0f, 250.0f, p ("preDelay")) * 0.001 * sr));
    revLowCut.set (Biquad::Type::highpass, sr, juce::jmax (20.0f, p ("lowCut")), 0.707, 0);
    revHighCut.set (Biquad::Type::lowpass, sr, juce::jmin (sr * 0.45, (double) p ("highCut")), 0.707, 0);
    for (int c = 0; c < 2; ++c)
    {
        float* d = wetBuf.getWritePointer (c);
        for (int i = 0; i < n; ++i)
        {
            preDelay.pushSample (c, d[i]);
            d[i] = revHighCut.process (revLowCut.process (preDelay.popSample (c), c), c);
        }
    }
    {
        juce::dsp::AudioBlock<float> block (wetBuf);
        conv.process (juce::dsp::ProcessContextReplacing<float> (block));
    }
    const float m = juce::jlimit (0.0f, 1.0f, p ("mix"));
    const float wet = std::sin (m * (float) kPi / 2), dry = std::cos (m * (float) kPi / 2), g = juce::Decibels::decibelsToGain (p ("out"));
    for (int c = 0; c < nc; ++c)
    {
        float* d = buffer.getWritePointer (c); const float* w = wetBuf.getReadPointer (c);
        for (int i = 0; i < n; ++i) d[i] = (dry * d[i] + wet * w[i]) * g;
    }
#else
    if (auto* ph = getPlayHead())
        if (auto pos = ph->getPosition())
            if (auto bpm = pos->getBpm()) hostBpm = (float) *bpm;
    echo.process (buffer, echoSeconds(), p ("feedback"), p ("pingPong") >= 0.5f, p ("hpf"), p ("lpf"), p ("drive"),
                  p ("modRate"), p ("modDepth"), p ("width"), p ("mix"), juce::Decibels::decibelsToGain (p ("out")));
#endif
}

// ── Space: a new impulse when a setting that shapes it changes (settled ~0.3 s), like the DAW ──
void FxProcessor::parameterChanged (const juce::String& id, float v)
{
    if (id == "mode") pendingMode = (int) std::lround (v);
}

void FxProcessor::timerCallback()
{
#if NK_FX_KIND == 3
    // picking a mode loads its preset, exactly like the DAW's mode buttons
    if (const int m = pendingMode.exchange (-1); m >= 0)
    {
        const auto& pr = reverbPreset (m);
        auto set = [this] (const char* id, float v) { if (auto* prm = apvts.getParameter (id)) prm->setValueNotifyingHost (prm->convertTo0to1 (v)); };
        set ("preDelay", pr.preDelayMs); set ("size", pr.size); set ("decay", pr.decay); set ("damping", pr.damping);
        set ("diffusion", pr.diffusion); set ("early", pr.early); set ("width", pr.width); set ("mod", pr.mod);
    }
    const juce::String key = juce::String ((int) p ("mode")) + "|" + juce::String (p ("size"), 3) + "|" + juce::String (p ("decay"), 3) + "|"
        + juce::String (p ("damping"), 0) + "|" + juce::String (p ("diffusion"), 3) + "|" + juce::String (p ("early"), 3) + "|"
        + juce::String (p ("width"), 3) + "|" + juce::String (p ("mod"), 3);
    if (key != irKey) { irKey = key; irDirtyTicks = 3; }
    else if (irDirtyTicks > 0 && --irDirtyTicks == 0) rebuildImpulse();
#endif
}

void FxProcessor::rebuildImpulse()
{
#if NK_FX_KIND == 3
    ReverbSettings r;
    r.mode = (int) p ("mode"); r.size = p ("size"); r.decay = p ("decay"); r.damping = p ("damping");
    r.diffusion = p ("diffusion"); r.early = p ("early"); r.width = p ("width"); r.mod = p ("mod");
    auto ir = reverbImpulse (r, sr);
    // envelope for the window (dB per step)
    {
        const int bins = 160, len = ir.getNumSamples(), step = juce::jmax (1, len / bins);
        std::vector<float> env ((size_t) bins);
        for (int b = 0; b < bins; ++b)
        {
            double e = 0; const int i0 = b * step, i1 = juce::jmin (len, i0 + step);
            for (int c = 0; c < 2; ++c) { const float* d = ir.getReadPointer (c); for (int i = i0; i < i1; ++i) e += (double) d[i] * d[i]; }
            env[(size_t) b] = (float) (10 * std::log10 (e / juce::jmax (1, i1 - i0) / 2 + 1e-12));
        }
        const juce::ScopedLock sl (irLock); irEnvelope = std::move (env); irLengthSec = len / sr;
    }
    conv.loadImpulseResponse (std::move (ir), sr, juce::dsp::Convolution::Stereo::yes, juce::dsp::Convolution::Trim::no, juce::dsp::Convolution::Normalise::no);
    irKey = juce::String ((int) p ("mode")) + "|" + juce::String (p ("size"), 3) + "|" + juce::String (p ("decay"), 3) + "|"
        + juce::String (p ("damping"), 0) + "|" + juce::String (p ("diffusion"), 3) + "|" + juce::String (p ("early"), 3) + "|"
        + juce::String (p ("width"), 3) + "|" + juce::String (p ("mod"), 3);
#endif
}

void FxProcessor::getStateInformation (juce::MemoryBlock& dest)
{
    if (auto xml = apvts.copyState().createXml()) copyXmlToBinary (*xml, dest);
}

void FxProcessor::setStateInformation (const void* data, int size)
{
    if (auto xml = getXmlFromBinary (data, size))
        if (xml->hasTagName (apvts.state.getType())) apvts.replaceState (juce::ValueTree::fromXml (*xml));
    pendingMode = -1;   // a restored session keeps its own values, not the mode preset
}

juce::AudioProcessorEditor* FxProcessor::createEditor() { return new FxEditor (*this); }

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new FxProcessor(); }
