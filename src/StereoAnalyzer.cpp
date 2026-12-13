#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl.h>
#include <array>
#include <chrono>
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstdio>
#include <string>

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Make;

constexpr int SampleRate = 44100;
constexpr int FftSize = 4096;
constexpr int BandCount = 48;
constexpr int WaveSamples = 240;
constexpr double Pi = 3.14159265358979323846;

class Activation final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
    Microsoft::WRL::FtmBase, IActivateAudioInterfaceCompletionHandler>
{
public:
    HANDLE ready = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HRESULT result = E_FAIL;
    ComPtr<IAudioClient> client;

    ~Activation() { if (ready) CloseHandle(ready); }

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override
    {
        ComPtr<IUnknown> value;
        HRESULT activation = E_FAIL;
        result = operation->GetActivateResult(&activation, value.GetAddressOf());
        if (SUCCEEDED(result)) result = activation;
        if (SUCCEEDED(result)) result = value.As(&client);
        SetEvent(ready);
        return S_OK;
    }
};

class StereoFrame
{
    std::array<std::array<double, FftSize>, 2> pcm{};
    std::array<std::complex<double>, FftSize> bins{};
    int cursor = 0;
    std::array<double, 2> packetPeaks{};

    static int limit(double n, int high)
    {
        return static_cast<int>(std::round(std::max(0.0, std::min(n, static_cast<double>(high)))));
    }

    void transform(int channel)
    {
        for (int i = 0, order = 0; i < FftSize; ++i)
        {
            double sample = pcm[channel][(cursor + i) % FftSize];
            bins[order] = sample * (0.5 - 0.5 * std::cos(2 * Pi * i / (FftSize - 1)));
            int bit = FftSize / 2;
            while (order & bit) { order ^= bit; bit >>= 1; }
            order ^= bit;
        }
        for (int span = 2; span <= FftSize; span <<= 1)
        {
            const std::complex<double> step = std::polar(1.0, -2 * Pi / span);
            for (int start = 0; start < FftSize; start += span)
            {
                std::complex<double> rotation(1.0);
                for (int j = 0; j < span / 2; ++j, rotation *= step)
                {
                    auto& low = bins[start + j];
                    auto& high = bins[start + j + span / 2];
                    const auto component = rotation * high;
                    high = low - component;
                    low += component;
                }
            }
        }
    }

public:
    void append(const short* samples, UINT32 count)
    {
        for (UINT32 i = 0; i < count; ++i)
        {
            for (int channel = 0; channel < 2; ++channel)
            {
                const double sample = samples ? samples[2*i+channel] / 32768.0 : 0.0;
                pcm[channel][cursor] = sample;
                packetPeaks[channel] = std::max(packetPeaks[channel], std::abs(sample));
            }
            cursor = (cursor + 1) % FftSize;
        }
    }

    std::array<double, 2> takePeaks()
    {
        const auto result = packetPeaks;
        packetPeaks = {};
        return result;
    }
    void write(const std::wstring& path, unsigned sequence)
    {
        const std::wstring temporary = path + L".tmp";
        FILE* file = nullptr;
        if (_wfopen_s(&file, temporary.c_str(), L"w") != 0) return;
        for (int channel = 0; channel < 2; ++channel)
        {
            transform(channel);
            for (int band = 0; band < BandCount; ++band)
            {
                double low = 35.0 * std::pow(16000.0 / 35.0, band / static_cast<double>(BandCount));
                double high = 35.0 * std::pow(16000.0 / 35.0, (band + 1) / static_cast<double>(BandCount));
                int begin = static_cast<int>(std::ceil(low * FftSize / SampleRate));
                int end = static_cast<int>(std::ceil(high * FftSize / SampleRate));
                double magnitude = 0;
                for (int k = begin; k < std::max(begin+1, end); ++k)
                    magnitude = std::max(magnitude, std::abs(bins[k]) * 4 / FftSize);
                const double db = 20 * std::log10(std::max(1e-8, magnitude));
                fprintf(file, "%d,", limit((db + 72) / 6, 12));
            }
        }
        for (int channel = 0; channel < 2; ++channel)
            for (int i = 0; i < WaveSamples; ++i)
                fprintf(file, "%d,", limit(5000 - 5000 * pcm[channel][(cursor + FftSize - WaveSamples*4 + i*4) % FftSize], 10000));
        for (int channel = 0; channel < 2; ++channel)
        {
            double energy = 0;
            for (double sample : pcm[channel]) energy += sample * sample;
            const double db = 10 * std::log10(std::max(1e-12, energy / FftSize));
            fprintf(file, "%d,", limit((db + 60) * 100 / 60, 100));
        }
        fprintf(file, "%u\n", sequence);
        fclose(file);
        MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING);
    }
};

using Clock = std::chrono::steady_clock;

class PeakMeter
{
    std::array<double,2> level{{-60,-60}}, held{{-60,-60}};
    std::array<Clock::time_point,2> expires{};
    Clock::time_point last{};
    std::array<int,4> previous{{-1,-1,-1,-1}};

public:
    std::array<int,4> update(const std::array<double,2>& peaks, Clock::time_point now)
    {
        std::array<int,4> result{};
        const double seconds = last == Clock::time_point{} ? 0 :
            std::chrono::duration<double>(now - last).count();
        for (int channel = 0; channel < 2; ++channel)
        {
            const double peak = std::max(-60.0, 20 * std::log10(std::max(1e-8, peaks[channel])));
            level[channel] = std::max(peak, level[channel] - 33.3 * seconds);
            if (peak >= held[channel])
            {
                held[channel] = peak;
                expires[channel] = now + std::chrono::seconds(1);
            }
            else if (now > expires[channel])
            {
                const double release = std::chrono::duration<double>(now - std::max(last, expires[channel])).count();
                held[channel] = std::max(level[channel], held[channel] - 20 * release);
            }
            result[channel] = static_cast<int>(std::lround((level[channel] + 60) * 1000 / 60));
            result[channel+2] = static_cast<int>(std::lround((held[channel] + 60) * 1000 / 60));
        }
        last = now;
        return result;
    }

    void publish(const std::wstring& path, const std::array<double,2>& peaks, Clock::time_point now)
    {
        const auto result = update(peaks, now);
        if (result == previous) return;
        const std::wstring temporary = path + L".tmp";
        FILE* file = nullptr;
        if (_wfopen_s(&file, temporary.c_str(), L"w") != 0) return;
        fprintf(file, "%d,%d,%d,%d\n", result[0], result[1], result[2], result[3]);
        fclose(file);
        if (MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING)) previous = result;
    }
};
int Capture(HWND panel, const std::wstring& path)
{
    DWORD pid = 0;
    if (!GetWindowThreadProcessId(panel, &pid)) return 1;
    auto callback = Make<Activation>();
    if (!callback || !callback->ready) return 2;
    AUDIOCLIENT_ACTIVATION_PARAMS settings{};
    settings.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    settings.ProcessLoopbackParams.TargetProcessId = pid;
    settings.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT parameter{};
    parameter.vt = VT_BLOB;
    parameter.blob.cbSize = sizeof(settings);
    parameter.blob.pBlobData = reinterpret_cast<BYTE*>(&settings);
    ComPtr<IActivateAudioInterfaceAsyncOperation> activation;
    if (FAILED(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient), &parameter, callback.Get(), activation.GetAddressOf()))) return 3;
    if (WaitForSingleObject(callback->ready, 5000) != WAIT_OBJECT_0 || FAILED(callback->result)) return 4;
    auto client = callback->client;
    WAVEFORMATEX format{WAVE_FORMAT_PCM, 2, SampleRate, SampleRate*4, 4, 16, 0};
    if (FAILED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_EVENTCALLBACK, 0, 0, &format, nullptr))) return 5;
    ComPtr<IAudioCaptureClient> capture;
    if (FAILED(client->GetService(IID_PPV_ARGS(capture.GetAddressOf())))) return 6;
    HANDLE ready = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!ready) return 7;
    if (FAILED(client->SetEventHandle(ready)) || FAILED(client->Start()))
    {
        CloseHandle(ready);
        return 7;
    }
    StereoFrame frame;
    PeakMeter meter;
    const std::wstring peakPath = path + L".peak";
    auto nextPeak = Clock::now(), nextSpectrum = nextPeak;
    bool spectrumHasSamples = false;
    unsigned sequence = 0;
    while (IsWindow(panel))
    {
        WaitForSingleObject(ready, 5);
        UINT32 next = 0;
        while (SUCCEEDED(capture->GetNextPacketSize(&next)) && next)
        {
            BYTE* samples;
            UINT32 count;
            DWORD flags;
            if (FAILED(capture->GetBuffer(&samples, &count, &flags, nullptr, nullptr))) break;
            frame.append(flags & AUDCLNT_BUFFERFLAGS_SILENT ? nullptr : reinterpret_cast<short*>(samples), count);
            capture->ReleaseBuffer(count);
            spectrumHasSamples = true;
        }
        const auto now = Clock::now();
        if (now >= nextPeak)
        {
            meter.publish(peakPath, frame.takePeaks(), now);
            nextPeak = now + std::chrono::milliseconds(15);
        }
        if (now >= nextSpectrum)
        {
            if (!spectrumHasSamples) frame.append(nullptr, SampleRate / 40);
            frame.write(path, ++sequence);
            spectrumHasSamples = false;
            nextSpectrum = now + std::chrono::milliseconds(25);
        }
    }
    client->Stop();
    CloseHandle(ready);
    DeleteFileW(path.c_str());
    DeleteFileW((path + L".tmp").c_str());
    DeleteFileW(peakPath.c_str());
    DeleteFileW((peakPath + L".tmp").c_str());
    return 0;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int)
{
    int count = 0;
    LPWSTR* args = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!args || count != 3) { LocalFree(args); return 1; }
    HWND panel = reinterpret_cast<HWND>(_wcstoui64(args[1], nullptr, 10));
    std::wstring path(args[2]);
    LocalFree(args);
    const HRESULT initialized = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(initialized)) return 2;
    const int result = Capture(panel, path);
    CoUninitialize();
    return result;
}
