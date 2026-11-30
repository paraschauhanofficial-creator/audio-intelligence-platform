// NOKASHI Link — goes last on the master. Audio passes through untouched; a
// copy of the master plus the DAW transport is sent to Mix Doctor Live, both to
// the plugin's own window and to browser tabs on this computer.
#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "LinkServer.h"

class LinkProcessor : public juce::AudioProcessor, private juce::Timer, private juce::Thread
{
public:
    static constexpr int port = 47811;

    LinkProcessor();
    ~LinkProcessor() override;

    // ── AudioProcessor ──────────────────────────────────────────────────────
    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using juce::AudioProcessor::processBlock;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }
    const juce::String getName() const override { return "NOKASHI Link"; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock&) override {}
    void setStateInformation (const void*, int) override {}
    void updateTrackProperties (const TrackProperties& p) override;

    // ── link ───────────────────────────────────────────────────────────────
    /** Session details as JSON: host, session title, track, sample rate. */
    juce::String sessionJson() const;
    /** The NOKASHI site the window opens (empty until set). */
    juce::String siteUrl() const;
    void setSiteUrl (const juce::String& url);
    juce::String pageUrl() const { return siteUrl().trimCharactersAtEnd ("/") + "/projects/compare?link=1"; }
    bool serverRunning() const { return server.isListening(); }

    std::atomic<bool> editorOpen { false };

private:
    void timerCallback() override; // message thread: session title, every second
    void run() override;           // sender thread: drains the audio FIFO every ~25 ms
    void sendChunk (int frames);
    juce::File settingsFile() const;
    void applyAllowedOrigins();

    // audio FIFO (audio thread → sender thread), stereo
    static constexpr int fifoSize = 1 << 17;
    juce::AbstractFifo fifo { fifoSize };
    juce::AudioBuffer<float> ring { 2, fifoSize };

    // transport per block, keyed by the running sample count
    struct BlockInfo { juce::int64 start = 0; double ht = 0, bpm = 0, ppq = 0, loopStart = 0, loopEnd = 0; int num = 0, den = 0; bool play = false, hasTime = false, looping = false; };
    static constexpr int infoSize = 4096;
    juce::AbstractFifo infoFifo { infoSize };
    std::vector<BlockInfo> infos = std::vector<BlockInfo> (infoSize);
    juce::int64 written = 0;       // audio thread only
    juce::int64 sent = 0;          // sender thread only
    BlockInfo cur, next; bool haveNext = false;

    std::atomic<double> sr { 48000.0 };
    std::atomic<int> pendingPosts { 0 };
    juce::uint32 seq = 0;
    std::vector<juce::int16> pcm;
    juce::MemoryBlock msg;

    LinkServer server;
    std::shared_ptr<std::atomic<bool>> alive = std::make_shared<std::atomic<bool>> (true);

    mutable juce::CriticalSection infoLock;
    juce::String host, session, track, site;
    juce::String lastSession;
    int sessionTick = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (LinkProcessor)
};
