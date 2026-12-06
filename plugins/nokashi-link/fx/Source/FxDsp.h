// NOKASHI FX — DSP shared by NOKASHI EQ, Comp, Space and Echo.
// Straight ports of the web DAW's own code, so the plugins sound like the DAW:
//   Biquad          = the Web Audio BiquadFilterNode formulas (RBJ cookbook; LP/HP Q in dB like Web Audio)
//   Compressor      = public/worklets/nokashi-dsp.js  nk-comp
//   reverbImpulse() = src/intelligence/daw/reverb.ts
//   Echo            = src/intelligence/daw/graph.ts   buildDelay/applyDelay
#pragma once
#include <juce_core/juce_core.h>
#include <juce_audio_basics/juce_audio_basics.h>
#include <cmath>
#include <complex>
#include <vector>

namespace nkfx
{
constexpr double kPi = 3.14159265358979323846;

// ───────────────────────────── biquad ─────────────────────────────
struct Biquad
{
    enum class Type { lowpass, highpass, lowshelf, highshelf, peaking };
    double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;   // normalised (a0 = 1)
    double z1[2] {}, z2[2] {};

    void set (Type t, double sr, double f, double q, double gainDb)
    {
        f = juce::jlimit (10.0, sr * 0.49, f);
        const double A = std::pow (10.0, gainDb / 40.0), w0 = 2.0 * kPi * f / sr, cw = std::cos (w0), sw = std::sin (w0);
        double B0 = 1, B1 = 0, B2 = 0, A0 = 1, A1 = 0, A2 = 0;
        switch (t)
        {
            case Type::lowpass: case Type::highpass:
            {
                const double alpha = sw / (2.0 * std::pow (10.0, q / 20.0));   // Web Audio: Q in dB for LP/HP
                if (t == Type::lowpass) { B0 = (1 - cw) / 2; B1 = 1 - cw; B2 = (1 - cw) / 2; }
                else                    { B0 = (1 + cw) / 2; B1 = -(1 + cw); B2 = (1 + cw) / 2; }
                A0 = 1 + alpha; A1 = -2 * cw; A2 = 1 - alpha;
                break;
            }
            case Type::peaking:
            {
                const double alpha = sw / (2.0 * juce::jmax (0.05, q));
                B0 = 1 + alpha * A; B1 = -2 * cw; B2 = 1 - alpha * A; A0 = 1 + alpha / A; A1 = -2 * cw; A2 = 1 - alpha / A;
                break;
            }
            case Type::lowshelf: case Type::highshelf:
            {
                const double alpha = sw / 2.0 * std::sqrt (2.0), sA = 2 * std::sqrt (A) * alpha;   // shelf slope S = 1
                if (t == Type::lowshelf)
                {
                    B0 = A * ((A + 1) - (A - 1) * cw + sA); B1 = 2 * A * ((A - 1) - (A + 1) * cw); B2 = A * ((A + 1) - (A - 1) * cw - sA);
                    A0 = (A + 1) + (A - 1) * cw + sA;       A1 = -2 * ((A - 1) + (A + 1) * cw);    A2 = (A + 1) + (A - 1) * cw - sA;
                }
                else
                {
                    B0 = A * ((A + 1) + (A - 1) * cw + sA); B1 = -2 * A * ((A - 1) + (A + 1) * cw); B2 = A * ((A + 1) + (A - 1) * cw - sA);
                    A0 = (A + 1) - (A - 1) * cw + sA;       A1 = 2 * ((A - 1) - (A + 1) * cw);      A2 = (A + 1) - (A - 1) * cw - sA;
                }
                break;
            }
        }
        b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0;
    }
    void reset() { z1[0] = z1[1] = z2[0] = z2[1] = 0; }
    inline float process (float x, int ch) noexcept   // transposed direct form II
    {
        const double y = b0 * x + z1[ch];
        z1[ch] = b1 * x - a1 * y + z2[ch];
        z2[ch] = b2 * x - a2 * y;
        return (float) y;
    }
    double magnitudeDb (double f, double sr) const
    {
        const std::complex<double> z = std::polar (1.0, -2.0 * kPi * f / sr), z2c = z * z;
        const auto h = (b0 + b1 * z + b2 * z2c) / (1.0 + a1 * z + a2 * z2c);
        return 20.0 * std::log10 (juce::jmax (1e-9, std::abs (h)));
    }
};

// ───────────────────────────── compressor (nk-comp) ─────────────────────────────
struct Compressor
{
    double gs = 0, hx[2] {}, hy[2] {};
    std::atomic<float> grDb { 0 }, inDb { -120 };
    float minGs = 0, inPk = 0; int repN = 0;

    void reset() { gs = 0; hx[0] = hx[1] = hy[0] = hy[1] = 0; }

    void process (juce::AudioBuffer<float>& b, double sr, float T, float ratio, float attackMs, float releaseMs, float W,
                  float makeup, float mix, float scHpf)
    {
        const int n = b.getNumSamples(), nc = juce::jmin (2, b.getNumChannels());
        const double R = juce::jmax (1.0f, ratio), slope = 1.0 / R - 1.0;
        const double aA = std::exp (-1.0 / (juce::jmax (0.1f, attackMs) * 0.001 * sr));
        const double aR = std::exp (-1.0 / (juce::jmax (5.0f, releaseMs) * 0.001 * sr));
        const double hpA = scHpf > 20 ? 1.0 / (1.0 + 2.0 * kPi * scHpf / sr) : 0.0;
        mix = juce::jlimit (0.0f, 1.0f, mix);
        float* ch[2] = { b.getWritePointer (0), nc > 1 ? b.getWritePointer (1) : nullptr };
        for (int i = 0; i < n; ++i)
        {
            double pk = 0, raw = 0;
            for (int c = 0; c < nc; ++c)
            {
                double v = ch[c][i];
                raw = juce::jmax (raw, std::abs (v));
                if (hpA > 0) { const double y = hpA * (hy[c] + v - hx[c]); hx[c] = v; hy[c] = y; v = y; }   // sidechain HPF
                pk = juce::jmax (pk, std::abs (v));
            }
            inPk = juce::jmax (inPk, (float) raw);
            const double x = 8.685889638065035 * std::log (pk > 1e-9 ? pk : 1e-9), d = x - T;
            double gc;
            if (2 * d < -W) gc = 0;
            else if (W > 0 && 2 * std::abs (d) <= W) { const double k = d + W / 2; gc = slope * k * k / (2 * W); }
            else gc = slope * d;
            gs = gc < gs ? aA * gs + (1 - aA) * gc : aR * gs + (1 - aR) * gc;
            minGs = juce::jmin (minGs, (float) gs);
            const double lin = std::exp (0.11512925464970229 * (gs + makeup));
            const float gain = (float) (mix * lin + (1 - mix));
            for (int c = 0; c < nc; ++c) ch[c][i] *= gain;
        }
        repN += n;
        if (repN >= (int) (sr / 30))
        {
            grDb = -minGs; inDb = inPk > 1e-6f ? 20.0f * std::log10 (inPk) : -120.0f;
            repN = 0; minGs = 0; inPk = 0;
        }
    }
    /** static curve (dB in → dB out), for the display */
    static double curve (double x, double T, double R, double W, double makeup)
    {
        const double slope = 1.0 / juce::jmax (1.0, R) - 1.0, d = x - T;
        double gc;
        if (2 * d < -W) gc = 0;
        else if (W > 0 && 2 * std::abs (d) <= W) { const double k = d + W / 2; gc = slope * k * k / (2 * W); }
        else gc = slope * d;
        return x + gc + makeup;
    }
};

// ───────────────────────────── reverb impulse (reverb.ts) ─────────────────────────────
struct ReverbSettings { int mode = 2; float size = 0.35f, decay = 2.0f, damping = 9000, diffusion = 1, early = 0.15f, width = 1.1f, mod = 0.15f; };
struct ModeChar { float lowMult, swell, modHz, erTaps; };
inline const ModeChar& modeChar (int m)
{
    static const ModeChar table[6] = { { 1.0f, 0, 0.6f, 1.2f }, { 1.1f, 0.01f, 0.5f, 1.0f }, { 0.85f, 0, 0.8f, 0.4f },
                                       { 1.25f, 0.04f, 0.35f, 0.9f }, { 0.8f, 0.12f, 0.45f, 0.5f }, { 1.15f, 0.6f, 0.2f, 0.3f } };
    return table[juce::jlimit (0, 5, m)];
}
struct ReverbPreset { float preDelayMs, size, decay, damping, diffusion, early, width, mod; };
inline const ReverbPreset& reverbPreset (int m)   // REVERB_MODES in types.ts
{
    static const ReverbPreset p[6] = {
        { 4, 0.25f, 0.7f, 6000, 0.7f, 0.7f, 0.9f, 0.05f },  { 12, 0.45f, 1.4f, 5500, 0.85f, 0.5f, 1.0f, 0.1f },
        { 18, 0.35f, 2.0f, 9000, 1.0f, 0.15f, 1.1f, 0.15f }, { 30, 0.8f, 2.8f, 5000, 0.9f, 0.45f, 1.15f, 0.2f },
        { 25, 0.6f, 3.5f, 14000, 0.95f, 0.2f, 1.3f, 0.35f }, { 60, 1.0f, 8.0f, 7000, 1.0f, 0.05f, 1.4f, 0.6f } };
    return p[juce::jlimit (0, 5, m)];
}
inline double irSeconds (const ReverbSettings& r)
{
    return juce::jlimit (0.3, 15.0, r.decay * 1.15 + 0.1 + r.size * 0.1 + modeChar (r.mode).swell * 1.5);
}
inline juce::AudioBuffer<float> reverbImpulse (const ReverbSettings& r, double sr)
{
    const auto& chr = modeChar (r.mode);
    const int len = juce::jmax (1, (int) std::floor (irSeconds (r) * sr));
    juce::AudioBuffer<float> out (2, len); out.clear();
    const double decay = juce::jmax (0.1f, r.decay), erSpan = 0.008 + r.size * 0.085, lateStart = erSpan * 0.35;
    const double att = 0.004 + r.size * 0.05 + chr.swell * juce::jmin (1.0, decay / 4);
    const double damp = juce::jlimit (500.0, 20000.0, (double) r.damping);
    const double hiMult = juce::jlimit (0.15, 1.0, 0.22 + 0.78 * (std::log (damp / 1000) / std::log (20.0)));
    auto k = [sr] (double rt60) { return -6.907755 / (rt60 * sr); };
    const double kL = k (decay * chr.lowMult), kM = k (decay), kH = k (decay * hiMult);
    auto lpA = [sr] (double f) { return std::exp (-2 * kPi * f / sr); };
    const double aLow = lpA (500), aHigh = lpA (damp);
    const double dens = juce::jmin (1.0, (300 + r.diffusion * r.diffusion * 9000) / sr), ampV = 1 / std::sqrt (dens);
    const double modDepth = r.mod * 0.3, modW = 2 * kPi * chr.modHz / sr;
    constexpr double LEVEL = 0.3;
    for (int c = 0; c < 2; ++c)
    {
        float* d = out.getWritePointer (c);
        juce::int64 seed = (c ? 0x5eed1234 : 0x1234567) ^ (juce::int64) std::llround (decay * 1000) ^ ((juce::int64) std::llround (r.size * 997) << 8);
        auto rnd = [&seed] { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (double) seed / 0x3fffffff - 1; };
        double lo = 0, hiLp = 0;
        const int s0 = (int) std::floor (lateStart * sr); const double phase = c * 1.9;
        for (int i = s0; i < len; ++i)
        {
            double n;
            if (dens >= 1) n = rnd();
            else n = (rnd() + 1) * 0.5 < dens ? (rnd() < 0 ? -ampV : ampV) * 0.58 : 0;
            lo += (1 - aLow) * (n - lo);
            hiLp += (1 - aHigh) * (n - hiLp);
            const double high = n - hiLp, low = lo, mid = n - low - high, t = i - s0;
            double v = low * std::exp (kL * t) + mid * std::exp (kM * t) + high * std::exp (kH * t);
            v *= 1 - std::exp (-t / (att * sr));
            if (modDepth > 0) v *= 1 + modDepth * std::sin (modW * t + phase);
            d[i] = (float) (v * LEVEL);
        }
        if (r.early > 0)
        {
            const int taps = (int) std::lround ((6 + 18 * r.size) * chr.erTaps) + 2;
            for (int j = 0; j < taps; ++j)
            {
                const double tt = 0.0015 + std::pow ((rnd() + 1) / 2, 1.3) * erSpan;
                const int i = (int) std::floor (tt * sr);
                if (i + 2 >= len) continue;
                const double a = r.early * 0.55 * std::exp (-2.2 * tt / erSpan) * (rnd() < 0 ? -1 : 1);
                d[i] += (float) (a * 0.5); d[i + 1] += (float) (a * 0.35); d[i + 2] += (float) (a * 0.15);
            }
        }
    }
    const double w = juce::jlimit (0.0, 1.5, (double) r.width);
    if (std::abs (w - 1) > 1e-6)
    {
        float* L = out.getWritePointer (0); float* R = out.getWritePointer (1);
        for (int i = 0; i < len; ++i) { const double m = (L[i] + R[i]) * 0.5, s = (L[i] - R[i]) * 0.5 * w; L[i] = (float) (m + s); R[i] = (float) (m - s); }
    }
    return out;
}

// ───────────────────────────── echo (buildDelay/applyDelay) ─────────────────────────────
inline double noteBeats (int i) { static const double b[6] = { 4, 2, 1, 0.5, 0.25, 0.125 }; return b[juce::jlimit (0, 5, i)]; }
inline double feelMult (int i)  { static const double f[3] = { 1, 1.5, 2.0 / 3.0 }; return f[juce::jlimit (0, 2, i)]; }

struct Echo
{
    std::vector<float> buf[2]; int w = 0, size = 0; double sr = 48000, ph = 0;
    Biquad hp, lp; float o[2] {};
    void prepare (double rate)
    {
        sr = rate; size = (int) std::ceil (rate * 4.2) + 4;
        for (auto& b : buf) b.assign ((size_t) size, 0.0f);
        w = 0; ph = 0; o[0] = o[1] = 0; hp.reset(); lp.reset();
    }
    inline float read (int c, double delaySamples) const
    {
        double rp = w - delaySamples; while (rp < 0) rp += size;
        const int i0 = (int) rp; const double fr = rp - i0; const int i1 = (i0 + 1) % size;
        return (float) (buf[c][(size_t) i0] * (1 - fr) + buf[c][(size_t) i1] * fr);
    }
    static inline float sat (float x, float drive)
    {
        if (drive <= 0.001f) return x;
        const float k = 1 + drive * 5;
        return std::tanh (k * juce::jlimit (-1.0f, 1.0f, x)) / std::tanh (k);   // Web Audio WaveShaper clamps to −1…1
    }
    void process (juce::AudioBuffer<float>& b, double timeSec, float feedback, bool pingPong, float hpf, float lpf, float drive,
                  float modRate, float modDepthMs, float width, float mix, float outGain)
    {
        const int n = b.getNumSamples(), nc = b.getNumChannels();
        float* L = b.getWritePointer (0); float* R = nc > 1 ? b.getWritePointer (1) : nullptr;
        const double nyq = sr * 0.45;
        hp.set (Biquad::Type::highpass, sr, juce::jlimit (20.0, nyq, (double) hpf), 0.6, 0);
        lp.set (Biquad::Type::lowpass, sr, juce::jlimit (200.0, nyq, (double) lpf), 0.6, 0);
        const float fb = juce::jlimit (0.0f, 0.95f, feedback), wd = juce::jlimit (0.0f, 1.0f, width);
        const float self = (1 + wd) / 2, cross = (1 - wd) / 2;
        const float m = juce::jlimit (0.0f, 1.0f, mix);
        const float wet = std::sin (m * (float) kPi / 2), dry = std::cos (m * (float) kPi / 2);
        const double t = juce::jlimit (0.005, 3.9, timeSec) * sr, depth = juce::jlimit (0.0f, 20.0f, modDepthMs) * 0.001 * sr;
        const double dph = 2 * kPi * juce::jlimit (0.05f, 8.0f, modRate) / sr;
        for (int i = 0; i < n; ++i)
        {
            const float inL = L[i], inR = R ? R[i] : inL;
            const double lfo = std::sin (ph); ph += dph; if (ph > 2 * kPi) ph -= 2 * kPi;
            // line outputs: delay → HPF → LPF → saturation
            float oL = sat (lp.process (hp.process (read (0, t + lfo * depth), 0), 0), drive);
            float oR = sat (lp.process (hp.process (read (1, t - lfo * depth), 1), 1), drive);
            // inputs + feedback matrix (normal: each line into itself · ping-pong: L+R → left line, lines cross)
            const float xL = pingPong ? 0.5f * (inL + inR) : inL, xR = pingPong ? 0.0f : inR;
            const float toL = xL + (pingPong ? fb * oR : fb * oL), toR = xR + (pingPong ? fb * oL : fb * oR);
            buf[0][(size_t) w] = toL; buf[1][(size_t) w] = toR;
            w = (w + 1) % size;
            const float wL = self * oL + cross * oR, wR = self * oR + cross * oL;
            L[i] = (dry * inL + wet * wL) * outGain;
            if (R) R[i] = (dry * inR + wet * wR) * outGain;
            o[0] = oL; o[1] = oR;
        }
    }
};
} // namespace nkfx
