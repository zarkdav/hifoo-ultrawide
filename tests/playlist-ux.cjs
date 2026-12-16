const vm=require('vm'),fs=require('fs'),assert=require('assert'),path=require('path');
const root=path.join(__dirname,'..','src'),s=n=>fs.readFileSync(path.join(root,n),'utf8');
const pick=(code,a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
const lists=[{name:'HiFoo - Library',items:['old'],locks:['AddItems','RemoveItems','ReplaceItems','RenamePlaylist','RemovePlaylist']},{name:'Favorites',items:['keep'],locks:[]},{name:'Automatic',items:[],locks:['AddItems'],auto:true}];
let active=0,lockChanges=0,props={},played=null,removed=0;
class Handles extends Array{constructor(x){super();this.push(...x)}get Count(){return this.length;}}
const plman={get ActivePlaylist(){return active},set ActivePlaylist(v){active=v},get PlaylistCount(){return lists.length},FindPlaylist:n=>lists.findIndex(l=>l.name===n),IsAutoPlaylist:i=>!!lists[i].auto,GetPlaylistLockedActions:i=>lists[i].locks,SetPlaylistLockedActions:(i,v)=>{lockChanges++;lists[i].locks=[...v]},GetPlaylistItems:i=>new Handles(lists[i].items),PlaylistItemCount:i=>lists[i].items.length,UndoBackup(){},ClearPlaylistSelection(){},SetPlaylistSelection(){},SetPlaylistFocusItem(){},ClearPlaylist:i=>{assert(!lists[i].locks.includes('RemoveItems'));lists[i].items=[]},InsertPlaylistItems:(i,b,items)=>{assert(!lists[i].locks.includes('AddItems'));lists[i].items.splice(b,0,...items)},RemovePlaylistSelection:i=>{removed++;lists[i].items.splice(0,1)},ExecutePlaylistDefaultAction:(i,j)=>played=[i,j]};
const ctx=vm.createContext({console,plman,FbMetadbHandleList:Handles,playlist:new Handles(lists[0].items),selectedTrack:0,picked:null,updateDetails(){},window:{GetProperty:(k,d)=>props[k]??d,SetProperty:(k,v)=>props[k]=v,Repaint(){}},rightTab:5,PLAYLISTS:5,rightPane:{x:100,y:0,w:100,h:200},trackPane:{x:0,y:0,w:100,h:200},areas:[{id:'playlistRow0',x:100,y:0,w:100,h:30},{id:'playlistRow1',x:100,y:30,w:100,h:30},{id:'playlistRow2',x:100,y:60,w:100,h:30}],contains:(r,x,y)=>r&&x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h,tr:s=>s});
vm.runInContext(pick(s('library-tree.js'),'const librarySelectionPlaylistName','function drawLibrary')+'\n'+pick(s('hifoo-controls.js'),'let trackSelection=','function showTrackMenu')+'\n'+pick(s('hifoo-controls.js'),'function isLibraryPlaylist','function playlistLabel')+'\n'+pick(s('hifoo-controls.js'),'function playlistDropAt','function finishPlaylistDrag')+'\n'+pick(s('hifoo-theme.js'),'function externalDropTarget','function on_playlists_changed'),ctx);
const run=s=>vm.runInContext(s,ctx);
run('releaseLegacyLibraryLock()');assert.equal(lockChanges,1);assert.equal(lists[0].locks.length,0);run('releaseLegacyLibraryLock()');assert.equal(lockChanges,1);
assert.equal(run('canAddToPlaylist(0)'),false);assert.equal(run('canAddToPlaylist(1)'),true);assert.equal(run('canAddToPlaylist(2)'),false);
assert.equal(run('externalDropTarget(25,25)'),-2);assert.equal(run('externalDropTarget(125,15)'),-2);assert.equal(run('externalDropTarget(125,45)'),1);assert.equal(run('externalDropTarget(125,75)'),-2);
assert.equal(run('playlistDropAt({id:"playlistRow0",y:0,h:30},10,{kind:"track",playlist:1,item:0})'),null);
assert.equal(run('playlistDropAt({id:"playlistRow1",y:30,h:30},40,{kind:"track",playlist:0,item:0}).kind'),'copy');
assert.equal(run('playlistDropAt({id:"track0",y:0,h:30},10,{kind:"track",playlist:0,item:0}).kind'),'track');
run('openTreeSelection({tracks:[{handle:"one"},{handle:"two"}]},false)');assert.deepEqual(lists[0].items,['one','two']);
run('openTreeSelection({tracks:[{handle:"three"}]},true)');assert.deepEqual(lists[0].items,['three']);assert.deepEqual(played,[0,0]);assert.equal(lockChanges,1);
assert.equal(run('playlist=plman.GetPlaylistItems(0); selectPlaylistTrack(0,0);copyTrackToPlaylist(0,0,1)'),true);assert.deepEqual(lists[1].items,['keep','three']);assert.equal(run('copyTrackToPlaylist(0,0,0)'),false);
assert.equal(run('removeCurrentTrack(0)'),false);assert.equal(removed,0);active=1;ctx.playlist=plman.GetPlaylistItems(1);assert.equal(run('selectPlaylistTrack(1,0);removeCurrentTrack(1)'),true);assert.equal(removed,1);
ctx.action={};run('on_drag_drop(action,125,15)');assert.equal(ctx.action.Effect,0);run('on_drag_drop(action,125,45)');assert.equal(ctx.action.Playlist,1);assert.equal(ctx.action.Effect,1);
console.log('PASS: one-time legacy lock migration; Library cannot be manually edited through HiFoo; generated Library replacement/copy; ordinary playlist removal, drag targets and reorder eligibility.');

active=1;ctx.playlist=new Handles(['a','b','c','d','e']);
run('selectPlaylistTrack(1,1);selectPlaylistTrack(1,3,"toggle");selectPlaylistTrack(1,1,"preserve")');assert.equal(run('Array.from(trackSelection).join(",")'),'1,3');
run('selectPlaylistTrack(1,4,"range")');assert.equal(run('Array.from(trackSelection).join(",")'),'3,4');
