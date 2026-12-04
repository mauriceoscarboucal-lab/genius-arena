let audioCtx = null;
let soundEnabled = true;

function initAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){}
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(()=>{});
  }
}

function setSoundState(enabled) {
  // Si le serveur n'envoie pas la valeur, on laisse le son activé par défaut
  soundEnabled = (enabled !== false); 
}

function beep(freq, dur, type='sine', vol=0.15) {
  if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
  try {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur + 0.02);
  } catch(e){}
}

function playTick() { 
  beep(1200, 0.05, 'square', 0.1); // Son un peu plus fort
}

function playTimeUp() {
  beep(400, 0.3, 'sawtooth', 0.3);
  setTimeout(()=>beep(300, 0.3, 'sawtooth', 0.3), 200);
  setTimeout(()=>beep(200, 0.5, 'sawtooth', 0.4), 400);
}

function playLaunch() {
  beep(523.25, 0.15, 'triangle', 0.2);
  setTimeout(()=>beep(659.25, 0.15, 'triangle', 0.2), 100);
  setTimeout(()=>beep(783.99, 0.3, 'triangle', 0.3), 200);
}

function playCorrect() {
  beep(523.25, 0.15, 'sine', 0.25);
  setTimeout(()=>beep(659.25, 0.15, 'sine', 0.25), 100);
  setTimeout(()=>beep(783.99, 0.2, 'sine', 0.25), 200);
  setTimeout(()=>beep(1046.50, 0.4, 'sine', 0.35), 320);
}

function playVictory() {
  const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51];
  notes.forEach((f, i) => {
    setTimeout(() => beep(f, 0.3, 'sine', 0.25), i * 150);
  });
  setTimeout(() => beep(1046.50, 0.8, 'sine', 0.4), 800);
}