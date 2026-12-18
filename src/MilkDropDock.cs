using System;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class MilkDropDock
{
    private delegate bool EnumProc(IntPtr hwnd, IntPtr arg);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc proc, IntPtr arg);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr hwnd,EnumProc proc,IntPtr arg);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr SetParent(IntPtr hwnd, IntPtr parent);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hwnd, int index, int value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern IntPtr GetWindowDpiAwarenessContext(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor,ref MonitorInfo info);
    [StructLayout(LayoutKind.Sequential)] private struct MonitorInfo {
        public uint Size;
        public Rect Monitor, Work;
        public uint Flags;
    }

    private static bool CoversMonitor(IntPtr hwnd)
    {
        Rect rect;
        if(hwnd==IntPtr.Zero || !GetWindowRect(hwnd,out rect)) return false;
        var info=new MonitorInfo { Size=(uint)Marshal.SizeOf(typeof(MonitorInfo)) };
        IntPtr monitor=MonitorFromWindow(hwnd,2);
        if(monitor==IntPtr.Zero || !GetMonitorInfo(monitor,ref info)) return false;
        const int tolerance=12;
        return Math.Abs(rect.Left-info.Monitor.Left)<=tolerance &&
            Math.Abs(rect.Top-info.Monitor.Top)<=tolerance &&
            Math.Abs(rect.Right-info.Monitor.Right)<=tolerance &&
            Math.Abs(rect.Bottom-info.Monitor.Bottom)<=tolerance;
    }

    private static void DockHost(IntPtr host,IntPtr panel)
    {
        SetWindowLong(host,-16,(GetWindowLong(host,-16)&unchecked((int)~0x80CF0000u)) | 0x40000000);
        SetWindowLong(host,-20,GetWindowLong(host,-20)&~0x301);
        if(GetParent(host)!=panel) SetParent(host,panel);
        SetWindowPos(host,IntPtr.Zero,0,0,0,0,0x0037); // Recalculate frame, preserve geometry.
    }

    private static void Trace(string path,string message)
    {
        try {File.AppendAllText(path,DateTime.UtcNow.ToString("O")+" "+message+Environment.NewLine);}
        catch(IOException) {}
    }
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd,uint msg,IntPtr wParam,IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }

    private static IntPtr FindHost(uint pid)
    {
        IntPtr found=IntPtr.Zero;
        EnumProc match=delegate(IntPtr hwnd,IntPtr arg) {
            uint owner;GetWindowThreadProcessId(hwnd,out owner);
            if(owner!=pid) return true;
            var title=new StringBuilder(100);GetWindowText(hwnd,title,title.Capacity);
            if(title.ToString()!="MilkDrop" || FindWindowEx(hwnd,IntPtr.Zero,"MilkDrop2",null)==IntPtr.Zero) return true;
            found=hwnd;return false;
        };
        EnumWindows(delegate(IntPtr hwnd,IntPtr arg) {
            uint owner;GetWindowThreadProcessId(hwnd,out owner);
            if(owner!=pid) return true;
            if(!match(hwnd,arg)) return false;
            EnumChildWindows(hwnd,match,IntPtr.Zero);
            return found==IntPtr.Zero;
        },IntPtr.Zero);
        return found;
    }

    // Milkwave messages are null-terminated UTF-16LE strings.
    private sealed class Remote : IDisposable
    {
        private NamedPipeClientStream pipe;
        private Thread reader;
        private readonly object gate=new object();
        private string preset="", locked="";
        private volatile bool stopped;
        public bool Connected { get { return pipe!=null && pipe.IsConnected && !stopped; } }
        public bool Connect(uint pid)
        {
            if (Connected) return true;
            Dispose();
            lock(gate) {preset="";locked="";}
            try {
                string prefix="Milkwave_"+pid+"_";
                string[] names;
                try { names=Directory.GetFiles(@"\\.\pipe\"); } catch { names=new string[0]; }
                string name=null;
                foreach(string path in names) {
                    string candidate=Path.GetFileName(path);
                    if(!candidate.StartsWith(prefix,StringComparison.Ordinal)) continue;
                    if(name!=null) return false;
                    name=path.Substring(@"\\.\pipe\".Length);
                }
                if(name==null) name=prefix+"0";
                pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous);
                pipe.Connect(350);
                try { pipe.ReadMode=PipeTransmissionMode.Message; } catch(IOException) { }
                stopped=false;
                NamedPipeClientStream connection=pipe;
                reader=new Thread(()=>Read(connection)){IsBackground=true}; reader.Start();
                return true;
            } catch { Dispose(); return false; }
        }
        private void Read(NamedPipeClientStream connection)
        {
            try {
                var decoder=Encoding.Unicode.GetDecoder();
                var buffer=new byte[4096];
                var chars=new char[Encoding.Unicode.GetMaxCharCount(buffer.Length)];
                var pending=new StringBuilder();
                while(!stopped) {
                    int count=connection.Read(buffer,0,buffer.Length);
                    if(count==0) break;
                    int length=decoder.GetChars(buffer,0,count,chars,0,false);
                    for(int i=0;i<length;i++) {
                        if(chars[i]=='\0') {
                            Receive(pending.ToString());
                            pending.Clear();
                        } else {
                            pending.Append(chars[i]);
                        }
                    }
                }
            } catch(IOException) {} catch(ObjectDisposedException) {}
            finally { if(ReferenceEquals(pipe,connection)) stopped=true; }
        }
        private void Receive(string message)
        {
            lock(gate) {
                foreach(string raw in message.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries)) {
                    string line=raw.Trim();
                    if(line.StartsWith("PRESET=",StringComparison.Ordinal)) preset=Path.GetFileName(line.Substring(7));
                    if(!line.StartsWith("SETTINGS|",StringComparison.Ordinal)) continue;
                    foreach(string field in line.Split('|')) {
                        if(field.StartsWith("LOCKED=",StringComparison.Ordinal)) locked=field.Substring(7).Trim();
                    }
                }
            }
        }
        public bool Send(string message)
        {
            try {
                byte[] data=Encoding.Unicode.GetBytes(message+"\0");
                pipe.Write(data,0,data.Length); pipe.Flush(); return true;
            } catch { stopped=true; return false; }
        }
        public string State {get {lock(gate) return locked+"\n"+preset;}}
        public void Dispose()
        {
            stopped=true;
            if(pipe!=null) {pipe.Dispose();pipe=null;}
            if(reader!=null && reader.IsAlive) reader.Join(200);
            reader=null;
        }
    }

    private static void Publish(string path,string data)
    {
        try { File.WriteAllText(path,data,new UTF8Encoding(false)); } catch(IOException) {}
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if(args.Length!=2) return 1;
        long handle; if(!long.TryParse(args[0],out handle)) return 1;
        IntPtr panel=new IntPtr(handle), root=GetAncestor(panel,2);
        uint pid; if(GetWindowThreadProcessId(panel,out pid)==0) return 2;
        SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(panel));
        string stem=args[1], status=stem+".state";
        string smokePath=Path.GetFullPath(Path.Combine(Path.GetDirectoryName(stem),"..","milkdrop2","presets","HiFoo Smoke","Smoke 1998.milk"));
        using(var guard=new Mutex(false,"Local\\HiFooMilkDrop-"+pid))
        {
            if(!guard.WaitOne(0)) return 0;
            foreach(string old in Directory.GetFiles(Path.GetDirectoryName(stem),Path.GetFileName(stem)+".command-*.txt")) File.Delete(old);
            IntPtr host=FindHost(pid);
            if(host==IntPtr.Zero) Publish(status,"open-needed");
            for(int i=0;host==IntPtr.Zero && i<140 && IsWindow(panel);i++) {
                host=FindHost(pid); if(host!=IntPtr.Zero) break;
                Thread.Sleep(50);
            }
            if(host==IntPtr.Zero) {Publish(status,"window-unavailable"); return 3;}
            // Preserve the live render target during initial docking; never shrink it to 1x1.
            DockHost(host,panel);
            string geometry="", published="", tracePath=stem+".trace", lastLayout="";
            bool presetPending=true, recoveryPending=false;
            bool? nativeLocked=true, fullscreenLock=null;
            bool wasFullscreen=false;
            DateTime restoreLockAt=DateTime.MinValue;
            string nativePreset="Smoke 1998.milk", notice="";
            DateTime loadAfter=DateTime.UtcNow.AddMilliseconds(650);
            DateTime reattachAfter=DateTime.MinValue, missingSince=DateTime.MinValue;
            DateTime openRequested=DateTime.MinValue;
            DateTime nextConnect=DateTime.MinValue, nextState=DateTime.MinValue;
            using(var remote=new Remote())
            while(IsWindow(panel)) {
                try {
                    string desired=File.ReadAllText(stem+".rect").Trim();
                    bool active=desired!="hide" && !IsIconic(root);
                    DateTime now=DateTime.UtcNow;
                    if(!IsWindow(host)) {
                        host=FindHost(pid);
                        if(host==IntPtr.Zero) {
                            if(active && (openRequested==DateTime.MinValue || now-openRequested>TimeSpan.FromSeconds(7))) {
                                // Publish a fresh request so the JS opens a replacement floating element.
                                string request="open-needed|"+now.Ticks;
                                Publish(status,request);published=request;
                                openRequested=now;
                                Trace(tracePath,"native host vanished; reopening");
                            }
                            Thread.Sleep(120);continue;
                        }
                        Trace(tracePath,"replacement host "+host);
                        DockHost(host,panel);
                        if(fullscreenLock.HasValue) nativeLocked=fullscreenLock;
                        fullscreenLock=null;wasFullscreen=false;
                        remote.Dispose();nextConnect=DateTime.MinValue;nextState=DateTime.MinValue;
                        geometry="";presetPending=true;recoveryPending=true;
                        restoreLockAt=DateTime.MinValue;
                        loadAfter=now.AddMilliseconds(700);openRequested=DateTime.MinValue;
                    }
                    IntPtr renderer=FindWindowEx(host,IntPtr.Zero,"MilkDrop2",null);
                    bool hostVisible=IsWindowVisible(host);
                    bool rendererVisible=renderer!=IntPtr.Zero && IsWindowVisible(renderer);
                    bool nativeChild=(GetWindowLong(host,-16)&0x40000000)!=0;
                    bool monitorSized=renderer!=IntPtr.Zero && CoversMonitor(renderer);
                    // The native popup can keep the wrong style/parent after Escape.
                    // A visible, monitor-sized window is fullscreen; a restored small or
                    // hidden window should be docked regardless of its stale parent/style.
                    bool fullscreen=renderer!=IntPtr.Zero && hostVisible && rendererVisible && monitorSized &&
                        (!nativeChild || GetParent(host)!=panel);
                    if(renderer==IntPtr.Zero) {
                        if(missingSince==DateTime.MinValue) missingSince=now;
                        if(active && now-missingSince>TimeSpan.FromSeconds(2)) {
                            IntPtr replacement=FindHost(pid);
                            if(replacement!=IntPtr.Zero && replacement!=host) {
                                host=replacement;DockHost(host,panel);geometry="";presetPending=true;recoveryPending=true;
                                if(fullscreenLock.HasValue) nativeLocked=fullscreenLock;
                                fullscreenLock=null;wasFullscreen=false;
                                remote.Dispose();nextConnect=DateTime.MinValue;nextState=DateTime.MinValue;
                                restoreLockAt=DateTime.MinValue;
                                loadAfter=now.AddMilliseconds(700);missingSince=DateTime.MinValue;
                            } else if(now-missingSince>TimeSpan.FromSeconds(4)) {
                                Trace(tracePath,"renderer missing; closing only the stale visualization host");
                                PostMessage(host,0x0010,IntPtr.Zero,IntPtr.Zero);
                                missingSince=now;
                            }
                        }
                        Thread.Sleep(80);continue;
                    }
                    missingSince=DateTime.MinValue;
                    string layout=host+" / "+renderer+" / "+GetParent(host)+" / "+nativeChild+" / "+hostVisible+" / "+rendererVisible+" / "+monitorSized;
                    if(layout!=lastLayout) {Trace(tracePath,"layout "+layout);lastLayout=layout;}
                    if(fullscreen) {
                        if(!wasFullscreen) {
                            fullscreenLock=nativeLocked;
                            wasFullscreen=true;
                            Trace(tracePath,"enter fullscreen lock="+nativeLocked);
                        }
                        geometry="";
                        reattachAfter=now.AddMilliseconds(200);
                    } else if(now>=reattachAfter) {
                        if(wasFullscreen) {
                            // MilkDrop may restore its startup lock when rebuilding the window.
                            // Preserve the last HiFoo selection, independent of the new native state.
                            if(fullscreenLock.HasValue) nativeLocked=fullscreenLock;
                            fullscreenLock=null;wasFullscreen=false;
                            restoreLockAt=now.AddMilliseconds(650);
                            Trace(tracePath,"exit fullscreen restore lock="+nativeLocked);
                        }
                        bool wrongParent=GetParent(host)!=panel || !nativeChild;
                        if(wrongParent) {
                            DockHost(host,panel);
                            geometry="";
                            Trace(tracePath,"reattached host "+host);
                        }
                        if(desired!=geometry || active!=hostVisible || (active && !rendererVisible)) {
                            if(active) {
                                string[] fields=desired.Split(',');
                                int[] r=Array.ConvertAll(fields,int.Parse);
                                if(r.Length==4 && r[2]>0 && r[3]>0) {
                                    SetWindowPos(host,IntPtr.Zero,r[0],r[1],r[2],r[3],0x0050);
                                    SetWindowPos(renderer,IntPtr.Zero,0,0,r[2],r[3],0x0054);
                                    if(presetPending) loadAfter=now.AddMilliseconds(650);
                                    Trace(tracePath,"dock "+desired);
                                }
                            } else ShowWindow(host,0);
                            geometry=desired;
                        }
                    }
                    if(!remote.Connected && now>=nextConnect) {
                        remote.Connect(pid); nextConnect=now.AddSeconds(2);
                    }
                    if(remote.Connected && now>=nextState) {
                        remote.Send("STATE");
                        nextState=now.AddMilliseconds(750);
                    }
                    string[] remoteState=remote.State.Split('\n');
                    bool remoteReady=remote.Connected && remoteState.Length==2 && (remoteState[0]=="0" || remoteState[0]=="1");
                    if(remoteReady && presetPending && active && !fullscreen && now>=loadAfter) {
                        string target=recoveryPending?nativePreset:Path.GetFileName(smokePath);
                        if(String.Equals(target,remoteState[1],StringComparison.OrdinalIgnoreCase) ||
                            (target.IndexOfAny(new[]{'\r','\n','\0'})<0 && remote.Send("PRESET="+target))) {
                            presetPending=false;
                            if(recoveryPending) restoreLockAt=now.AddMilliseconds(950);
                            recoveryPending=false;
                            nextState=DateTime.MinValue;
                            Trace(tracePath,"remote preset selected: "+target);
                        }
                    }
                    if(remoteReady && restoreLockAt!=DateTime.MinValue && now>=restoreLockAt &&
                        active && !fullscreen && !presetPending && nativeLocked.HasValue) {
                        if(remote.Send("PRESET_LOCK="+(nativeLocked.Value?"1":"0"))) {
                            Trace(tracePath,"remote lock restored: "+nativeLocked.Value);
                            restoreLockAt=DateTime.MinValue;
                            nextState=DateTime.MinValue;
                            continue;
                        }
                    }
                    if(remoteReady && !presetPending && restoreLockAt==DateTime.MinValue) {
                        nativeLocked=remoteState[0]=="1";
                        if(!String.IsNullOrEmpty(remoteState[1])) nativePreset=remoteState[1];
                    }
                    string[] requests=Directory.GetFiles(Path.GetDirectoryName(stem),Path.GetFileName(stem)+".command-*.txt");
                    Array.Sort(requests,StringComparer.Ordinal);
                    foreach(string request in requests) {
                        string action=File.ReadAllText(request).Trim();
                        bool sent=false;
                        notice="";
                        if(remoteReady && !presetPending) {
                            if(action=="lock") {
                                restoreLockAt=DateTime.MinValue;
                                fullscreenLock=null;
                                sent=remote.Send("PRESET_LOCK="+(nativeLocked==true?"0":"1"));
                            } else if(action=="fullscreen") {
                                sent=remote.Send("SIGNAL|FULLSCREEN");
                            } else if(action=="previous" || action=="next") {
                                if(nativeLocked==true) notice="Unlock preset to change it";
                                else sent=remote.Send(action=="previous"?"SIGNAL|PREV_PRESET":"SIGNAL|NEXT_PRESET");
                            }
                        }
                        Trace(tracePath,"command "+action+" "+(sent?"accepted":"failed"));
                        if(!sent && String.IsNullOrEmpty(notice)) notice="MilkDrop command unavailable";
                        File.Delete(request); // Never let a failed command block subsequent ones.
                        nextState=DateTime.MinValue;
                        if(action=="lock") break;
                    }
                    string displayedLock=remoteReady && nativeLocked.HasValue?(nativeLocked.Value?"1":"0"):"";
                    string connectionState=remoteReady && !presetPending?"ready":
                        remote.Connected?"remote-waiting":"remote-unavailable";
                    string state=connectionState+"\n"+displayedLock+"\n"+nativePreset+"\n"+notice;
                    if(state!=published) {Publish(status,state);published=state;}
                } catch(IOException) {} catch(FormatException) {} catch(OverflowException) {}
                Thread.Sleep(40);
            }
            return 0;
        }
    }
}
