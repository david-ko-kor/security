/* Browser-local controller. No server or board is connected automatically. */
(function(root){
'use strict';
class GateController {
 constructor({serial=root.navigator?.serial,clock=()=>performance.now()/1000}={}) {
  this.serial=serial;this.clock=clock;this.port=null;this.reader=null;this.writer=null;
  this.simulation=false;this.ready=false;this.distance=null;this.present=false;this.gate='UNKNOWN';this.lamp='RED';this.auto=false;this.detection_id=0;this.streak=0;this.required=3;this.events=[];this.seq=0;this.sensorTime=-Infinity;this.browserTime=-Infinity;this.lastPrediction=-Infinity;this.clearSince=null;this.ack=null;this.decisionStart=null;this.handled=-1;this.note='USB 연결 또는 시뮬레이션을 선택하세요.';this.writeQueue=Promise.resolve();this.disposing=false;this.lastPing=-Infinity;this.pendingWrites=0;
 }
 log(kind,text){this.events.push({id:++this.seq,time:new Date().toLocaleTimeString('ko-KR',{hour12:false}),kind,text});if(this.events.length>500)this.events.shift();}
 async write(command){
  if(this.simulation){if(command==='OPEN'||command==='MANUAL_OPEN'){this.gate='OPEN';this.lamp='GREEN';}if(command==='CLOSE'||command==='AUTO_CLOSE'){this.gate='CLOSED';this.lamp='RED';}if(command==='STOP')this.lamp='RED';if(command!=='PING')this.log('TX',command+' [시뮬레이션]');return;}
  if(!this.writer)throw Error('USB가 연결되지 않았습니다.');
  if(this.pendingWrites>8)throw Error('USB 쓰기 응답이 지연되었습니다.');
  const writer=this.writer;this.pendingWrites++;
  const task=this.writeQueue.then(()=>writer.write(new TextEncoder().encode(command+'\n')));
  this.writeQueue=task.catch(()=>{});try{await task;if(command!=='PING')this.log('TX',command);}finally{this.pendingWrites--;}
 }
 async stop(reason='운전을 중지했습니다.'){
  this.auto=false;this.streak=0;this.clearSince=null;this.ack=null;this.decisionStart=null;this.lamp='RED';this.note=reason;this.log('STOP',reason);
  if(this.ready)try{await this.write('STOP');}catch(_){}
 }
 async connect(mode){
  if(this.port)throw Error('현재 연결을 먼저 해제하세요.');
  if(mode==='SIMULATION'){this.port='SIMULATION';this.simulation=this.ready=true;this.gate='CLOSED';this.distance=40;this.sensorTime=this.clock();this.note='시뮬레이션 · 실제 장치는 움직이지 않습니다.';return;}
  if(!this.serial)throw Error('컴퓨터의 Chrome 또는 Edge에서 HTTPS 주소로 접속하세요. Web Serial을 사용할 수 없습니다.');
  // Must remain inside the Connect button user gesture.
  const port=await this.serial.requestPort();
  try{await port.open({baudRate:115200});}catch(e){throw Error('USB 연결 실패: Arduino IDE 시리얼 모니터와 다른 앱 연결을 닫으세요. '+e.message);}
  this.port=port;this.ready=false;this.simulation=false;this.writer=port.writable.getWriter();this.reader=port.readable.getReader();this.note='V2 펌웨어 응답을 기다립니다…';this.lastPing=-Infinity;this.connectedAt=this.clock();this.readTask=this.readLoop(port,this.reader);this.log('LINK','USB 연결 · 115200 baud');
 }
 async readLoop(port,reader){let partial='';const decoder=new TextDecoder();try{while(this.port===port){const {value,done}=await reader.read();if(done)break;partial+=decoder.decode(value,{stream:true});if(partial.length>4096)throw Error('잘못된 시리얼 데이터');let pos;while((pos=partial.indexOf('\n'))>=0){this.receive(partial.slice(0,pos).trim());partial=partial.slice(pos+1);}}}catch(e){if(!this.disposing)this.log('ERROR','USB 수신 오류: '+e.message);}finally{reader.releaseLock();if(this.reader===reader)this.reader=null;if(this.port===port&&!this.disposing)await this.disconnect('USB가 분리되었습니다. 다시 연결하세요.');}}
 async disconnect(reason='USB 연결을 해제했습니다.'){
  if(this.disposing)return;this.disposing=true;await this.stop(reason);this.ready=false;
  const port=this.port;this.port=null;
  try{await this.reader?.cancel();}catch(_){}
  try{await this.writer?.abort();this.writer?.releaseLock();}catch(_){}
  this.writer=null;this.writeQueue=Promise.resolve();
  try{if(port&&port!=='SIMULATION')await port.close();}catch(_){}
  this.simulation=false;this.distance=null;this.present=false;this.gate='UNKNOWN';this.disposing=false;
 }
 cancelClear(){this.clearSince=null;}
 receive(line){const now=this.clock();
  if(line==='READY:AI_GATE_V2'){const reboot=this.ready;this.ready=true;this.auto=false;this.clearSince=null;this.ack=null;this.note='V2 펌웨어 확인 완료';this.log('READY',this.note);if(reboot)this.note='보드가 재시작되었습니다. 운전 재개를 확인하세요.';return;}
  if(line.startsWith('DIST:')){const d=Number(line.slice(5));if(Number.isFinite(d)&&d>=2&&d<=400){this.distance=d;this.sensorTime=now;if(d<25)this.cancelClear();}return;}
  if(line==='SENSOR_INVALID'){this.distance=null;this.streak=0;this.cancelClear();return;}
  if(line==='PRESENT:0'||line==='PRESENT:1'){const p=line.endsWith('1');if(p&&!this.present){this.detection_id++;this.streak=0;this.decisionStart=null;this.cancelClear();this.log('DETECT','15cm 이내 접근 감지');}this.present=p;if(!p){this.streak=0;this.decisionStart=null;}return;}
  if(line.startsWith('STATE:')){const s=line.slice(6);if(['CLOSED','OPEN','OPENING','CLOSING','HOLD'].includes(s)){if(s!==this.gate)this.log('STATE',s);this.gate=s;if(this.ack?.[0]===s)this.ack=null;}return;}
  if(line==='EVENT:REOPEN'){this.cancelClear();this.ack=['OPEN',now];this.note='재감지: 다시 여는 중입니다.';return;}
  if(line==='EVENT:CLOSE_BLOCKED'){this.cancelClear();this.ack=null;this.note='보드에서 닫기를 보류했습니다.';return;}
  if(line==='LAMP:RED'||line==='LAMP:GREEN'){this.lamp=line.slice(5);return;}
  if(line.startsWith('ERR:')||line.startsWith('FAULT:')){void this.stop('보드 응답: '+line);}
 }
 heartbeat(data){this.camera=data.camera===true;this.model=data.model===true;this.browserTime=this.clock();if(this.auto&&!(this.camera&&this.model))void this.stop('모델 또는 카메라가 해제되었습니다.');}
 async start(data){
  if(!this.ready||this.gate!=='CLOSED')throw Error('Arduino 연결 및 닫힘 상태를 확인하세요.');
  if(this.clock()-this.browserTime>2||!this.camera||!this.model)throw Error('모델과 카메라를 준비하세요.');
  const t=Number(data.threshold),f=Number(data.frames);if(!data.label||!Number.isFinite(t)||t<.5||t>.999||!Number.isInteger(f)||f<1||f>10)throw Error('판단 설정을 확인하세요.');
  this.allowLabel=data.label;this.threshold=t;this.required=f;this.streak=0;this.clearSince=null;this.decisionStart=null;this.handled=this.detection_id-1;
  await this.write('PING');await this.write('ARM');this.auto=true;this.note='자동 대기 중 · 접근을 기다립니다.';
 }
 async prediction(d){const now=this.clock();if(!this.auto||d.detection_id!==this.detection_id)return;
  if(!this.present||this.distance===null||now-this.sensorTime>1.2){this.streak=0;return;}
  if(this.gate!=='CLOSED'||this.handled===this.detection_id||this.ack)return;
  if(this.decisionStart===null)this.decisionStart=now;
  if(now-this.decisionStart>5){this.handled=this.detection_id;this.streak=0;this.note='5초 내 통과 조건 미충족 · 이탈 후 다시 접근하세요.';return;}
  if(now-this.lastPrediction>1.2)this.streak=0;this.lastPrediction=now;
  const p=Number(d.probability);this.streak=d.label===this.allowLabel&&Number.isFinite(p)&&p>=this.threshold&&p<=1?this.streak+1:0;
  if(this.streak>=this.required){this.handled=this.detection_id;this.ack=this.simulation?null:['OPEN',now];await this.write('OPEN');this.note='통과 허용 · 열기 명령 전송';this.log('ALLOW',this.allowLabel);}
 }
 async manual(command){if(!this.ready)throw Error('먼저 연결하세요.');if(!['MANUAL_OPEN','CLOSE'].includes(command))throw Error('잘못된 명령');await this.stop('수동 제어 · 자동 운전 중지');this.ack=this.simulation?null:[command==='CLOSE'?'CLOSED':'OPEN',this.clock()];await this.write(command);}
 async tick(){const now=this.clock();
  if(this.simulation)this.sensorTime=now;
  if(this.port&&!this.simulation&&now-this.lastPing>.8){this.lastPing=now;await this.write(this.ready?'PING':'HELLO');}
  if(this.port&&!this.ready&&now-this.connectedAt>8)this.note='V2 코드 응답이 없습니다. UNO 코드 업로드와 115200 baud를 확인하세요.';
  if(this.auto&&(now-this.browserTime>2.5||now-this.sensorTime>2)){await this.stop('카메라 또는 센서 응답 지연으로 운전을 중지했습니다.');return;}
  if(this.ack&&now-this.ack[1]>4){this.gate='UNKNOWN';await this.stop('장치 동작 응답을 확인하지 못했습니다.');return;}
  const clear=this.auto&&this.gate==='OPEN'&&!this.ack&&!this.present&&this.distance!==null&&this.distance>=25&&now-this.sensorTime<1.2;
  if(!clear){this.cancelClear();return;}if(this.clearSince===null)this.clearSince=now;
  if(now-this.clearSince>=2){this.clearSince=null;this.ack=this.simulation?null:['CLOSED',now];await this.write('AUTO_CLOSE');this.note='물체 이탈 2초 확인 · 자동 닫기';this.log('AUTO_CLOSE',this.note);}
 }
 snapshot(){const fresh=this.clock()-this.sensorTime<1.2;return {connected:!!this.port,ready:this.ready,simulation:this.simulation,distance:fresh?this.distance:null,present:this.present&&fresh&&this.distance!==null,gate:this.gate,lamp:this.lamp,auto:this.auto,note:this.note,streak:this.streak,required:this.required,detection_id:this.detection_id,close_remaining:this.clearSince===null?null:Math.max(0,2-(this.clock()-this.clearSince)),events:this.events.slice(-100)};}
 async api(path,data={}){switch(path){
  case '/api/config':return {token:'browser-local'};
  case '/api/status':return this.snapshot();
  case '/api/ports':return {ports:[{device:'USB',description:'연결 버튼에서 USB 포트 선택'}]};
  case '/api/connect':await this.connect(data.port);break;
  case '/api/disconnect':await this.disconnect();break;
  case '/api/heartbeat':this.heartbeat(data);break;
  case '/api/start':await this.start(data);break;
  case '/api/stop':await this.stop();break;
  case '/api/prediction':await this.prediction(data);break;
  case '/api/manual':await this.manual(data.command);break;
  case '/api/simulate':if(!this.simulation)throw Error('시뮬레이션 모드가 아닙니다.');this.receive('DIST:'+(data.present?10:40));this.receive('PRESENT:'+(data.present?1:0));break;
  default:throw Error('지원하지 않는 요청');}return this.snapshot();}
}
if(typeof module!=='undefined')module.exports={GateController};else root.GateController=GateController;
})(globalThis);
