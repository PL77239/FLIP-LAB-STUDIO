// Lightweight client-side BPM & Musical Key estimator for Admin uploads
const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function estimateBpm(channelData, sampleRate) {
  // Downsample envelope to ~100 Hz
  const hop = Math.floor(sampleRate / 100);
  const maxSamples = Math.min(channelData.length, sampleRate * 35);
  const envLen = Math.floor(maxSamples / hop);
  const env = new Float32Array(envLen);

  for (let i = 0; i < envLen; i++) {
    let sum = 0;
    const start = i * hop;
    for (let j = 0; j < hop; j++) {
      sum += Math.abs(channelData[start + j]);
    }
    env[i] = sum / hop;
  }

  // Onset strength (positive half-wave rectified derivative)
  const onset = new Float32Array(envLen);
  for (let i = 1; i < envLen; i++) {
    onset[i] = Math.max(0, env[i] - env[i - 1]);
  }

  // Autocorrelation for 70-165 BPM (env rate = 100 Hz)
  const envRate = sampleRate / hop;
  const minLag = Math.floor((60 / 165) * envRate);
  const maxLag = Math.floor((60 / 70) * envRate);

  let bestLag = minLag;
  let bestScore = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = 0; i < envLen - lag; i++) {
      score += onset[i] * onset[i + lag];
    }
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let bpm = Math.round((60 * envRate) / bestLag);
  while (bpm < 72) bpm *= 2;
  while (bpm > 165) bpm = Math.round(bpm / 2);
  return bpm;
}

function estimateKey(channelData, sampleRate) {
  // Goertzel-based chroma energy across octaves 2..5
  const chroma = new Float64Array(12);
  const sliceLen = Math.min(channelData.length, sampleRate * 12);
  const step = 4; // downsample 4x for speed
  const effRate = sampleRate / step;
  const N = Math.floor(sliceLen / step);

  for (let pc = 0; pc < 12; pc++) {
    let energy = 0;
    for (let oct = 2; oct <= 5; oct++) {
      const midi = (oct + 1) * 12 + pc;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const omega = (2 * Math.PI * freq) / effRate;
      const coeff = 2 * Math.cos(omega);
      let s0 = 0, s1 = 0, s2 = 0;
      for (let i = 0; i < N; i++) {
        s0 = channelData[i * step] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      energy += s1 * s1 + s2 * s2 - coeff * s1 * s2;
    }
    chroma[pc] = Math.sqrt(Math.max(0, energy));
  }

  let bestKey = 'C minor';
  let bestCorr = -Infinity;

  for (let root = 0; root < 12; root++) {
    let majScore = 0;
    let minScore = 0;
    for (let i = 0; i < 12; i++) {
      const val = chroma[(root + i) % 12];
      majScore += val * MAJOR_PROFILE[i];
      minScore += val * MINOR_PROFILE[i];
    }
    if (majScore > bestCorr) {
      bestCorr = majScore;
      bestKey = `${NOTE_NAMES[root]} major`;
    }
    if (minScore > bestCorr) {
      bestCorr = minScore;
      bestKey = `${NOTE_NAMES[root]} minor`;
    }
  }
  return bestKey;
}

export async function analyzeAudioFile(file) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const buf = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
    const data = audioBuffer.getChannelData(0);
    const bpm = estimateBpm(data, audioBuffer.sampleRate);
    const key = estimateKey(data, audioBuffer.sampleRate);
    return { bpm, key, duration: Math.round(audioBuffer.duration) };
  } finally {
    await ctx.close();
  }
}
