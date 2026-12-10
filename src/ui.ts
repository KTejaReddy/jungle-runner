import { AudioSettings, GameStateSnapshot, POWERUP_DURATIONS, PowerUpType } from './types';

export interface UiCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onResume: () => void;
  onRestart: () => void;
  onMainMenu: () => void;
  onSettingsChange: (next: AudioSettings) => void;
  onUiClick: () => void;
}

const POWERUP_META: Record<PowerUpType, { label: string; color: string; icon: string }> = {
  magnet: { label: 'MAGNET', color: '#ffc82c', icon: 'U' },
  shield: { label: 'SHIELD', color: '#26e8ff', icon: 'O' },
  boost: { label: 'BOOST', color: '#ff6e24', icon: '>>' },
  multiplier: { label: '2X COINS', color: '#3bf07b', icon: '2x' },
};

export class UIController {
  private titleOverlay: HTMLElement;
  private hudOverlay: HTMLElement;
  private pauseOverlay: HTMLElement;
  private gameoverOverlay: HTMLElement;
  private settingsOverlay: HTMLElement;

  // Title elements
  private titleBestEl: HTMLElement;
  private titleCoinsEl: HTMLElement;

  // HUD elements
  private hudDistanceEl: HTMLElement;
  private hudCoinsEl: HTMLElement;
  private hudMultBadge: HTMLElement;
  private hudPowerupsEl: HTMLElement;
  private hudToastEl: HTMLElement;

  // Game over elements
  private goDistanceEl: HTMLElement;
  private goCoinsEl: HTMLElement;
  private goBestEl: HTMLElement;
  private goNewBestEl: HTMLElement;

  // Settings elements
  private musicSlider: HTMLInputElement;
  private sfxSlider: HTMLInputElement;
  private muteBtn: HTMLButtonElement;

  private settings: AudioSettings;
  private toastTimeout: number | null = null;
  private settingsReturnTo: 'title' | 'paused' = 'title';

  constructor(initialSettings: AudioSettings, cb: UiCallbacks) {
    this.settings = { ...initialSettings };

    this.titleOverlay = document.getElementById('screen-title')!;
    this.hudOverlay = document.getElementById('hud-gameplay')!;
    this.pauseOverlay = document.getElementById('screen-pause')!;
    this.gameoverOverlay = document.getElementById('screen-gameover')!;
    this.settingsOverlay = document.getElementById('screen-settings')!;

    this.titleBestEl = document.getElementById('title-best')!;
    this.titleCoinsEl = document.getElementById('title-coins')!;

    this.hudDistanceEl = document.getElementById('hud-distance')!;
    this.hudCoinsEl = document.getElementById('hud-coins')!;
    this.hudMultBadge = document.getElementById('hud-mult-badge')!;
    this.hudPowerupsEl = document.getElementById('hud-powerups')!;
    this.hudToastEl = document.getElementById('hud-toast')!;

    this.goDistanceEl = document.getElementById('go-distance')!;
    this.goCoinsEl = document.getElementById('go-coins')!;
    this.goBestEl = document.getElementById('go-best')!;
    this.goNewBestEl = document.getElementById('go-new-best')!;

    this.musicSlider = document.getElementById('slider-music') as HTMLInputElement;
    this.sfxSlider = document.getElementById('slider-sfx') as HTMLInputElement;
    this.muteBtn = document.getElementById('btn-mute') as HTMLButtonElement;

    // Bind buttons
    document.getElementById('btn-play')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onPlay();
    });
    document.getElementById('btn-title-settings')!.addEventListener('click', () => {
      cb.onUiClick();
      this.openSettings('title');
    });
    document.getElementById('btn-pause')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onPause();
    });
    document.getElementById('btn-resume')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onResume();
    });
    document.getElementById('btn-pause-restart')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onRestart();
    });
    document.getElementById('btn-pause-settings')!.addEventListener('click', () => {
      cb.onUiClick();
      this.openSettings('paused');
    });
    document.getElementById('btn-pause-menu')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onMainMenu();
    });
    document.getElementById('btn-go-restart')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onRestart();
    });
    document.getElementById('btn-go-menu')!.addEventListener('click', () => {
      cb.onUiClick();
      cb.onMainMenu();
    });
    document.getElementById('btn-settings-close')!.addEventListener('click', () => {
      cb.onUiClick();
      this.closeSettings();
    });

    this.musicSlider.addEventListener('input', () => {
      this.settings.musicVolume = Number(this.musicSlider.value) / 100;
      if (this.settings.musicVolume > 0 && this.settings.muted) {
        this.settings.muted = false;
      }
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });

    this.sfxSlider.addEventListener('input', () => {
      this.settings.sfxVolume = Number(this.sfxSlider.value) / 100;
      if (this.settings.sfxVolume > 0 && this.settings.muted) {
        this.settings.muted = false;
      }
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });

    this.muteBtn.addEventListener('click', () => {
      cb.onUiClick();
      this.settings.muted = !this.settings.muted;
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });

    this.syncSettingsUi();
  }

  public applyLoadedSettings(s: AudioSettings): void {
    this.settings = { ...s };
    this.syncSettingsUi();
  }

  private syncSettingsUi(): void {
    this.musicSlider.value = String(Math.round(this.settings.musicVolume * 100));
    this.sfxSlider.value = String(Math.round(this.settings.sfxVolume * 100));
    this.muteBtn.textContent = this.settings.muted ? 'SOUND: OFF' : 'SOUND: ON';
    this.muteBtn.classList.toggle('is-muted', this.settings.muted);
  }

  private openSettings(returnTo: 'title' | 'paused'): void {
    this.settingsReturnTo = returnTo;
    this.settingsOverlay.classList.remove('hidden');
    if (returnTo === 'title') this.titleOverlay.classList.add('hidden');
    if (returnTo === 'paused') this.pauseOverlay.classList.add('hidden');
  }

  private closeSettings(): void {
    this.settingsOverlay.classList.add('hidden');
    if (this.settingsReturnTo === 'title') this.titleOverlay.classList.remove('hidden');
    if (this.settingsReturnTo === 'paused') this.pauseOverlay.classList.remove('hidden');
  }

  public showToast(text: string, accentColor = '#ffd84d'): void {
    this.hudToastEl.textContent = text;
    this.hudToastEl.style.borderColor = accentColor;
    this.hudToastEl.style.color = accentColor;
    this.hudToastEl.classList.remove('hidden', 'toast-pop');
    // Force reflow for pop animation
    void this.hudToastEl.offsetWidth;
    this.hudToastEl.classList.add('toast-pop');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.hudToastEl.classList.add('hidden');
    }, 1400);
  }

  public sync(state: GameStateSnapshot): void {
    const isSettingsOpen = !this.settingsOverlay.classList.contains('hidden');

    if (state.screen === 'title') {
      if (!isSettingsOpen) this.titleOverlay.classList.remove('hidden');
      this.hudOverlay.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.gameoverOverlay.classList.add('hidden');
      this.titleBestEl.textContent = `${state.bestDistance}m`;
      this.titleCoinsEl.textContent = String(state.totalCoins);
      return;
    }

    if (state.screen === 'playing') {
      this.titleOverlay.classList.add('hidden');
      this.settingsOverlay.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.gameoverOverlay.classList.add('hidden');
      this.hudOverlay.classList.remove('hidden');
    } else if (state.screen === 'paused') {
      this.titleOverlay.classList.add('hidden');
      this.hudOverlay.classList.remove('hidden');
      this.gameoverOverlay.classList.add('hidden');
      if (!isSettingsOpen) this.pauseOverlay.classList.remove('hidden');
    } else if (state.screen === 'gameover') {
      this.titleOverlay.classList.add('hidden');
      this.settingsOverlay.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.hudOverlay.classList.add('hidden');
      this.gameoverOverlay.classList.remove('hidden');

      this.goDistanceEl.textContent = `${state.score}m`;
      this.goCoinsEl.textContent = String(state.coins);
      this.goBestEl.textContent = `${state.bestDistance}m`;
      this.goNewBestEl.classList.toggle('hidden', !state.isNewBest);
      return;
    }

    // Update live HUD counters
    this.hudDistanceEl.textContent = `${state.score}m`;
    this.hudCoinsEl.textContent = String(state.coins);
    this.hudMultBadge.classList.toggle('hidden', state.powerUps.multiplier <= 0);

    // Render active power-up bars
    const activeTypes = (Object.keys(state.powerUps) as PowerUpType[]).filter(
      (k) => state.powerUps[k] > 0
    );
    if (activeTypes.length === 0) {
      if (this.hudPowerupsEl.childElementCount > 0) {
        this.hudPowerupsEl.innerHTML = '';
      }
    } else {
      this.hudPowerupsEl.innerHTML = activeTypes
        .map((type) => {
          const meta = POWERUP_META[type];
          const rem = state.powerUps[type];
          const pct = Math.max(0, Math.min(100, (rem / POWERUP_DURATIONS[type]) * 100));
          return `
            <div class="pu-pill" style="--pu-color:${meta.color}">
              <span class="pu-badge">${meta.icon}</span>
              <div class="pu-info">
                <div class="pu-label">${meta.label}</div>
                <div class="pu-bar"><div class="pu-fill" style="width:${pct.toFixed(1)}%"></div></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }
}
