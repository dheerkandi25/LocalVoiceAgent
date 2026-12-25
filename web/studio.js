import {asBase64, prepare, record, enablePlayback, canStream, closePlayback, playStream} from './audio.js';
import {icon, drawStudio} from './art.js';

const $ = id => document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach(el => el.append(icon(el.dataset.icon)));
drawStudio($('art'));
const playback = new Audio();
let modelsReady = false, sample = null, active = false, live = false, mode = 'idle';
let task, recorder, playing, stopPlayback;
const history = [], clips = new Set();
const time = seconds => '0:' + String(Math.floor(seconds)).padStart(2,'0');
const statusText = {loading:'Reading clip…', reference:'Transcribing sample…', opening:'Opening microphone…',
  recording:'Recording', listening:'Listening', recognizing:'Listening back…', thinking:'Writing a reply…',
  generating:'Generating speech…', speaking:'Speaking', replaying:'Playing audio'};
const isBusy = () => mode !== 'idle';

function notice(id, text='') {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function update(next=mode) {
  mode = next;
  const busy = isBusy();
  const capturing = mode === 'recording';
  const listening = mode === 'listening';
  const ready = active && modelsReady;
  $('status').textContent = statusText[mode] || (ready ? 'Ready to talk' : 'Waiting for a voice');
  $('status').className = capturing || listening ? 'recording' : busy ? 'busy' : ready ? 'on' : '';
  $('choose').hidden = !!sample;
  $('profile').hidden = !sample;
  $('setup').hidden = active;
  $('active').hidden = !active;
  $('remove').hidden = !sample;
  $('activate').disabled = busy || !modelsReady || !$('consent').checked || !$('words').value.trim();
  $('words').disabled = mode==='reference';
  $('browse').disabled = busy;
  $('capture').disabled = busy && !capturing;
  $('capture').classList.toggle('recording',capturing);
  $('capture').replaceChildren(icon(capturing?'stop':'mic'),capturing?'Finish recording':'Record a sample');
  $('preview').disabled = busy;
  $('edit').disabled = busy;
  $('mic').disabled = !ready || (busy && !listening);
  $('mic').replaceChildren(icon(listening?'stop':'mic'));
  $('mic').classList.toggle('recording', listening);
  $('mic').title = listening ? 'Finish recording' : 'Record a message';
  $('mic').setAttribute('aria-label',$('mic').title);
  $('message').disabled = !ready || live || busy;
  $('send').disabled = $('message').disabled || !$('message').value.trim();
  $('live').disabled = !ready || (!live && (busy || !!$('message').value.trim()));
  $('live').setAttribute('aria-pressed',String(live));
  $('cancel').hidden = !busy && !live;
  $('clear').disabled = !history.length;
  $('stage').hidden = !!history.length;
  $('messages').hidden = !history.length;
  $('headline').textContent = ready ? 'Let’s talk' : 'Ready when you are';
  $('caption').textContent = ready ? 'Type a message, tap the mic, or turn on hands-free.' :
    sample ? 'Check the transcript and confirm the voice.' : 'Add a voice sample to start chatting.';
  $('listen').disabled = busy && playing !== $('listen');
  document.querySelectorAll('.turn button').forEach(b=>b.disabled=busy && playing!==b);
}

async function api(path, data, signal) {
  const binary = data instanceof Blob;
  const result = await fetch('/api/'+path,{
    method:'POST', headers:{'X-Timbre':'1','Content-Type':binary?'audio/wav':'application/json'},
    body:binary?data:JSON.stringify(data), signal
  });
  if(!result.ok) {
    const payload = await result.json().catch(()=>({}));
    throw Error(payload.detail || 'Local server unavailable. Check the terminal.');
  }
  if (path==='speak?stream=true') return result.body;
  return path==='speak' ? result.blob() : (await result.json()).text;
}

function interrupt() {
  live=false;
  task?.abort();
  task=null;
  recorder?.stop();
  recorder=null;
  stopPlayback?.();
  update('idle');
}

async function run(job, target='chatError') {
  if(isBusy()) return;
  if (active && !canStream()) enablePlayback();
  const current = new AbortController();
  task=current;
  notice(target);
  try {
    await job(current.signal);
  } catch(error) {
    if(!current.signal.aborted) {
      live=false;
      notice(target,error.message || 'Please try again.');
    }
  } finally {
    if(task===current) {
      task=null;
      update('idle');
      if(live) run(chatRecording);
      else if(active && matchMedia('(pointer:fine)').matches) $('message').focus();
    }
  }
}

async function capture(reference,signal) {
  update('opening');
  const mic=await record(live, (elapsed, rms)=>{
    if(signal.aborted) return;
    const label = (reference?'Recording sample':'Listening')+' · '+time(elapsed);
    $('status').textContent=label;
    $('status').style.opacity = rms>.01?'1':'.78';
    if(reference) $('capture').replaceChildren(icon('stop'),'Finish · '+time(elapsed));
  });
  if(signal.aborted) { mic.stop(); return; }
  recorder=mic;
  update(reference?'recording':'listening');
  const file=await mic.output;
  signal.throwIfAborted();
  recorder=null;
  $('status').style.opacity='';
  return file;
}

async function loadSample(file, signal) {
  notice('chatError');
  update('loading');
  const result=await prepare(file,true);
  result.base64=await asBase64(result.wave);
  signal.throwIfAborted();
  result.url=URL.createObjectURL(result.wave);
  sample=result;
  $('filename').textContent=file.name || 'Microphone recording';
  $('duration').textContent=time(result.seconds);
  const max = Math.max(...result.bars);
  $('bars').replaceChildren(...result.bars.map(x=>{
    const bar=document.createElement('span');
    bar.style.height=3+33*x/max+'px';
    return bar;
  }));
  $('words').value='';
  $('words').placeholder='Transcribing on this Mac…';
  update('reference');
  try {
    const transcript=await api('transcribe?reference=true',result.wave,signal);
    signal.throwIfAborted();
    $('words').value=transcript;
  } finally {
    if (sample===result) $('words').placeholder='Type the exact words in this clip…';
  }
}

function play(url,button,signal) {
  signal.throwIfAborted();
  playing=button;
  const ref=button===$('listen');
  const save=Array.from(button.childNodes);
  button.replaceChildren(icon('pause'),ref?'':'Stop');
  if (ref) button.setAttribute('aria-label','Stop reference');
  update(ref || button!==$('preview') && button.dataset.replay ? 'replaying':'speaking');
  return new Promise((resolve,reject)=>{
    function done(error) {
      if(playing!==button) return;
      playback.onended=playback.onerror=playback.ontimeupdate=null;
      playback.pause();
      playback.removeAttribute('src');
      playback.load();
      button.replaceChildren(...save);
      if(ref) {
        button.setAttribute('aria-label','Play reference');
        for (const bar of $('bars').children) bar.classList.remove('played');
      }
      playing=stopPlayback=null;
      if(error) reject(error); else resolve();
    }
    stopPlayback=()=>done();
    playback.src=url;
    playback.onended=()=>done();
    playback.onerror=()=>done(Error('Could not play this audio. Please try again.'));
    if(ref) playback.ontimeupdate=()=>Array.from($('bars').children).forEach((bar,i)=>
      bar.classList.toggle('played',i<playback.currentTime/playback.duration*64));
    playback.play().catch(()=>done(Error('Playback paused by the browser. Allow audio or press Play reply.')));
  });
}

function replay(url,button) {
  if(playing===button) { interrupt(); return; }
  run(signal=>play(url,button,signal));
}

function bubble(role,text) {
  history.push({role,content:text});
  const turn=document.createElement('div');
  turn.className=role==='user'?'turn you':'turn';
  const label=document.createElement('small');
  label.textContent=role==='user'?'You':'Timbre · AI voice';
  const body=document.createElement('div');
  body.className='bubble';
  body.textContent=text;
  turn.append(label,body);
  $('messages').append(turn);
  update();
  $('messages').scrollTop=$('messages').scrollHeight;
  return turn;
}

async function speak(text,button,signal) {
  update('generating');
  const streaming=canStream();
  const response=await api(streaming?'speak?stream=true':'speak',{
    audio:sample.base64,transcript:$('words').value.trim(),text,consent:$('consent').checked
  },signal);
  signal.throwIfAborted();
  let blob=response;
  if(streaming) {
    blob=await playStream(response,signal,()=>update('speaking'));
    signal.throwIfAborted();
    if(button===$('preview')) return;
  }
  const url=URL.createObjectURL(blob);
  if(button===$('preview')) {
    try { await play(url,button,signal); }
    finally { URL.revokeObjectURL(url); }
    return;
  }
  clips.add(url);
  button.replaceChildren(icon('volume'),'Play reply');
  button.onclick=()=>replay(url,button);
  button.disabled=false;
  $('messages').scrollTop=$('messages').scrollHeight;
  if(!streaming) await play(url,button,signal);
  button.dataset.replay='true';
}

async function send(text,signal) {
  $('message').value='';
  bubble('user',text);
  update('thinking');
  let response;
  try {
    response=await api('reply',{messages:history.slice(-13)},signal);
    signal.throwIfAborted();
  } catch(error) {
    if(!signal.aborted) {
      history.pop();
      $('messages').lastElementChild?.remove();
      $('message').value=text;
    }
    throw error;
  }
  const turn=bubble('assistant',response);
  const button=document.createElement('button');
  button.replaceChildren(icon('volume'),'Generate audio');
  button.onclick=()=>run(signal=>speak(response,button,signal));
  turn.append(button);
  await speak(response,button,signal);
}

async function chatRecording(signal) {
  const file=await capture(false,signal);
  signal.throwIfAborted();
  update('recognizing');
  const {wave}=await prepare(file);
  const text=await api('transcribe',wave,signal);
  signal.throwIfAborted();
  if(text.length>600) throw Error('Please try a shorter message.');
  if(live) await send(text,signal);
  else $('message').value=text;
}

function newChat() {
  interrupt();
  history.length=0;
  for(const url of clips) URL.revokeObjectURL(url);
  clips.clear();
  $('message').value='';
  $('messages').replaceChildren();
  notice('chatError');
  update();
}

function removeVoice() {
  newChat();
  if(sample) URL.revokeObjectURL(sample.url);
  closePlayback();
  sample=null;
  active=false;
  $('words').value=$('quote').textContent=$('filename').textContent='';
  $('bars').replaceChildren();
  $('consent').checked=false;
  $('file').value='';
  notice('sourceError');
  update();
}

$('choose').addEventListener('dragover',e=>{e.preventDefault();$('drop').classList.add('over');});
$('choose').addEventListener('dragleave',()=>$('drop').classList.remove('over'));
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('drop',e=>{
  e.preventDefault();
  $('drop').classList.remove('over');
  if(!sample && e.dataTransfer.files.length) run(s=>loadSample(e.dataTransfer.files[0],s),'sourceError');
});
$('drop').onclick=e=>{ if(e.target!==$('file') && !isBusy()) $('file').click(); };
$('file').onchange=()=>{
  const file=$('file').files[0];
  $('file').value='';
  if(file) run(s=>loadSample(file,s),'sourceError');
};
$('capture').onclick=()=>{
  if(recorder) recorder.stop();
  else run(async s=>{
    const file=await capture(true,s);
    s.throwIfAborted();
    await loadSample(file,s);
  },'sourceError');
};
$('consent').onchange=$('words').oninput=()=>update();
$('listen').onclick=()=>replay(sample.url,$('listen'));
$('activate').onclick=()=>{
  if (!sample || !$('consent').checked || !$('words').value.trim()) return;
  enablePlayback();
  active=true;
  notice('sourceError');
  $('quote').textContent='“'+$('words').value.trim()+'”';
  update();
  if(matchMedia('(max-width:740px)').matches) $('stage').parentElement.scrollIntoView({block:'start'});
  else $('message').focus();
};
$('edit').onclick=()=>{active=false;update();$('words').focus();};
$('preview').onclick=()=>run(s=>speak('Hi, this is an AI voice preview. What would you like to talk about?', $('preview'),s));
$('remove').onclick=removeVoice;
$('clear').onclick=newChat;
$('message').oninput=()=>update();
$('compose').onsubmit=e=>{
  e.preventDefault();
  const value=$('message').value.trim();
  if(value && active && !live) run(s=>send(value,s));
};
$('mic').onclick=()=>{
  if(recorder) recorder.stop();
  else run(chatRecording);
};
$('live').onclick=()=>{
  if(live) interrupt();
  else { live=true; run(chatRecording); }
};
$('cancel').onclick=interrupt;
$('guide').onclick=()=>{if(live || recorder) interrupt(); $('help').showModal();};
$('close').onclick=()=>$('help').close();
window.addEventListener('keydown',e=>{if(e.key==='Escape') interrupt();});
document.addEventListener('visibilitychange',()=>{ if(document.hidden && (live || recorder || mode==='opening')) interrupt(); });
window.addEventListener('pagehide',removeVoice);
update();
async function checkModels() {
  try {
    const response=await fetch('/api/status');
    const {models,preparing}=await response.json();
    modelsReady=Object.values(models).every(Boolean);
    $('health').textContent=preparing?'Warming up…':modelsReady?'Models ready':'Setup required';
    $('health').classList.toggle('ok',modelsReady && !preparing);
    if(!modelsReady) notice('warning','Run setup.command in the app folder to download the local models, then refresh.');
    if(preparing) setTimeout(checkModels,900);
  } catch {
    $('health').textContent='Server offline';
    notice('warning','Start the local server and refresh this page.');
  }
  update();
}
checkModels();
