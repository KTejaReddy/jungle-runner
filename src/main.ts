import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AudioManager } from './audio';
import { ExplorerController, GuardianController } from './characters';
import { InputAction, InputManager } from './input';
import { ObstacleManager } from './obstacles';
import { DEFAULT_SAVE, loadSaveData, persistSaveData, registerAutoSave } from './platform';
import {
  ActivePowerUps,
  AudioSettings,
  BASE_SPEED,
  GameScreen,
  GameStateSnapshot,
  LANE_WIDTH,
  LaneIndex,
  MAX_SPEED,
  POWERUP_DURATIONS,
  PowerUpType,
  SaveData,
} from './types';
import { UIController } from './ui';
import { WorldManager, WorldTextures } from './world';

interface BurstParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const JUMP_VELOCITY = 13.8;
const GRAVITY = 36.0;
const SLIDE_DURATION = 0.72;
const LANE_SWITCH_SPEED = 14.5;

class JungleRushGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;
  private timer = new THREE.Timer();

  private world!: WorldManager;
  private obstacles!: ObstacleManager;
  private explorer = new ExplorerController();
  private guardian = new GuardianController();
  private audio: AudioManager;
  private ui: UIController;
  private input: InputManager;

  // Particle pool for coin bursts, dust, shield shatter
  private particles: BurstParticle[] = [];
  private particleGeo = new THREE.OctahedronGeometry(0.12, 0);

  // Persistent save
  private saveData: SaveData = structuredClone(DEFAULT_SAVE);

  // Runtime state
  private screen: GameScreen = 'title';
  private elapsed = 0;
  private distance = 0;
  private runCoins = 0;
  private speed = BASE_SPEED;
  private isNewBest = false;

  // Player kinematics
  private lane: LaneIndex = 0;
  private playerX = 0;
  private prevPlayerX = 0;
  private playerY = 0;
  private velY = 0;
  private isJumping = false;
  private isSliding = false;
  private slideTimer = 0;
  private stumbleTimer = 0;
  private fellInGap = false;

  // Guardian chase tension (closer when player stumbles!)
  private guardianDistance = 7.4;
  private targetGuardianDistance = 7.4;

  // Power-ups
  private powerUps: ActivePowerUps = {
    magnet: 0,
    shield: 0,
    boost: 0,
    multiplier: 0,
  };

  // Camera juice
  private shakeIntensity = 0;
  private assetsReady = false;
  private resizeHandler: () => void;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

    // Renderer setup (Three.js 0.186.1 best practices)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    // Scene & vibrant atmospheric jungle sky/fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x74c7c4);
    this.scene.fog = new THREE.FogExp2(0x78c8bf, 0.0082);

    // Camera
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 220);
    this.camera.position.set(0, 4.6, 8.2);

    // Physical lighting: bright tropical sun + rich emerald/sky hemisphere fill
    const hemi = new THREE.HemisphereLight(0xd9f7ff, 0x3b6e3c, 1.55);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1cf, 2.8);
    this.sunLight.position.set(16, 28, 14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 75;
    const d = 22;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle glowing sun disc in sky ahead
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(9, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff5cc, fog: false })
    );
    sunDisc.position.set(28, 44, -145);
    this.scene.add(sunDisc);

    // Audio, UI, Input
    this.audio = new AudioManager(this.saveData.settings);
    this.ui = new UIController(this.saveData.settings, {
      onPlay: () => this.startRun(),
      onPause: () => this.pauseGame(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startRun(),
      onMainMenu: () => this.returnToMenu(),
      onSettingsChange: (next: AudioSettings) => {
        this.saveData.settings = { ...next };
        this.audio.updateSettings(next);
        persistSaveData(this.saveData);
      },
      onUiClick: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_click', 0.8);
      },
    });

    this.input = new InputManager(
      this.canvas,
      (action) => this.handleInput(action),
      () => this.audio.unlock()
    );

    // Resize & WebGL context loss handlers
    this.resizeHandler = () => this.handleResize();
    window.addEventListener('resize', this.resizeHandler);
    this.handleResize();

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.screen === 'playing') this.pauseGame();
    });

    this.exposeDebugHandle();
    this.hydrateSave();
    this.bootAssets();
  }

  private handleResize(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    this.camera.aspect = w / h;
    // Slightly widen FOV on narrow portrait phones so all 3 lanes stay framed cleanly
    const baseFov = w < h ? 72 : 60;
    this.camera.fov = baseFov;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private async hydrateSave(): Promise<void> {
    const loaded = await loadSaveData();
    this.saveData = loaded;
    this.audio.updateSettings(loaded.settings);
    this.ui.applyLoadedSettings(loaded.settings);
    this.ui.sync(this.getSnapshot());
    registerAutoSave(() => this.saveData);
  }

  private loadTexture(loader: THREE.TextureLoader, path: string, isColor: boolean): THREE.Texture {
    const tex = loader.load(path);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    return tex;
  }

  private async bootAssets(): Promise<void> {
    const texLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();

    const textures: WorldTextures = {
      templeStone: this.loadTexture(texLoader, 'assets/textures/temple_stone.png', true),
      templeStoneNormal: this.loadTexture(texLoader, 'assets/textures/temple_stone_normal.png', false),
      templeStoneRoughness: this.loadTexture(texLoader, 'assets/textures/temple_stone_roughness.png', false),
      woodPlanks: this.loadTexture(texLoader, 'assets/textures/wood_planks.png', true),
      jungleFoliage: this.loadTexture(texLoader, 'assets/textures/jungle_foliage.png', true),
      mossRock: this.loadTexture(texLoader, 'assets/textures/ancient_moss_rock.png', true),
      mossRockNormal: this.loadTexture(texLoader, 'assets/textures/ancient_moss_rock_normal.png', false),
      mossRockRoughness: this.loadTexture(texLoader, 'assets/textures/ancient_moss_rock_roughness.png', false),
    };

    this.world = new WorldManager(textures);
    this.obstacles = new ObstacleManager(textures);

    this.scene.add(this.world.group);
    this.scene.add(this.obstacles.group);
    this.scene.add(this.explorer.group);
    this.scene.add(this.guardian.group);

    await Promise.all([
      this.world.loadAssets(gltfLoader),
      this.obstacles.loadAssets(gltfLoader),
      this.explorer.load(gltfLoader),
      this.guardian.load(gltfLoader, {
        stoneMap: textures.mossRock,
        stoneNormal: textures.mossRockNormal,
        stoneRoughness: textures.mossRockRoughness,
      }),
    ]);

    this.explorer.group.position.set(0, 0, 0);
    this.guardian.group.position.set(0, 0, 7.0);
    this.assetsReady = true;
    this.ui.sync(this.getSnapshot());

    this.timer.reset();
    requestAnimationFrame((t) => this.loop(t));
  }

  private spawnBurst(pos: THREE.Vector3, colorHex: number, count: number, spread = 4.5): void {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.particleGeo, mat);
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * spread,
          2.0 + Math.random() * spread * 0.9,
          (Math.random() - 0.5) * spread
        ),
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.y -= 14 * dt;
      const s = Math.max(0.01, p.life / p.maxLife);
      p.mesh.scale.setScalar(s);
      p.mesh.rotation.x += dt * 8;
      p.mesh.rotation.y += dt * 6;
    }
  }

  public startRun(): void {
    this.audio.unlock();
    this.screen = 'playing';
    this.distance = 0;
    this.runCoins = 0;
    this.speed = BASE_SPEED;
    this.isNewBest = false;

    this.lane = 0;
    this.playerX = 0;
    this.prevPlayerX = 0;
    this.playerY = 0;
    this.velY = 0;
    this.isJumping = false;
    this.isSliding = false;
    this.slideTimer = 0;
    this.stumbleTimer = 0;
    this.fellInGap = false;

    this.guardianDistance = 4.6;
    this.targetGuardianDistance = 5.1;

    this.powerUps = { magnet: 0, shield: 0, boost: 0, multiplier: 0 };
    this.shakeIntensity = 0.28;

    this.explorer.reset();
    this.explorer.group.position.set(0, 0, 0);
    if (this.world) this.world.rebuildInitialChunks();
    if (this.obstacles) this.obstacles.reset();
    this.input.clearBuffer();

    this.audio.setMusicIntensity(true, false);
    this.audio.playSfx('guardian_roar', 0.7);
    this.ui.sync(this.getSnapshot());
  }

  public pauseGame(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.audio.setMusicIntensity(false, false);
    this.ui.sync(this.getSnapshot());
  }

  public resumeGame(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'playing';
    this.audio.setMusicIntensity(true, this.powerUps.boost > 0);
    this.ui.sync(this.getSnapshot());
  }

  public returnToMenu(): void {
    this.screen = 'title';
    this.lane = 0;
    this.playerX = 0;
    this.playerY = 0;
    this.velY = 0;
    this.isJumping = false;
    this.isSliding = false;
    this.fellInGap = false;
    this.powerUps = { magnet: 0, shield: 0, boost: 0, multiplier: 0 };
    this.explorer.reset();
    this.explorer.group.position.set(0, 0, 0);
    if (this.world) this.world.rebuildInitialChunks();
    if (this.obstacles) this.obstacles.reset();
    this.audio.setMusicIntensity(false, false);
    this.ui.sync(this.getSnapshot());
  }

  private triggerGameOver(fellInGap: boolean): void {
    if (this.screen === 'gameover') return;
    this.screen = 'gameover';
    this.fellInGap = fellInGap;
    this.shakeIntensity = 0.65;

    const finalMeters = Math.floor(this.distance);
    if (finalMeters > this.saveData.bestDistance) {
      this.saveData.bestDistance = finalMeters;
      this.isNewBest = true;
    }
    this.saveData.totalCoins += this.runCoins;
    persistSaveData(this.saveData);

    this.audio.setMusicIntensity(false, false);
    this.audio.playSfx('gameover', 0.9);
    this.audio.playSfx('guardian_roar', 0.65, 0.9);
    this.ui.sync(this.getSnapshot());
  }

  public handleInput(action: InputAction): void {
    if (action === 'pause') {
      if (this.screen === 'playing') this.pauseGame();
      else if (this.screen === 'paused') this.resumeGame();
      return;
    }

    if (this.screen !== 'playing') return;

    if (action === 'left') {
      if (this.lane > -1) {
        this.lane = (this.lane - 1) as LaneIndex;
        this.audio.playSfx('lane_switch', 0.65, 0.95);
      }
    } else if (action === 'right') {
      if (this.lane < 1) {
        this.lane = (this.lane + 1) as LaneIndex;
        this.audio.playSfx('lane_switch', 0.65, 1.05);
      }
    } else if (action === 'jump') {
      if (!this.isJumping) {
        this.performJump();
      }
    } else if (action === 'slide') {
      this.performSlide();
    }
  }

  private performJump(): void {
    this.isJumping = true;
    this.isSliding = false;
    this.slideTimer = 0;
    this.velY = JUMP_VELOCITY;
    this.audio.playSfx('jump', 0.78);
    this.spawnBurst(new THREE.Vector3(this.playerX, 0.15, 0.2), 0xd8c89e, 5, 2.5);
  }

  private performSlide(): void {
    if (this.isJumping) {
      // Fast-fall slam into immediate slide!
      this.velY = Math.min(this.velY, -24);
    }
    this.isSliding = true;
    this.slideTimer = SLIDE_DURATION;
    this.audio.playSfx('slide', 0.75);
    this.spawnBurst(new THREE.Vector3(this.playerX, 0.18, 0.3), 0xc7b892, 5, 2.2);
  }

  public grantPowerUp(type: PowerUpType): void {
    this.powerUps[type] = POWERUP_DURATIONS[type];
    this.audio.playSfx('powerup', 0.85);
    const labels: Record<PowerUpType, [string, string]> = {
      magnet: ['COIN MAGNET!', '#ffc82c'],
      shield: ['RELIC SHIELD!', '#26e8ff'],
      boost: ['SPEED BOOST!', '#ff6e24'],
      multiplier: ['2X COINS!', '#3bf07b'],
    };
    const [txt, col] = labels[type];
    this.ui.showToast(txt, col);
    this.spawnBurst(new THREE.Vector3(this.playerX, this.playerY + 1.1, 0), new THREE.Color(col).getHex(), 12, 5.2);
    if (type === 'boost') {
      this.audio.setMusicIntensity(true, true);
    }
  }

  private stepSimulation(dt: number): void {
    this.elapsed += dt;
    this.input.pollGamepad();

    if (!this.assetsReady) return;

    if (this.screen === 'paused') return;

    if (this.screen === 'title') {
      // Gentle living jungle backdrop behind the title menu
      this.world.update(dt, this.elapsed, 3.2);
      this.explorer.update(dt, this.elapsed, {
        mode: 'title',
        speed: 0,
        laneVelX: 0,
        isJumping: false,
        isSliding: false,
        fellInGap: false,
        powerUps: this.powerUps,
      });
      this.guardian.update(dt, this.elapsed, {
        mode: 'title',
        targetX: 0,
        distanceBehind: 6.4,
        speed: 0,
      });
      this.updateCamera(dt);
      return;
    }

    if (this.screen === 'gameover') {
      if (this.fellInGap) {
        this.velY -= GRAVITY * dt;
        this.playerY = Math.max(-12, this.playerY + this.velY * dt);
        this.explorer.group.position.y = this.playerY;
      }
      this.explorer.update(dt, this.elapsed, {
        mode: 'gameover',
        speed: 0,
        laneVelX: 0,
        isJumping: false,
        isSliding: false,
        fellInGap: this.fellInGap,
        powerUps: this.powerUps,
      });
      this.guardian.update(dt, this.elapsed, {
        mode: 'gameover',
        targetX: this.playerX,
        distanceBehind: this.fellInGap ? 4.8 : 2.1,
        speed: 0,
      });
      this.updateParticles(dt);
      this.updateCamera(dt);
      return;
    }

    // --- ACTIVE GAMEPLAY ---
    // Consume buffered jump right on landing
    if (!this.isJumping) {
      const buffered = this.input.consumeBuffered((a) => a === 'jump');
      if (buffered === 'jump') this.performJump();
    }

    // Power-up timers
    const wasBoosted = this.powerUps.boost > 0;
    for (const k of ['magnet', 'shield', 'boost', 'multiplier'] as PowerUpType[]) {
      if (this.powerUps[k] > 0) {
        this.powerUps[k] = Math.max(0, this.powerUps[k] - dt);
      }
    }
    if (wasBoosted && this.powerUps.boost <= 0) {
      this.audio.setMusicIntensity(true, false);
    }

    // Gradual speed escalation + speed boost
    const naturalSpeed = Math.min(MAX_SPEED, BASE_SPEED + this.distance * 0.015);
    const targetSpeed = this.powerUps.boost > 0 ? Math.min(MAX_SPEED + 10, naturalSpeed * 1.48) : naturalSpeed;
    this.speed = THREE.MathUtils.lerp(this.speed, targetSpeed, Math.min(1, dt * 4.5));

    // Advance distance
    this.distance += this.speed * dt;

    // Horizontal lane interpolation
    this.prevPlayerX = this.playerX;
    const targetX = this.lane * LANE_WIDTH;
    this.playerX = THREE.MathUtils.lerp(this.playerX, targetX, Math.min(1, dt * LANE_SWITCH_SPEED));
    const laneVelX = (this.playerX - this.prevPlayerX) / Math.max(0.001, dt);

    // Vertical jump physics
    if (this.isJumping) {
      this.velY -= GRAVITY * dt;
      this.playerY += this.velY * dt;
      if (this.playerY <= 0) {
        this.playerY = 0;
        this.velY = 0;
        this.isJumping = false;
        this.spawnBurst(new THREE.Vector3(this.playerX, 0.12, 0), 0xc7b892, 4, 2.0);
      }
    }

    // Slide timer
    if (this.isSliding) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0) {
        this.isSliding = false;
        this.slideTimer = 0;
      }
    }

    // Stumble recovery & Guardian distance tension
    if (this.stumbleTimer > 0) {
      this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
      this.targetGuardianDistance = 2.9;
    } else {
      this.targetGuardianDistance = this.powerUps.boost > 0 ? 7.2 : 5.1;
    }
    this.guardianDistance = THREE.MathUtils.lerp(this.guardianDistance, this.targetGuardianDistance, Math.min(1, dt * 2.2));

    this.explorer.group.position.set(this.playerX, this.playerY, 0);

    // Update world & obstacles
    this.world.update(dt, this.elapsed, this.speed);
    const collected = this.obstacles.update(
      dt,
      this.elapsed,
      this.speed,
      this.distance,
      this.playerX,
      this.playerY,
      this.powerUps.magnet > 0
    );

    if (collected.coinsCollected > 0) {
      const mult = this.powerUps.multiplier > 0 ? 2 : 1;
      this.runCoins += collected.coinsCollected * mult;
      this.explorer.triggerCoinPulse();
      this.audio.playCoin();
      this.spawnBurst(new THREE.Vector3(this.playerX, this.playerY + 1.0, -0.3), 0xffdc47, 5, 3.4);
    }

    for (const pu of collected.powerUpsCollected) {
      this.grantPowerUp(pu);
    }

    // Real collision detection
    const hit = this.obstacles.checkCollisions(
      this.playerX,
      this.playerY,
      this.isSliding,
      this.powerUps.shield > 0,
      this.powerUps.boost > 0
    );

    if (hit.type === 'boost_smash') {
      this.shakeIntensity = 0.32;
      this.audio.playSfx('stumble', 0.6, 1.35);
      if (hit.obstaclePos) this.spawnBurst(hit.obstaclePos.clone().setY(1.0), 0xff8c24, 10, 6.5);
    } else if (hit.type === 'shield_save') {
      this.powerUps.shield = 0;
      this.shakeIntensity = 0.42;
      this.audio.playSfx('shield_break', 0.9);
      this.ui.showToast('SHIELD SAVED YOU!', '#26e8ff');
      this.spawnBurst(new THREE.Vector3(this.playerX, this.playerY + 1.0, 0), 0x38f2ff, 14, 6.0);
    } else if (hit.type === 'stumble') {
      if (this.stumbleTimer > 0.2) {
        // Second stumble while Guardian is right behind you -> caught!
        this.triggerGameOver(false);
      } else {
        this.stumbleTimer = 5.0;
        this.explorer.triggerStumble();
        this.shakeIntensity = 0.35;
        this.audio.playSfx('stumble', 0.85);
        this.audio.playSfx('guardian_roar', 0.65, 1.05);
        this.ui.showToast('STUMBLED! GUARDIAN CLOSING IN!', '#ff7d3b');
      }
    } else if (hit.type === 'gap_fall') {
      this.triggerGameOver(true);
    } else if (hit.type === 'fatal') {
      this.triggerGameOver(false);
    }

    // Character animations & footsteps
    const biome = this.world.getCurrentBiome();
    const isFootstep = this.explorer.update(dt, this.elapsed, {
      mode: 'playing',
      speed: this.speed,
      laneVelX,
      isJumping: this.isJumping,
      isSliding: this.isSliding,
      fellInGap: false,
      powerUps: this.powerUps,
    });
    if (isFootstep) {
      this.audio.playFootstep(biome === 'rope_bridge');
    }

    const isStomp = this.guardian.update(dt, this.elapsed, {
      mode: 'playing',
      targetX: this.playerX,
      distanceBehind: this.guardianDistance,
      speed: this.speed,
    });
    if (isStomp && this.guardianDistance < 5.5) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
    }

    this.updateParticles(dt);
    this.updateCamera(dt);
    this.ui.sync(this.getSnapshot());
  }

  private updateCamera(dt: number): void {
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.4);
    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;

    const aspect = this.camera.aspect;
    const isPortrait = aspect < 0.85;

    if (this.screen === 'title') {
      // Heroic cinematic three-quarter angle framing both Explorer & looming Guardian
      const orbit = Math.sin(this.elapsed * 0.45) * 0.85;
      this.camera.position.set(4.6 + orbit, 3.0, -4.6);
      this.camera.lookAt(0, 1.65, 2.8);
      return;
    }

    if (this.screen === 'gameover') {
      this.camera.position.lerp(new THREE.Vector3(this.playerX * 0.7 + 3.2, 4.0, 6.2), Math.min(1, dt * 3.5));
      this.camera.lookAt(this.playerX * 0.5, 1.4, 0.5);
      return;
    }

    // Responsive third-person chase camera with dynamic FOV speed sense
    const targetFov = (isPortrait ? 72 : 60) + (this.speed - BASE_SPEED) * 0.42 + (this.powerUps.boost > 0 ? 7 : 0);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4.5));
    this.camera.updateProjectionMatrix();

    const camX = THREE.MathUtils.lerp(this.camera.position.x, this.playerX * 0.68, Math.min(1, dt * 8.5));
    const camY = THREE.MathUtils.lerp(
      this.camera.position.y,
      (isPortrait ? 6.2 : 5.75) + this.playerY * 0.35 - (this.isSliding ? 0.35 : 0),
      Math.min(1, dt * 7.5)
    );
    const camZ = THREE.MathUtils.lerp(
      this.camera.position.z,
      (isPortrait ? 10.2 : 9.2) + (this.powerUps.boost > 0 ? 0.6 : 0),
      Math.min(1, dt * 5.0)
    );

    this.camera.position.set(camX + sx, camY + sy, camZ);
    this.camera.lookAt(this.playerX * 0.42, 1.35 + this.playerY * 0.25, -10.0);
  }

  private loop(time: number): void {
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    this.stepSimulation(dt);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((t) => this.loop(t));
  }

  public getSnapshot(): GameStateSnapshot {
    return {
      screen: this.screen,
      score: Math.floor(this.distance),
      distance: Number(this.distance.toFixed(1)),
      coins: this.runCoins,
      totalCoins: this.saveData.totalCoins,
      bestDistance: this.saveData.bestDistance,
      lives: this.screen === 'gameover' ? 0 : 1 + (this.powerUps.shield > 0 ? 1 : 0),
      speed: Number(this.speed.toFixed(1)),
      biome: this.world ? this.world.getCurrentBiome() : 'temple_road',
      powerUps: { ...this.powerUps },
      guardianDistance: Number(this.guardianDistance.toFixed(2)),
      player: {
        lane: this.lane,
        x: Number(this.playerX.toFixed(2)),
        y: Number(this.playerY.toFixed(2)),
        isJumping: this.isJumping,
        isSliding: this.isSliding,
        speed: Number(this.speed.toFixed(1)),
        stumbleTimer: Number(this.stumbleTimer.toFixed(2)),
        shielded: this.powerUps.shield > 0,
      },
      isNewBest: this.isNewBest,
    };
  }

  private exposeDebugHandle(): void {
    const self = this;
    window.game = {
      get state() {
        return self.getSnapshot();
      },
      sim(seconds: number) {
        const step = 1 / 60;
        const steps = Math.max(1, Math.round(seconds / step));
        for (let i = 0; i < steps; i++) {
          self.stepSimulation(step);
        }
        self.renderer.render(self.scene, self.camera);
      },
      start: () => self.startRun(),
      pause: () => self.pauseGame(),
      resume: () => self.resumeGame(),
      restart: () => self.startRun(),
      toMenu: () => self.returnToMenu(),
      triggerAction: (a) => self.handleInput(a),
      grantPowerUp: (p) => self.grantPowerUp(p),
    };
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new JungleRushGame();
});
