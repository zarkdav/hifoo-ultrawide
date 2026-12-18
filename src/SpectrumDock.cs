using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class SpectrumDock
{
    private delegate bool VisitWindow(IntPtr handle, IntPtr state);
    private const int Style = -16;
    private const int ExtendedStyle = -20;
    private const uint ChildStyle = 0x40000000;
    private const uint TopLevelStyles = 0x80CF0000;
    private const uint FrameStyles = 0x00000301;
    private const uint NoActivate = 0x0010;
    private const uint NoZOrder = 0x0004;
    private const uint FrameChanged = 0x0020;
    private const uint ShowWindow = 0x0040;

    [DllImport("user32.dll")] private static extern bool EnumWindows(VisitWindow visit, IntPtr state);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int limit);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint process);
    [DllImport("user32.dll")] private static extern IntPtr GetWindowDpiAwarenessContext(IntPtr handle);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr handle);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr handle);
    [DllImport("user32.dll")] private static extern IntPtr SetParent(IntPtr handle, IntPtr parent);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr handle, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr handle, int index, int value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr handle, IntPtr dc, uint flags);

    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr handle);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);

    [DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(IntPtr handle, uint colorKey, byte alpha, uint flags);

    private static IntPtr FindSpectrum(uint process, string expectedTitle)
    {
        IntPtr spectrum = IntPtr.Zero;
        EnumWindows(delegate(IntPtr handle, IntPtr state) {
            uint owner;
            GetWindowThreadProcessId(handle, out owner);
            if (owner != process) return true;
            StringBuilder title = new StringBuilder(32);
            GetWindowText(handle, title, title.Capacity);
            if (!String.Equals(title.ToString(), expectedTitle, StringComparison.Ordinal)) return true;
            spectrum = handle;
            return false;
        }, IntPtr.Zero);
        return spectrum;
    }

    private const int BandCount = 48;

    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr handle, out Rect bounds);

    private static void FitPanelToFramelessWindow(IntPtr panel)
    {
        IntPtr root = GetAncestor(panel, 2);
        if (root == IntPtr.Zero || (GetWindowLong(root, Style) & 0x00CC0000) != 0) return;

        IntPtr host = GetParent(panel);
        if (host == root) return;
        while (host != IntPtr.Zero)
        {
            IntPtr parent = GetParent(host);
            if (parent == root) break;
            host = parent;
        }
        if (host == IntPtr.Zero) return;

        Rect outer, inner;
        if (!GetClientRect(root, out outer) || !GetClientRect(host, out inner) ||
            outer.Right <= 0 || outer.Bottom <= 0 ||
            (outer.Right == inner.Right && outer.Bottom == inner.Bottom)) return;

        Point rootOrigin = new Point(), hostOrigin = new Point();
        if (!ClientToScreen(root, ref rootOrigin) || !ClientToScreen(host, ref hostOrigin) ||
            rootOrigin.X != hostOrigin.X || rootOrigin.Y != hostOrigin.Y) return;

        var className = new StringBuilder(80);
        for (IntPtr child = FindWindowEx(root, IntPtr.Zero, null, null);
            child != IntPtr.Zero; child = FindWindowEx(root, child, null, null))
        {
            if (child == host || !IsWindowVisible(child)) continue;
            GetClassName(child, className, className.Capacity);
            string name = className.ToString();
            if (name == "ReBarWindow32" || name == "msctls_statusbar32" ||
                name.StartsWith("columns_ui_status_pane", StringComparison.Ordinal)) return;
        }

        SetWindowPos(host, IntPtr.Zero, 0, 0, outer.Right, outer.Bottom, NoZOrder | NoActivate);
    }

    private static void MeasureSpectrum(IntPtr spectrum, IntPtr panel, string destination, string title)
    {
        const int width = 720;
        const int height = 130;
        var dpi = GetDpiForWindow(spectrum) / 96.0;
        var bottom = height - (int)Math.Ceiling(13 * dpi);
        var chartWidth = width - (int)Math.Ceiling(25 * dpi);
        var rectangle = new Rectangle(0, 0, width, height);
        var pixels = new byte[width * height * 4];
        bool meter = title == "Peak Meter" || title == "VU Meter";
        bool waveform = title == "Oscilloscope";
        const int waveSamples = 240;
        var levels = new int[meter ? 2 : waveform ? 2 * waveSamples : BandCount];
        string previous = null;
        // A nearly transparent child keeps Foobar drawing the visualization.
        const uint layered = 0x00080000;
        uint style = unchecked((uint)GetWindowLong(spectrum, ExtendedStyle));
        const uint clickThrough = 0x00000020;
        SetWindowLong(spectrum, ExtendedStyle, unchecked((int)(style | layered | clickThrough)));
        if (!SetLayeredWindowAttributes(spectrum, 0, 1, 2)) return;
        SetWindowPos(spectrum, IntPtr.Zero, 30, 115, width, height,
            NoActivate | NoZOrder | FrameChanged | ShowWindow);
        using (var bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb))
        using (var graphics = Graphics.FromImage(bitmap))
        {
            while (IsWindow(panel) && IsWindow(spectrum))
            {
                if (title == "Spectrum") FitPanelToFramelessWindow(panel);
                IntPtr dc = graphics.GetHdc();
                bool rendered;
                try { rendered = PrintWindow(spectrum, dc, 2); }
                finally { graphics.ReleaseHdc(dc); }
                if (rendered)
                {
                    var data = bitmap.LockBits(rectangle, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                    try { Marshal.Copy(data.Scan0, pixels, 0, pixels.Length); }
                    finally { bitmap.UnlockBits(data); }
                    if (meter)
                    {
                        int left = (int)Math.Ceiling(16 * dpi);
                        int right = width - (int)Math.Ceiling(5 * dpi);
                        for (int channel = 0; channel < levels.Length; channel++)
                        {
                            int peak = left;
                            int startY = (int)((channel == 0 ? 0.12 : 0.57) * bottom);
                            int endY = (int)((channel == 0 ? 0.42 : 0.86) * bottom);
                            for (int x = right - 1; x >= left && peak == left; x--)
                                for (int y = startY; y <= endY; y += 3)
                                    if (IsBlue(pixels, width, x, y))
                                    {
                                        peak = x;
                                        break;
                                    }
                            levels[channel] = (int)Math.Round(100.0 * (peak - left) / (right - left - 1));
                        }
                    }
                    else if (waveform)
                    {
                        int channelHeight = height / 2;
                        for (int channel = 0; channel < 2; channel++)
                        {
                            int channelTop = channel * channelHeight;
                            for (int i = 0; i < waveSamples; i++)
                            {
                                int x = (int)((i + 0.5) * width / waveSamples);
                                int first = -1, last = -1;
                                for (int y = channelTop + 3; y < channelTop + channelHeight - 3; y++)
                                {
                                    int offset = (y * width + x) * 4;
                                    if (pixels[offset] > 80 || pixels[offset + 1] > 80 || pixels[offset + 2] > 80)
                                        continue;
                                    if (first < 0) first = y;
                                    last = y;
                                }
                                levels[channel * waveSamples + i] = first < 0 ? 50 :
                                    (int)Math.Round(50.0 * (first + last - 2 * channelTop) / (channelHeight - 1));
                            }
                        }
                    }
                    else
                    {
                        for (int band = 0; band < BandCount; band++)
                        {
                            int x = (int)((band + 0.5) * chartWidth / BandCount);
                            int top = bottom;
                            for (int y = 2; y < bottom; y++)
                                if (IsBlue(pixels, width, x, y))
                                {
                                    top = y;
                                    break;
                                }
                            levels[band] = (int)Math.Round(12.0 * (bottom - top) / bottom);
                        }
                    }
                    string current = String.Join(",", levels);
                    if (current != previous)
                    {
                        try { File.WriteAllText(destination, current, Encoding.ASCII); previous = current; }
                        catch (IOException) { }
                    }
                }
                Thread.Sleep(27);
            }
        }
    }

    private static bool IsBlue(byte[] pixels, int width, int x, int y)
    {
        int offset = (y * width + x) * 4;
        int red = pixels[offset + 2];
        return pixels[offset] > red + 18 && pixels[offset + 1] > red + 8;
    }

    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct GuiThreadInfo
    {
        public int Size;
        public uint Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public Rect CaretBounds;
    }
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr handle, uint flags);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr handle, out Rect bounds);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr handle);
    [DllImport("user32.dll", EntryPoint="ShowWindow")] private static extern bool ShowNativeWindow(IntPtr handle, int command);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr handle, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, VisitWindow visit, IntPtr state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr handle, ref Point point);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern bool SetProp(IntPtr handle, string label, IntPtr value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr RemoveProp(IntPtr handle, string label);

    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref uint value, int size);

    [DllImport("user32.dll")] private static extern int SetWindowRgn(IntPtr handle, IntPtr region, bool redraw);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] private static extern int CombineRgn(IntPtr target, IntPtr first, IntPtr second, int mode);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr handle);

    private static bool ApplyWindowShape(IntPtr root, int width, int height, int diameter)
    {
        if (diameter == 0) return SetWindowRgn(root, IntPtr.Zero, true) != 0;

        // Extend the rounded region below the window, then clip to keep square bottom corners.
        IntPtr rounded = CreateRoundRectRgn(0, 0, width, height + diameter, diameter, diameter);
        IntPtr bounds = CreateRectRgn(0, 0, width, height);
        bool applied = rounded != IntPtr.Zero && bounds != IntPtr.Zero &&
            CombineRgn(rounded, rounded, bounds, 1) != 0 && SetWindowRgn(root, rounded, true) != 0;
        if (bounds != IntPtr.Zero) DeleteObject(bounds);
        if (!applied && rounded != IntPtr.Zero) DeleteObject(rounded);
        return applied;
    }

    private static void MaintainWindowShape(IntPtr panel, IntPtr root)
    {
        int previousWidth = 0, previousHeight = 0, previousDiameter = -1;
        Rect bounds;
        while (IsWindow(panel) && GetWindowRect(root, out bounds))
        {
            if (!IsIconic(root))
            {
                FitPanelToFramelessWindow(panel);
                int width = bounds.Right - bounds.Left, height = bounds.Bottom - bounds.Top;
                int diameter = IsZoomed(root) ? 0 : (int)Math.Round(20 * GetDpiForWindow(root) / 96.0);
                if (width > 0 && height > 0 &&
                    (width != previousWidth || height != previousHeight || diameter != previousDiameter) &&
                    ApplyWindowShape(root, width, height, diameter))
                {
                    previousWidth = width;
                    previousHeight = height;
                    previousDiameter = diameter;
                }
            }
            Thread.Sleep(50);
        }
    }

    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr handle);

    private static int WindowCommand(string action, IntPtr panel, int foldedHeight = 0)
    {
        if (!IsWindow(panel)) return 2;
        SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(panel));
        IntPtr root = GetAncestor(panel, 2);
        if (root == IntPtr.Zero) return 2;
        switch (action)
        {
            case "frame":
                int style = GetWindowLong(root, Style);
                const int captionAndFrame = 0x00CC0000;
                SetWindowLong(root, Style, style & ~captionAndFrame);
                uint noBorder = 0xFFFFFFFE;
                DwmSetWindowAttribute(root, 34, ref noBorder, sizeof(uint));
                uint noSystemRounding = 1;
                DwmSetWindowAttribute(root, 33, ref noSystemRounding, sizeof(uint));
                SetWindowPos(root, IntPtr.Zero, 0, 0, 0, 0, NoZOrder | NoActivate | FrameChanged | 0x0003);
                MaintainWindowShape(panel, root);
                break;
            case "minimize": ShowNativeWindow(root, 6); break;
            case "close": PostMessage(root, 0x0010, IntPtr.Zero, IntPtr.Zero); break;
            case "drag":
                Point origin;
                Rect initial;
                if (!GetCursorPos(out origin) || !GetWindowRect(root, out initial)) return 3;
                bool wasMaximized = IsZoomed(root);
                double anchor = Math.Max(0.0, Math.Min(1.0,
                    (origin.X - initial.Left) / (double)Math.Max(1, initial.Right - initial.Left)));
                while (IsWindow(root) && (GetAsyncKeyState(1) & 0x8000) != 0)
                {
                    Point cursor;
                    if (!GetCursorPos(out cursor)) break;
                    if (wasMaximized)
                    {
                        if (Math.Abs(cursor.X - origin.X) < 5 && Math.Abs(cursor.Y - origin.Y) < 5)
                        {
                            Thread.Sleep(14);
                            continue;
                        }
                        ShowNativeWindow(root, 9);
                        if (!GetWindowRect(root, out initial)) break;
                        initial.Left = cursor.X - (int)Math.Round(anchor * (initial.Right - initial.Left));
                        initial.Top = cursor.Y - 12;
                        origin = cursor;
                        wasMaximized = false;
                    }
                    SetWindowPos(root, IntPtr.Zero,
                        initial.Left + cursor.X - origin.X, initial.Top + cursor.Y - origin.Y,
                        0, 0, NoZOrder | NoActivate | 0x0001);
                    Thread.Sleep(14);
                }
                break;
            case "resize":
                Point resizeOrigin;
                Rect resizeBounds;
                if (IsZoomed(root) || !GetCursorPos(out resizeOrigin) || !GetWindowRect(root, out resizeBounds)) return 3;
                double resizeDpi = GetDpiForWindow(root) / 96.0;
                int minimumWidth = (int)Math.Round(535 * resizeDpi);
                int minimumHeight = (int)Math.Round(320 * resizeDpi);
                while (IsWindow(root) && (GetAsyncKeyState(1) & 0x8000) != 0)
                {
                    Point cursor;
                    if (!GetCursorPos(out cursor)) break;
                    int width = Math.Max(minimumWidth, resizeBounds.Right - resizeBounds.Left + cursor.X - resizeOrigin.X);
                    int height = Math.Max(minimumHeight, resizeBounds.Bottom - resizeBounds.Top + cursor.Y - resizeOrigin.Y);
                    SetWindowPos(root, IntPtr.Zero, 0, 0, width, height, NoZOrder | NoActivate | 0x0002);
                    Thread.Sleep(14);
                }
                break;
            case "maximize":
                ShowNativeWindow(root, IsZoomed(root) ? 9 : 3);
                break;
            case "fold":
                Rect full, client;
                if (foldedHeight <= 0 || !GetWindowRect(root, out full) || !GetWindowRect(panel, out client)) return 3;
                bool fullScreen = IsZoomed(root);
                SetProp(root, "HiFoo.FoldHeight", new IntPtr(full.Bottom - full.Top));
                SetProp(root, "HiFoo.FoldMax", new IntPtr(fullScreen ? 1 : 0));
                if (fullScreen) ShowNativeWindow(root, 9);
                int frameHeight = (GetWindowLong(root, Style) & 0x00CC0000) == 0 ? 0 :
                    Math.Max(0, full.Bottom - full.Top - (client.Bottom - client.Top));
                SetWindowPos(root, IntPtr.Zero, full.Left, full.Top, full.Right - full.Left,
                    foldedHeight + frameHeight, NoZOrder | NoActivate);
                break;
            case "unfold":
                Rect folded, foldedClient;
                int savedHeight = RemoveProp(root, "HiFoo.FoldHeight").ToInt32();
                if (RemoveProp(root, "HiFoo.FoldMax") != IntPtr.Zero) ShowNativeWindow(root, 3);
                else if (GetWindowRect(root, out folded))
                {
                    if (foldedHeight > 0 && GetWindowRect(panel, out foldedClient))
                        savedHeight = foldedHeight + ((GetWindowLong(root, Style) & 0x00CC0000) == 0 ? 0 : Math.Max(0, folded.Bottom - folded.Top -
                            (foldedClient.Bottom - foldedClient.Top)));
                    if (savedHeight > 0)
                        SetWindowPos(root, IntPtr.Zero, 0, 0, folded.Right - folded.Left, savedHeight,
                            NoZOrder | NoActivate | 0x0002);
                }
                break;
            case "mini":
                Rect bounds;
                if (!GetWindowRect(root, out bounds)) return 3;
                bool zoomed = IsZoomed(root);
                foreach (var item in new[] {
                    Tuple.Create("x",bounds.Left), Tuple.Create("y",bounds.Top),
                    Tuple.Create("w",bounds.Right-bounds.Left), Tuple.Create("h",bounds.Bottom-bounds.Top),
                    Tuple.Create("max",zoomed ? 1 : 0) })
                    SetProp(root, "HiFoo." + item.Item1, new IntPtr(item.Item2));
                if (zoomed) ShowNativeWindow(root, 9);
                double dpi = GetDpiForWindow(root) / 96.0;
                SetWindowPos(root, IntPtr.Zero, 0, 0, (int)Math.Round(340 * dpi), (int)Math.Round(360 * dpi),
                    NoZOrder | NoActivate | 0x0002);
                break;
            case "restore":
                int x = RemoveProp(root, "HiFoo.x").ToInt32(), y = RemoveProp(root, "HiFoo.y").ToInt32();
                int w = RemoveProp(root, "HiFoo.w").ToInt32(), h = RemoveProp(root, "HiFoo.h").ToInt32();
                if (RemoveProp(root, "HiFoo.max") != IntPtr.Zero) ShowNativeWindow(root, 3);
                else if (w > 0 && h > 0) SetWindowPos(root, IntPtr.Zero, x, y, w, h, NoZOrder | NoActivate);
                break;
            default: return 1;
        }
        return 0;
    }

    // IEC 61937 AC-3 bursts in a RIFF/WAVE PCM carrier.
    private static string ProbeAc3Carrier(string path)
    {
        using (var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        using (var reader = new BinaryReader(stream))
        {
            if (stream.Length < 12 || reader.ReadUInt32() != 0x46464952) return "";
            reader.ReadUInt32();
            if (reader.ReadUInt32() != 0x45564157) return "";
            int format = 0, channels = 0, bits = 0;
            while (stream.Position <= stream.Length - 8)
            {
                uint chunk = reader.ReadUInt32();
                uint bytes = reader.ReadUInt32();
                long end = stream.Position + bytes;
                if (chunk == 0x20746D66 && bytes >= 16 && end <= stream.Length)
                {
                    format = reader.ReadUInt16();
                    channels = reader.ReadUInt16();
                    stream.Position += 10;
                    bits = reader.ReadUInt16();
                }
                else if (chunk == 0x61746164)
                {
                    if (format != 1 || channels != 2 || bits != 16) return "";
                    byte[] data = reader.ReadBytes((int)Math.Min(65536, Math.Min(bytes, stream.Length - stream.Position)));
                    string previous = "";
                    for (int i = 0; i + 16 <= data.Length; i += 2)
                    {
                        if (data[i] != 0x72 || data[i+1] != 0xF8 || data[i+2] != 0x1F || data[i+3] != 0x4E ||
                            (data[i+4] & 31) != 1 || data[i+8] != 0x77 || data[i+9] != 0x0B) continue;
                        int rateCode = data[i+13] >> 6;
                        if (rateCode == 3 || (data[i+13] & 63) > 37 || (data[i+12] >> 3) > 10) continue;
                        int mode = data[i+15] >> 5, lfeBit = 51;
                        if ((mode & 1) != 0 && mode != 1) lfeBit += 2;
                        if ((mode & 4) != 0) lfeBit += 2;
                        if (mode == 2) lfeBit += 2;
                        int lfeByte = (lfeBit / 8) ^ 1;
                        bool lfe = (data[i+8+lfeByte] & (128 >> (lfeBit % 8))) != 0;
                        int[] rates = {48000, 44100, 32000};
                        int[] masks = {3, 4, 3, 7, 259, 263, 51, 55};
                        int[] channelCounts = {2, 1, 2, 3, 3, 4, 4, 5};
                        string found = (channelCounts[mode] + (lfe ? 1 : 0)) + "|" + rates[rateCode] + "|" +
                            (masks[mode] | (lfe ? 8 : 0));
                        if (found == previous) return found;
                        previous = found;
                    }
                    return "";
                }
                if (end > stream.Length) return "";
                stream.Position = end + (bytes & 1);
            }
        }
        return "";
    }

    private static int RunAudioProbe(long id)
    {
        string basePath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "audio-probe-" + id);
        string request = basePath + ".request";
        string result = "";
        try
        {
            string path = File.ReadAllText(request).Trim('\uFEFF', '\r', '\n');
            File.Delete(request);
            result = ProbeAc3Carrier(path);
        }
        catch (IOException) {}
        catch (UnauthorizedAccessException) {}
        File.WriteAllText(basePath + ".result", "|" + result + Environment.NewLine);
        return 0;
    }
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, VisitWindow visit, IntPtr state);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int maximum);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);

    private static int EqualizerBridge(IntPtr panel)
    {
        uint process;
        if (GetWindowThreadProcessId(panel, out process) == 0) return 2;
        using (var guard = new Mutex(false, @"Local\HiFooEq-" + process))
        {
            if (!guard.WaitOne(0)) return 0;
            try { return RunEqualizerBridge(panel, process); }
            finally { guard.ReleaseMutex(); }
        }
    }

    [DllImport("EqWindowGuard.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern bool StartEqualizerGuard(uint thread);
    [DllImport("EqWindowGuard.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern void StopEqualizerGuard();
    private delegate void WindowEvent(IntPtr hook, uint type, IntPtr window, int objectId,
        int childId, uint thread, uint time);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module,
        WindowEvent callback, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);

    private static IntPtr WaitForEqualizer(IntPtr panel, uint process, string ready)
    {
        IntPtr dialog = IntPtr.Zero;
        WindowEvent callback = delegate(IntPtr hook, uint type, IntPtr window, int objectId, int childId, uint thread, uint time)
        {
            if (dialog != IntPtr.Zero || objectId != 0 || childId != 0 || window == IntPtr.Zero) return;
            var caption = new StringBuilder(32);
            GetWindowText(window, caption, caption.Capacity);
            if (caption.ToString() != "Equalizer") return;
            uint cloak = 1;
            DwmSetWindowAttribute(window, 13, ref cloak, sizeof(uint));
            dialog = window;
        };
        // Arm the hook before HiFoo invokes the native menu command.
        IntPtr events = SetWinEventHook(0x8000, 0x8002, IntPtr.Zero, callback, process, 0, 0);
        if (events == IntPtr.Zero) return IntPtr.Zero;
        try
        {
            uint owner;
            uint uiThread = GetWindowThreadProcessId(panel, out owner);
            bool guarded = false;
            try
            {
                try { guarded = StartEqualizerGuard(uiThread); } catch (DllNotFoundException) {}
                File.WriteAllText(ready, "1");
                var timeout = System.Diagnostics.Stopwatch.StartNew();
                while (dialog == IntPtr.Zero && IsWindow(panel) && timeout.ElapsedMilliseconds < 4500)
                {
                    System.Windows.Forms.Application.DoEvents();
                    if (dialog == IntPtr.Zero)
                    {
                        var existing = FindSpectrum(process, "Equalizer");
                        if (existing != IntPtr.Zero) callback(events, 0x8002, existing, 0, 0, 0, 0);
                    }
                    if (dialog == IntPtr.Zero) Thread.Sleep(2);
                }
                if (dialog != IntPtr.Zero) ShowNativeWindow(dialog, 0);
            }
            finally { if (guarded) StopEqualizerGuard(); }
            return dialog;
        }
        finally
        {
            UnhookWinEvent(events);
            GC.KeepAlive(callback);
            try { File.Delete(ready); } catch (IOException) {}
        }
    }
    private static int RunEqualizerBridge(IntPtr panel, uint process)
    {
        string stem = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "eq-" + panel.ToInt64());
        IntPtr dialog = WaitForEqualizer(panel, process, stem + ".ready");
        if (dialog == IntPtr.Zero) return 3;
        var sliders = new IntPtr[18];
        IntPtr enabled = IntPtr.Zero, zero = IntPtr.Zero;
        EnumChildWindows(dialog, delegate(IntPtr control, IntPtr state) {
            var name = new StringBuilder(32);
            GetClassName(control, name, name.Capacity);
            int id = GetDlgCtrlID(control);
            if (name.ToString() == "msctls_trackbar32" && id >= 6 && id <= 23) sliders[id-6] = control;
            if (name.ToString() == "Button" && id == 1) enabled = control;
            if (name.ToString() == "Button" && id == 2) zero = control;
            return true;
        }, IntPtr.Zero);
        if (enabled == IntPtr.Zero || zero == IntPtr.Zero || Array.IndexOf(sliders, IntPtr.Zero) >= 0)
        {
            uint show = 0;
            DwmSetWindowAttribute(dialog, 13, ref show, sizeof(uint));
            return 4;
        }
        const uint getPosition = 0x400, getMin = 0x401, getMax = 0x402;
        const uint getCheck = 0xF0, notify = 0x111;
        int min = SendMessage(sliders[0], getMin, IntPtr.Zero, IntPtr.Zero).ToInt32();
        int max = SendMessage(sliders[0], getMax, IntPtr.Zero, IntPtr.Zero).ToInt32();
        if (max <= min) return 5;
        string data = stem + ".txt", command = stem + ".cmd", previous = null;
        ShowNativeWindow(dialog, 0);
        try
        {
            while (IsWindow(panel) && IsWindow(dialog))
            {
                try
                {
                    if (File.Exists(command))
                    {
                        string message = File.ReadAllText(command);
                        if (message.EndsWith("\n", StringComparison.Ordinal))
                        {
                            File.Delete(command);
                            var parts = message.Trim().Split(',');
                            int index, position;
                            if (parts.Length == 2 && parts[0] == "power" && (parts[1] == "0" || parts[1] == "1"))
                                SetEqualizerPower(enabled, parts[1] == "1");
                            else if (parts[0] == "zero") SendMessage(GetParent(zero), notify, new IntPtr(2), zero);
                            else if (parts[0] == "preset" && parts.Length == sliders.Length + 1)
                            {
                                var positions = new int[sliders.Length];
                                bool valid = true;
                                for (int band = 0; band < positions.Length; band++)
                                    valid &= Int32.TryParse(parts[band + 1], out positions[band]);
                                if (valid)
                                {
                                    for (int band = 0; band < positions.Length; band++)
                                        SetEqualizerBand(sliders[band], positions[band], min, max);
                                }
                            }
                            else if (parts.Length == 2 && Int32.TryParse(parts[0], out index) &&
                                Int32.TryParse(parts[1], out position) && index >= 0 && index < sliders.Length)
                                SetEqualizerBand(sliders[index], position, min, max);
                        }
                    }
                    var line = new StringBuilder();
                    line.Append(SendMessage(enabled, getCheck, IntPtr.Zero, IntPtr.Zero).ToInt32()).Append(',')
                        .Append(min).Append(',').Append(max);
                    foreach (IntPtr slider in sliders)
                        line.Append(',').Append(SendMessage(slider, getPosition, IntPtr.Zero, IntPtr.Zero).ToInt32());
                    string current = line.ToString();
                    if (current != previous)
                    {
                        File.WriteAllText(data, current + Environment.NewLine);
                        previous = current;
                    }
                }
                catch (IOException) {}
                Thread.Sleep(15);
            }
        }
        finally
        {
            try { File.Delete(data); File.Delete(command); }
            catch (IOException) {}
            if (IsWindow(dialog)) PostMessage(dialog, 0x0010, IntPtr.Zero, IntPtr.Zero);
        }
        return 0;
    }
    private static void SetEqualizerPower(IntPtr button, bool enabled)
    {
        const uint getCheck = 0xF0;
        Func<bool> isEnabled = () => SendMessage(button, getCheck, IntPtr.Zero, IntPtr.Zero) == new IntPtr(1);
        if (isEnabled() == enabled) return;
        // The native handler updates both the checkbox and the playback DSP.
        SendMessage(GetParent(button), 0x111, new IntPtr(GetDlgCtrlID(button)), button);
        if (isEnabled() == enabled) return;
        // Hidden dialogs do not consistently respond to BM_CLICK.
        IntPtr point = new IntPtr((5 << 16) | 5);
        SendMessage(button, 0x201, new IntPtr(1), point);
        SendMessage(button, 0x202, IntPtr.Zero, point);
    }
    private static void SetEqualizerBand(IntPtr slider, int position, int min, int max)
    {
        const uint getPosition = 0x400, setPosition = 0x405, scroll = 0x115;
        position = Math.Max(min, Math.Min(position, max));
        if (SendMessage(slider, getPosition, IntPtr.Zero, IntPtr.Zero).ToInt32() == position) return;
        // A native trackbar key event commits the gain through the equalizer DSP.
        int start = position < max ? position + 1 : position - 1;
        IntPtr key = new IntPtr(position < max ? 0x26 : 0x28);
        SendMessage(slider, setPosition, new IntPtr(1), new IntPtr(start));
        SendMessage(slider, 0x100, key, new IntPtr(1));
        SendMessage(slider, 0x101, key, new IntPtr(unchecked((int)0xC0000001)));
        if (SendMessage(slider, getPosition, IntPtr.Zero, IntPtr.Zero).ToInt32() != position)
        {
            SendMessage(slider, setPosition, new IntPtr(1), new IntPtr(position));
            SendMessage(GetParent(slider), scroll, new IntPtr((position << 16) | 4), slider);
            SendMessage(GetParent(slider), scroll, new IntPtr(8), slider);
        }
    }
    private static int DismissPopupOutside(IntPtr panel, Point point)
    {
        const uint PopupMenuMode = 0x0010;
        const uint CancelMode = 0x001F;
        uint process;
        uint thread = GetWindowThreadProcessId(panel, out process);
        if (thread == 0) return 2;
        SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(panel));
        if (!ClientToScreen(panel, ref point)) return 2;
        var info = new GuiThreadInfo { Size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
        if (!GetGUIThreadInfo(thread, ref info) || (info.Flags & PopupMenuMode) == 0 ||
            info.MenuOwner == IntPtr.Zero || GetAncestor(info.MenuOwner, 2) != GetAncestor(panel, 2)) return 0;

        bool foundPopup = false;
        bool insidePopup = false;
        EnumThreadWindows(thread, delegate(IntPtr handle, IntPtr state)
        {
            if (!IsWindowVisible(handle)) return true;
            var name = new StringBuilder(16);
            GetClassName(handle, name, name.Capacity);
            Rect bounds;
            if (name.ToString() != "#32768" || !GetWindowRect(handle, out bounds)) return true;
            foundPopup = true;
            insidePopup = point.X >= bounds.Left && point.X < bounds.Right &&
                          point.Y >= bounds.Top && point.Y < bounds.Bottom;
            return !insidePopup;
        }, IntPtr.Zero);
        if (foundPopup && !insidePopup) PostMessage(info.MenuOwner, CancelMode, IntPtr.Zero, IntPtr.Zero);
        return 0;
    }

    private static int Main(string[] args)
    {
        long handle;
        int x, y;
        if (args.Length == 4 && args[0] == "dismiss-popup-outside" && Int64.TryParse(args[1], out handle) &&
            Int32.TryParse(args[2], out x) && Int32.TryParse(args[3], out y))
            return DismissPopupOutside(new IntPtr(handle), new Point { X = x, Y = y });
        if (args.Length == 2 && args[0] == "eq" && Int64.TryParse(args[1], out handle)) return EqualizerBridge(new IntPtr(handle));
        if (args.Length == 2 && args[0] == "probe-ac3" && Int64.TryParse(args[1], out handle) && handle > 0) return RunAudioProbe(handle);
        int height;
        if (args.Length == 3 && (args[0] == "fold" || args[0] == "unfold") && Int64.TryParse(args[1], out handle) &&
            Int32.TryParse(args[2], out height))
            return WindowCommand(args[0], new IntPtr(handle), height);
        if (args.Length == 2 && !Int64.TryParse(args[0], out handle) && Int64.TryParse(args[1], out handle))
            return WindowCommand(args[0], new IntPtr(handle));
        if ((args.Length != 2 && args.Length != 3) || !Int64.TryParse(args[0], out handle)) return 1;
        string title = args.Length == 3 ? args[2] : "Spectrum";
        IntPtr panel = new IntPtr(handle);
        uint process;
        if (GetWindowThreadProcessId(panel, out process) == 0) return 2;
        SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(panel));
        using (var guard = new Mutex(false, "Local\\HiFooSpectrum-" + process + "-" + title))
        {
            if (!guard.WaitOne(0)) return 0;
            try {
                IntPtr spectrum = IntPtr.Zero;
                for (int attempt = 0; attempt < 160 && IsWindow(panel); attempt++)
                {
                    spectrum = FindSpectrum(process, title);
                    if (spectrum != IntPtr.Zero) break;
                    Thread.Sleep(20);
                }
                if (spectrum == IntPtr.Zero || !IsWindow(panel)) return 3;
                uint oldStyle = unchecked((uint)GetWindowLong(spectrum, Style));
                uint oldExtended = unchecked((uint)GetWindowLong(spectrum, ExtendedStyle));
                SetWindowLong(spectrum, Style, unchecked((int)((oldStyle & ~TopLevelStyles) | ChildStyle)));
                SetWindowLong(spectrum, ExtendedStyle, unchecked((int)(oldExtended & ~FrameStyles)));
                SetParent(spectrum, panel);
                if (GetParent(spectrum) != panel) {
                    SetWindowLong(spectrum, Style, unchecked((int)oldStyle));
                    SetWindowLong(spectrum, ExtendedStyle, unchecked((int)oldExtended));
                    return 4;
                }
                MeasureSpectrum(spectrum, panel, args[1], title);
                return 0;
            } finally { guard.ReleaseMutex(); }
        }
    }
}
