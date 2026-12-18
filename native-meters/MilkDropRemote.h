#pragma once

#include <windows.h>
#include <cstdint>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

struct Bounds { int x = 0, y = 0, width = 0, height = 0; };

// MilkDrop 0.10.6's floating instance owns embedding and fullscreen restoration.
class MilkDropRemote {
public:
    static constexpr UINT_PTR startupTimer = 3;
    static constexpr UINT openMessage = WM_APP + 33;
    static constexpr UINT embeddedMessage = WM_APP + 34;

    void place(HWND script, HWND receiver, Bounds bounds, bool visible);

    void open(HWND receiver);

    void showStartupWindow(HWND receiver);

    void stop();

private:
    std::mutex gate;
    Bounds desired;
    std::jthread worker;
    HHOOK hook = nullptr;
    HWND cloaked = nullptr;
    static thread_local MilkDropRemote* opening;

    static LRESULT CALLBACK cloakOnShow(int code, WPARAM wparam, LPARAM lparam);

    static std::vector<std::wstring> pipes();

    struct Pipe;

    static bool floating(Pipe& pipe, std::stop_token stop);

    void run(std::stop_token stop, uint32_t token, HWND receiver);

    static void commands(Pipe& pipe, const std::filesystem::path& directory, const std::wstring& stem, int& locked);
};
