const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const source=fs.readFileSync(path.join(__dirname,'..','src','hifoo-theme.js'),'utf8');
const code=source.slice(source.indexOf('function decodeMeterFrame'),source.indexOf('function readFrame'));
const frame=[...Array(96).fill(6),...Array(480).fill(5000),50,50,1,100,200,300,400];
let reads=0,requests=0,observations=0,fallbacks=0;
class Request {constructor(){this.readyState=0;this.status=200;}setProxy(){}setTimeouts(){}open(){this.readyState=1;}setRequestHeader(){}send(){requests++;this.responseText=frame.map((v,i)=>i===578?requests:v).join(',');this.readyState=4;}waitForResponse(){return true;}abort(){this.readyState=0;}}
const ipc={url:'',request:null,pending:false,sent:0,nextDiscovery:0,started:100,lastGood:0,frame:null,peaks:null,fallback:false};
const ctx=vm.createContext({meterIpc:ipc,spectrumRequested:true,meterEndpoint:'descriptor',utils:{ReadTextFile(){reads++;return '12345,0123456789abcdef0123456789abcdef';}},ActiveXObject:Request,recordMeterObservation(){observations++;},meterTrace(){},resetMeterRequest(){ipc.pending=false;ipc.request=null;},startLegacyMeters(){fallbacks++;ipc.fallback=true;},valid:frame.join(',')});
vm.runInContext(code,ctx);
assert.equal(vm.runInContext('decodeMeterFrame(valid).frame.length',ctx),579);
assert.equal(vm.runInContext('decodeMeterFrame(valid).peaks.length',ctx),4);
assert.equal(vm.runInContext('decodeMeterFrame("1,2,3")',ctx),null);
for(let i=0;i<101;i++)vm.runInContext(`pollMeterIpc(${100+i*16})`,ctx);
assert.equal(reads,1);assert.equal(requests,101);assert.equal(observations,100);assert.equal(fallbacks,0);assert.equal(ipc.peaks[3],400);
assert.equal(vm.runInContext('liveMeterPacket(1700)',ctx),true);
console.log('PASS: 100 IPC packets, descriptor read once, no repeated file reads; spectrum/peak payload validation.');
