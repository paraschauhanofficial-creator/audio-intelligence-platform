// A tiny WebSocket server on 127.0.0.1 so a normal browser tab can receive the
// master feed too (the plugin window gets it directly). Send-only: the page
// never needs to talk back. Only pages from the NOKASHI site or localhost are
// accepted (browsers always send their Origin), so no other website can listen
// to your mix.
#pragma once
#include <juce_core/juce_core.h>
#include <functional>
#include <memory>
#include <vector>

class LinkServer : private juce::Thread
{
public:
    LinkServer();
    ~LinkServer() override;

    /** Starts listening; returns false if the port is taken (another NOKASHI Link instance has it). */
    bool start (int port);
    void stop();
    bool isListening() const noexcept { return listening.load(); }

    void setAllowedOrigins (const juce::StringArray& origins);
    /** Text sent to each client right after it connects (the session details). */
    std::function<juce::String()> greeting;

    void sendBinary (const void* data, size_t size);
    void sendText (const juce::String& text);
    int numClients() const;

private:
    void run() override;
    bool handshake (juce::StreamingSocket& s);
    bool originAllowed (const juce::String& origin) const;
    static bool writeFrame (juce::StreamingSocket& s, int opcode, const void* data, size_t size);
    void broadcast (int opcode, const void* data, size_t size);

    juce::StreamingSocket listener;
    std::atomic<bool> listening { false };
    int port = 0;
    mutable juce::CriticalSection lock;
    std::vector<std::unique_ptr<juce::StreamingSocket>> clients;
    juce::StringArray allowed;
};
