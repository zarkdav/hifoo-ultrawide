#include "foobar2000/SDK/foobar2000.h"
#include "ui_extension.h"
#include "MilkDropRemote.h"
#include "PlayerEqualizer.h"

#include <algorithm>
#include <array>
#include <bit>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <numbers>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <vector>
#include <windowsx.h>
#include <commctrl.h>
#include <dwmapi.h>

DECLARE_COMPONENT_VERSION("HiFoo Native Meters", "0.1.1", "Native stereo displays for HiFoo Ultrawide");
VALIDATE_COMPONENT_FILENAME("foo_vis_hifoo.dll");

namespace {
constexpr int bandCount = 48;
constexpr int rowCount = 12;
constexpr int historyLength = 128;
constexpr int fftSize = 4096;
constexpr UINT layoutChanged = WM_APP + 31;
constexpr UINT frameChanged = WM_APP + 32;
constexpr UINT_PTR resizeTimer = 1;
constexpr UINT_PTR eqTimer = 2;
constexpr uint32_t transparentKey = 0xff00ff;
constexpr uint32_t darkBackground = 0x0d1014;

bool isScriptPanel(HWND hwnd)
{
    wchar_t name[48]{};
    if (!hwnd || !GetClassNameW(hwnd, name, std::size(name))) return false;
    const std::wstring_view className(name);
    return className == L"foo_spider_monkey_panel_class" || className == L"foo_uie_jsplitter_class";
}

class PlayerFrame {
public:
    ~PlayerFrame() { detach(); }

    void attach(HWND script, HWND receiver)
    {
        const HWND root = GetAncestor(script, GA_ROOT);
        if (!root) return;
        if (root == window) {
            scriptPanel = script;
            return;
        }
        detach();
        if (!SetWindowSubclass(root, procedure, reinterpret_cast<UINT_PTR>(this),
                reinterpret_cast<DWORD_PTR>(receiver))) return;
        window = root;
        scriptPanel = script;
        originalFrame = GetWindowLongW(root, GWL_STYLE) & frameMask;
        DwmGetWindowAttribute(root, DWMWA_BORDER_COLOR, &originalBorder, sizeof(originalBorder));
        DwmGetWindowAttribute(root, DWMWA_WINDOW_CORNER_PREFERENCE, &originalCorners, sizeof(originalCorners));
        const COLORREF noBorder = DWMWA_COLOR_NONE;
        const DWORD square = DWMWCP_DONOTROUND;
        DwmSetWindowAttribute(root, DWMWA_BORDER_COLOR, &noBorder, sizeof(noBorder));
        DwmSetWindowAttribute(root, DWMWA_WINDOW_CORNER_PREFERENCE, &square, sizeof(square));
        setFrameStyle(0);
        update();
    }

    void update()
    {
        if (!IsWindow(window) || !IsWindow(scriptPanel) || IsIconic(window)) return;
        fitLayout();
        RECT bounds{};
        if (!GetWindowRect(window, &bounds)) return;
        const int width = bounds.right - bounds.left, height = bounds.bottom - bounds.top;
        const int diameter = IsZoomed(window) ? 0 : MulDiv(20, GetDpiForWindow(window), 96);
        if (width <= 0 || height <= 0 || (width == lastWidth && height == lastHeight && diameter == lastDiameter))
            return;
        if (diameter) {
            const HRGN rounded = CreateRoundRectRgn(0, 0, width, height + diameter, diameter, diameter);
            const HRGN boundsRegion = CreateRectRgn(0, 0, width, height);
            const bool applied = rounded && boundsRegion &&
                CombineRgn(rounded, rounded, boundsRegion, RGN_AND) != ERROR && SetWindowRgn(window, rounded, TRUE);
            if (boundsRegion) DeleteObject(boundsRegion);
            if (!applied) {
                if (rounded) DeleteObject(rounded);
                return;
            }
        } else {
            SetWindowRgn(window, nullptr, TRUE);
        }
        lastWidth = width;
        lastHeight = height;
        lastDiameter = diameter;
    }

    void detach()
    {
        if (!window) return;
        if (IsWindow(window)) {
            RemoveWindowSubclass(window, procedure, reinterpret_cast<UINT_PTR>(this));
            if (!core_api::is_shutting_down()) {
                SetWindowRgn(window, nullptr, TRUE);
                DwmSetWindowAttribute(window, DWMWA_BORDER_COLOR, &originalBorder, sizeof(originalBorder));
                DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, &originalCorners, sizeof(originalCorners));
                setFrameStyle(originalFrame);
            }
        }
        window = nullptr;
        lastWidth = lastHeight = lastDiameter = -1;
    }

    void startResize(HWND receiver, bool widthOnly)
    {
        if (!IsWindow(window) || IsZoomed(window) || !(GetAsyncKeyState(VK_LBUTTON) & 0x8000)) return;
        if (GetCursorPos(&resizeOrigin) && GetWindowRect(window, &resizeBounds)) {
            resizeWidthOnly = widthOnly;
            SetTimer(receiver, resizeTimer, 16, nullptr);
        }
    }

    void resize(HWND receiver)
    {
        POINT cursor{};
        if (!IsWindow(window) || !(GetAsyncKeyState(VK_LBUTTON) & 0x8000) || !GetCursorPos(&cursor)) {
            KillTimer(receiver, resizeTimer);
            return;
        }
        const auto dpi = GetDpiForWindow(window);
        const int width = resizeBounds.right - resizeBounds.left + cursor.x - resizeOrigin.x;
        const int startHeight = resizeBounds.bottom - resizeBounds.top;
        const int draggedHeight = startHeight + cursor.y - resizeOrigin.y;
        const int height = resizeWidthOnly ? startHeight : std::max(draggedHeight, MulDiv(320, dpi, 96));
        SetWindowPos(window, nullptr, 0, 0, std::max(width, MulDiv(535, dpi, 96)),
            height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    void dismissPopup(POINT point)
    {
        GUITHREADINFO info{sizeof(info)};
        if (!IsWindow(scriptPanel) || !ClientToScreen(scriptPanel, &point) ||
            !GetGUIThreadInfo(GetWindowThreadProcessId(scriptPanel, nullptr), &info) ||
            !(info.flags & GUI_POPUPMENUMODE) || !info.hwndMenuOwner ||
            GetAncestor(info.hwndMenuOwner, GA_ROOT) != window) return;
        PopupTest test{point, false, false};
        EnumThreadWindows(GetWindowThreadProcessId(scriptPanel, nullptr), checkPopup, reinterpret_cast<LPARAM>(&test));
        if (test.found && !test.inside) PostMessageW(info.hwndMenuOwner, WM_CANCELMODE, 0, 0);
    }

private:
    struct PopupTest { POINT point; bool found; bool inside; };
    static BOOL CALLBACK checkPopup(HWND hwnd, LPARAM argument)
    {
        auto& state = *reinterpret_cast<PopupTest*>(argument);
        wchar_t name[16]{};
        RECT rect{};
        if (!IsWindowVisible(hwnd) || !GetClassNameW(hwnd, name, std::size(name)) ||
            std::wstring_view(name) != L"#32768" || !GetWindowRect(hwnd, &rect)) return TRUE;
        state.found = true;
        state.inside = PtInRect(&rect, state.point) != FALSE;
        return !state.inside;
    }

    static constexpr LONG frameMask = WS_CAPTION | WS_THICKFRAME | WS_SYSMENU;
    HWND window = nullptr, scriptPanel = nullptr;
    LONG originalFrame = 0;
    COLORREF originalBorder = DWMWA_COLOR_DEFAULT;
    DWORD originalCorners = DWMWCP_DEFAULT;
    int lastWidth = -1, lastHeight = -1, lastDiameter = -1;
    POINT resizeOrigin{};
    RECT resizeBounds{};
    bool resizeWidthOnly = false;

    void setFrameStyle(LONG frame)
    {
        SetWindowLongW(window, GWL_STYLE, (GetWindowLongW(window, GWL_STYLE) & ~frameMask) | frame);
        SetWindowPos(window, nullptr, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    }

    void fitLayout()
    {
        HWND host = GetParent(scriptPanel);
        for (HWND parent; host && (parent = GetParent(host)) && parent != window; host = parent) {}
        if (!host || GetParent(host) != window) return;
        RECT outer{}, inner{};
        POINT rootOrigin{}, hostOrigin{};
        if (!GetClientRect(window, &outer) || !GetClientRect(host, &inner) ||
            !ClientToScreen(window, &rootOrigin) || !ClientToScreen(host, &hostOrigin) ||
            rootOrigin.x != hostOrigin.x || rootOrigin.y != hostOrigin.y) return;
        for (HWND child = GetWindow(window, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
            if (child == host || !IsWindowVisible(child)) continue;
            RECT childBounds{};
            if (GetWindowRect(child, &childBounds) && IsRectEmpty(&childBounds)) continue;
            wchar_t name[80]{};
            GetClassNameW(child, name, std::size(name));
            const std::wstring_view className(name);
            if (className == L"ReBarWindow32" || className == L"msctls_statusbar32" ||
                className.starts_with(L"columns_ui_status_pane")) return;
        }
        if (outer.right != inner.right || outer.bottom != inner.bottom)
            SetWindowPos(host, nullptr, 0, 0, outer.right, outer.bottom, SWP_NOZORDER | SWP_NOACTIVATE);
        fitScriptContainer();
    }

    void fitScriptContainer()
    {
        const HWND container = GetParent(scriptPanel);
        const HWND splitter = GetParent(container);
        if (!container || !splitter) return;

        constexpr std::array<std::wstring_view, 4> meterTitles{
            L"HiFoo spectrum", L"HiFoo spectrogram", L"HiFoo peak", L"HiFoo stereo meter"};
        unsigned meters = 0;
        for (HWND child = GetWindow(splitter, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
            if (child == container) continue;
            wchar_t title[48]{};
            GetWindowTextW(child, title, std::size(title));
            const auto meter = std::find(meterTitles.begin(), meterTitles.end(), std::wstring_view(title));
            RECT bounds{};
            if (meter == meterTitles.end() || !GetWindowRect(child, &bounds) ||
                (IsWindowVisible(child) && !IsRectEmpty(&bounds))) return;
            meters |= 1u << (meter - meterTitles.begin());
        }
        if (meters != (1u << meterTitles.size()) - 1) return;

        RECT area{}, current{};
        POINT origin{};
        if (!GetClientRect(splitter, &area) || !GetClientRect(container, &current) ||
            !ClientToScreen(container, &origin) || !ScreenToClient(splitter, &origin) ||
            origin.x || origin.y || area.right != current.right || area.bottom <= current.bottom) return;

        // The four empty meter slots still reserve divider pixels after reparenting.
        SetWindowPos(container, nullptr, 0, 0, area.right, area.bottom, SWP_NOZORDER | SWP_NOACTIVATE);
    }

    static LRESULT CALLBACK procedure(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam,
        UINT_PTR subclass, DWORD_PTR receiver)
    {
        if (message == WM_NCDESTROY) {
            RemoveWindowSubclass(hwnd, procedure, subclass);
            reinterpret_cast<PlayerFrame*>(subclass)->window = nullptr;
        } else if (message == WM_SIZE || message == WM_DPICHANGED || message == WM_WINDOWPOSCHANGED) {
            PostMessageW(reinterpret_cast<HWND>(receiver), frameChanged, 0, 0);
        }
        return DefSubclassProc(hwnd, message, wparam, lparam);
    }
};
constexpr std::array<uint32_t, 13> palette{
    0x0a131c, 0x152638, 0x203b50, 0x25516c, 0x296789, 0x307cab, 0x4090c0,
    0x52a0cd, 0x64b2dc, 0x7ac1e7, 0x91d0ee, 0xa9dff5, 0xc2edff
};
using Clock = std::chrono::steady_clock;
using Bands = std::array<uint8_t, 2 * bandCount>;

enum class View { spectrum, waterfall, peak, vu };

struct Frame {
    Bands spectrum{};
    std::array<double, 2> vu{}, peak{}, hold{};
    std::array<Bands, historyLength> history{};
    int nextColumn = 0;
    int columnCount = 0;
};

struct Placement {
    HWND script = nullptr;
    int mode = -1;
    Bounds plot, vu;
    double scale = 0;
    int refreshRate = 60;
    int64_t requestId = 0;
    int request = 0;
    int requestX = 0, requestY = 0;
    bool nativeMilkDrop = false;
};

class LayoutWatch {
public:
    explicit LayoutWatch(std::filesystem::path directory) : directory(std::move(directory)) {}
    ~LayoutWatch() { if (notification != INVALID_HANDLE_VALUE) FindCloseChangeNotification(notification); }

    bool read(HWND root, Placement& placement)
    {
        if (!IsWindow(script)) {
            if (notification != INVALID_HANDLE_VALUE) FindCloseChangeNotification(notification);
            notification = INVALID_HANDLE_VALUE;
            script = nullptr;
            previous.clear();
            EnumChildWindows(root, findScript, reinterpret_cast<LPARAM>(&script));
            if (!script) return false;
        }
        if (notification == INVALID_HANDLE_VALUE) {
            notification = FindFirstChangeNotificationW(directory.c_str(), FALSE,
                FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_SIZE);
            if (notification == INVALID_HANDLE_VALUE) return false;
            readPending = true;
        }
        if (WaitForSingleObject(notification, 0) == WAIT_OBJECT_0) {
            FindNextChangeNotification(notification);
            readPending = true;
        }
        if (!readPending) return false;
        readPending = false;

        const auto id = std::to_wstring(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(script)));
        std::ifstream file(directory / (L"geometry-" + id + L".txt"), std::ios::binary);
        std::string line;
        if (!std::getline(file, line) || line.size() > 200) return false;
        if (line.starts_with("\xef\xbb\xbf")) line.erase(0, 3);
        if (line == previous) return false;
        auto fields = line;
        std::replace(fields.begin(), fields.end(), ',', ' ');
        std::istringstream data(fields);
        int scale;
        Placement result;
        result.script = script;
        if (!(data >> result.mode >> result.plot.x >> result.plot.y >> result.plot.width >> result.plot.height
                   >> result.vu.x >> result.vu.y >> result.vu.width >> result.vu.height >> scale)) return false;
        result.scale = scale / 10000.0;
        int refreshRate;
        if (data >> refreshRate) result.refreshRate = std::clamp(refreshRate, 20, 200);
        data >> result.requestId >> result.request >> result.requestX >> result.requestY;
        data >> result.nativeMilkDrop;
        previous = line;
        placement = result;
        return true;
    }

private:
    static BOOL CALLBACK findScript(HWND hwnd, LPARAM state)
    {
        if (!isScriptPanel(hwnd)) return TRUE;
        *reinterpret_cast<HWND*>(state) = hwnd;
        return FALSE;
    }

    HWND script = nullptr;
    HANDLE notification = INVALID_HANDLE_VALUE;
    std::filesystem::path directory;
    std::string previous;
    bool readPending = false;
};

class Analysis {
public:
    void update(const audio_chunk& chunk, bool needSpectrum, bool appendHistory, Clock::time_point now)
    {
        const auto count = chunk.get_sample_count();
        const auto channels = chunk.get_channels();
        const auto rate = chunk.get_srate();
        const auto mask = chunk.get_channel_config();
        const auto* data = chunk.get_data();
        const auto used = std::min<t_size>(count, fftSize);
        const auto peakWindow = std::min<t_size>(used, rate / 60);
        std::array<double, 2> peaks{};
        for (int channel = 0; channel < 2; ++channel) {
            double energy = 0;
            const auto speaker = 1u << channel;
            const unsigned index = (mask & speaker) ? std::popcount(mask & (speaker - 1)) : channel;
            for (int i = 0; i < fftSize; ++i) {
                double sample = 0;
                if (data && channels && i >= fftSize - static_cast<int>(used)) {
                    const auto frame = count + i - fftSize;
                    const unsigned inputChannel = channels == 1 ? 0 : std::min(index, channels - 1);
                    sample = data[frame * channels + inputChannel];
                }
                energy += sample * sample;
                if (i >= fftSize - static_cast<int>(peakWindow))
                    peaks[channel] = std::max(peaks[channel], std::abs(sample));
                if (needSpectrum) bins[reverse[i]] = sample * window[i];
            }
            frame.vu[channel] = std::round(percent(10 * std::log10(std::max(1e-12, energy / fftSize))));
            if (needSpectrum) updateSpectrum(channel, rate);
        }
        const double seconds = last == Clock::time_point{} ? 0 : std::chrono::duration<double>(now - last).count();
        for (int channel = 0; channel < 2; ++channel) {
            const double level = std::max(-60.0, 20 * std::log10(std::max(1e-8, peaks[channel])));
            peakDb[channel] = std::max(level, peakDb[channel] - 33.3 * seconds);
            if (level >= holdDb[channel]) {
                holdDb[channel] = level;
                expires[channel] = now + std::chrono::seconds(1);
            } else if (now > expires[channel]) {
                const double release = std::chrono::duration<double>(now - std::max(last, expires[channel])).count();
                holdDb[channel] = std::max(peakDb[channel], holdDb[channel] - 20 * release);
            }
            frame.peak[channel] = percent(peakDb[channel]);
            frame.hold[channel] = percent(holdDb[channel]);
        }
        last = now;
        if (appendHistory) {
            frame.history[frame.nextColumn] = frame.spectrum;
            frame.nextColumn = (frame.nextColumn + 1) % historyLength;
            frame.columnCount = std::min(frame.columnCount + 1, historyLength);
        }
    }

    Analysis()
    {
        for (int i = 0, order = 0; i < fftSize; ++i) {
            reverse[i] = order;
            window[i] = 0.5 - 0.5 * std::cos(2 * std::numbers::pi * i / (fftSize - 1));
            if (i == fftSize - 1) break;
            int bit = fftSize / 2;
            while (order & bit) { order ^= bit; bit >>= 1; }
            order ^= bit;
        }
        for (int i = 0; i < fftSize / 2; ++i)
            twiddle[i] = std::polar(1.0, -2 * std::numbers::pi * i / fftSize);
        for (int i = 0; i <= bandCount; ++i)
            frequency[i] = 35.0 * std::pow(16000.0 / 35.0, i / static_cast<double>(bandCount));
    }

    Frame frame;

private:
    static double percent(double db) { return std::clamp((db + 60) * 100 / 60, 0.0, 100.0); }

    void updateSpectrum(int channel, unsigned rate)
    {
        for (int span = 2; span <= fftSize; span *= 2) {
            for (int start = 0; start < fftSize; start += span) {
                for (int i = 0; i < span / 2; ++i) {
                    auto& low = bins[start + i];
                    auto& high = bins[start + i + span / 2];
                    const auto rotated = high * twiddle[i * fftSize / span];
                    high = low - rotated;
                    low += rotated;
                }
            }
        }
        for (int band = 0; band < bandCount; ++band) {
            const auto index = [rate, this](int edge) {
                return std::clamp(static_cast<int>(std::ceil(frequency[edge] * fftSize / std::max(rate, 1u))), 0, fftSize / 2);
            };
            double magnitude = 0;
            const int begin = index(band), end = std::min(fftSize / 2, std::max(begin + 1, index(band + 1)));
            for (int bin = begin; bin < end; ++bin)
                magnitude = std::max(magnitude, std::abs(bins[bin]) * 4 / fftSize);
            const double db = 20 * std::log10(std::max(1e-8, magnitude));
            frame.spectrum[channel * bandCount + band] = static_cast<uint8_t>(std::clamp(std::lround((db + 72) / 6), 0L, 12L));
        }
    }

    std::array<int, fftSize> reverse{};
    std::array<double, fftSize> window{};
    std::array<double, bandCount + 1> frequency{};
    std::array<std::complex<double>, fftSize / 2> twiddle{};
    std::array<std::complex<double>, fftSize> bins{};
    std::array<double, 2> peakDb{-60, -60}, holdDb{-60, -60};
    std::array<Clock::time_point, 2> expires{};
    Clock::time_point last{};
};

class AudioSource {
public:
    void attach(HWND hwnd, View view)
    {
        {
            std::lock_guard lock(mutex);
            targets.push_back({hwnd, view});
            if (placement.script) PostMessageW(hwnd, layoutChanged, 0, 0);
        }
        if (worker.joinable()) return;
        try {
            visualisation_manager::get()->create_stream(stream, visualisation_manager::KStreamFlagNewFFT);
            stream->request_backlog(1.0);
            stream->set_channel_mode(visualisation_stream_v2::channel_mode_default);
        } catch (const std::exception&) {
            console::print("HiFoo Native Meters: could not open the visualisation stream.");
        }
        try {
            const auto rawPath = core_api::get_profile_path();
            const auto nativePath = filesystem::g_get_native_path(rawPath);
            const pfc::stringcvt::string_wide_from_utf8 profile(nativePath.is_empty() ? rawPath : nativePath.c_str());
            auto directory = std::filesystem::path(profile.get_ptr()) / L"native-meter-layout";
            worker = std::jthread([this, directory = std::move(directory)](std::stop_token stop) { poll(stop, directory); });
        } catch (const std::exception&) {
            console::print("HiFoo Native Meters: could not start the panel worker.");
        }
    }

    void detach(HWND hwnd)
    {
        bool empty;
        {
            std::lock_guard lock(mutex);
            std::erase_if(targets, [hwnd](const Target& target) { return target.hwnd == hwnd; });
            empty = targets.empty();
        }
        if (empty && worker.joinable()) {
            worker.request_stop();
            worker.join();
            stream.release();
            std::lock_guard lock(mutex);
            frame = {};
            placement = {};
        }
    }

    Frame snapshot()
    {
        std::lock_guard lock(mutex);
        return frame;
    }

    Placement panelPlacement()
    {
        std::lock_guard lock(mutex);
        return placement;
    }

private:
    struct Target { HWND hwnd; View view; };
    std::mutex mutex;
    std::vector<Target> targets;
    visualisation_stream_v2::ptr stream;
    Frame frame;
    Placement placement;
    std::jthread worker;

    void poll(std::stop_token stop, const std::filesystem::path& directory)
    {
        Analysis analysis;
        audio_chunk_impl audio, silence;
        LayoutWatch layout(directory);
        double previousTime = -1;
        auto nextPaint = Clock::time_point{};
        auto nextColumn = Clock::time_point{};
        int refreshRate = 60;
        std::vector<Target> visible;
        while (!stop.stop_requested()) {
            const auto now = Clock::now();
            visible.clear();
            HWND root = nullptr;
            {
                std::lock_guard lock(mutex);
                for (const auto& target : targets) {
                    if (!root) root = GetAncestor(target.hwnd, GA_ROOT);
                    if (IsWindowVisible(target.hwnd) && !IsIconic(GetAncestor(target.hwnd, GA_ROOT))) visible.push_back(target);
                }
            }
            Placement nextPlacement;
            if (root && layout.read(root, nextPlacement)) {
                if (refreshRate != nextPlacement.refreshRate) nextPaint = now;
                refreshRate = nextPlacement.refreshRate;
                std::lock_guard lock(mutex);
                placement = nextPlacement;
                for (const auto& target : targets) PostMessageW(target.hwnd, layoutChanged, 0, 0);
            }
            auto nextWake = now + std::chrono::milliseconds(80);
            if (!visible.empty()) {
                const auto has = [&visible](View view) {
                    return std::any_of(visible.begin(), visible.end(), [view](const Target& target) { return target.view == view; });
                };
                const bool waterfall = has(View::waterfall);
                const bool paintDue = now >= nextPaint;
                const bool columnDue = waterfall && now >= nextColumn;
                const bool needSpectrum = columnDue || (paintDue && has(View::spectrum));
                if (paintDue) nextPaint = now + std::chrono::microseconds(1'000'000 / refreshRate);
                if (columnDue) nextColumn = now + std::chrono::milliseconds(32);
                nextWake = waterfall ? std::min(nextPaint, nextColumn) : nextPaint;
                double time = 0;
                bool active = false;
                try {
                    active = stream.is_valid() && stream->get_absolute_time(time) && std::isfinite(time) && time != previousTime &&
                        stream->get_chunk_absolute(audio, std::max(0.0, time - 0.093), 0.093);
                } catch (const std::exception&) {}
                previousTime = time;
                if (!active && needSpectrum) analysis.frame.spectrum = {};
                analysis.update(active ? audio : silence, needSpectrum && active, columnDue && active, now);
                if (paintDue) {
                    std::lock_guard lock(mutex);
                    const auto& next = analysis.frame;
                    const std::array<bool, 4> changed{
                        next.spectrum != frame.spectrum,
                        next.nextColumn != frame.nextColumn,
                        next.peak != frame.peak || next.hold != frame.hold,
                        next.vu != frame.vu,
                    };
                    frame = next;
                    for (const auto& target : visible) {
                        if (changed[static_cast<int>(target.view)])
                            InvalidateRect(target.hwnd, nullptr, FALSE);
                    }
                }
            }
            std::this_thread::sleep_until(nextWake);
        }
    }
};

AudioSource source;

class Surface {
public:
    ~Surface() { reset(); }
    bool prepare(HDC reference, int width, int height)
    {
        if (width == w && height == h && pixels) return true;
        reset();
        w = width;
        h = height;
        if (w <= 0 || h <= 0) return false;
        dc = CreateCompatibleDC(reference);
        BITMAPINFO info{};
        info.bmiHeader.biSize = sizeof(info.bmiHeader);
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        void* data = nullptr;
        bitmap = CreateDIBSection(reference, &info, DIB_RGB_COLORS, &data, nullptr, 0);
        if (!dc || !bitmap || !data) return false;
        pixels = static_cast<uint32_t*>(data);
        oldBitmap = SelectObject(dc, bitmap);
        return true;
    }

    void fill(int x, int y, int width, int height, uint32_t rgb)
    {
        const int right = std::min(w, x + width);
        const int bottom = std::min(h, y + height);
        x = std::max(0, x);
        if (x >= right) return;
        for (int row = std::max(0, y); row < bottom; ++row)
            std::fill_n(pixels + row * w + x, right - x, rgb);
    }

    void text(const wchar_t* label, int x, int y, int width, int height, UINT alignment)
    {
        RECT bounds{x,y,x+width,y+height};
        DrawTextW(dc, label, -1, &bounds, alignment | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
    }

    HDC dc = nullptr;
    int w = 0, h = 0;

private:
    HBITMAP bitmap = nullptr;
    HGDIOBJ oldBitmap = nullptr;
    uint32_t* pixels = nullptr;
    void reset()
    {
        if (oldBitmap) SelectObject(dc, oldBitmap);
        if (bitmap) DeleteObject(bitmap);
        if (dc) DeleteDC(dc);
        dc = nullptr; bitmap = nullptr; oldBitmap = nullptr; pixels = nullptr;
    }
};

int roundPixel(double value) { return static_cast<int>(std::floor(value + 0.5)); }

void drawSpectrum(Surface& target, const Frame& frame, int gap)
{
    const int half = (target.w - gap) / 2;
    const double step = half / static_cast<double>(bandCount);
    const double rowHeight = target.h / static_cast<double>(rowCount);
    if (step < 1 || rowHeight < 2) return;
    const int cellWidth = std::max(1, roundPixel(step * 0.68));
    const int cellHeight = std::max(1, static_cast<int>(std::floor(rowHeight * 0.55)));
    for (int channel = 0; channel < 2; ++channel) {
        const int left = channel * (half + gap);
        for (int band = 0; band < bandCount; ++band) {
            for (int row = 0; row < rowCount; ++row) {
                const auto color = row < frame.spectrum[channel * bandCount + band]
                    ? (row < 3 ? 0x348ed6 : row < 8 ? 0x78b8e3 : 0xb5e3fc) : 0x17232f;
                target.fill(left + roundPixel(band * step), roundPixel((rowCount - row - 1) * rowHeight), cellWidth, cellHeight, color);
            }
        }
    }
}

void drawWaterfall(Surface& target, const Frame& frame, int gap)
{
    const int half = (target.w - gap) / 2;
    if (half <= 0) return;
    for (int channel = 0; channel < 2; ++channel) {
        const int left = channel * (half + gap);
        for (int i = 0; i < frame.columnCount; ++i) {
            const auto& bands = frame.history[(frame.nextColumn + historyLength - frame.columnCount + i) % historyLength];
            const int column = historyLength - frame.columnCount + i;
            const int x0 = left + roundPixel(half * column / double(historyLength));
            const int x1 = left + roundPixel(half * (column + 1) / double(historyLength));
            for (int band = 0; band < bandCount; ++band) {
                const int y0 = roundPixel(target.h * (bandCount - band - 1) / double(bandCount));
                const int y1 = roundPixel(target.h * (bandCount - band) / double(bandCount));
                target.fill(x0, y0, x1 - x0, y1 - y0, palette[bands[channel * bandCount + band]]);
            }
        }
    }
}

void drawMeter(Surface& target, const Frame& frame, bool narrow, double scale)
{
    const auto px = [scale](int value) { return roundPixel(scale * value); };
    if (target.w < px(72)) return;
    const double center = target.w / 2.0, gap = px(13), half = (target.w - gap) / 2;
    const int segments = narrow ? 12 : std::clamp(static_cast<int>(half / px(4)), 18, 40);
    const int barY = static_cast<int>(target.h * (narrow ? 0.12 : 0.27));
    const int barH = std::max(px(4), static_cast<int>(target.h * (narrow ? 0.42 : 0.34)));
    for (int channel = 0; channel < 2; ++channel) {
        const int direction = channel == 0 ? -1 : 1;
        const double inner = center + direction * gap / 2;
        const auto& levels = narrow ? frame.vu : frame.peak;
        const int marker = !narrow && frame.hold[channel] > 0
            ? std::clamp(static_cast<int>(std::ceil(frame.hold[channel] * segments / 100)) - 1, 0, segments - 1) : -1;
        for (int i = 0; i < segments; ++i) {
            const int innerEdge = roundPixel(inner + direction * i * half / segments);
            const int outerEdge = roundPixel(inner + direction * (i + 1) * half / segments);
            const double fraction = (i + 1) / double(segments);
            const uint32_t litColor = !narrow && fraction >= 0.95 ? 0xed715b :
                !narrow && fraction >= 0.8 ? 0xe6b968 : palette[5 + i * 7 / segments];
            const int left = std::min(innerEdge, outerEdge), cell = std::max(1, std::abs(outerEdge - innerEdge) - px(1));
            target.fill(left, barY, cell, barH, fraction * 100 <= levels[channel] + 0.5 ? litColor : palette[1]);
            if (i == marker) target.fill(left + cell / 3, barY - px(3),
                std::max(px(1), (cell + 2) / 3), barH + px(6), 0xd0edff);
        }
    }
    HFONT font = CreateFontW(-px(11), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, NONANTIALIASED_QUALITY, DEFAULT_PITCH, L"Segoe UI");
    const auto oldFont = SelectObject(target.dc, font);
    SetBkMode(target.dc, TRANSPARENT);
    SetTextColor(target.dc, RGB(176,189,203));
    const int y = barY + barH + px(2), labelH = px(16);
    target.text(L"0 dBFS", 0, y, px(52), labelH, DT_LEFT);
    target.text(L"-60", roundPixel(center - px(44) / 2.0), y, px(44), labelH, DT_CENTER);
    target.text(L"0 dBFS", target.w - px(52), y, px(52), labelH, DT_RIGHT);
    if (!narrow && half >= px(105)) {
        for (const int db : {-30, -12}) {
            const double distance = gap / 2 + half * (db + 60) / 60;
            for (const int direction : {-1, 1})
                target.text(db == -30 ? L"-30" : L"-12", roundPixel(center + direction * distance - px(15)),
                    y, px(30), labelH, DT_CENTER);
        }
    }
    SelectObject(target.dc, oldFont);
    DeleteObject(font);
}

constexpr std::array<GUID, 4> panelIds{{
    {0x8c9a9220,0x3c55,0x4b27,{0x84,0x77,0x2d,0x4a,0xc0,0x23,0xcb,0x10}},
    {0x8c9a9221,0x3c55,0x4b27,{0x84,0x77,0x2d,0x4a,0xc0,0x23,0xcb,0x10}},
    {0x8c9a9222,0x3c55,0x4b27,{0x84,0x77,0x2d,0x4a,0xc0,0x23,0xcb,0x10}},
    {0x8c9a9223,0x3c55,0x4b27,{0x84,0x77,0x2d,0x4a,0xc0,0x23,0xcb,0x10}},
}};
constexpr const char* names[]{"HiFoo spectrum", "HiFoo spectrogram", "HiFoo peak", "HiFoo stereo meter"};

template<View view>
class MeterPanel : public uie::window {
public:
    const GUID& get_extension_guid() const override { return panelIds[static_cast<int>(view)]; }
    void get_name(pfc::string_base& out) const override { out = names[static_cast<int>(view)]; }
    void get_category(pfc::string_base& out) const override { out = "Visualisations"; }
    unsigned get_type() const override { return uie::type_panel; }
    bool is_available(const uie::window_host_ptr&) const override { return true; }
    HWND get_wnd() const override { return window; }

    HWND create_or_transfer_window(HWND parent, const uie::window_host_ptr&,
        const ui_helpers::window_position_t& position) override
    {
        if (window) return window;
        static const std::wstring className = L"HiFooNativeMeter" + std::to_wstring(static_cast<int>(view));
        HINSTANCE module;
        if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                reinterpret_cast<LPCWSTR>(&procedure), &module)) return nullptr;
        WNDCLASSW cls{};
        cls.lpfnWndProc = procedure;
        cls.hInstance = module;
        cls.lpszClassName = className.c_str();
        cls.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        RegisterClassW(&cls);
        window = CreateWindowExW(WS_EX_LAYERED, className.c_str(), L"", WS_CHILD | WS_CLIPSIBLINGS,
            position.x, position.y, position.cx, position.cy, parent, nullptr, module, this);
        if (window) {
            transparent = SetLayeredWindowAttributes(window, RGB(255,0,255), 255, LWA_COLORKEY) != FALSE;
            source.attach(window, view);
        }
        return window;
    }

    void destroy_window() override
    {
        if (window) DestroyWindow(window);
    }

private:
    HWND window = nullptr;
    Surface surface;
    bool transparent = false;
    double layoutScale = 0;
    PlayerFrame playerFrame;
    PlayerEqualizer equalizer;
    MilkDropRemote milkDrop;
    int64_t lastWindowRequest = 0;

    void place(HWND hwnd)
    {
        const auto placement = source.panelPlacement();
        if (!IsWindow(placement.script)) return;
        if constexpr (view == View::vu) {
            playerFrame.attach(placement.script, hwnd);
            if (placement.nativeMilkDrop)
                milkDrop.place(placement.script, hwnd, placement.plot, placement.mode == 4);
            if (placement.requestId && placement.requestId != lastWindowRequest) {
                lastWindowRequest = placement.requestId;
                if (placement.request == 1) playerFrame.startResize(hwnd, placement.requestX != 0);
                else if (placement.request == 2) playerFrame.dismissPopup({placement.requestX, placement.requestY});
                else if (placement.request == 3 && equalizer.open(placement.script))
                    SetTimer(hwnd, eqTimer, 45, nullptr);
                else if (placement.request == 4) KillTimer(hwnd, eqTimer);
            }
        }
        if (GetParent(hwnd) != placement.script) SetParent(hwnd, placement.script);
        const bool selected = placement.mode == static_cast<int>(view) ||
            (view == View::vu && placement.mode >= 0);
        auto bounds = view == View::vu ? placement.vu : placement.plot;
        RECT client{};
        GetClientRect(placement.script, &client);
        bounds.width = std::min(bounds.width, static_cast<int>(client.right) - bounds.x);
        bounds.height = std::min(bounds.height, static_cast<int>(client.bottom) - bounds.y);
        layoutScale = placement.scale;
        if (!selected || bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0) {
            ShowWindow(hwnd, SW_HIDE);
            return;
        }
        SetWindowPos(hwnd, HWND_TOP, bounds.x, bounds.y, bounds.width, bounds.height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }

    void paint(HWND hwnd, HDC dc)
    {
        RECT client{};
        GetClientRect(hwnd, &client);
        if (surface.prepare(dc, client.right, client.bottom)) {
            GdiFlush();
            surface.fill(0, 0, surface.w, surface.h, transparent ? transparentKey : darkBackground);
            const auto frame = source.snapshot();
            const auto scale = layoutScale > 0 ? layoutScale : surface.h / (view == View::vu ? 40.0 : 76.0);
            const int gap = roundPixel(13 * scale);
            if constexpr (view == View::spectrum) drawSpectrum(surface, frame, gap);
            if constexpr (view == View::waterfall) drawWaterfall(surface, frame, gap);
            if constexpr (view == View::peak || view == View::vu) drawMeter(surface, frame, view == View::vu, scale);
            BitBlt(dc, 0, 0, surface.w, surface.h, surface.dc, 0, 0, SRCCOPY);
        }
    }

    static HWND scriptParent(HWND hwnd)
    {
        const HWND parent = GetParent(hwnd);
        return isScriptPanel(parent) ? parent : nullptr;
    }

    static LRESULT CALLBACK procedure(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam)
    {
        if (message == WM_NCCREATE) {
            auto* create = reinterpret_cast<CREATESTRUCTW*>(lparam);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(create->lpCreateParams));
        }
        auto* panel = reinterpret_cast<MeterPanel*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (panel) {
            switch (message) {
            case layoutChanged: panel->place(hwnd); return 0;
            case frameChanged: panel->playerFrame.update(); return 0;
            case MilkDropRemote::openMessage: panel->milkDrop.open(hwnd); return 0;
            case MilkDropRemote::embeddedMessage: panel->milkDrop.showStartupWindow(hwnd); return 0;
            case WM_TIMER:
                if (wparam == resizeTimer) {
                    panel->playerFrame.resize(hwnd);
                    return 0;
                }
                if (wparam == eqTimer) {
                    panel->equalizer.tick();
                    return 0;
                }
                if (wparam == MilkDropRemote::startupTimer) {
                    panel->milkDrop.showStartupWindow(hwnd);
                    return 0;
                }
                break;
            case WM_PAINT: {
                PAINTSTRUCT paint{};
                const HDC dc = BeginPaint(hwnd, &paint);
                panel->paint(hwnd, dc);
                EndPaint(hwnd, &paint);
                return 0;
            }
            case WM_PRINTCLIENT: panel->paint(hwnd, reinterpret_cast<HDC>(wparam)); return 0;
            case WM_ERASEBKGND: return 1;
            case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
            case WM_LBUTTONDOWN:
            case WM_LBUTTONUP:
            case WM_RBUTTONUP:
            case WM_MOUSEWHEEL:
                if (view != View::vu || message == WM_RBUTTONUP) {
                    if (const HWND script = scriptParent(hwnd)) {
                        if (message != WM_MOUSEWHEEL) {
                            POINT point{GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
                            MapWindowPoints(hwnd, script, &point, 1);
                            lparam = MAKELPARAM(point.x, point.y);
                        }
                        PostMessageW(script, message, wparam, lparam);
                        return 0;
                    }
                }
                break;
            case WM_DESTROY:
                panel->milkDrop.showStartupWindow(hwnd);
                panel->milkDrop.stop();
                panel->playerFrame.detach();
                source.detach(hwnd);
                panel->window = nullptr;
                break;
            }
        }
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }
};

uie::window_factory<MeterPanel<View::spectrum>> spectrumFactory;
uie::window_factory<MeterPanel<View::waterfall>> waterfallFactory;
uie::window_factory<MeterPanel<View::peak>> peakFactory;
uie::window_factory<MeterPanel<View::vu>> vuFactory;
} // namespace
