#include "PlayerEqualizer.h"

#include <algorithm>
#include <fstream>
#include <sstream>
#include <string_view>

bool PlayerEqualizer::open(HWND script)
{
    if (!knownPreset()) return false;
    pfc::string8 nativePath;
    const auto raw = core_api::get_profile_path();
    filesystem::g_get_native_path(raw, nativePath);
    const pfc::stringcvt::string_wide_from_utf8 profile(nativePath.is_empty() ? raw : nativePath.c_str());
    const auto directory = std::filesystem::path(profile.get_ptr()) / L"hifoo-ultrawide";
    const auto stem = directory / (L"eq-native-" + std::to_wstring(static_cast<uint32_t>(reinterpret_cast<uintptr_t>(script))));
    command = stem; command += L".cmd";
    state = stem; state += L".txt";
    saved = directory / L"eq-native-bands.txt";
    std::error_code error;
    std::filesystem::remove(command, error);
    std::ifstream in(saved);
    if (in) {
        std::array<uint8_t, 18> previous;
        if (readPositions(in, previous)) positions = previous;
    }
    published.clear();
    tick();
    return true;
}

void PlayerEqualizer::tick()
{
    const auto manager = dsp_config_manager::get();
    dsp_preset_impl preset;
    const bool enabled = manager->core_query_dsp(id, preset);
    if (enabled && !loadPositions(preset)) return;
    std::ifstream input(command, std::ios::binary);
    std::string line;
    if (std::getline(input, line)) {
        input.close();
        std::error_code error;
        if (std::filesystem::remove(command, error))
            apply(manager, line, enabled);
    }
    const bool active = manager->core_query_dsp(id, preset);
    std::string output = active ? "1,0,40" : "0,0,40";
    for (auto position : positions) output += "," + std::to_string(position);
    if (output != published) {
        std::ofstream out(state, std::ios::trunc);
        if (out << output << '\n') published = output;
    }
}

bool PlayerEqualizer::knownPreset()
{
    for (auto entry : dsp_entry::enumerate()) {
        pfc::string8 name;
        entry->get_name(name);
        if (std::string_view(name.get_ptr()) != "Equalizer") continue;
        dsp_preset_impl preset;
        if (entry->get_default_preset(preset) && loadPositions(preset) &&
            std::all_of(positions.begin(), positions.end(), [](auto value) { return value == 20; })) {
            id = preset.get_owner();
            return true;
        }
    }
    return false;
}

bool PlayerEqualizer::loadPositions(const dsp_preset& preset)
{
    if (preset.get_data_size() != positions.size()) return false;
    const auto* data = static_cast<const uint8_t*>(preset.get_data());
    if (!std::all_of(data, data + positions.size(), [](auto position) { return position <= 40; })) return false;
    std::copy_n(data, positions.size(), positions.begin());
    return true;
}

bool PlayerEqualizer::readPositions(std::istream& input, std::array<uint8_t, 18>& data)
{
    for (auto& position : data) {
        int value;
        if (!(input >> value) || value < 0 || value > 40) return false;
        position = static_cast<uint8_t>(value);
    }
    return true;
}

void PlayerEqualizer::apply(const dsp_config_manager::ptr& manager, std::string line, bool enabled)
{
    if (line.starts_with("\xef\xbb\xbf")) line.erase(0, 3);
    std::replace(line.begin(), line.end(), ',', ' ');
    std::istringstream input(line);
    std::string operation;
    input >> operation;
    bool active = enabled;
    if (operation == "power") {
        int value;
        if (!(input >> value) || (value != 0 && value != 1)) return;
        active = value != 0;
    } else if (operation == "zero") positions.fill(20);
    else if (operation == "preset") {
        auto next = positions;
        if (!readPositions(input, next)) return;
        positions = next;
    } else {
        std::istringstream indexInput(operation);
        int index, value;
        if (!(indexInput >> index) || !indexInput.eof() || index < 0 ||
            index >= static_cast<int>(positions.size()) || !(input >> value) || value < 0 || value > 40) return;
        positions[index] = static_cast<uint8_t>(value);
    }
    std::ofstream out(saved, std::ios::trunc);
    for (auto position : positions) out << static_cast<int>(position) << ' ';
    if (active) {
        dsp_preset_impl preset;
        preset.set_owner(id);
        preset.set_data(positions.data(), positions.size());
        manager->core_enable_dsp(preset);
    } else if (enabled) manager->core_disable_dsp(id);
}
