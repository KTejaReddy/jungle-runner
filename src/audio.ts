import { AudioSettings } from './types';

export type SfxName =
  | 'footstep_stone'
  | 'footstep_wood'
  | 'coin'
  | 'jump'
  | 'slide'
  | 'lane_switch'
  | 'powerup'
  | 'shield_break'
  | 'stumble'
  | 'guardian_roar'
  | 'gameover'
  | 'ui_click';

const SFX_FILES: Record<SfxName, string> = {
  footstep_stone: 'assets/audio/footstep_stone.wav',
  footstep_wood: 'assets/audio/footstep_wood.wav',
  coin: 'assets/audio/coin.wav',
  jump: 'assets/audio/jump.wav',
  slide: 'assets/audio/slide.wav',
  lane_switch: 'assets/audio/lane_switch.wav',
  powerup: 'assets/audio/powerup.wav',
  shield_break: 'assets/audio/shield_break.wav',
  stumble: 'assets/audio/stumble.wav',
  guardian_roar: 'assets/audio/guardian_roar.wav',
  gameover: 'assets/audio/gameover.wav',
  ui_click: 'assets/audio/ui_click.wav',
};

export class AudioManager {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private buffers = new Map<SfxName, AudioBuffer>();
  private bgmEl: HTMLAudioElement | null = null;
  private settings: AudioSettings;
  private unlocked = false;
  private loadingStarted = false;
  private coinPitchStep = 0;
  private lastCoinTime = 0;

  constructor(initialSettings: AudioSettings) {
    this.settings = { ...initialSettings };
  }

  public unlock(): void {
    if (!this.unlocked) {
      this.unlocked = true;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx && !this.ctx) {
          this.ctx = new AudioCtx();
          this.sfxGain = this.ctx.createGain();
          this.sfxGain.connect(this.ctx.destination);
          this.applyVolumes();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      } catch {
        // Headless or audio-restricted environment
      }
      if (!this.loadingStarted) {
        this.loadingStarted = true;
        this.preloadSfx();
      }
      this.ensureBgm();
    } else if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private ensureBgm(): void {
    if (!this.bgmEl) {
      this.bgmEl = new Audio('assets/audio/jungle_theme.mp3');
      this.bgmEl.loop = true;
      this.bgmEl.preload = 'auto';
      this.applyVolumes();
    }
    if (this.unlocked && !this.settings.muted && this.bgmEl.paused) {
      this.bgmEl.play().catch(() => {});
    }
  }

  private async preloadSfx(): Promise<void> {
    if (!this.ctx) return;
    const entries = Object.entries(SFX_FILES) as [SfxName, string][];
    await Promise.all(
      entries.map(async ([name, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          if (!this.ctx) return;
          const buf = await this.ctx.decodeAudioData(arr);
          this.buffers.set(name, buf);
        } catch {
          // Ignore individual decode failures in headless mode
        }
      })
    );
  }

  public updateSettings(next: AudioSettings): void {
    this.settings = { ...next };
    this.applyVolumes();
    if (this.bgmEl) {
      if (this.settings.muted || this.settings.musicVolume <= 0.001) {
        this.bgmEl.pause();
      } else if (this.unlocked && this.bgmEl.paused) {
        this.bgmEl.play().catch(() => {});
      }
    }
  }

  public getSettings(): AudioSettings {
    return { ...this.settings };
  }

  private applyVolumes(): void {
    const muted = this.settings.muted;
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setValueAtTime(muted ? 0 : this.settings.sfxVolume, this.ctx.currentTime);
    }
    if (this.bgmEl) {
      this.bgmEl.volume = muted ? 0 : Math.max(0, Math.min(1, this.settings.musicVolume * 0.65));
    }
  }

  public setMusicIntensity(isPlaying: boolean, boosted = false): void {
    if (!this.bgmEl) return;
    const base = this.settings.muted ? 0 : this.settings.musicVolume * (isPlaying ? 0.68 : 0.36);
    this.bgmEl.volume = Math.max(0, Math.min(1, base));
    this.bgmEl.playbackRate = boosted ? 1.12 : 1.0;
  }

  public playSfx(name: SfxName, volume = 1.0, playbackRate = 1.0): void {
    if (!this.unlocked || this.settings.muted || this.settings.sfxVolume <= 0.001) return;
    if (!this.ctx || !this.sfxGain) return;
    const buf = this.buffers.get(name);
    if (!buf) return;

    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1.5, volume));
      src.connect(gain);
      gain.connect(this.sfxGain);
      src.start();
    } catch {
      // Safe no-op
    }
  }

  public playCoin(): void {
    const now = performance.now();
    if (now - this.lastCoinTime < 420) {
      this.coinPitchStep = Math.min(10, this.coinPitchStep + 1);
    } else {
      this.coinPitchStep = 0;
    }
    this.lastCoinTime = now;
    const rate = 1.0 + this.coinPitchStep * 0.045;
    this.playSfx('coin', 0.72, rate);
  }

  public playFootstep(isWood: boolean): void {
    const jitter = 0.92 + Math.random() * 0.16;
    this.playSfx(isWood ? 'footstep_wood' : 'footstep_stone', 0.38, jitter);
  }
}
