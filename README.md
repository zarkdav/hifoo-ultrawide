# HiFoo-Ultrawide

An independent Hi-Fi-inspired theme for foobar2000 v2 on Windows, developed from a custom HiFoo layout for a 57-inch ultrawide display. It combines a large volume dial and brushed-metal controls with a DPI-aware interface, a music library, album artwork, playback queue, track information, lyrics, biography and modern audio visualizations.

![HiFoo-Ultrawide playing music with native meters, MilkDrop and album artwork](docs/demo.gif)

*Demo track and cover from Josh Woodward’s Breadcrumbs.*

## Install the v0.1.1 release

Download the x64 installation ZIP from [Releases](https://github.com/zarkdav/hifoo-ultrawide/releases). The ZIP contains the compiled HiFoo component and a ready-to-import Columns UI layout. See [Installing JSplitter x64 with prebuilt files](#installing-jsplitter-x64-with-prebuilt-files). The original HiFoo images are imported locally from the copy you provide.

**Compatibility.** HiFoo-Ultrawide v0.1.1 targets **foobar2000 v2 x64 on Windows**. A portable setup and an x86-to-x64 portable migration have been tested. The installer also supports the standard per-user profile under `%APPDATA%\foobar2000-v2`. File installation was tested against an explicit profile path. Automatic profile detection and a complete standard installation still need end-to-end testing.

## Features

- Responsive interface with full-size, folded and mini-player modes.
- Album-grouped playlists, library tree, queue, drag-and-drop, playback order, ratings and A/B loop controls.
- Stereo spectrum, spectrogram, peak meter with peak hold, RMS level meter, and native MilkDrop 2.
- Integrated equalizer, cover art, MusicBrainz/Discogs links, ListenBrainz statistics, Wikipedia biography and lyrics.
- English UI and French localization, with system-language selection.
- Original MilkDrop preset **Smoke 1998**.

The x64 release uses Columns UI, JSplitter and MilkDrop 2. Its native meters read audio from the foobar2000 SDK visualization stream. ARM64 has not been validated.

### Playlist and library controls

- **Library:** expand the tree using its toggles; double-click a concrete artist, album, folder or track to populate the dedicated Library playlist (a track also starts playback). This is a generated selection view. HiFoo blocks manual imports and removal in that view, while still allowing sorting, reordering and copying tracks out to ordinary playlists. The theme does not install a persistent native playlist lock.
- **Playlists:** click `+` to create a playlist, click an inactive playlist to activate it, and click its active name to edit it (Enter saves, Esc cancels). Drag playlist rows to reorder them. Click `×` beside an ordinary playlist to remove the playlist, with confirmation.
- **Tracks:** Ctrl-click toggles tracks, Shift-click selects a range, and Ctrl+A selects all tracks while working in the playlist pane. Drag the selection to reorder it, or drag it onto an ordinary playlist in the Playlists tab, or right-click and choose **Add to playlist**, including **New playlist from selection**. Explorer files can also be dropped into an ordinary playlist or onto its name in the Playlists tab. Remove selected entries from an ordinary playlist with Delete or the remove command in the track menu. The track menu also offers **Open containing folder**. For external CUE tracks, the theme reports the size of the referenced audio file, not the CUE sheet. This does not delete the music file.
- Locked playlists and autoplaylists are not valid manual import destinations. The reserved Library playlist cannot be renamed or removed through the theme's own controls.

The playlist routing/protection regression test can be run with `node tests/playlist-ux.cjs` (mocked foobar2000 playlist manager).

## Required components

For the x64 release, download [foobar2000 for Windows x64](https://www.foobar2000.org/windows), [Columns UI](https://www.foobar2000.org/components/view/foo_ui_columns), [JSplitter 4.4.8](https://github.com/dima-lur/jsplitter/releases/tag/v4.4.8) and the complete [MilkDrop 2 0.10.6-rc1](https://www.foobar2000.org/components/view/foo_vis_milk2/release/0.10.6-rc1) package. The release archive supplies `foo_vis_hifoo.dll`.

### Recommended audio and metadata components

| Component | Purpose |
| --- | --- |
| [DSD Decoder](https://www.foobar2000.org/components/view/foo_input_dsd) | SACD ISO, DSF, DFF and related DSD formats. |
| [DVD-Audio Decoder](https://sourceforge.net/projects/dvdadecoder/files/foo_input_dvda/) | DVD-Audio, MLP and related formats. |
| [FFmpeg Decoder Wrapper](https://www.foobar2000.org/components/view/foo_input_ffmpeg) | Additional formats, using user-supplied FFmpeg tools when required. |
| [Playback Statistics](https://www.foobar2000.org/components/view/foo_playcount) | Playback counts and listening history. |
| [Enhanced Playback Statistics](https://www.foobar2000.org/components/view/foo_enhanced_playcount) | Additional play history. |
| [OpenLyrics](https://www.foobar2000.org/components/view/foo_openlyrics) | On-demand lyrics downloads and local lyrics. |

foobar2000's built-in decoders handle ordinary PCM, AC-3 and DTS in supported containers. Playback of an AC-3/DTS bitstream carried inside a WAV depends on its encapsulation and decoder settings. HiFoo's format display and channel indicator inspect the track metadata and, for supported WAV carriers, probe the header. The theme itself does not decode these formats.

## Third-party visual resources

### Original HiFoo artwork (required)

This project owes its visual inspiration to **[HiFoo v1.7.5 by Br3tt](https://www.deviantart.com/br3tt/art/HiFoo-v1.7.5-244531383)**. Obtain an original copy from the author or use an existing copy you are entitled to use. Extract it locally. The installer needs the directory `skins\hifoo\images` with these original artwork files:

- `bg_top.png`, `bg_bot.png`, `no_cover.png`
- `bt\pbo_normal.png`, `bt\pbo_repeat_playlist.png`, `bt\pbo_repeat.png`, `bt\pbo_random.png`, `bt\pbo_shuffle.png`, `bt\pbo_shuffle_album.png`, `bt\pbo_shuffle_folder.png`, `bt\pbo_sac.png`

Artwork redistribution permission was not established. These files remain external dependencies and are imported locally by the installer.

### MilkDrop presets (optional full smoke collection)

Smoke 1998 is included. To reproduce the six-preset original selection, provide a folder containing the following presets from your own MilkDrop collection:

- Geiss - Smoke.milk
- Geiss - Smoke Trail.milk
- Geiss - Smoke Rings.milk
- Geiss - Plasma 2.milk
- Geiss - Aurora Industrialis.milk

Ryan Geiss provides downloads on the [original MilkDrop homepage](https://www.geisswerks.com/milkdrop/). The [MilkDrop component documentation](https://jecassis.github.io/md2-docs/) also links to preset and texture resources. Preserve preset author credits. Install any extra textures required by other presets in `profile\milkdrop2\textures`.

## Installing JSplitter x64 with prebuilt files

Install Columns UI, JSplitter 4.4.8 and the complete MilkDrop 0.10.6-rc1 package through foobar2000. Start foobar2000 once, select Columns UI, then close it. Pass the directory containing `foobar2000.exe` as `-Target`. The installer uses the player's `profile` folder for a portable installation or `%APPDATA%\foobar2000-v2` for a standard installation. Use `-ProfileDirectory` if foobar2000 uses another profile location.

With a matching prebuilt x64 DLL and Columns UI layout generated for JSplitter and MilkDrop RC1, run:

```powershell
.\Install.ps1 -Target 'C:\Foobar2000' -HiFooImages 'C:\HiFoo\skins\hifoo\images' `
    -NativeMeters -JSplitter -SkipBuild -BuildDirectory .\prebuilt `
    -PrebuiltLayout .\prebuilt\HiFoo-Native-Meters.fcl
```

`-BuildDirectory` identifies the folder containing `foo_vis_hifoo.dll`. This route needs only PowerShell. Import the layout from the installed HiFoo folder in Columns UI and configure MilkDrop as described below. The installer backs up replaced theme files under `HiFoo-backups` in the profile. It leaves `config.sqlite` untouched.

After importing the layout, set **Preferences → Display → Columns UI → Layout → Misc → Divider width** to **0 px**. Columns UI keeps this setting from the existing profile, so a migration can leave a light strip below the wood footer. If native status controls are visible, turn off **Show status bar** and **Show status pane** from **View**.

## Building JSplitter x64 from source

Install the x64 prerequisites, Python 3 and the build tools and SDKs listed in the [native component guide](native-meters/README.md). Select Columns UI, close foobar2000 and run:

```powershell
.\Install.ps1 -Target 'C:\Foobar2000' -HiFooImages 'C:\HiFoo\skins\hifoo\images' `
    -NativeMeters -JSplitter -BuildDirectory .\build-x64 `
    -FoobarSdkRoot 'C:\SDK\foobar2000' -ColumnsSdkRoot 'C:\SDK\foobar2000\columns_ui-sdk'
```

Import the generated FCL as described above. Use **View** to hide **Show toolbars**, **Show status bar**, and **Show status pane** if those controls are visible around the theme.

The x64 test used a current Microsoft Visual C++ x64 runtime. With foobar2000 2.1.6's older application-local runtime the test crashed during startup. The x64 smoke test covered loading the JSplitter theme and native spectrum and VU readings with a synthetic stereo WAV. The full decoder stack needs separate validation. The JSplitter layout uses native window controls and updates the standard equalizer through the foobar2000 DSP API. The native panels still need a Default UI port.

The x64 installation with MilkDrop 0.10.6-rc1 and JSplitter deploys no HiFoo helper executables. The generated layout opts in to MilkDrop's [embedding protocol](https://jecassis.github.io/md2-docs/protocol.html). Enable **Enable remote control** before opening MilkDrop. Embedding and fullscreen return were tested in the portable x64 setup.

## MilkDrop and usage

- The four visualization selectors on the metal control strip select peak meter, spectrum, spectrogram and MilkDrop.
- In MilkDrop advanced preferences, enable **Enable remote control** and set **Preset Directory** to `%fb2k_profile_path%\milkdrop2\presets\HiFoo Smoke\`. Set the same directory in an existing visualization instance if it has its own saved preset path. Restart foobar2000 after enabling remote control.
- Set 60 FPS maximum, a 120-second automatic interval, 8-second blend, hard cuts off, startup lock on and single-monitor fullscreen in MilkDrop if you want the HiFoo defaults.
- HiFoo selects Smoke 1998 when opening the visualizer. The buttons use the documented named-pipe protocol for previous, next, lock and fullscreen. Unlock the preset before navigating. Use Escape to leave fullscreen.
- If fullscreen exit destroys the visualizer, the bridge recreates it and restores the requested preset and lock state. That case recreates its graphics state.

## Online data

Biography requests use Wikipedia, track metadata and popularity use MusicBrainz and ListenBrainz, and lyric searches may use LRCLIB or OpenLyrics. These requests can send the viewed or playing artist, album and track names to the relevant service. Artwork and biography caches are stored in the local profile.

The historical [x86 installation guide](docs/legacy-x86.md) is available for existing 32-bit setups.

## Project origins and licensing

The current JavaScript UI and native helpers were developed for HiFoo-Ultrawide. The historical development directory was named after [Georgia by Mordred](https://github.com/kbuffington/Georgia), which was an earlier theme explored during development. The current sources were compared with the available Georgia and original HiFoo scripts, with no substantive matching source lines identified. No Georgia assets or scripts are required by this distribution.

The independent theme draws inspiration from Br3tt's HiFoo. Its eleven required original image resources are imported from the user's local copy. foobar2000, components, historic presets and third-party artwork retain their respective authors' terms. All third-party downloads are handled separately.

Original software in this repository is licensed under the [MIT License](LICENSE). Redistributions of the software or substantial portions must retain its copyright and license notices.

**Smoke 1998** is licensed under [Creative Commons Attribution 4.0 International (CC BY 4.0)](LICENSES/Smoke-1998-CC-BY-4.0.txt). You may share and adapt the preset, including commercially, provided you give appropriate credit, link to the license and indicate changes.

Suggested attribution: "Smoke 1998" by HiFoo-Ultrawide contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

No music files, album covers, playlists, library database, listening history, downloaded biographies, lyrics caches, third-party binaries or personal paths are included. The installer copies theme files and presets. The user selects their own library, audio and MilkDrop settings.
