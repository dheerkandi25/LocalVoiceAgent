// Only the browser reads the original file. The server receives a short mono WAV.
const RATE = 24000;
const LIMIT = 30;

function encode(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const str = (offset, value) => [...value].forEach((ch, i) => view.setUint8(offset+i, ch.charCodeAt(0)));
  const int = (offset, value) => view.setUint32(offset, value, true);
  str(0, 'RIFF'); int(4, buffer.byteLength - 8); str(8, 'WAVEfmt '); int(16, 16);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  int(24, RATE); int(28, RATE * 2);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  str(36, 'data'); int(40, buffer.byteLength - 44);
  let peak = 0, power = 0;
  samples.forEach((x,i) => {
    peak = Math.max(peak, Math.abs(x));
    power += x*x;
    view.setInt16(44+i*2, Math.max(-1, Math.min(1, x))*32767, true);
  });
  if (peak < .004 || Math.sqrt(power/samples.length) < .0006)
    throw Error('The clip is too quiet. Try moving closer to the microphone.');
  return new Blob([buffer], {type: 'audio/wav'});
}

export async function prepare(file, reference = false) {
  if (file.size > 20000000) throw Error('Choose a file smaller than 20 MB.');
  const decoder = new OfflineAudioContext(1, RATE, RATE);
  let source;
  try {
    source = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw Error('This recording could not be decoded. Try WAV, M4A or MP3.');
  }
  if (source.duration < (reference ? 4 : .4))
    throw Error(reference ? 'Choose a clip with at least 4 seconds of speech.' : 'Try a longer message.');
  // Allow a few encoder padding frames at the automatic recording limit.
  if (source.duration > LIMIT + .15) throw Error('Trim your clip to 30 seconds or less.');
  const samples = new Float32Array(Math.min(source.length, RATE * LIMIT));
  for (let ch=0; ch<source.numberOfChannels; ch++) {
    const data = source.getChannelData(ch);
    for (let i=0; i<samples.length; i++) samples[i] += data[i]/source.numberOfChannels;
  }
  const wave = encode(samples);
  const bars = Array.from({length: 64}, (_,i) => {
    const slice = samples.subarray(i*samples.length/64, (i+1)*samples.length/64);
    return Math.sqrt(slice.reduce((s,x) => s+x*x, 0)/slice.length);
  });
  return {wave, seconds: samples.length/RATE, bars};
}

export function asBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('Could not read this clip.'));
    reader.readAsDataURL(blob);
  });
}

// Tap-to-record and hands-free share one recorder. Audio capture is stopped
// before playback so the agent never transcribes its own reply.
export async function record(automatic, tick) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    throw Error('Microphone unavailable. Open the local address in Chrome or Safari.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {echoCancellation:true, noiseSuppression:true, channelCount:1}
    });
  } catch {
    throw Error('Microphone unavailable. Allow microphone access, or type a message.');
  }
  let context, timer;
  const release = () => {
    clearInterval(timer);
    stream.getTracks().forEach(track => track.stop());
    if (context) context.close().catch(()=>{});
  };
  try {
    const recorder = new MediaRecorder(stream);
    const pieces = [];
    recorder.ondataavailable = event => { if (event.data.size) pieces.push(event.data); };
    const output = new Promise((resolve,reject) => {
      recorder.onstop = () => {
        release();
        resolve(new Blob(pieces, {type:recorder.mimeType}));
      };
      recorder.onerror = () => { release(); reject(Error('Recording interrupted.')); };
    });
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
      clearInterval(timer);
    };
    context = new AudioContext();
    await context.resume();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    const start = performance.now();
    let lastSpeech = 0, speechTicks = 0;
    recorder.start();
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((s,x)=>s+x*x,0)/data.length);
      const elapsed = (performance.now()-start)/1000;
      tick(elapsed,rms);
      if (rms > .016) { lastSpeech=elapsed; speechTicks++; }
      if (elapsed >= 29.7 || (automatic && ((speechTicks >= 3 && elapsed-lastSpeech > .85)
          || (!speechTicks && elapsed > 12)))) stop();
    }, 70);
    return {output,stop};
  } catch (error) {
    release();
    throw error;
  }
}

// Resume on a user gesture so playback can start as soon as the first block arrives.
let output;
export function enablePlayback() {
  try {
    if (!output || output.state === 'closed') output = new AudioContext({latencyHint:'interactive'});
    if (output.state !== 'running') output.resume().catch(()=>{});
  } catch { /* Use normal WAV playback if Web Audio is unavailable. */ }
}

export function canStream() {
  return output?.state === 'running' && !!window.ReadableStream && !!window.TextDecoder;
}

export function closePlayback() {
  output?.close().catch(()=>{});
  output = null;
}

async function* frames(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      const lines = (rest+decoder.decode(value,{stream:true})).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        const msg = JSON.parse(line);
        if (msg.error) throw Error(msg.error);
        if (msg.done) return;
        const bytes = Uint8Array.from(atob(msg.pcm), ch => ch.charCodeAt(0));
        if (!bytes.length || bytes.length%2) throw Error('Incomplete audio block.');
        const data = new DataView(bytes.buffer);
        const pcm = new Float32Array(bytes.length/2);
        for(let i=0; i<pcm.length; i++) pcm[i]=data.getInt16(2*i,true)/32768;
        yield pcm;
      }
    }
    throw Error('The audio stream ended early. Try Generate audio again.');
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function playStream(body, signal, onStart) {
  const context = output;
  const queued = new Set();
  const chunks = [];
  let offset = 0, nextTime = 0, last;
  function stop() {
    for(const node of queued) node.stop();
  }
  signal.addEventListener('abort',stop,{once:true});
  try {
    for await (const pcm of frames(body)) {
      signal.throwIfAborted();
      if (context.state !== 'running') throw Error('Audio suspended. Tap Generate audio again.');
      const buffer = context.createBuffer(1,pcm.length,RATE);
      buffer.copyToChannel(pcm,0);
      const node = context.createBufferSource();
      node.buffer=buffer;
      node.connect(context.destination);
      queued.add(node);
      last=new Promise(resolve=>{
        node.onended=()=>{ queued.delete(node); node.disconnect(); resolve(); };
      });
      // A small lead absorbs GPU timing variations. Use the audio clock for gapless joins.
      if(nextTime<context.currentTime+.005 || !nextTime) nextTime=context.currentTime+.15;
      node.start(nextTime);
      nextTime+=buffer.duration;
      if (!offset) onStart();
      chunks.push(pcm);
      offset+=pcm.length;
    }
    if (!offset) throw Error('No audio received. Try Generate audio again.');
    const audio = new Float32Array(offset);
    let start=0;
    for (const chunk of chunks) { audio.set(chunk,start); start+=chunk.length; }
    // Finish playback before opening the microphone for another turn.
    await last;
    signal.throwIfAborted();
    return encode(audio);
  } finally {
    signal.removeEventListener('abort',stop);
    stop();
  }
}
