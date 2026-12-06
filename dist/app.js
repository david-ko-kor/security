'use strict';
const $ = id => document.getElementById(id);
const client = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
let token='', tmModel=null, stream=null, system=null, scores=[], predictionBusy=false, statusBusy=false;
let inFlightPrediction=null;
const autoPolicy=new AIGateAutoPolicy(window.sessionStorage);
let autoStarting=false;
let epoch=0, modelBusy=false, cameraBusy=false, connecting=false, serverOK=false, lastNotice='';
const gateNames={UNKNOWN:'확인 전',CLOSED:'닫힘',OPEN:'열림',OPENING:'열리는 중',CLOSING:'닫히는 중',HOLD:'중간 위치 유지'};
function notice(text,error=false){lastNotice=text;$('notice').textContent=text;$('notice').classList.toggle('error',error)}
const controller=new GateController();
async function api(path,data){return controller.api(path,data)}
let tickBusy=false;
setInterval(async()=>{if(tickBusy)return;tickBusy=true;try{await controller.tick()}catch(e){controller.auto=false;controller.ready=false;controller.note='USB 통신 오류: '+e.message;controller.log('ERROR',controller.note);autoPolicy.pause();void controller.disconnect(controller.note);}finally{tickBusy=false}},100);

function guard(fn){return async(...args)=>{try{await fn(...args)}catch(e){notice(e.message,true)}}}
function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function readyUI(){const auto=!!system?.auto,ready=!!system?.ready;
 $('resume').hidden=!autoPolicy.paused;
 $('resume').disabled=!serverOK||!tmModel||!stream||!ready||autoStarting||system?.gate!=='CLOSED';
 $('openGate').disabled=!ready||connecting;$('closeGate').disabled=!ready||connecting;
 $('connect').disabled=!!system?.connected||connecting;$('disconnect').disabled=!system?.connected||connecting;
 $('cameraOff').disabled=!stream;$('cameraOn').disabled=cameraBusy||auto;$('cameraDevice').disabled=auto||cameraBusy;
 $('loadModel').disabled=modelBusy||auto;$('loadFiles').disabled=modelBusy||auto;$('modelURL').disabled=modelBusy||auto;$('modelFiles').disabled=modelBusy||auto;
 $('allowClass').disabled=!tmModel||auto;$('threshold').disabled=auto;$('frames').disabled=auto;
 const missing=[];if(!tmModel)missing.push('모델');if(!stream)missing.push('카메라');if(!ready)missing.push('Arduino');
 $('readiness').textContent=auto?'자동 대기·운전 중입니다. 설정 변경은 운전 중지 후 가능합니다.':autoPolicy.paused?(system?.gate!=='CLOSED'?'운전 중지 상태입니다. 차단바를 닫고 상단의 운전 재개를 누르세요.':'운전 중지 상태입니다. 준비 후 상단의 운전 재개를 누르세요.'):missing.length?missing.join(' · ')+'를 준비하면 자동으로 대기합니다.':system?.gate!=='CLOSED'?'먼저 수동 닫기로 차단바를 닫으세요.':'준비 완료 · 자동 대기로 전환 중입니다.';
 queueMicrotask(()=>maybeActivate());
}
function renderBars(){const root=$('bars');root.replaceChildren();if(!tmModel){root.append(element('p','모델을 불러오면 클래스별 점수가 표시됩니다.','help'));return}const values=scores.length?scores:tmModel.getClassLabels().map(className=>({className,probability:0}));for(const p of values){const row=element('div',undefined,'bar'+(p.className===$('allowClass').value?' allow':'')),head=element('div',undefined,'barLabel'),track=element('div',undefined,'track'),fill=element('div',undefined,'fill');head.append(element('span',p.className),element('span',(p.probability*100).toFixed(1)+'%'));fill.style.width=Math.max(0,Math.min(100,p.probability*100))+'%';track.append(fill);row.append(head,track);root.append(row)}}
let lastEvent=0;
function renderSystem(s){
 if(system?.auto&&!s.auto&&!autoStarting)autoPolicy.pause();
 system=s;serverOK=true;
 $('boardStatus').textContent=s.ready?'연결됨':s.connected?'펌웨어 확인 중':'미연결';$('boardStatus').classList.toggle('good',s.ready);
 $('modeBadge').textContent=s.simulation?'시뮬레이션 · 실제 장치 아님':s.ready?'Arduino USB 연결됨':s.connected?'전용 코드 확인 필요':'장치 연결 대기';$('modeBadge').classList.toggle('demo',s.simulation);
 $('runState').textContent=s.auto?'자동 대기·운전':autoPolicy.paused?'운전 중지':'준비 중';$('runState').classList.toggle('running',s.auto);
 $('distance').replaceChildren(document.createTextNode(s.distance===null?'— ':s.distance.toFixed(1)+' '),element('small','cm'));
 $('presence').textContent=s.present?'접근 감지':'대기';$('gateBadge').textContent=gateNames[s.gate]||s.gate;
 $('barrier').style.transform=s.gate==='OPEN'?'rotate(-62deg)':s.gate==='OPENING'?'rotate(-35deg)':s.gate==='HOLD'?'rotate(-30deg)':'rotate(0deg)';
 $('redLamp').classList.toggle('on',s.ready&&s.lamp==='RED');$('greenLamp').classList.toggle('on',s.ready&&s.lamp==='GREEN');
 $('sceneCaption').textContent=s.ready?(s.simulation?'시뮬레이션 · ':'')+(gateNames[s.gate]||s.gate):'Arduino 연결 대기';
 $('closeCountdown').hidden=s.close_remaining===null||s.close_remaining===undefined;$('closeCountdown').textContent=s.close_remaining!==null&&s.close_remaining!==undefined?'자동 닫기까지 '+s.close_remaining.toFixed(1)+'초 · 재감지 시 취소':'';$('streak').textContent=s.streak+' / '+s.required;$('boardNote').textContent=s.note.includes('수동 시험 또는 자동 운전을 시작')?'전용 Arduino 코드 확인 완료. 모델과 카메라가 준비되면 자동으로 대기합니다.':s.note;$('simulationTools').hidden=!s.simulation;
 if(s.events.length&&s.events[s.events.length-1].id!==lastEvent){lastEvent=s.events[s.events.length-1].id;$('log').replaceChildren();for(const e of [...s.events].reverse()){const row=element('div',undefined,'entry'+(['ERROR','FAULT'].includes(e.kind)?' error':''));row.append(element('time',e.time),element('span',e.kind,'kind'),element('span',e.text));$('log').append(row)}}
 readyUI();
}
async function refresh(){if(statusBusy)return;statusBusy=true;try{renderSystem(await api('/api/status'))}catch(e){serverOK=false;epoch++;autoPolicy.pause();if(system)system.auto=false;readyUI();notice('서버에 연결할 수 없습니다. 실행 창이 열려 있는지 확인하세요.',true)}finally{statusBusy=false}}
async function heartbeat(){if(!token)return;await api('/api/heartbeat',{client,model:!!tmModel,camera:!!stream})}
async function stop(reason){autoPolicy.pause();epoch++;if(token)renderSystem(await api('/api/stop',{}));if(reason)notice(reason)}
async function prepareModel(loader){
 if(modelBusy||system?.auto)return;
 modelBusy=true;epoch++;readyUI();notice('모델을 불러오는 중입니다…');
 let candidate=null;
 try{
  if(!window.tmImage||!window.tf)throw Error('AI 라이브러리를 읽지 못했습니다. vendor 파일을 확인하세요.');
  candidate=await loader();
  const labels=candidate.getClassLabels();
  if(!labels.length||new Set(labels).size!==labels.length)throw Error('모델의 클래스 이름이 없거나 중복되어 있습니다.');
  // Do not free weights still used by an asynchronous inference.
  if(inFlightPrediction)await inFlightPrediction.catch(()=>{});
  const previous=tmModel;tmModel=candidate;candidate=null;scores=[];
  $('allowClass').replaceChildren(...labels.map(name=>{const o=element('option',name);o.value=name;return o}));
  if(labels.includes('FACE_A'))$('allowClass').value='FACE_A';else if(labels.includes('BLUE'))$('allowClass').value='BLUE';
  $('modelStatus').textContent=labels.length+'개 클래스';$('modelStatus').classList.add('good');
  renderBars();notice('모델을 불러왔습니다. 통과 허용 클래스를 확인하세요.');
  AIGateModelLifecycle.disposeModel(previous);
 }catch(error){
  AIGateModelLifecycle.disposeModel(candidate);
  throw error;
 }finally{modelBusy=false;readyUI()}
}
$('loadModel').onclick=guard(()=>prepareModel(async()=>{const raw=$('modelURL').value.trim();let url;try{url=new URL(raw)}catch{throw Error('티처블 머신 모델 URL을 입력하세요.')}if(url.protocol!=='https:'||url.hostname!=='teachablemachine.withgoogle.com'||!/^\/models\/[A-Za-z0-9_-]+\/?(?:model\.json)?$/.test(url.pathname))throw Error('https://teachablemachine.withgoogle.com/models/모델ID/ 형식의 이미지 모델 URL을 넣으세요.');const base=url.origin+url.pathname.replace(/model\.json$/,'').replace(/\/?$/,'/');return tmImage.load(base+'model.json',base+'metadata.json')}));
$('loadFiles').onclick=guard(()=>prepareModel(async()=>{const files=[...$('modelFiles').files],model=files.find(f=>f.name==='model.json'),meta=files.find(f=>f.name==='metadata.json'),weights=files.find(f=>f.name==='weights.bin');if(!model||!meta||!weights)throw Error('model.json, metadata.json, weights.bin을 함께 선택하세요.');return tmImage.loadFromFiles(model,weights,meta)}));
function rect(){const v=$('video'),p=$('cameraView');if(!v.videoWidth)return;const scale=Math.min(p.clientWidth/v.videoWidth,p.clientHeight/v.videoHeight),size=Math.min(v.videoWidth,v.videoHeight)*scale;Object.assign($('frameGuide').style,{width:size+'px',height:size+'px',left:(p.clientWidth-size)/2+'px',top:(p.clientHeight-size)/2+'px'})}
async function cameraOff(){epoch++;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$('video').srcObject=null;$('cameraEmpty').hidden=false;$('frameGuide').hidden=true;$('cameraLabel').hidden=true;$('cameraStatus').textContent='꺼짐';$('cameraStatus').classList.remove('good');scores=[];$('topClass').textContent='—';$('topScore').textContent='—';renderBars();readyUI();try{await stop('카메라와 자동 운전을 중지했습니다.')}finally{await heartbeat().catch(()=>{})}}
async function cameraOn(){if(cameraBusy)return;if(!navigator.mediaDevices)throw Error('컴퓨터의 Chrome 또는 Edge에서 HTTPS 주소로 접속하고 카메라 권한을 허용하세요.');cameraBusy=true;readyUI();try{if(system?.auto)await stop();epoch++;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;const id=$('cameraDevice').value;const candidate=await navigator.mediaDevices.getUserMedia({video:id?{deviceId:{exact:id}}:{width:{ideal:640},height:{ideal:480}},audio:false});stream=candidate;const track=stream.getVideoTracks()[0];track.onended=()=>guard(cameraOff)();$('video').srcObject=stream;await $('video').play();$('cameraEmpty').hidden=true;$('frameGuide').hidden=false;$('cameraLabel').hidden=false;$('cameraStatus').textContent='켜짐';$('cameraStatus').classList.add('good');const devices=await navigator.mediaDevices.enumerateDevices();$('cameraDevice').replaceChildren(...devices.filter(d=>d.kind==='videoinput').map((d,i)=>{const o=element('option',d.label||'카메라 '+(i+1));o.value=d.deviceId;return o}));$('cameraDevice').value=track.getSettings().deviceId;rect();$('video').style.transform=$('mirror').checked?'scaleX(-1)':'';notice('카메라가 준비되었습니다.');await heartbeat()}catch(e){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;throw e}finally{cameraBusy=false;readyUI()}}
$('cameraOn').onclick=guard(cameraOn);$('cameraOff').onclick=guard(cameraOff);$('cameraDevice').onchange=guard(cameraOn);$('video').onloadedmetadata=rect;window.addEventListener('resize',rect);
$('mirror').onchange=guard(async()=>{epoch++;if(system?.auto)await stop('좌우 반전 설정 변경으로 자동 운전을 중지했습니다.');$('video').style.transform=$('mirror').checked?'scaleX(-1)':''});
function canvasFrame(){const video=$('video');if(!video.videoWidth||video.readyState<2)return null;const size=Math.min(video.videoWidth,video.videoHeight),canvas=$('inferenceCanvas'),ctx=canvas.getContext('2d');ctx.save();ctx.clearRect(0,0,224,224);if($('mirror').checked){ctx.translate(224,0);ctx.scale(-1,1)}ctx.drawImage(video,(video.videoWidth-size)/2,(video.videoHeight-size)/2,size,size,0,0,224,224);ctx.restore();return canvas}
async function infer(){if(predictionBusy||modelBusy||!tmModel||!stream)return;const canvas=canvasFrame();if(!canvas)return;const version=epoch,model=tmModel,detected=system?.detection_id;predictionBusy=true;try{inFlightPrediction=model.predict(canvas,false);const result=await inFlightPrediction;if(version!==epoch||model!==tmModel||!stream)return;scores=result;renderBars();const best=[...result].sort((a,b)=>b.probability-a.probability)[0];$('topClass').textContent=best.className;$('topScore').textContent=(best.probability*100).toFixed(1)+'%';if(system?.auto&&system.present&&system.gate==='CLOSED'){const s=await api('/api/prediction',{client,detection_id:detected,label:best.className,probability:best.probability});if(version===epoch)renderSystem(s)}}catch(e){if(version===epoch){if(system?.auto)await stop('AI 예측 오류로 자동 운전을 중지했습니다.');notice('예측 오류: '+e.message,true)}}finally{inFlightPrediction=null;predictionBusy=false}}
async function ports(){const j=await api('/api/ports'),previous=$('port').value;$('port').replaceChildren(element('option','포트를 선택하세요'));$('port').firstChild.value='';for(const p of j.ports){const o=element('option',p.device+' · '+p.description);o.value=p.device;$('port').append(o)}const sim=element('option','시뮬레이션 (보드 없이 화면 시험)');sim.value='SIMULATION';$('port').append(sim);if([...$('port').options].some(o=>o.value===previous))$('port').value=previous;else $('port').value='USB'}
$('refreshPorts').onclick=guard(ports);
$('connect').onclick=guard(async()=>{const port=$('port').value;if(!port)throw Error('USB 포트 또는 시뮬레이션을 선택하세요.');connecting=true;readyUI();try{renderSystem(await api('/api/connect',{port}));notice(port==='SIMULATION'?'시뮬레이션 시작. 실제 장치는 작동하지 않습니다.':'보드 재시작을 기다립니다. 전용 코드가 아니면 펌웨어 확인 중으로 남습니다.')}finally{connecting=false;readyUI()}});
$('disconnect').onclick=guard(async()=>{autoPolicy.pause();epoch++;renderSystem(await api('/api/disconnect',{}));notice('Arduino 연결을 해제했습니다.')});
$('threshold').oninput=()=>{$('thresholdText').textContent=$('threshold').value+'%'};$('allowClass').onchange=renderBars;
async function maybeActivate(){
 const eligible={server:serverOK,token:!!token,model:!!tmModel,camera:!!stream,
  board:!!system?.ready,closed:system?.gate==='CLOSED',label:!!$('allowClass').value,
  running:!!system?.auto,busy:autoStarting||modelBusy||cameraBusy||connecting};
 if(!autoPolicy.shouldStart(eligible))return;
 autoStarting=true;readyUI();
 try{
  await heartbeat();
  // An operator can press Stop while the heartbeat request is pending.
  if(autoPolicy.paused||!stream||!tmModel||!system?.ready)return;
  const state=await api('/api/start',{client,label:$('allowClass').value,threshold:Number($('threshold').value)/100,frames:Number($('frames').value)});
  if(autoPolicy.paused){await api('/api/stop',{});return;}
  renderSystem(state);
  notice('준비가 완료되어 자동 대기합니다. 접근 감지와 AI 확인 후 열리고, 물체 이탈 2초 뒤 닫힙니다.');
 }catch(e){autoPolicy.pause();notice('자동 대기 전환 실패: '+e.message+' · 준비 상태를 확인한 뒤 운전 재개를 누르세요.',true);}
 finally{autoStarting=false;readyUI();}
}
$('resume').onclick=guard(async()=>{autoPolicy.resume();await maybeActivate();readyUI()});
$('stop').onclick=guard(()=>stop('운전을 중지했습니다. 다시 작동하려면 운전 재개를 누르세요.'));
$('openGate').onclick=guard(async()=>{autoPolicy.pause();epoch++;renderSystem(await api('/api/manual',{command:'MANUAL_OPEN'}));notice('수동 열기 명령을 보냈습니다.')});
$('closeGate').onclick=()=>$('closeConfirm').showModal();$('cancelClose').onclick=()=>$('closeConfirm').close();$('confirmClose').onclick=guard(async()=>{$('closeConfirm').close();autoPolicy.pause();epoch++;renderSystem(await api('/api/manual',{command:'CLOSE'}));notice('수동 닫기 명령을 보냈습니다.')});
$('simNear').onclick=guard(async()=>renderSystem(await api('/api/simulate',{present:true})));$('simFar').onclick=guard(async()=>renderSystem(await api('/api/simulate',{present:false})));
async function init(){try{const config=await api('/api/config');token=config.token;await ports();await refresh();await heartbeat();notice('모델·카메라·Arduino를 연결하면 별도 시작 버튼 없이 자동으로 대기합니다.')}catch(e){notice(e.message,true)}readyUI()}
setInterval(refresh,500);setInterval(()=>heartbeat().catch(()=>{}),800);setInterval(()=>infer().catch(e=>notice(e.message,true)),250);
window.addEventListener('pagehide',()=>{controller.auto=false;void controller.write('STOP').catch(()=>{});if(stream)stream.getTracks().forEach(t=>t.stop());});
document.addEventListener('visibilitychange',()=>{if(document.hidden){autoPolicy.pause();void stop('탭을 벗어나 운전을 중지했습니다. 돌아온 후 운전 재개를 누르세요.');}});
document.getElementById('saveLog').onclick=e=>{e.preventDefault();const rows=[['시간','종류','내용'],...controller.events.map(v=>[v.time,v.kind,v.text])];const csv='\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='gate_log.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
init();
