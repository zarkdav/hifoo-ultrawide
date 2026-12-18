# Legacy x86 installation

For the current x64 release, see the [main README](../README.md). Run the commands below from the repository root.

### Legacy x86 requirements

Download and install these separately from their authors or the official foobar2000 component repository.

| Component | Purpose |
| --- | --- |
| [foobar2000 for Windows](https://www.foobar2000.org/windows) | The player. Use a separate **32-bit portable installation** for the validated setup. |
| [Columns UI](https://www.foobar2000.org/components/view/foo_ui_columns) | Hosts the full-size theme panel. Tested with 2.1.0. |
| [Spider Monkey Panel](https://www.foobar2000.org/components/view/foo_spider_monkey_panel) | Runs the theme JavaScript. Tested with 1.6.1. |
| [MilkDrop 2 Visualisation, 0.10.5](https://www.foobar2000.org/components/view/foo_vis_milk2/release/0.10.5) | Native DirectX visualizer. |

The theme uses a locally generated native bridge to integrate the built-in foobar2000 spectrum, peak meter, window controls and equalizer. It uses a local process-loopback audio capture helper for the stereo spectrum and meters. These helpers are built from the included sources.

## Legacy x86 installation from source

1. Install foobar2000 x86 in portable mode in a fresh directory. Start it once. Install Columns UI, Spider Monkey Panel and MilkDrop 2 through File → Preferences → Components. Restart when prompted and select Columns UI as the interface. Close foobar2000.
2. Install Visual Studio 2022 Build Tools, with the **Desktop development with C++** workload, x86/x64 MSVC and a recent Windows SDK (Windows 11 SDK recommended). The build also uses the .NET Framework 4.x compiler included with Windows.
3. Download or clone this repository. In PowerShell, run:

   ```powershell
   .\Install.ps1 -Target 'C:\Portable\Foobar2000' `
       -HiFooImages 'C:\Extracted-HiFoo\skins\hifoo\images' `
       -SmokeCollection 'C:\MilkDropPresets\Smoke Collection'
   ```

   Omit `-SmokeCollection` if you only want Smoke 1998. The installer also detects an existing `profile\milkdrop2\presets\Smoke Collection` folder. The build compiles the original helpers, installs the theme in `profile\hifoo-ultrawide`, imports the provided images and presets, and leaves MilkDrop preferences to foobar2000. Replaced files are backed up under `HiFoo-backups` in the profile.

4. In foobar2000, go to **Preferences → Display → Columns UI → Layout**. Create a layout preset containing a single **Spider Monkey Panel** covering the player content. Remove other panels and toolbars from this layout, since HiFoo draws its own menu and transport. Apply the layout.
5. Right-click the Spider Monkey Panel, open **Configure panel**, and use the file script source to load `profile\hifoo-ultrawide\hifoo-theme.js`. Choose a path relative to the foobar2000 profile where available. Alternatively use the text script source with this portable loader:

   ```javascript
   include(fb.ProfilePath + 'hifoo-ultrawide\\hifoo-theme.js');
   ```

6. Add your own music folders under **Preferences → Media Library**. Configure the usual album art filename patterns under Display → Album art and select your audio output under Playback → Output.

For a separate build, run `.\Build.ps1`. The native binaries are created under `build\`. Run the installer with `-SkipBuild -BuildDirectory <path>` to reuse binaries already built from this repository.

### Experimental native meters on x86

Install Python 3 and the two SDKs listed in [the native component guide](../native-meters/README.md). Close the target portable player and run:

```powershell
.\Install.ps1 -Target 'C:\Portable\Foobar2000' `
    -HiFooImages 'C:\Extracted-HiFoo\skins\hifoo\images' `
    -NativeMeters -FoobarSdkRoot 'C:\SDK\foobar2000' `
    -ColumnsSdkRoot 'C:\SDK\foobar2000\columns_ui-sdk'
```

In Columns UI preferences, export your current layout as a backup. Import `profile\hifoo-ultrawide\HiFoo-Native-Meters.fcl`, then activate **HiFoo Ultrawide - Native Meters** under **Layout**. Under **Layout → Misc**, set **Divider width** to **0** so the hidden meter containers leave no strip below the theme. Import can replace the existing list of Columns UI presets, so keep the export if you want to restore the previous layout.

The installer leaves the profile database untouched. Configure MilkDrop in foobar2000 as described in the [main README](../README.md#milkdrop-and-usage).

### Legacy x86 performance diagnostics

The UI uses the original rendering path and the audio meter sampling intervals have not been reduced. The native analyzer retains spectrum, RMS, waveform and peak measurements **in memory**, and exposes them through a read-only HTTP endpoint bound exclusively to `127.0.0.1`, on a dynamically allocated port with a random 128-bit token. Spider Monkey Panel 1.6.1 does not expose direct Windows shared-memory mapping; its asynchronous MSXML client reads the latest frame without blocking on a disk file. No administrator rights, COM registration, external network service or new foobar2000 component are required. A small local temporary descriptor is written once to discover the endpoint and removed when the helper exits. The legacy temporary-file transport is only activated if the memory connection is unavailable for eight seconds; the fallback is recorded in the diagnostic log. Audio analysis helpers start on playback rather than on an idle startup.

Initial library metadata is collected in small asynchronous batches and sorted in memory, so the playlist UI can respond while the library tree is being prepared. The `hifoo-startup-performance.txt` and `hifoo-playback-performance.txt` diagnostics in the theme script folder (`profile/hifoo-ultrawide`, or `profile/georgia` in older installations) record startup timings, the longest metadata batch, transport selection, and the first playback's response-observation and UI-paint timings. Neither file contains song names or music paths. `node tests/meter-ipc.cjs` tests payload validation and confirms that the discovery file is not reread on each frame. `tests/meter-transport-test.cpp` provides a synthetic native endpoint for integration testing.

## Build and runtime verification

The source-only package has been built on Windows with Visual Studio 2022 Build Tools. The installer was exercised against an isolated portable profile, and the newly compiled helpers and relocated JavaScript were then loaded through the theme's normal Columns UI panel in a test installation. The native stereo capture, fast peak meter, MilkDrop and equalizer bridge initialized successfully. The layout selection remains a manual installation step.
