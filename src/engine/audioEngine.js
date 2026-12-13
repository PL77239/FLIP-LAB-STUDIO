// Web Audio API Engine: Real audio playback + Demo Synth fallback + FFT energy
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.dataArray = null;
    this.isPlaying = false;
    this.pitchRate = 1.0;
    this.timer = null;
    this.step = 0;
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

  playDemoChord(freq, dur = 0.65) {
    this.init();
    const now = this.ctx.currentTime;
    [1, 1.2, 1.5, 1.8].forEach((mult, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * mult * this.pitchRate, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.analyser);
      osc.start(now);
      osc.stop(now + dur);
    });
  }

  toggleSampleLoop() {
    this.init();
    if (this.isPlaying) {
      clearInterval(this.timer);
      this.isPlaying = false;
      return false;
    }
    const chords = [185.0, 220.0, 164.81, 146.83];
    this.isPlaying = true;
    const tick = () => {
      this.playDemoChord(chords[this.step % chords.length], 0.9);
      this.step++;
    };
    tick();
    this.timer = setInterval(tick, 950 / this.pitchRate);
    return true;
  }

  setPitch(rate) {
    this.pitchRate = Math.max(0.85, Math.min(1.15, rate));
  }
}
