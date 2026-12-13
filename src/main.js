import './styles/main.css';
import { initBackdrop } from './visuals/backdrop';
import { AudioEngine } from './engine/audioEngine';
import { fetchActiveCycle, recordDownload } from './engine/battleLogic';

const audio = new AudioEngine();
const backdrop = initBackdrop(document.getElementById('glCanvas'), () => audio.getEnergy());

// CET Clock
function updateClock() {
  const now = new Date();
  const cet = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
  document.getElementById('cetClock').textContent = `${cet} CET`;
}
updateClock();
setInterval(updateClock, 15000);

// Navigation
const viewButtons = document.querySelectorAll('.nav button');
const views = {
  today: document.getElementById('view-today'),
  battle: document.getElementById('view-battle'),
  archive: document.getElementById('view-archive'),
};
const viewOffsets = { today: 0, battle: 1, archive: -1 };

viewButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.view;
    viewButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    Object.entries(views).forEach(([k, el]) => el.classList.toggle('active', k === target));
    backdrop.setView(viewOffsets[target]);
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

// Load Data
let currentSample = null;
fetchActiveCycle().then(({ todaySample, archive }) => {
  currentSample = todaySample;
  document.getElementById('sampleTitle').textContent = todaySample.title;
  document.getElementById('sampleDay').textContent = `Day ${todaySample.day_number}`;
  document.getElementById('sampleBpm').textContent = `${todaySample.bpm || '--'} BPM`;
  document.getElementById('sampleKey').textContent = todaySample.musical_key || '--';

  const list = document.getElementById('archiveList');
  list.innerHTML = archive
    .map(
      (item) => `
      <li>
        <span>#${item.day_number}</span>
        <span>${item.title}</span>
        <span>${item.bpm || '--'} BPM</span>
        <span>${item.musical_key || '--'}</span>
      </li>`
    )
    .join('');
});

// Audio & Download
const btnPlay = document.getElementById('btnPlay');
btnPlay.addEventListener('click', () => {
  const playing = audio.toggleSampleLoop();
  btnPlay.textContent = playing ? 'Pause' : 'Listen';
});

document.getElementById('btnDownload').addEventListener('click', async () => {
  if (!currentSample) return;
  await recordDownload(currentSample.id);
  document.getElementById('speedrunTimer').textContent = 'Speedrun window active (60m)';
});
