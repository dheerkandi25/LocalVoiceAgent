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
      if (elapsed >= 29.7 || (automatic && ((speechTicks >= 3 && elapsed-lastSpeech > 1.3)
          || (!speechTicks && elapsed > 12)))) stop();
    }, 70);
    return {output,stop};
  } catch (error) {
    release();
    throw error;
  }
}
