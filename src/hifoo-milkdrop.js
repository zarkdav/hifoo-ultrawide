const milkStem=spectrumPath+'milkdrop-'+window.ID;
let milkStarted=false, milkRect='', milkCommandNumber=0, milkStatus='', milkLocked=true, milkPoll=0;

function updateMilkRect(rect) {
    const desired=rect && visualMode===2 && !miniPlayer ? rect.map(Math.round).join(',') : 'hide';
    if(desired!==milkRect) {
        milkRect=desired;
        utils.WriteTextFile(milkStem+'.rect',desired);
    }
    if(desired==='hide' || milkStarted) return;
    milkStarted=true;
    utils.WriteTextFile(milkStem+'.state','starting');
    if(!shell) shell=new ActiveXObject('WScript.Shell');
    shell.Run('"'+spectrumPath+'MilkDropDock.exe" '+window.ID+' "'+milkStem+'"',0,false);
    milkPoll=setInterval(()=>{
        let status='';
        try {status=utils.ReadTextFile(milkStem+'.state');} catch(e) {}
        if(status!==milkStatus) {
            milkStatus=status;
            if(status.startsWith('open-needed') && !fb.RunMainMenuCommand('View/Visualizations/MilkDrop')) milkStatus='window-unavailable';
            const fields=status.split(/\r?\n/);
            milkLocked=fields[1]==='1'?true:fields[1]==='0'?false:null;
            window.RepaintRect(0,px(topHeight),width,px(42));
        }
    },500);
}
function milkCommand(action) {
    if(!milkStarted || (!milkStatus.startsWith('ready') && !milkStatus.startsWith('native-ready'))) return;
    if(milkLocked===true && (action==='previous'||action==='next')) return;
    const sequence=String(++milkCommandNumber).padStart(8,'0');
    utils.WriteTextFile(milkStem+'.command-'+sequence+'.txt',action);
}
function drawMilkControls(gr,x,y,w,h) {
    const actions=['previous','next','lock','fullscreen'];
    const icons=['milkPrevious','milkNext','milkLock','milkFullscreen'];
    const cell=w/4;
    for(let i=0;i<4;i++) {
        const xx=Math.round(x+i*cell), ww=Math.round(x+(i+1)*cell)-xx, id='milkControl'+i;
        const disabled=i<2 && milkLocked===true;
        if(hover===id && !disabled) box(gr,xx,y,ww,h,0xff1d303e);
        drawPanelGlyph(gr,icons[i],xx,y,ww,h,0,disabled?0xff3b505d:i===2&&milkLocked?color.accent:0xff7294a8);
        area(id,xx,y,ww,h,()=>milkCommand(actions[i]));
    }
}
function milkTooltip(id) {
    const labels=['Previous preset','Next preset',milkLocked===null?'Toggle preset lock':milkLocked?'Unlock preset':'Lock preset','Fullscreen'];
    if(milkLocked===true && (id==='milkControl0'||id==='milkControl1')) return 'Unlock preset to change it';
    const notice=milkStatus.split(/\r?\n/)[3];
    if(notice) return notice;
    return labels[Number(id.slice(-1))]||'MilkDrop';
}
