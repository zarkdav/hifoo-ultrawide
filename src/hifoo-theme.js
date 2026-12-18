window.DefineScript('HiFoo Ultrawide', {author: 'Codex', version: '1.6', features: {drag_n_drop: true}});
const color = {
    bg: 0xff101418, panel: 0xff191f26, stripe: 0xff1d242c, line: 0xff333d48,
    text: 0xffedf2f7, muted: 0xffb0bdcb, accent: 0xff79d4ed, dark: 0xff151a1f
};
include(fb.ProfilePath + 'hifoo-ultrawide\\localization.js');
const COVER=0, TRACK_INFO=1, BIOGRAPHY=2, LYRICS=3, LIBRARY=4, PLAYLISTS=5, QUEUE=6;
const tabs = [tr("Cover"),tr("Track info"),'Bio',tr("Lyrics"),tr("Library"),tr("Playlists"),tr("Queue")];
const useNativeMeters=window.GetProperty('HiFoo: Use native meters',false);
const useNativeMilkDrop=useNativeMeters && window.GetProperty('HiFoo: Use native MilkDrop',false);
const nativeMeterDirectory=fb.ProfilePath+'native-meter-layout';
const nativeMeterGeometryFile=nativeMeterDirectory+'\\geometry-'+window.ID+'.txt';
let nativeMeterGeometry='';
let nativeWindowRequest=[0,0,0,0];
const nativeRefreshRates=[20,30,60,100,200];
let nativeRefreshRate=window.GetProperty('HiFoo: Native meter refresh rate',60);
if (!nativeRefreshRates.includes(nativeRefreshRate)) nativeRefreshRate=60;
function placeNativeMeters(plot,vu) {
    if (!useNativeMeters) return;
    const mode=plot || vu ? (visualMode===3?2:visualMode===2?4:visualMode) : -1;
    const bounds=region=>region?[region.x,region.y,region.w,region.h].map(Math.round):[0,0,0,0];
    const geometry=[mode,...bounds(plot),...bounds(vu),Math.round(unit*10000),nativeRefreshRate,...nativeWindowRequest,Number(useNativeMilkDrop)].join(',');
    if (geometry===nativeMeterGeometry) return;
    try {
        const files=new ActiveXObject('Scripting.FileSystemObject');
        if (!files.FolderExists(nativeMeterDirectory)) files.CreateFolder(nativeMeterDirectory);
        utils.WriteTextFile(nativeMeterGeometryFile,geometry);
        nativeMeterGeometry=geometry;
    } catch (error) { console.log('HiFoo native meters: '+error); }
}
function requestNativeWindowAction(action,x=0,y=0) {
    nativeWindowRequest=[Math.max(Date.now(),nativeWindowRequest[0]+1),action,Math.round(x),Math.round(y)];
    placeNativeMeters(visualPlotBounds,vuMeterBounds);
}
function on_script_unload() {
    if (!useNativeMeters) return;
    try {
        const files=new ActiveXObject('Scripting.FileSystemObject');
        if (files.FileExists(nativeMeterGeometryFile)) files.DeleteFile(nativeMeterGeometryFile);
    } catch (error) {}
}
const spectrumPath = fb.ProfilePath + 'hifoo-ultrawide\\';
// Audio telemetry is transient, not part of the portable profile. Keeping it
// on the local system drive avoids high-frequency I/O on mapped/network disks.
function localMeterDirectory() {
    try {
        const folder=new ActiveXObject('WScript.Shell').ExpandEnvironmentStrings('%TEMP%')+'\\HiFoo-Ultrawide-'+window.ID;
        const fs=new ActiveXObject('Scripting.FileSystemObject');
        if(!fs.FolderExists(folder))fs.CreateFolder(folder);return folder+'\\';
    }catch(error){return spectrumPath;}
}
const meterPath=localMeterDirectory();
const startupTimings=[],startupStarted=Date.now();
let firstLibraryReport=true;
function startupTiming(label,started) {if(startupTimings.length<24)startupTimings.push(label+': '+(Date.now()-started)+' ms');}
function reportStartup() {
    const meterTransport=useNativeMeters?'foobar2000 SDK visualization stream':'in-memory loopback IPC';
    try {utils.WriteTextFile(spectrumPath+'hifoo-startup-performance.txt',startupTimings.join('\r\n')+'\r\nMeter transport: '+meterTransport);}catch(error){}
}
const spectrumFrame = meterPath + 'spectrum-levels.txt';
const spectrumBands = 48;
const waterfallColumns=128;
const stereoPath=meterPath+'stereo-rms-'+window.ID+'.txt';
const fastPeakPath=stereoPath+'.peak';
const meterEndpoint=meterPath+'meter-endpoint.txt';
const meterIpc={url:'',request:null,pending:false,sent:0,nextDiscovery:0,started:0,lastGood:0,frame:null,peaks:null,fallback:false,trace:[],lastProblem:''};
const playbackPerf={reads:0,readTotal:0,readMax:0,paints:0,paintTotal:0,paintMax:0,reported:false};
function reportPlaybackPerf() {
    if(playbackPerf.reported||playbackPerf.reads<100||playbackPerf.paints<60)return;
    playbackPerf.reported=true;
    const p=playbackPerf;
    try {utils.WriteTextFile(spectrumPath+'hifoo-playback-performance.txt',[
        (meterIpc.fallback?'Legacy meter file reads (100)':'IPC response observation (100)')+': mean '+(p.readTotal/p.reads).toFixed(2)+' ms, max '+p.readMax+' ms',
        'UI paint calls (60): mean '+(p.paintTotal/p.paints).toFixed(2)+' ms, max '+p.paintMax+' ms',
        'Transport: '+(meterIpc.fallback?'legacy temporary files':'memory over 127.0.0.1'),
        'Visualization mode: '+visualNames[visualMode]
    ].join('\r\n'));}catch(error){}
}
let stereoFrame=null, stereoLastRead=0, stereoSequence=null;
const emptySpectrum = Array(spectrumBands).fill(0);
const emptyMeter = [0,0];
let spectrumLevels = emptySpectrum;
let vuLevels = emptyMeter, peakLevels = emptyMeter;
let heldPeaks=[0,0], peakUntil=[0,0], peakTick=0;
let waterfall = [];
let spectrumTimer = 0, playingBadge = null, vuMeterBounds = null, visualPlotBounds = null;
let spectrumRequested = false;
let controlTooltip = null, pressedButton='';
const visualNames = [tr("Spectrum"), tr("Spectrogram"), 'MilkDrop 2', tr("Peak meter")];
let visualMode = 0;
const visualSelectorOrder=[3,0,1,2];
function cycleVisual(step) {
    const next=(visualSelectorOrder.indexOf(visualMode)+step+visualSelectorOrder.length)%visualSelectorOrder.length;
    setVisualMode(visualSelectorOrder[next]);
}
const startedVisuals = new Set();

function frameFile(title) { return meterPath + title.replace(/ /g,'-') + '-values.txt'; }
function dockVisual(title, file, initial) {
    if (startedVisuals.has(title)) return;
    startedVisuals.add(title);
    if (!shell) shell = new ActiveXObject('WScript.Shell');
    utils.WriteTextFile(file, initial.join(','));
    shell.Run('"' + spectrumPath + 'HiFooBridge-Visual.exe" ' + window.ID + ' "' + file + '" "' + title + '"', 0, false);
    fb.RunMainMenuCommand('View/Visualizations/' + title);
}
function layoutVisuals() {
    if (!spectrumRequested || miniPlayer) return;
    if (visualMode === 3 && meterIpc.fallback) dockVisual('Peak Meter',frameFile('Peak Meter'),emptyMeter);
}
function chooseVisual(event) {
    const menu = window.CreatePopupMenu();
    visualSelectorOrder.forEach(mode => menu.AppendMenuItem(mode===visualMode?8:0,mode+1,visualNames[mode]));
    if (useNativeMeters) {
        const rates=window.CreatePopupMenu();
        nativeRefreshRates.forEach((rate,index)=>rates.AppendMenuItem(rate===nativeRefreshRate?8:0,index+10,rate+' Hz'));
        menu.AppendMenuSeparator();
        rates.AppendTo(menu,0,tr('Refresh rate limit'));
    }
    const selected = menu.TrackPopupMenu(event.x,event.y);
    if (useNativeMeters && selected>=10 && selected<10+nativeRefreshRates.length) {
        nativeRefreshRate=nativeRefreshRates[selected-10];
        window.SetProperty('HiFoo: Native meter refresh rate',nativeRefreshRate);
        placeNativeMeters(visualPlotBounds,vuMeterBounds);
    } else if (selected>0 && selected<=visualNames.length) setVisualMode(selected-1);
}
function setVisualMode(index) {
    visualMode = (index + visualNames.length) % visualNames.length;
    layoutVisuals();
    window.Repaint();
}

function layoutSpectrum() {
    if (useNativeMeters) return;
    if (spectrumRequested || width < 300 || height < 220 || !fb.IsPlaying) return;
    spectrumRequested = true;
    try {
        if (!shell) shell=new ActiveXObject('WScript.Shell');
        shell.Run('"'+spectrumPath+'StereoAnalyzer-Rms.exe" '+window.ID+' "'+meterEndpoint+'" --ipc',0,false);
        meterTrace('Started native IPC helper');
    } catch (error) {meterTrace('Launch failed: '+error);}
    meterIpc.started=Date.now();
}

function meterTrace(message) {if(message!==meterIpc.lastProblem&&meterIpc.trace.length<30){meterIpc.trace.push(message);meterIpc.lastProblem=message;}}
function recordMeterObservation(elapsed) {
    if(playbackPerf.reads>=100)return;
    playbackPerf.reads++;playbackPerf.readTotal+=elapsed;playbackPerf.readMax=Math.max(playbackPerf.readMax,elapsed);reportPlaybackPerf();
}
function resetMeterRequest() {
    if(meterIpc.request && meterIpc.pending)try{meterIpc.request.abort();}catch(error){}
    meterIpc.pending=false;meterIpc.request=null;
}
function startLegacyMeters() {
    if(meterIpc.fallback)return;
    meterIpc.fallback=true;
    resetMeterRequest();
    console.log('HiFoo: local meter IPC unavailable; using compatibility file transport.');
    try{utils.WriteTextFile(spectrumPath+'hifoo-meter-ipc-diagnostic.txt',meterIpc.trace.join('\r\n'));}catch(error){}
    try {
        if(!shell)shell=new ActiveXObject('WScript.Shell');
        utils.WriteTextFile(stereoPath,'');
        shell.Run('"'+spectrumPath+'StereoAnalyzer-Rms.exe" '+window.ID+' "'+stereoPath+'"',0,false);
    }catch(error){}
    dockVisual('Spectrum',spectrumFrame,emptySpectrum);layoutVisuals();
}
function decodeMeterFrame(text) {
    const data=String(text).trim().split(',').map(Number);
    if(data.length!==583||!data.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff)||
       !data.slice(0,96).every(n=>n<=12)||!data.slice(96,576).every(n=>n<=10000)||
       !data.slice(576,578).every(n=>n<=100)||!data.slice(579).every(n=>n<=1000))return null;
    return {frame:data.slice(0,579),peaks:data.slice(579)};
}
function pollMeterIpc(now) {
    if(!spectrumRequested||meterIpc.fallback)return;
    const ipc=meterIpc;
    if(ipc.pending) {
        try {
            ipc.request.waitForResponse(0); // nonblocking COM completion pump
            if(ipc.request.readyState===4) {
                ipc.pending=false;
                const packet=ipc.request.status===200?decodeMeterFrame(ipc.request.responseText):null;
                if(packet) {ipc.frame=packet.frame;ipc.peaks=packet.peaks;ipc.lastGood=now;recordMeterObservation(now-ipc.sent);}
                else {meterTrace('Response status '+ipc.request.status+' or invalid packet');ipc.url='';resetMeterRequest();}
            } else if(now-ipc.sent>750) {meterTrace('IPC response timeout');ipc.url='';resetMeterRequest();}
        }catch(error){meterTrace('IPC receive: '+error);ipc.url='';resetMeterRequest();}
    }
    if(now-Math.max(ipc.started,ipc.lastGood)>8000) {startLegacyMeters();return;}
    if(!ipc.url && now>=ipc.nextDiscovery) {
        ipc.nextDiscovery=now+250;
        try {
            // This descriptor is read only during discovery/reconnection, never per frame.
            const m=/^(\d{1,5}),([0-9a-f]{32})$/.exec(utils.ReadTextFile(meterEndpoint).trim());
            const port=m?Number(m[1]):0;
            if(port>=1024&&port<=65535){ipc.url='http://127.0.0.1:'+port+'/'+m[2]+'/frame';meterTrace('Discovered local IPC endpoint');}
            else meterTrace('Invalid endpoint descriptor');
        }catch(error){meterTrace('Endpoint discovery: '+error);}
    }
    if(!ipc.url||ipc.pending||now-ipc.sent<15)return;
    try {
        if(!ipc.request) {
            ipc.request=new ActiveXObject('MSXML2.ServerXMLHTTP.6.0');
            ipc.request.setProxy(1,'','');ipc.request.setTimeouts(250,250,250,250);
        }
        ipc.request.open('GET',ipc.url,true);
        ipc.request.setRequestHeader('Cache-Control','no-cache');
        ipc.sent=now;ipc.pending=true;ipc.request.send();
    }catch(error){meterTrace('IPC send: '+error);ipc.url='';resetMeterRequest();}
}
function liveMeterPacket(now) {
    return meterIpc.lastGood && now-meterIpc.lastGood<=700;
}
function readFrame(file, size, largest, fallback) {
    const measure=playbackPerf.reads<100,started=measure?Date.now():0;
    try {
        const values = utils.ReadTextFile(file).trim().split(',').map(Number);
        return values.length === size && values.every(n => Number.isInteger(n) && n >= 0 && n <= largest) ? values : fallback;
    } catch (error) {
        return fallback;
    } finally {
        if(measure)recordMeterObservation(Date.now()-started);
    }
}
function updateStereoFrame(candidate,now) {
    if (candidate && candidate.slice(0,96).every(level=>level<=12) && candidate.slice(96,576).every(sample=>sample<=10000) &&
        candidate.slice(576,578).every(level=>level<=100) && candidate[578]!==stereoSequence) {
        stereoFrame=candidate;
        stereoSequence=candidate[578];
        stereoLastRead=now;
    } else if (now-stereoLastRead>700) {
        stereoFrame=null;
    }
}
function refreshPeakLevels(now) {
    const frame=meterIpc.fallback?readFrame(fastPeakPath,4,1000,null):liveMeterPacket(now)?meterIpc.peaks:null;
    if (frame) {
        peakLevels=frame.slice(0,2).map(level=>level/10);
        heldPeaks=frame.slice(2).map(level=>level/10);
    } else if (meterIpc.fallback) {
        peakLevels=readFrame(frameFile('Peak Meter'),2,100,peakLevels);
        updateHeldPeaks(now);
    } else {
        peakLevels=emptyMeter;
        heldPeaks=emptyMeter;
    }
}
function repaintMeterRegions(regions) {
    if (!regions.length) return;
    const x=Math.min(...regions.map(bounds=>bounds.x));
    const y=Math.min(...regions.map(bounds=>bounds.y));
    const right=Math.max(...regions.map(bounds=>bounds.x+bounds.w));
    const bottom=Math.max(...regions.map(bounds=>bounds.y+bounds.h));
    window.RepaintRect(x,y,right-x,bottom-y);
}
function startSpectrum() {
    if (useNativeMeters) return;
    if (spectrumTimer || !spectrumRequested) return;
    if(!meterIpc.fallback){
        meterIpc.started=Date.now();meterIpc.lastGood=0;resetMeterRequest();
    }
    let updateSpectrumAndVu=true;
    spectrumTimer = setInterval(() => {
        const now=Date.now();
        if (!meterIpc.fallback) pollMeterIpc(now);
        const regions=[];
        const peakVisible=visualMode===3 && !miniPlayer;
        if (peakVisible) refreshPeakLevels(now);
        if (updateSpectrumAndVu) {
            const stereo=meterIpc.fallback?readFrame(stereoPath,579,0xffffffff,null):liveMeterPacket(now)?meterIpc.frame:null;
            updateStereoFrame(stereo,now);
            spectrumLevels=stereoFrame?stereoFrame.slice(0,96):meterIpc.fallback?readFrame(spectrumFrame,spectrumBands,12,emptySpectrum):emptySpectrum;
            const nextVu=stereoFrame?stereoFrame.slice(576,578):emptyMeter;
            if (vuMeterBounds && (nextVu[0]!==vuLevels[0] || nextVu[1]!==vuLevels[1])) regions.push(vuMeterBounds);
            vuLevels=nextVu;
            if (visualMode===1) {
                waterfall.push(spectrumLevels);
                if (waterfall.length>waterfallColumns) waterfall.shift();
            }
            if (playingBadge && playingBadge.lit!==(Math.sin(now/210)>0)) regions.push(playingBadge);
        }
        if (visualPlotBounds && (peakVisible || (updateSpectrumAndVu && visualMode<2))) {
            regions.push(visualPlotBounds);
        }
        repaintMeterRegions(regions);
        updateSpectrumAndVu=!updateSpectrumAndVu;
    },16);
}

function stopSpectrum() {
    if (spectrumTimer) clearInterval(spectrumTimer);
    spectrumTimer = 0;
    resetMeterRequest();
    spectrumLevels=stereoFrame?Array(2*spectrumBands).fill(0):emptySpectrum;
    vuLevels = peakLevels = emptyMeter;
    heldPeaks=[0,0]; peakUntil=[0,0]; peakTick=0;
}

const visualPalette = [0xff0a131c,0xff152638,0xff203b50,0xff25516c,0xff296789,0xff307cab,0xff4090c0,
    0xff52a0cd,0xff64b2dc,0xff7ac1e7,0xff91d0ee,0xffa9dff5,0xffc2edff];

function updateHeldPeaks(now) {
    for (let channel=0;channel<2;channel++) {
        const current=peakLevels[channel];
        if (current>=heldPeaks[channel]) {
            heldPeaks[channel]=current;
            peakUntil[channel]=now+1000;
        } else if (now>peakUntil[channel]) {
            const elapsed=Math.max(0,now-Math.max(peakTick,peakUntil[channel]));
            heldPeaks[channel]=Math.max(current,heldPeaks[channel]-elapsed*0.033);
        }
    }
    peakTick=now;
}
function drawMirroredMeter(gr,x,y,w,h,levels,narrow,hold=null) {
    if (w<px(72)) return;
    const center=x+w/2, gap=px(13), half=(w-gap)/2;
    const segments=narrow?12:Math.max(18,Math.min(40,Math.floor(half/px(4))));
    const barY=y+Math.floor(h*(narrow?0.12:0.27)), barH=Math.max(px(4),Math.floor(h*(narrow?0.42:0.34)));
    [0,1].forEach(channel=>{
        const inner=center+(channel===0?-1:1)*gap/2;
        const marker=hold && hold[channel]>0 ? Math.min(segments-1,Math.max(0,Math.ceil(hold[channel]*segments/100)-1)) : -1;
        for (let i=0;i<segments;i++) {
            const near=Math.round(inner+(channel===0?-1:1)*i*half/segments);
            const far=Math.round(inner+(channel===0?-1:1)*(i+1)*half/segments);
            const lit=(i+1)*100/segments<=levels[channel]+0.5;
            const fraction=(i+1)/segments;
            const litColor=!narrow && fraction>=0.95?0xffed715b:!narrow && fraction>=0.8?0xffe6b968:
                visualPalette[5+Math.floor(i*7/segments)];
            const fill=lit?litColor:visualPalette[1];
            const left=Math.min(near,far), cell=Math.max(1,Math.abs(far-near)-px(1));
            box(gr,left,barY,cell,barH,fill);
            if (i===marker) box(gr,left+Math.floor(cell/3),barY-px(3),Math.max(px(1),Math.ceil(cell/3)),
                barH+px(6),0xffd0edff);
        }
    });
    const labelY=barY+barH+px(2), endWidth=px(52), middle=px(44);
    const endLabel='0 dBFS';
    text(gr,endLabel,11,x,labelY,endWidth,px(16),{color:color.muted});
    text(gr,'-60',11,center-middle/2,labelY,middle,px(16),{align:'center',color:color.muted});
    text(gr,endLabel,11,x+w-endWidth,labelY,endWidth,px(16),{align:'right',color:color.muted});
    if (!narrow && half>=px(105)) {
        [-30,-12].forEach(db=>{
            const distance=gap/2+half*(db+60)/60;
            for (const direction of [-1,1])
                text(gr,String(db),11,center+direction*distance-px(15),labelY,px(30),px(16),
                    {align:'center',color:color.muted});
        });
    }
}
function forStereoPair(x,w,draw) {
    const gap=px(13), half=Math.floor((w-gap)/2);
    if (half<=0) return;
    [0,1].forEach(channel=>{
        const left=x+channel*(half+gap);
        draw(left,half,channel);
    });
}

function drawWaterfall(gr,x,y,w,h) {
    const columns=waterfallColumns, last=waterfall.length;
    const pair=Boolean(stereoFrame) || waterfall.some(levels=>levels.length===2*spectrumBands);
    const plot=(left,plotWidth,channel)=>{
        waterfall.forEach((levels,i)=>{
            if ((levels.length===2*spectrumBands)!==pair) return;
            const column=columns-last+i, x0=Math.round(left+plotWidth*column/columns);
            const x1=Math.round(left+plotWidth*(column+1)/columns);
            for (let band=0;band<spectrumBands;band++) {
                const y0=Math.round(y+h*(spectrumBands-band-1)/spectrumBands);
                const y1=Math.round(y+h*(spectrumBands-band)/spectrumBands);
                box(gr,x0,y0,x1-x0,y1-y0,visualPalette[levels[channel*spectrumBands+band]]);
            }
        });
    };
    if (pair) forStereoPair(x,w,plot);
    else plot(x,w,0);
}

function drawSpectrum(gr,x,y,w,h) {
    const rows=12, rowHeight=h/rows;
    const plot=(left,plotWidth,channel)=>{
        const step=plotWidth/spectrumBands;
        if (step<1 || rowHeight<2) return;
        for (let band=0;band<spectrumBands;band++) {
            const bx=Math.round(left+band*step), cellWidth=Math.max(1,Math.round(step*0.68));
            const level=spectrumLevels[channel*spectrumBands+band] || 0;
            for (let row=0;row<rows;row++) {
                const by=Math.round(y+(rows-row-1)*rowHeight);
                const fill=row<level?(row<3?0xff348ed6:row<8?0xff78b8e3:0xffb5e3fc):0xff17232f;
                box(gr,bx,by,cellWidth,Math.max(1,Math.floor(rowHeight*0.55)),fill);
            }
        }
    };
    if (stereoFrame) forStereoPair(x,w,plot);
    else plot(x,w,0);
}
const texturePath = fb.ProfilePath + 'hifoo-ultrawide\\textures\\';
const metalTexture = gdi.Image(texturePath + 'bg_top.png');
const woodTexture = gdi.Image(texturePath + 'bg_bot.png');
const noCoverTexture = gdi.Image(texturePath + 'no_cover.png');

const formats = new Map();
const fonts = new Map();

const topHeight=43, transportY=218, transportHeight=41, woodHeight=24;
let libraryFolded=window.GetProperty('HiFoo: Library folded',false);
let width = 0, height = 0, unit = libraryFolded?window.GetProperty('HiFoo: Folded scale',1):1, areas = [], hover = '', rightTab = LIBRARY;
let playlist = null, playlistRows = [], listOffset = 0, albumOffset = 0;
let filter = '', searching = false, picked = null;
const playlistFind={text:'',query:null,hits:[],index:-1,active:false,caret:0,replace:false,shown:1};

function findInPlaylist(direction=1) {
    const query=playlistFind.text.trim().toLocaleLowerCase();
    if (query!==playlistFind.query) {
        playlistFind.query=query;
        const words=query.split(/\s+/);
        playlistFind.hits=[];
        playlistRows.forEach(([,title,artist,,,album,,albumArtist],index)=>{
            const haystack=[title,artist,album,albumArtist].join(' ').toLocaleLowerCase();
            if (query && words.every(word=>haystack.includes(word))) playlistFind.hits.push(index);
        });
        playlistFind.index=direction>0?-1:0;
    }
    const count=playlistFind.hits.length;
    if (count) {
        playlistFind.index=(playlistFind.index+direction+count)%count;
        const item=playlistFind.hits[playlistFind.index];
        followPlayingPending=false;
        if (selectPlaylistTrack(plman.ActivePlaylist,item)) revealPlayingRows(item,playlistFind.shown);
    }
    window.Repaint();
}

function editPlaylistFind(value,remove=0) {
    const state=playlistFind;
    if (state.replace) { state.text=''; state.caret=0; state.replace=false; }
    const start=remove<0?Math.max(0,state.caret-1):state.caret;
    const end=remove>0?state.caret+1:state.caret;
    state.text=state.text.slice(0,start)+value+state.text.slice(end);
    state.caret=start+value.length;
    state.query=null;
    window.Repaint();
}

function focusPlaylistFind() {
    playlistFind.active=true;
    playlistFind.caret=playlistFind.text.length;
    playlistFind.replace=false;
    searching=false;
    window.Repaint();
}

function drawPlaylistFind(gr,x,y,w,h) {
    if (w<px(95)) return;
    const state=playlistFind, buttonW=px(33), fieldW=w-buttonW-px(3), inset=px(7);
    box(gr,x,y,fieldW,h,state.active?0xff263846:color.stripe);
    const count=state.query?(state.hits.length?state.index+1:0)+'/'+state.hits.length:'';
    const countW=count?gr.CalcTextWidth(count,font(11,false))+inset:0;
    const textW=fieldW-2*inset-countW;
    let start=0;
    if (state.active && state.text) {
        while (start<state.caret && gr.CalcTextWidth(state.text.slice(start,state.caret),font(13,false))>=textW) start++;
    }
    if (state.active && state.replace && state.text) box(gr,x+inset,y+px(3),textW,h-px(6),0xff385163);
    text(gr,state.text?state.text.slice(start):tr('Find in playlist'),13,x+inset,y,textW,h,
        {color:state.text?color.text:color.muted});
    if (count) text(gr,count,11,x+fieldW-countW-inset,y,countW,h,{align:'right',color:color.muted});
    if (state.active && !state.replace) {
        const caretX=x+inset+gr.CalcTextWidth(state.text.slice(start,state.caret),font(13,false));
        if (caretX<x+inset+textW) box(gr,caretX,y+px(5),px(1),Math.max(1,h-px(10)),color.accent);
    }
    const bx=x+w-buttonW;
    box(gr,bx,y,buttonW,h,hover==='playlistFindGo'?0xff385163:color.stripe);
    const cx=bx+Math.floor(buttonW/2)-px(2), cy=y+Math.floor(h/2)-px(2), radius=px(5);
    gr.DrawEllipse(cx-radius,cy-radius,2*radius,2*radius,Math.max(1,px(1)),color.accent);
    gr.DrawLine(cx+px(4),cy+px(4),cx+px(8),cy+px(8),Math.max(1,px(1)),color.accent);
    area('playlistFind',x,y,fieldW,h,focusPlaylistFind);
    area('playlistFindGo',bx,y,buttonW,h,()=>{focusPlaylistFind();findInPlaylist();});
}
let details = null, cover = null, coverRequest = 0, lyricsOffset = 0, lyricsLayout = null;
let trackPane = null, rightPane = null, lastMouseRight = false;
let volumeKnob = null, draggingVolume = false;
let uiScale = Math.max(0.85, Math.min(1.6, window.GetProperty('HiFoo: Zoom', 1)));

function px(n) { return Math.round(n * unit); }
function clamp(n, low, high) { return Math.max(low, Math.min(high, n)); }
function format(expression) {
    if (!formats.has(expression)) formats.set(expression, fb.TitleFormat(expression));
    return formats.get(expression);
}
function value(handle, expression) {
    return handle ? format(expression).EvalWithMetadb(handle) : '';
}
function font(size, bold) {
    const key = px(size) + ':' + bold;
    if (!fonts.has(key)) fonts.set(key, gdi.Font(bold?'Segoe UI Semibold':'Segoe UI',Math.max(9,px(size)),0));
    return fonts.get(key);
}
function box(gr, x, y, w, h, fill) {
    if (w > 0 && h > 0) gr.FillSolidRect(x, y, w, h, fill);
}
function text(gr, label, size, x, y, w, h, opts = {}) {
    if (w <= 0 || h <= 0 || !label) return;
    const align = opts.align === 'right' ? 2 : opts.align === 'center' ? 1 : 0;
    gr.GdiDrawText(String(label), font(size, !!opts.bold), opts.color || color.text,
        x, y, w, h, align | 0x20 | 0x4 | 0x800 | (opts.ellipsis === false ? 0 : 0x8000));
}
let scrollDrag=null;

function drawPaneScrollbar(gr,id,x,y,w,h,total,shown,offset,setOffset) {
    const maximum=total-shown;
    if (maximum<=0 || shown<=0 || h<px(20)) return;
    const gutter=px(12), railX=x+w-gutter, thumbH=Math.min(h-1,Math.max(px(14),Math.round(h*shown/total)));
    const travel=h-thumbH, thumbY=y+Math.round(travel*offset/maximum);
    const hot=hover===id || (scrollDrag && scrollDrag.id===id);
    const weight=Math.max(2,px(hot?4:3));
    box(gr,railX+(gutter-weight)/2,y,weight,h,0xff25313a);
    box(gr,railX+(gutter-weight)/2,thumbY,weight,thumbH,hot?0xff7c9bad:0xff506a7a);
    area(id,railX,y,gutter,h,e=>{
        const anchor=e.y>=thumbY && e.y<thumbY+thumbH?e.y-thumbY:thumbH/2;
        scrollDrag={id,move:mouseY=>{
            setOffset(Math.round(clamp((mouseY-y-anchor)/travel,0,1)*maximum));
            window.Repaint();
        }};
        scrollDrag.move(e.y);
    });
}
function drawTrackHeading(gr,track,x,y,w,emptyTitle) {
    const title=track?value(track,'%title%'):emptyTitle;
    const context=track?[value(track,'[%artist%]'),value(track,'[%album%]')].filter(Boolean).join('  \u2022  '):'';
    text(gr,title,23,x,y,w,px(context?25:40),{color:color.accent});
    if (context) text(gr,context,11,x,y+px(25),w,px(15),{color:color.accent});
}
function area(id, x, y, w, h, click, doubleClick) {
    const hit={id, x, y, w, h, click, doubleClick};
    areas.push(hit);
    return hit;
}
function contains(rect, x, y) {
    return rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}
function button(gr, id, label, x, y, w, h, action, active) {
    if (active || hover === id) box(gr, x, y, w, h, active ? 0xff2b4651 : 0xff313c47);
    text(gr, label, 17, x + px(4), y, w - px(8), h, {align: 'center', bold: !!active});
    area(id, x, y, w, h, action);
}
function time(seconds) {
    seconds = Math.max(0, Math.floor(seconds || 0));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function volumeLabel() {
    return fb.Volume <= -99 ? tr("Mute") : Math.round(fb.Volume) + ' dB';
}
function isVolumeKnob(x, y) {
    return volumeKnob && Math.hypot(x - volumeKnob.x, y - volumeKnob.y) <= volumeKnob.radius;
}
function adjustVolume(x, y) {
    const dx = x - volumeKnob.x, dy = y - volumeKnob.y;
    if (Math.hypot(dx, dy) < volumeKnob.radius * 0.16) return;
    let angle = Math.atan2(dy, dx) * 180 / Math.PI;
    if (angle > 90) angle -= 360;
    fb.Volume = Math.round(clamp((angle + 225) / 270, 0, 1) * 60 - 60);
}
function zoom(step) {
    uiScale = clamp(Math.round((uiScale + step) * 100) / 100, 0.85, 1.6);
    window.SetProperty('HiFoo: Zoom', uiScale);
    on_size();
}
function on_size() {
    followPlayingPending=true;
    width = window.Width;
    height = window.Height;
    if (!libraryFolded || miniPlayer) unit = clamp(Math.min(width / 1280, height / 720), 0.72, 2.45) * uiScale;
    fonts.clear();
    layoutSpectrum();
    layoutVisuals();
    window.Repaint();
}

function loadPlaylist() {
    playlistFind.query=null;
    const index = plman.ActivePlaylist;
    playlist = index >= 0 ? plman.GetPlaylistItems(index) : null;
    const expression = [
        '%tracknumber%', '%title%', '[%artist%]', '[%length%]',
        '[%codec%][  %bitrate% kb/s][  /  %samplerate% Hz][  /  %channels%]',
        '[%album%]', '[%discnumber%]', '[%album artist%]'
    ].join('$char(31)');
    playlistRows = playlist ? format(expression).EvalWithMetadbs(playlist).map(line => line.split('\x1f')) : [];
    refreshGroups();
    listOffset = clamp(listOffset, 0, Math.max(0, groupRows.length - 1));
    window.Repaint();
}
function loadLibrary() {
    const profileThis=firstLibraryReport;
    firstLibraryReport=false;
    let started=Date.now();const all=fb.GetLibraryItems();
    if(profileThis)startupTiming('Library handles ('+all.Count+')',started);
    started=Date.now();
    indexLibraryTree(all,maxBatchMs=>{
        if(profileThis){startupTiming('Library indexing and sorting (elapsed, yields to UI)',started);startupTimings.push('Longest metadata batch: '+maxBatchMs+' ms');}
        const treeStarted=Date.now();refreshLibraryMatches();applyFilter();
        if(profileThis){startupTiming('Library tree queries and grouping',treeStarted);reportStartup();}
    });
}
function applyFilter() {
    rebuildLibraryTree();
    albumOffset=0;
    window.Repaint();
}
const artworkTypes = [[0,'Front cover'],[1,'Back cover'],[2,'Disc art'],[4,'Artist photo'],[3,'Icon']];
let artworkImages = new Map(), artworkChoice = null, artworkExtrasRequested = false;
function requestArtwork(handle, id, request) {
    utils.GetAlbumArtAsyncV2(window.ID, handle, id, false).then(result => {
        if (request !== coverRequest || !result || !result.image) return;
        artworkImages.set(id,result.image);
        if (id===0) cover=result.image;
        window.Repaint();
    }).catch(() => {});
}
function requestCoverExtras() {
    if (!details || artworkExtrasRequested) return;
    artworkExtrasRequested=true;
    for (const [id] of artworkTypes.slice(1)) requestArtwork(details,id,coverRequest);
}
function availableArtwork() {
    return artworkTypes.filter(([id]) => artworkImages.has(id));
}
function cycleArtwork(step) {
    const images=availableArtwork();
    if (images.length<2 || !step) return;
    const current=Math.max(0,images.findIndex(([id]) => id===artworkChoice));
    artworkChoice=images[(current+Math.sign(step)+images.length)%images.length][0];
    window.Repaint();
}
function updateDetails(handle) {
    details = handle;
    trackInfoLayout = null;
    cover = null;
    artworkImages.clear();
    artworkChoice = null;
    artworkExtrasRequested = false;
    lyricsOffset = 0;
    lyricsLayout = null;
    const request = ++coverRequest;
    if (handle) {
        requestArtwork(handle,0,request);
        if(rightTab===COVER) requestCoverExtras();
    }
    window.Repaint();
}
function chooseTab(index) {
    if (index!==PLAYLISTS) cancelPlaylistEdit();
    searching = false;
    rightTab = index;
    panelOffset = 0;
    if ([COVER,TRACK_INFO,BIOGRAPHY,LYRICS].includes(index) && !details) {
        updateDetails(fb.GetNowPlaying() || picked || (playlist && playlist.Count ? playlist[0] : null));
    }
    if(index===COVER) requestCoverExtras();
    window.Repaint();
}

function foldedPanelHeight() {
    return px(transportY)+px(transportHeight)+px(woodHeight);
}

function toggleLibraryFold() {
    if (!libraryFolded) {
        window.SetProperty('HiFoo: Expanded height',height);
        window.SetProperty('HiFoo: Folded scale',unit);
    }
    libraryFolded=!libraryFolded;
    window.SetProperty('HiFoo: Library folded',libraryFolded);
    if (libraryFolded && equalizerExpanded) toggleEqualizer();
    const expanded=window.GetProperty('HiFoo: Expanded height',Math.round(width*0.57));
    nativeAction(libraryFolded?'fold':'unfold',libraryFolded?foldedPanelHeight():expanded);
    window.Repaint();
}
function metalFaceBounds(knobX,total) {
    const scale=total/144, left=Math.round(knobX-80*scale);
    return {left,right:left+Math.round(164*scale)};
}
function drawMetalFace(gr,knobX,bandY,bandH) {
    const total=bandY+bandH, top=px(topHeight);
    box(gr,0,0,width,top,0xffc7d1dc);
    box(gr,0,top,width,bandY-top,0xff0a0d11);
    box(gr,0,bandY,width,bandH,0xffc4cbd0);
    if (!metalTexture) return;
    const {left,right}=metalFaceBounds(knobX,total);
    if (left<=0 || right>=width) return;
    const middle=right-left;
    gr.DrawImage(metalTexture,0,0,left,total,12,10,486,144);
    gr.DrawImage(metalTexture,right,0,width-right,total,662,10,76,144);
    gr.DrawImage(metalTexture,left,0,middle,total,498,10,164,144);
}

function drawTransport(gr,x,y,height,item,w=px(63)) {
    const [label, action, icon] = item;
    const shift=drawAluButtonFace(gr,label,x,y,w,height);
    const cx=x+w/2+shift, cy=y+height/2+shift, p=Math.min(px(9),w/5);
    const ink = 0xff283a46;
    const triangle = (left, top, direction, size) => {
        gr.FillPolygon(ink, 0, [left, top - size, left, top + size, left + direction * size * 1.4, top]);
    };
    gr.SetSmoothingMode(4);
    if (icon === 'play') triangle(cx - p * 0.65, cy, 1, p);
    if (icon === 'pause') {
        box(gr, cx - p, cy - p, px(5), 2 * p, ink);
        box(gr, cx + px(3), cy - p, px(5), 2 * p, ink);
    }
    if (icon === 'stop') box(gr, cx - p * 0.8, cy - p * 0.8, p * 1.6, p * 1.6, ink);
    if (icon === 'previous' || icon === 'next') {
        const direction = icon === 'next' ? 1 : -1;
        const size = p * 0.78;
        triangle(cx - direction * p * 0.86, cy, direction, size);
        triangle(cx + direction * p * 0.12, cy, direction, size);
        box(gr, cx + direction * p * 1.31 - px(1), cy - size, px(3), size * 2, ink);
    }
    gr.SetSmoothingMode(0);
    area(label, x, y, w, height, action);
}

function drawMetalControl(gr,id,x,y,w,h,action) {
    const shift=id==='compact' && pressedButton===id ? px(1) : 0;
    if (hover===id) box(gr,x,y,w,h,0x22ffffff);
    const cx=x+w/2+shift, cy=y+h/2+shift, ink=0xff4c5961, weight=Math.max(1,px(1.6));
    if (id==='minimize') gr.DrawLine(cx-px(6),cy+px(4),cx+px(6),cy+px(4),weight,ink);
    if (id==='close') {
        gr.SetSmoothingMode(4);
        gr.DrawEllipse(cx-px(6),cy-px(5),px(12),px(12),weight,ink);
        box(gr,cx-px(2),cy-px(7),px(4),px(5),0xffe6e9eb);
        gr.DrawLine(cx,cy-px(8),cx,cy+px(1),weight,ink);
        gr.SetSmoothingMode(0);
    }
    if (id==='compact') {
        gr.SetSmoothingMode(4);
        gr.FillPolygon(ink,0,[cx-px(7),cy-px(3),cx+px(7),cy-px(3),cx,cy+px(5)]);
        gr.SetSmoothingMode(0);
    }
    area(id,x,y,w,h,action);
}

function drawTop(gr) {
    const pad=px(24), top=px(topHeight), bandY=px(transportY), bandH=px(transportHeight);
    const faceX=width-px(350), faceHeight=bandY+bandH, radius=px(112);
    const face=metalFaceBounds(faceX,faceHeight);
    drawMetalFace(gr,faceX,bandY,bandH);
    // Centre of the dark dial in the (498, 10, 164, 144) texture crop.
    const knobX=metalTexture ? face.left+(face.right-face.left)*80/164 : faceX;
    const knobY=metalTexture ? faceHeight*68/144 : (top+bandY)/2;
    const menus = [[tr("File"), 'File'], [tr("Edit"), 'Edit'], [tr("View"), 'View'], [tr("Playback"), 'Playback'], [tr("Library"), 'Library'], [tr('Help'),'Help'], [tr('Extra'),'Extra']];
    let x = pad;
    menus.forEach(([label, menu]) => {
        const w=Math.ceil(gr.CalcTextWidth(label,font(13,false)))+2*px(13);
        if (hover === menu) box(gr, x, 0, w, top, 0xffaebecf);
        text(gr, label, 13, x, 0, w, top, {color: 0xff3d464e, align: 'center'});
        area(menu, x, 0, w, top, event => {
            if (menu==='Extra') { showExtra(event); return; }
            const popup = window.CreatePopupMenu();
            const manager = fb.CreateMainMenuManager();
            manager.Init(menu.toLowerCase());
            manager.BuildMenu(popup, 1, 200);
            const id = popup.TrackPopupMenu(event.x, top);
            if (id > 0) manager.ExecuteByID(id - 1);
        });
        x += w;
    });
    const chromeX = width - px(79);
    const compactX = chromeX - px(36);
    drawMetalControl(gr,'compact',compactX,0,px(34),top,setMini);
    drawMetalControl(gr,'minimize',chromeX,0,px(34),top,() => nativeAction('minimize'));
    drawMetalControl(gr,'close',chromeX+px(36),0,px(34),top,() => nativeAction('close'));
    if (compactX > x) area('dragWindow',x,0,compactX-x,top,() => {},() => libraryFolded?toggleLibraryFold():nativeAction('maximize'));
    const now=fb.GetNowPlaying();
    gr.SetSmoothingMode(4);
    const angle = (-225 + 270 * clamp((fb.Volume + 60) / 60, 0, 1)) * Math.PI / 180;
    const dx=Math.cos(angle)*radius, dy=Math.sin(angle)*radius;
    const indicator=[knobX+dx*0.58,knobY+dy*0.58,knobX+dx*0.83,knobY+dy*0.83];
    gr.DrawLine(...indicator,px(7),0x2466d9fc);
    gr.DrawLine(...indicator,px(5),0x3966d9fc);
    gr.DrawLine(...indicator,px(3),color.accent);
    gr.SetSmoothingMode(0);
    volumeKnob = {x: knobX, y: knobY, radius};
    const muteSize = Math.min(px(40),radius);
    const muteX = knobX-muteSize/2, muteY = knobY-muteSize/2;
    const muted = fb.Volume <= -99;
    if (muted || hover==='mute') {
        gr.SetSmoothingMode(4);
        if (muted) gr.DrawEllipse(muteX+px(2),muteY+px(2),muteSize-px(4),muteSize-px(4),
            px(4),0x24ffc66c);
        gr.DrawEllipse(muteX+px(2),muteY+px(2),muteSize-px(4),muteSize-px(4),
            Math.max(1,px(1)),muted?0xffac793d:0xff617582);
        gr.SetSmoothingMode(0);
    }
    drawPanelGlyph(gr,'mute',muteX,muteY,muteSize,muteSize,pressedButton==='mute'?px(1):0,
        muted?0xffffd08a:hover==='mute'?0xffa4bac8:0xff617582, muted?0x2bffc66c:0);
    area('mute',muteX,muteY,muteSize,muteSize,() => fb.VolumeMute());
    area('volume', knobX - radius, knobY - radius, radius * 2, radius * 2, () => {});
    const length=fb.PlaybackLength;

    const milkControlsW=visualMode===2?px(112):0;
    drawTrackHeading(gr,now,pad,top+px(2),face.left-pad-px(10)-milkControlsW,tr('Nothing playing'));
    if (milkControlsW) drawMilkControls(gr,face.left-px(10)-milkControlsW,top+px(5),milkControlsW,px(32));
    const visualW=Math.max(0,face.left-pad-px(12)), plotX=pad;
    const plotWidth=visualW;
    const visualY=top+px(42), visualH=px(76);
    if (plotWidth>0) {
        visualPlotBounds={x:plotX,y:visualY,w:plotWidth,h:visualH};
        if (!useNativeMeters && visualMode===0) drawSpectrum(gr,plotX,visualY,plotWidth,visualH);
        if (!useNativeMeters && visualMode===1) drawWaterfall(gr,plotX,visualY,plotWidth,visualH);
        if (visualMode===2) {
            box(gr,plotX,visualY,plotWidth,visualH,0xff000000);
            if (milkStatus.startsWith('window-unavailable')) text(gr,'MilkDrop unavailable',13,plotX,visualY,plotWidth,visualH,{align:'center',color:color.muted});
        }
        if (!useNativeMeters && visualMode===3) drawMirroredMeter(gr,plotX,visualY,plotWidth,visualH,peakLevels,false,heldPeaks);
        if (visualMode!==2) area('visualPlot',plotX,visualY,plotWidth,visualH,()=>cycleVisual(1));
    }
    updateMilkRect(plotWidth>0?[plotX,visualY,plotWidth,visualH]:null);
    const loopY=visualY+visualH+px(10);
    const audioX=face.right+px(7);
    drawAudioDetails(gr,now,audioX,top,width-audioX-px(8),bandY);
    placeNativeMeters(visualPlotBounds,vuMeterBounds);
    const seekX=plotX, seekW=plotWidth, seekY=loopY+px(4);
    if (seekW>px(45)) {
        const timeY=seekY-px(7), orderW=px(31), separatorW=px(12);
        const orderX=seekX+seekW-orderW;
        drawPlaybackClock(gr,seekX,timeY,seekW-orderW-separatorW,px(15),length);
        text(gr,'|',11,orderX-separatorW,timeY,separatorW,px(15),{align:'center',color:color.muted});
        drawPlaybackOrder(gr,orderX,timeY-px(2),orderW,px(19));
    }
    box(gr,seekX,seekY+px(11),seekW,px(3),color.line);
    if (length>0) box(gr,seekX,seekY+px(11),seekW*clamp(fb.PlaybackTime/length,0,1),px(3),color.accent);
    if ((loopA!==null || loopB!==null) && length>0) {
        const start = seekX+seekW*(loopA||0)/length;
        const end = loopB===null?start:seekX+seekW*loopB/length;
        box(gr,start,seekY+px(7),Math.max(px(2),end-start),px(8),0xff619b80);
        if (loopB!==null) box(gr,end,seekY+px(6),px(2),px(10),0xffa4d8b7);
    }
    if (seekW>0) area('seek',seekX,seekY,seekW,px(23),e => { if(length>0) fb.PlaybackTime=clamp((e.x-seekX)/seekW,0,1)*length; });
    const transport = [
        ['previous', () => fb.Prev(), 'previous'],
        ['play', () => fb.PlayOrPause(), fb.IsPlaying && !fb.IsPaused ? 'pause' : 'play'],
        ['stop', () => fb.Stop(), 'stop'], ['next', () => fb.Next(), 'next']
    ];
    const available=Math.max(0,face.left-pad);
    const buttonW=Math.min(px(41),Math.max(px(20),Math.floor(available/11)));
    const transportW=Math.min(px(63),Math.max(px(20),Math.floor((available-7*buttonW)/4)));
    const controlsX=Math.max(pad+7*buttonW,width-px(750));
    const buttonH=Math.min(px(28),bandH-px(10)), buttonY=bandY+Math.floor((bandH-buttonH)/2);
    const eqShift=drawAluButtonFace(gr,'equalizer',pad,buttonY,buttonW,buttonH,equalizerExpanded);
    drawPanelGlyph(gr,'equalizer',pad,buttonY,buttonW,buttonH,eqShift);
    area('equalizer',pad,buttonY,buttonW,buttonH,toggleEqualizer);
    visualSelectorOrder.forEach((mode,i)=>drawVisualSelector(gr,pad+(i+1)*buttonW,buttonY,mode,buttonW,buttonH));
    drawLoop(gr,pad+5*buttonW,buttonY,buttonW,buttonH);
    transport.forEach((item,index)=>drawTransport(gr,controlsX+index*transportW,buttonY,buttonH,item,transportW));
    return bandY+bandH;
}
function drawPlaylist(gr, bounds) {
    const {x,y,h}=bounds, fullWidth=bounds.w, w=fullWidth-px(12);
    const pad = px(17), heading = px(46), row = px(48);
    const index = plman.ActivePlaylist;
    const playing = plman.GetPlayingItemLocation();
    const queued = new Map();
    plman.GetPlaybackQueueContents().forEach((item, i) => {
        if (item.PlaylistIndex === index && !queued.has(item.PlaylistItemIndex)) queued.set(item.PlaylistItemIndex, i + 1);
    });
    const name=index>=0?playlistLabel(index):tr("Playlist");
    box(gr, x, y, w, h, color.panel);
    const rateTarget=reviewedTrack();
    if (index>=0) area('currentPlaylistMenu',x,y,Math.max(px(120),w-px(235)),heading,e=>showPlaylistMenu(e.x,e.y,index));
    if (rateTarget && w>=px(375)) {
        text(gr,name,20,x+pad,y,w-px(252),px(27),{bold:true});
        text(gr,tr("Rating: ")+value(rateTarget,'%title%'),13,x+pad,y+px(24),w-px(252),px(20),{color:color.muted});
        drawReviews(gr,x+w-px(232),y,px(232),heading);
    } else {
        text(gr,name,21,x+pad,y,w-2*pad,heading,{bold:true});
    }
    const controlsH=h>=heading+px(30)?px(30):0;
    const listH=Math.max(0,h-heading-controlsH);
    const shown=Math.floor(listH/row);
    playlistFind.shown=Math.max(1,shown);
    if (followPlayingPending && shown>0) {
        followPlayingPending=false;
        if (playing.IsValid && playing.PlaylistIndex===index) revealPlayingRows(playing.PlaylistItemIndex,shown);
    }
    listOffset = clamp(listOffset, 0, Math.max(0, groupRows.length - shown));
    if (!groupRows.length && listH>0) text(gr, tr("Drop tracks here or open an album."), 17, x + pad, y + heading, w - 2*pad, Math.min(row,listH), {color:color.muted});
    for (let j = 0; j < shown && listOffset + j < groupRows.length; j++) {
        const entry = groupRows[listOffset+j], yy = y + heading + row*j;
        if (entry.index === undefined) {
            const group = entry.group;
            box(gr,x,yy,w,row,0xff29343e);
            text(gr, closedGroups.has(group.key) ? '+' : '\u2212',18,x+pad,yy,px(25),row,{color:color.accent});
            const album = group.album + (group.disc ? tr("  /  Disc ") + group.disc : '');
            text(gr, album,19,x+pad+px(30),yy,w-px(180),px(26),{bold:true,color:color.accent});
            text(gr, group.artist,15,x+pad+px(30),yy+px(23),w-px(170),px(22),{color:color.muted});
            text(gr,group.count+tr(" tracks"),15,x+w-px(101),yy,px(86),row,{align:'right',color:color.muted});
            area('group'+j,x,yy,w,row,() => {
                if (closedGroups.has(group.key)) closedGroups.delete(group.key);
                else closedGroups.add(group.key);
                refreshGroups(); window.Repaint();
            });
            continue;
        }
        const i = entry.index;
        const [number, title, artist, duration, codec] = playlistRows[i];
        const live = playing.IsValid && playing.PlaylistIndex === index && playing.PlaylistItemIndex === i;
        box(gr,x,yy,w,row,live?0xff25444c:trackSelection.has(i)?0xff303c4a:j%2?color.stripe:color.panel);
        const queueNumber=queued.get(i), selected=trackSelection.has(i);
        const record=review(playlist[i]), badgeX=x+pad-px(3), badgeY=yy+px(11);
        if (queueNumber) {
            box(gr,badgeX,badgeY,px(43),px(24),0xff31513e);
            gr.FillGradRect(badgeX+1,badgeY+1,px(43)-2,px(24)-2,15,0xff91c481,0xff4b8053);
            box(gr,badgeX+1,badgeY+1,px(43)-2,px(2),0x38ffffff);
            text(gr,String(queueNumber).padStart(2,'0'),14,badgeX,badgeY,px(43),px(24),
                {align:'center',color:0xff214f36,bold:true});
        } else if (live) {
            box(gr,badgeX,badgeY,px(43),px(24),0xff5d6871);
            gr.FillGradRect(badgeX+1,badgeY+1,px(43)-2,px(24)-2,90,0xffe6edf0,0xff7c8e9b);
            const left=badgeX+px(17), center=badgeY+px(12);
            if (fb.IsPaused) {
                box(gr,left,center-px(6),px(3),px(12),0xff263c49);
                box(gr,left+px(6),center-px(6),px(3),px(12),0xff263c49);
            } else {
                playingBadge={x:badgeX,y:badgeY,w:px(43),h:px(24),lit:Math.sin(Date.now()/210)>0};
                gr.FillPolygon(playingBadge.lit?0xff224760:0xff476e87,0,[left,center-px(6),left,center+px(6),left+px(11),center]);
            }
        } else if (selected) {
            const cx=badgeX+px(20), cy=badgeY+px(12);
            gr.DrawLine(cx-px(7),cy,cx-px(2),cy+px(5),px(2),0xff73cb91);
            gr.DrawLine(cx-px(2),cy+px(5),cx+px(8),cy-px(6),px(2),0xff73cb91);
        } else if (record.vote) {
            drawThumb(gr,badgeX+px(11),badgeY+px(3),px(21),record.vote,true);
        } else {
            text(gr,number,15,badgeX,yy,px(43),row,{align:'center',color:color.muted});
        }
        text(gr,title,18,x+pad+px(47),yy,w*0.57-px(38),px(28),{bold:live,color:selected&&!live?0xff85d298:color.text});
        text(gr,codec,13,x+pad+px(47),yy+px(26),w*0.57-px(38),px(20),{color:color.muted});
        text(gr,artist,16,x+w*0.65,yy,w*0.35-px(68),px(28),{color:color.muted});
        text(gr,duration,16,x+w-px(67),yy,px(51),px(28),{align:'right',color:color.muted});
        drawRowReview(gr,playlist[i],x+w-px(100),yy+px(26),px(84),px(20));
        if (playlistDrop && playlistDrop.kind==='track' && playlistDrop.index===i)
            box(gr,x,yy+(playlistDrop.after?row-px(2):0),w,px(2),color.accent);
        area('track'+i,x,yy,w,row,() => {const ctrl=utils.IsKeyPressed(0x11),shift=utils.IsKeyPressed(0x10);selectPlaylistTrack(index,i,shift?(ctrl?'extend':'range'):ctrl?'toggle':'single');},() => plman.ExecutePlaylistDefaultAction(index,i));
    }
    drawPaneScrollbar(gr,'scrollPlaylist',x,y+heading,fullWidth,listH,groupRows.length,shown,listOffset,v=>{listOffset=v;});
    if (!controlsH) return;
    const controlsY=y+h-controlsH;
    box(gr,x,controlsY,w,px(1),color.line);
    [['\u266b',showNowPlaying],['+',() => setGroups(false)],['\u2212',() => setGroups(true)]].forEach(([name,action],i) =>
        button(gr,'groupAction'+i,name,x+px(14+i*32),controlsY,px(30),controlsH,action,false));
    drawPlaylistFind(gr,x+px(113),controlsY+px(3),w-px(122),controlsH-px(5));
}
function drawWoodControls(gr,y,h) {
    const center=Math.round(width/2), triangle=libraryFolded?[center-px(6),y+px(8),center+px(6),y+px(8),center,y+px(15)]:
        [center-px(6),y+px(15),center+px(6),y+px(15),center,y+px(8)];
    gr.FillPolygon(hover==='foldLibrary'?0xfff0d7b6:0xffbb9576,0,triangle);
    area('foldLibrary',center-px(25),y,px(50),h,toggleLibraryFold);
}
function drawCover(gr,x,y,w,h) {
    const images=availableArtwork();
    if (!details || !images.length) {
        text(gr,details?tr("No cover art"):tr("Select an album or play a track."),
            18,x+px(18),y,w-px(36),h,{align:'center',color:color.muted});
        return;
    }
    const index=Math.max(0,images.findIndex(([id])=>id===artworkChoice));
    const [id,label]=images[index], image=artworkImages.get(id);
    const pad=px(16), footer=px(30), imageHeight=h-footer;
    const scale=Math.min((w-2*pad)/image.Width,(imageHeight-2*pad)/image.Height);
    if (scale<=0) return;
    const iw=Math.round(image.Width*scale), ih=Math.round(image.Height*scale);
    gr.DrawImage(image,x+Math.round((w-iw)/2),y+Math.round((imageHeight-ih)/2),iw,ih,0,0,image.Width,image.Height);
    const footerY=y+imageHeight;
    const caption=images.length>1 ? tr(label)+'  '+(index+1)+' / '+images.length : tr(label);
    text(gr,caption,14,x+px(44),footerY,w-px(88),footer,{align:'center',color:color.muted});
    if (images.length>1) {
        button(gr,'artworkPrevious','\u2039',x+pad,footerY,px(28),footer,()=>cycleArtwork(-1),false);
        button(gr,'artworkNext','\u203a',x+w-pad-px(28),footerY,px(28),footer,()=>cycleArtwork(1),false);
    }
}
function wrapLyrics(gr,content,usableWidth,lyricFont) {
    const lines=[];
    content.split(/\r?\n/).forEach(raw => {
        const verse=raw.replace(/^(?:\[\d+:\d+(?:[.:]\d+)?\])+/, '').trimEnd();
        if (!verse) { lines.push(''); return; }
        const wrapped=gr.EstimateLineWrap(verse,lyricFont,usableWidth);
        for (let i=0;i<wrapped.length;i+=2) {
            const line=wrapped[i];
            if (wrapped[i+1]<=usableWidth) { lines.push(line); continue; }
            let part='';
            for (const character of line) {
                if (part && gr.CalcTextWidth(part+character,lyricFont)>usableWidth) {
                    lines.push(part); part='';
                }
                part+=character;
            }
            if (part) lines.push(part);
        }
    });
    return lines;
}
const downloadedLyrics = new Map();

function downloadLyrics(handle, key, artist, title) {
    downloadedLyrics.set(key,{status:'Searching for lyrics...'});
    window.Repaint();
    const album=value(handle,'[%album%]'), duration=Math.round(handle.Length);
    let query='artist_name='+encodeURIComponent(artist)+'&track_name='+encodeURIComponent(title);
    if (album) query+='&album_name='+encodeURIComponent(album);
    if (duration>0 && duration<=3600) query+='&duration='+duration;
    brainzJSON('GET','https://lrclib.net/api/get?'+query,null,(data,status) => {
        const lyrics=data && (data.plainLyrics || (data.syncedLyrics || '').replace(/^(?:\[\d+:\d+(?:\.\d+)?\])+/gm,'').trim());
        const message=status===404?'No matching lyrics found.':
            data && data.instrumental?'Instrumental track.':'Lyrics service unavailable. Try again.';
        downloadedLyrics.set(key,lyrics?{lyrics}:{status:message});
        lyricsLayout=null;
        window.Repaint();
    });
}

function readSavedLyrics(handle) {
    const name=value(handle,'[%artist% - %title%]');
    if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name)) return '';
    for (const ext of ['.lrc','.txt']) {
        const path=fb.ProfilePath+'lyrics\\'+name+ext;
        try {
            if (utils.IsFile(path)) return utils.ReadTextFile(path).replace(/^(?:\[\d+:\d+(?:\.\d+)?\])+/gm,'').trim();
        } catch (error) {}
    }
    return '';
}

function drawLyrics(gr,x,y,w,h) {
    const pad=px(18), row=px(29);
    const usableWidth=w-2*pad-px(12);
    if (usableWidth<px(28) || h<row) return;
    if (!details) {
        text(gr,tr('Select a track.'),18,x+pad,y,usableWidth,row);
        return;
    }
    const handle=details, trackKey=handleKey(handle);
    const lyricFont=font(18,false);
    const key=trackKey+':'+usableWidth+':'+px(18);
    if (!lyricsLayout || lyricsLayout.key!==key) {
        const stored=value(handle,'[$if3(%synced lyrics%,%syncedlyrics%,%lyrics%,%unsynced lyrics%,%unsyncedlyrics%)]');
        const result=downloadedLyrics.get(trackKey);
        const lyrics=stored || readSavedLyrics(handle) || (result && result.lyrics);
        lyricsLayout={key,lines:lyrics?wrapLyrics(gr,lyrics,usableWidth,lyricFont):[]};
    }
    if (!lyricsLayout.lines.length) {
        const artist=value(handle,'[%artist%]'), title=value(handle,'[%title%]');
        const result=downloadedLyrics.get(trackKey);
        const status=result ? result.status : artist && title ? '' : 'Artist and title tags are required.';
        if (status) text(gr,tr(status),16,x+pad,y,usableWidth,row);
        let buttonY=y+row;
        if (artist && title && status!=='Searching for lyrics...' && h>=row*2) {
            button(gr,'downloadLyrics',tr('Download lyrics'),x+pad,buttonY,usableWidth,row,
                () => downloadLyrics(handle,trackKey,artist,title));
            buttonY+=row;
        }
        if (buttonY+row<=y+h) button(gr,'openLyricsSearch',tr('Search manually with OpenLyrics'),x+pad,buttonY,usableWidth,row,() => {
            if (!fb.RunContextCommandWithMetadb('OpenLyrics/Search for lyrics (manually)',handle,8))
                fb.ShowPopupMessage(tr('OpenLyrics search is unavailable.'),'HiFoo');
        });
        return;
    }
    const shown=Math.floor(h/row);
    const lines=lyricsLayout.lines;
    lyricsOffset=clamp(lyricsOffset,0,Math.max(0,lines.length-shown));
    lines.slice(lyricsOffset,lyricsOffset+shown).forEach((line,i) => {
        text(gr,line,18,x+pad,y+i*row,usableWidth,row,{ellipsis:false});
    });
    drawPaneScrollbar(gr,'scrollLyrics',x,y,w,h,lines.length,shown,lyricsOffset,v=>{lyricsOffset=v;});
}
function on_paint(gr) {
    if (playlistPopupTrace) {
        const started=Date.now();
        try { renderPanel(gr); } finally {
            playlistPopupTrace.paints++;
            playlistPopupTrace.longestPaint=Math.max(playlistPopupTrace.longestPaint,Date.now()-started);
        }
        return;
    }
    if(!spectrumTimer||playbackPerf.paints>=60){renderPanel(gr);return;}
    const started=Date.now();
    try {renderPanel(gr);} finally {
        const elapsed=Date.now()-started;playbackPerf.paints++;playbackPerf.paintTotal+=elapsed;playbackPerf.paintMax=Math.max(playbackPerf.paintMax,elapsed);reportPlaybackPerf();
    }
}
function renderPanel(gr) {
    playingBadge=null;
    vuMeterBounds=null;
    visualPlotBounds=null;
    areas = [];
    box(gr, 0, 0, width, height, color.bg);
    if (miniPlayer) { placeNativeMeters(null,null); updateMilkRect(null); drawMini(gr); return; }
    if (width < 300 || (!libraryFolded && height < 220)) {placeNativeMeters(null,null); updateMilkRect(null); return;}
    let head=drawTop(gr);
    if (equalizerExpanded && !libraryFolded) head+=drawEqualizerPanel(gr,head);
    const gap=px(12);
    const leftW = Math.round((width - gap * 3) * (width / height > 2.5 ? 0.54 : 0.55));
    const foot=px(woodHeight);
    if (woodTexture) gr.DrawImage(woodTexture, 0, height - foot, width, foot, 18, 3, 715, 18);
    drawWoodControls(gr,height-foot,foot);
    area('resizeWindow',width-px(32),height-foot,px(32),foot,() => {});
    for (let n=0;n<3;n++) gr.DrawLine(width-px(3+n*5),height-px(2),width-px(2),height-px(3+n*5),1,0xffaf7b61);
    if (libraryFolded) { trackPane=null; rightPane=null; return; }
    const bodyH = Math.max(0, height - head - 2 * gap - foot);
    trackPane = {x: gap, y: head + gap, w: leftW, h: bodyH};
    rightPane = {x: leftW + 2 * gap, y: head + gap, w: width - leftW - 3 * gap, h: bodyH};
    drawPlaylist(gr, trackPane);
    const {x, y, w, h} = rightPane, tabH = px(43), activeH=px(24);
    box(gr, x, y, w, h, color.panel);
    const active=plman.ActivePlaylist;
    if (active>=0) text(gr,tr('Active Playlist')+'  /  '+playlistLabel(active),
        13,x+px(8),y,w-px(16),activeH,{align:'right',color:color.accent});
    const tabsY=y+activeH;
    tabs.forEach((name, i) => {
        const factors = [1.05,0.83,0.72,1,1.32,0.96,0.75];
        const total = factors.reduce((sum,n) => sum+n,0);
        const start = factors.slice(0,i).reduce((sum,n) => sum+n,0);
        const tx = x+Math.round(w*start/total);
        const tabW = x+Math.round(w*(start+factors[i])/total)-tx;
        if (rightTab===i || hover==='tab'+i) box(gr,tx,tabsY,tabW,tabH,rightTab===i?0xff2b4651:0xff313c47);
        text(gr,name,14,tx+px(2),tabsY,tabW-px(4),tabH,{align:'center',bold:rightTab===i});
        area('tab'+i,tx,tabsY,tabW,tabH,() => chooseTab(i));
    });
    const contentY = tabsY + tabH + px(8), contentH = h - activeH - tabH - px(12);
    if (rightTab === LIBRARY) drawLibrary(gr,x,contentY,w,contentH);
    if (rightTab === COVER) drawCover(gr,x,contentY,w,contentH);
    if (rightTab === LYRICS) drawLyrics(gr,x,contentY,w,contentH);
    if (rightTab === PLAYLISTS) drawPlaylistPicker(gr,x,contentY,w,contentH);
    if (rightTab === QUEUE) drawQueue(gr,x,contentY,w,contentH);
    if (rightTab === TRACK_INFO) drawTrackInfo(gr,x,contentY,w,contentH);
    if (rightTab === BIOGRAPHY) drawBiography(gr,x,contentY,w,contentH);
}
function isReliefButton(id) {
    return /^(?:equalizer|visualSelector\d|point[AB]|previous|play|stop|next|mute|compact|eqProfiles|eqReset|eqEnabled)$/.test(id);
}
function on_mouse_lbtn_down(x, y) {
    if (playlistPopupOpen) {
        if (playlistPopupTrace) playlistPopupTrace.leftDown++;
        return;
    }
    if (areas.some(a => a.id === 'resizeWindow' && contains(a,x,y))) { nativeAction('resize'); return; }
    if (areas.some(a => a.id === 'dragWindow' && contains(a,x,y))) { nativeAction('drag'); return; }
    const hit=areas.find(a => contains(a,x,y));
    if (playlistFind.active && (!hit || !hit.id.startsWith('playlistFind'))) {
        playlistFind.active=false;
        window.Repaint();
    }
    if (hit && hit.id.startsWith('scroll')) { hit.click({x,y}); return; }
    if (hit && isReliefButton(hit.id)) {
        pressedButton=hover=hit.id;
        window.Repaint();
        return;
    }
    if (hit && /^eqBand\d+$/.test(hit.id)) { eqDrag=hit; hit.click({x,y}); return; }
    const source=hit && /^(track|playlistRow)(\d+)$/.exec(hit.id);
    playlistDrag=source ? {kind:source[1],item:Number(source[2]),playlist:plman.ActivePlaylist,x,y,moved:false} : null;
    playlistDrop=null;
    if (miniPlayer || !isVolumeKnob(x, y)) return;
    draggingVolume = true;
    adjustVolume(x, y);
}
function on_mouse_move(x, y) {
    if (playlistPopupOpen) return;
    if (scrollDrag) { scrollDrag.move(y); return; }
    if (eqDrag) eqDrag.click({x,y});
    if (draggingVolume) adjustVolume(x, y);
    lastMouseRight = contains(rightPane, x, y);
    const hit = areas.find(a => contains(a, x, y));
    if (playlistDrag && (playlistDrag.moved || Math.hypot(x-playlistDrag.x,y-playlistDrag.y)>px(5))) {
        playlistDrag.moved=true;
        playlistDrop=playlistDropAt(hit,y);
        window.Repaint();
    }
    const next = hit ? hit.id : '';
    const resizeCursor=libraryFolded && useNativeMeters && fb.Window ? 32644 : 32642;
    window.SetCursor(next==='resizeWindow' ? resizeCursor : next.startsWith('trackInfoLink') ? 32649 : 32512);
    if (hover !== next) {
        hover = next;
        const groupTip=['Now playing','Expand all groups','Collapse all groups'];
        const tip=next.startsWith('milkControl') ? milkTooltip(next) : next.startsWith('visualSelector') ? visualNames[Number(next.slice(-1))] :
            next==='visualPlot' && !stereoFrame && visualMode<2 ? tr('Bass to treble · combined channels') :
            next==='playbackClock' ? tr(playbackClockModes[playbackClockMode])+' / '+tr('Right-click for choices') :
            next==='equalizer' ? tr('Equalizer') :
            next==='mute' ? tr('Mute') :
            next==='pointA' ? tr('Loop start') :
            next==='pointB' ? tr('Loop end') :
            next==='eqProfiles' ? tr('Equalizer presets') :
            next==='eqReset' ? tr('Reset all bands') :
            next==='eqEnabled' ? tr(eqData && eqData.enabled?'Disable equalizer':'Enable equalizer') :
            next==='ac3CarrierInfo' ? tr('Encoded AC3 layout. foobar2000 reports PCM playback.') :
            next==='foldLibrary' ? tr(libraryFolded?'Expand library':'Collapse library') :
            next.startsWith('groupAction') ? tr(groupTip[Number(next.slice(-1))]) : '';
        if (tip && !controlTooltip) controlTooltip=window.CreateTooltip();
        if (controlTooltip) controlTooltip.Text=tip;
        window.Repaint();
    }
}
function clearPanelMouseState() {
    scrollDrag=null;
    pressedButton='';
    eqDrag=null;
    draggingVolume=false;
    playlistDrag=null;
    playlistDrop=null;
    hover='';
    if (controlTooltip) controlTooltip.Text='';
}
function on_mouse_leave() {
    if (playlistPopupOpen) return;
    clearPanelMouseState();
    window.Repaint();
}
function on_mouse_lbtn_up(x, y) {
    if (playlistPopupOpen) {
        if (playlistPopupTrace) playlistPopupTrace.leftUp++;
        dismissPlaylistPopupOutside(x,y);
        return;
    }
    if (scrollDrag) { scrollDrag.move(y); scrollDrag=null; window.Repaint(); return; }
    if (pressedButton) {
        const hit=areas.find(a=>contains(a,x,y));
        const clicked=hit && hit.id===pressedButton;
        pressedButton='';
        window.Repaint();
        if (clicked) {
            searching=false;
            hit.click({x,y});
        }
        return;
    }
    if (eqDrag) { eqDrag=null; return; }
    if (draggingVolume) { draggingVolume=false; return; }
    const drag=playlistDrag;
    playlistDrag=null;
    playlistDrop=null;
    if (drag && drag.moved) {
        finishPlaylistDrag(drag,areas.find(a=>contains(a,x,y)),y);
        window.Repaint();
        return;
    }
    const hit = areas.find(a => contains(a, x, y));
    if (hit && isReliefButton(hit.id)) return;
    if (hit && hit.id !== 'search') searching = false;
    if (hit) hit.click({x, y});
}
let playlistPopupOpen = false;
let playlistPopupTrace = null;
let playlistPopupNumber = 0;
const playlistPopupFlags = 0x0002 | 0x4000; // TPM_RIGHTBUTTON (both buttons), TPM_NOANIMATION
function dismissPlaylistPopupOutside(x,y) {
    if (useNativeMeters) {
        requestNativeWindowAction(2,x,y);
        return;
    }
    if (!shell) shell=new ActiveXObject('WScript.Shell');
    shell.Run('"'+spectrumPath+'HiFooBridge.exe" dismiss-popup-outside '+window.ID+' '+Math.round(x)+' '+Math.round(y),0,false);
}
function trackPlaylistPopup(menu,x,y,kind) {
    if (playlistPopupOpen) return 0;
    clearPanelMouseState();
    const trace={number:++playlistPopupNumber,paints:0,longestPaint:0,leftDown:0,leftUp:0,leftDouble:0,rightUp:0};
    const started=Date.now();
    let command;
    playlistPopupOpen=true;
    playlistPopupTrace=trace;
    try {
        command=menu.TrackPopupMenu(x,y,playlistPopupFlags);
        return command;
    } finally {
        playlistPopupTrace=null;
        playlistPopupOpen=false;
        console.log('HiFoo menu #'+trace.number+' '+kind+
            ' result='+command+' open_ms='+(Date.now()-started)+
            ' paints='+trace.paints+' max_paint_ms='+trace.longestPaint+
            ' panel_left='+trace.leftDown+'/'+trace.leftUp+'/'+trace.leftDouble+
            ' panel_right_up='+trace.rightUp);
    }
}
function on_focus(isFocused) {
    if (isFocused && !playlistPopupOpen) plman.SetActivePlaylistContext();
}
function on_mouse_rbtn_up(x,y) {
    if (playlistPopupOpen) {
        if (playlistPopupTrace) playlistPopupTrace.rightUp++;
        dismissPlaylistPopupOutside(x,y);
        return true;
    }
    const hit=areas.find(a => contains(a,x,y));
    if ((hit && (hit.id==='visualPlot' || hit.id.startsWith('visualSelector'))) ||
        (useNativeMeters && vuMeterBounds && contains(vuMeterBounds,x,y))) {
        chooseVisual({x,y});
        return true;
    }
    if (hit && hit.id==='playbackClock') { choosePlaybackClock({x,y}); return true; }
    if (hit && hit.id==='currentPlaylistMenu') {
        showPlaylistMenu(x,y,plman.ActivePlaylist);
        return true;
    }
    const track=areas.find(a => /^track\d+$/.test(a.id) && contains(a,x,y));
    if (track) {
        showTrackMenu(x,y,Number(track.id.slice(5)));
    } else if (rightTab===PLAYLISTS && contains(rightPane,x,y)) {
        const row=areas.find(a => /^playlistRow\d+$/.test(a.id) && contains(a,x,y));
        if (row) showPlaylistMenu(x,y,Number(row.id.slice(11)));
    } else if (rightTab===LIBRARY && contains(rightPane,x,y)) showLibraryMenu({x,y},hit && hit.libraryNode);
    return true;
}
function on_mouse_lbtn_dblclk(x, y) {
    if (playlistPopupOpen) {
        if (playlistPopupTrace) playlistPopupTrace.leftDouble++;
        return;
    }
    const hit = areas.find(a => contains(a, x, y));
    if (hit && hit.doubleClick) hit.doubleClick();
}
function on_mouse_wheel(step) {
    if (hover==='visualPlot' || hover.startsWith('visualSelector')) {
        if (step) cycleVisual(-Math.sign(step));
        return;
    }
    if (hover === 'volume' || hover === 'mute') {
        fb.Volume = clamp(Math.max(-60, fb.Volume) + step * 2, -60, 0);
    } else if (lastMouseRight) {
        if (rightTab===COVER) cycleArtwork(-step);
        else if (rightTab===LYRICS) lyricsOffset-=step*3;
        else if (rightTab===LIBRARY) albumOffset-=step*3;
        else if (rightTab!==COVER) panelOffset-=step*3;
    } else {
        listOffset -= step * 3;
    }
    window.Repaint();
}
function on_char(code) {
    if (playlistFind.active) {
        if (code>=32) editPlaylistFind(String.fromCharCode(code));
        return;
    }
    if (playlistEdit && rightTab===PLAYLISTS) {
        if (code>=32) {
            playlistEdit.text=(playlistEdit.replace?'':playlistEdit.text)+String.fromCharCode(code);
            playlistEdit.replace=false;
            window.Repaint();
        }
        return;
    }
    if (searching && code >= 32) { filter += String.fromCharCode(code); applyFilter(); }
}
function on_key_down(key) {
    const ctrl=utils.IsKeyPressed(0x11);
    if (ctrl && key===70 && trackPane) { focusPlaylistFind();return; }
    if (playlistFind.active) {
        const state=playlistFind;
        if (key===13 || key===40 || key===38) findInPlaylist(key===38 || utils.IsKeyPressed(0x10)?-1:1);
        else if (key===8 || key===46) editPlaylistFind('',key===8?-1:1);
        else if (key===27) { state.active=false;window.Repaint(); }
        else if (ctrl && key===65) { state.replace=true;window.Repaint(); }
        else if (ctrl && key===86) {
            try {
                const clipboard=new ActiveXObject('htmlfile').parentWindow.clipboardData.getData('Text');
                if (clipboard) editPlaylistFind(clipboard.replace(/[\r\n]+/g,' '));
            } catch (error) {}
        } else if ([35,36,37,39].includes(key)) {
            state.replace=false;
            state.caret=key===35?state.text.length:key===36?0:clamp(state.caret+(key===37?-1:1),0,state.text.length);
            window.Repaint();
        }
        return;
    }
    if (playlistEdit && rightTab===PLAYLISTS) {
        if (key===8) {
            playlistEdit.text=playlistEdit.replace?'':playlistEdit.text.slice(0,-1);
            playlistEdit.replace=false;
        } else if (key===13 || key===27) {
            const {index,text}=playlistEdit;
            cancelPlaylistEdit();
            if (key===13 && text.trim() && index<plman.PlaylistCount && !isLibraryPlaylist(index))
                plman.RenamePlaylist(index,text.trim());
        }
        window.Repaint();
        return;
    }
    if (searching && key === 8) { filter = filter.slice(0, -1); applyFilter(); return; }
    if (searching && key === 27) { filter = ''; searching = false; applyFilter(); return; }
    if (!searching && !lastMouseRight && key===65 && utils.IsKeyPressed(0x11) && playlist && plman.ActivePlaylist>=0) {
        trackSelection=new Set(Array.from({length:playlist.Count},(_,i)=>i));syncTrackSelection(plman.ActivePlaylist);window.Repaint();return;
    }
    if (!searching && !lastMouseRight && key===46) {removeCurrentTrack();return;}
    if (!searching && key === 32) fb.PlayOrPause();
}
function externalDropTarget(x,y) {
    if(rightTab===PLAYLISTS && contains(rightPane,x,y)) {
        const row=areas.find(a=>/^playlistRow\d+$/.test(a.id)&&contains(a,x,y));
        if(row){const index=Number(row.id.slice(11));return canAddToPlaylist(index)?index:-2;}
    }
    if(!contains(trackPane,x,y))return -2;
    const index=plman.ActivePlaylist;
    return index<0?-1:canAddToPlaylist(index)?index:-2;
}
function on_drag_enter(action,x,y){on_drag_over(action,x,y);}
function on_drag_over(action,x,y){action.Effect=externalDropTarget(x,y)>=-1?1:0;}
function on_drag_drop(action, x, y) {
    let index=externalDropTarget(x,y);
    if(index===-2){action.Effect=0;return;}
    if(index===-1)index=plman.ActivePlaylist=plman.CreatePlaylist(0,tr('Playlist'));
    action.Playlist=index;
    action.Base = plman.PlaylistItemCount(action.Playlist);
    action.ToSelect = true;
    action.Effect = 1;
}
function on_playlists_changed() { playbackClockRange=null; window.Repaint(); }
function on_playlist_switch() { followPlayingPending=true; picked=null; resetTrackSelection(); listOffset=0; loadPlaylist(); }
function on_playback_queue_changed() { window.Repaint(); }
function on_playback_order_changed() { window.Repaint(); }
function on_metadb_changed() { playbackClockRange=null; lyricsLayout=null; trackInfoLayout=null; historicalReviews.clear(); cueAudioCache.clear(); cueSizeCache.clear(); window.Repaint(); }
function playlistItemsChanged(index) {
    playbackClockRange=null;
    if(index===plman.ActivePlaylist){if(!movingTrackSelection){resetTrackSelection();loadPlaylist();}}else window.Repaint();
}
function on_playlist_items_added(index) {playlistItemsChanged(index);}
function on_playlist_items_removed(index) {playlistItemsChanged(index);}
function on_playlist_items_reordered(index) {playlistItemsChanged(index);}
function on_item_focus_change() { window.Repaint(); }
let libraryTimer = 0;
function refreshLibrary() {
    if (libraryTimer) clearTimeout(libraryTimer);
    libraryTimer = setTimeout(() => { libraryTimer = 0; loadLibrary(); }, 500);
}
function on_library_items_added() { refreshLibrary(); }
function on_library_items_removed() { refreshLibrary(); }
function on_library_items_changed() { refreshLibrary(); }
function on_playback_new_track(handle) { followPlayingPending=true; clearLoop(); layoutSpectrum(); startSpectrum(); if (preferPlaying || !picked) updateDetails(handle); rebuildLibraryTree(); }
function on_playback_stop() { clearLoop(); stopSpectrum(); rebuildLibraryTree(); window.Repaint(); }
function on_playback_pause(paused) { if (paused) stopSpectrum(); else {layoutSpectrum();startSpectrum();} window.Repaint(); }
function on_playback_dynamic_info() { window.Repaint(); }
function on_playback_dynamic_info_track() { window.Repaint(); }
function on_playback_time() { window.Repaint(); }
function on_playback_seek() { window.Repaint(); }
function on_volume_change() { window.Repaint(); }
include(spectrumPath+'hifoo-controls.js');
include(spectrumPath+'hifoo-milkdrop.js');
include(spectrumPath+'library-tree.js');
include(spectrumPath+'brainz.js');
plman.SetActivePlaylistContext();
let startupStage=Date.now();releaseLegacyLibraryLock();startupTiming('Legacy Library lock migration',startupStage);
startupStage=Date.now();loadPlaylist();startupTiming('Initial playlist ('+(playlist?playlist.Count:0)+')',startupStage);
startupTiming('Initial script and playlist setup',startupStarted);reportStartup();
refreshLibrary();
on_size();
watchLoop();
if (!useNativeMeters) setTimeout(() => nativeAction('frame'),100);
if (libraryFolded) [350,800,1250].forEach(delay=>setTimeout(()=>{
    if (libraryFolded && !miniPlayer && Math.abs(height-foldedPanelHeight())>2) nativeAction('fold',foldedPanelHeight());
},delay));
if (fb.IsPlaying && !fb.IsPaused) startSpectrum();


