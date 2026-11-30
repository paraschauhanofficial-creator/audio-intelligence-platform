#include "LinkServer.h"
#include "Sha1.h"

LinkServer::LinkServer() : juce::Thread ("NOKASHI Link server") {}
LinkServer::~LinkServer() { stop(); }

bool LinkServer::start (int p)
{
    port = p;
    if (! listener.createListener (port, "127.0.0.1"))
        return false;
    listening = true;
    startThread();
    return true;
}

void LinkServer::stop()
{
    signalThreadShouldExit();
    listener.close();
    stopThread (2000);
    listening = false;
    const juce::ScopedLock sl (lock);
    clients.clear();
}

void LinkServer::setAllowedOrigins (const juce::StringArray& origins)
{
    const juce::ScopedLock sl (lock);
    allowed = origins;
}

int LinkServer::numClients() const
{
    const juce::ScopedLock sl (lock);
    return (int) clients.size();
}

bool LinkServer::originAllowed (const juce::String& origin) const
{
    const auto o = origin.trim().toLowerCase();
    if (o.startsWith ("http://localhost:") || o == "http://localhost" || o.startsWith ("http://127.0.0.1"))
        return true;
    const juce::ScopedLock sl (lock);
    for (auto& a : allowed)
        if (a.isNotEmpty() && o == a.trim().toLowerCase().trimCharactersAtEnd ("/"))
            return true;
    return false;
}

void LinkServer::run()
{
    while (! threadShouldExit())
    {
        if (listener.waitUntilReady (true, 250) <= 0)
            continue;
        std::unique_ptr<juce::StreamingSocket> s (listener.waitForNextConnection());
        if (s == nullptr || threadShouldExit())
            continue;
        if (! handshake (*s))
            continue;
        if (greeting)
        {
            const auto g = greeting().toStdString();
            writeFrame (*s, 0x1, g.data(), g.size());
        }
        const juce::ScopedLock sl (lock);
        clients.push_back (std::move (s));
    }
}

bool LinkServer::handshake (juce::StreamingSocket& s)
{
    // read the HTTP upgrade request (small; give the browser 2 s)
    std::string req;
    char buf[1024];
    const auto until = juce::Time::getMillisecondCounter() + 2000;
    while (req.find ("\r\n\r\n") == std::string::npos && req.size() < 16384)
    {
        if (juce::Time::getMillisecondCounter() > until || s.waitUntilReady (true, 200) < 0)
            return false;
        const int n = s.read (buf, sizeof (buf), false);
        if (n < 0) return false;
        req.append (buf, (size_t) n);
    }

    juce::String key, origin;
    bool upgrade = false;
    for (auto& line : juce::StringArray::fromLines (juce::String (req)))
    {
        const auto name = line.upToFirstOccurrenceOf (":", false, false).trim().toLowerCase();
        const auto value = line.fromFirstOccurrenceOf (":", false, false).trim();
        if (name == "sec-websocket-key") key = value;
        else if (name == "origin") origin = value;
        else if (name == "upgrade" && value.equalsIgnoreCase ("websocket")) upgrade = true;
    }

    auto reply = [&s] (const juce::String& r) { const auto t = r.toStdString(); s.write (t.data(), (int) t.size()); };
    if (! upgrade || key.isEmpty())
    {
        reply ("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n");
        return false;
    }
    if (! originAllowed (origin))
    {
        reply ("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
        return false;
    }

    const auto digest = nk::sha1 ((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toStdString());
    const auto accept = juce::Base64::toBase64 (digest.data(), digest.size());
    reply ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
    return true;
}

bool LinkServer::writeFrame (juce::StreamingSocket& s, int opcode, const void* data, size_t size)
{
    uint8_t h[10];
    size_t hl = 2;
    h[0] = (uint8_t) (0x80 | opcode); // FIN + opcode, server frames are never masked
    if (size < 126) h[1] = (uint8_t) size;
    else if (size < 65536) { h[1] = 126; h[2] = (uint8_t) (size >> 8); h[3] = (uint8_t) size; hl = 4; }
    else { h[1] = 127; for (int i = 0; i < 8; ++i) h[2 + i] = (uint8_t) ((uint64_t) size >> (56 - 8 * i)); hl = 10; }
    return s.write (h, (int) hl) == (int) hl && s.write (data, (int) size) == (int) size;
}

void LinkServer::broadcast (int opcode, const void* data, size_t size)
{
    const juce::ScopedLock sl (lock);
    for (auto it = clients.begin(); it != clients.end();)
    {
        auto& c = **it;
        // a client that can't take data right now skips this frame rather than stalling everyone
        const int ready = c.waitUntilReady (false, 0);
        if (ready < 0 || ! c.isConnected() || (ready > 0 && ! writeFrame (c, opcode, data, size)))
            it = clients.erase (it);
        else
            ++it;
    }
}

void LinkServer::sendBinary (const void* data, size_t size) { broadcast (0x2, data, size); }
void LinkServer::sendText (const juce::String& text) { const auto t = text.toStdString(); broadcast (0x1, t.data(), t.size()); }
