let treeTracks=[], treeItems=null, treeQueries=new Map(), visibleTree=[];
const expandedTree=new Set(['library']);
let selectedTree='';
const treeSections=[
    ['Folder','folder'],['Artist','artist'],['Album','album'],['Genre','genre'],['Year','year'],
    ['Recently Modified','artist','%last_modified% DURING LAST 1 WEEK'],
    ['Related with Now Playing','album','now'],
    ['Top Played','artist','%play_counter% GREATER 0 OR %play_count% GREATER 0'],
    ['Recently Played (1 day)','artist','%last_played% DURING LAST 1 DAY'],
    ['Recently Played (1 week)','artist','%last_played% DURING LAST 1 WEEK'],
    ['Recently Loved (1 week)','artist','%mood% DURING LAST 1 WEEK'],
    ['Recently Loved (5 weeks)','artist','%mood% DURING LAST 5 WEEKS']
];
let libraryIndexGeneration=0,libraryIndexProgress=null;
function indexLibraryTree(items,done) {
    const generation=++libraryIndexGeneration,total=items.Count,result=[];
    const expression=['[%album artist%]','[%album%]','[%genre%]','$year(%date%)','[%relative_path%]',
        '[%title%]','[%tracknumber%]','[%date%]','[$if2(%play_counter%,%play_count%)]','[%last_played%]','[%discnumber%]'].join('$char(31)');
    const tf=format(expression);let at=0,maxBatchMs=0,lastProgress=0;
    libraryIndexProgress={at:0,total};
    function indexBatch() {
        const started=Date.now(),end=Math.min(total,at+48),batch=[];
        for(let i=at;i<end;i++)batch.push(items[i]);
        if(batch.length) {
            const rows=tf.EvalWithMetadbs(new FbMetadbHandleList(batch));
            rows.forEach((entry,i)=>{
                const [artist,album,genre,year,relative,title,number,date,plays,lastPlayed,disc]=entry.split('\x1f');
                const handle=batch[i],key=handleKey(handle);
                const path=(relative||handle.Path||'').replace(/\//g,'\\');
                const parts=path.replace(/^[a-z]:\\(?:Music|Singles|DTS Music)\\/i,'').split('\\');
                result.push({handle,key,artist:artist||tr('Unknown artist'),album:album||tr('Tracks without an album'),
                    genre:genre||tr('Unknown genre'),year:year||tr('Unknown year'),parts:parts.slice(0,-1),
                    title:title||parts[parts.length-1],number,date,plays:Number(plays)||0,lastPlayed,
                    sortFields:[artist||'',date||'',album||'',disc||'',number||'',title||parts[parts.length-1]||'']});
            });
        }
        at=end;maxBatchMs=Math.max(maxBatchMs,Date.now()-started);
    }
    function step() {
        if(generation!==libraryIndexGeneration)return;
        const deadline=Date.now()+8;
        do {
            indexBatch();
        } while(at<total && Date.now()<deadline);
        libraryIndexProgress={at,total};
        if(at<total) {
            if(Date.now()-lastProgress>250){lastProgress=Date.now();window.Repaint();}
            // Yield after a short time slice, rather than after each metadata batch.
            setTimeout(step,1);return;
        }
        result.sort(compareLibraryTracks);
        treeItems=items;treeTracks=result;treeQueries.clear();libraryIndexProgress=null;
        done(maxBatchMs);
    }
    setTimeout(step,1);
}
function compareLibraryTracks(a,b) {
    for(let i=0;i<a.sortFields.length;i++) {
        const order=treeCollator.compare(a.sortFields[i],b.sortFields[i]);
        if(order)return order;
    }
    return 0;
}
function branchTracks(section,tracks) {
    const query=section[2];
    if (!query) return tracks;
    if (query==='now') {
        const artist=value(fb.GetNowPlaying(),'[%album artist%]').toLocaleLowerCase();
        return artist?tracks.filter(t=>t.artist.toLocaleLowerCase()===artist):[];
    }
    if (!treeQueries.has(query)) {
        const list=fb.GetQueryItems(treeItems,query);
        const keys=new Set();
        for (let i=0;i<list.Count;i++) keys.add(handleKey(list[i]));
        treeQueries.set(query,keys);
    }
    const result=tracks.filter(t=>treeQueries.get(query).has(t.key));
    if(section[0]==='Top Played') result.sort((a,b)=>b.plays-a.plays);
    if(section[0].startsWith('Recently Played')) result.sort((a,b)=>b.lastPlayed.localeCompare(a.lastPlayed));
    return result;
}
const treeCollator=new Intl.Collator(systemLocale,{numeric:true,sensitivity:'base'});
function treeChildren(node) {
    const groups=new Map(), leaves=[];
    node.tracks.forEach(track=>{
        let label, next;
        const folderDepth=node.folderDepth||0;
        if (node.kind==='folder') {label=track.parts[folderDepth]; next='folder';}
        if (node.kind==='genre'||node.kind==='year') {label=track[node.kind];next='artist';}
        if (node.kind==='artist') {label=track.artist;next='albumByArtist';}
        if (node.kind==='album'||node.kind==='albumByArtist') {label=track.album;next='track';}
        if (!label || node.kind==='track') {
            leaves.push({id:node.id+'/t/'+track.key,label:(track.number?track.number+' - ':'')+track.title,tracks:[track],kind:null});
            return;
        }
        const key=label+(node.kind==='albumByArtist'?'\x1f'+track.date:'');
        if(!groups.has(key)) groups.set(key,{id:node.id+'/'+key,label,tracks:[],kind:next,
            folderDepth:next==='folder'?folderDepth+1:0});
        groups.get(key).tracks.push(track);
    });
    const children=Array.from(groups.values());
    if(node.kind!=='albumByArtist'&&!node.ordered) children.sort((a,b)=>treeCollator.compare(a.label,b.label));
    return children.concat(leaves);
}
function rebuildLibraryTree() {
    const needle=filter.trim().toLocaleLowerCase();
    const tracks=treeTracks.filter(t=>{
        if(libraryMatches&&!libraryMatches.has(t.key))return false;
        if(!needle)return true;
        const scope=librarySearchField?t[librarySearchField]:[t.artist,t.album,t.title,t.genre,t.date,...t.parts].join(' ');
        return String(scope||'').toLocaleLowerCase().includes(needle);
    });
    visibleTree=[];
    const root={id:'library',label:tr('Library'),tracks,count:tracks.length};
    visibleTree.push({node:root,depth:0,branch:true});
    if(!expandedTree.has('library')&&!needle)return;
    const searchExpand=Boolean(needle)&&tracks.length<=100;
    function append(node,depth) {
        const branch=Boolean(node.kind)&&Boolean(node.tracks.length);
        const children=branch&&(depth===1||expandedTree.has(node.id)||searchExpand)?treeChildren(node):null;
        if (children&&depth===1)node.count=children.length;
        visibleTree.push({node,depth,branch});
        if(children&&(expandedTree.has(node.id)||searchExpand))children.forEach(child=>append(child,depth+1));
    }
    treeSections.forEach((section,i)=>{
        const matches=treeItems?branchTracks(section,tracks):[];
        append({id:'library/'+i,label:tr(section[0]),tracks:matches,kind:section[1],count:0,ordered:i>=7},1);
    });
}
const librarySelectionPlaylistName='HiFoo - Library';
function librarySelectionIndex() {
    const index=plman.FindPlaylist(librarySelectionPlaylistName);
    return index>=0 && index<plman.PlaylistCount ? index : -1;
}
// One-time migration only: the previous experimental release installed this
// exact set of native locks. Remove our lock, not any unrelated/user lock.
function releaseLegacyLibraryLock() {
    if(window.GetProperty('HiFoo: Library lock migration completed',false))return;
    const index=librarySelectionIndex();
    if(index<0)return;
    const expected=['AddItems','RemoveItems','ReplaceItems','RenamePlaylist','RemovePlaylist'];
    try {
        const current=plman.GetPlaylistLockedActions(index)||[];
        if(current.length===expected.length&&expected.every(action=>current.includes(action))) {
            plman.SetPlaylistLockedActions(index,[]);
            console.log('HiFoo: removed the previous experimental Library lock.');
        }
        window.SetProperty('HiFoo: Library lock migration completed',true);
    }catch(error){console.log('HiFoo: Library lock migration: '+error);}
}
function openTreeSelection(node,play) {
    if(!node.tracks.length)return;
    const handles=new FbMetadbHandleList(node.tracks.map(track=>track.handle));
    let index=librarySelectionIndex();
    if(index<0)index=plman.CreatePlaylist(plman.PlaylistCount,librarySelectionPlaylistName);
    // The generated view is replaced; no expensive undo snapshot of the whole library.
    plman.ClearPlaylist(index);
    plman.InsertPlaylistItems(index,0,handles);
    plman.ActivePlaylist=index;
    selectPlaylistTrack(index,0);
    if(play)plman.ExecutePlaylistDefaultAction(index,0);
}
function drawLibrary(gr,x,y,w,h) {
    const fullWidth=w; w-=px(12);
    const pad=px(14), row=px(30), searchH=px(35), footerY=y+h-searchH;
    if(h<=searchH||w<px(95))return;
    if(libraryIndexProgress&&!treeItems){text(gr,tr('Indexing library')+'... '+libraryIndexProgress.at+'/'+libraryIndexProgress.total,15,x+pad,y,w-2*pad,row,{color:color.muted});return;}
    const shown=Math.max(0,Math.floor((h-searchH-px(5))/row));
    albumOffset=clamp(albumOffset,0,Math.max(0,visibleTree.length-shown));
    visibleTree.slice(albumOffset,albumOffset+shown).forEach(({node,depth,branch},i)=>{
        const yy=y+i*row, indent=x+pad+px(Math.min(depth,8)*17);
        if(selectedTree===node.id)box(gr,x,yy,w,row,0xff293a48);
        for(let level=0;level<Math.min(depth,8);level++)box(gr,x+pad+px(level*17+7),yy,1,row,0xff344653);
        if(branch) {
            const open=expandedTree.has(node.id);
            text(gr,open?'\u2212':'+',13,indent,yy,px(16),row,{align:'center',color:color.accent});
            area('treeToggle'+i,indent,yy,px(19),row,()=>{
                if(open)expandedTree.delete(node.id);else expandedTree.add(node.id);
                rebuildLibraryTree();window.Repaint();
            }).libraryNode=depth>1?node:null;
        }
        const suffix=node.count===undefined?'':' ('+node.count+')';
        text(gr,node.label+suffix,16,indent+px(21),yy,x+w-pad-indent-px(21),row,
            {bold:depth<=1,color:depth<=1?color.accent:color.text});
        area('treeItem'+i,indent+px(19),yy,x+w-indent-px(19),row,()=>{
            selectedTree=node.id;
            if(node.tracks.length){picked=node.tracks[0].handle;updateDetails(picked);}
            else window.Repaint();
        },()=>{
            if(depth<=1&&branch){
                if(expandedTree.has(node.id))expandedTree.delete(node.id);else expandedTree.add(node.id);
                rebuildLibraryTree();window.Repaint();
            }else openTreeSelection(node,!branch);
        }).libraryNode=depth>1?node:null;
    });
    drawPaneScrollbar(gr,'scrollLibrary',x,y,fullWidth,h-searchH,visibleTree.length,shown,albumOffset,v=>{albumOffset=v;});
    const controlsX=x+w-pad-px(40);
    box(gr,x+pad,footerY,controlsX-x-pad,searchH,searching?0xff334654:color.stripe);
    text(gr,filter||tr('Quick search')+'...',15,x+2*pad,footerY,controlsX-x-3*pad-px(22),searchH,{color:filter?color.text:color.muted});
    area('search',x+pad,footerY,controlsX-x-pad-px(26),searchH,()=>{searching=true;librarySearchField=null;window.Repaint();});
    if(filter||libraryPreset)button(gr,'clear','\u00d7',controlsX-px(28),footerY,px(28),searchH,()=>{
        filter='';libraryPreset=0;librarySearchField=null;refreshLibraryMatches();applyFilter();
    });
    button(gr,'libraryOptions','\u25be',controlsX,footerY,px(38),searchH,showLibraryMenu,libraryPreset!==0);
}
