export type GameScreen = 'title' | 'playing' | 'paused' | 'gameover';

export type PowerUpType = 'magnet' | 'shield' | 'boost' | 'multiplier';

export type BiomeType = 'temple_road' | 'rope_bridge' | 'waterfall_gorge' | 'ruin_cavern';

export type ObstacleType =
  | 'fallen_tree'
  | 'stone_block'
  | 'fire_trap'
  | 'broken_bridge'
  | 'rolling_boulder'
  | 'low_branch'
  | 'temple_trap';

export type LaneIndex = -1 | 0 | 1;

export interface AudioSettings {
  musicVolume: number; // 0..1
  sfxVolume: number;   // 0..1
  muted: boolean;
}

export interface SaveData {
  schemaVersion: number;
  bestDistance: number;
  totalCoins: number;
  settings: AudioSettings;
}

export interface ActivePowerUps {
  magnet: number;     // remaining seconds
  shield: number;     // remaining seconds (or >0 while active)
  boost: number;      // remaining seconds
  multiplier: number; // remaining seconds
}

export const POWERUP_DURATIONS: Record<PowerUpType, number> = {
  magnet: 10,
  shield: 16,
  boost: 5.5,
  multiplier: 12,
};

export interface PlayerSnapshot {
  lane: LaneIndex;
  x: number;
  y: number;
  isJumping: boolean;
  isSliding: boolean;
  speed: number;
  stumbleTimer: number;
  shielded: boolean;
}

export interface GameStateSnapshot {
  screen: GameScreen;
  score: number;       // distance in meters (integer)
  distance: number;    // float meters
  coins: number;       // coins collected this run
  totalCoins: number;  // lifetime total coins
  bestDistance: number;
  lives: number;       // 1 (+1 if shielded)
  speed: number;
  biome: BiomeType;
  powerUps: ActivePowerUps;
  guardianDistance: number;
  player: PlayerSnapshot;
  isNewBest: boolean;
}

export interface GameHandle {
  state: GameStateSnapshot;
  sim(seconds: number): void;
  start(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  toMenu(): void;
  triggerAction(action: 'left' | 'right' | 'jump' | 'slide'): void;
  grantPowerUp(type: PowerUpType): void;
}

declare global {
  interface Window {
    game?: GameHandle;
    pillowfort?: {
      storage?: {
        get<T = unknown>(key: string, defaultValue?: T): Promise<T | null>;
        set<T>(key: string, value: T): Promise<T>;
        delete(key: string): Promise<void>;
        onAutoSave?(
          cb: (reason: string) => Record<string, unknown> | unknown | void,
          options?: { intervalMs?: number; key?: string }
        ): () => void;
      };
      gamepad?: {
        setControls(controls: unknown): void;
      };
    };
  }
}

// Track geometry constants shared across world, obstacles, and characters
export const LANE_WIDTH = 2.6;
export const TRACK_WIDTH = 8.4;
export const CHUNK_LENGTH = 24;
export const PLAYER_Z = 0;
export const BASE_SPEED = 17.5;
export const MAX_SPEED = 36.0;
