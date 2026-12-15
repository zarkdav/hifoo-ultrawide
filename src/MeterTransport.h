#pragma once
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>
#include <array>
#include <atomic>
#include <mutex>
#include <thread>
#include <string>
#include <cstdio>
#include <cerrno>

// A portable, read-only IPC endpoint.  The audio data never touches disk.
// A one-time descriptor lets Spider Monkey Panel discover the random port/token.
class MeterTransport {
    SOCKET listener = INVALID_SOCKET;
    bool winsock = false;
    std::atomic<bool> running{false};
    std::thread worker;
    std::mutex mutex;
    std::wstring descriptor;
    std::string token, spectrum;
    std::string failure;
    std::array<int, 4> peaks{};

    static bool sendAll(SOCKET socket, const std::string& data) {
        size_t offset = 0;
        while (offset < data.size()) {
            int n = send(socket, data.data() + offset, static_cast<int>(data.size() - offset), 0);
            if (n <= 0) return false;
            offset += n;
        }
        return true;
    }
    std::string snapshot() {
        std::lock_guard<std::mutex> guard(mutex);
        if (spectrum.empty()) return {};
        std::string body = spectrum;
        for (int value : peaks) body += ',' + std::to_string(value);
        return body;
    }
    void serve(SOCKET client) {
        const DWORD timeout = 300;
        const BOOL yes = TRUE;
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
        setsockopt(client, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&yes), sizeof(yes));
        std::string buffer;
        char bytes[2048];
        while (running) {
            auto end = buffer.find("\r\n\r\n");
            if (end == std::string::npos) {
                const int n = recv(client, bytes, sizeof(bytes), 0);
                if (n <= 0) break;
                buffer.append(bytes, n);
                if (buffer.size() > 8192) break;
                continue;
            }
            const std::string header = buffer.substr(0, end + 4);
            buffer.erase(0, end + 4);
            const auto lineEnd = header.find("\r\n");
            const std::string request = header.substr(0, lineEnd);
            const std::string allowed = "GET /" + token + "/frame HTTP/1.";
            const bool valid = request == allowed + "1" || request == allowed + "0";
            const std::string body = valid ? snapshot() : "";
            const bool close = !valid || header.find("Connection: close") != std::string::npos ||
                header.find("connection: close") != std::string::npos || request == allowed + "0";
            const char* status = !valid ? "404 Not Found" : body.empty() ? "503 Service Unavailable" : "200 OK";
            std::string response = std::string("HTTP/1.1 ") + status +
                "\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nContent-Length: " + std::to_string(body.size()) +
                "\r\nConnection: " + (close ? "close" : "keep-alive") + "\r\n\r\n" + body;
            if (!sendAll(client, response) || close) break;
        }
        closesocket(client);
    }
    void run() {
        while (running) {
            fd_set ready;
            FD_ZERO(&ready); FD_SET(listener, &ready);
            timeval timeout{0, 100000};
            if (select(0, &ready, nullptr, nullptr, &timeout) <= 0) continue;
            SOCKET client = accept(listener, nullptr, nullptr);
            if (client != INVALID_SOCKET) serve(client);
        }
    }
public:
    MeterTransport() = default;
    MeterTransport(const MeterTransport&) = delete;
    MeterTransport& operator=(const MeterTransport&) = delete;
    ~MeterTransport() { stop(); }
    const std::string& error() const { return failure; }
    bool fail(const char* stage, long code) {
        failure = std::string(stage) + ": " + std::to_string(code);
        return false;
    }

    bool start(const std::wstring& path) {
        WSADATA data{};
        const int wsa = WSAStartup(MAKEWORD(2, 2), &data);
        if (wsa != 0) return fail("WSAStartup", wsa);
        winsock = true;
        listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (listener == INVALID_SOCKET) return fail("socket", WSAGetLastError());
        BOOL exclusive = TRUE;
        setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&exclusive), sizeof(exclusive));
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        address.sin_port = 0;
        if (bind(listener, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) return fail("bind", WSAGetLastError());
        if (listen(listener, 4) != 0) return fail("listen", WSAGetLastError());
        int size = sizeof(address);
        if (getsockname(listener, reinterpret_cast<sockaddr*>(&address), &size) != 0) return fail("getsockname", WSAGetLastError());
        unsigned char random[16]{};
        const auto randomStatus = BCryptGenRandom(nullptr, random, sizeof(random), BCRYPT_USE_SYSTEM_PREFERRED_RNG);
        if (randomStatus != 0) return fail("BCryptGenRandom", randomStatus);
        static const char hex[] = "0123456789abcdef";
        for (auto b : random) { token += hex[b >> 4]; token += hex[b & 15]; }
        // Discovery is a one-time, validated record. Avoid rename operations
        // on redirected/AppContainer temporary paths (which can reject it).
        FILE* file = nullptr;
        const auto fileError = _wfopen_s(&file, path.c_str(), L"w");
        if (fileError != 0) return fail("descriptor open", fileError);
        descriptor = path;
        const int written = fprintf(file, "%u,%s\n", static_cast<unsigned>(ntohs(address.sin_port)), token.c_str());
        const int closed = fclose(file);
        if (written <= 0 || closed != 0) return fail("descriptor write", errno);
        running = true;
        try { worker = std::thread(&MeterTransport::run, this); }
        catch (...) { running = false; return fail("worker thread", 1); }
        return true;
    }
    void setSpectrum(std::string value) {
        std::lock_guard<std::mutex> guard(mutex);
        spectrum = std::move(value);
    }
    void setPeaks(const std::array<int, 4>& value) {
        std::lock_guard<std::mutex> guard(mutex);
        peaks = value;
    }
    void stop() {
        running = false;
        if (worker.joinable()) worker.join();
        if (listener != INVALID_SOCKET) { closesocket(listener); listener = INVALID_SOCKET; }
        if (!descriptor.empty()) { DeleteFileW(descriptor.c_str()); descriptor.clear(); }
        if (winsock) { WSACleanup(); winsock = false; }
    }
};
