import {roles,roleEditor} from './roles.js';
import {listProfiles, readProfile, saveProfile, deleteProfile} from './profiles.js';
import {asBase64, prepare, record, enablePlayback, canStream, closePlayback, playStream} from './audio.js';
import {icon, drawStudio} from './art.js';

const $ = id => document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach(el => el.append(icon(el.dataset.icon)));
drawStudio($('art'));
const playback = new Audio();
let modelsReady = false, sample = null, active = false, live = false, mode = 'idle';
let task, recorder, playing, stopPlayback, savedId=null;
let persona={};
for (const [name,spec] of Object.entries(roles)) {
  const label=document.createElement('label');
  const radio=document.createElement('input');
  radio.type='radio';
  radio.name='role';
  radio.value=name;
  radio.checked=name==='Custom';
  const caption=document.createElement('span');
  caption.append(icon(spec.icon),name);
  label.append(radio,caption);
  $('roleOptions').append(label);
}
const role=roleEditor(updateTraits);
function showPrompt(open) {
  $('promptPanel').hidden=!open;
  $('togglePrompt').setAttribute('aria-expanded',String(open));
  if(open) $('characterPrompt').focus();
}
function promptStatus() {
  const text=$('characterPrompt').value;
  $('promptCount').textContent=text.length+' / 1200';
  $('promptLabel').textContent=text.trim()?'Edit character prompt':'Add character prompt';
}
$('togglePrompt').onclick=()=>showPrompt($('promptPanel').hidden);
$('donePrompt').onclick=()=>{ showPrompt(false); $('togglePrompt').focus(); };
$('characterPrompt').oninput=promptStatus;
promptStatus();
const history = [], clips = new Set();
const time = seconds => '0:' + String(Math.floor(seconds)).padStart(2,'0');
const statusText = {saving:'Saving voice…',loading:'Reading clip…', reference:'Transcribing sample…', opening:'Opening microphone…',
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
  $('character').hidden=active;
  $('roleOptions').disabled=mode==='saving' || mode==='loading';
  $('characterPrompt').disabled=$('roleOptions').disabled;
  $('choose').hidden = !!sample;
  $('profile').hidden = !sample;
  $('setup').hidden = active;
  $('active').hidden = !active;
  $('remove').hidden = !sample;
  $('activate').disabled = busy || !modelsReady || !$('consent').checked || !$('words').value.trim();
  for (const id of ['words','voiceName','traits','behavior','consent']) {
    $(id).disabled=mode==='saving' || (id==='words' && mode==='reference');
  }
  $('save').disabled=$('activate').disabled || !$('voiceName').value.trim();
  $('save').textContent=savedId?'Save changes':'Save & chat';
  $('activate').textContent=savedId?'Cancel':'Use once';
  if(savedId) $('activate').disabled=busy;
  $('voices').disabled=busy || $('voices').options.length<2;
  $('newVoice').disabled=busy;
  $('delete').hidden=!savedId;
  $('delete').disabled=busy;
  $('remove').disabled=mode==='saving';
  $('remove').replaceChildren(icon('close'),savedId?'Close':'Remove');
  $('voiceTitle').textContent=active?'Your voice':sample?'Voice profile':'Voice sample';
  $('clear').disabled=mode==='saving' || !history.length;
  $('cancel').hidden=mode==='saving' || (!busy && !live);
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


  $('stage').hidden = !!history.length;
  $('messages').hidden = !history.length;
  $('headline').textContent = ready ? (persona.name?'Talk to '+persona.name:'Let’s talk') : 'Ready when you are';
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
  displayClip(result,file.name || 'Microphone recording');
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

function displayClip(result,name) {
  sample=result;
  $('filename').textContent=name;
  $('duration').textContent=time(result.seconds);
  const max = Math.max(...result.bars);
  $('bars').replaceChildren(...result.bars.map(x=>{
    const bar=document.createElement('span');
    bar.style.height=3+33*x/max+'px';
    return bar;
  }));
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
  label.textContent=role==='user'?'You':(persona.name || 'The Voice Shop')+' · AI voice';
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
    response=await api('reply',{messages:history.slice(-13),persona},signal);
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
  savedId=null;
  persona={};
  $('voices').value='';
  role.reset();
  $('voiceName').value=$('characterPrompt').value=$('savedPrompt').textContent='';
  $('promptDetails').open=false;
  showPrompt(false);
  promptStatus();
  for(const id of ['profileName','personality','instructions','savedStatus']) $(id).textContent='';
  updateTraits();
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
function settings() {
  return {name:$('voiceName').value.trim(),role:role.selected,
    prompt:$('characterPrompt').value.trim(),traits:$('traits').value.trim(),
    behavior:$('behavior').value.trim()};
}

function activate() {
  if (!sample || !$('consent').checked || !$('words').value.trim()) return;
  enablePlayback();
  const next=settings();
  if(history.length && JSON.stringify(next)!==JSON.stringify(persona)) newChat();
  persona=next;
  active=true;
  notice('sourceError');
  $('profileName').textContent=persona.name || 'Temporary voice';
  $('personality').replaceChildren(...traitList().map(name=>{
    const tag=document.createElement('span');
    tag.textContent=name;
    return tag;
  }));
  $('roleBadge').replaceChildren(icon(roles[persona.role].icon),persona.role);
  $('promptDetails').hidden=!persona.prompt;
  $('savedPrompt').textContent=persona.prompt;
  $('instructions').textContent=persona.behavior;
  $('quote').textContent='“'+$('words').value.trim()+'”';
  $('savedStatus').textContent=savedId?'Saved in this browser. Your chat stays temporary.':
    'Temporary voice. Choose Edit voice & personality to save it.';
  update();
  if(matchMedia('(max-width:740px)').matches) $('stage').parentElement.scrollIntoView({block:'start'});
  else $('message').focus();
}

function traitList() {
  return $('traits').value.split(',').map(value=>value.trim()).filter(Boolean);
}
function updateTraits() {
  const traits=traitList().map(v=>v.toLowerCase());
  for(const button of $('tags').children)
    button.setAttribute('aria-pressed', String(traits.includes(button.textContent.toLowerCase())));
}
for(const button of $('tags').children) button.onclick=()=>{
  if($('traits').disabled) return;
  const list=traitList();
  const index=list.findIndex(t=>t.toLowerCase()===button.textContent.toLowerCase());
  if(index>=0) list.splice(index,1);
  else list.push(button.textContent);
  const value=list.join(', ');
  if(value.length<=$('traits').maxLength) $('traits').value=value;
  updateTraits();
};
$('traits').oninput=updateTraits;
$('voiceName').oninput=()=>update();

async function refreshLibrary() {
  try {
    const rows=await listProfiles();
    $('voices').replaceChildren(new Option(rows.length?'Select a saved voice':'No saved voices yet',''),
      ...rows.map(row=>new Option(row.name,row.id)));
    $('voices').options[0].disabled=true;
    $('voices').value=savedId || '';
    update();
  } catch {
    notice('warning','Browser storage unavailable. You can still use a voice for this session.');
  }
}

async function openSaved(id) {
  if (!id || isBusy()) return;
  try {
    update('loading');
    const row=await readProfile(id);
    if(!row?.consent) throw Error('This voice is no longer available.');
    const audio=await prepare(row.wave,true);
    audio.base64=await asBase64(audio.wave);
    removeVoice();
    savedId=id;
    $('voices').value=id;
    audio.url=URL.createObjectURL(audio.wave);
    displayClip(audio,row.name);
    $('words').value=row.transcript;
    $('voiceName').value=row.name;
    role.reset(row);
    $('characterPrompt').value=row.prompt || '';
    promptStatus();
    $('consent').checked=true;
    updateTraits();
    activate();
  } catch (error) {
    notice('sourceError',error.message);
    await refreshLibrary();
  } finally { update('idle'); }
}
$('save').onclick=async()=>{
  if (isBusy() || !sample) return;
  try {
    update('saving');
    const data=settings();
    savedId=await saveProfile({id:savedId,...data,transcript:$('words').value.trim(),
      wave:sample.wave,consent:$('consent').checked});
    $('filename').textContent=data.name;
    await refreshLibrary();
    activate();
  } catch(error) { notice('sourceError',error.message); }
  finally { update('idle'); }
};
$('activate').onclick=()=>savedId?openSaved(savedId):activate();
$('voices').onchange=()=>{
  const id=$('voices').value;
  if(sample && (!savedId || !active) && !confirm('Discard the unsaved voice changes and switch?')) {
    $('voices').value=savedId || '';
    return;
  }
  openSaved(id);
};
$('newVoice').onclick=()=>{
  if(sample && (!savedId || !active) && !confirm('Discard unsaved changes and start a new voice?')) return;
  removeVoice();
  $('capture').focus();
};
$('delete').onclick=async()=>{
  if(!savedId || !confirm('Delete this saved voice, its recording and personality from this browser?')) return;
  try {
    update('saving');
    await deleteProfile(savedId);
    removeVoice();
    await refreshLibrary();
  } catch(error) { notice('sourceError',error.message); }
  finally { update('idle'); }
};
$('edit').onclick=()=>{
  active=false;
  update();
  showPrompt(!!$('characterPrompt').value.trim());
  $('roleOptions').scrollIntoView({block:'nearest'});
};
refreshLibrary();
$('preview').onclick=()=>run(s=>speak(roles[persona.role].preview, $('preview'),s));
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
