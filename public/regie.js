const socket = io();
const state = { view: 'game', s: null, questions: [], editingQ: null };

socket.on('connect', () => socket.emit('join', { role: 'regie' }));
socket.on('state', s => { state.s = s; render(); });
socket.on('regie:questions', qs => { state.questions = qs; render(); });
socket.on('tick', ({ remainingMs }) => {
  const el = document.getElementById('timer');
  if (el) { el.textContent = (remainingMs / 1000).toFixed(1) + 's'; el.classList.toggle('warn', remainingMs < 10000); }
});

document.querySelectorAll('.regie-nav button[data-view]').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.regie-nav button').forEach(x => x.classList.remove('active'));
    b.classList.add('active'); state.view = b.dataset.view; render();
  });
});
document.getElementById('btn-reset').addEventListener('click', () => { if (confirm('Réinitialiser les scores ?')) socket.emit('regie:reset'); });
document.getElementById('btn-sound').addEventListener('click', () => socket.emit('regie:toggleSound'));

function esc(s) { return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const LETTERS = ['A','B','C','D','E','F'];

function render() {
  if (!state.s) return;
  document.getElementById('btn-sound').innerHTML = state.s.soundEnabled ? '🔊 Son activé' : '🔇 Son coupé';
  const main = document.getElementById('main');
  if (state.view === 'game')      main.innerHTML = renderGame();
  if (state.view === 'questions') main.innerHTML = renderQuestionList();
  if (state.view === 'rounds')    main.innerHTML = renderRounds();
  if (state.view === 'teams')     main.innerHTML = renderTeams();
  if (state.view === 'ranking')   main.innerHTML = renderRanking();
  renderTeamStatus(); attachHandlers();
}

function renderGame() {
  const s = state.s;
  if (s.mode === 'round_transition') {
    const r = s.currentRound || {};
    return `<div class="empty"><h3>Affichage de la manche : ${esc(r.name)}</h3><button class="btn btn-blue" data-act="backToGame" style="margin-top:20px">Retour au jeu</button></div>`;
  }
  if (s.mode === 'round_summary') {
    return `<div class="empty"><h3>Tableau des scores affiché</h3><button class="btn btn-blue" data-act="backToGame" style="margin-top:20px">Retour au jeu</button></div>`;
  }
  if (s.questionState === 'idle' || !s.question) return `<div class="empty"><h3>Sélectionnez une question</h3></div>`;
  
  const q = s.question;
  const revealed = ['revealed','scored'].includes(s.questionState);
  const isBuzzed = s.questionState === 'buzzed';
  const buzzerTeam = isBuzzed ? s.teams.find(t => t.id === s.buzzedTeamId) : null;

  let controls = '';
  if (isBuzzed) {
    controls = `
      <div style="width:100%; text-align:center; margin-bottom:20px; padding:16px; background:rgba(251,191,36,0.1); border-radius:12px; border:1px solid var(--gold);">
        <div style="font-size:14px; color:var(--text-2);">L'équipe qui a buzzé :</div>
        <div style="font-size:32px; font-weight:900; color:${buzzerTeam?.color};">${esc(buzzerTeam?.name)}</div>
      </div>
      <button class="btn btn-green" style="flex:1; padding:20px; font-size:20px;" data-act="buzzTrue">✓ Bonne Réponse (Valider)</button>
      <button class="btn btn-red" style="flex:1; padding:20px; font-size:20px;" data-act="buzzFalse">✗ Mauvaise Réponse (Refuser)</button>`;
  } else if (s.questionState === 'active') {
    controls = `<button class="btn btn-ghost" data-act="pause">⏸ Pause</button><button class="btn btn-red" data-act="end">⏹ Terminer</button>`;
  } else if (s.questionState === 'paused') {
    controls = `<button class="btn btn-green" data-act="resume">▶ Reprendre</button><button class="btn btn-red" data-act="end">⏹ Terminer</button>`;
  } else if (s.questionState === 'closed') {
    controls = `<button class="btn btn-primary" data-act="reveal">👁 Révéler</button>`;
  } else if (s.questionState === 'revealed') {
    controls = `<button class="btn btn-primary" data-act="apply">✓ Attribuer les points</button>`;
  } else if (s.questionState === 'scored') {
    const isLast = s.currentQuestionIndex >= s.totalQuestions - 1;
    controls = isLast ? `<button class="btn btn-primary" data-act="finish">🏆 Podium</button>` : `<button class="btn btn-blue" data-act="next">Suivant →</button>`;
  }

  return `
    <div class="question-card">
      <div class="question-meta">
        <div class="question-num">${esc(q.roundName)} — Question ${q.number}</div>
        <div class="timer-badge ${s.remainingMs < 10000 ? 'warn' : ''}" id="timer">${(s.remainingMs/1000).toFixed(1)}s</div>
      </div>
      <div class="question-statement">${esc(q.statement)}</div>
      <div class="propositions" style="${isBuzzed ? 'opacity:0.3; filter:blur(2px);' : ''}">
        ${q.type === 'text' ? `<div style="padding:20px; color:var(--text-2); text-align:center;">Réponse libre attendue : <b>${revealed ? esc(q.correctText) : '???'}</b></div>` : q.propositions.map((p,i) => {
          let cls = 'prop';
          if (revealed && q.correctIndex === i) cls += ' correct';
          else if (revealed && q.correctIndex !== i) cls += ' wrong';
          return `<div class="${cls}"><div class="prop-letter">${LETTERS[i]}</div><div>${esc(p)}</div></div>`;
        }).join('')}
      </div>
      <div class="controls" style="margin-top:28px; display:flex; gap:16px;">${controls}</div>
    </div>`;
}

function renderQuestionList() {
  const s = state.s;
  const isEditing = !!state.editingQ;
  
  // Rangement par manche
  let groupedHtml = '';
  s.rounds.forEach(round => {
    const roundQs = state.questions.map((q, i) => ({ ...q, globalIndex: i })).filter(q => q.roundId === round.id);
    if (roundQs.length === 0) return;
    
    groupedHtml += `<div class="section-title" style="margin-top:24px; color:var(--gold);">${esc(round.name)}</div>`;
    groupedHtml += `<div class="qlist">`;
    roundQs.forEach((q, index) => {
      groupedHtml += `
        <div class="qlist-item">
          <div class="num">${index + 1}</div>
          <div style="flex:1; min-width:0;">
            <div style="font-weight:700; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(q.statement)}</div>
            <div style="font-size:11px; color:var(--text-3);">${q.points}pts ${q.speedRound ? '· ⚡ Buzzer' : ''}</div>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary" style="padding:8px 14px; font-size:12px;" data-start="${q.globalIndex}">Lancer</button>
            <button class="btn btn-ghost" style="padding:8px 10px; font-size:12px;" data-edit="${q.globalIndex}">✏️</button>
            <button class="btn btn-ghost" style="padding:8px 10px; font-size:12px; color:var(--red);" data-delete="${q.globalIndex}">✕</button>
          </div>
        </div>`;
    });
    groupedHtml += `</div>`;
  });

  return `
    <div class="question-card" style="margin-bottom:32px; background:var(--bg-2); border:1px solid var(--border-2);">
      <div class="section-title" style="color:var(--gold)">${isEditing ? '✏️ Modifier la question' : '➕ Créer une question'}</div>
      <div style="display:flex; gap:16px; margin-bottom:12px;">
        <select id="q-type" style="flex:1; padding:10px; background:var(--bg-0); color:white; border:1px solid var(--border-1); border-radius:8px;">
          <option value="qcm" ${state.editingQ?.type === 'qcm' || !isEditing ? 'selected' : ''}>QCM</option>
          <option value="text" ${state.editingQ?.type === 'text' ? 'selected' : ''}>Réponse Libre</option>
        </select>
        <select id="q-round" style="flex:1; padding:10px; background:var(--bg-0); color:white; border:1px solid var(--border-1); border-radius:8px;">
          ${s.rounds.map(r => `<option value="${r.id}" ${state.editingQ?.roundId === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
        </select>
      </div>
      <textarea id="q-statement" placeholder="Énoncé..." style="width:100%; background:rgba(0,0,0,0.4); border:1px solid var(--border-1); color:#fff; padding:12px; border-radius:8px; margin-bottom:12px; min-height:60px;">${esc(state.editingQ?.statement || '')}</textarea>
      <div id="q-qcm-area" style="display:${state.editingQ?.type === 'text' ? 'none' : 'grid'}; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px;">
        ${[0,1,2,3].map(i => `<input type="text" class="q-prop" placeholder="Proposition ${LETTERS[i]}" value="${esc(state.editingQ?.propositions?.[i] || '')}" style="padding:10px; background:rgba(0,0,0,0.4); border:1px solid var(--border-1); color:#fff; border-radius:8px;">`).join('')}
      </div>
      <div id="q-text-area" style="display:${state.editingQ?.type === 'text' ? 'block' : 'none'}; margin-bottom:12px;">
        <input type="text" id="q-correct-text" placeholder="Bonne réponse exacte" value="${esc(state.editingQ?.correctText || '')}" style="width:100%; padding:10px; background:rgba(0,0,0,0.4); border:1px solid var(--green); color:#fff; border-radius:8px;">
      </div>
      <div style="display:flex; gap:12px; align-items:center; flex-wrap:wrap; background:rgba(0,0,0,0.2); padding:12px; border-radius:8px;">
        <div id="q-correct-index-box" style="display:${state.editingQ?.type === 'text' ? 'none' : 'flex'}; align-items:center; gap:8px;">
          <select id="q-correct-index" style="padding:8px; background:var(--bg-0); color:var(--gold); border:1px solid var(--gold); border-radius:6px;">
            ${[0,1,2,3].map(i => `<option value="${i}" ${state.editingQ?.correctIndex === i ? 'selected' : ''}>Bonne rép. : ${LETTERS[i]}</option>`).join('')}
          </select>
        </div>
        <input type="number" id="q-points" value="${state.editingQ?.points || 10}" placeholder="Pts" style="width:60px; padding:8px; background:var(--bg-0); color:#fff; border:1px solid var(--border-1); border-radius:6px; text-align:center;">
        <input type="number" id="q-duration" value="${state.editingQ?.duration || 30}" placeholder="Sec" style="width:60px; padding:8px; background:var(--bg-0); color:#fff; border:1px solid var(--border-1); border-radius:6px; text-align:center;">
        <label style="display:flex; align-items:center; gap:6px; color:#fff; font-size:14px;"><input type="checkbox" id="q-speed" ${state.editingQ?.speedRound ? 'checked' : ''}> ⚡ Buzzer</label>
        <button class="btn btn-primary" id="btn-save-q" style="margin-left:auto;">Enregistrer</button>
        ${isEditing ? `<button class="btn btn-ghost" id="btn-cancel-edit">Annuler</button>` : ''}
      </div>
    </div>
    ${groupedHtml}
  `;
}

function renderRounds() {
  return `
    <div class="question-card" style="margin-bottom:24px; background:var(--bg-2);">
      <div class="section-title" style="color:var(--gold)">➕ Créer une manche</div>
      <input type="text" id="r-name" placeholder="Nom de la manche" style="width:100%; padding:10px; margin-bottom:8px; background:rgba(0,0,0,0.4); border:1px solid var(--border-1); color:#fff; border-radius:8px;">
      <input type="text" id="r-desc" placeholder="Description" style="width:100%; padding:10px; margin-bottom:8px; background:rgba(0,0,0,0.4); border:1px solid var(--border-1); color:#fff; border-radius:8px;">
      <button class="btn btn-primary" id="btn-add-round">Créer la manche</button>
    </div>
    <div class="section-title">Manches</div>
    ${state.s.rounds.map(r => `
      <div class="team-row" style="padding:16px;">
        <div class="info"><div class="name">${esc(r.name)}</div></div>
        <button class="btn btn-blue" style="padding:8px 14px; font-size:12px;" data-showround="${r.id}">📺 Afficher</button>
        <button class="btn btn-ghost" style="padding:8px 10px; font-size:12px; color:var(--red); margin-left:8px;" data-deleteround="${r.id}">✕</button>
      </div>
    `).join('')}
    <div style="margin-top:20px;"><button class="btn btn-primary" style="width:100%;" data-act="showRoundSummary">📊 Tableau des scores</button></div>`;
}

function renderTeams() {
  return `
    <div class="question-card" style="margin-bottom:24px; background:var(--bg-2);">
      <div class="section-title" style="color:var(--gold)">➕ Ajouter une équipe</div>
      <div style="display:flex; gap:12px; align-items:center;">
        <input type="text" id="new-team-name" placeholder="Nom" style="flex:1; padding:12px; background:rgba(0,0,0,0.4); border:1px solid var(--border-1); color:#fff; border-radius:8px;">
        <input type="color" id="new-team-color" value="#3b82f6" style="width:50px; height:44px; border:none; border-radius:8px; background:none; cursor:pointer;">
        <button class="btn btn-primary" id="btn-add-team">Ajouter</button>
      </div>
    </div>
    ${state.s.teams.map(t => `
      <div class="team-row" style="padding:16px;">
        <div class="team-dot" style="background:${t.color}"></div>
        <div class="info"><div class="name">${esc(t.name)}</div></div>
        <div class="score" style="margin-right:20px;">${t.score} pts</div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-green" style="padding:8px 14px;" data-manual="${t.id}" data-delta="5">+5</button>
          <button class="btn btn-red" style="padding:8px 14px;" data-manual="${t.id}" data-delta="-5">-5</button>
          <button class="btn btn-ghost" style="padding:8px 12px; color:var(--red); margin-left:10px;" data-deleteteam="${t.id}">✕</button>
        </div>
      </div>
    `).join('')}`;
}

function renderRanking() { const sorted = [...state.s.teams].sort((a,b) => b.score - a.score); return `<div class="section-title">Classement</div>` + sorted.map((t,i) => `<div class="team-row"><div style="font-family:var(--mono); font-size:20px; color:var(--gold); width:30px;">#${i+1}</div><div class="team-dot" style="background:${t.color}"></div><div class="info"><div class="name">${esc(t.name)}</div></div><div class="score">${t.score}</div></div>`).join('') + `<button class="btn btn-primary" style="width:100%; margin-top:24px;" data-act="finish">🏆 Podium Final</button>`; }

function renderTeamStatus() {
  const s = state.s, el = document.getElementById('team-status');
  if (!s.question || s.mode !== 'game') { el.innerHTML = ''; return; }
  el.innerHTML = s.teams.map(t => {
    const a = s.teamAnswers[t.id] || { status: 'waiting' };
    let label = { waiting: 'En attente', answered: 'A répondu', correct: '✓ Correct', incorrect: '✗ Incorrect' }[a.status] || a.status;
    if (a.locked) label = '❌ Éliminé'; else if (s.buzzedTeamId === t.id) label = '⚡ A BUZZÉ';
    let answerDisplay = '';
    if (a.value !== null && a.value !== undefined) {
      if (s.question.type === 'text') answerDisplay = ` : "${esc(a.value)}"`;
      else answerDisplay = ` (${LETTERS[a.value]})`;
    }
    return `<div class="team-row" style="${s.buzzedTeamId === t.id ? 'border-color:var(--gold);' : ''}"><div class="team-dot" style="background:${t.color}"></div><div class="info"><div class="name">${esc(t.name)}</div><div class="status ${a.status}">${label}${answerDisplay}</div></div><div class="score">${t.score}</div></div>`;
  }).join('');
}

function attachHandlers() {
  document.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'pause') socket.emit('regie:pause'); if (a === 'resume') socket.emit('regie:resume');
      if (a === 'end') socket.emit('regie:end'); if (a === 'reveal') socket.emit('regie:reveal');
      if (a === 'apply') socket.emit('regie:applyPoints'); if (a === 'finish') socket.emit('regie:finish');
      if (a === 'buzzTrue') socket.emit('regie:buzzTrue'); if (a === 'buzzFalse') socket.emit('regie:buzzFalse');
      if (a === 'showRoundSummary') socket.emit('regie:showRoundSummary');
      if (a === 'backToGame') socket.emit('regie:backToGame');
      if (a === 'next') socket.emit('regie:start', { index: state.s.currentQuestionIndex + 1 });
    };
  });
  document.querySelectorAll('[data-start]').forEach(b => b.onclick = () => socket.emit('regie:start', { index: Number(b.dataset.start) }));
  document.querySelectorAll('[data-delete]').forEach(b => b.onclick = () => { if(confirm('Supprimer ?')) socket.emit('regie:deleteQuestion', { index: Number(b.dataset.delete) }); });
  document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { state.editingQ = state.questions[Number(b.dataset.edit)]; render(); });
  const btnCancel = document.getElementById('btn-cancel-edit'); if (btnCancel) btnCancel.onclick = () => { state.editingQ = null; render(); };

  const qType = document.getElementById('q-type');
  if (qType) qType.onchange = (e) => {
    document.getElementById('q-qcm-area').style.display = e.target.value === 'qcm' ? 'grid' : 'none';
    document.getElementById('q-text-area').style.display = e.target.value === 'text' ? 'block' : 'none';
    document.getElementById('q-correct-index-box').style.display = e.target.value === 'text' ? 'none' : 'flex';
  };

  const btnSave = document.getElementById('btn-save-q');
  if (btnSave) btnSave.onclick = () => {
    const type = document.getElementById('q-type').value;
    const props = Array.from(document.querySelectorAll('.q-prop')).map(i => i.value.trim()).filter(v => v !== '');
    const data = {
      id: state.editingQ?.id, roundId: document.getElementById('q-round').value, type: type,
      statement: document.getElementById('q-statement').value.trim(),
      propositions: type === 'qcm' ? props : [], correctIndex: type === 'qcm' ? Number(document.getElementById('q-correct-index').value) : -1,
      correctText: type === 'text' ? document.getElementById('q-correct-text').value.trim() : '',
      points: Number(document.getElementById('q-points').value), duration: Number(document.getElementById('q-duration').value),
      speedRound: document.getElementById('q-speed').checked
    };
    if (!data.statement) return alert('Énoncé vide.');
    if (!data.roundId && state.s.rounds.length > 0) return alert('Sélectionnez une manche.');
    socket.emit('regie:saveQuestion', data);
    state.editingQ = null; render();
  };

  const btnAddRound = document.getElementById('btn-add-round');
  if (btnAddRound) btnAddRound.onclick = () => {
    const name = document.getElementById('r-name').value.trim();
    if (!name) return alert('Nom requis');
    socket.emit('regie:addRound', { name, description: document.getElementById('r-desc').value.trim() });
  };
  document.querySelectorAll('[data-deleteround]').forEach(b => b.onclick = () => { if(confirm('Supprimer la manche ?')) socket.emit('regie:deleteRound', { id: b.dataset.deleteround }); });
  document.querySelectorAll('[data-showround]').forEach(b => b.onclick = () => socket.emit('regie:showRoundTransition', b.dataset.showround));

  const btnAddTeam = document.getElementById('btn-add-team');
  if (btnAddTeam) btnAddTeam.onclick = () => {
    const name = document.getElementById('new-team-name').value.trim();
    if (!name) return alert("Nom requis.");
    socket.emit('regie:addTeam', { name, color: document.getElementById('new-team-color').value });
  };
  document.querySelectorAll('[data-deleteteam]').forEach(b => b.onclick = () => { if(confirm('Supprimer cette équipe ?')) socket.emit('regie:deleteTeam', { id: b.dataset.deleteteam }); });
  document.querySelectorAll('[data-manual]').forEach(b => b.onclick = () => socket.emit('regie:manualScore', { teamId: b.dataset.manual, delta: Number(b.dataset.delta) }));
}