let trackInfoLayout = null;
let panelOffset = 0, groupRows = [], closedGroups = new Set(), selectedTrack = -1;
let loopA = null, loopB = null, loopTimer = 0, miniPlayer = false;
let shell = null;
const reviews = (() => {
    try { return JSON.parse(window.GetProperty('HiFoo: Notes locales', '{}')); }
    catch (error) { return {}; }
})();
const historicalReviews = new Map();
const biographyCache = new Map();

let foldedWindow=null, miniWindow=null;
function jsplitterWindowAction(action,size) {
    const host=fb.Window;
    if (!host || typeof host.MoveStart!=='function') return false;
    const bounds=()=>({x:host.X,y:host.Y,w:host.Width,h:host.Height,maximized:host.IsMaximized});
    const restore=b=>{
        if (b.maximized) host.Maximize();
        else host.Move(b.x,b.y,b.w,b.h);
    };
    switch(action) {
    case 'minimize': host.Minimize(); break;
    case 'close': host.Close(); break;
    case 'maximize': if (host.IsMaximized) host.Restore(); else host.Maximize(); break;
    case 'drag': host.MoveStart(); break;
    case 'resize': requestNativeWindowAction(1, Number(libraryFolded)); break;
    case 'fold': {
        foldedWindow=foldedWindow||bounds();
        if (host.IsMaximized) host.Restore();
        host.Move(host.X,host.Y,host.Width,size+Math.max(0,host.Height-window.Height));
        break;
    }
    case 'unfold':
        if (foldedWindow && foldedWindow.maximized) host.Maximize();
        else host.Move(host.X,host.Y,host.Width,size||((foldedWindow||bounds()).h));
        foldedWindow=null;
        break;
    case 'mini': {
        miniWindow=bounds();
        if (host.IsMaximized) host.Restore();
        const dpi=window.DPI/96;
        host.Move(host.X,host.Y,Math.round(340*dpi),Math.round(360*dpi));
        break;
    }
    case 'restore':
        if (miniWindow) restore(miniWindow);
        miniWindow=null;
        break;
    default: return false;
    }
    return true;
}

function nativeAction(action, size=0) {
    if (useNativeMeters && jsplitterWindowAction(action,size)) return;
    if (!shell) shell = new ActiveXObject('WScript.Shell');
    let executable='HiFooBridge.exe';
    if (action==='frame') executable='HiFooBridge-Frame.exe';
    if (action==='fold'||action==='unfold') executable='HiFooBridge-Layout.exe';
    shell.Run('"'+spectrumPath+executable+'" '+action+' '+window.ID+(size?' '+size:''),0,false);
}
let foldedMiniUnit=null;

function setMini() {
    miniPlayer = !miniPlayer;
    if (libraryFolded) {
        if (miniPlayer) foldedMiniUnit=unit;
        else if (foldedMiniUnit!==null) {
            unit=foldedMiniUnit;
            foldedMiniUnit=null;
        }
    }
    if (miniPlayer && !details) updateDetails(fb.GetNowPlaying() || picked || (playlist && playlist.Count ? playlist[0] : null));
    layoutVisuals();
    nativeAction(miniPlayer ? 'mini' : 'restore');
    window.Repaint();
}
function handleKey(handle) {
    return handle ? handle.RawPath + '|' + handle.SubSong : '';
}
function reviewedTrack() {
    return picked || fb.GetNowPlaying() || details;
}
function review(handle) {
    const key = handleKey(handle);
    if (!key) return {stars:0, vote:0};
    if (reviews[key]) return reviews[key];
    if (!historicalReviews.has(key)) {
        const stars = clamp(Number(value(handle,'[$if2(%rating%,%rating from file%)]')) || 0,0,5);
        const skipped = Number(value(handle,'[%skip%]')) > 0;
        historicalReviews.set(key,{stars, vote: skipped ? -1 : value(handle,'[%mood%]') ? 1 : 0});
    }
    return historicalReviews.get(key);
}
function writeReview(field, requested) {
    const handle = reviewedTrack(), key = handleKey(handle);
    if (!key) return;
    const record = Object.assign({}, review(handle));
    record[field] = record[field] === requested ? 0 : requested;
    reviews[key] = record;
    window.SetProperty('HiFoo: Notes locales', JSON.stringify(reviews));
    trackInfoLayout=null;
    if (libraryPreset) { refreshLibraryMatches(); applyFilter(); }
    window.Repaint();
}
function refreshGroups() {
    groupRows = [];
    let last = null;
    playlistRows.forEach((row, i) => {
        const [, , artist, , , album, disc, albumArtist] = row;
        const key = [albumArtist || artist, album, disc].join('\x1f');
        if (!last || key !== last.key) {
            last = {key, album: album || tr("Tracks without an album"), artist: albumArtist || artist, disc, count:0};
            groupRows.push({group: last});
        }
        last.count++;
        if (!closedGroups.has(key)) groupRows.push({index:i, group:last});
    });
}
function setGroups(collapse) {
    closedGroups = collapse ? new Set(groupRows.map(row => row.group.key)) : new Set();
    listOffset = 0;
    refreshGroups();
    window.Repaint();
}
let followPlayingPending=true;
function revealPlayingRows(index,shown) {
    if (index<0 || index>=playlistRows.length) return;
    for (let i=index;i<=index+1 && i<playlistRows.length;i++) {
        const [, , artist, , , album, disc, albumArtist]=playlistRows[i];
        if (closedGroups.delete([albumArtist||artist,album,disc].join('\x1f'))) refreshGroups();
    }
    const current=groupRows.findIndex(row=>row.index===index);
    if (current<0) return;
    const next=groupRows.findIndex(row=>row.index===index+1);
    const last=next>=current && next-current<shown?next:current;
    listOffset=clamp(listOffset,Math.max(0,last-shown+1),current);
}
function showNowPlaying() {
    const location = plman.GetPlayingItemLocation();
    if (!location.IsValid) return;
    plman.ActivePlaylist = location.PlaylistIndex;
    selectedTrack = location.PlaylistItemIndex;
    loadPlaylist();
    const row = groupRows.find(r => r.index === selectedTrack);
    if (!row) {
        setGroups(false);
    }
    const position = groupRows.findIndex(r => r.index === selectedTrack);
    listOffset = Math.max(0, position - 2);
    selectPlaylistTrack(location.PlaylistIndex,selectedTrack);
    window.Repaint();
}
let trackSelection=new Set(), selectionAnchor=-1, movingTrackSelection=false;
function resetTrackSelection() {trackSelection.clear();selectionAnchor=-1;selectedTrack=-1;}
function selectPlaylistTrack(index,item,mode='single',refreshDetails=true) {
    if(index<0||!playlist||item<0||item>=playlist.Count)return false;
    if(mode==='preserve'&&trackSelection.has(item)) {
        // Right-clicking or dragging a selected row keeps the entire selection.
    } else if((mode==='range'||mode==='extend')&&selectionAnchor>=0) {
        if(mode==='range')trackSelection.clear();
        for(let i=Math.min(selectionAnchor,item);i<=Math.max(selectionAnchor,item);i++)trackSelection.add(i);
    } else if(mode==='toggle') {
        if(trackSelection.has(item))trackSelection.delete(item);else trackSelection.add(item);
        selectionAnchor=item;
    } else {trackSelection=new Set([item]);selectionAnchor=item;}
    selectedTrack=item;
    syncTrackSelection(index);
    plman.SetPlaylistFocusItem(index,item);
    picked=playlist[item];
    if (refreshDetails) updateDetails(picked);
    return true;
}
function syncTrackSelection(index) {
    plman.ClearPlaylistSelection(index);
    if(trackSelection.size)plman.SetPlaylistSelection(index,Array.from(trackSelection),true);
}
function selectedTrackIndexes(item) {
    return trackSelection.has(item)?Array.from(trackSelection).sort((a,b)=>a-b):[item];
}
function showTrackMenu(x,y,item) {
    const index=plman.ActivePlaylist;
    if (!selectPlaylistTrack(index,item,'preserve',false)) return;
    const clickedTrack=picked;
    const menu=window.CreatePopupMenu();
    const sort=window.CreatePopupMenu();
    const available=!plman.IsAutoPlaylist(index);
    const orders=[[tr('Artist / year / album'),libraryArtistSort],[tr('Track title'),'%title%'],[tr('By path'),'%path%']];
    orders.forEach(([label],i)=>sort.AppendMenuItem(available?0:1,10+i,label));
    sort.AppendTo(menu,0,tr('Sort playlist'));
    menu.AppendMenuItem(0,5,tr('Refresh list'));
    const edit=window.CreatePopupMenu();
    const queue=plman.FindPlaybackQueueItemIndex(clickedTrack,index,item);
    if (queue>=0) edit.AppendMenuItem(0,3,tr("Remove from playback queue"));
    edit.AppendMenuItem(0,4,tr("Track info"));
    const search=window.CreatePopupMenu();
    const searchFields=[['Artist','artist','[%artist%]'],['Album','album','[%album%]'],
        ['Title','[%title%]'],['Genre','genre','[%genre%]'],['Date','date','[%date%]']];
    searchFields.forEach(([label,,expression],i)=>search.AppendMenuItem(value(picked,expression)?0:1,20+i,tr(label)));
    search.AppendTo(edit,0,tr('Search for the same'));
    const canRemove=available && !isLibraryPlaylist(index) && !(plman.GetPlaylistLockedActions(index) || []).includes('RemoveItems');
    if (canRemove) edit.AppendMenuItem(0,6,(trackSelection.size>1?tr('Remove selected tracks'):tr('Remove track from playlist'))+'\tDel');
    const addMenu=window.CreatePopupMenu(), destinations=[];
    addMenu.AppendMenuItem(0,7,tr('New playlist from selection'));
    for(let i=0;i<plman.PlaylistCount;i++) if(i!==index && canAddToPlaylist(i)) {
        destinations.push(i);addMenu.AppendMenuItem(0,10000+destinations.length-1,playlistLabel(i));
    }
    addMenu.AppendTo(edit,0,tr('Add to playlist'));
    edit.AppendTo(menu,0,tr('Edit'));
    menu.AppendMenuSeparator();
    const context=fb.CreateContextMenuManager();
    const base=Math.max(20000,10000+destinations.length);
    // Use the active playlist context so native commands can locate the selected rows.
    context.InitContextPlaylist();
    context.BuildMenu(menu,base);
    const id=trackPlaylistPopup(menu,x,y,'track');
    if (id>=base) {
        // Dispatch the native command while its playlist context is still current.
        const executed=context.ExecuteByID(id-base);
        console.log('HiFoo menu #'+playlistPopupNumber+' native_result='+executed+' native_id='+(id-base));
        return;
    }
    if (index!==plman.ActivePlaylist || !playlist || !playlist[item] ||
        handleKey(playlist[item])!==handleKey(clickedTrack)) {
        if (id>0) console.log('HiFoo menu #'+playlistPopupNumber+' selection changed before dispatch');
        return;
    }
    if (picked===clickedTrack && (!details || handleKey(details)!==handleKey(clickedTrack))) updateDetails(clickedTrack);
    if (id===3) { plman.RemoveItemFromPlaybackQueue(queue); window.Repaint(); }
    else if (id===4) chooseTab(TRACK_INFO);
    else if (id===5) loadPlaylist();
    else if (id===6 && canRemove) removeCurrentTrack(index);
    else if (id===7) {
        const target=plman.CreatePlaylist(plman.PlaylistCount,tr('New Playlist'));
        copyTrackToPlaylist(index,item,target);chooseTab(PLAYLISTS);plman.ActivePlaylist=target;
        panelOffset=target;editPlaylistName(target,plman.GetPlaylistName(target));
    }
    else if(id>=10000 && id<10000+destinations.length) copyTrackToPlaylist(index,item,destinations[id-10000]);
    else if (id>=10 && id<10+orders.length && available) plman.SortByFormatV2(index,orders[id-10][1],1);
    else if (id>=20 && id<20+searchFields.length) {
        const [,field,expression]=searchFields[id-20];
        librarySearchField=field;filter=value(picked,expression);libraryPreset=0;
        refreshLibraryMatches();chooseTab(LIBRARY);applyFilter();
    }
}

const playOrders = [
    [tr("Default"),'normal'], [tr("Repeat playlist"),'repeat_playlist'],
    [tr("Repeat track"),'repeat'], [tr("Random"),'random'],
    [tr("Shuffle tracks"),'shuffle'], [tr("Shuffle albums"),'shuffle_album'],
    [tr("Shuffle folders"),'shuffle_folder']
].map(([label,key]) => ({label, image:gdi.Image(texturePath+'pbo_'+key+'.png')}));
const stopAfterIcon=gdi.Image(texturePath+'pbo_sac.png');
function choosePlaybackOrder(event) {
    const menu=window.CreatePopupMenu();
    const active=plman.PlaybackOrder;
    playOrders.forEach((mode,i) => menu.AppendMenuItem(i===active?8:0,i+1,mode.label));
    menu.AppendMenuSeparator();
    const stopId=playOrders.length+1;
    menu.AppendMenuItem(fb.StopAfterCurrent?8:0,stopId,tr("Stop after current"));
    const id=menu.TrackPopupMenu(event.x,event.y);
    if (id===stopId) fb.StopAfterCurrent=!fb.StopAfterCurrent;
    else if (id>0 && id<stopId) plman.PlaybackOrder=id-1;
    window.Repaint();
}
function drawPlaybackOrder(gr,x,y,w,h) {
    const mode=playOrders[plman.PlaybackOrder]||playOrders[0];
    const icon=fb.StopAfterCurrent?stopAfterIcon:mode.image;
    if (hover==='playbackOrder') box(gr,x,y,w,h,0xff253745);
    if (icon) {
        const scale=Math.min(w/32,h/22,px(32)/32), iconW=Math.round(32*scale), iconH=Math.round(22*scale);
        gr.DrawImage(icon,x+(w-iconW)/2,y+(h-iconH)/2,iconW,iconH,0,0,icon.Width,icon.Height);
    }
    area('playbackOrder',x,y,w,h,choosePlaybackOrder);
}

const playbackClockModes=['Track elapsed','Track remaining','Album elapsed','Album remaining','Playlist elapsed','Playlist remaining'];
let playbackClockMode=0, playbackClockRange=null;

function playbackClockSeconds(mode) {
    if (!fb.IsPlaying) return null;
    const remaining=mode%2===1, elapsed=fb.PlaybackTime, duration=fb.PlaybackLength;
    if (mode<2) return remaining ? (duration>0?Math.max(0,duration-elapsed):null) : elapsed;
    const location=plman.GetPlayingItemLocation();
    if (!location.IsValid || location.PlaylistIndex<0 || location.PlaylistItemIndex<0) return null;
    const playlistIndex=location.PlaylistIndex, index=location.PlaylistItemIndex;
    const albumScope=mode<4, key=[playlistIndex,index,albumScope].join(':');
    if (!playbackClockRange || playbackClockRange.key!==key) {
        const items=plman.GetPlaylistItems(playlistIndex);
        let start=0, end=items.Count, before=0, after=0;
        if (albumScope) {
            start=index;
            end=index+1;
            const albumKey=handle=>value(handle,'[%album%]') ?
                value(handle,'[%album artist%]')+'\x1f'+value(handle,'[%album%]') : '';
            const album=albumKey(items[index]);
            if (album) {
                while (start>0 && albumKey(items[start-1])===album) start--;
                while (end<items.Count && albumKey(items[end])===album) end++;
            }
        }
        for (let i=start;i<index;i++) before+=Math.max(0,items[i].Length);
        for (let i=index+1;i<end;i++) after+=Math.max(0,items[i].Length);
        playbackClockRange={key,before,after};
    }
    return remaining ? (duration>0?playbackClockRange.after+Math.max(0,duration-elapsed):null) :
        playbackClockRange.before+elapsed;
}

function choosePlaybackClock(event) {
    const menu=window.CreatePopupMenu();
    playbackClockModes.forEach((label,i)=>menu.AppendMenuItem(i===playbackClockMode?8:0,i+1,tr(label)));
    const chosen=menu.TrackPopupMenu(event.x,event.y);
    if (chosen>0) { playbackClockMode=chosen-1; window.Repaint(); }
}

function clockTime(seconds) {
    return Math.floor(seconds/3600).toString().padStart(2,'0')+':'+time(seconds%3600).padStart(5,'0');
}

function drawPlaybackClock(gr,x,y,w,h,length) {
    const seconds=playbackClockSeconds(playbackClockMode);
    const remaining=playbackClockMode%2===1;
    const current=seconds===null ? '--:--:--' : (remaining?'-':'')+clockTime(seconds);
    const total=length>0?clockTime(length):'--:--:--';
    const face=font(11,false), totalW=gr.CalcTextWidth(total,face)+px(2);
    const modeW=gr.CalcTextWidth(current,face)+px(20), gap=px(13);
    const end=x+w, split=end-totalW-gap, start=split-modeW;
    text(gr,total,11,end-totalW,y,totalW,h,{align:'right',color:color.accent});
    if (start<x) return;
    if (hover==='playbackClock') box(gr,start,y,modeW,h,0xff1a2934);
    text(gr,'|',11,split,y,gap,h,{align:'center',color:color.muted});
    text(gr,current,11,start+px(19),y,modeW-px(19),h,{align:'right',color:color.accent});
    const cx=start+px(6), cy=y+Math.floor(h/2), ink=color.accent;
    const scope=Math.floor(playbackClockMode/2);
    if (scope===0) {
        gr.FillEllipse(cx-px(3),cy+px(1),px(4),px(3),ink);
        gr.DrawLine(cx,cy+px(2),cx,cy-px(4),1,ink);
        gr.DrawLine(cx,cy-px(4),cx+px(3),cy-px(3),1,ink);
    } else if (scope===1) {
        gr.DrawEllipse(cx-px(4),cy-px(4),px(8),px(8),1,ink);
        box(gr,cx,cy,px(1),px(1),ink);
    } else {
        for (let i=-1;i<=1;i++) box(gr,cx-px(4),cy+i*px(3),px(8),px(1),ink);
    }
    const arrowX=cx+px(7), point=arrowX+px(3), dir=remaining?-1:1;
    const tip=remaining?arrowX:point;
    gr.DrawLine(arrowX,cy,point,cy,1,ink);
    gr.DrawLine(tip-dir*px(2),cy-px(2),tip,cy,1,ink);
    gr.DrawLine(tip,cy,tip-dir*px(2),cy+px(2),1,ink);
    area('playbackClock',start,y,modeW,h,()=>{
        playbackClockMode=(playbackClockMode+1)%playbackClockModes.length;
        window.Repaint();
    });
}

function drawAluButtonFace(gr,id,x,y,w,h,active=false,dark=false) {
    const over=hover===id, down=active || (pressedButton===id && over);
    const rim=Math.max(1,px(1));
    if (w<=4*rim || h<=4*rim) return 0;
    const inset=2*rim, innerW=w-2*inset, innerH=h-2*inset;
    if (down) box(gr,x+inset,y+inset,innerW,innerH,dark?0x35000000:0x16000000);
    if (over) box(gr,x+inset,y+inset,innerW,innerH,0x16ffffff);
    const light=dark?0x3dffffff:0x76ffffff, shade=dark?0x85000000:0x4a000000;
    const leading=down?shade:light, trailing=down?light:shade;
    box(gr,x+rim,y+rim,w-2*rim,rim,leading);
    box(gr,x+rim,y+2*rim,rim,h-3*rim,leading);
    box(gr,x+w-2*rim,y+2*rim,rim,h-3*rim,trailing);
    box(gr,x+2*rim,y+h-2*rim,w-3*rim,rim,trailing);
    if (down) box(gr,x+inset,y+inset,innerW,rim,dark?0x50000000:0x28000000);
    return down?rim:0;
}
function drawPanelGlyph(gr,kind,x,y,w,h,shift=0,ink=0xff354b59,glow=0) {
    const size=Math.max(1,Math.min(px(kind==='mute'?25:20),w-px(4),h-px(4)));
    const scale=size/24, left=x+(w-size)/2+shift, top=y+(h-size)/2+shift;
    const weight=Math.max(1,1.8*scale);
    const line=points=>{
        for(let i=1;i<points.length;i++) {
            const [x0,y0]=points[i-1], [x1,y1]=points[i];
            const segment=[left+x0*scale,top+y0*scale,left+x1*scale,top+y1*scale];
            if (glow) gr.DrawLine(...segment,weight+px(3),glow);
            gr.DrawLine(...segment,weight,ink);
        }
    };
    const arc=(cx,cy,r,start,end)=>{
        const points=[];
        for(let i=0;i<=24;i++) {
            const angle=(start+(end-start)*i/24)*Math.PI/180;
            points.push([cx+r*Math.cos(angle),cy+r*Math.sin(angle)]);
        }
        line(points);
    };
    gr.SetSmoothingMode(4);
    if (kind==='mute') {
        line([[3,9],[7,9],[12,5],[12,19],[7,15],[3,15],[3,9]]);
        line([[16,9],[21,15]]);
        line([[21,9],[16,15]]);
    } else if (kind==='equalizer' || kind==='eqProfiles') {
        [[5,8],[12,15],[19,10]].forEach(([axis,handle])=>{
            line([[axis,3],[axis,21]]);
            line([[axis-3,handle],[axis+3,handle]]);
        });
    } else if (kind==='eqEnabled') {
        arc(12,13,7.5,-52,232);
        line([[12,3],[12,12]]);
    } else if (kind==='eqReset') {
        arc(12,12,7.5,-144,152);
        line([[5,4],[5,9],[10,9]]);
    } else if (kind==='loopStart' || kind==='loopEnd') {
        const beginning=kind==='loopStart', edge=beginning?5:19, tip=beginning?18:6, turn=beginning?14:10;
        line([[edge,5],[edge,19]]);
        line([[beginning?8:16,12],[tip,12]]);
        line([[turn,8],[tip,12],[turn,16]]);
    } else if (kind==='peak') {
        line([[3,8],[14,8]]);
        line([[3,16],[11,16]]);
        line([[18,5],[18,11]]);
        line([[16,13],[16,19]]);
    } else if (kind==='spectrum') {
        [[4,7],[9,13],[14,17],[19,10]].forEach(([axis,level])=>line([[axis,20],[axis,20-level]]));
    } else if (kind==='spectrogram') {
        for(let col=0;col<4;col++) for(let row=0;row<3;row++) {
            if (row===0 && (col===0||col===3)) continue;
            const yy=6+row*6, xx=3+col*5;
            line([[xx,yy],[xx+2.6,yy]]);
        }
    } else if (kind==='milkdrop') {
        line([[3,18],[7,16],[10,9],[14,5],[19,7],[21,11],[18,15],[13,16],[9,20]]);
        line([[8,13],[12,12],[15,15],[17,20]]);
    } else if (kind==='milkPrevious' || kind==='milkNext') {
        const left=kind==='milkPrevious';
        line(left?[[17,5],[8,12],[17,19]]:[[7,5],[16,12],[7,19]]);
    } else if (kind==='milkLock') {
        line([[5,11],[19,11],[19,21],[5,21],[5,11]]);
        arc(12,10,5,180,360);
        line([[12,14],[12,18]]);
    } else if (kind==='milkFullscreen') {
        line([[3,9],[3,3],[9,3]]); line([[15,3],[21,3],[21,9]]);
        line([[21,15],[21,21],[15,21]]); line([[9,21],[3,21],[3,15]]);
    }
    gr.SetSmoothingMode(0);
}

function drawVisualSelector(gr,x,y,mode,w,h) {
    const id='visualSelector'+mode, shift=drawAluButtonFace(gr,id,x,y,w,h,mode===visualMode);
    drawPanelGlyph(gr,['spectrum','spectrogram','milkdrop','peak'][mode],x,y,w,h,shift);
    area(id,x,y,w,h,()=>setVisualMode(mode));
}
function setLoopPoint(which) {
    if (!fb.IsPlaying || fb.PlaybackLength <= 0) return;
    if (which === 'A') {
        loopA = loopA === null ? fb.PlaybackTime : null;
        if (loopB !== null && loopB <= (loopA || 0) + 0.1) loopB = null;
    } else if (loopB !== null) {
        loopB = null;
    } else {
        const end = fb.PlaybackTime;
        if (end <= (loopA || 0) + 0.1) return;
        loopB = end;
    }
    window.Repaint();
}
function clearLoop() {
    loopA = loopB = null;
    window.Repaint();
}
function watchLoop() {
    if (loopTimer) return;
    loopTimer = setInterval(() => {
        if (loopB !== null && fb.IsPlaying && !fb.IsPaused && fb.PlaybackTime >= loopB) fb.PlaybackTime = loopA || 0;
    }, 40);
}
function drawLoop(gr,x,y,w,h) {
    [['A',loopA,'loopStart'],['B',loopB,'loopEnd']].forEach(([name,point,kind],i)=>{
        const id='point'+name, xx=x+i*w;
        const shift=drawAluButtonFace(gr,id,xx,y,w,h,point!==null);
        drawPanelGlyph(gr,kind,xx,y,w,h,shift);
        area(id,xx,y,w,h,()=>setLoopPoint(name));
    });
}
function drawThumb(gr,x,y,size,vote,active) {
    const unit=size/17;
    const wrist=[[0,7],[3,7],[3,14],[0,14]];
    const fingers=[[4,7],[7,4],[8,1],[9,0],[11,1],[11,5],[16,5],[17,7],[15,13],[13,15],[4,14]];
    const fill=vote===1?(active?0xff80e9a1:0xff45815b):(active?0xffff8c8c:0xffa05959);
    [wrist,fingers].forEach(shape => {
        const points=[];
        shape.forEach(([a,b]) => points.push(x+a*unit,y+(vote===1?b:15-b)*unit));
        gr.FillPolygon(fill,0,points);
    });
}
function drawReviews(gr, x, y, w, h) {
    const track = reviewedTrack();
    if (!track || w < px(230)) return;
    const record = review(track);
    const step = px(30);
    for (let i = 1; i <= 5; i++) {
        const xx = x + (i - 1) * step;
        text(gr, record.stars >= i ? '\u2605' : '\u2606', 20, xx, y, step, h,
            {align:'center', color: record.stars >= i ? 0xffffce72 : color.muted});
        area('star' + i, xx, y, step, h, () => writeReview('stars', i));
    }
    [1,-1].forEach((vote,i) => {
        const xx=x+step*(5+i)+px(13), yy=y+Math.round((h-px(15))/2);
        drawThumb(gr,xx,yy,px(17),vote,record.vote===vote);
    });
    area('like', x + step * 5 + px(8), y, step, h, () => writeReview('vote', 1));
    area('dislike', x + step * 6 + px(8), y, step, h, () => writeReview('vote', -1));
}
function drawRowReview(gr,handle,x,y,w,h) {
    const record=review(handle);
    const starX=x+px(14), step=(w-px(14))/5;
    for (let i=0;i<5;i++) {
        const filled=i<record.stars;
        text(gr,filled?'\u2605':'\u00b7',12,starX+step*i,y,step,h,
            {align:'center',color:filled?0xffffce72:0xff668096});
    }
}
function drawScrollPanel(gr, x, y, w, h, rows) {
    const fullWidth=w; w-=px(12);
    const rowHeight = px(38);
    const shown = Math.max(0, Math.floor(h / rowHeight));
    panelOffset = clamp(panelOffset, 0, Math.max(0, rows.length - shown));
    rows.slice(panelOffset, panelOffset + shown).forEach((row, j) => {
        const yy = y + rowHeight * j;
        if (j % 2 || row.highlight) box(gr, x, yy, w, rowHeight, row.highlight ? 0xff283a46 : color.stripe);
        text(gr, row.title, row.heading ? 18 : 17, x + px(16), yy,
            row.extra ? w * 0.65 - px(16) : w - px(30), rowHeight,
            {bold: row.heading || row.highlight, color: row.heading ? color.accent : color.text});
        if (row.extra) text(gr, row.extra, 15, x + w * 0.66, yy, w * 0.34 - px(16), rowHeight, {align:'right', color:color.muted});
        if (row.action) area('panel' + j, x, yy, w, rowHeight, row.action);
        if (row.remove) button(gr, 'removeQueue' + j, '\u00d7', x + w - px(48), yy, px(37), rowHeight, row.remove);
    });
    drawPaneScrollbar(gr,'scrollRows',x,y,fullWidth,h,rows.length,shown,panelOffset,v=>{panelOffset=v;});
}
let playlistEdit=null, playlistDrag=null, playlistDrop=null, savedPlaylistDlgCode=0;

function cancelPlaylistEdit() {
    if (!playlistEdit) return;
    playlistEdit=null;
    window.DlgCode=savedPlaylistDlgCode;
}

function isLibraryPlaylist(index) {
    return index>=0 && index===librarySelectionIndex();
}

function canAddToPlaylist(index) {
    return index>=0 && index<plman.PlaylistCount && !isLibraryPlaylist(index) && !plman.IsAutoPlaylist(index) &&
        !(plman.GetPlaylistLockedActions(index)||[]).includes('AddItems');
}
function copyTrackToPlaylist(source,item,target) {
    if(source===target || source!==plman.ActivePlaylist||!playlist||item<0||item>=playlist.Count||!canAddToPlaylist(target))return false;
    plman.UndoBackup(target);
    plman.InsertPlaylistItems(target,plman.PlaylistItemCount(target),new FbMetadbHandleList(selectedTrackIndexes(item).map(i=>playlist[i])));
    return true;
}
function removeCurrentTrack(index=plman.ActivePlaylist) {
    if(index<0||isLibraryPlaylist(index)||plman.IsAutoPlaylist(index)||
        (plman.GetPlaylistLockedActions(index)||[]).includes('RemoveItems')||!trackSelection.size||!playlist)return false;
    plman.UndoBackup(index);syncTrackSelection(index);plman.RemovePlaylistSelection(index);resetTrackSelection();picked=null;window.Repaint();return true;
}
function playlistLabel(index) {
    return isLibraryPlaylist(index)?tr('Library'):plman.GetPlaylistName(index);
}
function editPlaylistName(index, text) {
    if (!playlistEdit) savedPlaylistDlgCode=window.DlgCode;
    playlistEdit={index,text,replace:true};
    window.DlgCode=4;
    searching=false;
    window.Repaint();
}

function createNamedPlaylist() {
    const index=plman.CreatePlaylist(plman.PlaylistCount,tr('New Playlist'));
    plman.ActivePlaylist=index;
    panelOffset=Math.max(0,index);
    editPlaylistName(index,plman.GetPlaylistName(index));
}

function drawPlaylistPicker(gr,x,y,w,h) {
    const active=plman.ActivePlaylist, row=px(37), rail=px(26);
    const count=plman.PlaylistCount, shown=Math.max(1,Math.floor(h/row));
    panelOffset=clamp(panelOffset,0,Math.max(0,count-shown));
    button(gr,'playlistNew','+',x+w-rail,y,rail,rail,createNamedPlaylist,false);
    drawPaneScrollbar(gr,'scrollPlaylistPicker',x,y+rail,w-px(7),h-rail,count,shown,panelOffset,v=>{panelOffset=v;});
    for (let i=panelOffset;i<Math.min(count,panelOffset+shown);i++) {
        const yy=y+(i-panelOffset)*row, id='playlistRow'+i;
        const library=isLibraryPlaylist(i), locks=plman.GetPlaylistLockedActions(i) || [];
        const remove=!library && !locks.includes('RemovePlaylist');
        const editing=playlistEdit && playlistEdit.index===i;
        const hot=hover===id || hover==='playlistRemove'+i;
        const dropping=playlistDrop && playlistDrop.index===i && playlistDrop.kind!=='track';
        const rowWidth=w-rail;
        box(gr,x,yy,rowWidth,row,dropping && playlistDrop.kind==='copy'?0xff31564d:i===active?0xff263943:hot?0xff26323d:i%2?color.stripe:color.panel);
        if (dropping && playlistDrop.kind==='playlist') box(gr,x,yy+(playlistDrop.after?row-px(2):0),rowWidth,px(2),color.accent);
        text(gr,library?'\u25a6':'\u2261',18,x+px(8),yy,px(23),row,{align:'center',color:color.accent});
        const start=x+px(35), nameWidth=Math.max(px(24),rowWidth-px(113));
        if (editing) box(gr,start,yy+px(4),nameWidth,row-px(8),playlistEdit.replace?0xff305773:0xff162b37);
        text(gr,editing?playlistEdit.text+(playlistEdit.replace?'':'|'):playlistLabel(i),
            16,start+px(3),yy,nameWidth-px(6),row,{bold:i===active});
        text(gr,String(plman.PlaylistItemCount(i)),13,x+rowWidth-px(74),yy,px(44),row,{align:'right',color:color.muted});
        if (remove) {
            const removeX=x+rowWidth-px(27);
            text(gr,'\u00d7',17,removeX,yy,px(26),row,{align:'center',color:hover==='playlistRemove'+i?0xffffa69c:color.muted});
            area('playlistRemove'+i,removeX,yy,px(26),row,() => playlistActions(i).find(a=>a.label==='Remove playlist').run());
        }
        area(id,x,yy,rowWidth,row,e => {
            if (editing) return;
            const wasActive=plman.ActivePlaylist===i;
            if(playlistEdit)cancelPlaylistEdit();
            plman.ActivePlaylist=i;
            if (wasActive && e.x>=start && e.x<start+nameWidth && !library && !locks.includes('RenamePlaylist'))
                editPlaylistName(i,plman.GetPlaylistName(i));
        });
    }
}
function drawQueue(gr, x, y, w, h) {
    const items = plman.GetPlaybackQueueContents();
    const rows = items.map((item, index) => ({
        title:tr("Queue ")+(index+1)+'  /  '+value(item.Handle,'%title%[  /  %artist%]'),
        action:() => { updateDetails(item.Handle); chooseTab(TRACK_INFO); },
        remove:() => { plman.RemoveItemFromPlaybackQueue(index); window.Repaint(); }
    }));
    if (!rows.length) rows.push({title:tr("The playback queue is empty.")});
    drawScrollPanel(gr, x, y, w, h, rows);
}
function trackInfoSections(handle) {
    const record=review(handle);
    const fields=[
        [tr("Track"),[
            [tr("Artist"),'[%artist%]'],[tr("Album artist"),'[%album artist%]'],
            ['Album','[%album%]'],[tr("Title"),'[%title%]'],[tr("Track no."),'[%tracknumber%[ / %totaltracks%]]'],
            [tr("Disc"),'[%discnumber%[ / %totaldiscs%]]'],['Date','[%date%]'],['Genre','[%genre%]'],
            [tr("Comment"),'[%comment%]']]],
        [tr("Technical information"),[
            ['Codec','[%codec%]'],[tr("Profile"),'[%codec_profile%]'],[tr("Container"),'$upper($ext(%path%))'],
            [tr("Bitrate"),'[%bitrate% kb/s]'],[tr("Sample rate"),'[%samplerate% Hz]'],
            [tr("Channels"),'[%channels%]'],[tr("Bit depth"),'[%bitspersample% bits]'],
            [tr(/\.cue$/i.test(handle.Path)?'Audio file size':'File size'),()=>displayFileSize(handle)],[tr('Duration'),'[%length%]'],[tr("File"),'[%path%]', 'file']]],
        [tr("Playback history and ReplayGain"),[
            [tr("Play count"),'[$if2(%play_counter%,%play_count%)]'],[tr("First played"),'[%first_played%]'],
            [tr("Last played"),'[%last_played%]'],[tr("Album gain"),'[%replaygain_album_gain%]'],
            [tr("Track gain"),'[%replaygain_track_gain%]'],[tr("Album peak"),'[%replaygain_album_peak%]'],
            [tr("Track peak"),'[%replaygain_track_peak%]']]],
        [tr("Release and credits"),[
            ['Label','[$if3(%label%,%publisher%,%organization%)]'],
            [tr("Catalog number"),'[$if3(%catalognumber%,%catalog%,%catalog number%)]'],[tr("Country"),'[%releasecountry%]'],
            [tr("Original year"),'[%originaldate%]'],['Style','[%style%]'],[tr("Composer"),'[%composer%]'],
            [tr("Website"),'[$if2(%www%,%website%)]'],['Discogs','[$if2(%discogs_release_id%,%discogs release id%)]','discogs'],
            [tr('MusicBrainz artist'),'[%musicbrainz_artistid%]','artist'],
            [tr('MusicBrainz release'),'[%musicbrainz_albumid%]','release'],
            [tr('MusicBrainz recording'),'[%musicbrainz_trackid%]','recording']]],
        [tr("Saved Last.fm data"),[
            [tr("Similar artists"),'[%lastfm_similar_artist%]'],[tr("Listens"),'[%lastfm_artist_playcount%]'],
            [tr("Listeners"),'[%lastfm_artist_listeners%]']]]
    ];
    const sections=fields.map(([title,entries]) => [title,entries.map(([label,expr,kind])=>[label,typeof expr==='function'?expr():value(handle,expr),kind])
        .filter(([,v])=>v && v!=='?')]);
    if (sections[2][1].every(([label])=>label!==tr('Play count'))) sections[2][1].unshift([tr("Play count"),tr("No plays recorded")]);
    sections[2][1].push([tr("Rating"),record.stars+' / 5'],[tr("Vote"),record.vote===1?tr("Thumbs up"):record.vote===-1?tr("Thumbs down"):'\u2014']);
    return sections;
}
function trackInfoUrl(kind, rawId) {
    const id=rawId.trim();
    if (kind==='discogs' && /^[1-9]\d*$/.test(id)) return 'https://www.discogs.com/release/'+id;
    if (['artist','release','recording'].includes(kind) && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
        return 'https://musicbrainz.org/'+kind+'/'+id;
    return '';
}
function drawTrackInfo(gr,x,y,w,h) {
    if (!details) {
        drawScrollPanel(gr,x,y,w,h,[{title:tr("Select a track.")}]);
        return;
    }
    const fullWidth=w; w-=px(12);
    const pad=px(16), row=px(25), labelWidth=Math.min(px(200),Math.floor(w*0.34));
    const textWidth=w-labelWidth-2*pad;
    if (textWidth<px(28) || h<row) return;
    const key=handleKey(details)+':'+w+':'+px(16);
    if (!trackInfoLayout || trackInfoLayout.key!==key) {
        const fontBody=font(16,false);
        const lines=[];
        trackInfoSections(details).concat(brainzSections(details)).forEach(([section,entries]) => {
            if (!entries.length) return;
            lines.push({heading:section});
            entries.forEach(([label,v,kind]) => {
                const url=kind ? trackInfoUrl(kind,v) : '';
                const link=kind==='file' || url ? {id:'trackInfoLink'+lines.length,url} : null;
                wrapLyrics(gr,v,textWidth,fontBody).forEach((line,i) => {
                    lines.push({label:i===0?label:'',text:line,link});
                });
            });
        });
        trackInfoLayout={key,lines};
    }
    const path = details.Path;
    const canOpenFile = /^(?:[a-z]:\\|\\\\[^\\]+\\)/i.test(path) && !/["\r\n]/.test(path);
    const lines=trackInfoLayout.lines, shown=Math.floor(h/row);
    panelOffset=clamp(panelOffset,0,Math.max(0,lines.length-shown));
    const visibleLines = lines.slice(panelOffset,panelOffset+shown);
    const linkAt = line => line.link && (line.link.url || canOpenFile) ? line.link : null;
    visibleLines.forEach((line,i) => {
        const link=linkAt(line);
        if (!link || (i>0 && visibleLines[i-1].link===link)) return;
        let end=i+1;
        while (end<visibleLines.length && visibleLines[end].link===link) end++;
        area(link.id,x+labelWidth,y+i*row,textWidth,(end-i)*row,() => {
            try {
                const shell=new ActiveXObject('Shell.Application');
                if (link.url) shell.ShellExecute(link.url,'','','open',1);
                else openContainingFolder(details);
            } catch (error) {
                fb.ShowPopupMessage(tr(link.url?'Unable to open the link.':'Unable to open the containing folder.'),'HiFoo');
            }
        });
    });
    visibleLines.forEach((line,i) => {
        const yy=y+i*row;
        if (line.heading) {
            box(gr,x,yy,w,row,0xff29343e);
            text(gr,line.heading,16,x+pad,yy,w-2*pad,row,{bold:true,color:color.accent});
        } else {
            text(gr,line.label,14,x+pad,yy,labelWidth-pad,row,{color:color.muted});
            const link = linkAt(line);
            if (link && hover===link.id) box(gr,x+labelWidth,yy,textWidth,row,0xff29343e);
            text(gr,line.text,16,x+labelWidth,yy,textWidth,row,{ellipsis:false,color:link?color.accent:color.text});
        }
    });
    drawPaneScrollbar(gr,'scrollTrackInfo',x,y,fullWidth,h,lines.length,shown,panelOffset,v=>{panelOffset=v;});
}
function wikiRequest(url,complete,method='GET',body=null) {
    let request;
    try {
        request=new ActiveXObject('MSXML2.XMLHTTP.6.0');
        request.open(method,url,true);
        request.setRequestHeader('Api-User-Agent','HiFoo-Ultrawide/1.3 (personal foobar2000 theme)');
        if (/^https:\/\/(?:musicbrainz\.org|api\.listenbrainz\.org|lrclib\.net)\//.test(url))
            request.setRequestHeader('User-Agent','HiFoo-Ultrawide/1.6 (foobar2000 personal theme)');
        if (body) request.setRequestHeader('Content-Type','application/json');
        request.send(body ? JSON.stringify(body) : undefined);
    } catch (error) {
        complete(null,0);
        return;
    }
    let attempts=0;
    const poll=setInterval(() => {
        if (request.readyState!==4 && ++attempts<80) return;
        clearInterval(poll);
        let response=null, status=0;
        try { if (request.readyState===4) { status=request.status; if (status===200) response=request; } else request.abort(); }
        catch (error) {}
        complete(response,status);
    },120);
}
function loadBiographyImage(record,page,lang) {
    const source=page.thumbnail && page.thumbnail.source;
    if (!source || !/^https:\/\/(?:upload|thumb)\.wikimedia\.org\//i.test(source) || !Number.isInteger(page.pageid)) return;
    const folder=spectrumPath+'bio-cache';
    const file=folder+'\\'+lang+'-'+page.pageid+'.img';
    try {
        const disk=new ActiveXObject('Scripting.FileSystemObject');
        if (disk.FileExists(file)) record.image=gdi.Image(file);
        if (record.image) return;
        if (!disk.FolderExists(folder)) disk.CreateFolder(folder);
    } catch (error) { return; }
    wikiRequest(source, response => {
        if (!response) return;
        let stream=null;
        try {
            if (!/^image\/(jpeg|png|gif|webp)(?:;|$)/i.test(response.getResponseHeader('Content-Type') || '')) return;
            stream=new ActiveXObject('ADODB.Stream');
            stream.Type=1;
            stream.Open();
            stream.Write(response.responseBody);
            if (stream.Size<1 || stream.Size>6000000) return;
            stream.SaveToFile(file,2);
            record.image=gdi.Image(file);
        } catch (error) {
            record.image=null;
        } finally {
            if (stream) try { stream.Close(); } catch (error) {}
        }
        window.Repaint();
    });
}
let biographyMode='album', biographyShown='';
const biographyLanguage=(systemLocale.toLowerCase().split(/[-_]/)[0].match(/^[a-z]{2,3}$/)||['en'])[0];

function biographySubject(mode,track) {
    if (!track) return null;
    const artist=value(track,'[$if2(%artist%,%album artist%)]');
    const albumArtist=value(track,'[$if2(%album artist%,%artist%)]');
    const album=value(track,'[%album%]');
    const title=mode==='album'?album:artist;
    if (!title) return null;
    const credit=mode==='album'?albumArtist:artist;
    return {mode,title,credit,key:JSON.stringify([biographyLanguage,mode,title,credit])};
}

function normalizeWikiName(name) {
    return name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[\u2018\u2019]/g,"'").trim().toLowerCase();
}

function findWikiPage(pages,subject,searchingArtist=false) {
    const usable=pages.filter(page=>page.extract && !page.missing &&
        !(page.pageprops && 'disambiguation' in page.pageprops));
    if (subject.mode==='artist' && !searchingArtist) return usable[0];
    const title=normalizeWikiName(subject.title), artist=normalizeWikiName(subject.credit);
    const base=name=>normalizeWikiName(name.replace(/\s*\([^()]*\)\s*$/,''));
    if (subject.mode==='artist') {
        const musical=/\b(?:singer|musician|songwriter|rapper|composer|band|musical group|chanteu[rs]|chanteuse|musicien(?:ne)?|musical|groupe|cantante|musico|banda|sanger|musiker|komponist)\b/;
        const matching=usable.filter(page=>base(page.title)===title);
        return matching.find(page=>musical.test(normalizeWikiName(page.title).slice(title.length))) ||
            matching.find(page=>{
                const name=normalizeWikiName(page.title);
                return name===title && musical.test(normalizeWikiName(page.extract).slice(0,350));
            });
    }
    return usable.find(page=>{
        const pageTitle=normalizeWikiName(page.title), article=normalizeWikiName(page.extract);
        if (pageTitle!==title && base(page.title)!==title) return false;
        if (/\((?:[^)]*\s)?(?:film|song|chanson|cancion|single)\)$/.test(pageTitle)) return false;
        if (title===artist && pageTitle===title && !/\balbum\b/.test(article)) return false;
        return !artist || article.includes(artist) || (pageTitle!==title && pageTitle.includes(artist));
    });
}

function requestBiography(subject) {
    if (biographyCache.has(subject.key) && biographyCache.get(subject.key).state!=='error') return;
    biographyCache.set(subject.key,{state:'loading'});
    const fetch=(lang,fallback,searchingArtist=false)=>{
        const searchTerms=searchingArtist?subject.title:[subject.title,subject.credit].filter(Boolean).join(' ');
        const query=subject.mode==='album'||searchingArtist?
            '&generator=search&gsrnamespace=0&gsrlimit=8&exlimit=8&pilimit=8&gsrsearch='+encodeURIComponent(searchTerms):
            '&titles='+encodeURIComponent(subject.title);
        const endpoint='https://'+lang+'.wikipedia.org/w/api.php?action=query&prop=extracts%7Cpageprops%7Cinfo%7Cpageimages'+
            '&inprop=url&exintro=1&explaintext=1&exchars=1200&redirects=1&format=json&formatversion=2'+
            '&piprop=thumbnail&pithumbsize=520'+query;
        wikiRequest(endpoint,response=>{
            let page=null, success=false;
            try {
                const result=response && JSON.parse(response.responseText);
                success=Boolean(result && !result.error);
                page=findWikiPage(result && result.query && result.query.pages || [],subject,searchingArtist);
            } catch (error) {}
            if (page) {
                const record={state:'ready',title:page.title,text:page.extract,url:page.fullurl,lang,image:null,layout:null};
                biographyCache.set(subject.key,record);
                loadBiographyImage(record,page,lang);
            } else if (success && subject.mode==='artist' && !searchingArtist) {
                fetch(lang,fallback,true);
                return;
            } else if (fallback) { fetch('en',false); return; }
            else biographyCache.set(subject.key,{state:success?'missing':'error'});
            window.Repaint();
        });
    };
    fetch(biographyLanguage,biographyLanguage!=='en');
}

function drawBiography(gr,x,y,w,h) {
    const track=fb.GetNowPlaying() || details;
    const album=biographySubject('album',track), artist=biographySubject('artist',track);
    if (!album && !artist) {
        text(gr,tr('Select a track.'),18,x+px(16),y,w-px(32),px(50),{color:color.muted});
        return;
    }
    const choice=biographyMode==='album' ? album||artist : artist||album;
    const navH=px(33);
    [album,artist].forEach((subject,i)=>{
        if (!subject) return;
        button(gr,'bioType'+i,tr(i===0?'Album':'Artist'),x+px(12+i*92),y,px(88),navH,()=>{
            biographyMode=i===0?'album':'artist';
            window.Repaint();
        },choice.mode===subject.mode);
    });
    y+=navH;
    h-=navH;
    if (biographyShown!==choice.key) { biographyShown=choice.key; panelOffset=0; }
    if (!biographyCache.has(choice.key)) requestBiography(choice);
    const item=biographyCache.get(choice.key);
    if (!item || item.state!=='ready') {
        text(gr,choice.title,22,x+px(16),y,w-px(32),px(40),{color:color.accent});
        const label=!item || item.state==='loading' ? tr('Loading...') :
            item.state==='error' ? tr('Wikipedia unavailable. Retry') :
            tr(choice.mode==='album'?'No Wikipedia article found for this album.':'No biography found.');
        text(gr,label,16,x+px(16),y+px(40),w-px(32),px(40),{color:color.muted});
        if (item && item.state==='error') area('bioSearch',x,y+px(40),w,px(40),()=>requestBiography(choice));
        return;
    }
    const fullWidth=w; w-=px(12);
    text(gr, item.title, 24, x + px(16), y, w - px(180), px(44), {bold:true});
    if (item.url && item.url.startsWith('https://'+item.lang+'.wikipedia.org/') && !/["\r\n]/.test(item.url)) {
        button(gr, 'bioSource', tr("Wikipedia"), x + w - px(147), y, px(130), px(40), () => {
            new ActiveXObject('Shell.Application').ShellExecute(item.url,'','','open',1);
        }, false);
    }
    const pad=px(16), bodyY=y+px(49), bodyH=h-px(49);
    if (bodyH<px(24)) return;
    let photoWidth=0, photoHeight=0;
    if (item.image && w>px(230)) {
        const scale=Math.min(w*0.34/item.image.Width, Math.min(bodyH,px(290))/item.image.Height);
        photoWidth=Math.round(item.image.Width*scale);
        photoHeight=Math.round(item.image.Height*scale);
        if (photoWidth>0 && photoHeight>0) gr.DrawImage(item.image,x+w-pad-photoWidth,bodyY,photoWidth,photoHeight,
            0,0,item.image.Width,item.image.Height);
    }
    const bodyWidth=w-2*pad-(photoWidth>0?photoWidth+pad:0);
    if (bodyWidth<px(28)) return;
    const fontSize=17, row=px(24), shown=Math.floor(bodyH/row);
    const key=bodyWidth+':'+px(fontSize);
    if (!item.layout || item.layout.key!==key) {
        item.layout={key,lines:wrapLyrics(gr,item.text,bodyWidth,font(fontSize,false))};
    }
    const lines=item.layout.lines;
    panelOffset=clamp(panelOffset,0,Math.max(0,lines.length-shown));
    lines.slice(panelOffset,panelOffset+shown).forEach((line,i) => {
        text(gr,line,fontSize,x+pad,bodyY+i*row,bodyWidth,row,{ellipsis:false});
    });
    drawPaneScrollbar(gr,'scrollBiography',x,bodyY,fullWidth,bodyH,lines.length,shown,panelOffset,v=>{panelOffset=v;});
}
function drawMini(gr) {
    const now = fb.GetNowPlaying() || details;
    const size = Math.min(width,height);
    const artwork = cover || noCoverTexture;
    if (artwork) {
        const ratio = Math.min(size/artwork.Width,size/artwork.Height);
        const w = Math.round(artwork.Width*ratio), h = Math.round(artwork.Height*ratio);
        gr.DrawImage(artwork,(width-w)/2,0,w,h,0,0,artwork.Width,artwork.Height);
    }
    const controlY = height - px(105);
    box(gr,0,controlY,width,px(105),0xe810151a);
    drawTrackHeading(gr,now,px(14),controlY+px(2),width-px(28),'HiFoo');
    const symbols = [
        ['miniPrev', () => fb.Prev(), 'previous'],
        ['miniPlay', () => fb.PlayOrPause(), fb.IsPlaying && !fb.IsPaused ? 'pause' : 'play'],
        ['miniNext', () => fb.Next(), 'next']
    ];
    const controlsX = Math.round((width-px(189))/2), controlsY = controlY+px(47);
    box(gr,0,controlsY,width,px(42),0xffc4cbd0);
    if (metalTexture) gr.DrawImage(metalTexture,0,controlsY,width,px(42),12,131,486,23);
    symbols.forEach((item,i) => drawTransport(gr,controlsX+i*px(63),controlsY,px(42),item));
    button(gr,'restore','\u25b2',px(10),px(9),px(43),px(34),setMini,true);
    button(gr,'miniClose','\u00d7',width-px(54),px(9),px(43),px(34),() => nativeAction('close'),true);
}


const libraryArtistSort='%album artist% | %date% | %album% | %discnumber% | %tracknumber% | %title%';
const libraryPresets=['All tracks','Loved tracks','Skipped tracks','Never played','Unrated tracks',
    'Rated 1 star','Rated 2 stars','Rated 3 stars','Rated 4 stars','Rated 5 stars'];
let libraryPreset=0, libraryMatches=null, librarySearchField=null;
let preferPlaying=window.GetProperty('HiFoo: Info follows playback',true);
function refreshLibraryMatches() {
    if (!libraryPreset) {libraryMatches=null;return;}
    const preset=libraryPreset;
    libraryMatches=new Set();
    if (preset===3) {
        const result=fb.GetQueryItems(fb.GetLibraryItems(),'NOT (%play_counter% GREATER 0 OR %play_count% GREATER 0)');
        for (let i=0;i<result.Count;i++) libraryMatches.add(handleKey(result[i]));
        return;
    }
    treeTracks.forEach(track => {
        const record=review(track.handle);
        const match=preset===1?record.vote===1:preset===2?record.vote===-1:preset===4?record.stars===0:record.stars===preset-4;
        if (match) libraryMatches.add(track.key);
    });
}
function libraryFolderTargets(node) {
    const folders=new Map();
    for (const {handle} of node.tracks) {
        const path=cueBackingFile(handle)||handle.Path;
        if (!isLocalAudioPath(path)) continue;
        const folder=path.slice(0,path.lastIndexOf('\\')+1);
        const key=folder.toLocaleLowerCase();
        if (!folders.has(key)) folders.set(key,{folder,handle});
    }
    return Array.from(folders.values()).sort((a,b)=>a.folder.localeCompare(b.folder,systemLocale,{numeric:true}));
}
function showLibraryMenu(event,node) {
    const menu=window.CreatePopupMenu(), filters=window.CreatePopupMenu();
    const firstFolderId=100;
    const targets=node?libraryFolderTargets(node):[];
    if (targets.length===1) menu.AppendMenuItem(0,firstFolderId,tr('Open containing folder'));
    if (targets.length>1) {
        const folders=window.CreatePopupMenu();
        targets.forEach(({folder},index)=>folders.AppendMenuItem(0,firstFolderId+index,folder.replace(/&/g,'&&')));
        folders.AppendTo(menu,0,tr('Open containing folder'));
    }
    if (targets.length) menu.AppendMenuSeparator();
    libraryPresets.forEach((label,i)=>filters.AppendMenuItem(i===libraryPreset?8:0,20+i,tr(label)));
    filters.AppendTo(menu,0,tr('Quick search'));
    menu.AppendMenuItem(0,40,tr('Clear search'));
    const id=node?trackPlaylistPopup(menu,event.x,event.y,'library'):menu.TrackPopupMenu(event.x,event.y);
    if (id>=firstFolderId && id<firstFolderId+targets.length) openContainingFolder(targets[id-firstFolderId].handle);
    else if (id>=20 && id<20+libraryPresets.length) {
        libraryPreset=id-20;refreshLibraryMatches();applyFilter();
    } else if (id===40) {filter='';librarySearchField=null;libraryPreset=0;refreshLibraryMatches();applyFilter();}
}
function showExtra(event) {
    const menu=window.CreatePopupMenu(), languages=window.CreatePopupMenu();
    menu.AppendMenuItem(preferPlaying?8:0,1,tr('Prefer now playing'));
    menu.AppendMenuItem(preferPlaying?0:8,2,tr('Prefer selection'));
    menu.AppendMenuItem(0,3,tr('Preferences'));
    const items=[['system','System language'],['en','English'],['fr','French']];
    items.forEach(([code,label],i)=>languages.AppendMenuItem(language===code?8:0,10+i,tr(label)));
    languages.AppendTo(menu,0,tr('Language (restart required)'));
    menu.AppendMenuItem(0,4,tr('Restart'));
    const id=menu.TrackPopupMenu(event.x,event.y);
    if (id===1 || id===2) {
        preferPlaying=id===1;
        window.SetProperty('HiFoo: Info follows playback',preferPlaying);
        updateDetails((preferPlaying?fb.GetNowPlaying()||picked:picked||fb.GetNowPlaying())||details);
    } else if (id===3) fb.RunMainMenuCommand('File/Preferences');
    else if (id===4) fb.RunMainMenuCommand('File/Restart');
    else if (id>=10 && id<13) window.SetProperty('HiFoo: Language',items[id-10][0]);
}
function playlistActions(index) {
    const valid=index>=0 && index<plman.PlaylistCount;
    const auto=valid && plman.IsAutoPlaylist(index);
    const library=isLibraryPlaylist(index);
    const locks=valid ? plman.GetPlaylistLockedActions(index) || [] : [];
    const name=valid ? plman.GetPlaylistName(index) : '';
    const copyName=name+' ('+tr('Copy')+')';
    const actions=[
        ['New playlist',true,() => { chooseTab(PLAYLISTS); createNamedPlaylist(); }],
        ['Rename playlist',valid && !library && !locks.includes('RenamePlaylist'),() => {
            chooseTab(PLAYLISTS);
            panelOffset=index;
            editPlaylistName(index,name);
        }],
        ['Edit autoplaylist',auto && !library,() => plman.ShowAutoPlaylistUI(index)],
        ['Remove playlist',valid && !library && !locks.includes('RemovePlaylist'),() => {
            if (!shell) shell=new ActiveXObject('WScript.Shell');
            if (shell.Popup(tr('Remove playlist')+' "'+name+'"?',0,tr('Playlists'),0x124)===6)
                plman.RemovePlaylistSwitch(index);
        }],
        ['Duplicate playlist',valid,() => {
            if(library){const copy=plman.CreatePlaylist(index+1,copyName);plman.InsertPlaylistItems(copy,0,plman.GetPlaylistItems(index));plman.ActivePlaylist=copy;}
            else plman.ActivePlaylist=plman.DuplicatePlaylist(index,copyName);
        }],
        ['Move playlist up',valid && index>0,() => plman.MovePlaylist(index,index-1)],
        ['Move playlist down',valid && index+1<plman.PlaylistCount,() => plman.MovePlaylist(index,index+1)],
        ['Save playlist',valid,() => { plman.ActivePlaylist=index; fb.RunMainMenuCommand('File/Save playlist...'); }],
        ['Load playlist',true,() => fb.RunMainMenuCommand('File/Load playlist...')],
        ['Copy to a normal playlist',auto,() => {
            const items=plman.GetPlaylistItems(index);
            const copy=plman.CreatePlaylist(index+1,copyName);
            plman.InsertPlaylistItems(copy,0,items);
            plman.ActivePlaylist=copy;
        }],
        ['Restore last removed playlist',plman.PlaylistRecycler.Count>0,() => plman.PlaylistRecycler.Restore(0)]
    ];
    return actions.map(([label,enabled,action]) => ({
        label,enabled,
        run:() => { if (enabled) { action(); window.Repaint(); } }
    }));
}

function appendPlaylistActions(menu,actions,base) {
    actions.forEach((action,i) => menu.AppendMenuItem(action.enabled?0:1,base+i,tr(action.label)));
}

function showPlaylistMenu(x,y,index) {
    const menu=window.CreatePopupMenu(), actions=playlistActions(index);
    appendPlaylistActions(menu,actions,1);
    const id=trackPlaylistPopup(menu,x,y,'playlist');
    if (id>0 && actions[id-1]) actions[id-1].run();
}

function playlistDropAt(hit,y,drag=playlistDrag) {
    if (!hit || !drag) return null;
    const target=/^(track|playlistRow)(\d+)$/.exec(hit.id);
    if (!target) return null;
    const index=Number(target[2]), after=y>=hit.y+hit.h/2;
    if (drag.kind==='track' && target[1]==='playlistRow' && index!==drag.playlist &&
        canAddToPlaylist(index))
        return {kind:'copy',index};
    if (drag.kind==='track' && target[1]==='track' && drag.playlist===plman.ActivePlaylist &&
        !(plman.GetPlaylistLockedActions(drag.playlist) || []).includes('ReorderItems'))
        return {kind:'track',index,after};
    if (drag.kind==='playlistRow' && target[1]==='playlistRow')
        return {kind:'playlist',index,after};
    return null;
}

function finishPlaylistDrag(drag,hit,y) {
    const target=playlistDropAt(hit,y,drag);
    if (!target) return;
    if (target.kind==='copy') {
        if (drag.playlist!==plman.ActivePlaylist || drag.item>=playlist.Count) return;
        copyTrackToPlaylist(drag.playlist,drag.item,target.index);
        return;
    }
    const insertion=target.index+Number(target.after);
    const destination=insertion-Number(insertion>drag.item);
    if (destination===drag.item) return;
    if (target.kind==='playlist') {
        cancelPlaylistEdit();
        plman.MovePlaylist(drag.item,destination);
    } else if (drag.playlist===plman.ActivePlaylist && selectPlaylistTrack(drag.playlist,drag.item,'preserve')) {
        const source=selectedTrackIndexes(drag.item), count=playlist.Count;
        const first=source[0], drop=insertion-source.filter(i=>i<insertion).length;
        const contiguous=source[source.length-1]-first+1===source.length;
        if(contiguous&&drop===first)return;
        plman.UndoBackup(drag.playlist);
        movingTrackSelection=true;
        try {
            // Moving a disjoint selection to the end first gathers it without
            // removing or reinserting tracks (which could interrupt playback).
            if(!contiguous)plman.MovePlaylistSelection(drag.playlist,count);
            const from=contiguous?first:count-source.length;
            if(drop!==from)plman.MovePlaylistSelection(drag.playlist,drop-from);
        } finally {movingTrackSelection=false;loadPlaylist();}
        trackSelection=new Set(Array.from({length:source.length},(_,i)=>drop+i));
        selectedTrack=drop+source.indexOf(drag.item);selectionAnchor=selectedTrack;
        plman.SetPlaylistFocusItem(drag.playlist,selectedTrack);
    }
}

const ac3CarrierCache=new Map();
let ac3ProbeId=0;

// Passed to JSplitter as a self-contained worker function so WAV reads stay off the UI thread.
function readAc3Carrier(path) {
    const reader=utils.OpenBinaryReader(path);
    if (!reader) return null;
    const bytes=new Uint8Array(Math.min(reader.Length,256*1024));
    let length=0;
    try {
        while (length<bytes.length) {
            const count=reader.Read(bytes,length,bytes.length-length);
            if (!count) break;
            length+=count;
        }
    } finally { reader.Close(); }
    const wave=new DataView(bytes.buffer);
    if (length<12 || wave.getUint32(0,true)!==0x46464952 || wave.getUint32(8,true)!==0x45564157) return null;

    let pcmStereo=false;
    for (let chunk=12;chunk+8<=length;) {
        const type=wave.getUint32(chunk,true), size=wave.getUint32(chunk+4,true);
        const start=chunk+8, end=start+size;
        if (type===0x20746d66 && size>=16 && end<=length) {
            pcmStereo=wave.getUint16(start,true)===1 && wave.getUint16(start+2,true)===2 &&
                wave.getUint16(start+14,true)===16;
        } else if (type===0x61746164) {
            if (!pcmStereo) return null;
            const limit=Math.min(end,length,start+65536);
            const rates=[48000,44100,32000], masks=[3,4,3,7,259,263,51,55], counts=[2,1,2,3,3,4,4,5];
            let previous='';
            for (let i=start;i+16<=limit;i+=2) {
                if (wave.getUint32(i,true)!==0x4e1ff872 || (bytes[i+4]&31)!==1 ||
                    wave.getUint16(i+8,true)!==0x0b77) continue;
                const rateCode=bytes[i+13]>>6;
                if (rateCode===3 || (bytes[i+13]&63)>37 || (bytes[i+12]>>3)>10) continue;
                const mode=bytes[i+15]>>5;
                let lfeBit=51;
                if ((mode&1) && mode!==1) lfeBit+=2;
                if (mode&4) lfeBit+=2;
                if (mode===2) lfeBit+=2;
                const lfe=Boolean(bytes[i+8+((lfeBit>>3)^1)] & (128>>(lfeBit%8)));
                const mask=masks[mode] | (lfe?8:0), rate=rates[rateCode];
                const signature=rate+'|'+mask;
                if (signature===previous) return {codec:'AC3',channels:counts[mode]+Number(lfe),rate,bits:'',mask,carrier:true};
                previous=signature;
            }
            return null;
        }
        chunk=end+(size&1);
    }
    return null;
}

function findAc3Carrier(track) {
    const path=track.Path;
    if (!/^(?:[a-z]:\\|\\\\).+\.wave?$/i.test(path)) return null;
    if (ac3CarrierCache.has(path)) return ac3CarrierCache.get(path);
    ac3CarrierCache.set(path,null);
    if (typeof Worker!=='undefined' && typeof Worker.RunAsync==='function' && typeof utils.OpenBinaryReader==='function') {
        Promise.resolve().then(()=>Worker.RunAsync(readAc3Carrier,path)).then(result=>{
            if (!result) return;
            ac3CarrierCache.set(path,result);
            window.Repaint();
        }).catch(error=>console.log('HiFoo AC3 probe: '+error));
        return null;
    }
    const id=Date.now()*100+(++ac3ProbeId%100);
    const base=spectrumPath+'audio-probe-'+id, request=base+'.request', result=base+'.result';
    let disk;
    try {
        disk=new ActiveXObject('Scripting.FileSystemObject');
        if (!shell) shell=new ActiveXObject('WScript.Shell');
        utils.WriteTextFile(request,path);
        shell.Run('"'+spectrumPath+'HiFooBridge.exe" probe-ac3 '+id,0,false);
    } catch (error) {
        try { if (disk && disk.FileExists(request)) disk.DeleteFile(request); } catch (cleanupError) {}
        return null;
    }
    let attempts=0;
    const poll=setInterval(()=>{
        try {
            if (disk.FileExists(result)) {
                const text=utils.ReadTextFile(result);
                if (text.startsWith('|') && text.endsWith('\n')) {
                    const [,channels,rate,mask]=text.trim().split('|');
                    if (channels) ac3CarrierCache.set(path,{codec:'AC3',channels,rate:Number(rate),bits:'',mask:Number(mask),carrier:true});
                    disk.DeleteFile(result);
                    clearInterval(poll);
                    window.Repaint();
                    return;
                }
            }
        } catch (error) {}
        if (++attempts>=100) clearInterval(poll);
    },100);
    return null;
}
function playbackAudioInfo(track) {
    if (!track) return null;
    const expression='[%codec%]|[$info(channels)]|[%channels%]|[%samplerate%]|[$info(bitspersample)]|[$info(WAVEFORMATEXTENSIBLE_CHANNEL_MASK)]';
    const live=format(expression).Eval().split('|');
    const stored=value(track,expression).split('|');
    const liveCodec=live[0] || stored[0];
    const changedCodec=liveCodec.toLowerCase()!==(stored[0]||'').toLowerCase();
    if (/^PCM/i.test(liveCodec) && (live[1]==='2' || live[2]==='stereo')) {
        const carrier=findAc3Carrier(track);
        if (carrier) return carrier;
    }
    return {
        codec:liveCodec,
        channels:live[1] || live[2] || stored[1] || stored[2] || '',
        rate:Number(live[3] || stored[3]),
        bits:/^(?:ac-?3|e-?ac-?3|ec-3|dts|dca|dolby|mp3|aac|opus|vorbis)/i.test(liveCodec) ?
            '' : live[4] || (!changedCodec?stored[4]:''),
        mask:!changedCodec ? Number(live[5] || stored[5]) : Number(live[5])!==Number(stored[5])?Number(live[5]):0
    };
}

function audioBadge(codec,path) {
    if (/^(?:DTS|DCA)/i.test(codec)) return 'DTS';
    if (/^(?:E-?AC-?3|EC-3|Dolby Digital Plus)/i.test(codec)) return 'E-AC3';
    if (/^(?:AC-?3|Dolby Digital)/i.test(codec)) return 'AC3';
    if (/Vorbis/i.test(codec) && /\.og[ga]$/i.test(path)) return 'OGG';
    return (/^[A-Z0-9]+(?:[.+-][A-Z0-9]+)*/i.exec(codec) || [''])[0].slice(0,9).toUpperCase();
}

const cueAudioCache=new Map();
function isLocalAudioPath(path) {
    return /^(?:[a-z]:\\|\\\\[^\\]+\\)/i.test(path||'')&&!/["\r\n]/.test(path);
}
function cueBackingFile(track) {
    let path=track.Path;
    if(!isLocalAudioPath(path)||!/\.cue$/i.test(path))return '';
    const key=handleKey(track);
    if(cueAudioCache.has(key))return cueAudioCache.get(key);
    let result='';
    try {
        const dirs=path.slice(0,path.lastIndexOf('\\')+1);
        const target=parseInt(value(track,'[%tracknumber%]'),10);
        let current='', files=new Set(), match='';
        for(const line of utils.ReadTextFile(path).split(/\r?\n/)){
            const f=/^\s*FILE\s+(?:"([^"]+)"|(.+?))\s+\S+\s*$/i.exec(line);
            if(f){current=(f[1]||f[2]).trim().replace(/\//g,'\\');files.add(current);continue;}
            const t=/^\s*TRACK\s+(\d+)\s+\S+/i.exec(line);
            if(t&&Number(t[1])===target)match=current;
        }
        const file=match||(files.size===1?Array.from(files)[0]:'');
        if(file){
            const backing=isLocalAudioPath(file)?file:dirs+file;
            if(isLocalAudioPath(backing)) {
                const fso=new ActiveXObject('Scripting.FileSystemObject');
                const absolute=fso.GetAbsolutePathName(backing);
                if(utils.FileExists(absolute))result=absolute;
            }
        }
    }catch(error){}
    if(cueAudioCache.size>=128)cueAudioCache.clear();
    cueAudioCache.set(key,result);return result;
}
const cueSizeCache=new Map();
function displayFileSize(track) {
    if(!track)return '';
    if(!/\.cue$/i.test(track.Path))return value(track,'[%filesize_natural%]');
    const path=cueBackingFile(track);
    if(!path)return '';
    if(!cueSizeCache.has(path)) {
        let label='';
        try {
            const size=utils.GetFileSize(path);
            if(size>0)label=(size/1000000).toLocaleString(systemLocale,{maximumFractionDigits:1})+' MB';
        }catch(error){}
        if(cueSizeCache.size>=128)cueSizeCache.clear();
        cueSizeCache.set(path,label);
    }
    return cueSizeCache.get(path);
}
function openContainingFolder(track) {
    if(!track)return;
    const path=cueBackingFile(track)||track.Path;
    if(!isLocalAudioPath(path))return;
    try{new ActiveXObject('Shell.Application').ShellExecute('explorer.exe','/select,"'+path+'"','','open',1);}
    catch(error){fb.ShowPopupMessage(tr('Unable to open the containing folder.'),'HiFoo');}
}

function drawAudioDetails(gr,track,x,top,w,bottom) {
    const audio=playbackAudioInfo(track);
    const diagramWidth=px(48);
    const activeSpeakers=audio?getSpeakerRows(audio):[];
    const speakers=activeSpeakers.length?activeSpeakers:idleSpeakerRows;
    const diagramHeight=px((speakers.length-1)*16+12);
    const topRow=px(60); // Reserve all four possible rows, including a separate subwoofer.
    const row=px(17), gap=px(13), meterH=px(40), meterGap=px(11);
    const meterY=Math.round((top+bottom-meterH-meterGap-topRow-gap-row)/2);
    const y=meterY+meterH+meterGap;
    const inset=px(7);
    vuMeterBounds={x:x+inset,y:meterY,w:Math.max(0,w-2*inset),h:meterH};
    if (!useNativeMeters) drawMirroredMeter(gr,vuMeterBounds.x,meterY,vuMeterBounds.w,meterH,vuLevels,true);
    const volume=volumeLabel();
    const volumeFont=font(26,false);
    const volumeWidth=Math.max(gr.CalcTextWidth('-100 dB',volumeFont),gr.CalcTextWidth(tr('Mute'),volumeFont))+px(6);
    const showSpeakers=volumeWidth+diagramWidth+px(9)<=w;
    const groupWidth=volumeWidth+(showSpeakers?diagramWidth+px(9):0);
    const groupX=x+Math.max(0,Math.floor((w-groupWidth)/2));
    text(gr,volume,26,groupX,y,Math.min(w,volumeWidth),topRow,{align:'center',color:color.accent});
    if (showSpeakers) {
        const diagramX=groupX+volumeWidth+px(9), diagramY=y+Math.round((topRow-diagramHeight)/2);
        drawSpeakerLayout(gr,speakers,diagramX,diagramY,diagramWidth);
        if (audio && audio.carrier) area('ac3CarrierInfo',diagramX,diagramY,diagramWidth,diagramHeight,()=>{});
    }
    if (!audio) return;
    const rate=audio.rate>0?(audio.rate/1000).toLocaleString(systemLocale)+' kHz':'';
    const size=displayFileSize(track);
    const badge=audioBadge(audio.codec,track.Path);
    const fields=[rate,audio.bits?audio.bits+' bit':'',size].filter(Boolean);
    const fontFace=font(11,false), separator=px(9);
    const badgeWidth=badge?gr.CalcTextWidth(badge,font(11,true))+px(8):0;
    const widths=fields.map(field=>gr.CalcTextWidth(field,fontFace)+px(1));
    const total=badgeWidth+(badgeWidth&&fields.length?px(6):0)+widths.reduce((sum,n)=>sum+n,0)+
        Math.max(0,fields.length-1)*separator;
    const lineY=y+topRow+gap;
    let pos=x+Math.max(0,Math.floor((w-total)/2));
    if (badgeWidth && badgeWidth<=w) {
        box(gr,pos,lineY+px(1),badgeWidth,row-px(2),0xff416177);
        box(gr,pos+1,lineY+px(1)+1,badgeWidth-2,row-px(2)-2,0xff121e27);
        text(gr,badge,11,pos,lineY,badgeWidth,row,{align:'center',bold:true,color:color.accent});
        pos+=badgeWidth+px(6);
    }
    fields.forEach((field,i)=>{
        if (i && pos+separator<=x+w) {
            text(gr,'|',11,pos,lineY,separator,row,{align:'center',color:color.muted});
            pos+=separator;
        }
        const fieldW=Math.min(widths[i],x+w-pos);
        if (fieldW>0) text(gr,field,11,pos,lineY,fieldW,row,{color:color.accent});
        pos+=widths[i];
    });
}
function getSpeakerRows(audio) {
    const raw=audio.channels.trim().toLowerCase();
    const counts={mono:1,stereo:2,quad:4,'2.1':3,'4.0':4,'5.0':5,'5.1':6,'7.1':8};
    const count=counts[raw] || Number.parseInt(raw,10);
    const layouts={
        1:['C'],2:['L','R'],4:['L','R','BL','BR'],
        5:['L','C','R','BL','BR'],6:['L','C','R','BL','SUB','BR'],
        8:['L','C','R','SL','SR','BL','SUB','BR']
    };
    const maskPositions=[[1,'L'],[2,'R'],[4,'C'],[8,'SUB'],[16,'BL'],[32,'BR'],[256,'BC'],[512,'SL'],[1024,'SR']];
    const declared=audio.mask ? maskPositions.filter(([bit])=>audio.mask&bit).map(([,position])=>position) : [];
    const layout=declared.length===count?declared:raw==='2.1'?['L','R','SUB']:layouts[count];
    if (!layout) return [];
    const sides=layout.includes('SL')||layout.includes('SR'), back=layout.includes('BL')||layout.includes('BR')||layout.includes('BC');
    const rows=[['L','C','R']];
    if (sides && back) rows.push(['SL','','SR']);
    rows.push([sides&&!back?'SL':'BL',layout.includes('BC')?'BC':'SUB',sides&&!back?'SR':'BR']);
    if (layout.includes('BC') && layout.includes('SUB')) rows.push(['','SUB','']);
    return rows.map(speakers=>speakers.map(position=>position?{position,active:layout.includes(position)}:null));
}

const idleSpeakerRows=getSpeakerRows({channels:'stereo'}).map(row=>
    row.map(speaker=>({...speaker,active:false})));

function drawSpeakerLayout(gr,rows,x,y,w) {
    const cell=px(12), step=px(16), left=x+w-3*step+px(4);
    rows.forEach((speakers,i)=>speakers.forEach((speaker,j)=>{
        if (!speaker) return;
        const active=speaker.active, xx=left+j*step, yy=y+i*step;
        box(gr,xx,yy,cell,cell,active?0xff7aabc4:0xff34404a);
        box(gr,xx+1,yy+1,cell-2,cell-2,active?0xff263c49:0xff10161b);
        if (active) {
            box(gr,xx+px(2),yy+px(2),px(8),px(8),0x2966d9fc);
            box(gr,xx+px(4),yy+px(4),px(4),px(4),speaker.position==='SUB'?0xff8ca4b4:color.accent);
        }
    }));
}

const eqFrequencies=['55','77','110','156','220','311','440','622','880','1.2k','1.8k','2.5k','3.5k','5k','7k','10k','14k','20k'];
const useNativeEqualizer=useNativeMeters && Boolean(fb.Window);
const eqStem=spectrumPath+(useNativeEqualizer?'eq-native-':'eq-')+window.ID;
let equalizerExpanded=false, eqDrag=null, eqPoll=0, eqData=null, eqPending=false;

function toggleEqualizer() {
    equalizerExpanded=!equalizerExpanded;
    if (!equalizerExpanded) {
        eqDrag=null;
        if (useNativeEqualizer) requestNativeWindowAction(4);
        if (eqPoll) clearInterval(eqPoll);
        eqPoll=0;
        window.Repaint();
        return;
    }
    if (libraryFolded) toggleLibraryFold();
    const disk=new ActiveXObject('Scripting.FileSystemObject');
    eqPending=true;
    eqData=null;
    const ready=eqStem+'.ready';
    let openNative=!useNativeEqualizer && !disk.FileExists(eqStem+'.txt');
    if (useNativeEqualizer) {
        if (disk.FileExists(eqStem+'.txt')) disk.DeleteFile(eqStem+'.txt');
        requestNativeWindowAction(3);
    }
    if (openNative && !disk.FileExists(ready)) {
        try {
            if (!shell) shell=new ActiveXObject('WScript.Shell');
            shell.Run('"'+spectrumPath+'HiFooBridge-Eq2.exe" eq '+window.ID,0,false);
        } catch (error) {}
    }
    let attempts=0, last='';
    eqPoll=setInterval(()=>{
        if (openNative && disk.FileExists(ready)) {
            openNative=false;
            fb.RunMainMenuCommand('View/DSP/Equalizer');
        }
        let raw='';
        try { if (disk.FileExists(eqStem+'.txt')) raw=utils.ReadTextFile(eqStem+'.txt').trim(); } catch (error) {}
        if (raw && raw!==last) {
            const values=raw.split(',').map(Number);
            if (values.length===21 && values.every(Number.isFinite) && values[2]>values[1]) {
                last=raw;
                eqData={enabled:values[0]===1,min:values[1],max:values[2],bands:values.slice(3)};
                eqPending=false;
                if (eqPowerPending && eqPowerPending.target===eqData.enabled) eqPowerPending=null;
                window.Repaint();
            }
        }
        if (!eqData && ++attempts>=100) {
            clearInterval(eqPoll);
            eqPoll=0;
            eqPending=false;
            window.Repaint();
        }
    },30);
    window.Repaint();
}

const eqProfiles=[
    ['Flat',[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]],
    ['Bass boost',[5,5,4,3,2,1,0,0,0,0,0,0,0,0,0,0,0,0]],
    ['Treble boost',[0,0,0,0,0,0,0,0,0,0,0,1,2,3,4,4,3,2]],
    ['Vocal clarity',[-3,-3,-2,-2,-1,0,0,1,2,3,3,3,2,1,0,0,0,0]],
    ['Soft treble',[0,0,0,0,0,0,0,0,0,0,0,0,-1,-2,-3,-4,-4,-4]],
    ['Low-volume listening',[4,4,3,2,1,0,0,-1,-1,-1,0,0,1,2,2,2,1,0]]
];
const eqPreview=new Map(), eqCommands=[];
let eqWriter=0, eqPowerPending=null;

function eqBandPosition(i) {
    const preview=eqPreview.get(i);
    if (!preview) return eqData.bands[i];
    if (eqData.bands[i]!==preview.value && Date.now()<preview.until) return preview.value;
    eqPreview.delete(i);
    return eqData.bands[i];
}

function sendEq(command,key='') {
    const tail=eqCommands[eqCommands.length-1];
    if (key && tail && tail.key===key) tail.command=command;
    else eqCommands.push({command,key});
    if (eqWriter) return;
    const disk=new ActiveXObject('Scripting.FileSystemObject'), file=eqStem+'.cmd';
    eqWriter=setInterval(()=>{
        if (!eqCommands.length) {
            clearInterval(eqWriter);
            eqWriter=0;
            return;
        }
        try {
            if (!disk.FileExists(file) && utils.WriteTextFile(file,eqCommands[0].command+'\n')) eqCommands.shift();
        } catch (error) {}
    },18);
}

function toggleEqPower() {
    if (!eqData) return;
    const target=!(eqPowerPending ? eqPowerPending.target : eqData.enabled);
    const pending={target};
    eqPowerPending=pending;
    sendEq('power,'+(target?1:0),'power');
    setTimeout(()=>{
        if (eqPowerPending===pending) { eqPowerPending=null; window.Repaint(); }
    },1200);
    window.Repaint();
}
function previewEqBand(i,value) {
    eqPreview.set(i,{value,until:Date.now()+650});
}

function showEqProfiles(event) {
    const menu=window.CreatePopupMenu();
    eqProfiles.forEach(([name],i)=>menu.AppendMenuItem(0,i+1,tr(name)));
    const chosen=menu.TrackPopupMenu(event.x,event.y);
    if (chosen>=1 && chosen<=eqProfiles.length) applyEqProfile(chosen-1);
}

function applyEqProfile(index) {
    const middle=(eqData.min+eqData.max)/2;
    const positions=eqProfiles[index][1].map(gain=>Math.round(middle-gain*(eqData.max-eqData.min)/40));
    positions.forEach((value,i)=>previewEqBand(i,value));
    sendEq('preset,'+positions.join(','));
    window.Repaint();
}

function drawEqIcon(gr,id,x,y,w,h,active,action) {
    const shift=drawAluButtonFace(gr,id,x,y,w,h,active,true);
    drawPanelGlyph(gr,id,x,y,w,h,shift,color.text);
    area(id,x,y,w,h,action);
}
function drawEqualizerPanel(gr,y) {
    const h=px(125), bar=px(29);
    const panelWidth=Math.min(width-px(32),px(875)), left=Math.round((width-panelWidth)/2);
    box(gr,0,y,width,h,0xff141b22);
    if (metalTexture) gr.DrawImage(metalTexture,0,y,width,bar,12,131,486,23);
    gr.FillGradRect(0,y,width,bar,90,0xb32c3944,0xe0222a32);
    box(gr,0,y,width,px(1),0xff69747c);
    text(gr,tr('Equalizer'),14,left,y,panelWidth,bar,{bold:true,color:color.text});
    if (!eqData) {
        text(gr,tr(eqPending?'Opening equalizer...':'Equalizer unavailable'),13,left,y+bar,panelWidth,h-bar,{color:color.muted});
        return h;
    }
    const tool=px(35), right=left+panelWidth, toolH=bar-px(9), toolY=y+Math.floor((bar-toolH)/2);
    drawEqIcon(gr,'eqProfiles',right-3*tool,toolY,tool,toolH,false,showEqProfiles);
    drawEqIcon(gr,'eqReset',right-2*tool,toolY,tool,toolH,false,()=>{
        eqData.bands.forEach((_,i)=>previewEqBand(i,Math.round((eqData.min+eqData.max)/2)));
        sendEq('zero');
        window.Repaint();
    });
    drawEqIcon(gr,'eqEnabled',right-tool,toolY,tool,toolH,eqData.enabled,toggleEqPower);
    const tickW=px(35), metersX=left+tickW, trackTop=y+bar+px(7), travel=px(64);
    const bandW=(panelWidth-tickW)/eqFrequencies.length, middle=trackTop+Math.round(travel/2);
    text(gr,'+20',10,left,trackTop-px(5),tickW-px(3),px(14),{align:'right',color:color.muted});
    text(gr,'0',10,left,middle-px(7),tickW-px(3),px(14),{align:'right',color:color.muted});
    text(gr,'-20',10,left,trackTop+travel-px(8),tickW-px(3),px(14),{align:'right',color:color.muted});
    box(gr,metersX,middle,panelWidth-tickW,px(1),0xff405766);
    eqFrequencies.forEach((frequency,i)=>{
        const id='eqBand'+i, bx=metersX+i*bandW, center=Math.round(bx+bandW/2);
        const fraction=clamp((eqBandPosition(i)-eqData.min)/(eqData.max-eqData.min),0,1);
        const handleY=trackTop+Math.round(fraction*travel);
        if (hover===id) box(gr,bx,trackTop-px(3),bandW,travel+px(6),0xff253743);
        box(gr,center-1,trackTop,2,travel,0xff577180);
        box(gr,center-px(6),handleY-px(2),px(12),px(5),eqData.enabled?color.accent:0xff9caab5);
        text(gr,frequency,10,bx,trackTop+travel+px(6),bandW,px(15),{align:'center',color:color.muted});
        area(id,bx,trackTop-px(4),bandW,travel+px(9),event=>{
            const position=Math.round(eqData.min+clamp((event.y-trackTop)/travel,0,1)*(eqData.max-eqData.min));
            if (position===eqBandPosition(i)) return;
            previewEqBand(i,position);
            sendEq(i+','+position,String(i));
            window.RepaintRect(bx,trackTop-px(4),bandW,travel+px(9));
        });
    });
    return h;
}
