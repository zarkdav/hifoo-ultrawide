#pragma once

#include "foobar2000/SDK/foobar2000.h"
#include <array>
#include <cstdint>
#include <filesystem>
#include <iosfwd>
#include <string>

// Called only on foobar2000's UI thread. The standard equalizer's preset
// contains one unsigned position per band in the supported foobar2000 build.
class PlayerEqualizer {
public:
    bool open(HWND script);

    void tick();

private:
    GUID id{};
    std::array<uint8_t, 18> positions{};
    std::filesystem::path command, state, saved;
    std::string published;

    bool knownPreset();

    bool loadPositions(const dsp_preset& preset);

    static bool readPositions(std::istream& input, std::array<uint8_t, 18>& data);

    void apply(const dsp_config_manager::ptr& manager, std::string line, bool enabled);
};
