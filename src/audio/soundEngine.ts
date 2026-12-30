export type SoundKind =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promote'
  | 'gameStart'
  | 'gameOver'
  | 'notify'
  | 'premove'
  | 'premoveCancel'
  | 'lowTime'
  | 'puzzleCorrect'
  | 'puzzleWrong'
  | 'puzzleSolved'
  | 'abort';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  public unlock(): void {
    this.ensureContext();
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public play(kind: SoundKind): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (kind) {
      case 'move':
        this.woodTap(ctx, now, 195, 0.18, 0.075);
        break;
      case 'capture':
        this.woodTap(ctx, now, 130, 0.28, 0.11);
        this.woodTap(ctx, now + 0.032, 310, 0.15, 0.055);
        break;
      case 'castle':
        this.woodTap(ctx, now, 190, 0.18, 0.075);
        this.woodTap(ctx, now + 0.105, 230, 0.16, 0.07);
        break;
      case 'check':
        this.woodTap(ctx, now, 175, 0.18, 0.08);
        this.tone(ctx, now + 0.02, 740, 'triangle', 0.11, 0.22);
        this.tone(ctx, now + 0.11, 587, 'triangle', 0.09, 0.24);
        break;
      case 'promote':
        this.tone(ctx, now, 440, 'sine', 0.1, 0.14);
        this.tone(ctx, now + 0.08, 554.37, 'sine', 0.1, 0.16);
        this.tone(ctx, now + 0.16, 659.25, 'sine', 0.11, 0.24);
        break;
      case 'gameStart':
        this.tone(ctx, now, 392, 'sine', 0.09, 0.18);
        this.tone(ctx, now + 0.09, 523.25, 'sine', 0.09, 0.25);
        break;
      case 'gameOver':
        this.tone(ctx, now, 523.25, 'triangle', 0.1, 0.25);
        this.tone(ctx, now + 0.12, 392, 'triangle', 0.1, 0.28);
        this.tone(ctx, now + 0.26, 329.63, 'triangle', 0.12, 0.45);
        break;
      case 'notify':
        this.tone(ctx, now, 620, 'sine', 0.07, 0.14);
        break;
      case 'premove':
        this.woodTap(ctx, now, 320, 0.085, 0.042);
        this.woodTap(ctx, now + 0.038, 480, 0.075, 0.038);
        this.tone(ctx, now + 0.038, 987.77, 'sine', 0.035, 0.075);
        break;
      case 'premoveCancel':
        this.woodTap(ctx, now, 185, 0.07, 0.055);
        this.woodTap(ctx, now + 0.042, 130, 0.055, 0.065);
        break;
      case 'lowTime':
        this.woodTap(ctx, now, 420, 0.09, 0.035);
        this.tone(ctx, now + 0.01, 880, 'triangle', 0.065, 0.08);
        this.tone(ctx, now + 0.11, 880, 'triangle', 0.055, 0.075);
        break;
      case 'puzzleCorrect':
        this.tone(ctx, now, 523.25, 'sine', 0.085, 0.11);
        this.tone(ctx, now + 0.065, 659.25, 'sine', 0.095, 0.16);
        break;
      case 'puzzleWrong':
        this.tone(ctx, now, 220, 'triangle', 0.09, 0.12);
        this.tone(ctx, now + 0.085, 164.81, 'triangle', 0.095, 0.2);
        break;
      case 'puzzleSolved':
        this.tone(ctx, now, 523.25, 'sine', 0.09, 0.14);
        this.tone(ctx, now + 0.07, 659.25, 'sine', 0.095, 0.15);
        this.tone(ctx, now + 0.14, 783.99, 'sine', 0.1, 0.18);
        this.tone(ctx, now + 0.21, 1046.5, 'triangle', 0.1, 0.32);
        break;
      case 'abort':
        this.woodTap(ctx, now, 210, 0.09, 0.06);
        this.tone(ctx, now + 0.05, 349.23, 'sine', 0.07, 0.12);
        this.tone(ctx, now + 0.14, 261.63, 'sine', 0.07, 0.18);
        break;
    }
  }

  private woodTap(ctx: AudioContext, t: number, freq: number, gainPeak: number, dur: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.4, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + dur);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(gainPeak, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private tone(
    ctx: AudioContext,
    t: number,
    freq: number,
    type: OscillatorType,
    gainPeak: number,
    dur: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(gainPeak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }
}
