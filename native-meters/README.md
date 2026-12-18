# HiFoo Native Meters prototype

One foobar2000 component registers four Columns UI panels. The spectrum, spectrogram, peak meter and VU meter share a single foobar2000 visualisation stream and a single worker. The worker draws no Windows UI. It publishes audio measurements in memory and invalidates the appropriate native views. The theme sends geometry only when the layout or the visualisation selection changes. The component listens for a directory change and reads the new geometry on demand.

The component uses the Windows 10 SDK and Visual Studio 2022 C++ build tools. Use the [foobar2000 SDK 2023-09-23](https://www.foobar2000.org/SDK) and [Columns UI SDK a025852](https://github.com/reupen/columns_ui-sdk/tree/a025852a2910054e489ddd4aaa87b2abe55ae239), the version used by Columns UI 2.1.0. Extract the Columns UI SDK as a direct child of the foobar2000 SDK root, alongside its `foobar2000` and `pfc` directories.

```powershell
.\Build-NativeMeters.ps1 -FoobarSdkRoot <sdk-directory> -ColumnsSdkRoot <columns-sdk-directory>
```

The experimental installer targets foobar2000 2.1.6 x86. It generates a portable Columns UI layout with `Build-ColumnsUILayout.py`. The generated layout sets a panel property that switches the shared theme to native visualization and disables JavaScript audio polling. The native component watches `profile/native-meter-layout` for `geometry-<panel HWND>.txt`. Each update contains the active mode, the two display rectangles in panel pixels, the UI scale multiplied by 10,000, and the refresh limit in Hz. Audio samples and measurements never pass through this file.

The native input comes from foobar2000's visualization stream. A Windows test with foobar2000 x86 selected the real WASAPI exclusive output and verified active stereo spectrum and VU readings during synthetic WAV playback. The standard loopback visualizer uses a separate capture path.

The Columns UI layout generator also supports `--jsplitter`. The x64 smoke test used JSplitter 4.4.8 and Columns UI 2.1.0.
