#include "FxEditor.h"

using namespace nkfx;

namespace
{
const juce::Colour bg (0xff03171a), panel (0xff072529), edge (0xff15474d), text (0xffe3fbf7), muted (0xff86b5af), track (0xff0e3a40);

juce::Colour accentFor()
{
#if NK_FX_KIND == 1
    return juce::Colour (0xff00b7ff);   // EQ
#elif NK_FX_KIND == 2
    return juce::Colour (0xfff0a500);   // Comp
#elif NK_FX_KIND == 3
    return juce::Colour (0xffa78bfa);   // Space
#else
    return juce::Colour (0xff2dd4bf);   // Echo
#endif
}
const char* tagline()
{
#if NK_FX_KIND == 1
    return "Graphical EQ  -  low cut, shelves, two bells, high cut";
#elif NK_FX_KIND == 2
    return "Compressor  -  soft knee, parallel mix, sidechain high-pass";
#elif NK_FX_KIND == 3
    return "Reverb  -  Room, Chamber, Plate, Hall, Airy, Cosmic";
#else
    return "Delay  -  tempo sync, dotted & triplet, ping-pong, warmth";
#endif
}

float xOfFreq (double f, juce::Rectangle<float> r) { return r.getX() + (float) (std::log (f / 20.0) / std::log (1000.0)) * r.getWidth(); }
}

// ───────────────────────────── look ─────────────────────────────
FxLook::FxLook (juce::Colour a) : accent (a)
{
    setColour (juce::Slider::textBoxTextColourId, text);
    setColour (juce::Slider::textBoxOutlineColourId, juce::Colours::transparentBlack);
    setColour (juce::Slider::textBoxBackgroundColourId, panel);
    setColour (juce::Slider::textBoxHighlightColourId, a.withAlpha (0.3f));
    setColour (juce::Label::outlineColourId, juce::Colours::transparentBlack);
    setColour (juce::TextEditor::outlineColourId, edge);
    setColour (juce::TextEditor::focusedOutlineColourId, a);
    setColour (juce::TextEditor::backgroundColourId, panel);
    setColour (juce::Label::textColourId, muted);
    setColour (juce::ComboBox::backgroundColourId, panel);
    setColour (juce::ComboBox::outlineColourId, edge);
    setColour (juce::ComboBox::textColourId, text);
    setColour (juce::ComboBox::arrowColourId, a);
    setColour (juce::PopupMenu::backgroundColourId, panel);
    setColour (juce::PopupMenu::textColourId, text);
    setColour (juce::PopupMenu::highlightedBackgroundColourId, a.withAlpha (0.25f));
    setColour (juce::ToggleButton::textColourId, text);
}

void FxLook::drawRotarySlider (juce::Graphics& g, int x, int y, int w, int h, float pos, float start, float end, juce::Slider&)
{
    auto r = juce::Rectangle<int> (x, y, w, h).toFloat().reduced (6);
    const float size = juce::jmin (r.getWidth(), r.getHeight()), rad = size / 2;
    const auto c = r.getCentre(); const float ang = start + pos * (end - start);
    juce::Path bgArc, valArc;
    bgArc.addCentredArc (c.x, c.y, rad - 3, rad - 3, 0, start, end, true);
    valArc.addCentredArc (c.x, c.y, rad - 3, rad - 3, 0, start, ang, true);
    g.setColour (track); g.strokePath (bgArc, juce::PathStrokeType (4, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    g.setColour (accent); g.strokePath (valArc, juce::PathStrokeType (4, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    g.setColour (panel.brighter (0.15f)); g.fillEllipse (juce::Rectangle<float> (size - 16, size - 16).withCentre (c));
    g.setColour (edge); g.drawEllipse (juce::Rectangle<float> (size - 16, size - 16).withCentre (c), 1);
    juce::Path tick; tick.addRoundedRectangle (-1.5f, -(rad - 10), 3, rad * 0.45f, 1.5f);
    g.setColour (text); g.fillPath (tick, juce::AffineTransform::rotation (ang).translated (c.x, c.y));
}

void FxLook::drawToggleButton (juce::Graphics& g, juce::ToggleButton& b, bool, bool)
{
    auto r = b.getLocalBounds().toFloat().reduced (2);
    const bool on = b.getToggleState();
    g.setColour (on ? accent.withAlpha (0.22f) : panel); g.fillRoundedRectangle (r, 6);
    g.setColour (on ? accent : edge); g.drawRoundedRectangle (r, 6, 1);
    g.setColour (on ? accent : muted); g.setFont (juce::FontOptions (12.5f, juce::Font::bold));
    g.drawText (b.getButtonText() + (on ? "  ON" : "  OFF"), r, juce::Justification::centred);
}

// ───────────────────────────── display ─────────────────────────────
FxDisplay::FxDisplay (FxProcessor& p, juce::Colour a) : proc (p), accent (a) { startTimerHz (30); }

void FxDisplay::paint (juce::Graphics& g)
{
    auto r = getLocalBounds().toFloat();
    g.setColour (panel); g.fillRoundedRectangle (r, 10);
    g.setColour (edge); g.drawRoundedRectangle (r.reduced (0.5f), 10, 1);
    auto a = r.reduced (14, 12);
    g.setFont (juce::FontOptions (10.5f));

#if NK_FX_KIND == 1
    // response curve over log frequency, ±18 dB
    const double sr = proc.rate();
    auto yOf = [&a] (double db) { return a.getCentreY() - (float) (db / 18.0) * a.getHeight() / 2; };
    g.setColour (edge.withAlpha (0.6f));
    for (double f : { 50.0, 100.0, 200.0, 500.0, 1000.0, 2000.0, 5000.0, 10000.0 }) { const float x = xOfFreq (f, a); g.drawVerticalLine ((int) x, a.getY(), a.getBottom()); }
    for (double db : { -12.0, -6.0, 6.0, 12.0 }) g.drawHorizontalLine ((int) yOf (db), a.getX(), a.getRight());
    g.setColour (edge); g.drawHorizontalLine ((int) yOf (0), a.getX(), a.getRight());
    g.setColour (muted);
    const double gf[3] = { 100, 1000, 10000 }; const char* gl[3] = { "100", "1k", "10k" };
    for (int k = 0; k < 3; ++k) g.drawText (gl[k], (int) xOfFreq (gf[k], a) + 3, (int) a.getBottom() - 14, 30, 12, juce::Justification::left);
    using T = Biquad::Type;
    Biquad b[6];
    b[0].set (T::highpass, sr, juce::jmax (10.0f, proc.p ("hpf")), 0.707, 0);
    b[1].set (T::lowpass, sr, juce::jmin (sr * 0.49, (double) proc.p ("lpf")), 0.707, 0);
    b[2].set (T::lowshelf, sr, proc.p ("lowFreq"), 0, proc.p ("lowGain"));
    b[3].set (T::peaking, sr, proc.p ("lowMidFreq"), proc.p ("lowMidQ"), proc.p ("lowMidGain"));
    b[4].set (T::peaking, sr, proc.p ("midFreq"), proc.p ("midQ"), proc.p ("midGain"));
    b[5].set (T::highshelf, sr, juce::jmin (sr * 0.47, (double) proc.p ("highFreq")), 0, proc.p ("highGain"));
    const bool hpOn = proc.p ("hpf") > 20.5f, lpOn = proc.p ("lpf") < 21900;
    juce::Path curve, fill;
    for (int i = 0; i <= 200; ++i)
    {
        const double f = 20.0 * std::pow (1000.0, i / 200.0);
        double db = proc.p ("out");
        for (int k = 0; k < 6; ++k) if ((k != 0 || hpOn) && (k != 1 || lpOn)) db += b[k].magnitudeDb (f, sr);
        const float x = xOfFreq (f, a), y = juce::jlimit (a.getY(), a.getBottom(), yOf (db));
        if (i == 0) { curve.startNewSubPath (x, y); fill.startNewSubPath (x, yOf (0)); fill.lineTo (x, y); } else { curve.lineTo (x, y); fill.lineTo (x, y); }
    }
    fill.lineTo (a.getRight(), yOf (0)); fill.closeSubPath();
    g.setColour (accent.withAlpha (0.14f)); g.fillPath (fill);
    g.setColour (accent); g.strokePath (curve, juce::PathStrokeType (2));
    // numbered points, like the DAW's EQ
    const std::pair<const char*, const char*> pts[4] = { { "lowFreq", "lowGain" }, { "lowMidFreq", "lowMidGain" }, { "midFreq", "midGain" }, { "highFreq", "highGain" } };
    for (int k = 0; k < 4; ++k)
    {
        const float x = xOfFreq (proc.p (pts[k].first), a), y = yOf (proc.p (pts[k].second));
        g.setColour (bg); g.fillEllipse (x - 8, y - 8, 16, 16);
        g.setColour (accent); g.drawEllipse (x - 8, y - 8, 16, 16, 1.5f);
        g.setColour (text); g.setFont (juce::FontOptions (10.0f, juce::Font::bold)); g.drawText (juce::String (k + 1), (int) x - 8, (int) y - 8, 16, 16, juce::Justification::centred);
    }
#elif NK_FX_KIND == 2
    // transfer curve (left) + gain-reduction meter (right)
    auto meter = a.removeFromRight (64); a.removeFromRight (16);
    auto sq = a;
    auto px = [&sq] (double db) { return sq.getX() + (float) ((db + 60) / 60) * sq.getWidth(); };
    auto py = [&sq] (double db) { return sq.getBottom() - (float) ((db + 60) / 60) * sq.getHeight(); };
    g.setColour (edge.withAlpha (0.6f));
    for (double d : { -48.0, -36.0, -24.0, -12.0 }) { g.drawVerticalLine ((int) px (d), sq.getY(), sq.getBottom()); g.drawHorizontalLine ((int) py (d), sq.getX(), sq.getRight()); }
    g.drawLine (px (-60), py (-60), px (0), py (0), 1);
    juce::Path c;
    for (int i = 0; i <= 120; ++i)
    {
        const double x = -60 + i * 0.5, y = Compressor::curve (x, proc.p ("threshold"), proc.p ("ratio"), proc.p ("knee"), proc.p ("makeup"));
        const float X = px (x), Y = juce::jlimit (sq.getY(), sq.getBottom(), py (y));
        if (i == 0) c.startNewSubPath (X, Y); else c.lineTo (X, Y);
    }
    g.setColour (accent); g.strokePath (c, juce::PathStrokeType (2));
    const float inDb = juce::jlimit (-60.0f, 0.0f, proc.comp.inDb.load());
    g.setColour (text); g.fillEllipse (px (inDb) - 4, py (Compressor::curve (inDb, proc.p ("threshold"), proc.p ("ratio"), proc.p ("knee"), proc.p ("makeup"))) - 4, 8, 8);
    g.setColour (muted); g.drawText ("in", (int) sq.getRight() - 20, (int) sq.getBottom() - 14, 20, 12, juce::Justification::right);
    grSmooth = juce::jmax (proc.comp.grDb.load(), grSmooth * 0.85f);
    auto m = meter.reduced (14, 0).withTrimmedBottom (16).withTrimmedTop (18);
    g.setColour (track); g.fillRoundedRectangle (m, 4);
    const float frac = juce::jlimit (0.0f, 1.0f, grSmooth / 24.0f);
    g.setColour (accent); g.fillRoundedRectangle (m.withHeight (m.getHeight() * frac), 4);
    g.setColour (muted); g.drawText ("GR", meter.removeFromBottom (14), juce::Justification::centred);
    g.setColour (text); g.setFont (juce::FontOptions (11.0f, juce::Font::bold));
    g.drawText (juce::String (-grSmooth, 1) + " dB", meter.withY (meter.getY()).withHeight (14), juce::Justification::centred);
#elif NK_FX_KIND == 3
    // impulse envelope (what the tail does over time)
    std::vector<float> env; double secs = 0;
    { const juce::ScopedLock sl (proc.irLock); env = proc.irEnvelope; secs = proc.irLengthSec; }
    g.setColour (muted);
    g.drawText (juce::StringArray { "Room", "Chamber", "Plate", "Hall", "Airy", "Cosmic" }[(int) proc.p ("mode")] + "  -  " + juce::String (proc.p ("decay"), 1) + " s decay",
                a.removeFromTop (14), juce::Justification::left);
    if (! env.empty())
    {
        const float top = env.empty() ? 0 : *std::max_element (env.begin(), env.end());
        juce::Path pth; pth.startNewSubPath (a.getX(), a.getBottom());
        for (size_t i = 0; i < env.size(); ++i)
        {
            const float x = a.getX() + a.getWidth() * (float) i / (float) (env.size() - 1);
            const float y = a.getBottom() - a.getHeight() * juce::jlimit (0.0f, 1.0f, (env[i] - (top - 60)) / 60);
            pth.lineTo (x, y);
        }
        pth.lineTo (a.getRight(), a.getBottom()); pth.closeSubPath();
        g.setGradientFill (juce::ColourGradient (accent.withAlpha (0.55f), a.getX(), a.getY(), accent.withAlpha (0.05f), a.getX(), a.getBottom(), false));
        g.fillPath (pth);
        g.setColour (muted); g.drawText (juce::String (secs, 1) + " s", a.removeFromBottom (14), juce::Justification::right);
    }
#else
    // repeats: decaying taps at the delay time, alternating sides on ping-pong
    const double t = juce::jlimit (0.005, 3.9, proc.echoSeconds()), fb = proc.p ("feedback");
    const bool pp = proc.p ("pingPong") >= 0.5f, sync = proc.p ("sync") >= 0.5f;
    g.setColour (muted);
    g.drawText (juce::String (t * 1000, 0) + " ms" + (sync ? "  -  " + juce::StringArray { "1/1", "1/2", "1/4", "1/8", "1/16", "1/32" }[(int) proc.p ("note")]
                + juce::StringArray { "", " D", " T" }[(int) proc.p ("feel")] + " at " + juce::String (proc.hostBpm.load() > 0 ? proc.hostBpm.load() : 120.0f, 0) + " BPM" : juce::String()),
                a.removeFromTop (14), juce::Justification::left);
    const double span = juce::jmax (t * 8, 1.0);
    const float mid = a.getCentreY();
    g.setColour (edge); g.drawHorizontalLine ((int) mid, a.getX(), a.getRight());
    g.setColour (text); g.fillRect (a.getX(), a.getY() + 4, 3.0f, a.getHeight() - 8);
    double amp = 1;
    for (int k = 1; k <= 16; ++k)
    {
        amp *= (k == 1 ? 1.0 : fb);
        if (amp < 0.02) break;
        const float x = a.getX() + (float) (k * t / span) * a.getWidth();
        if (x > a.getRight()) break;
        const float h = (float) amp * (a.getHeight() / 2 - 6);
        const bool left = ! pp || (k % 2 == 1);
        g.setColour (accent.withAlpha (0.35f + 0.65f * (float) amp));
        if (pp) g.fillRect (x - 2, left ? mid - h : mid, 4.0f, h);
        else g.fillRect (x - 2, mid - h, 4.0f, h * 2);
    }
    if (pp) { g.setColour (muted); g.drawText ("L", a.withHeight (14), juce::Justification::right); g.drawText ("R", a.withTrimmedTop (a.getHeight() - 14), juce::Justification::right); }
#endif
}

// ───────────────────────────── editor ─────────────────────────────
FxEditor::FxEditor (FxProcessor& p)
    : juce::AudioProcessorEditor (p), proc (p), accent (accentFor()), look (accentFor()), display (p, accentFor())
{
    setLookAndFeel (&look);
    addAndMakeVisible (display);
    for (auto* prm : p.getParameters())
    {
        auto* rp = dynamic_cast<juce::RangedAudioParameter*> (prm);
        if (rp == nullptr) continue;
        auto c = std::make_unique<Control>();
        c->id = rp->getParameterID();
        c->label.setText (rp->getName (40), juce::dontSendNotification);
        c->label.setJustificationType (juce::Justification::centred);
        c->label.setFont (juce::FontOptions (11.5f));
        if (auto* ch = dynamic_cast<juce::AudioParameterChoice*> (rp))
        {
            c->combo = std::make_unique<juce::ComboBox>();
            c->combo->addItemList (ch->choices, 1);
            c->ca = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment> (p.apvts, c->id, *c->combo);
            addAndMakeVisible (*c->combo);
        }
        else if (dynamic_cast<juce::AudioParameterBool*> (rp) != nullptr)
        {
            c->toggle = std::make_unique<juce::ToggleButton> (rp->getName (40));
            c->ba = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment> (p.apvts, c->id, *c->toggle);
            addAndMakeVisible (*c->toggle);
        }
        else
        {
            c->slider = std::make_unique<juce::Slider> (juce::Slider::RotaryHorizontalVerticalDrag, juce::Slider::TextBoxBelow);
            c->slider->setTextBoxStyle (juce::Slider::TextBoxBelow, false, 78, 16);
            c->slider->setTextValueSuffix (rp->getLabel().isEmpty() ? juce::String() : rp->getLabel().startsWith (":") ? rp->getLabel() : " " + rp->getLabel());
            c->sa = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (p.apvts, c->id, *c->slider);
            c->slider->setDoubleClickReturnValue (true, rp->convertFrom0to1 (rp->getDefaultValue()));
            c->slider->setColour (juce::Slider::textBoxOutlineColourId, juce::Colours::transparentBlack);
            c->slider->setColour (juce::Slider::textBoxBackgroundColourId, juce::Colours::transparentBlack);
            c->slider->setColour (juce::Slider::textBoxTextColourId, text);
            addAndMakeVisible (*c->slider);
        }
        if (! c->toggle) addAndMakeVisible (c->label);
        controls.push_back (std::move (c));
    }
    setResizable (true, true);
    setResizeLimits (640, 420, 1400, 900);
    setSize (780, 470);
}

FxEditor::~FxEditor() { setLookAndFeel (nullptr); }

void FxEditor::paint (juce::Graphics& g)
{
    g.setGradientFill (juce::ColourGradient (juce::Colour (0xff0b3036), (float) getWidth(), 0, bg, (float) getWidth() * 0.4f, (float) getHeight() * 0.6f, true));
    g.fillAll();
    auto h = getLocalBounds().removeFromTop (48).reduced (16, 0);
    g.setColour (accent); g.fillRect (0, 0, getWidth(), 2);
    g.setFont (juce::FontOptions (11.0f, juce::Font::bold));
    g.setColour (muted); g.drawText ("NOKASHI", h.removeFromLeft (64), juce::Justification::centredLeft);
    const juce::String name = juce::String (JucePlugin_Name).fromFirstOccurrenceOf ("NOKASHI ", false, false);
    g.setFont (juce::FontOptions (19.0f, juce::Font::bold)); g.setColour (text);
    const int nw = juce::GlyphArrangement::getStringWidthInt (juce::Font (juce::FontOptions (19.0f, juce::Font::bold)), name) + 10;
    g.drawText (name, h.removeFromLeft (nw), juce::Justification::centredLeft);
    auto v = h.removeFromLeft (46).withSizeKeepingCentre (40, 18).toFloat();
    g.setColour (accent.withAlpha (0.15f)); g.fillRoundedRectangle (v, 4);
    g.setColour (accent); g.setFont (juce::FontOptions (11.0f)); g.drawText ("v" + juce::String (JucePlugin_VersionString).upToLastOccurrenceOf (".", false, false), v, juce::Justification::centred);
    g.setColour (muted); g.setFont (juce::FontOptions (11.5f)); g.drawText (tagline(), h, juce::Justification::centredRight);
}

void FxEditor::resized()
{
    auto r = getLocalBounds().reduced (16, 0); r.removeFromTop (48);
    display.setBounds (r.removeFromTop (juce::jmax (130, getHeight() / 3)).reduced (0, 2));
    r.removeFromTop (10); r.removeFromBottom (12);
    // choices and toggles in a row first, knobs in a grid below
    auto top = r.removeFromTop (0);
    int nSmall = 0;
    for (auto& c : controls) if (c->combo || c->toggle) ++nSmall;
    if (nSmall > 0)
    {
        top = r.removeFromTop (34); r.removeFromTop (8);
        const int w = juce::jmin (180, top.getWidth() / nSmall);
        for (auto& c : controls)
        {
            if (c->combo) { auto cell = top.removeFromLeft (w).reduced (4, 2); c->label.setBounds (cell.removeFromLeft (52)); c->combo->setBounds (cell); }
            else if (c->toggle) c->toggle->setBounds (top.removeFromLeft (w).reduced (4, 2));
        }
    }
    int nKnobs = 0; for (auto& c : controls) if (c->slider) ++nKnobs;
    if (nKnobs == 0) return;
    const int perRow = juce::jlimit (4, 8, r.getWidth() / 96), rows = (nKnobs + perRow - 1) / perRow;
    const int cw = r.getWidth() / perRow, chh = juce::jmax (90, r.getHeight() / juce::jmax (1, rows));
    int i = 0;
    for (auto& c : controls)
    {
        if (! c->slider) continue;
        const int row = i / perRow, col = i % perRow;
        auto cell = juce::Rectangle<int> (r.getX() + col * cw, r.getY() + row * chh, cw, chh).reduced (4, 2);
        c->label.setBounds (cell.removeFromTop (16));
        c->slider->setBounds (cell);
        ++i;
    }
}
