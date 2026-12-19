# HiFoo-Ultrawide 0.2 portable installation

Use the ZIP matching your foobar2000 architecture, x86 (32-bit) or x64 (64-bit).

1. Install [foobar2000 for Windows](https://www.foobar2000.org/windows) in portable mode. In **Preferences → Components**, install [Columns UI](https://www.foobar2000.org/components/view/foo_ui_columns), [JSplitter 4.4.8](https://github.com/dima-lur/jsplitter/releases/tag/v4.4.8) and the complete [MilkDrop 2 0.10.6-rc1](https://www.foobar2000.org/components/view/foo_vis_milk2/release/0.10.6-rc1) package. Select Columns UI as the interface, then close foobar2000.
2. Extract the ZIP next to `foobar2000.exe` so its `profile` directory merges with the portable profile.
3. Extract [Br3tt’s original HiFoo v1.7.5](https://www.deviantart.com/br3tt/art/HiFoo-v1.7.5-244531383). Copy the following eleven images directly into `profile\hifoo-ultrawide\textures\`.
   - From `skins\hifoo\images` copy `bg_top.png`, `bg_bot.png` and `no_cover.png`.
   - From `skins\hifoo\images\bt` copy `pbo_normal.png`, `pbo_repeat_playlist.png`, `pbo_repeat.png`, `pbo_random.png`, `pbo_shuffle.png`, `pbo_shuffle_album.png`, `pbo_shuffle_folder.png` and `pbo_sac.png`.
4. Open foobar2000. Dismiss **Quick Appearance Setup** if it appears. In **Preferences → Display → Columns UI**, import `profile\hifoo-ultrawide\HiFoo-UltraWide.fcl` and select **HiFoo Ultrawide - Native Meters** if needed.

**Existing Columns UI profiles.** Importing the FCL replaces the toolbar list and hides the native status bar and status pane. Export your current Columns UI configuration first if you want to restore it later.

Select MilkDrop in HiFoo to open it. HiFoo enables remote control, sets the preset directory when it is empty, and loads the included **Smoke 1998** preset. The theme adapts to the space reserved by Columns UI dividers.

**Runtime compatibility.** The stock Visual C++ runtime bundled with foobar2000 2.1.6 portable caused startup crashes in testing. A current architecture-matched local runtime resolved the crash. The x86 setup was verified with runtime 14.52.37029.0. See the [Microsoft runtime downloads and requirements](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist/).

See the [project README](https://github.com/zarkdav/hifoo-ultrawide#readme) for credits and usage.
