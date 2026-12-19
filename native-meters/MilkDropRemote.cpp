#include "foobar2000/SDK/foobar2000.h"
#include "MilkDropRemote.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <fstream>
#include <string_view>
#include <dwmapi.h>

thread_local MilkDropRemote* MilkDropRemote::opening = nullptr;

void MilkDropRemote::place(HWND script, HWND receiver, Bounds bounds, bool visible)
{
    {
        std::lock_guard lock(gate);
        desired = visible ? bounds : Bounds{};
    }
    if (worker.joinable() || !visible) return;
    const auto token = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(script));
    worker = std::jthread([this, token, receiver](std::stop_token stop) { run(stop, token, receiver); });
    PostMessageW(receiver, openMessage, 0, 0);
}

void MilkDropRemote::open(HWND receiver)
{
    // MilkDrop 0.10.6-rc1 registers this checkbox with foobar2000.
    static constexpr GUID remoteControl{
        0x1de563e8, 0x3479, 0x4500, {0x8b, 0x98, 0x2f, 0x2e, 0x6d, 0xe8, 0x4f, 0x38}};
    advconfig_entry_checkbox::ptr setting;
    if (advconfig_entry::g_find_t(setting, remoteControl) && !setting->get_state())
        setting->set_state(true);

    // Let MilkDrop start in the bundled preset folder on a new profile.
    static constexpr GUID presetDirectory{
        0xfa9e467b, 0xfe6d, 0x4d79, {0x83, 0x98, 0xcd, 0x3d, 0x8b, 0xf4, 0x7a, 0x63}};
    advconfig_entry_string::ptr presetSetting;
    if (advconfig_entry::g_find_t(presetSetting, presetDirectory)) {
        pfc::string8 current;
        presetSetting->get_state(current);
        if (current.is_empty())
            presetSetting->set_state("%fb2k_profile_path%\\milkdrop2\\presets\\HiFoo Smoke\\");
    }

    if (!opening) {
        hook = SetWindowsHookExW(WH_CALLWNDPROC, cloakOnShow, nullptr, GetCurrentThreadId());
        if (hook) {
            opening = this;
            if (!SetTimer(receiver, startupTimer, 2000, nullptr)) showStartupWindow(receiver);
        }
    }
    for (auto menu : mainmenu_commands::enumerate()) {
        for (t_uint32 index = 0; index < menu->get_command_count(); ++index) {
            pfc::string8 name;
            menu->get_name(index, name);
            if (std::string_view(name.get_ptr()) == "MilkDrop") {
                menu->execute(index, {});
                return;
            }
        }
    }
    showStartupWindow(receiver);
}

void MilkDropRemote::showStartupWindow(HWND receiver)
{
    KillTimer(receiver, startupTimer);
    if (hook) {
        UnhookWindowsHookEx(hook);
        hook = nullptr;
        opening = nullptr;
    }
    if (IsWindow(cloaked)) {
        const BOOL off = FALSE;
        DwmSetWindowAttribute(cloaked, DWMWA_CLOAK, &off, sizeof(off));
    }
    cloaked = nullptr;
}

void MilkDropRemote::stop()
{
    if (!worker.joinable()) return;
    worker.request_stop();
    worker.join();
}

LRESULT CALLBACK MilkDropRemote::cloakOnShow(int code, WPARAM wparam, LPARAM lparam)
{
    if (code >= 0 && opening && !opening->cloaked) {
        const auto& call = *reinterpret_cast<const CWPSTRUCT*>(lparam);
        const bool showing = (call.message == WM_SHOWWINDOW && call.wParam) ||
            (call.message == WM_WINDOWPOSCHANGING && call.lParam &&
                (reinterpret_cast<const WINDOWPOS*>(call.lParam)->flags & SWP_SHOWWINDOW));
        if (showing) {
            wchar_t name[48]{};
            if (GetClassNameW(call.hwnd, name, std::size(name)) &&
                std::wstring_view(name) == L"{483DF8E3-09E3-40d2-BEB8-67284CE3559F}") {
                const BOOL on = TRUE;
                if (SUCCEEDED(DwmSetWindowAttribute(call.hwnd, DWMWA_CLOAK, &on, sizeof(on))))
                    opening->cloaked = call.hwnd;
            }
        }
    }
    return CallNextHookEx(nullptr, code, wparam, lparam);
}

std::vector<std::wstring> MilkDropRemote::pipes()
{
    const auto prefix = L"Milkwave_" + std::to_wstring(GetCurrentProcessId()) + L"_";
    const std::wstring base = LR"(\\.\pipe\)";
    std::vector<std::wstring> paths;
    WIN32_FIND_DATAW entry{};
    const HANDLE found = FindFirstFileW((base + L"*").c_str(), &entry);
    if (found != INVALID_HANDLE_VALUE) {
        do {
            const std::wstring_view path = entry.cFileName;
            const auto slash = path.find_last_of(L'\\');
            const auto name = path.substr(slash == path.npos ? 0 : slash + 1);
            if (name.starts_with(prefix)) paths.emplace_back(base + entry.cFileName);
        } while (FindNextFileW(found, &entry));
        FindClose(found);
    }
    // The LOCAL namespace is available to components running in the player process.
    paths.push_back(base + L"LOCAL\\" + prefix + L"0");
    paths.push_back(base + prefix + L"0");
    return paths;
}

struct MilkDropRemote::Pipe {
    HANDLE handle = INVALID_HANDLE_VALUE;
    DWORD error = ERROR_SUCCESS;
    ~Pipe() { close(); }
    void close()
    {
        if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
        handle = INVALID_HANDLE_VALUE;
    }
    bool connect(const std::wstring& path)
    {
        close();
        handle = CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        DWORD mode = PIPE_READMODE_MESSAGE | PIPE_NOWAIT;
        if (handle != INVALID_HANDLE_VALUE && SetNamedPipeHandleState(handle, &mode, nullptr, nullptr))
            return true;
        error = GetLastError();
        close();
        return false;
    }
    bool send(const std::wstring& text)
    {
        if (handle == INVALID_HANDLE_VALUE) return false;
        DWORD written = 0;
        const auto bytes = static_cast<DWORD>((text.size() + 1) * sizeof(wchar_t));
        if (WriteFile(handle, text.c_str(), bytes, &written, nullptr) && written == bytes) return true;
        close();
        return false;
    }
    std::wstring receive()
    {
        DWORD bytes = 0, messageBytes = 0, read = 0;
        if (!PeekNamedPipe(handle, nullptr, 0, nullptr, &bytes, &messageBytes)) {
            close();
            return {};
        }
        if (!messageBytes) return {};
        if (messageBytes > 131072 || messageBytes % sizeof(wchar_t)) {
            close();
            return {};
        }
        std::wstring message(messageBytes / sizeof(wchar_t), L'\0');
        if (!ReadFile(handle, message.data(), messageBytes, &read, nullptr)) {
            close();
            return {};
        }
        message.resize(read / sizeof(wchar_t));
        if (!message.empty() && message.back() == L'\0') message.pop_back();
        return message;
    }
};

bool MilkDropRemote::floating(Pipe& pipe, std::stop_token stop)
{
    if (!pipe.send(L"HELLO")) return false;
    for (int retry = 0; retry < 20 && !stop.stop_requested(); ++retry) {
        auto reply = pipe.receive();
        if (reply.starts_with(L"CAPS|")) {
            const auto features = reply.find(L"|F=");
            if (features == reply.npos || reply.find(L"|FLOATING=1|") == reply.npos) return false;
            const auto start = features + 3;
            const auto end = reply.find(L'|', start);
            return (L"," + reply.substr(start, end - start) + L",").find(L",EMBED,") != reply.npos;
        }
        if (pipe.handle == INVALID_HANDLE_VALUE) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(15));
    }
    return false;
}

void MilkDropRemote::run(std::stop_token stop, uint32_t token, HWND receiver)
{
    using namespace std::chrono_literals;
    using Clock = std::chrono::steady_clock;
    pfc::string8 nativePath;
    const auto raw = core_api::get_profile_path();
    filesystem::g_get_native_path(raw, nativePath);
    const pfc::stringcvt::string_wide_from_utf8 profile(nativePath.is_empty() ? raw : nativePath.c_str());
    const std::filesystem::path profileDirectory(profile.get_ptr());
    const auto directory = profileDirectory / L"hifoo-ultrawide";
    const auto smokePreset = profileDirectory / L"milkdrop2" / L"presets" / L"HiFoo Smoke" / L"Smoke 1998.milk";
    std::error_code presetError;
    const auto startupPreset = std::filesystem::is_regular_file(smokePreset, presetError)
        ? smokePreset.wstring() : std::wstring(L"Smoke 1998.milk");
    const auto stem = L"milkdrop-" + std::to_wstring(token);
    std::string lastState;
    const auto publish = [&](const std::string& value) {
        if (lastState == value) return;
        std::ofstream out(directory / (stem + L".state"), std::ios::trunc);
        if (out << value) lastState = value;
    };
    const HANDLE changes = FindFirstChangeNotificationW(directory.c_str(), FALSE, FILE_NOTIFY_CHANGE_FILE_NAME);
    bool checkCommands = true, embedded = false, initial = true;
    std::wstring lastBounds, preset;
    int locked = -1;
    Pipe pipe;
    const auto quickConnectUntil = Clock::now() + 2s;
    auto nextConnect = Clock::time_point{}, nextPoll = Clock::time_point{};
    while (!stop.stop_requested()) {
        const auto now = Clock::now();
        if (pipe.handle == INVALID_HANDLE_VALUE && now >= nextConnect) {
            nextConnect = now + (now < quickConnectUntil ? 80ms : 1s);
            embedded = false;
            locked = -1;
            lastBounds.clear();
            std::string diagnostic;
            for (const auto& path : pipes()) {
                if (pipe.connect(path) && floating(pipe, stop)) {
                    pipe.send(L"EMBED=" + std::to_wstring(token));
                    break;
                }
                diagnostic += std::to_string(pipe.error) + " ";
                pipe.close();
            }
            if (pipe.handle == INVALID_HANDLE_VALUE) publish("remote-unavailable\n\n\nPipe: " + diagnostic);
        }
        if (pipe.handle != INVALID_HANDLE_VALUE) {
            for (int i = 0; i < 16; ++i) {
                const auto reply = pipe.receive();
                if (reply.empty()) break;
                if (reply == L"EMBED=" + std::to_wstring(token)) {
                    embedded = true;
                    PostMessageW(receiver, embeddedMessage, 0, 0);
                }
                else if (reply.starts_with(L"PRESET=")) preset=std::filesystem::path(reply.substr(7)).filename().wstring();
                else if (reply.starts_with(L"SETTINGS|")) {
                    const auto field = reply.find(L"|LOCKED=");
                    if (field != reply.npos && field + 8 < reply.size()) locked = reply[field + 8] == L'1';
                }
            }
            if (embedded) {
                Bounds bounds;
                { std::lock_guard lock(gate); bounds = desired; }
                const auto target = L"BOUNDS=" + std::to_wstring(bounds.x) + L"," + std::to_wstring(bounds.y) +
                    L"," + std::to_wstring(bounds.width) + L"," + std::to_wstring(bounds.height);
                if (target != lastBounds && pipe.send(target)) lastBounds = target;
                if (initial && bounds.width && pipe.send(L"PRESET=" + startupPreset)) initial = false;
                if (now >= nextPoll) {
                    pipe.send(L"STATE");
                    nextPoll = now + 750ms;
                }
                if (changes != INVALID_HANDLE_VALUE && WaitForSingleObject(changes, 0) == WAIT_OBJECT_0) {
                    FindNextChangeNotification(changes);
                    checkCommands = true;
                }
                if (checkCommands && locked != -1) {
                    checkCommands = false;
                    commands(pipe, directory, stem, locked);
                }
                const pfc::stringcvt::string_utf8_from_wide utf8(preset.c_str());
                if (locked != -1) publish("ready\n" + std::to_string(locked) + "\n" + utf8.get_ptr());
                else publish("remote-waiting");
            }
        }
        std::this_thread::sleep_for(40ms);
    }
    if (changes != INVALID_HANDLE_VALUE) FindCloseChangeNotification(changes);
}

void MilkDropRemote::commands(Pipe& pipe, const std::filesystem::path& directory, const std::wstring& stem, int& locked)
{
    std::vector<std::filesystem::path> requests;
    std::error_code error;
    for (std::filesystem::directory_iterator it(directory,error), end; !error && it != end; it.increment(error)) {
        const auto name = it->path().filename().wstring();
        if (name.starts_with(stem + L".command-") && name.ends_with(L".txt")) requests.push_back(it->path());
    }
    std::sort(requests.begin(), requests.end());
    for (const auto& path : requests) {
        std::string action;
        { std::ifstream input(path, std::ios::binary); std::getline(input, action); }
        if (action.starts_with("\xef\xbb\xbf")) action.erase(0, 3);
        if (!action.empty() && action.back() == '\r') action.pop_back();
        if (action == "lock") {
            if (pipe.send(locked ? L"PRESET_LOCK=0" : L"PRESET_LOCK=1")) locked = !locked;
        } else if (action == "fullscreen") pipe.send(L"SIGNAL|FULLSCREEN");
        else if (!locked && action == "previous") pipe.send(L"SIGNAL|PREV_PRESET");
        else if (!locked && action == "next") pipe.send(L"SIGNAL|NEXT_PRESET");
        std::filesystem::remove(path, error);
    }
}
