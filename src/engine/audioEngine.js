// Unified Web Audio Engine: Real Audio URLs + FFT Reactivity + Upload Duration Validator
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.dataArray = null;
    this.currentAudio = null;
    this.currentSource = null;
    this.currentKey = null;
    this.isPlaying = false;
    this.demoTimer = null;
    this.demoStep = 0;
    this.onStateChange = null;
  }

  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  getEnergy() {
    if (!this.analyser || !this.isPlaying) return 0;
    this.analyser.getByteFrequencyData(this.dataArray);
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += this.dataArray[i];
    return sum / (16 * 255);
  }

  stop() {
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.currentTime = 0;
      this.currentAudio = null;
    }
    if (this.demoTimer) {
      clearInterval(this.demoTimer);
      this.demoTimer = null;
    }
    this.isPlaying = false;
    this.currentKey = null;
    if (this.onStateChange) this.onStateChange(null, false);
  }

  toggleTrack(key, url) {
    this.init();
    if (this.isPlaying && this.currentKey === key) {
      this.stop();
      return false;
    }
    this.stop();

    if (!url) {
      this.playDemoLoop(key);
      return true;
    }

    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.src = url;
    audio.loop = key === 'today';

    const source = this.ctx.createMediaElementSource(audio);
    source.connect(this.analyser);

    audio.addEventListener('ended', () => {
      if (!audio.loop) this.stop();
    });

    audio.play().catch((err) => {
      console.warn('Playback failed:', err);
      this.stop();
    });

    this.currentAudio = audio;
    this.currentSource = source;
    this.currentKey = key;
    this.isPlaying = true;
    if (this.onStateChange) this.onStateChange(key, true);
    return true;
  }

  playDemoLoop(key) {
    const chords = [185.0, 220.0, 164.81, 146.83];
    this.currentKey = key;
    this.isPlaying = true;
    if (this.onStateChange) this.onStateChange(key, true);

    const tick = () => {
      const now = this.ctx.currentTime;
      const freq = chords[this.demoStep % chords.length];
      [1, 1.2, 1.5, 1.8].forEach((mult, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq * mult, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.055, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
        osc.connect(gain);
        gain.connect(this.analyser);
        osc.start(now);
        osc.stop(now + 0.88);
      });
      this.demoStep++;
    };
    tick();
    this.demoTimer = setInterval(tick, 950);
  }

  // Client-side validation for flip uploads (15-95s, max 10MB)
  async validateFlipFile(file) {
    const maxBytes = 10 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error('File too large (max 10 MB). Export as 320kbps MP3 or M4A.');
    }
    this.init();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
    const duration = Math.round(audioBuffer.duration);
    if (duration < 15 || duration > 95) {
      throw new Error(`Flip length is ${duration}s. Must be between 15s and 95s.`);
    }
    return duration;
  }
}
