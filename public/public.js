const socket = io();
const LETTERS = ['A','B','C','D','E','F'];
const store = { s: null, revealedQId: null, lastQId: null, lastState: null, lastSecond: 0, confettiFired: false };

document.addEventListener('click', initAudio);
document.getElementById('audio-unlock').style.display = 'block';

socket.on('connect', () => socket.emit('join', { role: 'public' }));

socket.on('state', s => { 
  store.s = s; 
  setSoundState(s.soundEnabled); 
  render(); 
});

socket.on('tick', ({ remainingMs }) => {
  const el = document.getElementById('public-timer');
  if (!el || el.style.display === 'none') return;
  const sec = Math.ceil(remainingMs / 1000);
  el.textContent = sec + 's'; el.classList.toggle('warn', remainingMs < 10000);
  if (remainingMs <= 10000 && remainingMs > 0 && sec !== store.lastSecond) { store.lastSecond = sec; playTick(); }
});

// ❌ BANDEAU MAUVAISE RÉPONSE (Buzzer Faux)
socket.on('buzzer:false', ({ teamId }) => {
  const team = store.s?.teams.find(t => t.id === teamId);
  playWrong();
  
  // On supprime l'ancien s'il existe encore
  const existing = document.getElementById('buzzer-banner-false');
  if (existing) existing.remove();
  
  // On crée le bandeau ROUGE
  const banner = document.createElement('div');
  banner.id = 'buzzer-banner-false';
  banner.style.cssText = 'position:fixed;top:10%;left:50%;transform:translateX(-50%);background:rgba(239,68,68,0.95);color:#fff;padding:15px 50px;border-radius:99px;font-size:32px;font-weight:900;box-shadow:0 0 50px var(--red);z-index:99999;animation:pop 0.5s cubic-bezier(.34,1.56,.64,1);text-align:center;white-space:nowrap;';
  banner.innerHTML = `❌ MAUVAISE RÉPONSE<br><span style="font-size:20px; font-weight:normal;">${esc(team?.name || 'Équipe')} est éliminé</span>`;
  
  document.body.appendChild(banner);
  
  // Il disparaît tout seul après 3 secondes
  setTimeout(() => { const b = document.getElementById('buzzer-banner-false'); if(b) b.remove(); }, 3000);
});

// ✅ BONNE RÉPONSE
socket.on('buzzer:true', () => {
  playCorrect();
});

function esc(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

function render() {
  const s = store.s; if (!s) return;
  const stage = document.getElementById('stage'), timerEl = document.getElementById('public-timer'), roundEl = document.getElementById('round-label');

  if (s.mode === 'round_transition') {
    timerEl.style.display = 'none'; roundEl.textContent = "Changement de manche"; stage.className = '';
    const r = s.currentRound || {};
    stage.innerHTML = `<div class="waiting-screen" style="animation: fadeUp 0.6s ease;">${r.image ? `<img src="${esc(r.image)}" style="max-height:300px; border-radius:20px; margin-bottom:20px;">` : '<div style="font-size:100px;">📚</div>'}<h1>${esc(r.name)}</h1><div class="subtitle">${esc(r.description)}</div></div>`;
    return;
  }

  if (s.mode === 'round_summary') {
    timerEl.style.display = 'none'; roundEl.textContent = "Tableau des scores"; stage.className = '';
    const sorted = [...s.teams].sort((a,b) => b.score - a.score);
    stage.innerHTML = `<div class="waiting-screen"><h1>CLASSEMENT</h1><div style="background:rgba(0,0,0,0.5); border-radius:20px; padding:20px; width:80%; max-width:800px;">${sorted.map((t, i) => `<div style="display:flex; justify-content:space-between; padding:15px; border-bottom:1px solid #333; font-size:24px;"><span>#${i+1} ${esc(t.name)}</span> <span style="color:var(--gold)">${t.score} pts</span></div>`).join('')}</div></div>`;
    return;
  }

  if (s.questionState === 'buzzed') {
    const buzzerTeam = s.teams.find(t => t.id === s.buzzedTeamId);
    stage.className = 'public-main';
    stage.innerHTML = `<div class="waiting-screen" style="animation: pop 0.5s cubic-bezier(.34,1.56,.64,1);"><div style="font-size:150px; margin-bottom:20px; text-shadow:0 0 80px rgba(251,191,36,0.8);">⚡</div><h1 style="font-size:90px; font-weight:900; letter-spacing:6px; color:${buzzerTeam.color}; text-shadow:0 0 50px ${buzzerTeam.color};">${esc(buzzerTeam.name).toUpperCase()}</h1><div style="font-size:36px; color:#fff; letter-spacing:8px; margin-top:20px; background:rgba(0,0,0,0.6); padding:15px 50px; border-radius:99px; border: 2px solid var(--gold);">A BUZZÉ !</div></div>`;
    timerEl.style.display = 'none';
    return;
  }

  if (s.question?.id !== store.lastQId) { store.lastQId = s.question?.id; store.revealedQId = null; store.lastSecond = 0; }
  
  if (s.questionState !== store.lastState) {
    if (s.questionState === 'active' && store.lastState !== 'paused') playLaunch();
    if (s.questionState === 'closed' && store.lastState !== 'idle') playTimeUp();
    if (s.questionState === 'scored') playCorrect();
    if (s.questionState === 'finished') playVictory();
    store.lastState = s.questionState;
  }

  if (s.questionState === 'finished') return renderPodium(s, stage, timerEl, roundEl);
  if (s.questionState === 'idle' || !s.question) return renderWaiting(s, stage, timerEl, roundEl);
  return renderQuestion(s, stage, timerEl, roundEl);
}

function renderWaiting(s, stage, timerEl, roundEl) {
  timerEl.style.display = 'none'; roundEl.textContent = "Salle d'attente"; stage.className = '';
  stage.innerHTML = `<div class="waiting-screen"><h1>BIENVENUE À GENIUS ARENA</h1><div class="room-code-box"><div class="label">Code</div><div class="code">${esc(s.roomCode)}</div></div></div>`;
}

function renderQuestion(s, stage, timerEl, roundEl) {
  const q = s.question;
  const revealed = ['revealed','scored'].includes(s.questionState);
  const needsAnimation = revealed && store.revealedQId !== q.id;
  const animationDone = revealed && store.revealedQId === q.id;
  if (revealed && needsAnimation) store.revealedQId = q.id;

  roundEl.textContent = `${q.roundName ? q.roundName + ' · ' : ''}Question ${q.number}`;
  
  timerEl.style.display = 'block';
  const remaining = Math.ceil(s.remainingMs / 1000);
  timerEl.textContent = (s.questionState === 'active') ? remaining + 's' : (s.questionState === 'paused' ? '⏸' : '0s');
  timerEl.classList.toggle('warn', s.remainingMs < 10000);

  const speedBanner = q.speedRound ? `<div style="position:absolute;top:80px;right:40px;background:linear-gradient(135deg,var(--red),var(--gold));color:#000;padding:8px 20px;border-radius:99px;font-weight:900;z-index:10">⚡ RAPIDITÉ</div>` : '';
  
  // 🆕 Bandeau BONNE RÉPONSE (Remonté à 10% au lieu de 15%)
  const winBanner = (q.speedRound && revealed) ? `<div style="position:absolute;top:10%;left:50%;transform:translateX(-50%);background:rgba(16,185,129,0.95);color:#fff;padding:15px 50px;border-radius:99px;font-size:36px;font-weight:900;box-shadow:0 0 50px var(--green);z-index:20;animation:pop 0.5s cubic-bezier(.34,1.56,.64,1);white-space:nowrap;">✓ BONNE RÉPONSE</div>` : '';

  stage.className = 'public-main';
  stage.innerHTML = `
    ${speedBanner}
    ${winBanner}
    <div class="public-question-num">QUESTION ${q.number}</div>
    <div class="public-question-text">${esc(q.statement)}</div>
    
    ${q.type === 'text' ? `
      <div style="text-align:center; margin-top:40px;">
        <div style="font-size:24px; color:var(--text-2); margin-bottom:20px;">Réponse libre en cours...</div>
        ${animationDone ? `<div style="font-size:60px; font-weight:900; color:var(--green); background:rgba(16,185,129,0.2); padding:20px 40px; border-radius:20px; display:inline-block; animation:revealZoom 0.6s ease;">${esc(q.correctText)}</div>` : ''}
      </div>
    ` : `
      <div class="public-props" id="public-props">
        ${q.propositions.map((p,i) => {
          let cls = 'public-prop';
          if (animationDone && q.correctIndex === i) cls += ' correct';
          else if (animationDone && q.correctIndex !== i) cls += ' wrong';
          return `<div class="${cls}" data-idx="${i}"><div class="letter">${LETTERS[i]}</div><div>${esc(p)}</div></div>`;
        }).join('')}
      </div>
    `}
  `;
  if (needsAnimation && q.type === 'qcm') setTimeout(() => triggerRevealAnimation(q.correctIndex), 80);
}

async function triggerRevealAnimation(correctIndex) {
  const props = Array.from(document.querySelectorAll('#public-props .public-prop'));
  if (props.length === 0) return;
  for (let i = 0; i < props.length; i++) { props.forEach(p => p.classList.remove('reveal-highlight')); props[i]?.classList.add('reveal-highlight'); playTick(); await new Promise(r => setTimeout(r, 100)); }
  props.forEach(p => p.classList.remove('reveal-highlight'));
  props.forEach((p, i) => { if (i === correctIndex) p.classList.add('correct', 'reveal-zoom'); else p.classList.add('wrong'); });
  playCorrect();
}

function renderPodium(s, stage, timerEl, roundEl) {
  timerEl.style.display = 'none'; roundEl.textContent = 'Finale'; stage.className = 'podium-screen';
  const sorted = [...s.teams].sort((a,b) => b.score - a.score);
  stage.innerHTML = `<div class="podium-title">🏆 CLASSEMENT FINAL 🏆</div>
    <div class="podium-stage">${[sorted[1], sorted[0], sorted[2]].filter(Boolean).map(t => `<div class="podium-col" style="color:${t.color}"><div class="podium-name" style="color:#fff">${esc(t.name)}</div><div class="podium-block"><div class="podium-rank">#${sorted.indexOf(t)+1}</div><div class="podium-score">${t.score} pts</div></div></div>`).join('')}</div>`;
  if (!store.confettiFired) { store.confettiFired = true; fireConfetti(); }
}

function fireConfetti() { for (let i = 0; i < 100; i++) { const c = document.createElement('div'); c.className = 'confetti'; c.style.left = Math.random() * 100 + 'vw'; c.style.background = ['#fbbf24','#3b82f6','#8b5cf6','#10b981','#ffd700','#ef4444'][Math.floor(Math.random()*6)]; c.style.animationDuration = (2+Math.random()*2)+'s'; c.style.animationDelay = (Math.random()*0.8)+'s'; document.body.appendChild(c); setTimeout(() => c.remove(), 5000); } }