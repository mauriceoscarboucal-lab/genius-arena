const socket = io();
const store = { s: null, myTeamId: sessionStorage.getItem('ga_teamId') || null, myName: sessionStorage.getItem('ga_name') || '', pickedTeam: null, pickedAnswer: null, lastSecond: 0, typedAnswer: '' };
const LETTERS = ['A','B','C','D','E','F'];

document.addEventListener('click', initAudio);
const audioUnlockBtn = document.getElementById('audio-unlock');
if (audioUnlockBtn) audioUnlockBtn.style.display = 'block';

socket.on('connect', () => socket.emit('join', { role: 'candidate', teamId: store.myTeamId, candidateName: store.myName }));

socket.on('state', s => {
  const prevQId = store.s?.question?.id;
  store.s = s;
  if (prevQId !== s.question?.id) { store.pickedAnswer = null; store.typedAnswer = ''; store.lastSecond = 0; }
  setSoundState(s.soundEnabled); render();
});

socket.on('tick', ({ remainingMs }) => {
  const el = document.getElementById('cand-clock');
  if (el) {
    const sec = Math.ceil(remainingMs / 1000);
    el.textContent = sec + 's'; el.classList.toggle('warn', remainingMs < 10000);
    const my = store.s?.teamAnswers?.[store.myTeamId];
    if (remainingMs <= 10000 && remainingMs > 0 && sec !== store.lastSecond) {
      store.lastSecond = sec;
      if (my && my.status === 'waiting' && store.s.questionState === 'active') playTick();
    }
  }
});

let overlayTimeout = null;

function removeCandOverlay() {
  if (overlayTimeout) { clearTimeout(overlayTimeout); overlayTimeout = null; }
  const existing = document.getElementById('cand-buzzer-overlay');
  if (existing) existing.remove();
}

socket.on('buzzer:false', ({ teamId }) => {
  if (teamId === store.myTeamId) {
    removeCandOverlay();
    const overlay = document.createElement('div');
    overlay.id = 'cand-buzzer-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(3,6,23,.98);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:99999;text-align:center;padding:20px;';
    overlay.innerHTML = `
      <div style="font-size:80px;margin-bottom:20px;">❌</div>
      <h2 style="font-size:32px;color:var(--red);font-weight:900;">PERDU !</h2>
      <p style="color:var(--text-2);margin-top:10px;font-size:16px;">Votre équipe est éliminée pour cette question.<br>Les autres peuvent encore buzzer.</p>
    `;
    document.body.appendChild(overlay);
    playWrong();
    
    overlayTimeout = setTimeout(() => { removeCandOverlay(); }, 3000);
  }
});

socket.on('buzzer:true', ({ teamId }) => { 
  if (teamId === store.myTeamId) {
    removeCandOverlay();
    playCorrect(); 
  }
});

// 🆕 SÉCURITÉ : Nettoyer quand l'état change (par exemple on passe à la question suivante)
socket.on('state', s => {
  const prevQId = store.s?.question?.id;
  store.s = s;
  if (prevQId !== s.question?.id) { 
    store.pickedAnswer = null; 
    store.typedAnswer = ''; 
    store.lastSecond = 0; 
    removeCandOverlay(); // 🆕
  }
  if (s.questionState !== 'buzzed') {
    removeCandOverlay(); // 🆕
  }
  setSoundState(s.soundEnabled); render();
});

socket.on('answer:recorded', () => { store.pickedAnswer = null; store.typedAnswer = ''; render(); });
socket.on('answer:rejected', () => {});
socket.on('buzz:rejected', ({ reason }) => { alert(reason === 'locked' ? 'Déjà perdu !' : 'Action impossible.'); });

function esc(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

function render() {
  const s = store.s; if (!s) return;
  document.getElementById('comp-sub').textContent = s.competition.subtitle || s.competition.name;

  const teamExists = store.myTeamId && s.teams.some(t => t.id === store.myTeamId);
  if (!teamExists) { store.myTeamId = null; sessionStorage.removeItem('ga_teamId'); return renderJoin(s); }

  if (s.mode === 'round_transition') {
    const r = s.currentRound || {};
    document.getElementById('screen').innerHTML = `<div class="cand-card" style="text-align:center; padding:40px 20px;">${r.image ? `<img src="${esc(r.image)}" style="width:100%; border-radius:16px; margin-bottom:20px;">` : '<div style="font-size:60px; margin-bottom:20px;">📚</div>'}<h2 style="font-size:24px; color:var(--gold); margin-bottom:10px;">${esc(r.name)}</h2><p style="color:var(--text-2);">${esc(r.description)}</p></div>`;
    return;
  }

  if (s.questionState === 'finished') return renderFinished(s);
  if (s.questionState === 'idle' || !s.question) return renderWaiting(s);
  return renderQuestion(s);
}

function renderJoin(s) {
  const picked = store.pickedTeam;
  document.getElementById('screen').innerHTML = `
    <div class="cand-card"><h3>Code de salle</h3><input class="cand-input" value="${esc(s.roomCode)}" readonly style="text-align:center;font-family:var(--mono);font-weight:900;letter-spacing:4px;font-size:20px;color:var(--gold)"></div>
    <div class="cand-card"><h3>Choisissez votre équipe</h3><div class="team-grid">${s.teams.map(t => `<button class="team-btn ${picked===t.id?'selected':''}" data-team="${t.id}" style="color:${t.color}"><div class="dot" style="background:${t.color}"></div><span style="color:#fff">${esc(t.name)}</span></button>`).join('')}</div><input class="cand-input" id="name-input" placeholder="Prénom" value="${esc(store.myName)}" maxlength="20"><button class="cand-full-btn" id="join-btn" ${picked&&store.myName?'':'disabled'}>Rejoindre</button></div>`;
  document.querySelectorAll('[data-team]').forEach(b => b.onclick = () => { store.pickedTeam = b.dataset.team; render(); });
  document.getElementById('name-input').oninput = e => { store.myName = e.target.value.trim(); document.getElementById('join-btn').disabled = !(store.pickedTeam && store.myName); };
  document.getElementById('join-btn').onclick = () => { store.myTeamId = store.pickedTeam; sessionStorage.setItem('ga_teamId', store.myTeamId); sessionStorage.setItem('ga_name', store.myName); socket.emit('join', { role: 'candidate', teamId: store.myTeamId, candidateName: store.myName }); };
}

function renderWaiting(s) {
  const team = s.teams.find(t => t.id === store.myTeamId);
  document.getElementById('screen').innerHTML = `<div class="cand-card"><h3>Salle d'attente</h3><div style="text-align:center;padding:20px;"><div style="color:${team.color};font-size:20px;font-weight:bold;">${esc(team.name)}</div><div style="font-size:14px;color:var(--text-2);margin-top:5px;">${esc(store.myName)}</div></div></div>`;
}

function renderQuestion(s) {
  if (s.questionState === 'paused') return document.getElementById('screen').innerHTML = `<div style="position:fixed;inset:0;background:rgba(3,6,23,.95);display:flex;align-items:center;justify-content:center;font-size:40px;color:var(--gold);">⏸ PAUSE</div>`;

  const q = s.question;
  const my = s.teamAnswers[store.myTeamId] || { status: 'waiting', locked: false };
  const revealed = ['revealed','scored'].includes(s.questionState);

  if (q.speedRound) {
    if (my.locked) return document.getElementById('screen').innerHTML = `<div class="cand-card" style="text-align:center;"><h2 style="color:var(--red);">❌ PERDU</h2></div>`;
    if (s.questionState === 'buzzed') {
      const isMe = s.buzzedTeamId === store.myTeamId;
      return document.getElementById('screen').innerHTML = `<div class="cand-card" style="text-align:center; padding:40px;"><div style="font-size:60px;">⚡</div><h2 style="color:${isMe?'var(--gold)':'#fff'};">${isMe ? 'VOUS AVEZ BUZZÉ !' : 'ÉQUIPE ADVERSE'}</h2></div>`;
    }
    
    if (revealed) {
      const isCorrect = my.status === 'correct';
      return document.getElementById('screen').innerHTML = `
        <div class="cand-card" style="text-align:center; padding:40px 20px;">
          <div style="font-size:60px; margin-bottom:20px;">${isCorrect ? '🎉' : '❌'}</div>
          <h2 style="font-size:24px; color:${isCorrect ? 'var(--green)' : 'var(--red)'}; margin-bottom:10px;">
            ${isCorrect ? 'BONNE RÉPONSE !' : 'MAUVAISE RÉPONSE'}
          </h2>
          <p style="color:var(--text-2); margin-bottom:10px;">La réponse était :</p>
          <div style="font-size:20px; font-weight:900; color:var(--gold);">${esc(q.propositions[q.correctIndex])}</div>
          <div style="margin-top:20px; padding:14px; border-radius:12px; background:${isCorrect?'rgba(16,185,129,.15)':'rgba(239,68,68,.12)'};">
             <div style="font-size:11px;color:var(--text-2);text-transform:uppercase;">Points gagnés</div>
             <div style="font-family:var(--mono);font-size:28px;font-weight:900;color:${isCorrect?'var(--green)':'var(--red)'};">${isCorrect?'+'+my.points:'0'}</div>
          </div>
        </div>`;
    }

    document.getElementById('screen').innerHTML = `
      <div class="cand-timer"><div>Question ${q.number}</div><div class="clock" id="cand-clock">${Math.ceil(s.remainingMs/1000)}s</div></div>
      <button class="cand-full-btn" id="buzz-btn" style="height:250px;border-radius:50%;width:250px;margin:20px auto;font-size:32px;background:radial-gradient(circle,#ef4444,#991b1b);border:8px solid #7f1d1d;animation:pulse 1s infinite alternate;">⚡<br>BUZZER</button>`;
    document.getElementById('buzz-btn').onclick = (e) => { e.target.style.opacity='0.5'; e.target.disabled=true; socket.emit('candidate:buzz'); };
    return;
  }

  if (q.type === 'qcm') {
    if (my.status !== 'waiting' && !revealed) return document.getElementById('screen').innerHTML = `<div class="cand-card" style="text-align:center; padding:40px;"><div style="font-size:50px;">✓</div><h2>Enregistré</h2></div>`;
    if (revealed) {
      const correct = my.status === 'correct';
      return document.getElementById('screen').innerHTML = `
        <div class="cand-card" style="text-align:center;">
          <h2 style="color:${correct?'var(--green)':'var(--red)'};">${correct?'✓ Correct':'✗ Faux'}</h2>
          <div style="margin-top:16px;padding:14px;border-radius:12px;background:${correct?'rgba(16,185,129,.15)':'rgba(239,68,68,.12)'};">
             <div style="font-size:11px;color:var(--text-2);text-transform:uppercase;">Points gagnés</div>
             <div style="font-family:var(--mono);font-size:28px;font-weight:900;color:${correct?'var(--green)':'var(--red)'};">${correct?'+'+my.points:'0'}</div>
          </div>
        </div>`;
    }
    document.getElementById('screen').innerHTML = `
      <div class="cand-timer"><div>Question ${q.number}</div><div class="clock" id="cand-clock">${Math.ceil(s.remainingMs/1000)}s</div></div>
      <div class="cand-card"><div class="cand-question-text">${esc(q.statement)}</div>
        <div class="cand-props">${q.propositions.map((p,i) => `<button class="cand-prop ${store.pickedAnswer===i?'selected':''}" data-pick="${i}"><div class="l">${LETTERS[i]}</div><div>${esc(p)}</div></button>`).join('')}</div>
        <button class="cand-full-btn" id="send-btn" style="margin-top:14px" ${store.pickedAnswer===null?'disabled':''}>Confirmer</button>
      </div>`;
    document.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { store.pickedAnswer = Number(b.dataset.pick); render(); });
    document.getElementById('send-btn').onclick = () => socket.emit('candidate:answer', { value: store.pickedAnswer });
    return;
  }

  if (q.type === 'text') {
    if (my.status !== 'waiting' && !revealed) return document.getElementById('screen').innerHTML = `<div class="cand-card" style="text-align:center; padding:40px;"><h2>Réponse envoyée</h2><p style="color:var(--text-2);">${esc(my.value)}</p></div>`;
    if (revealed) {
      const correct = my.status === 'correct';
      return document.getElementById('screen').innerHTML = `
        <div class="cand-card" style="text-align:center;">
          <h2 style="color:${correct?'var(--green)':'var(--red)'};">${correct?'✓ Correct':'✗ Faux'}</h2>
          <p>Votre réponse : ${esc(my.value)}</p>
          <p style="color:var(--gold);">Attendu : ${esc(q.correctText)}</p>
          <div style="margin-top:16px;padding:14px;border-radius:12px;background:${correct?'rgba(16,185,129,.15)':'rgba(239,68,68,.12)'};">
             <div style="font-size:11px;color:var(--text-2);text-transform:uppercase;">Points gagnés</div>
             <div style="font-family:var(--mono);font-size:28px;font-weight:900;color:${correct?'var(--green)':'var(--red)'};">${correct?'+'+my.points:'0'}</div>
          </div>
        </div>`;
    }
    document.getElementById('screen').innerHTML = `
      <div class="cand-timer"><div>Question ${q.number}</div><div class="clock" id="cand-clock">${Math.ceil(s.remainingMs/1000)}s</div></div>
      <div class="cand-card"><div class="cand-question-text">${esc(q.statement)}</div>
        <input class="cand-input" id="text-answer" placeholder="Votre réponse..." value="${esc(store.typedAnswer)}" style="font-size:18px; margin-top:20px;">
        <button class="cand-full-btn" id="send-text-btn" style="margin-top:14px" ${!store.typedAnswer?'disabled':''}>Envoyer</button>
      </div>`;
    document.getElementById('text-answer').oninput = e => { store.typedAnswer = e.target.value.trim(); document.getElementById('send-text-btn').disabled = !store.typedAnswer; };
    document.getElementById('send-text-btn').onclick = () => socket.emit('candidate:answer', { value: store.typedAnswer });
    return;
  }
}

function renderFinished(s) {
  const sorted = [...s.teams].sort((a,b) => b.score - a.score);
  const myRank = sorted.findIndex(t => t.id === store.myTeamId) + 1;
  const myTeam = s.teams.find(t => t.id === store.myTeamId);
  document.getElementById('screen').innerHTML = `
    <div class="cand-card" style="text-align:center">
      <div style="font-size:48px;margin-bottom:12px">🏆</div>
      <h2 style="font-size:22px;margin-bottom:6px">Compétition terminée</h2>
      <p style="color:var(--text-2);font-size:14px;margin-bottom:20px">Votre équipe termine <b style="color:${myTeam.color}">#${myRank}</b> avec <b style="color:var(--gold)">${myTeam.score} pts</b></p>
      ${sorted.map((t,i) => `<div style="display:flex;align-items:center;gap:12px;padding:12px;border-radius:12px;margin-bottom:8px;background:${t.id===store.myTeamId?'rgba(251,191,36,.1)':'var(--bg-0)'};border:1px solid ${t.id===store.myTeamId?'var(--gold)':'var(--border-1)'}"><div style="font-family:var(--mono);font-weight:900;font-size:16px;width:32px;color:${i===0?'var(--gold)':i===1?'#c0c0c0':i===2?'#cd7f32':'var(--text-3)'}">#${i+1}</div><div style="width:12px;height:12px;border-radius:50%;background:${t.color};box-shadow:0 0 10px ${t.color}"></div><div style="flex:1;text-align:left;font-weight:700;font-size:14px">${esc(t.name)}</div><div style="font-family:var(--mono);font-weight:900;color:var(--gold)">${t.score}</div></div>`).join('')}
    </div>`;
}