const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
app.use(express.static(path.join(__dirname, 'public')));

const DATA_FILE = path.join(__dirname, 'data.json');

const defaultData = {
  roomCode: 'GENIUS',
  competition: { name: 'GENIUS ARENA', subtitle: 'Grande Finale', status: 'waiting' },
  rounds: [],
  teams: [
    { id: 't1', name: 'Les Lumières', color: '#fbbf24', score: 0, scoresByRound: {} },
    { id: 't2', name: 'Les Éclairs',  color: '#3b82f6', score: 0, scoresByRound: {} }
  ],
  questions: []
};

let state = JSON.parse(JSON.stringify(defaultData));

if (fs.existsSync(DATA_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    state = { ...state, ...saved };
    state.rounds = state.rounds || [];
    state.teams.forEach(t => t.scoresByRound = t.scoresByRound || {});
  } catch(e) { console.error("Erreur lecture data.json"); }
}

state.questionState = 'idle';
state.currentQuestionIndex = -1;
state.mode = 'game';
state.currentRoundId = null;
state.questionStartedAt = null;
state.questionDurationMs = 30000;
state.remainingMs = 30000;
state.pausedAt = null;
state.answers = {};
state.buzzedTeamId = null;
state.soundEnabled = true;

state.questions.forEach(q => state.answers[q.id] = {});

function saveData() {
  const dataToSave = {
    roomCode: state.roomCode, competition: state.competition,
    teams: state.teams, questions: state.questions, rounds: state.rounds
  };
  fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2));
}

function computeRemaining() {
  if (state.questionState === 'active' && state.questionStartedAt) {
    return Math.max(0, state.questionDurationMs - (Date.now() - state.questionStartedAt));
  }
  return state.remainingMs;
}

function buildTeamAnswers(questionId, role, ownTeamId) {
  const qa = state.answers[questionId] || {};
  const revealed = ['revealed','scored'].includes(state.questionState);
  const out = {};
  state.teams.forEach(t => {
    const a = qa[t.id];
    const item = { teamId: t.id, status: !a ? 'waiting' : (revealed ? a.status : 'answered'), locked: a ? a.locked : false };
    if (a) { item.receivedAt = a.receivedAt; if (role === 'regie') item.value = a.value; }
    if (revealed) { item.value = a ? a.value : null; item.points = a ? a.points : 0; }
    if (role === 'candidate' && t.id !== ownTeamId) { delete item.value; delete item.points; }
    out[t.id] = item;
  });
  return out;
}

function getStateForClient(role, ownTeamId) {
  const q = state.currentQuestionIndex >= 0 ? state.questions[state.currentQuestionIndex] : null;
  const currentRound = state.rounds.find(r => r.id === state.currentRoundId);
  
  const base = {
    soundEnabled: state.soundEnabled, roomCode: state.roomCode, competition: state.competition,
    questionState: state.questionState, mode: state.mode, currentRoundId: state.currentRoundId, currentRound,
    currentQuestionIndex: state.currentQuestionIndex, totalQuestions: state.questions.length,
    remainingMs: computeRemaining(), questionDurationMs: state.questionDurationMs, buzzedTeamId: state.buzzedTeamId,
    teams: state.teams.map(t => ({ id: t.id, name: t.name, color: t.color, score: t.score, scoresByRound: t.scoresByRound })),
    rounds: state.rounds
  };
  if (!q) return base;

  const roundQs = state.questions.filter(x => x.roundId === q.roundId);
  const localIndex = roundQs.findIndex(x => x.id === q.id);

  const questionPayload = {
    id: q.id, number: localIndex + 1, globalNumber: state.currentQuestionIndex + 1,
    roundName: currentRound?.name || '',
    type: q.type || 'qcm', statement: q.statement, propositions: q.propositions || [],
    points: q.points, speedRound: q.speedRound || false
  };
  
  if (role === 'regie' || ['revealed','scored'].includes(state.questionState)) {
    questionPayload.correctIndex = q.correctIndex;
    questionPayload.correctText = q.correctText;
  }
  return { ...base, question: questionPayload, teamAnswers: buildTeamAnswers(q.id, role, ownTeamId) };
}

function broadcastState() {
  io.to('regie').emit('state', getStateForClient('regie'));
  io.to('public').emit('state', getStateForClient('public'));
  const room = io.sockets.adapter.rooms.get('candidate');
  if (room) for (const sid of room) {
    const s = io.sockets.sockets.get(sid);
    if (s) s.emit('state', getStateForClient('candidate', s.data.teamId));
  }
}

let questionTimer = null;
function scheduleQuestionEnd() {
  if (questionTimer) clearTimeout(questionTimer);
  if (state.questionState !== 'active') return;
  questionTimer = setTimeout(() => {
    if (state.questionState === 'active') { state.questionState = 'closed'; state.remainingMs = 0; broadcastState(); }
  }, computeRemaining());
}
setInterval(() => { if (state.questionState === 'active') io.emit('tick', { remainingMs: computeRemaining() }); }, 250);

function awardPoints(teamId, points, roundId) {
  const team = state.teams.find(t => t.id === teamId);
  if (team) {
    team.score += points;
    if (roundId) team.scoresByRound[roundId] = (team.scoresByRound[roundId] || 0) + points;
  }
}

io.on('connection', socket => {
  socket.on('join', ({ role, teamId, candidateName }) => {
    socket.data.role = role; socket.data.teamId = teamId; socket.data.candidateName = candidateName;
    socket.join(role);
    socket.emit('state', getStateForClient(role, teamId));
    if (role === 'regie') socket.emit('regie:questions', state.questions);
  });

  socket.on('regie:start', ({ index }) => {
    if (socket.data.role !== 'regie') return;
    const q = state.questions[index]; if (!q) return;
    state.currentQuestionIndex = index;
    state.currentRoundId = q.roundId;
    state.mode = 'game';
    state.questionState = 'active';
    state.questionStartedAt = Date.now();
    state.questionDurationMs = q.duration * 1000;
    state.remainingMs = state.questionDurationMs;
    state.pausedAt = null; state.buzzedTeamId = null;
    state.answers[q.id] = {};
    state.competition.status = 'playing';
    broadcastState(); scheduleQuestionEnd();
  });

  socket.on('regie:pause', () => { if (socket.data.role !== 'regie' || state.questionState !== 'active') return; state.remainingMs = computeRemaining(); state.questionState = 'paused'; state.questionStartedAt = null; if (questionTimer) clearTimeout(questionTimer); broadcastState(); });
  socket.on('regie:resume', () => { if (socket.data.role !== 'regie' || state.questionState !== 'paused') return; state.questionState = 'active'; state.questionStartedAt = Date.now(); state.questionDurationMs = state.remainingMs; broadcastState(); scheduleQuestionEnd(); });
  socket.on('regie:end', () => { if (socket.data.role !== 'regie' || !['active','paused'].includes(state.questionState)) return; state.questionState = 'closed'; state.remainingMs = 0; if (questionTimer) clearTimeout(questionTimer); broadcastState(); });

  socket.on('regie:finish', () => {
    if (socket.data.role !== 'regie') return;
    state.questionState = 'finished';
    state.mode = 'finished';
    state.competition.status = 'finished';
    broadcastState();
  });

  socket.on('regie:reveal', () => {
    if (socket.data.role !== 'regie') return;
    if (state.questionState !== 'closed') { state.questionState = 'closed'; state.remainingMs = 0; }
    const q = state.questions[state.currentQuestionIndex];
    const ans = state.answers[q.id];
    Object.values(ans).forEach(a => {
      if (q.type === 'qcm') {
        if (a.value === q.correctIndex) { a.status = 'correct'; a.points = q.points; } else { a.status = 'incorrect'; a.points = 0; }
      } else {
        if (String(a.value).toLowerCase().trim() === String(q.correctText).toLowerCase().trim()) { a.status = 'correct'; a.points = q.points; } else { a.status = 'incorrect'; a.points = 0; }
      }
    });
    state.questionState = 'revealed'; broadcastState();
  });

  socket.on('regie:applyPoints', () => {
    if (socket.data.role !== 'regie' || state.questionState !== 'revealed') return;
    const q = state.questions[state.currentQuestionIndex];
    Object.entries(state.answers[q.id]).forEach(([tid, a]) => { if (a.points > 0) awardPoints(tid, a.points, q.roundId); });
    state.questionState = 'scored'; saveData(); broadcastState();
  });

  // ✅ BUZZER : RÉVÉLER (Sans donner les points)
  socket.on('regie:buzzTrue', () => {
    if (socket.data.role !== 'regie' || state.questionState !== 'buzzed') return;
    const q = state.questions[state.currentQuestionIndex];
    const tid = state.buzzedTeamId; if (!tid) return;
    
    if (!state.answers[q.id][tid]) state.answers[q.id][tid] = { receivedAt: Date.now() };
    
    // On prépare les points dans la réponse (pour l'affichage), mais on n'appelle pas awardPoints
    state.answers[q.id][tid].status = 'correct'; 
    state.answers[q.id][tid].points = q.points;
    
    // On affiche la bonne réponse au public
    io.emit('buzzer:true', { teamId: tid });
    
    // On passe en mode révélé (le bouton "Attribuer" va apparaître)
    state.questionState = 'revealed'; 
    state.buzzedTeamId = null; 
    broadcastState();
  });

  socket.on('regie:buzzFalse', () => {
    if (socket.data.role !== 'regie' || state.questionState !== 'buzzed') return;
    const q = state.questions[state.currentQuestionIndex];
    const tid = state.buzzedTeamId; if (!tid) return;
    
    if (!state.answers[q.id][tid]) state.answers[q.id][tid] = { receivedAt: Date.now() };
    state.answers[q.id][tid].status = 'incorrect'; state.answers[q.id][tid].points = 0; state.answers[q.id][tid].locked = true;
    
    io.emit('buzzer:false', { teamId: tid });
    
    state.questionState = 'active'; state.buzzedTeamId = null; state.questionStartedAt = Date.now(); state.questionDurationMs = state.remainingMs;
    broadcastState(); scheduleQuestionEnd();
  });

  socket.on('regie:showRoundTransition', (roundId) => { if (socket.data.role !== 'regie') return; state.mode = 'round_transition'; state.currentRoundId = roundId; broadcastState(); });
  socket.on('regie:showRoundSummary', () => { if (socket.data.role !== 'regie') return; state.mode = 'round_summary'; broadcastState(); });
  socket.on('regie:backToGame', () => { if (socket.data.role !== 'regie') return; state.mode = 'game'; broadcastState(); });

  socket.on('regie:addRound', (r) => { if (socket.data.role !== 'regie') return; state.rounds.push({ id: 'r_' + Date.now(), ...r }); saveData(); broadcastState(); });
  socket.on('regie:deleteRound', ({ id }) => { if (socket.data.role !== 'regie') return; state.rounds = state.rounds.filter(r => r.id !== id); saveData(); broadcastState(); });
  socket.on('regie:addTeam', ({ name, color }) => { if (socket.data.role !== 'regie') return; state.teams.push({ id: 't_' + Date.now(), name, color, score: 0, scoresByRound: {} }); saveData(); broadcastState(); });
  socket.on('regie:deleteTeam', ({ id }) => { if (socket.data.role !== 'regie') return; state.teams = state.teams.filter(t => t.id !== id); saveData(); broadcastState(); });
  socket.on('regie:manualScore', ({ teamId, delta }) => { if (socket.data.role !== 'regie') return; const q = state.questions[state.currentQuestionIndex]; awardPoints(teamId, Number(delta) || 0, q ? q.roundId : null); saveData(); broadcastState(); });

  socket.on('regie:saveQuestion', (qData) => {
    if (socket.data.role !== 'regie') return;
    if (qData.id) {
      const idx = state.questions.findIndex(q => q.id === qData.id);
      if (idx !== -1) { state.questions[idx] = { ...state.questions[idx], ...qData }; }
    } else {
      const newQ = { id: 'q_' + Date.now(), ...qData }; state.questions.push(newQ); state.answers[newQ.id] = {};
    }
    saveData(); io.to('regie').emit('regie:questions', state.questions); broadcastState();
  });

  socket.on('regie:deleteQuestion', ({ index }) => {
    if (socket.data.role !== 'regie' || index === state.currentQuestionIndex) return;
    const deleted = state.questions.splice(index, 1)[0];
    if (deleted) delete state.answers[deleted.id];
    if (index < state.currentQuestionIndex) state.currentQuestionIndex--;
    saveData(); io.to('regie').emit('regie:questions', state.questions); broadcastState();
  });

  socket.on('candidate:answer', ({ value }) => {
    if (socket.data.role !== 'candidate' || state.questionState !== 'active') return;
    const q = state.questions[state.currentQuestionIndex];
    const tid = socket.data.teamId;
    if (!tid || state.answers[q.id][tid]) return;
    state.answers[q.id][tid] = { value, receivedAt: Date.now(), status: 'answered' };
    socket.emit('answer:recorded', { value }); broadcastState();
  });

  socket.on('candidate:buzz', () => {
    if (socket.data.role !== 'candidate' || state.questionState !== 'active') return;
    const q = state.questions[state.currentQuestionIndex];
    const tid = socket.data.teamId;
    if (!tid || (state.answers[q.id][tid] && state.answers[q.id][tid].locked) || state.buzzedTeamId) return;
    state.buzzedTeamId = tid; state.questionState = 'buzzed'; state.remainingMs = computeRemaining(); state.questionStartedAt = null;
    if (questionTimer) clearTimeout(questionTimer);
    if (!state.answers[q.id][tid]) state.answers[q.id][tid] = { receivedAt: Date.now(), status: 'answered' };
    broadcastState();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => { console.log(`\nServeur GENIUS ARENA prêt sur http://localhost:${PORT}\n`); });