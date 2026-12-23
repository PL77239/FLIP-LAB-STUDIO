import './styles/main.css';
import { initBackdrop } from './visuals/backdrop';
import { AudioEngine } from './engine/audioEngine';
import { analyzeAudioFile } from './engine/bpmDetector';
import {
  getCurrentProfile,
  onAuthChange,
  signInWithProvider,
  signOut,
  updateProfile,
} from './engine/auth';
import {
  fetchActiveCycle,
  recordDownloadAndFetch,
  uploadFlipSubmission,
  fetchABPair,
  castABVote,
  fetchLeaderboard,
  fetchGlobalRanking,
  adminFetchQueue,
  adminCreateSample,
} from './engine/battleLogic';

const audio = new AudioEngine();
const backdrop = initBackdrop(document.getElementById('glCanvas'), () => audio.getEnergy());

let state = {
  activeView: 'today',
  user: null,
  profile: null,
  todaySample: null,
  votingSample: null,
  archive: [],
  myDownloadTs: null,
  mySubmission: null,
  myVotesCount: 0,
  currentPair: [],
  showingStandings: false,
  rankingPeriod: '30d',
  phase: 'empty',
  featuredSample: null,
  submissionCount: 0,
  heardA: false,
  heardB: false,
};

function fmtTime(sec) {
  if (!sec || !isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = String(Math.floor(sec % 60)).padStart(2, '0');
  return `${m}:${s}`;
}

// Toast
const toastEl = document.getElementById('toast');
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

// Morphing SVG logo + Acoustic Lens visualizer loop
const logoPaths = {
  today: 'M16 3 L29 16 L16 29 L3 16 Z',
  battle: 'M5 6 L27 6 L27 26 L5 26 Z',
  ranking: 'M16 3 L28 13 L23 28 L9 28 L4 13 Z',
  archive: 'M16 3 L28 10 L28 22 L16 29 L4 22 L4 10 Z',
  admin: 'M16 2 L20 12 L30 16 L20 20 L16 30 L12 20 L2 16 L12 12 Z',
};

const lensCanvas = document.getElementById('lensCanvas');
const lensCtx = lensCanvas.getContext('2d');

function renderAudioVisuals() {
  lensCtx.clearRect(0, 0, 240, 240);
  const bins = audio.getBins();
  const cx = 120, cy = 120;
  const baseR = 82;

  lensCtx.beginPath();
  const points = 48;
  for (let i = 0; i <= points; i++) {
    const a = (i / points) * Math.PI * 2;
    const val = bins && audio.currentKey === 'today' ? bins[i % 24] / 255 : 0;
    const r = baseR + val * 26;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) lensCtx.moveTo(x, y);
    else lensCtx.lineTo(x, y);
  }
  lensCtx.closePath();
  lensCtx.strokeStyle = audio.currentKey === 'today' ? 'rgba(233, 213, 255, 0.85)' : 'rgba(168, 85, 247, 0.35)';
  lensCtx.lineWidth = 1.5;
  lensCtx.stroke();

  if (audio.isPlaying) {
    const p = audio.getProgress();
    if (audio.currentKey === 'today') {
      document.getElementById('todayTime').textContent = `${fmtTime(p.current)} / ${fmtTime(p.duration)}`;
    } else if (audio.currentKey === 'deckA') {
      document.getElementById('progFillA').style.width = `${p.ratio * 100}%`;
      document.getElementById('timeA').textContent = `${fmtTime(p.current)} / ${fmtTime(p.duration)}`;
    } else if (audio.currentKey === 'deckB') {
      document.getElementById('progFillB').style.width = `${p.ratio * 100}%`;
      document.getElementById('timeB').textContent = `${fmtTime(p.current)} / ${fmtTime(p.duration)}`;
    }
  }
  requestAnimationFrame(renderAudioVisuals);
}
requestAnimationFrame(renderAudioVisuals);

// Acoustic Lens Varispeed Drag + Scroll
const lensEl = document.getElementById('acousticLens');
const lensPitchEl = document.getElementById('lensPitch');
let draggingLens = false;
let dragStartY = 0;
let dragStartRate = 1.0;

function updatePitchUI(rate) {
  audio.setPitchRate(rate);
  const pct = Math.round((audio.pitchRate - 1) * 100);
  lensPitchEl.textContent = pct > 0 ? `+${pct}%` : `${pct}%`;
}

lensEl.addEventListener('pointerdown', (e) => {
  draggingLens = true;
  dragStartY = e.clientY;
  dragStartRate = audio.pitchRate;
  lensEl.setPointerCapture(e.pointerId);
});

lensEl.addEventListener('pointermove', (e) => {
  if (!draggingLens) return;
  const dy = dragStartY - e.clientY;
  updatePitchUI(dragStartRate + dy * 0.0012);
});

lensEl.addEventListener('pointerup', () => { draggingLens = false; });
lensEl.addEventListener('dblclick', () => updatePitchUI(1.0));
lensEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  updatePitchUI(audio.pitchRate - Math.sign(e.deltaY) * 0.01);
}, { passive: false });

// CET Clock & Speedrun Timer
function updateClocks() {
  const now = new Date();
  const cet = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
  document.getElementById('cetClock').textContent = `${cet} CET`;

  const badge = document.getElementById('speedrunBadge');
  if (state.mySubmission) {
    badge.style.display = 'inline-flex';
    badge.textContent = state.mySubmission.is_speedrun
      ? 'Submitted • <60m Speedrun'
      : 'Flip Submitted';
  } else if (state.phase === 'submit' && state.myDownloadTs) {
    const elapsedSec = Math.floor((Date.now() - new Date(state.myDownloadTs).getTime()) / 1000);
    const leftSec = 3600 - elapsedSec;
    badge.style.display = 'inline-flex';
    if (leftSec > 0) {
      const m = String(Math.floor(leftSec / 60)).padStart(2, '0');
      const s = String(leftSec % 60).padStart(2, '0');
      badge.textContent = `Speedrun window ${m}:${s}`;
    } else {
      badge.textContent = 'Standard window open';
    }
  } else {
    badge.style.display = 'none';
  }
}
setInterval(updateClocks, 1000);
updateClocks();

// Audio state sync
audio.onStateChange = (key, playing) => {
  document.getElementById('btnPlayToday').textContent = playing && key === 'today' ? 'Pause' : 'Listen';
  lensEl.classList.toggle('playing', playing && key === 'today');
  document.getElementById('playA').textContent = playing && key === 'deckA' ? 'Pause A' : 'Listen A';
  document.getElementById('playB').textContent = playing && key === 'deckB' ? 'Pause B' : 'Listen B';
  document.getElementById('deckCardA').classList.toggle('active', playing && key === 'deckA');
  document.getElementById('deckCardB').classList.toggle('active', playing && key === 'deckB');
  if (playing && key === 'deckA') state.heardA = true;
  if (playing && key === 'deckB') state.heardB = true;
  syncVoteButtons();
  document.querySelectorAll('[data-play-id]').forEach((btn) => {
    btn.textContent = playing && key === btn.dataset.playId ? 'Pause' : 'Play';
  });
  if (!playing) {
    document.getElementById('progFillA').style.width = '0%';
    document.getElementById('progFillB').style.width = '0%';
  }
};

// Navigation
const navButtons = document.querySelectorAll('.nav button');
const views = {
  today: document.getElementById('view-today'),
  battle: document.getElementById('view-battle'),
  ranking: document.getElementById('view-ranking'),
  archive: document.getElementById('view-archive'),
  admin: document.getElementById('view-admin'),
};
const viewOffsets = { today: 0, battle: 1, ranking: -0.5, archive: -1, admin: 0.45 };
const hints = {
  today: 'Space play/pause • Drag lens for varispeed • Double-click resets pitch',
  battle: 'Listen to both decks, then vote • A / B switch • ← / → vote',
  ranking: 'Cumulative Elo across completed battles (start 1200)',
  archive: 'Replay completed samples',
  admin: 'Drop audio file to auto-detect BPM & Key',
};

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.view;
    state.activeView = target;
    audio.stop();
    navButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('active', k === target));
    backdrop.setView(viewOffsets[target]);
    document.getElementById('logoPath').setAttribute('d', logoPaths[target]);
    document.getElementById('shortcutHint').textContent = hints[target];
    if (target === 'battle') loadBattleView();
    if (target === 'ranking') loadRankingView();
    if (target === 'admin') loadAdminQueue();
  });
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (document.querySelector('.modal-backdrop.open')) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (state.activeView === 'today' && state.todaySample) {
      audio.toggleTrack('today', state.todaySample.audio_url);
    } else if (state.activeView === 'battle') {
      if (audio.isPlaying) audio.stop();
      else if (state.currentPair[0]) audio.toggleTrack('deckA', state.currentPair[0].audio_url);
    }
  } else if (state.activeView === 'battle' && !state.showingStandings && state.currentPair.length === 2) {
    if (e.key.toLowerCase() === 'a') audio.toggleTrack('deckA', state.currentPair[0].audio_url);
    if (e.key.toLowerCase() === 'b') audio.toggleTrack('deckB', state.currentPair[1].audio_url);
    if (e.key === 'ArrowLeft') handleVote(0);
    if (e.key === 'ArrowRight') handleVote(1);
  }
});

// Progress bar scrubbing
document.getElementById('progTrackA').addEventListener('click', (e) => {
  if (audio.currentKey !== 'deckA') return;
  const rect = e.currentTarget.getBoundingClientRect();
  audio.seek((e.clientX - rect.left) / rect.width);
});
document.getElementById('progTrackB').addEventListener('click', (e) => {
  if (audio.currentKey !== 'deckB') return;
  const rect = e.currentTarget.getBoundingClientRect();
  audio.seek((e.clientX - rect.left) / rect.width);
});

// Modals
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

// Auth UI
function renderAuthUI() {
  const btnAuth = document.getElementById('btnAuth');
  const navAdmin = document.getElementById('navAdmin');
  if (state.profile) {
    btnAuth.textContent = `@${state.profile.handle}`;
    navAdmin.classList.toggle('hidden', !state.profile.is_admin);
    document.getElementById('authModalTitle').textContent = 'Producer Profile';
    document.getElementById('authLoggedOut').style.display = 'none';
    document.getElementById('authLoggedIn').style.display = 'block';
    document.getElementById('profHandle').value = state.profile.handle;
    document.getElementById('profCountry').value = state.profile.country_code || 'EU';
  } else {
    btnAuth.textContent = 'Sign in';
    navAdmin.classList.add('hidden');
    document.getElementById('authModalTitle').textContent = 'Sign in';
    document.getElementById('authLoggedOut').style.display = 'flex';
    document.getElementById('authLoggedIn').style.display = 'none';
  }
}

document.getElementById('btnAuth').addEventListener('click', () => openModal('authModal'));
document.getElementById('btnDiscord').addEventListener('click', () =>
  signInWithProvider('discord').catch((e) => showToast(e.message))
);
document.getElementById('btnGoogle').addEventListener('click', () =>
  signInWithProvider('google').catch((e) => showToast(e.message))
);
document.getElementById('btnSignOut').addEventListener('click', async () => {
  await signOut();
  closeModal('authModal');
  showToast('Signed out');
});

document.getElementById('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    state.profile = await updateProfile(
      state.user.id,
      document.getElementById('profHandle').value,
      document.getElementById('profCountry').value
    );
    renderAuthUI();
    closeModal('authModal');
    showToast('Profile saved');
  } catch (err) {
    showToast(err.message);
  }
});

function hoursUntil(iso) {
  return Math.max(0, Math.round((new Date(iso) - Date.now()) / 3600000));
}

function syncVoteButtons() {
  const ready = state.heardA && state.heardB && state.currentPair.length === 2;
  document.getElementById('voteA').disabled = !ready;
  document.getElementById('voteB').disabled = !ready;
}

function bindPlayButtons(root) {
  root.querySelectorAll('[data-play-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.toggleTrack(btn.dataset.playId, btn.dataset.playUrl);
    });
  });
}

// Cycle Data
async function refreshCycle() {
  const data = await fetchActiveCycle(state.user?.id || null);
  state = { ...state, ...data };

  const s = state.featuredSample || state.todaySample;
  backdrop.setSeed(s?.day_number || 0);

  if (!s) {
    document.getElementById('sampleArtist').textContent = 'Flip Lab';
    document.getElementById('sampleTitle').textContent = 'No sample published yet';
    document.getElementById('sampleDay').textContent = 'Day --';
    document.getElementById('sampleBpm').textContent = '-- BPM';
    document.getElementById('sampleKey').textContent = '--';
    document.getElementById('sampleWindow').textContent = 'Waiting for the next drop';
  } else {
    document.getElementById('sampleArtist').textContent = s.original_artist || 'Daily Sample';
    const titleEl = document.getElementById('sampleTitle');
    titleEl.textContent = s.title;
    titleEl.classList.toggle('long', (s.title || '').length > 28);
    document.getElementById('sampleDay').textContent = `Day ${s.day_number}`;
    document.getElementById('sampleBpm').textContent = s.bpm ? `${s.bpm} BPM` : '-- BPM';
    document.getElementById('sampleKey').textContent = s.musical_key || '--';

    if (state.phase === 'submit') {
      document.getElementById('sampleWindow').textContent = `Submissions close in ${hoursUntil(s.submissions_close_at)}h`;
    } else if (state.phase === 'vote') {
      document.getElementById('sampleWindow').textContent = `Voting closes in ${hoursUntil(s.voting_close_at)}h`;
    } else if (state.phase === 'demo') {
      document.getElementById('sampleWindow').textContent = 'Demo mode';
    } else {
      document.getElementById('sampleWindow').textContent = 'Battle closed';
    }
  }

  const submitBtn = document.getElementById('btnOpenSubmit');
  const canSubmit = state.phase === 'submit' && !state.mySubmission;
  submitBtn.disabled = !canSubmit;
  submitBtn.textContent = state.mySubmission
    ? 'Flip Submitted'
    : state.phase === 'submit'
      ? 'Submit Flip'
      : 'Submissions closed';

  const downloadBtn = document.getElementById('btnDownload');
  downloadBtn.disabled = !s?.audio_url && state.phase !== 'demo';
  downloadBtn.textContent = s?.audio_url?.endsWith('.mp3') ? 'Download .mp3' : 'Download sample';

  const tbody = document.getElementById('archiveBody');
  tbody.innerHTML = state.archive.length
    ? state.archive
        .map(
          (item, i) => `
        <tr>
          <td>#${item.day_number}</td>
          <td>${item.title}</td>
          <td>${item.bpm || '--'} BPM</td>
          <td>${item.musical_key || '--'}</td>
          <td>${
            item.audio_url
              ? `<button class="btn sm" data-play-url="${item.audio_url}" data-play-id="ar-${i}">Play</button>`
              : '—'
          }</td>
        </tr>`
        )
        .join('')
    : `<tr><td colspan="5" style="color:var(--muted)">No completed battles yet.</td></tr>`;

  bindPlayButtons(tbody);
  updateClocks();
}

// Today Actions
document.getElementById('btnPlayToday').addEventListener('click', () => {
  const sample = state.featuredSample || state.todaySample;
  if (!sample) return;
  audio.toggleTrack('today', sample.audio_url);
});

document.getElementById('btnDownload').addEventListener('click', async () => {
  const sample = state.featuredSample || state.todaySample;
  if (!sample) return;
  if (!sample.audio_url && sample.id !== 'demo-today') {
    showToast('No audio file is attached to this sample');
    return;
  }
  try {
    const recorded = await recordDownloadAndFetch(sample, { record: Boolean(state.user) });
    if (recorded) state.myDownloadTs = recorded;
    updateClocks();
    if (state.user && state.phase === 'submit') {
      showToast('Sample downloaded — 60m Speedrun clock started');
    } else if (!state.user && state.phase === 'submit') {
      showToast('Sample downloaded. Sign in next time to start the Speedrun clock');
    } else {
      showToast('Sample downloaded');
    }
  } catch (err) {
    showToast(err.message);
  }
});

// Flip Submission
let validatedFlipDuration = null;
document.getElementById('btnOpenSubmit').addEventListener('click', () => {
  if (!state.user) {
    openModal('authModal');
    showToast('Sign in first to submit your flip');
    return;
  }
  if (state.phase === 'demo' || state.todaySample?.id === 'demo-today') {
    showToast('Upload a real sample in Admin first');
    return;
  }
  if (state.phase !== 'submit') {
    showToast('Submissions are closed for this battle');
    return;
  }
  openModal('submitModal');
});

document.getElementById('flipFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const info = document.getElementById('flipValidationInfo');
  validatedFlipDuration = null;
  if (!file) return;
  info.textContent = 'Checking audio duration...';
  try {
    validatedFlipDuration = await audio.validateFlipFile(file);
    info.textContent = `Ready • ${validatedFlipDuration}s (${(file.size / 1024 / 1024).toFixed(1)} MB)`;
  } catch (err) {
    info.textContent = err.message;
  }
});

document.getElementById('submitFlipForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = document.getElementById('flipFile').files[0];
  if (!file || !validatedFlipDuration) {
    showToast('Select a valid 15–95s audio file');
    return;
  }
  const btn = document.getElementById('btnConfirmSubmit');
  btn.disabled = true;
  btn.textContent = 'Uploading...';
  try {
    state.mySubmission = await uploadFlipSubmission(
      state.todaySample.id,
      state.user.id,
      file,
      validatedFlipDuration
    );
    closeModal('submitModal');
    await refreshCycle();
    showToast(state.mySubmission.is_speedrun ? 'Flip live! <60m Speedrun earned' : 'Flip uploaded!');
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Upload Flip';
  }
});

// Battle A/B
async function loadBattleView() {
  const sample = state.votingSample;
  const decks = document.getElementById('battleDecks');
  const empty = document.getElementById('battleEmpty');
  const note = document.getElementById('battleNote');
  const countPill = document.getElementById('flipCountPill');
  const standingsBtn = document.getElementById('btnToggleStandings');
  const voteProgress = document.getElementById('voteProgress');
  const votingOpen = state.phase === 'vote';
  standingsBtn.style.display = votingOpen ? 'inline-flex' : 'none';
  voteProgress.style.display = votingOpen ? 'inline-flex' : 'none';
  const votesLabel = state.myVotesCount >= 3
    ? `${state.myVotesCount} votes · standings open`
    : `${state.myVotesCount} / 3 votes`;
  voteProgress.textContent = votesLabel;
  countPill.style.display = state.submissionCount ? 'inline-flex' : 'none';
  countPill.textContent = `${state.submissionCount} flip${state.submissionCount === 1 ? '' : 's'}`;
  note.textContent = '';
  if (!votingOpen) state.showingStandings = false;

  if (state.phase === 'demo') {
    document.getElementById('battleTitle').textContent = 'Demo mode';
    decks.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = 'Connect the live database and publish a sample to open Blind A/B voting.';
    return;
  }

  if (state.phase === 'submit') {
    document.getElementById('battleTitle').textContent = state.featuredSample
      ? `Day ${state.featuredSample.day_number} — submissions open`
      : 'Submissions open';
    decks.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = 'Voting opens after the 24h submission window. Drop your flip on Today, then come back to judge.';
    document.getElementById('standingsWrap').style.display = 'none';
    return;
  }

  if (!sample) {
    document.getElementById('battleTitle').textContent = state.featuredSample
      ? `Day ${state.featuredSample.day_number} — battle closed`
      : 'No active battle yet';
    decks.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = state.featuredSample
      ? 'This battle is closed. Open Ranking for the league table, or Archive to replay the sample.'
      : 'Once a sample is published and producers submit flips, Blind A/B voting opens here.';
    document.getElementById('standingsWrap').style.display = 'none';
    return;
  }

  document.getElementById('battleTitle').textContent = `Day ${sample.day_number} — ${sample.title}`;
  note.textContent = 'Listen to both decks before you vote. Names stay hidden until you unlock standings.';

  if (state.showingStandings) {
    decks.style.display = 'none';
    await renderStandings(sample.id);
    return;
  }

  document.getElementById('standingsWrap').style.display = 'none';
  try {
    const nextPair = await fetchABPair(sample.id);
    const pairChanged = nextPair.map((p) => p.id).join() !== state.currentPair.map((p) => p.id).join();
    state.currentPair = nextPair;
    if (pairChanged) {
      state.heardA = false;
      state.heardB = false;
    }
    if (state.currentPair.length < 2) {
      decks.style.display = 'none';
      empty.style.display = 'block';
      empty.textContent = state.submissionCount < 2
        ? 'Need at least 2 flips before Blind A/B can start.'
        : 'No other flips left to pair against yours yet.';
    } else {
      empty.style.display = 'none';
      decks.style.display = 'grid';
      document.getElementById('timeA').textContent = `0:00 / ${fmtTime(state.currentPair[0].duration_sec)}`;
      document.getElementById('timeB').textContent = `0:00 / ${fmtTime(state.currentPair[1].duration_sec)}`;
    }
    syncVoteButtons();
  } catch (err) {
    decks.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = err.message || 'Could not load an A/B pair.';
    showToast(err.message);
  }
}

document.getElementById('playA').addEventListener('click', () => {
  if (state.currentPair[0]) audio.toggleTrack('deckA', state.currentPair[0].audio_url);
});
document.getElementById('playB').addEventListener('click', () => {
  if (state.currentPair[1]) audio.toggleTrack('deckB', state.currentPair[1].audio_url);
});

async function handleVote(winnerIdx) {
  if (!state.user) {
    openModal('authModal');
    showToast('Sign in to cast A/B votes');
    return;
  }
  const winner = state.currentPair[winnerIdx];
  const loser = state.currentPair[winnerIdx === 0 ? 1 : 0];
  if (!winner || !loser) return;
  if (!state.heardA || !state.heardB) {
    showToast('Listen to both decks before voting');
    return;
  }
  audio.stop();
  try {
    const res = await castABVote(state.votingSample.id, winner.id, loser.id);
    state.myVotesCount = res.votes_cast ?? state.myVotesCount + 1;
    state.heardA = false;
    state.heardB = false;
    showToast(`Vote recorded (+${res.delta} Elo)`);
    await loadBattleView();
  } catch (err) {
    showToast(err.message);
  }
}

document.getElementById('voteA').addEventListener('click', () => handleVote(0));
document.getElementById('voteB').addEventListener('click', () => handleVote(1));

document.getElementById('btnToggleStandings').addEventListener('click', async () => {
  state.showingStandings = !state.showingStandings;
  document.getElementById('btnToggleStandings').textContent = state.showingStandings
    ? 'Back to A/B'
    : 'Standings';
  await loadBattleView();
});

async function renderStandings(sampleId) {
  const wrap = document.getElementById('standingsWrap');
  const body = document.getElementById('standingsBody');
  const empty = document.getElementById('battleEmpty');
  try {
    const rows = await fetchLeaderboard(sampleId);
    empty.style.display = 'none';
    wrap.style.display = 'block';
    body.innerHTML = rows
      .map(
        (r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>@${r.handle} (${r.country_code}) ${r.is_mine ? '• you' : ''}</td>
        <td>${r.elo_rating}</td>
        <td>${r.matches_played}</td>
        <td>${r.is_speedrun ? '<span class="pill">&lt;60m</span>' : '—'}</td>
        <td><button class="btn sm" data-play-url="${r.audio_url}" data-play-id="lb-${i}">Play</button></td>
      </tr>`
      )
      .join('');

    bindPlayButtons(body);
  } catch (err) {
    wrap.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = err.message;
  }
}

// Global Ranking (Cumulative Elo)
document.querySelectorAll('#rankingPeriodToggle button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    state.rankingPeriod = btn.dataset.period;
    document.querySelectorAll('#rankingPeriodToggle button').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    await loadRankingView();
  });
});

async function loadRankingView() {
  const body = document.getElementById('rankingBody');
  body.innerHTML = `<tr><td colspan="6" style="color:var(--muted)">Loading ranking...</td></tr>`;
  try {
    const rows = await fetchGlobalRanking(state.rankingPeriod);
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="6" style="color:var(--muted)">No completed battles in this period yet. Rankings update automatically once voting closes.</td></tr>`;
      return;
    }
    body.innerHTML = rows
      .map((r, i) => {
        const delta = r.rating - 1200;
        const deltaLabel = delta > 0 ? `+${delta}` : `${delta}`;
        return `
        <tr>
          <td>${i + 1}</td>
          <td>@${r.handle} (${r.country_code})${r.is_me ? ' • you' : ''}</td>
          <td>${r.rating}<span class="rating-delta ${delta > 0 ? 'pos' : ''}">(${deltaLabel})</span></td>
          <td>${r.flips_count}</td>
          <td>${r.speedruns_count > 0 ? `<span class="pill">${r.speedruns_count}x &lt;60m</span>` : '—'}</td>
          <td>${
            r.best_flip_url
              ? `<button class="btn sm" data-play-url="${r.best_flip_url}" data-play-id="rk-${i}">Play</button>`
              : '—'
          }</td>
        </tr>`;
      })
      .join('');

    bindPlayButtons(body);
  } catch (err) {
    body.innerHTML = `<tr><td colspan="6" style="color:var(--muted)">${err.message}</td></tr>`;
  }
}

// Admin Panel + Auto BPM/Key Analyzer
document.getElementById('admFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const statusEl = document.getElementById('admAnalyzeStatus');
  if (!file) return;

  if (!document.getElementById('admTitle').value) {
    document.getElementById('admTitle').value = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
  }

  statusEl.textContent = 'Analyzing BPM & key...';
  try {
    const res = await analyzeAudioFile(file);
    document.getElementById('admBpm').value = res.bpm;
    document.getElementById('admKey').value = res.key;
    statusEl.textContent = `Detected ~${res.bpm} BPM • ${res.key} (${res.duration}s)`;
  } catch {
    statusEl.textContent = 'Could not auto-detect — enter BPM & key manually.';
  }
});

async function loadAdminQueue() {
  if (!state.profile?.is_admin) return;
  const tbody = document.getElementById('adminQueueBody');
  try {
    const rows = await adminFetchQueue();
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (r) => `
        <tr>
          <td>#${r.day_number}</td>
          <td>${r.title}</td>
          <td>${r.bpm || '--'} / ${r.musical_key || '--'}</td>
          <td>${new Date(r.publish_at).toLocaleString()}</td>
        </tr>`
          )
          .join('')
      : `<tr><td colspan="4" style="color:var(--muted)">Queue is empty.</td></tr>`;
  } catch (err) {
    showToast(err.message);
  }
}

document.getElementById('adminForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('admSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Uploading...';
  try {
    await adminCreateSample({
      title: document.getElementById('admTitle').value,
      originalArtist: document.getElementById('admArtist').value,
      bpm: document.getElementById('admBpm').value,
      musicalKey: document.getElementById('admKey').value,
      publishAt: document.getElementById('admPublish').value,
      file: document.getElementById('admFile').files[0],
    });
    e.target.reset();
    document.getElementById('admAnalyzeStatus').textContent = '';
    showToast('Sample uploaded & scheduled!');
    await Promise.all([loadAdminQueue(), refreshCycle()]);
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Upload & Schedule';
  }
});

// Boot
async function boot() {
  try {
    const auth = await getCurrentProfile();
    state.user = auth.user;
    state.profile = auth.profile;
    renderAuthUI();
    await refreshCycle();
  } catch (err) {
    document.getElementById('sampleTitle').textContent = 'Could not load the battle';
    showToast(err.message);
  }

  onAuthChange(async (nextAuth) => {
    state.user = nextAuth.user;
    state.profile = nextAuth.profile;
    renderAuthUI();
    await refreshCycle();
  });
}

boot();
