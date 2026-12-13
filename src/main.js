import './styles/main.css';
import { initBackdrop } from './visuals/backdrop';
import { AudioEngine } from './engine/audioEngine';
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
  adminFetchQueue,
  adminCreateSample,
} from './engine/battleLogic';

const audio = new AudioEngine();
const backdrop = initBackdrop(document.getElementById('glCanvas'), () => audio.getEnergy());

let state = {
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
};

// Toast helper
const toastEl = document.getElementById('toast');
let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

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
  } else if (state.myDownloadTs) {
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

// Audio button state sync
audio.onStateChange = (key, playing) => {
  document.getElementById('btnPlayToday').textContent = playing && key === 'today' ? 'Pause' : 'Listen';
  document.getElementById('playA').textContent = playing && key === 'deckA' ? 'Pause A' : 'Listen A';
  document.getElementById('playB').textContent = playing && key === 'deckB' ? 'Pause B' : 'Listen B';
};

// Navigation
const navButtons = document.querySelectorAll('.nav button');
const views = {
  today: document.getElementById('view-today'),
  battle: document.getElementById('view-battle'),
  archive: document.getElementById('view-archive'),
  admin: document.getElementById('view-admin'),
};
const viewOffsets = { today: 0, battle: 1, archive: -1, admin: 0.4 };

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.view;
    audio.stop();
    navButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('active', k === target));
    backdrop.setView(viewOffsets[target]);
    if (target === 'battle') loadBattleView();
    if (target === 'admin') loadAdminQueue();
  });
});

// Perception Modes
document.querySelectorAll('.modes button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.modes button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    backdrop.setMode(Number(btn.dataset.mode));
  });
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

// Load Cycle Data
async function refreshCycle() {
  const data = await fetchActiveCycle(state.user?.id || null);
  state = { ...state, ...data };

  const s = state.todaySample;
  document.getElementById('sampleArtist').textContent = s.original_artist || 'Daily Sample';
  document.getElementById('sampleTitle').textContent = s.title;
  document.getElementById('sampleDay').textContent = `Day ${s.day_number}`;
  document.getElementById('sampleBpm').textContent = s.bpm ? `${s.bpm} BPM` : '-- BPM';
  document.getElementById('sampleKey').textContent = s.musical_key || '--';

  if (s.submissions_close_at) {
    const hrs = Math.max(0, Math.round((new Date(s.submissions_close_at) - Date.now()) / 3600000));
    document.getElementById('sampleWindow').textContent = `Closes in ${hrs}h`;
  }

  const submitBtn = document.getElementById('btnOpenSubmit');
  submitBtn.disabled = Boolean(state.mySubmission);
  submitBtn.textContent = state.mySubmission ? 'Flip Submitted' : 'Submit Flip';

  // Archive
  const tbody = document.getElementById('archiveBody');
  tbody.innerHTML = state.archive.length
    ? state.archive
        .map(
          (item) => `
        <tr>
          <td>#${item.day_number}</td>
          <td>${item.title}</td>
          <td>${item.bpm || '--'} BPM</td>
          <td>${item.musical_key || '--'}</td>
        </tr>`
        )
        .join('')
    : `<tr><td colspan="4" style="color:var(--muted)">No completed battles yet.</td></tr>`;

  updateClocks();
}

// Today Actions
document.getElementById('btnPlayToday').addEventListener('click', () => {
  if (!state.todaySample) return;
  audio.toggleTrack('today', state.todaySample.audio_url);
});

document.getElementById('btnDownload').addEventListener('click', async () => {
  if (!state.todaySample) return;
  if (!state.user && state.todaySample.id !== 'demo-today') {
    openModal('authModal');
    showToast('Sign in to start your 60m Speedrun timer');
    return;
  }
  try {
    state.myDownloadTs = await recordDownloadAndFetch(state.todaySample);
    updateClocks();
    showToast('Sample downloaded — 60m Speedrun clock started');
  } catch (err) {
    showToast(err.message);
  }
});

// Flip Submission Flow
let validatedFlipDuration = null;
document.getElementById('btnOpenSubmit').addEventListener('click', () => {
  if (!state.user) {
    openModal('authModal');
    showToast('Sign in first to submit your flip');
    return;
  }
  if (state.todaySample?.id === 'demo-today') {
    showToast('Upload a real sample in Admin first');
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

// Battle A/B Flow
async function loadBattleView() {
  const sample = state.votingSample;
  const decks = document.getElementById('battleDecks');
  const empty = document.getElementById('battleEmpty');
  document.getElementById('voteProgress').textContent = `${state.myVotesCount} / 3 votes`;

  if (!sample || sample.id === 'demo-today') {
    document.getElementById('battleTitle').textContent = 'Waiting for first flips';
    decks.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = 'Once at least 2 producers submit flips, Blind A/B voting opens here.';
    return;
  }

  document.getElementById('battleTitle').textContent = `Day ${sample.day_number} — ${sample.title}`;

  if (state.showingStandings) {
    decks.style.display = 'none';
    await renderStandings(sample.id);
    return;
  }

  document.getElementById('standingsWrap').style.display = 'none';
  try {
    state.currentPair = await fetchABPair(sample.id);
    if (state.currentPair.length < 2) {
      decks.style.display = 'none';
      empty.style.display = 'block';
      empty.textContent = 'Not enough other flips to pair yet (need at least 2 other submissions).';
    } else {
      empty.style.display = 'none';
      decks.style.display = 'grid';
    }
  } catch (err) {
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
  audio.stop();
  try {
    const res = await castABVote(state.votingSample.id, winner.id, loser.id);
    state.myVotesCount = res.votes_cast;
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

    body.querySelectorAll('[data-play-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.toggleTrack(btn.dataset.playId, btn.dataset.playUrl);
      });
    });
  } catch (err) {
    wrap.style.display = 'none';
    empty.style.display = 'block';
    empty.textContent = err.message;
  }
}

// Admin Panel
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
  const auth = await getCurrentProfile();
  state.user = auth.user;
  state.profile = auth.profile;
  renderAuthUI();
  await refreshCycle();

  onAuthChange(async (nextAuth) => {
    state.user = nextAuth.user;
    state.profile = nextAuth.profile;
    renderAuthUI();
    await refreshCycle();
  });
}

boot();
