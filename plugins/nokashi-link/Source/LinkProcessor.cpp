#include "LinkProcessor.h"
#include "LinkEditor.h"
#include "HostWindow.h"

LinkProcessor::LinkProcessor()
    : juce::AudioProcessor (BusesProperties()
                                .withInput ("Input", juce::AudioChannelSet::stereo(), true)
                                .withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      juce::Thread ("NOKASHI Link sender")
{
    host = juce::PluginHostType().getHostDescription();

    // the site address: settings file first, then the one built in
    if (auto json = juce::JSON::parse (settingsFile()); json.isObject())
        site = json.getProperty ("site", {}).toString();
    if (site.isEmpty())
        site = NOKASHI_SITE_URL;

    server.greeting = [this] { return sessionJson(); };
    applyAllowedOrigins();
    server.start (port); // a second instance simply doesn't serve browser tabs; its window still works

    startThread (juce::Thread::Priority::normal);
    startTimer (1000);
}

LinkProcessor::~LinkProcessor()
{
    *alive = false;
    stopTimer();
    stopThread (2000);
    server.stop();
}

bool LinkProcessor::isBusesLayoutSupported (const BusesLayout& l) const
{
    // Every DAW's master: mono, stereo or surround (Pro Tools / Nuendo 5.1, 7.1, Atmos beds…), in = out.
    // Logic / GarageBand also ask for mono → stereo. The first two channels (L/R) are what Mix Doctor hears.
    const auto in = l.getMainInputChannelSet(), out = l.getMainOutputChannelSet();
    if (out.isDisabled() || out.size() > 16) return false;
    if (in == out) return true;
    return in == juce::AudioChannelSet::mono() && out == juce::AudioChannelSet::stereo();
}

void LinkProcessor::prepareToPlay (double sampleRate, int)
{
    sr = sampleRate;   // any rate the DAW runs at (44.1 – 192 kHz); the page resamples
    setLatencySamples (0);
}

void LinkProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;
    const int n = buffer.getNumSamples();
    if (n <= 0) return;

    // transport for this block
    BlockInfo bi;
    bi.start = written;
    if (auto* ph = getPlayHead())
    {
        if (auto pos = ph->getPosition())
        {
            bi.play = pos->getIsPlaying() || pos->getIsRecording();
            if (auto b = pos->getBpm()) bi.bpm = *b;
            // hosts report the playhead differently: seconds, samples or only quarter notes (some VST3 / CLAP hosts)
            if (auto t = pos->getTimeInSeconds()) { bi.ht = *t; bi.hasTime = true; }
            else if (auto s = pos->getTimeInSamples()) { bi.ht = (double) *s / sr.load(); bi.hasTime = true; }
            else if (auto q0 = pos->getPpqPosition(); q0 && bi.bpm > 0) { bi.ht = *q0 * 60.0 / bi.bpm; bi.hasTime = true; }
            if (auto ts = pos->getTimeSignature()) { bi.num = ts->numerator; bi.den = ts->denominator; }
            if (auto q = pos->getPpqPosition()) bi.ppq = *q;
            bi.looping = pos->getIsLooping();
            if (auto lp = pos->getLoopPoints()) { bi.loopStart = lp->ppqStart; bi.loopEnd = lp->ppqEnd; }
        }
    }
    {
        const auto w = infoFifo.write (1);
        if (w.blockSize1 > 0) infos[(size_t) w.startIndex1] = bi;
    }

    // copy of the master (the buffer itself is left untouched); mono → both sides, surround → L/R
    const int inCh = getTotalNumInputChannels();
    if (inCh == 1 && buffer.getNumChannels() > 1) buffer.copyFrom (1, 0, buffer, 0, 0, n); // mono in, stereo out: keep it audible on both sides
    const float* L = buffer.getReadPointer (0);
    const float* R = (inCh > 1 && buffer.getNumChannels() > 1) ? buffer.getReadPointer (1) : L;
    const auto w = fifo.write (n); // if nobody drains (shouldn't happen) the newest audio is dropped
    if (w.blockSize1 > 0) { ring.copyFrom (0, w.startIndex1, L, w.blockSize1); ring.copyFrom (1, w.startIndex1, R, w.blockSize1); }
    if (w.blockSize2 > 0) { ring.copyFrom (0, w.startIndex2, L + w.blockSize1, w.blockSize2); ring.copyFrom (1, w.startIndex2, R + w.blockSize1, w.blockSize2); }
    written += n;
}

void LinkProcessor::run()
{
    while (! threadShouldExit())
    {
        wait (25);
        int avail = fifo.getNumReady();
        // send in chunks of at most ~40 ms so the page's jitter buffer stays small
        const int maxChunk = juce::jmax (256, (int) (sr.load() * 0.04));
        while (avail > 0 && ! threadShouldExit())
        {
            const int n = juce::jmin (avail, maxChunk);
            sendChunk (n);
            avail -= n;
        }
    }
}

void LinkProcessor::sendChunk (int frames)
{
    // transport of the chunk's first sample
    for (;;)
    {
        if (! haveNext)
        {
            const auto r = infoFifo.read (1);
            if (r.blockSize1 > 0) { next = infos[(size_t) r.startIndex1]; haveNext = true; }
        }
        if (haveNext && next.start <= sent) { cur = next; haveNext = false; continue; }
        break;
    }
    const double rate = sr.load();
    const bool play = cur.play && cur.hasTime;
    const double ht = cur.ht + (double) (sent - cur.start) / rate;

    // 16-bit interleaved
    pcm.resize ((size_t) frames * 2);
    {
        const auto r = fifo.read (frames);
        auto put = [this] (int start, int size, int offset)
        {
            const float* L = ring.getReadPointer (0, start);
            const float* R = ring.getReadPointer (1, start);
            for (int i = 0; i < size; ++i)
            {
                pcm[(size_t) (offset + i) * 2] = (juce::int16) juce::jlimit (-32768, 32767, (int) std::lrint (L[i] * 32767.0f));
                pcm[(size_t) (offset + i) * 2 + 1] = (juce::int16) juce::jlimit (-32768, 32767, (int) std::lrint (R[i] * 32767.0f));
            }
        };
        if (r.blockSize1 > 0) put (r.startIndex1, r.blockSize1, 0);
        if (r.blockSize2 > 0) put (r.startIndex2, r.blockSize2, r.blockSize1);
    }
    sent += frames;

    const bool toEditor = editorOpen.load(), toServer = server.numClients() > 0;
    if (! toEditor && ! toServer) return;

    // header: everything the page needs to place this audio in the song
    auto* h = new juce::DynamicObject();
    h->setProperty ("v", 1);
    h->setProperty ("sr", rate);
    h->setProperty ("ch", 2);
    h->setProperty ("n", frames);
    h->setProperty ("seq", (int) seq++);
    h->setProperty ("play", play);
    h->setProperty ("ht", play ? juce::var (ht) : juce::var());
    h->setProperty ("bpm", cur.bpm > 0 ? juce::var (cur.bpm) : juce::var());
    h->setProperty ("num", cur.num > 0 ? juce::var (cur.num) : juce::var());
    h->setProperty ("den", cur.den > 0 ? juce::var (cur.den) : juce::var());
    if (play && cur.looping && cur.bpm > 0 && cur.loopEnd > cur.loopStart)
    {
        // loop points come in quarter notes; place them on the same clock as the playhead
        const double spq = 60.0 / cur.bpm;
        juce::Array<juce::var> lp { cur.ht + (cur.loopStart - cur.ppq) * spq, cur.ht + (cur.loopEnd - cur.ppq) * spq };
        h->setProperty ("loop", lp);
    }
    else
        h->setProperty ("loop", juce::var());
    const auto header = juce::JSON::toString (juce::var (h), true).toStdString();

    const auto hl = (juce::uint32) header.size();
    msg.setSize (4 + header.size() + pcm.size() * 2, false);
    auto* p = static_cast<char*> (msg.getData());
    p[0] = (char) (hl & 0xff); p[1] = (char) ((hl >> 8) & 0xff); p[2] = (char) ((hl >> 16) & 0xff); p[3] = (char) ((hl >> 24) & 0xff);
    std::memcpy (p + 4, header.data(), header.size());
    std::memcpy (p + 4 + header.size(), pcm.data(), pcm.size() * 2); // little-endian on every platform we build for

    if (toServer)
        server.sendBinary (msg.getData(), msg.getSize());

    if (toEditor && pendingPosts.load() < 8)
    {
        auto b64 = juce::Base64::toBase64 (msg.getData(), msg.getSize());
        ++pendingPosts;
        juce::MessageManager::callAsync ([this, a = alive, b64 = std::move (b64)]
        {
            if (! *a) return;
            --pendingPosts;
            if (auto* ed = dynamic_cast<LinkEditor*> (getActiveEditor()))
                ed->sendAudio (b64);
        });
    }
}

void LinkProcessor::timerCallback()
{
    // the session title can change any time (Save As, another session opened)
    const auto title = nk::findSessionTitle();
    bool changed = false;
    {
        const juce::ScopedLock sl (infoLock);
        if (title.isNotEmpty() && title != session) { session = title; changed = true; }
    }
    if (changed || ++sessionTick % 5 == 0)
    {
        const auto json = sessionJson();
        server.sendText (json);
        if (auto* ed = dynamic_cast<LinkEditor*> (getActiveEditor()))
            ed->sendSession (json);
    }
}

void LinkProcessor::updateTrackProperties (const TrackProperties& p)
{
    const juce::ScopedLock sl (infoLock);
    track = p.name.value_or (juce::String());
}

juce::String LinkProcessor::sessionJson() const
{
    auto* o = new juce::DynamicObject();
    o->setProperty ("type", "session");
    {
        const juce::ScopedLock sl (infoLock);
        o->setProperty ("host", host);
        o->setProperty ("session", session);
        o->setProperty ("track", track);
    }
    o->setProperty ("sr", sr.load());
    o->setProperty ("plugin", juce::String ("NOKASHI Link ") + NOKASHI_VERSION);
    return juce::JSON::toString (juce::var (o), true);
}

juce::File LinkProcessor::settingsFile() const
{
    return juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory).getChildFile ("NOKASHI").getChildFile ("link-settings.json");
}

juce::String LinkProcessor::siteUrl() const
{
    const juce::ScopedLock sl (infoLock);
    return site;
}

void LinkProcessor::setSiteUrl (const juce::String& url)
{
    auto u = url.trim().trimCharactersAtEnd ("/");
    if (u.isNotEmpty() && ! u.containsIgnoreCase ("://")) u = "https://" + u;
    {
        const juce::ScopedLock sl (infoLock);
        site = u;
    }
    auto* o = new juce::DynamicObject();
    o->setProperty ("site", u);
    const auto f = settingsFile();
    f.getParentDirectory().createDirectory();
    f.replaceWithText (juce::JSON::toString (juce::var (o)));
    applyAllowedOrigins();
}

void LinkProcessor::applyAllowedOrigins()
{
    // origin = scheme://host[:port] of the site
    const auto s = siteUrl();
    const auto scheme = s.upToFirstOccurrenceOf ("://", true, false);
    const auto rest = s.fromFirstOccurrenceOf ("://", false, false).upToFirstOccurrenceOf ("/", false, false);
    server.setAllowedOrigins ({ scheme + rest });
}

juce::AudioProcessorEditor* LinkProcessor::createEditor() { return new LinkEditor (*this); }

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new LinkProcessor(); }
