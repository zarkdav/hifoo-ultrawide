#include "../src/MeterTransport.h"
#include <chrono>

// Real IPC integration test source: synthetic measurements only, no audio
// playback or network destinations other than the local loopback interface.
int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 1;
    MeterTransport transport;
    if (!transport.start(argv[1])) return 2;
    for (unsigned sequence = 1; sequence <= 800; ++sequence) {
        std::string values;
        for (int i=0; i<578; ++i) values += (i<96 ? "6," : i<576 ? "5000," : "50,");
        values += std::to_string(sequence);
        transport.setSpectrum(std::move(values));
        transport.setPeaks({100, 200, 300, 400});
        std::this_thread::sleep_for(std::chrono::milliseconds(15));
    }
    return 0;
}
