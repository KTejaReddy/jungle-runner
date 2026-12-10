// src/main.ts
import * as THREE4 from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

// src/audio.ts
var SFX_FILES = {
  footstep_stone: "assets/audio/footstep_stone.wav",
  footstep_wood: "assets/audio/footstep_wood.wav",
  coin: "assets/audio/coin.wav",
  jump: "assets/audio/jump.wav",
  slide: "assets/audio/slide.wav",
  lane_switch: "assets/audio/lane_switch.wav",
  powerup: "assets/audio/powerup.wav",
  shield_break: "assets/audio/shield_break.wav",
  stumble: "assets/audio/stumble.wav",
  guardian_roar: "assets/audio/guardian_roar.wav",
  gameover: "assets/audio/gameover.wav",
  ui_click: "assets/audio/ui_click.wav"
};
var AudioManager = class {
  ctx = null;
  sfxGain = null;
  buffers = /* @__PURE__ */ new Map();
  bgmEl = null;
  settings;
  unlocked = false;
  loadingStarted = false;
  coinPitchStep = 0;
  lastCoinTime = 0;
  constructor(initialSettings) {
    this.settings = { ...initialSettings };
  }
  unlock() {
    if (!this.unlocked) {
      this.unlocked = true;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx && !this.ctx) {
          this.ctx = new AudioCtx();
          this.sfxGain = this.ctx.createGain();
          this.sfxGain.connect(this.ctx.destination);
          this.applyVolumes();
        }
        if (this.ctx && this.ctx.state === "suspended") {
          this.ctx.resume().catch(() => {
          });
        }
      } catch {
      }
      if (!this.loadingStarted) {
        this.loadingStarted = true;
        this.preloadSfx();
      }
      this.ensureBgm();
    } else if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {
      });
    }
  }
  ensureBgm() {
    if (!this.bgmEl) {
      this.bgmEl = new Audio("assets/audio/jungle_theme.mp3");
      this.bgmEl.loop = true;
      this.bgmEl.preload = "auto";
      this.applyVolumes();
    }
    if (this.unlocked && !this.settings.muted && this.bgmEl.paused) {
      this.bgmEl.play().catch(() => {
      });
    }
  }
  async preloadSfx() {
    if (!this.ctx) return;
    const entries = Object.entries(SFX_FILES);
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
        }
      })
    );
  }
  updateSettings(next) {
    this.settings = { ...next };
    this.applyVolumes();
    if (this.bgmEl) {
      if (this.settings.muted || this.settings.musicVolume <= 1e-3) {
        this.bgmEl.pause();
      } else if (this.unlocked && this.bgmEl.paused) {
        this.bgmEl.play().catch(() => {
        });
      }
    }
  }
  getSettings() {
    return { ...this.settings };
  }
  applyVolumes() {
    const muted = this.settings.muted;
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setValueAtTime(muted ? 0 : this.settings.sfxVolume, this.ctx.currentTime);
    }
    if (this.bgmEl) {
      this.bgmEl.volume = muted ? 0 : Math.max(0, Math.min(1, this.settings.musicVolume * 0.65));
    }
  }
  setMusicIntensity(isPlaying, boosted = false) {
    if (!this.bgmEl) return;
    const base = this.settings.muted ? 0 : this.settings.musicVolume * (isPlaying ? 0.68 : 0.36);
    this.bgmEl.volume = Math.max(0, Math.min(1, base));
    this.bgmEl.playbackRate = boosted ? 1.12 : 1;
  }
  playSfx(name, volume = 1, playbackRate = 1) {
    if (!this.unlocked || this.settings.muted || this.settings.sfxVolume <= 1e-3) return;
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
    }
  }
  playCoin() {
    const now = performance.now();
    if (now - this.lastCoinTime < 420) {
      this.coinPitchStep = Math.min(10, this.coinPitchStep + 1);
    } else {
      this.coinPitchStep = 0;
    }
    this.lastCoinTime = now;
    const rate = 1 + this.coinPitchStep * 0.045;
    this.playSfx("coin", 0.72, rate);
  }
  playFootstep(isWood) {
    const jitter = 0.92 + Math.random() * 0.16;
    this.playSfx(isWood ? "footstep_wood" : "footstep_stone", 0.38, jitter);
  }
};

// src/characters.ts
import * as THREE from "three";
var ExplorerController = class {
  group = new THREE.Group();
  modelRoot = null;
  hips = null;
  torso = null;
  head = null;
  armL = null;
  armR = null;
  legL = null;
  legR = null;
  scarf = null;
  // Power-up visual auras
  shieldMesh;
  magnetRing;
  boostAura;
  multGroup;
  runPhase = 0;
  prevSin = 0;
  coinPulse = 0;
  stumbleAnim = 0;
  fallAnim = 0;
  baseHipsY = 0.86;
  constructor() {
    const shieldGeo = new THREE.SphereGeometry(1.12, 20, 16);
    const shieldMat = new THREE.MeshStandardMaterial({
      color: 3732223,
      emissive: 1489112,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.28,
      roughness: 0.1,
      metalness: 0.2,
      depthWrite: false
    });
    this.shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldMesh.position.y = 0.95;
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);
    const magGeo = new THREE.TorusGeometry(0.95, 0.055, 10, 28);
    const magMat = new THREE.MeshStandardMaterial({
      color: 16766282,
      emissive: 16751872,
      emissiveIntensity: 1.2,
      roughness: 0.2,
      metalness: 0.8
    });
    this.magnetRing = new THREE.Mesh(magGeo, magMat);
    this.magnetRing.rotation.x = Math.PI / 2;
    this.magnetRing.position.y = 0.9;
    this.magnetRing.visible = false;
    this.group.add(this.magnetRing);
    const boostGeo = new THREE.ConeGeometry(0.95, 2.3, 14, 1, true);
    const boostMat = new THREE.MeshBasicMaterial({
      color: 16747556,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.boostAura = new THREE.Mesh(boostGeo, boostMat);
    this.boostAura.rotation.x = -Math.PI / 2;
    this.boostAura.position.set(0, 0.95, 0.4);
    this.boostAura.visible = false;
    this.group.add(this.boostAura);
    this.multGroup = new THREE.Group();
    this.multGroup.position.y = 1.65;
    const starGeo = new THREE.OctahedronGeometry(0.14, 0);
    const starMat = new THREE.MeshStandardMaterial({
      color: 16770142,
      emissive: 16756224,
      emissiveIntensity: 1.3,
      metalness: 0.7,
      roughness: 0.2
    });
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Mesh(starGeo, starMat);
      const a = i / 3 * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.75, 0, Math.sin(a) * 0.75);
      this.multGroup.add(s);
    }
    this.multGroup.visible = false;
    this.group.add(this.multGroup);
  }
  async load(loader) {
    const gltf = await loader.loadAsync("assets/models/explorer.glb");
    const scene = gltf.scene;
    scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const targetHeight = 1.78;
    if (size.y > 0.01) {
      const s = targetHeight / size.y;
      scene.scale.setScalar(s);
    }
    scene.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(scene);
    scene.position.y -= box2.min.y;
    this.modelRoot = scene;
    this.group.add(scene);
    this.hips = scene.getObjectByName("Hips") ?? null;
    this.torso = scene.getObjectByName("Torso") ?? null;
    this.head = scene.getObjectByName("Head") ?? null;
    this.armL = scene.getObjectByName("ArmL") ?? null;
    this.armR = scene.getObjectByName("ArmR") ?? null;
    this.legL = scene.getObjectByName("LegL") ?? null;
    this.legR = scene.getObjectByName("LegR") ?? null;
    this.scarf = scene.getObjectByName("Scarf") ?? null;
    if (this.hips) {
      this.baseHipsY = this.hips.position.y;
    }
  }
  triggerCoinPulse() {
    this.coinPulse = 1;
  }
  triggerStumble() {
    this.stumbleAnim = 0.65;
  }
  reset() {
    this.runPhase = 0;
    this.prevSin = 0;
    this.coinPulse = 0;
    this.stumbleAnim = 0;
    this.fallAnim = 0;
    this.group.rotation.set(0, 0, 0);
    if (this.modelRoot) {
      this.modelRoot.rotation.set(0, 0, 0);
      this.modelRoot.position.x = 0;
      this.modelRoot.position.z = 0;
    }
  }
  /**
   * Updates character animation. Returns true on a footstep beat while running on ground.
   */
  update(dt, time, opts) {
    let footstep = false;
    this.coinPulse = Math.max(0, this.coinPulse - dt * 5);
    this.stumbleAnim = Math.max(0, this.stumbleAnim - dt * 1.4);
    this.shieldMesh.visible = opts.powerUps.shield > 0;
    if (this.shieldMesh.visible) {
      const pulse = 1 + Math.sin(time * 6) * 0.04;
      this.shieldMesh.scale.setScalar(pulse);
      this.shieldMesh.rotation.y += dt * 1.2;
      const mat = this.shieldMesh.material;
      mat.opacity = opts.powerUps.shield < 2.5 ? 0.16 + Math.abs(Math.sin(time * 16)) * 0.22 : 0.28;
    }
    this.magnetRing.visible = opts.powerUps.magnet > 0;
    if (this.magnetRing.visible) {
      this.magnetRing.rotation.z = time * 4.5;
      this.magnetRing.position.y = 0.85 + Math.sin(time * 5) * 0.12;
    }
    this.boostAura.visible = opts.powerUps.boost > 0;
    if (this.boostAura.visible) {
      this.boostAura.rotation.z = time * 12;
      const sc = 0.92 + Math.sin(time * 18) * 0.1;
      this.boostAura.scale.set(sc, sc, 1 + Math.sin(time * 14) * 0.15);
    }
    this.multGroup.visible = opts.powerUps.multiplier > 0;
    if (this.multGroup.visible) {
      this.multGroup.rotation.y = time * 3.8;
      this.multGroup.position.y = 1.85 + Math.sin(time * 4) * 0.1;
    }
    if (!this.hips || !this.torso || !this.legL || !this.legR || !this.armL || !this.armR) {
      return false;
    }
    if (opts.mode === "paused") return false;
    if (opts.mode === "title") {
      const breath = Math.sin(time * 2.8);
      this.hips.position.y = this.baseHipsY + breath * 0.025;
      this.hips.rotation.set(0, 0, 0);
      this.torso.rotation.set(0.05 + breath * 0.02, Math.sin(time * 0.9) * 0.22, 0);
      if (this.head) this.head.rotation.set(-0.04, Math.sin(time * 0.9) * 0.35, 0);
      this.legL.rotation.set(0.06, 0, 0);
      this.legR.rotation.set(-0.06, 0, 0);
      this.armL.rotation.set(-0.12, 0, 0.14);
      this.armR.rotation.set(0.12, 0, -0.14);
      if (this.scarf) {
        this.scarf.rotation.x = 0.25 + Math.sin(time * 5) * 0.15;
        this.scarf.rotation.y = Math.cos(time * 3.2) * 0.2;
      }
      return false;
    }
    if (opts.mode === "gameover") {
      this.fallAnim = Math.min(1, this.fallAnim + dt * 3.2);
      if (opts.fellInGap) {
        this.hips.position.y = this.baseHipsY;
        this.torso.rotation.set(-0.4, 0, Math.sin(time * 18) * 0.2);
        this.armL.rotation.set(-2.4, 0, 0.5 + Math.sin(time * 22) * 0.3);
        this.armR.rotation.set(-2.4, 0, -0.5 - Math.sin(time * 22) * 0.3);
        this.legL.rotation.set(Math.sin(time * 20) * 0.5, 0, 0);
        this.legR.rotation.set(-Math.sin(time * 20) * 0.5, 0, 0);
      } else {
        this.hips.position.y = THREE.MathUtils.lerp(this.baseHipsY, 0.22, this.fallAnim);
        this.hips.rotation.x = THREE.MathUtils.lerp(0, -1.35, this.fallAnim);
        this.torso.rotation.set(0.1, 0, 0.2 * this.fallAnim);
        this.armL.rotation.set(-1.1 * this.fallAnim, 0, 0.6 * this.fallAnim);
        this.armR.rotation.set(-0.8 * this.fallAnim, 0, -0.7 * this.fallAnim);
        this.legL.rotation.set(0.35 * this.fallAnim, 0, 0.15);
        this.legR.rotation.set(-0.2 * this.fallAnim, 0, -0.15);
      }
      return false;
    }
    const bankZ = THREE.MathUtils.clamp(-opts.laneVelX * 0.032, -0.34, 0.34);
    const bankY = THREE.MathUtils.clamp(-opts.laneVelX * 0.018, -0.22, 0.22);
    const stumbleShake = this.stumbleAnim > 0 ? Math.sin(time * 38) * 0.22 * this.stumbleAnim : 0;
    if (opts.isSliding) {
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, 0.34, Math.min(1, dt * 18));
      this.hips.rotation.x = THREE.MathUtils.lerp(this.hips.rotation.x, 1.08, Math.min(1, dt * 18));
      this.hips.rotation.z = THREE.MathUtils.lerp(this.hips.rotation.z, bankZ * 0.6, Math.min(1, dt * 14));
      this.torso.rotation.set(-0.25, bankY * 0.5, 0);
      if (this.head) this.head.rotation.set(-0.65, 0, 0);
      this.legL.rotation.set(-0.25, 0, 0.12);
      this.legR.rotation.set(0.35, 0, -0.15);
      this.armL.rotation.set(-0.8, 0, 0.65);
      this.armR.rotation.set(-0.5, 0, -0.65);
    } else if (opts.isJumping) {
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.baseHipsY + 0.05, Math.min(1, dt * 14));
      this.hips.rotation.x = THREE.MathUtils.lerp(this.hips.rotation.x, -0.16, Math.min(1, dt * 12));
      this.hips.rotation.z = THREE.MathUtils.lerp(this.hips.rotation.z, bankZ, Math.min(1, dt * 14));
      this.torso.rotation.set(0.18, bankY, 0);
      if (this.head) this.head.rotation.set(-0.1, 0, 0);
      this.legL.rotation.set(-0.75, 0, 0.08);
      this.legR.rotation.set(0.55, 0, -0.08);
      this.armL.rotation.set(-1.15 - this.coinPulse * 0.3, 0, 0.42);
      this.armR.rotation.set(0.65, 0, -0.42);
    } else {
      const strideFreq = 8.8 + (opts.speed - 17.5) * 0.24;
      this.runPhase += dt * strideFreq;
      const s = Math.sin(this.runPhase);
      const c = Math.cos(this.runPhase);
      if (this.prevSin < 0 && s >= 0 || this.prevSin > 0 && s <= 0) {
        footstep = true;
      }
      this.prevSin = s;
      const bounce = Math.abs(c) * 0.095;
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.baseHipsY + bounce, Math.min(1, dt * 20));
      this.hips.rotation.x = THREE.MathUtils.lerp(this.hips.rotation.x, 0.04, Math.min(1, dt * 16));
      this.hips.rotation.z = THREE.MathUtils.lerp(this.hips.rotation.z, bankZ + stumbleShake, Math.min(1, dt * 15));
      const forwardLean = 0.16 + (opts.speed - 17.5) * 8e-3 + this.stumbleAnim * 0.3;
      this.torso.rotation.set(forwardLean, s * 0.16 + bankY, stumbleShake * 0.6);
      if (this.head) {
        this.head.rotation.set(-forwardLean * 0.55, -s * 0.08, 0);
      }
      this.legL.rotation.set(s * 0.95, 0, 0);
      this.legR.rotation.set(-s * 0.95, 0, 0);
      this.armL.rotation.set(-s * 0.85 - this.coinPulse * 0.35, 0, 0.14);
      this.armR.rotation.set(s * 0.85 - this.coinPulse * 0.35, 0, -0.14);
    }
    if (this.scarf) {
      const flutter = Math.sin(time * 16) * 0.22;
      this.scarf.rotation.x = 0.55 + Math.min(0.4, opts.speed * 0.012) + flutter;
      this.scarf.rotation.y = Math.cos(time * 11) * 0.26 - bankZ * 1.4;
    }
    if (this.modelRoot && this.coinPulse > 0.01) {
      const pop = 1 + Math.sin(this.coinPulse * Math.PI) * 0.045;
      this.modelRoot.scale.y = this.modelRoot.scale.x * pop;
    } else if (this.modelRoot) {
      this.modelRoot.scale.y = this.modelRoot.scale.x;
    }
    return footstep;
  }
};
var GuardianController = class {
  group = new THREE.Group();
  body = null;
  head = null;
  armL = null;
  armR = null;
  legL = null;
  legR = null;
  stridePhase = 0;
  prevSin = 0;
  async load(loader, assets) {
    const gltf = await loader.loadAsync("assets/models/guardian.glb");
    const scene = gltf.scene;
    scene.traverse((obj) => {
      if (obj.isMesh) {
        const mesh = obj;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material;
        if (mat && mat.name === "GuardianStone") {
          mat.map = assets.stoneMap;
          mat.normalMap = assets.stoneNormal;
          mat.color.setHex(14081744);
          mat.roughness = 0.88;
          mat.metalness = 0.04;
          mat.needsUpdate = true;
        }
      }
    });
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const targetHeight = 2.95;
    if (size.y > 0.01) {
      scene.scale.setScalar(targetHeight / size.y);
    }
    scene.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(scene);
    scene.position.y -= box2.min.y;
    this.group.add(scene);
    this.body = scene.getObjectByName("GuardianBody") ?? null;
    this.head = scene.getObjectByName("GuardianHead") ?? null;
    this.armL = scene.getObjectByName("ArmL") ?? null;
    this.armR = scene.getObjectByName("ArmR") ?? null;
    this.legL = scene.getObjectByName("LegL") ?? null;
    this.legR = scene.getObjectByName("LegR") ?? null;
  }
  /**
   * Returns true on heavy guardian stomp beat.
   */
  update(dt, time, opts) {
    if (opts.mode === "paused") return false;
    let stomp = false;
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, opts.targetX * 0.72, Math.min(1, dt * 4.5));
    this.group.position.z = THREE.MathUtils.lerp(this.group.position.z, opts.distanceBehind, Math.min(1, dt * 5));
    if (!this.body || !this.armL || !this.armR || !this.legL || !this.legR) return false;
    if (opts.mode === "title") {
      const breath = Math.sin(time * 1.9);
      this.body.position.y = 2 + breath * 0.08;
      this.body.rotation.set(0.08, Math.sin(time * 0.6) * 0.08, 0);
      if (this.head) this.head.rotation.set(0.05, Math.sin(time * 0.7) * 0.14, 0);
      this.armL.rotation.set(-0.2 + breath * 0.08, 0, 0.18);
      this.armR.rotation.set(-0.2 - breath * 0.08, 0, -0.18);
      this.legL.rotation.set(0, 0, 0);
      this.legR.rotation.set(0, 0, 0);
      return false;
    }
    if (opts.mode === "gameover") {
      this.body.position.y = 2.05 + Math.sin(time * 3.5) * 0.06;
      this.body.rotation.set(0.28, 0, 0);
      this.armL.rotation.set(-1.35 + Math.sin(time * 4) * 0.15, 0, 0.35);
      this.armR.rotation.set(-1.35 - Math.sin(time * 4) * 0.15, 0, -0.35);
      return false;
    }
    const freq = 5.4 + (opts.speed - 17.5) * 0.12;
    this.stridePhase += dt * freq;
    const s = Math.sin(this.stridePhase);
    const c = Math.cos(this.stridePhase);
    if (this.prevSin < 0 && s >= 0 || this.prevSin > 0 && s <= 0) {
      stomp = true;
    }
    this.prevSin = s;
    this.body.position.y = 2 + Math.abs(c) * 0.22;
    this.body.rotation.set(0.2, s * 0.14, -s * 0.07);
    if (this.head) this.head.rotation.set(-0.12, -s * 0.1, 0);
    this.legL.rotation.set(s * 0.72, 0, 0);
    this.legR.rotation.set(-s * 0.72, 0, 0);
    this.armL.rotation.set(-s * 0.85 - 0.35, 0, 0.22);
    this.armR.rotation.set(s * 0.85 - 0.35, 0, -0.22);
    return stomp;
  }
};

// src/input.ts
var BUFFER_WINDOW_MS = 180;
var SWIPE_THRESHOLD_PX = 28;
var InputManager = class {
  onAction;
  onFirstGesture;
  buffer = null;
  touchStartX = 0;
  touchStartY = 0;
  touchTracking = false;
  prevPadAxes = { x: 0, y: 0 };
  prevPadButtons = /* @__PURE__ */ new Set();
  keydownHandler;
  touchStartHandler;
  touchMoveHandler;
  touchEndHandler;
  pointerDownHandler;
  constructor(target, onAction, onFirstGesture) {
    this.onAction = onAction;
    this.onFirstGesture = onFirstGesture;
    this.keydownHandler = (e) => {
      this.onFirstGesture();
      if (e.repeat) return;
      switch (e.code) {
        case "ArrowLeft":
        case "KeyA":
          e.preventDefault();
          this.dispatch("left");
          break;
        case "ArrowRight":
        case "KeyD":
          e.preventDefault();
          this.dispatch("right");
          break;
        case "ArrowUp":
        case "Space":
        case "KeyW":
          e.preventDefault();
          this.dispatch("jump");
          break;
        case "ArrowDown":
        case "KeyS":
          e.preventDefault();
          this.dispatch("slide");
          break;
        case "Escape":
        case "KeyP":
          e.preventDefault();
          this.onAction("pause");
          break;
      }
    };
    this.touchStartHandler = (e) => {
      this.onFirstGesture();
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      this.touchStartX = t.clientX;
      this.touchStartY = t.clientY;
      this.touchTracking = true;
    };
    this.touchMoveHandler = (e) => {
      if (!this.touchTracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - this.touchStartX;
      const dy = t.clientY - this.touchStartY;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (ax < SWIPE_THRESHOLD_PX && ay < SWIPE_THRESHOLD_PX) return;
      this.touchTracking = false;
      if (ax > ay) {
        this.dispatch(dx < 0 ? "left" : "right");
      } else {
        this.dispatch(dy < 0 ? "jump" : "slide");
      }
    };
    this.touchEndHandler = () => {
      this.touchTracking = false;
    };
    this.pointerDownHandler = () => {
      this.onFirstGesture();
    };
    window.addEventListener("keydown", this.keydownHandler);
    target.addEventListener("touchstart", this.touchStartHandler, { passive: true });
    target.addEventListener("touchmove", this.touchMoveHandler, { passive: true });
    target.addEventListener("touchend", this.touchEndHandler, { passive: true });
    window.addEventListener("pointerdown", this.pointerDownHandler, { passive: true });
  }
  dispatch(action) {
    this.buffer = {
      action,
      expiresAt: performance.now() + BUFFER_WINDOW_MS
    };
    this.onAction(action);
  }
  consumeBuffered(allowed) {
    if (!this.buffer) return null;
    if (performance.now() > this.buffer.expiresAt) {
      this.buffer = null;
      return null;
    }
    if (allowed(this.buffer.action)) {
      const act = this.buffer.action;
      this.buffer = null;
      return act;
    }
    return null;
  }
  clearBuffer() {
    this.buffer = null;
  }
  pollGamepad() {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad) continue;
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const dead = 0.5;
      if (ax < -dead && this.prevPadAxes.x >= -dead) this.dispatch("left");
      if (ax > dead && this.prevPadAxes.x <= dead) this.dispatch("right");
      if (ay < -dead && this.prevPadAxes.y >= -dead) this.dispatch("jump");
      if (ay > dead && this.prevPadAxes.y <= dead) this.dispatch("slide");
      this.prevPadAxes.x = ax;
      this.prevPadAxes.y = ay;
      const btnAction = [
        [0, "jump"],
        // A / Cross
        [1, "slide"],
        // B / Circle
        [12, "jump"],
        // D-pad Up
        [13, "slide"],
        // D-pad Down
        [14, "left"],
        // D-pad Left
        [15, "right"],
        // D-pad Right
        [9, "pause"]
        // Start
      ];
      for (const [idx, act] of btnAction) {
        const pressed = Boolean(pad.buttons[idx]?.pressed);
        const wasPressed = this.prevPadButtons.has(idx);
        if (pressed && !wasPressed) {
          if (act === "pause") this.onAction("pause");
          else this.dispatch(act);
        }
        if (pressed) this.prevPadButtons.add(idx);
        else this.prevPadButtons.delete(idx);
      }
      break;
    }
  }
  dispose(target) {
    window.removeEventListener("keydown", this.keydownHandler);
    target.removeEventListener("touchstart", this.touchStartHandler);
    target.removeEventListener("touchmove", this.touchMoveHandler);
    target.removeEventListener("touchend", this.touchEndHandler);
    window.removeEventListener("pointerdown", this.pointerDownHandler);
  }
};

// src/obstacles.ts
import * as THREE2 from "three";

// src/types.ts
var POWERUP_DURATIONS = {
  magnet: 10,
  shield: 16,
  boost: 5.5,
  multiplier: 12
};
var LANE_WIDTH = 2.6;
var TRACK_WIDTH = 8.4;
var CHUNK_LENGTH = 24;
var BASE_SPEED = 17.5;
var MAX_SPEED = 36;

// src/obstacles.ts
var POWERUP_COLORS = {
  magnet: 16762924,
  shield: 2550015,
  boost: 16739876,
  multiplier: 3928187
};
var ALL_POWERUPS = ["magnet", "shield", "boost", "multiplier"];
var ObstacleManager = class {
  group = new THREE2.Group();
  obstacles = [];
  coins = [];
  powerUps = [];
  coinTemplate = null;
  nextId = 1;
  spawnTimerZ = -34;
  wavesSincePowerUp = 0;
  // Materials
  woodMat;
  stoneMat;
  mossRockMat;
  foliageMat;
  fireCoreMat;
  fireOuterMat;
  runeWarnMat;
  chasmMat;
  fallbackCoinMat;
  constructor(textures) {
    this.woodMat = new THREE2.MeshStandardMaterial({
      map: textures.woodPlanks,
      roughness: 0.85,
      color: 9134655
    });
    this.stoneMat = new THREE2.MeshStandardMaterial({
      map: textures.templeStone,
      normalMap: textures.templeStoneNormal,
      roughness: 0.82
    });
    this.mossRockMat = new THREE2.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughness: 0.88,
      color: 11977904
    });
    this.foliageMat = new THREE2.MeshStandardMaterial({
      map: textures.jungleFoliage,
      roughness: 0.72,
      color: 8116332
    });
    this.fireCoreMat = new THREE2.MeshBasicMaterial({ color: 16773258 });
    this.fireOuterMat = new THREE2.MeshBasicMaterial({
      color: 16734740,
      transparent: true,
      opacity: 0.88
    });
    this.runeWarnMat = new THREE2.MeshStandardMaterial({
      color: 16754217,
      emissive: 16739072,
      emissiveIntensity: 1.8,
      roughness: 0.3
    });
    this.chasmMat = new THREE2.MeshBasicMaterial({ color: 594710 });
    this.fallbackCoinMat = new THREE2.MeshStandardMaterial({
      color: 16765503,
      emissive: 7358464,
      emissiveIntensity: 0.45,
      metalness: 0.85,
      roughness: 0.22
    });
  }
  async loadAssets(loader) {
    try {
      const gltf = await loader.loadAsync("assets/models/relic_coin.glb");
      const coin = gltf.scene;
      coin.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
        }
      });
      this.coinTemplate = coin;
    } catch {
      this.coinTemplate = null;
    }
  }
  reset() {
    for (const o of this.obstacles) this.group.remove(o.mesh);
    for (const c of this.coins) this.group.remove(c.mesh);
    for (const p of this.powerUps) this.group.remove(p.mesh);
    this.obstacles = [];
    this.coins = [];
    this.powerUps = [];
    this.spawnTimerZ = -34;
    this.wavesSincePowerUp = 0;
    this.spawnCoinLine(0, -14, 5, 2.2, 0.85);
    this.spawnTimerZ = -36;
    for (let i = 0; i < 4; i++) {
      this.spawnNextWave(0, 17.5);
    }
  }
  laneX(lane) {
    return lane * LANE_WIDTH;
  }
  createObstacleMesh(type) {
    const g = new THREE2.Group();
    switch (type) {
      case "fallen_tree": {
        const log = new THREE2.Mesh(new THREE2.CylinderGeometry(0.46, 0.52, LANE_WIDTH * 0.94, 12), this.woodMat);
        log.rotation.z = Math.PI / 2;
        log.position.y = 0.48;
        log.castShadow = true;
        log.receiveShadow = true;
        g.add(log);
        for (const ox of [-0.6, 0.55]) {
          const moss = new THREE2.Mesh(new THREE2.DodecahedronGeometry(0.28, 0), this.foliageMat);
          moss.position.set(ox, 0.86, 0.1);
          g.add(moss);
        }
        return {
          mesh: g,
          halfWidth: 1.05,
          halfLength: 0.48,
          minY: 0,
          maxY: 0.96,
          isGap: false,
          rollSpeed: 0
        };
      }
      case "stone_block": {
        const base = new THREE2.Mesh(new THREE2.BoxGeometry(2.15, 2.45, 1.55), this.stoneMat);
        base.position.y = 1.225;
        base.castShadow = true;
        base.receiveShadow = true;
        g.add(base);
        const cap = new THREE2.Mesh(new THREE2.BoxGeometry(2.35, 0.34, 1.72), this.mossRockMat);
        cap.position.y = 2.55;
        cap.castShadow = true;
        g.add(cap);
        const rune = new THREE2.Mesh(new THREE2.BoxGeometry(0.95, 0.95, 1.62), this.runeWarnMat);
        rune.position.y = 1.35;
        rune.rotation.z = Math.PI / 4;
        g.add(rune);
        return {
          mesh: g,
          halfWidth: 1.02,
          halfLength: 0.72,
          minY: 0,
          maxY: 2.75,
          isGap: false,
          rollSpeed: 0
        };
      }
      case "fire_trap": {
        const basin = new THREE2.Mesh(new THREE2.BoxGeometry(2, 0.42, 1.1), this.mossRockMat);
        basin.position.y = 0.21;
        basin.castShadow = true;
        g.add(basin);
        const flameGroup = new THREE2.Group();
        flameGroup.position.y = 0.42;
        for (const fx of [-0.55, 0, 0.55]) {
          const outer = new THREE2.Mesh(new THREE2.ConeGeometry(0.32, 0.95, 8), this.fireOuterMat);
          outer.position.set(fx, 0.45, 0);
          flameGroup.add(outer);
          const inner = new THREE2.Mesh(new THREE2.ConeGeometry(0.16, 0.62, 6), this.fireCoreMat);
          inner.position.set(fx, 0.32, 0);
          flameGroup.add(inner);
        }
        g.add(flameGroup);
        return {
          mesh: g,
          halfWidth: 0.96,
          halfLength: 0.52,
          minY: 0,
          maxY: 1.05,
          isGap: false,
          rollSpeed: 0,
          animNode: flameGroup
        };
      }
      case "broken_bridge": {
        const pit = new THREE2.Mesh(new THREE2.BoxGeometry(2.35, 0.14, 3.8), this.chasmMat);
        pit.position.y = 0.02;
        g.add(pit);
        for (const sz of [-1.95, 1.95]) {
          const edge = new THREE2.Mesh(new THREE2.BoxGeometry(2.35, 0.18, 0.32), this.woodMat);
          edge.position.set(0, 0.08, sz);
          edge.rotation.x = sz < 0 ? 0.15 : -0.15;
          g.add(edge);
        }
        for (const sx of [-1.05, 1.05]) {
          const warn = new THREE2.Mesh(new THREE2.BoxGeometry(0.18, 0.22, 3.6), this.runeWarnMat);
          warn.position.set(sx, 0.11, 0);
          g.add(warn);
        }
        return {
          mesh: g,
          halfWidth: 0.95,
          halfLength: 1.65,
          minY: -1,
          maxY: 0.28,
          isGap: true,
          rollSpeed: 0
        };
      }
      case "rolling_boulder": {
        const sphere = new THREE2.Mesh(new THREE2.DodecahedronGeometry(0.95, 1), this.mossRockMat);
        sphere.position.y = 0.96;
        sphere.castShadow = true;
        sphere.receiveShadow = true;
        g.add(sphere);
        const band = new THREE2.Mesh(new THREE2.TorusGeometry(0.92, 0.08, 6, 16), this.runeWarnMat);
        sphere.add(band);
        return {
          mesh: g,
          halfWidth: 0.88,
          halfLength: 0.85,
          minY: 0,
          maxY: 1.75,
          isGap: false,
          rollSpeed: 6.5,
          animNode: sphere
        };
      }
      case "low_branch": {
        for (const sx of [-1.15, 1.15]) {
          const post = new THREE2.Mesh(new THREE2.CylinderGeometry(0.16, 0.22, 2.4, 8), this.woodMat);
          post.position.set(sx, 1.2, 0);
          post.castShadow = true;
          g.add(post);
        }
        const branch = new THREE2.Mesh(new THREE2.CylinderGeometry(0.32, 0.36, 2.55, 10), this.woodMat);
        branch.rotation.z = Math.PI / 2;
        branch.position.y = 1.58;
        branch.castShadow = true;
        g.add(branch);
        for (const lx of [-0.75, 0, 0.75]) {
          const leaf = new THREE2.Mesh(new THREE2.DodecahedronGeometry(0.45, 0), this.foliageMat);
          leaf.scale.set(1.2, 0.65, 1);
          leaf.position.set(lx, 2.02, 0);
          g.add(leaf);
        }
        return {
          mesh: g,
          halfWidth: 1.05,
          halfLength: 0.45,
          minY: 1.12,
          // Player sliding height is ~0.82 -> clears cleanly!
          maxY: 2.55,
          isGap: false,
          rollSpeed: 0
        };
      }
      case "temple_trap": {
        for (const sx of [-1.15, 1.15]) {
          const pillar = new THREE2.Mesh(new THREE2.BoxGeometry(0.34, 2.5, 0.42), this.stoneMat);
          pillar.position.set(sx, 1.25, 0);
          pillar.castShadow = true;
          g.add(pillar);
        }
        const beam = new THREE2.Mesh(new THREE2.BoxGeometry(2.55, 0.72, 0.68), this.mossRockMat);
        beam.position.y = 1.65;
        beam.castShadow = true;
        g.add(beam);
        const strip = new THREE2.Mesh(new THREE2.BoxGeometry(2.1, 0.16, 0.74), this.runeWarnMat);
        strip.position.y = 1.45;
        g.add(strip);
        return {
          mesh: g,
          halfWidth: 1.05,
          halfLength: 0.45,
          minY: 1.12,
          maxY: 2.45,
          isGap: false,
          rollSpeed: 0
        };
      }
    }
  }
  spawnObstacle(type, lane, z) {
    const built = this.createObstacleMesh(type);
    built.mesh.position.set(this.laneX(lane), 0, z);
    this.group.add(built.mesh);
    this.obstacles.push({
      id: this.nextId++,
      type,
      lane,
      mesh: built.mesh,
      z,
      halfWidth: built.halfWidth,
      halfLength: built.halfLength,
      minY: built.minY,
      maxY: built.maxY,
      isGap: built.isGap,
      rollSpeed: built.rollSpeed,
      hit: false,
      smashed: false,
      smashVel: new THREE2.Vector3(),
      animNode: built.animNode
    });
  }
  spawnCoin(lane, z, y) {
    let mesh;
    if (this.coinTemplate) {
      mesh = this.coinTemplate.clone();
    } else {
      mesh = new THREE2.Mesh(new THREE2.CylinderGeometry(0.34, 0.34, 0.09, 14), this.fallbackCoinMat);
      mesh.rotation.x = Math.PI / 2;
    }
    const x = this.laneX(lane);
    mesh.position.set(x, y, z);
    this.group.add(mesh);
    this.coins.push({
      mesh,
      lane,
      x,
      y,
      z,
      collected: false,
      magnetized: false
    });
  }
  spawnCoinLine(lane, startZ, count, spacing, y) {
    for (let i = 0; i < count; i++) {
      this.spawnCoin(lane, startZ - i * spacing, y);
    }
  }
  spawnCoinArc(lane, centerZ, count, spanZ, peakY) {
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0.5;
      const z = centerZ + (0.5 - t) * spanZ;
      const arc = 4 * t * (1 - t);
      const y = 0.85 + arc * (peakY - 0.85);
      this.spawnCoin(lane, z, y);
    }
  }
  spawnPowerUp(lane, z) {
    const type = ALL_POWERUPS[Math.floor(Math.random() * ALL_POWERUPS.length)];
    const color = POWERUP_COLORS[type];
    const g = new THREE2.Group();
    const core = new THREE2.Mesh(
      new THREE2.OctahedronGeometry(0.46, 0),
      new THREE2.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.2,
        roughness: 0.15,
        metalness: 0.4
      })
    );
    g.add(core);
    const halo = new THREE2.Mesh(
      new THREE2.TorusGeometry(0.66, 0.06, 8, 22),
      new THREE2.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })
    );
    g.add(halo);
    const x = this.laneX(lane);
    const y = 1.15;
    g.position.set(x, y, z);
    this.group.add(g);
    this.powerUps.push({
      type,
      mesh: g,
      lane,
      x,
      y,
      z,
      collected: false
    });
  }
  /**
   * Guaranteed fair wave generator:
   * Every wave leaves at least one safe/clearable path and scales spacing with speed.
   */
  spawnNextWave(distance, speed) {
    const lanes = [-1, 0, 1];
    const z = this.spawnTimerZ;
    const difficulty = Math.min(1, distance / 900);
    const shuffled = [...lanes].sort(() => Math.random() - 0.5);
    const safeLane = shuffled[0];
    const laneB = shuffled[1];
    const laneC = shuffled[2];
    const jumpTypes = ["fallen_tree", "fire_trap", "broken_bridge"];
    const slideTypes = ["low_branch", "temple_trap"];
    const blockTypes = ["stone_block", "rolling_boulder"];
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
    const patternRoll = Math.random();
    if (patternRoll < 0.22) {
      const obs = Math.random() < 0.5 ? pick(jumpTypes) : pick(slideTypes);
      this.spawnObstacle(obs, laneB, z);
      this.spawnCoinLine(safeLane, z + 3, 5, 2, 0.85);
    } else if (patternRoll < 0.48) {
      this.spawnObstacle(pick(blockTypes), laneB, z);
      const secondType = Math.random() < 0.5 ? pick(jumpTypes) : pick(slideTypes);
      this.spawnObstacle(secondType, laneC, z);
      this.spawnCoinLine(safeLane, z + 4, 5, 2.1, 0.85);
    } else if (patternRoll < 0.72) {
      const jType = pick(jumpTypes);
      this.spawnObstacle(jType, safeLane, z);
      this.spawnCoinArc(safeLane, z, 5, 6.4, 2.45);
      this.spawnObstacle(pick(blockTypes), laneB, z);
      if (difficulty > 0.2 || Math.random() < 0.65) {
        this.spawnObstacle(pick(blockTypes), laneC, z);
      }
    } else {
      const sType = pick(slideTypes);
      this.spawnObstacle(sType, safeLane, z);
      this.spawnCoinLine(safeLane, z + 3.5, 4, 2.2, 0.52);
      this.spawnObstacle(pick(blockTypes), laneB, z);
      if (difficulty > 0.15 || Math.random() < 0.6) {
        this.spawnObstacle(Math.random() < 0.5 ? pick(jumpTypes) : "stone_block", laneC, z);
      }
    }
    this.wavesSincePowerUp++;
    if (this.wavesSincePowerUp >= 4 && Math.random() < 0.52) {
      this.wavesSincePowerUp = 0;
      const puLane = lanes[Math.floor(Math.random() * 3)];
      this.spawnPowerUp(puLane, z - 8.5);
    }
    const baseGap = THREE2.MathUtils.lerp(20.5, 16.5, difficulty);
    const speedFactor = speed / 17.5;
    this.spawnTimerZ -= baseGap * Math.max(1, speedFactor * 0.92);
  }
  update(dt, time, speed, distance, playerX, playerY, magnetActive) {
    const moveZ = speed * dt;
    this.spawnTimerZ += moveZ;
    while (this.spawnTimerZ > -135) {
      this.spawnNextWave(distance, speed);
    }
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      if (o.smashed) {
        o.mesh.position.addScaledVector(o.smashVel, dt);
        o.smashVel.y -= 24 * dt;
        o.mesh.rotation.x += dt * 7;
        o.mesh.rotation.z += dt * 5;
        if (o.mesh.position.y < -10 || o.mesh.position.z > 20) {
          this.group.remove(o.mesh);
          this.obstacles.splice(i, 1);
        }
        continue;
      }
      const stepZ = (speed + o.rollSpeed) * dt;
      o.z += stepZ;
      o.mesh.position.z = o.z;
      if (o.type === "rolling_boulder" && o.animNode) {
        o.animNode.rotation.x += stepZ * 1.1;
      } else if (o.type === "fire_trap" && o.animNode) {
        const s = 0.88 + Math.sin(time * 20 + o.id) * 0.18;
        o.animNode.scale.set(1, s, 1);
      }
      if (o.z > 18) {
        this.group.remove(o.mesh);
        this.obstacles.splice(i, 1);
      }
    }
    let coinsCollected = 0;
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += moveZ;
      c.mesh.rotation.y = time * 3.4 + i * 0.4;
      if (magnetActive && c.z > -16 && c.z < 3.5) {
        c.magnetized = true;
      }
      if (c.magnetized) {
        c.x = THREE2.MathUtils.lerp(c.x, playerX, Math.min(1, dt * 14));
        c.y = THREE2.MathUtils.lerp(c.y, playerY + 0.9, Math.min(1, dt * 14));
        c.z = THREE2.MathUtils.lerp(c.z, 0, Math.min(1, dt * 14));
      }
      c.mesh.position.set(c.x, c.y + Math.sin(time * 4 + i) * 0.08, c.z);
      const dx = Math.abs(c.x - playerX);
      const dy = Math.abs(c.y - (playerY + 0.85));
      const dz = Math.abs(c.z);
      if (dx < 1.08 && dy < 1.15 && dz < 1.15) {
        c.collected = true;
        coinsCollected++;
        this.group.remove(c.mesh);
        this.coins.splice(i, 1);
        continue;
      }
      if (c.z > 16) {
        this.group.remove(c.mesh);
        this.coins.splice(i, 1);
      }
    }
    const powerUpsCollected = [];
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      const p = this.powerUps[i];
      p.z += moveZ;
      p.mesh.position.set(p.x, p.y + Math.sin(time * 3.8 + i) * 0.16, p.z);
      p.mesh.rotation.y = time * 2.6;
      if (p.mesh.children[1]) {
        p.mesh.children[1].rotation.x = time * 3.2;
      }
      const dx = Math.abs(p.x - playerX);
      const dy = Math.abs(p.y - (playerY + 0.9));
      const dz = Math.abs(p.z);
      if (dx < 1.18 && dy < 1.3 && dz < 1.25) {
        p.collected = true;
        powerUpsCollected.push(p.type);
        this.group.remove(p.mesh);
        this.powerUps.splice(i, 1);
        continue;
      }
      if (p.z > 16) {
        this.group.remove(p.mesh);
        this.powerUps.splice(i, 1);
      }
    }
    return { coinsCollected, powerUpsCollected };
  }
  checkCollisions(playerX, playerY, isSliding, shieldActive, boostActive) {
    const pHalfW = 0.36;
    const pHalfL = 0.36;
    const pMinY = playerY;
    const pMaxY = playerY + (isSliding ? 0.82 : 1.68);
    for (const o of this.obstacles) {
      if (o.hit || o.smashed) continue;
      const ox = this.laneX(o.lane);
      const dz = Math.abs(o.z);
      if (dz > o.halfLength + pHalfL) continue;
      const dx = Math.abs(ox - playerX);
      if (dx > o.halfWidth + pHalfW) continue;
      if (o.isGap) {
        if (playerY <= 0.24 && dz < o.halfLength * 0.82 && dx < o.halfWidth * 0.85) {
          if (boostActive) {
            continue;
          }
          if (shieldActive) {
            o.hit = true;
            return { type: "shield_save", obstaclePos: o.mesh.position.clone() };
          }
          o.hit = true;
          return { type: "gap_fall", obstaclePos: o.mesh.position.clone() };
        }
        continue;
      }
      if (pMaxY > o.minY && pMinY < o.maxY) {
        if (boostActive) {
          o.smashed = true;
          o.smashVel.set((ox >= playerX ? 1 : -1) * (8 + Math.random() * 6), 11, -14);
          return { type: "boost_smash", obstaclePos: o.mesh.position.clone() };
        }
        if (shieldActive) {
          o.smashed = true;
          o.smashVel.set((ox >= playerX ? 1 : -1) * 7, 9, -8);
          return { type: "shield_save", obstaclePos: o.mesh.position.clone() };
        }
        if (dx > o.halfWidth - 0.16 && o.type !== "low_branch" && o.type !== "temple_trap") {
          o.hit = true;
          return { type: "stumble", obstaclePos: o.mesh.position.clone() };
        }
        o.hit = true;
        return { type: "fatal", obstaclePos: o.mesh.position.clone() };
      }
    }
    return { type: "none" };
  }
};

// src/platform.ts
var STORAGE_KEY = "jungle_rush_save_v1";
var DEFAULT_SAVE = {
  schemaVersion: 1,
  bestDistance: 0,
  totalCoins: 0,
  settings: {
    musicVolume: 0.55,
    sfxVolume: 0.85,
    muted: false
  }
};
var memoryFallback = /* @__PURE__ */ new Map();
function sanitizeSave(raw) {
  if (!raw || typeof raw !== "object") {
    return structuredClone(DEFAULT_SAVE);
  }
  const obj = raw;
  const rawSettings = obj.settings && typeof obj.settings === "object" ? obj.settings : {};
  const clamp01 = (v, fallback) => {
    const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
    return Math.max(0, Math.min(1, n));
  };
  return {
    schemaVersion: 1,
    bestDistance: typeof obj.bestDistance === "number" && Number.isFinite(obj.bestDistance) && obj.bestDistance >= 0 ? Math.floor(obj.bestDistance) : DEFAULT_SAVE.bestDistance,
    totalCoins: typeof obj.totalCoins === "number" && Number.isFinite(obj.totalCoins) && obj.totalCoins >= 0 ? Math.floor(obj.totalCoins) : DEFAULT_SAVE.totalCoins,
    settings: {
      musicVolume: clamp01(rawSettings.musicVolume, DEFAULT_SAVE.settings.musicVolume),
      sfxVolume: clamp01(rawSettings.sfxVolume, DEFAULT_SAVE.settings.sfxVolume),
      muted: typeof rawSettings.muted === "boolean" ? rawSettings.muted : DEFAULT_SAVE.settings.muted
    }
  };
}
function readLocalFallback() {
  try {
    const s = window.localStorage.getItem(STORAGE_KEY);
    if (s) return JSON.parse(s);
  } catch {
  }
  const mem = memoryFallback.get(STORAGE_KEY);
  return mem ? JSON.parse(mem) : null;
}
function writeLocalFallback(data) {
  const serialized = JSON.stringify(data);
  memoryFallback.set(STORAGE_KEY, serialized);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
  }
}
async function loadSaveData() {
  const storage = window.pillowfort?.storage;
  if (storage) {
    try {
      const result = await Promise.race([
        storage.get(STORAGE_KEY, void 0),
        new Promise((resolve) => setTimeout(() => resolve(null), 600))
      ]);
      if (result) {
        return sanitizeSave(result);
      }
    } catch {
    }
  }
  return sanitizeSave(readLocalFallback());
}
function persistSaveData(data) {
  const clean = sanitizeSave(data);
  const storage = window.pillowfort?.storage;
  if (storage) {
    storage.set(STORAGE_KEY, clean).catch(() => {
    });
  } else {
    writeLocalFallback(clean);
  }
}
function registerAutoSave(getSnapshot) {
  const storage = window.pillowfort?.storage;
  if (storage?.onAutoSave) {
    return storage.onAutoSave(() => ({ [STORAGE_KEY]: sanitizeSave(getSnapshot()) }), {
      intervalMs: 1e4
    });
  }
  return () => {
  };
}

// src/ui.ts
var POWERUP_META = {
  magnet: { label: "MAGNET", color: "#ffc82c", icon: "U" },
  shield: { label: "SHIELD", color: "#26e8ff", icon: "O" },
  boost: { label: "BOOST", color: "#ff6e24", icon: ">>" },
  multiplier: { label: "2X COINS", color: "#3bf07b", icon: "2x" }
};
var UIController = class {
  titleOverlay;
  hudOverlay;
  pauseOverlay;
  gameoverOverlay;
  settingsOverlay;
  // Title elements
  titleBestEl;
  titleCoinsEl;
  // HUD elements
  hudDistanceEl;
  hudCoinsEl;
  hudMultBadge;
  hudPowerupsEl;
  hudToastEl;
  // Game over elements
  goDistanceEl;
  goCoinsEl;
  goBestEl;
  goNewBestEl;
  // Settings elements
  musicSlider;
  sfxSlider;
  muteBtn;
  settings;
  toastTimeout = null;
  settingsReturnTo = "title";
  constructor(initialSettings, cb) {
    this.settings = { ...initialSettings };
    this.titleOverlay = document.getElementById("screen-title");
    this.hudOverlay = document.getElementById("hud-gameplay");
    this.pauseOverlay = document.getElementById("screen-pause");
    this.gameoverOverlay = document.getElementById("screen-gameover");
    this.settingsOverlay = document.getElementById("screen-settings");
    this.titleBestEl = document.getElementById("title-best");
    this.titleCoinsEl = document.getElementById("title-coins");
    this.hudDistanceEl = document.getElementById("hud-distance");
    this.hudCoinsEl = document.getElementById("hud-coins");
    this.hudMultBadge = document.getElementById("hud-mult-badge");
    this.hudPowerupsEl = document.getElementById("hud-powerups");
    this.hudToastEl = document.getElementById("hud-toast");
    this.goDistanceEl = document.getElementById("go-distance");
    this.goCoinsEl = document.getElementById("go-coins");
    this.goBestEl = document.getElementById("go-best");
    this.goNewBestEl = document.getElementById("go-new-best");
    this.musicSlider = document.getElementById("slider-music");
    this.sfxSlider = document.getElementById("slider-sfx");
    this.muteBtn = document.getElementById("btn-mute");
    document.getElementById("btn-play").addEventListener("click", () => {
      cb.onUiClick();
      cb.onPlay();
    });
    document.getElementById("btn-title-settings").addEventListener("click", () => {
      cb.onUiClick();
      this.openSettings("title");
    });
    document.getElementById("btn-pause").addEventListener("click", () => {
      cb.onUiClick();
      cb.onPause();
    });
    document.getElementById("btn-resume").addEventListener("click", () => {
      cb.onUiClick();
      cb.onResume();
    });
    document.getElementById("btn-pause-restart").addEventListener("click", () => {
      cb.onUiClick();
      cb.onRestart();
    });
    document.getElementById("btn-pause-settings").addEventListener("click", () => {
      cb.onUiClick();
      this.openSettings("paused");
    });
    document.getElementById("btn-pause-menu").addEventListener("click", () => {
      cb.onUiClick();
      cb.onMainMenu();
    });
    document.getElementById("btn-go-restart").addEventListener("click", () => {
      cb.onUiClick();
      cb.onRestart();
    });
    document.getElementById("btn-go-menu").addEventListener("click", () => {
      cb.onUiClick();
      cb.onMainMenu();
    });
    document.getElementById("btn-settings-close").addEventListener("click", () => {
      cb.onUiClick();
      this.closeSettings();
    });
    this.musicSlider.addEventListener("input", () => {
      this.settings.musicVolume = Number(this.musicSlider.value) / 100;
      if (this.settings.musicVolume > 0 && this.settings.muted) {
        this.settings.muted = false;
      }
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });
    this.sfxSlider.addEventListener("input", () => {
      this.settings.sfxVolume = Number(this.sfxSlider.value) / 100;
      if (this.settings.sfxVolume > 0 && this.settings.muted) {
        this.settings.muted = false;
      }
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });
    this.muteBtn.addEventListener("click", () => {
      cb.onUiClick();
      this.settings.muted = !this.settings.muted;
      this.syncSettingsUi();
      cb.onSettingsChange({ ...this.settings });
    });
    this.syncSettingsUi();
  }
  applyLoadedSettings(s) {
    this.settings = { ...s };
    this.syncSettingsUi();
  }
  syncSettingsUi() {
    this.musicSlider.value = String(Math.round(this.settings.musicVolume * 100));
    this.sfxSlider.value = String(Math.round(this.settings.sfxVolume * 100));
    this.muteBtn.textContent = this.settings.muted ? "SOUND: OFF" : "SOUND: ON";
    this.muteBtn.classList.toggle("is-muted", this.settings.muted);
  }
  openSettings(returnTo) {
    this.settingsReturnTo = returnTo;
    this.settingsOverlay.classList.remove("hidden");
    if (returnTo === "title") this.titleOverlay.classList.add("hidden");
    if (returnTo === "paused") this.pauseOverlay.classList.add("hidden");
  }
  closeSettings() {
    this.settingsOverlay.classList.add("hidden");
    if (this.settingsReturnTo === "title") this.titleOverlay.classList.remove("hidden");
    if (this.settingsReturnTo === "paused") this.pauseOverlay.classList.remove("hidden");
  }
  showToast(text, accentColor = "#ffd84d") {
    this.hudToastEl.textContent = text;
    this.hudToastEl.style.borderColor = accentColor;
    this.hudToastEl.style.color = accentColor;
    this.hudToastEl.classList.remove("hidden", "toast-pop");
    void this.hudToastEl.offsetWidth;
    this.hudToastEl.classList.add("toast-pop");
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.hudToastEl.classList.add("hidden");
    }, 1400);
  }
  sync(state) {
    const isSettingsOpen = !this.settingsOverlay.classList.contains("hidden");
    if (state.screen === "title") {
      if (!isSettingsOpen) this.titleOverlay.classList.remove("hidden");
      this.hudOverlay.classList.add("hidden");
      this.pauseOverlay.classList.add("hidden");
      this.gameoverOverlay.classList.add("hidden");
      this.titleBestEl.textContent = `${state.bestDistance}m`;
      this.titleCoinsEl.textContent = String(state.totalCoins);
      return;
    }
    if (state.screen === "playing") {
      this.titleOverlay.classList.add("hidden");
      this.settingsOverlay.classList.add("hidden");
      this.pauseOverlay.classList.add("hidden");
      this.gameoverOverlay.classList.add("hidden");
      this.hudOverlay.classList.remove("hidden");
    } else if (state.screen === "paused") {
      this.titleOverlay.classList.add("hidden");
      this.hudOverlay.classList.remove("hidden");
      this.gameoverOverlay.classList.add("hidden");
      if (!isSettingsOpen) this.pauseOverlay.classList.remove("hidden");
    } else if (state.screen === "gameover") {
      this.titleOverlay.classList.add("hidden");
      this.settingsOverlay.classList.add("hidden");
      this.pauseOverlay.classList.add("hidden");
      this.hudOverlay.classList.add("hidden");
      this.gameoverOverlay.classList.remove("hidden");
      this.goDistanceEl.textContent = `${state.score}m`;
      this.goCoinsEl.textContent = String(state.coins);
      this.goBestEl.textContent = `${state.bestDistance}m`;
      this.goNewBestEl.classList.toggle("hidden", !state.isNewBest);
      return;
    }
    this.hudDistanceEl.textContent = `${state.score}m`;
    this.hudCoinsEl.textContent = String(state.coins);
    this.hudMultBadge.classList.toggle("hidden", state.powerUps.multiplier <= 0);
    const activeTypes = Object.keys(state.powerUps).filter(
      (k) => state.powerUps[k] > 0
    );
    if (activeTypes.length === 0) {
      if (this.hudPowerupsEl.childElementCount > 0) {
        this.hudPowerupsEl.innerHTML = "";
      }
    } else {
      this.hudPowerupsEl.innerHTML = activeTypes.map((type) => {
        const meta = POWERUP_META[type];
        const rem = state.powerUps[type];
        const pct = Math.max(0, Math.min(100, rem / POWERUP_DURATIONS[type] * 100));
        return `
            <div class="pu-pill" style="--pu-color:${meta.color}">
              <span class="pu-badge">${meta.icon}</span>
              <div class="pu-info">
                <div class="pu-label">${meta.label}</div>
                <div class="pu-bar"><div class="pu-fill" style="width:${pct.toFixed(1)}%"></div></div>
              </div>
            </div>
          `;
      }).join("");
    }
  }
};

// src/world.ts
import * as THREE3 from "three";
var CHUNK_COUNT = 9;
var BIOME_ORDER = [
  "temple_road",
  "rope_bridge",
  "waterfall_gorge",
  "ruin_cavern"
];
var WorldManager = class {
  group = new THREE3.Group();
  chunks = [];
  archTemplate = null;
  textures;
  // Shared materials
  stoneRoadMat;
  stoneCurbMat;
  woodBridgeMat;
  mossRockMat;
  foliageMat;
  barkMat;
  waterMat;
  mistMat;
  runeGlowMat;
  flameMat;
  ropeMat;
  // Shared geometries
  trunkGeo;
  frondGeo;
  bushGeo;
  cliffGeo;
  // Ambient fireflies / jungle spores
  sporePoints;
  sporePositions;
  chunkCounter = 0;
  constructor(textures) {
    this.textures = textures;
    const stoneRoadTex = textures.templeStone.clone();
    stoneRoadTex.needsUpdate = true;
    stoneRoadTex.wrapS = THREE3.RepeatWrapping;
    stoneRoadTex.wrapT = THREE3.RepeatWrapping;
    stoneRoadTex.repeat.set(2, 6);
    stoneRoadTex.colorSpace = THREE3.SRGBColorSpace;
    const stoneRoadNorm = textures.templeStoneNormal.clone();
    stoneRoadNorm.needsUpdate = true;
    stoneRoadNorm.wrapS = THREE3.RepeatWrapping;
    stoneRoadNorm.wrapT = THREE3.RepeatWrapping;
    stoneRoadNorm.repeat.set(2, 6);
    const stoneRoadRough = textures.templeStoneRoughness.clone();
    stoneRoadRough.needsUpdate = true;
    stoneRoadRough.wrapS = THREE3.RepeatWrapping;
    stoneRoadRough.wrapT = THREE3.RepeatWrapping;
    stoneRoadRough.repeat.set(2, 6);
    this.stoneRoadMat = new THREE3.MeshStandardMaterial({
      map: stoneRoadTex,
      normalMap: stoneRoadNorm,
      roughnessMap: stoneRoadRough,
      roughness: 0.85,
      metalness: 0.05
    });
    this.stoneCurbMat = new THREE3.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughnessMap: textures.mossRockRoughness,
      roughness: 0.88,
      color: 12765880
    });
    const woodTex = textures.woodPlanks.clone();
    woodTex.needsUpdate = true;
    woodTex.wrapS = THREE3.RepeatWrapping;
    woodTex.wrapT = THREE3.RepeatWrapping;
    woodTex.repeat.set(2, 6);
    woodTex.colorSpace = THREE3.SRGBColorSpace;
    this.woodBridgeMat = new THREE3.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.82,
      metalness: 0.05
    });
    this.mossRockMat = new THREE3.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughness: 0.9,
      color: 10135698
    });
    this.foliageMat = new THREE3.MeshStandardMaterial({
      map: textures.jungleFoliage,
      roughness: 0.72,
      color: 9364090
    });
    this.barkMat = new THREE3.MeshStandardMaterial({
      map: textures.woodPlanks,
      roughness: 0.9,
      color: 7030571
    });
    const waterCanvas = document.createElement("canvas");
    waterCanvas.width = 128;
    waterCanvas.height = 128;
    const wctx = waterCanvas.getContext("2d");
    const grad = wctx.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, "#1fa8b8");
    grad.addColorStop(0.3, "#5ce6f2");
    grad.addColorStop(0.55, "#c8fbff");
    grad.addColorStop(0.8, "#38c8d8");
    grad.addColorStop(1, "#1fa8b8");
    wctx.fillStyle = grad;
    wctx.fillRect(0, 0, 128, 128);
    wctx.fillStyle = "rgba(255,255,255,0.42)";
    for (let i = 0; i < 18; i++) {
      wctx.fillRect(i * 19 % 120, i * 29 % 120, 6, 36);
    }
    const waterTex = new THREE3.CanvasTexture(waterCanvas);
    waterTex.wrapS = THREE3.RepeatWrapping;
    waterTex.wrapT = THREE3.RepeatWrapping;
    waterTex.repeat.set(1, 3);
    waterTex.colorSpace = THREE3.SRGBColorSpace;
    this.waterMat = new THREE3.MeshStandardMaterial({
      map: waterTex,
      color: 8319999,
      emissive: 1469562,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.86,
      roughness: 0.15
    });
    this.mistMat = new THREE3.MeshBasicMaterial({
      color: 14678258,
      transparent: true,
      opacity: 0.28,
      depthWrite: false
    });
    this.runeGlowMat = new THREE3.MeshStandardMaterial({
      color: 2291141,
      emissive: 1630384,
      emissiveIntensity: 2,
      roughness: 0.25
    });
    this.flameMat = new THREE3.MeshBasicMaterial({
      color: 16751138,
      transparent: true,
      opacity: 0.9
    });
    this.ropeMat = new THREE3.MeshStandardMaterial({
      color: 11963730,
      roughness: 0.92
    });
    this.trunkGeo = new THREE3.CylinderGeometry(0.24, 0.42, 6.2, 8);
    this.frondGeo = new THREE3.ConeGeometry(2.1, 3.2, 7);
    this.bushGeo = new THREE3.DodecahedronGeometry(1.4, 1);
    this.cliffGeo = new THREE3.DodecahedronGeometry(4.5, 1);
    const sporeCount = 110;
    this.sporePositions = new Float32Array(sporeCount * 3);
    for (let i = 0; i < sporeCount; i++) {
      this.sporePositions[i * 3] = (Math.random() - 0.5) * 26;
      this.sporePositions[i * 3 + 1] = 0.8 + Math.random() * 8.5;
      this.sporePositions[i * 3 + 2] = 10 - Math.random() * 145;
    }
    const sporeGeo = new THREE3.BufferGeometry();
    sporeGeo.setAttribute("position", new THREE3.BufferAttribute(this.sporePositions, 3));
    const sporeMat = new THREE3.PointsMaterial({
      color: 16774056,
      size: 0.22,
      transparent: true,
      opacity: 0.82,
      depthWrite: false
    });
    this.sporePoints = new THREE3.Points(sporeGeo, sporeMat);
    this.group.add(this.sporePoints);
  }
  async loadAssets(loader) {
    try {
      const gltf = await loader.loadAsync("assets/models/temple_arch.glb");
      const arch = gltf.scene;
      arch.traverse((obj) => {
        if (obj.isMesh) {
          const m = obj;
          m.castShadow = true;
          m.receiveShadow = true;
          const mat = m.material;
          if (mat && mat.name === "ArchStone") {
            mat.map = this.textures.templeStone;
            mat.normalMap = this.textures.templeStoneNormal;
            mat.needsUpdate = true;
          } else if (mat && mat.name === "ArchDark") {
            mat.map = this.textures.mossRock;
            mat.normalMap = this.textures.mossRockNormal;
            mat.needsUpdate = true;
          }
        }
      });
      this.archTemplate = arch;
    } catch {
      this.archTemplate = null;
    }
    this.rebuildInitialChunks();
  }
  getBiomeForIndex(index) {
    const cycle = Math.floor(index / 7) % BIOME_ORDER.length;
    return BIOME_ORDER[cycle];
  }
  getCurrentBiome() {
    for (const c of this.chunks) {
      if (c.z >= -CHUNK_LENGTH * 0.5 && c.z <= CHUNK_LENGTH * 0.5) {
        return c.biome;
      }
    }
    return "temple_road";
  }
  rebuildInitialChunks() {
    for (const c of this.chunks) {
      this.group.remove(c.group);
    }
    this.chunks = [];
    this.chunkCounter = 0;
    for (let i = 0; i < CHUNK_COUNT; i++) {
      const z = CHUNK_LENGTH - i * CHUNK_LENGTH;
      const biome = i < 2 ? "temple_road" : this.getBiomeForIndex(this.chunkCounter);
      const chunk = this.createChunk(z, biome, this.chunkCounter);
      this.chunkCounter++;
      this.chunks.push(chunk);
      this.group.add(chunk.group);
    }
  }
  createPalmTree(x, z, scale) {
    const g = new THREE3.Group();
    g.position.set(x, 0, z);
    const trunk = new THREE3.Mesh(this.trunkGeo, this.barkMat);
    trunk.position.y = 3 * scale;
    trunk.scale.set(scale, scale, scale);
    trunk.rotation.z = (x < 0 ? -1 : 1) * 0.12;
    trunk.castShadow = true;
    g.add(trunk);
    const canopy = new THREE3.Group();
    canopy.position.set((x < 0 ? 0.35 : -0.35) * scale, 5.8 * scale, 0);
    for (let i = 0; i < 4; i++) {
      const frond = new THREE3.Mesh(this.frondGeo, this.foliageMat);
      const ang = i / 4 * Math.PI * 2 + 0.4;
      frond.scale.set(scale * 0.9, scale * 0.72, scale * 0.9);
      frond.position.set(Math.cos(ang) * 0.9 * scale, 0.2 * scale, Math.sin(ang) * 0.9 * scale);
      frond.rotation.z = Math.cos(ang) * 0.55;
      frond.rotation.x = Math.sin(ang) * 0.55;
      canopy.add(frond);
    }
    g.add(canopy);
    g.userData.canopy = canopy;
    return g;
  }
  createChunk(zPos, biome, idx) {
    const g = new THREE3.Group();
    g.position.z = zPos;
    const swayItems = [];
    const waterMeshes = [];
    const flameMeshes = [];
    const mistMeshes = [];
    const isBridge = biome === "rope_bridge";
    const deckGeo = new THREE3.BoxGeometry(TRACK_WIDTH, isBridge ? 0.45 : 1.2, CHUNK_LENGTH);
    const deck = new THREE3.Mesh(deckGeo, isBridge ? this.woodBridgeMat : this.stoneRoadMat);
    deck.position.y = isBridge ? -0.225 : -0.6;
    deck.receiveShadow = true;
    g.add(deck);
    const dividerGeo = new THREE3.BoxGeometry(0.14, 0.04, CHUNK_LENGTH);
    const dividerMat = isBridge ? this.ropeMat : this.stoneCurbMat;
    for (const lx of [-LANE_WIDTH * 0.5, LANE_WIDTH * 0.5]) {
      const strip = new THREE3.Mesh(dividerGeo, dividerMat);
      strip.position.set(lx, 0.01, 0);
      strip.receiveShadow = true;
      g.add(strip);
    }
    if (isBridge) {
      const postGeo = new THREE3.CylinderGeometry(0.14, 0.16, 1.5, 8);
      const railGeo = new THREE3.CylinderGeometry(0.06, 0.06, CHUNK_LENGTH, 6);
      railGeo.rotateX(Math.PI / 2);
      for (const side of [-1, 1]) {
        const edgeX = side * (TRACK_WIDTH * 0.5 + 0.15);
        const railTop = new THREE3.Mesh(railGeo, this.ropeMat);
        railTop.position.set(edgeX, 1.15, 0);
        g.add(railTop);
        const railMid = new THREE3.Mesh(railGeo, this.ropeMat);
        railMid.position.set(edgeX, 0.62, 0);
        g.add(railMid);
        for (let pz = -CHUNK_LENGTH * 0.4; pz <= CHUNK_LENGTH * 0.4; pz += 6) {
          const post = new THREE3.Mesh(postGeo, this.barkMat);
          post.position.set(edgeX, 0.6, pz);
          post.castShadow = true;
          g.add(post);
        }
      }
      const river = new THREE3.Mesh(new THREE3.PlaneGeometry(52, CHUNK_LENGTH), this.waterMat);
      river.rotation.x = -Math.PI / 2;
      river.position.y = -11.5;
      g.add(river);
      waterMeshes.push(river);
    } else {
      const curbGeo = new THREE3.BoxGeometry(0.75, 0.65, CHUNK_LENGTH);
      for (const side of [-1, 1]) {
        const curb = new THREE3.Mesh(curbGeo, this.stoneCurbMat);
        curb.position.set(side * (TRACK_WIDTH * 0.5 + 0.36), 0.12, 0);
        curb.receiveShadow = true;
        curb.castShadow = true;
        g.add(curb);
      }
      const bankGeo = new THREE3.BoxGeometry(26, 2, CHUNK_LENGTH);
      for (const side of [-1, 1]) {
        const bank = new THREE3.Mesh(bankGeo, this.foliageMat);
        bank.position.set(side * (TRACK_WIDTH * 0.5 + 13.7), -1.1, 0);
        bank.receiveShadow = true;
        g.add(bank);
      }
    }
    if (this.archTemplate && (biome === "ruin_cavern" || idx % 2 === 1)) {
      const arch = this.archTemplate.clone();
      arch.position.set(0, 0, 0);
      g.add(arch);
    }
    if (biome === "waterfall_gorge") {
      for (const side of [-1, 1]) {
        const cliff = new THREE3.Mesh(this.cliffGeo, this.mossRockMat);
        cliff.scale.set(1.4, 2.8, 2.6);
        cliff.position.set(side * 13.5, 6.5, 0);
        g.add(cliff);
        const wf = new THREE3.Mesh(new THREE3.PlaneGeometry(4.4, 18), this.waterMat);
        wf.position.set(side * 9.3, 6.8, side * 2.5);
        wf.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        g.add(wf);
        waterMeshes.push(wf);
        for (let m = 0; m < 3; m++) {
          const mist = new THREE3.Mesh(new THREE3.SphereGeometry(1.9, 10, 8), this.mistMat);
          mist.position.set(side * 8, 0.6 + m * 0.8, (m - 1) * 3.5);
          mist.userData.baseY = mist.position.y;
          mist.userData.phase = m * 2.1 + idx;
          g.add(mist);
          mistMeshes.push(mist);
        }
      }
    } else if (biome === "ruin_cavern") {
      const torchPostGeo = new THREE3.CylinderGeometry(0.22, 0.3, 2.2, 8);
      const flameGeo = new THREE3.ConeGeometry(0.32, 0.85, 7);
      for (const side of [-1, 1]) {
        const wall = new THREE3.Mesh(this.cliffGeo, this.mossRockMat);
        wall.scale.set(1.5, 2.6, 2.7);
        wall.position.set(side * 12.6, 5.5, 0);
        g.add(wall);
        const rune = new THREE3.Mesh(new THREE3.BoxGeometry(0.25, 2.4, 0.9), this.runeGlowMat);
        rune.position.set(side * 7.6, 3.2, -5.5);
        g.add(rune);
        const post = new THREE3.Mesh(torchPostGeo, this.stoneCurbMat);
        post.position.set(side * (TRACK_WIDTH * 0.5 + 0.85), 1.1, 6);
        g.add(post);
        const flame = new THREE3.Mesh(flameGeo, this.flameMat);
        flame.position.set(side * (TRACK_WIDTH * 0.5 + 0.85), 2.55, 6);
        g.add(flame);
        flameMeshes.push(flame);
      }
    } else {
      for (const side of [-1, 1]) {
        const tree1 = this.createPalmTree(side * (7.2 + idx % 3 * 0.9), -6, 1.05 + idx % 2 * 0.18);
        g.add(tree1);
        if (tree1.userData.canopy) swayItems.push(tree1.userData.canopy);
        const tree2 = this.createPalmTree(side * (8.6 + (idx + 1) % 3 * 1.1), 5.5, 0.92 + idx % 3 * 0.12);
        g.add(tree2);
        if (tree2.userData.canopy) swayItems.push(tree2.userData.canopy);
        if (!isBridge) {
          for (let b = 0; b < 3; b++) {
            const bush = new THREE3.Mesh(this.bushGeo, this.foliageMat);
            bush.scale.set(1.1, 0.72, 1.1);
            bush.position.set(side * (5.9 + b % 2 * 1.4), 0.55, -8 + b * 8);
            g.add(bush);
            swayItems.push(bush);
          }
          const ridge = new THREE3.Mesh(this.cliffGeo, this.foliageMat);
          ridge.scale.set(2.4, 1.4 + idx % 3 * 0.35, 3);
          ridge.position.set(side * 22, 2.2, idx % 2 === 0 ? -4 : 4);
          g.add(ridge);
        }
      }
    }
    return {
      group: g,
      z: zPos,
      biome,
      swayItems,
      waterMeshes,
      flameMeshes,
      mistMeshes
    };
  }
  update(dt, time, speed) {
    if (this.waterMat.map) {
      this.waterMat.map.offset.y += dt * 1.65;
    }
    let minZ = Infinity;
    for (const c of this.chunks) {
      c.z += speed * dt;
      c.group.position.z = c.z;
      if (c.z < minZ) minZ = c.z;
      for (let i = 0; i < c.swayItems.length; i++) {
        c.swayItems[i].rotation.z = Math.sin(time * 2.2 + i * 1.3 + c.z * 0.05) * 0.065;
      }
      for (let i = 0; i < c.flameMeshes.length; i++) {
        const f = c.flameMeshes[i];
        const flicker = 0.88 + Math.sin(time * 18 + i * 2.4) * 0.18;
        f.scale.set(flicker, 0.9 + Math.cos(time * 23 + i) * 0.22, flicker);
      }
      for (let i = 0; i < c.mistMeshes.length; i++) {
        const m = c.mistMeshes[i];
        const ph = m.userData.phase || 0;
        m.position.y = m.userData.baseY + Math.sin(time * 1.4 + ph) * 0.45;
        const sc = 0.95 + Math.sin(time * 1.1 + ph) * 0.15;
        m.scale.setScalar(sc);
      }
    }
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (c.z > CHUNK_LENGTH * 1.45) {
        this.group.remove(c.group);
        const newZ = minZ - CHUNK_LENGTH;
        minZ = newZ;
        const nextBiome = this.getBiomeForIndex(this.chunkCounter);
        const fresh = this.createChunk(newZ, nextBiome, this.chunkCounter);
        this.chunkCounter++;
        this.chunks[i] = fresh;
        this.group.add(fresh.group);
      }
    }
    const pos = this.sporePoints.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let z = pos.getZ(i) + speed * dt * 0.72;
      let y = pos.getY(i) + Math.sin(time * 2 + i) * dt * 0.35;
      if (z > 14) {
        z -= 155;
        y = 0.8 + Math.random() * 8.2;
      }
      pos.setY(i, y);
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
  }
};

// src/main.ts
var JUMP_VELOCITY = 13.8;
var GRAVITY = 36;
var SLIDE_DURATION = 0.72;
var LANE_SWITCH_SPEED = 14.5;
var JungleRushGame = class {
  canvas;
  renderer;
  scene;
  camera;
  sunLight;
  timer = new THREE4.Timer();
  world;
  obstacles;
  explorer = new ExplorerController();
  guardian = new GuardianController();
  audio;
  ui;
  input;
  // Particle pool for coin bursts, dust, shield shatter
  particles = [];
  particleGeo = new THREE4.OctahedronGeometry(0.12, 0);
  // Persistent save
  saveData = structuredClone(DEFAULT_SAVE);
  // Runtime state
  screen = "title";
  elapsed = 0;
  distance = 0;
  runCoins = 0;
  speed = BASE_SPEED;
  isNewBest = false;
  // Player kinematics
  lane = 0;
  playerX = 0;
  prevPlayerX = 0;
  playerY = 0;
  velY = 0;
  isJumping = false;
  isSliding = false;
  slideTimer = 0;
  stumbleTimer = 0;
  fellInGap = false;
  // Guardian chase tension (closer when player stumbles!)
  guardianDistance = 7.4;
  targetGuardianDistance = 7.4;
  // Power-ups
  powerUps = {
    magnet: 0,
    shield: 0,
    boost: 0,
    multiplier: 0
  };
  // Camera juice
  shakeIntensity = 0;
  assetsReady = false;
  resizeHandler;
  constructor() {
    this.canvas = document.getElementById("game-canvas");
    this.renderer = new THREE4.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE4.SRGBColorSpace;
    this.renderer.toneMapping = THREE4.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE4.PCFShadowMap;
    this.scene = new THREE4.Scene();
    this.scene.background = new THREE4.Color(7653316);
    this.scene.fog = new THREE4.FogExp2(7915711, 82e-4);
    this.camera = new THREE4.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 220);
    this.camera.position.set(0, 4.6, 8.2);
    const hemi = new THREE4.HemisphereLight(14284799, 3894844, 1.55);
    this.scene.add(hemi);
    this.sunLight = new THREE4.DirectionalLight(16773583, 2.8);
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
    this.sunLight.shadow.bias = -5e-4;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    const sunDisc = new THREE4.Mesh(
      new THREE4.SphereGeometry(9, 16, 12),
      new THREE4.MeshBasicMaterial({ color: 16774604, fog: false })
    );
    sunDisc.position.set(28, 44, -145);
    this.scene.add(sunDisc);
    this.audio = new AudioManager(this.saveData.settings);
    this.ui = new UIController(this.saveData.settings, {
      onPlay: () => this.startRun(),
      onPause: () => this.pauseGame(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startRun(),
      onMainMenu: () => this.returnToMenu(),
      onSettingsChange: (next) => {
        this.saveData.settings = { ...next };
        this.audio.updateSettings(next);
        persistSaveData(this.saveData);
      },
      onUiClick: () => {
        this.audio.unlock();
        this.audio.playSfx("ui_click", 0.8);
      }
    });
    this.input = new InputManager(
      this.canvas,
      (action) => this.handleInput(action),
      () => this.audio.unlock()
    );
    this.resizeHandler = () => this.handleResize();
    window.addEventListener("resize", this.resizeHandler);
    this.handleResize();
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      if (this.screen === "playing") this.pauseGame();
    });
    this.exposeDebugHandle();
    this.hydrateSave();
    this.bootAssets();
  }
  handleResize() {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    this.camera.aspect = w / h;
    const baseFov = w < h ? 72 : 60;
    this.camera.fov = baseFov;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }
  async hydrateSave() {
    const loaded = await loadSaveData();
    this.saveData = loaded;
    this.audio.updateSettings(loaded.settings);
    this.ui.applyLoadedSettings(loaded.settings);
    this.ui.sync(this.getSnapshot());
    registerAutoSave(() => this.saveData);
  }
  loadTexture(loader, path, isColor) {
    const tex = loader.load(path);
    tex.wrapS = THREE4.RepeatWrapping;
    tex.wrapT = THREE4.RepeatWrapping;
    if (isColor) {
      tex.colorSpace = THREE4.SRGBColorSpace;
    }
    return tex;
  }
  async bootAssets() {
    const texLoader = new THREE4.TextureLoader();
    const gltfLoader = new GLTFLoader();
    const textures = {
      templeStone: this.loadTexture(texLoader, "assets/textures/temple_stone.png", true),
      templeStoneNormal: this.loadTexture(texLoader, "assets/textures/temple_stone_normal.png", false),
      templeStoneRoughness: this.loadTexture(texLoader, "assets/textures/temple_stone_roughness.png", false),
      woodPlanks: this.loadTexture(texLoader, "assets/textures/wood_planks.png", true),
      jungleFoliage: this.loadTexture(texLoader, "assets/textures/jungle_foliage.png", true),
      mossRock: this.loadTexture(texLoader, "assets/textures/ancient_moss_rock.png", true),
      mossRockNormal: this.loadTexture(texLoader, "assets/textures/ancient_moss_rock_normal.png", false),
      mossRockRoughness: this.loadTexture(texLoader, "assets/textures/ancient_moss_rock_roughness.png", false)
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
        stoneRoughness: textures.mossRockRoughness
      })
    ]);
    this.explorer.group.position.set(0, 0, 0);
    this.guardian.group.position.set(0, 0, 7);
    this.assetsReady = true;
    this.ui.sync(this.getSnapshot());
    this.timer.reset();
    requestAnimationFrame((t) => this.loop(t));
  }
  spawnBurst(pos, colorHex, count, spread = 4.5) {
    const mat = new THREE4.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < count; i++) {
      const m = new THREE4.Mesh(this.particleGeo, mat);
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vel: new THREE4.Vector3(
          (Math.random() - 0.5) * spread,
          2 + Math.random() * spread * 0.9,
          (Math.random() - 0.5) * spread
        ),
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7
      });
    }
  }
  updateParticles(dt) {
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
  startRun() {
    this.audio.unlock();
    this.screen = "playing";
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
    this.audio.playSfx("guardian_roar", 0.7);
    this.ui.sync(this.getSnapshot());
  }
  pauseGame() {
    if (this.screen !== "playing") return;
    this.screen = "paused";
    this.audio.setMusicIntensity(false, false);
    this.ui.sync(this.getSnapshot());
  }
  resumeGame() {
    if (this.screen !== "paused") return;
    this.screen = "playing";
    this.audio.setMusicIntensity(true, this.powerUps.boost > 0);
    this.ui.sync(this.getSnapshot());
  }
  returnToMenu() {
    this.screen = "title";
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
  triggerGameOver(fellInGap) {
    if (this.screen === "gameover") return;
    this.screen = "gameover";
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
    this.audio.playSfx("gameover", 0.9);
    this.audio.playSfx("guardian_roar", 0.65, 0.9);
    this.ui.sync(this.getSnapshot());
  }
  handleInput(action) {
    if (action === "pause") {
      if (this.screen === "playing") this.pauseGame();
      else if (this.screen === "paused") this.resumeGame();
      return;
    }
    if (this.screen !== "playing") return;
    if (action === "left") {
      if (this.lane > -1) {
        this.lane = this.lane - 1;
        this.audio.playSfx("lane_switch", 0.65, 0.95);
      }
    } else if (action === "right") {
      if (this.lane < 1) {
        this.lane = this.lane + 1;
        this.audio.playSfx("lane_switch", 0.65, 1.05);
      }
    } else if (action === "jump") {
      if (!this.isJumping) {
        this.performJump();
      }
    } else if (action === "slide") {
      this.performSlide();
    }
  }
  performJump() {
    this.isJumping = true;
    this.isSliding = false;
    this.slideTimer = 0;
    this.velY = JUMP_VELOCITY;
    this.audio.playSfx("jump", 0.78);
    this.spawnBurst(new THREE4.Vector3(this.playerX, 0.15, 0.2), 14207134, 5, 2.5);
  }
  performSlide() {
    if (this.isJumping) {
      this.velY = Math.min(this.velY, -24);
    }
    this.isSliding = true;
    this.slideTimer = SLIDE_DURATION;
    this.audio.playSfx("slide", 0.75);
    this.spawnBurst(new THREE4.Vector3(this.playerX, 0.18, 0.3), 13088914, 5, 2.2);
  }
  grantPowerUp(type) {
    this.powerUps[type] = POWERUP_DURATIONS[type];
    this.audio.playSfx("powerup", 0.85);
    const labels = {
      magnet: ["COIN MAGNET!", "#ffc82c"],
      shield: ["RELIC SHIELD!", "#26e8ff"],
      boost: ["SPEED BOOST!", "#ff6e24"],
      multiplier: ["2X COINS!", "#3bf07b"]
    };
    const [txt, col] = labels[type];
    this.ui.showToast(txt, col);
    this.spawnBurst(new THREE4.Vector3(this.playerX, this.playerY + 1.1, 0), new THREE4.Color(col).getHex(), 12, 5.2);
    if (type === "boost") {
      this.audio.setMusicIntensity(true, true);
    }
  }
  stepSimulation(dt) {
    this.elapsed += dt;
    this.input.pollGamepad();
    if (!this.assetsReady) return;
    if (this.screen === "paused") return;
    if (this.screen === "title") {
      this.world.update(dt, this.elapsed, 3.2);
      this.explorer.update(dt, this.elapsed, {
        mode: "title",
        speed: 0,
        laneVelX: 0,
        isJumping: false,
        isSliding: false,
        fellInGap: false,
        powerUps: this.powerUps
      });
      this.guardian.update(dt, this.elapsed, {
        mode: "title",
        targetX: 0,
        distanceBehind: 6.4,
        speed: 0
      });
      this.updateCamera(dt);
      return;
    }
    if (this.screen === "gameover") {
      if (this.fellInGap) {
        this.velY -= GRAVITY * dt;
        this.playerY = Math.max(-12, this.playerY + this.velY * dt);
        this.explorer.group.position.y = this.playerY;
      }
      this.explorer.update(dt, this.elapsed, {
        mode: "gameover",
        speed: 0,
        laneVelX: 0,
        isJumping: false,
        isSliding: false,
        fellInGap: this.fellInGap,
        powerUps: this.powerUps
      });
      this.guardian.update(dt, this.elapsed, {
        mode: "gameover",
        targetX: this.playerX,
        distanceBehind: this.fellInGap ? 4.8 : 2.1,
        speed: 0
      });
      this.updateParticles(dt);
      this.updateCamera(dt);
      return;
    }
    if (!this.isJumping) {
      const buffered = this.input.consumeBuffered((a) => a === "jump");
      if (buffered === "jump") this.performJump();
    }
    const wasBoosted = this.powerUps.boost > 0;
    for (const k of ["magnet", "shield", "boost", "multiplier"]) {
      if (this.powerUps[k] > 0) {
        this.powerUps[k] = Math.max(0, this.powerUps[k] - dt);
      }
    }
    if (wasBoosted && this.powerUps.boost <= 0) {
      this.audio.setMusicIntensity(true, false);
    }
    const naturalSpeed = Math.min(MAX_SPEED, BASE_SPEED + this.distance * 0.015);
    const targetSpeed = this.powerUps.boost > 0 ? Math.min(MAX_SPEED + 10, naturalSpeed * 1.48) : naturalSpeed;
    this.speed = THREE4.MathUtils.lerp(this.speed, targetSpeed, Math.min(1, dt * 4.5));
    this.distance += this.speed * dt;
    this.prevPlayerX = this.playerX;
    const targetX = this.lane * LANE_WIDTH;
    this.playerX = THREE4.MathUtils.lerp(this.playerX, targetX, Math.min(1, dt * LANE_SWITCH_SPEED));
    const laneVelX = (this.playerX - this.prevPlayerX) / Math.max(1e-3, dt);
    if (this.isJumping) {
      this.velY -= GRAVITY * dt;
      this.playerY += this.velY * dt;
      if (this.playerY <= 0) {
        this.playerY = 0;
        this.velY = 0;
        this.isJumping = false;
        this.spawnBurst(new THREE4.Vector3(this.playerX, 0.12, 0), 13088914, 4, 2);
      }
    }
    if (this.isSliding) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0) {
        this.isSliding = false;
        this.slideTimer = 0;
      }
    }
    if (this.stumbleTimer > 0) {
      this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
      this.targetGuardianDistance = 2.9;
    } else {
      this.targetGuardianDistance = this.powerUps.boost > 0 ? 7.2 : 5.1;
    }
    this.guardianDistance = THREE4.MathUtils.lerp(this.guardianDistance, this.targetGuardianDistance, Math.min(1, dt * 2.2));
    this.explorer.group.position.set(this.playerX, this.playerY, 0);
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
      this.spawnBurst(new THREE4.Vector3(this.playerX, this.playerY + 1, -0.3), 16768071, 5, 3.4);
    }
    for (const pu of collected.powerUpsCollected) {
      this.grantPowerUp(pu);
    }
    const hit = this.obstacles.checkCollisions(
      this.playerX,
      this.playerY,
      this.isSliding,
      this.powerUps.shield > 0,
      this.powerUps.boost > 0
    );
    if (hit.type === "boost_smash") {
      this.shakeIntensity = 0.32;
      this.audio.playSfx("stumble", 0.6, 1.35);
      if (hit.obstaclePos) this.spawnBurst(hit.obstaclePos.clone().setY(1), 16747556, 10, 6.5);
    } else if (hit.type === "shield_save") {
      this.powerUps.shield = 0;
      this.shakeIntensity = 0.42;
      this.audio.playSfx("shield_break", 0.9);
      this.ui.showToast("SHIELD SAVED YOU!", "#26e8ff");
      this.spawnBurst(new THREE4.Vector3(this.playerX, this.playerY + 1, 0), 3732223, 14, 6);
    } else if (hit.type === "stumble") {
      if (this.stumbleTimer > 0.2) {
        this.triggerGameOver(false);
      } else {
        this.stumbleTimer = 5;
        this.explorer.triggerStumble();
        this.shakeIntensity = 0.35;
        this.audio.playSfx("stumble", 0.85);
        this.audio.playSfx("guardian_roar", 0.65, 1.05);
        this.ui.showToast("STUMBLED! GUARDIAN CLOSING IN!", "#ff7d3b");
      }
    } else if (hit.type === "gap_fall") {
      this.triggerGameOver(true);
    } else if (hit.type === "fatal") {
      this.triggerGameOver(false);
    }
    const biome = this.world.getCurrentBiome();
    const isFootstep = this.explorer.update(dt, this.elapsed, {
      mode: "playing",
      speed: this.speed,
      laneVelX,
      isJumping: this.isJumping,
      isSliding: this.isSliding,
      fellInGap: false,
      powerUps: this.powerUps
    });
    if (isFootstep) {
      this.audio.playFootstep(biome === "rope_bridge");
    }
    const isStomp = this.guardian.update(dt, this.elapsed, {
      mode: "playing",
      targetX: this.playerX,
      distanceBehind: this.guardianDistance,
      speed: this.speed
    });
    if (isStomp && this.guardianDistance < 5.5) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
    }
    this.updateParticles(dt);
    this.updateCamera(dt);
    this.ui.sync(this.getSnapshot());
  }
  updateCamera(dt) {
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.4);
    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;
    const aspect = this.camera.aspect;
    const isPortrait = aspect < 0.85;
    if (this.screen === "title") {
      const orbit = Math.sin(this.elapsed * 0.45) * 0.85;
      this.camera.position.set(4.6 + orbit, 3, -4.6);
      this.camera.lookAt(0, 1.65, 2.8);
      return;
    }
    if (this.screen === "gameover") {
      this.camera.position.lerp(new THREE4.Vector3(this.playerX * 0.7 + 3.2, 4, 6.2), Math.min(1, dt * 3.5));
      this.camera.lookAt(this.playerX * 0.5, 1.4, 0.5);
      return;
    }
    const targetFov = (isPortrait ? 72 : 60) + (this.speed - BASE_SPEED) * 0.42 + (this.powerUps.boost > 0 ? 7 : 0);
    this.camera.fov = THREE4.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 4.5));
    this.camera.updateProjectionMatrix();
    const camX = THREE4.MathUtils.lerp(this.camera.position.x, this.playerX * 0.68, Math.min(1, dt * 8.5));
    const camY = THREE4.MathUtils.lerp(
      this.camera.position.y,
      (isPortrait ? 6.2 : 5.75) + this.playerY * 0.35 - (this.isSliding ? 0.35 : 0),
      Math.min(1, dt * 7.5)
    );
    const camZ = THREE4.MathUtils.lerp(
      this.camera.position.z,
      (isPortrait ? 10.2 : 9.2) + (this.powerUps.boost > 0 ? 0.6 : 0),
      Math.min(1, dt * 5)
    );
    this.camera.position.set(camX + sx, camY + sy, camZ);
    this.camera.lookAt(this.playerX * 0.42, 1.35 + this.playerY * 0.25, -10);
  }
  loop(time) {
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    this.stepSimulation(dt);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((t) => this.loop(t));
  }
  getSnapshot() {
    return {
      screen: this.screen,
      score: Math.floor(this.distance),
      distance: Number(this.distance.toFixed(1)),
      coins: this.runCoins,
      totalCoins: this.saveData.totalCoins,
      bestDistance: this.saveData.bestDistance,
      lives: this.screen === "gameover" ? 0 : 1 + (this.powerUps.shield > 0 ? 1 : 0),
      speed: Number(this.speed.toFixed(1)),
      biome: this.world ? this.world.getCurrentBiome() : "temple_road",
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
        shielded: this.powerUps.shield > 0
      },
      isNewBest: this.isNewBest
    };
  }
  exposeDebugHandle() {
    const self = this;
    window.game = {
      get state() {
        return self.getSnapshot();
      },
      sim(seconds) {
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
      grantPowerUp: (p) => self.grantPowerUp(p)
    };
  }
};
window.addEventListener("DOMContentLoaded", () => {
  new JungleRushGame();
});
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vc3JjL21haW4udHMiLCAiLi4vc3JjL2F1ZGlvLnRzIiwgIi4uL3NyYy9jaGFyYWN0ZXJzLnRzIiwgIi4uL3NyYy9pbnB1dC50cyIsICIuLi9zcmMvb2JzdGFjbGVzLnRzIiwgIi4uL3NyYy90eXBlcy50cyIsICIuLi9zcmMvcGxhdGZvcm0udHMiLCAiLi4vc3JjL3VpLnRzIiwgIi4uL3NyYy93b3JsZC50cyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiaW1wb3J0ICogYXMgVEhSRUUgZnJvbSAndGhyZWUnO1xuaW1wb3J0IHsgR0xURkxvYWRlciB9IGZyb20gJ3RocmVlL2FkZG9ucy9sb2FkZXJzL0dMVEZMb2FkZXIuanMnO1xuaW1wb3J0IHsgQXVkaW9NYW5hZ2VyIH0gZnJvbSAnLi9hdWRpbyc7XG5pbXBvcnQgeyBFeHBsb3JlckNvbnRyb2xsZXIsIEd1YXJkaWFuQ29udHJvbGxlciB9IGZyb20gJy4vY2hhcmFjdGVycyc7XG5pbXBvcnQgeyBJbnB1dEFjdGlvbiwgSW5wdXRNYW5hZ2VyIH0gZnJvbSAnLi9pbnB1dCc7XG5pbXBvcnQgeyBPYnN0YWNsZU1hbmFnZXIgfSBmcm9tICcuL29ic3RhY2xlcyc7XG5pbXBvcnQgeyBERUZBVUxUX1NBVkUsIGxvYWRTYXZlRGF0YSwgcGVyc2lzdFNhdmVEYXRhLCByZWdpc3RlckF1dG9TYXZlIH0gZnJvbSAnLi9wbGF0Zm9ybSc7XG5pbXBvcnQge1xuICBBY3RpdmVQb3dlclVwcyxcbiAgQXVkaW9TZXR0aW5ncyxcbiAgQkFTRV9TUEVFRCxcbiAgR2FtZVNjcmVlbixcbiAgR2FtZVN0YXRlU25hcHNob3QsXG4gIExBTkVfV0lEVEgsXG4gIExhbmVJbmRleCxcbiAgTUFYX1NQRUVELFxuICBQT1dFUlVQX0RVUkFUSU9OUyxcbiAgUG93ZXJVcFR5cGUsXG4gIFNhdmVEYXRhLFxufSBmcm9tICcuL3R5cGVzJztcbmltcG9ydCB7IFVJQ29udHJvbGxlciB9IGZyb20gJy4vdWknO1xuaW1wb3J0IHsgV29ybGRNYW5hZ2VyLCBXb3JsZFRleHR1cmVzIH0gZnJvbSAnLi93b3JsZCc7XG5cbmludGVyZmFjZSBCdXJzdFBhcnRpY2xlIHtcbiAgbWVzaDogVEhSRUUuTWVzaDtcbiAgdmVsOiBUSFJFRS5WZWN0b3IzO1xuICBsaWZlOiBudW1iZXI7XG4gIG1heExpZmU6IG51bWJlcjtcbn1cblxuY29uc3QgSlVNUF9WRUxPQ0lUWSA9IDEzLjg7XG5jb25zdCBHUkFWSVRZID0gMzYuMDtcbmNvbnN0IFNMSURFX0RVUkFUSU9OID0gMC43MjtcbmNvbnN0IExBTkVfU1dJVENIX1NQRUVEID0gMTQuNTtcblxuY2xhc3MgSnVuZ2xlUnVzaEdhbWUge1xuICBwcml2YXRlIGNhbnZhczogSFRNTENhbnZhc0VsZW1lbnQ7XG4gIHByaXZhdGUgcmVuZGVyZXI6IFRIUkVFLldlYkdMUmVuZGVyZXI7XG4gIHByaXZhdGUgc2NlbmU6IFRIUkVFLlNjZW5lO1xuICBwcml2YXRlIGNhbWVyYTogVEhSRUUuUGVyc3BlY3RpdmVDYW1lcmE7XG4gIHByaXZhdGUgc3VuTGlnaHQ6IFRIUkVFLkRpcmVjdGlvbmFsTGlnaHQ7XG4gIHByaXZhdGUgdGltZXIgPSBuZXcgVEhSRUUuVGltZXIoKTtcblxuICBwcml2YXRlIHdvcmxkITogV29ybGRNYW5hZ2VyO1xuICBwcml2YXRlIG9ic3RhY2xlcyE6IE9ic3RhY2xlTWFuYWdlcjtcbiAgcHJpdmF0ZSBleHBsb3JlciA9IG5ldyBFeHBsb3JlckNvbnRyb2xsZXIoKTtcbiAgcHJpdmF0ZSBndWFyZGlhbiA9IG5ldyBHdWFyZGlhbkNvbnRyb2xsZXIoKTtcbiAgcHJpdmF0ZSBhdWRpbzogQXVkaW9NYW5hZ2VyO1xuICBwcml2YXRlIHVpOiBVSUNvbnRyb2xsZXI7XG4gIHByaXZhdGUgaW5wdXQ6IElucHV0TWFuYWdlcjtcblxuICAvLyBQYXJ0aWNsZSBwb29sIGZvciBjb2luIGJ1cnN0cywgZHVzdCwgc2hpZWxkIHNoYXR0ZXJcbiAgcHJpdmF0ZSBwYXJ0aWNsZXM6IEJ1cnN0UGFydGljbGVbXSA9IFtdO1xuICBwcml2YXRlIHBhcnRpY2xlR2VvID0gbmV3IFRIUkVFLk9jdGFoZWRyb25HZW9tZXRyeSgwLjEyLCAwKTtcblxuICAvLyBQZXJzaXN0ZW50IHNhdmVcbiAgcHJpdmF0ZSBzYXZlRGF0YTogU2F2ZURhdGEgPSBzdHJ1Y3R1cmVkQ2xvbmUoREVGQVVMVF9TQVZFKTtcblxuICAvLyBSdW50aW1lIHN0YXRlXG4gIHByaXZhdGUgc2NyZWVuOiBHYW1lU2NyZWVuID0gJ3RpdGxlJztcbiAgcHJpdmF0ZSBlbGFwc2VkID0gMDtcbiAgcHJpdmF0ZSBkaXN0YW5jZSA9IDA7XG4gIHByaXZhdGUgcnVuQ29pbnMgPSAwO1xuICBwcml2YXRlIHNwZWVkID0gQkFTRV9TUEVFRDtcbiAgcHJpdmF0ZSBpc05ld0Jlc3QgPSBmYWxzZTtcblxuICAvLyBQbGF5ZXIga2luZW1hdGljc1xuICBwcml2YXRlIGxhbmU6IExhbmVJbmRleCA9IDA7XG4gIHByaXZhdGUgcGxheWVyWCA9IDA7XG4gIHByaXZhdGUgcHJldlBsYXllclggPSAwO1xuICBwcml2YXRlIHBsYXllclkgPSAwO1xuICBwcml2YXRlIHZlbFkgPSAwO1xuICBwcml2YXRlIGlzSnVtcGluZyA9IGZhbHNlO1xuICBwcml2YXRlIGlzU2xpZGluZyA9IGZhbHNlO1xuICBwcml2YXRlIHNsaWRlVGltZXIgPSAwO1xuICBwcml2YXRlIHN0dW1ibGVUaW1lciA9IDA7XG4gIHByaXZhdGUgZmVsbEluR2FwID0gZmFsc2U7XG5cbiAgLy8gR3VhcmRpYW4gY2hhc2UgdGVuc2lvbiAoY2xvc2VyIHdoZW4gcGxheWVyIHN0dW1ibGVzISlcbiAgcHJpdmF0ZSBndWFyZGlhbkRpc3RhbmNlID0gNy40O1xuICBwcml2YXRlIHRhcmdldEd1YXJkaWFuRGlzdGFuY2UgPSA3LjQ7XG5cbiAgLy8gUG93ZXItdXBzXG4gIHByaXZhdGUgcG93ZXJVcHM6IEFjdGl2ZVBvd2VyVXBzID0ge1xuICAgIG1hZ25ldDogMCxcbiAgICBzaGllbGQ6IDAsXG4gICAgYm9vc3Q6IDAsXG4gICAgbXVsdGlwbGllcjogMCxcbiAgfTtcblxuICAvLyBDYW1lcmEganVpY2VcbiAgcHJpdmF0ZSBzaGFrZUludGVuc2l0eSA9IDA7XG4gIHByaXZhdGUgYXNzZXRzUmVhZHkgPSBmYWxzZTtcbiAgcHJpdmF0ZSByZXNpemVIYW5kbGVyOiAoKSA9PiB2b2lkO1xuXG4gIGNvbnN0cnVjdG9yKCkge1xuICAgIHRoaXMuY2FudmFzID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2dhbWUtY2FudmFzJykgYXMgSFRNTENhbnZhc0VsZW1lbnQ7XG5cbiAgICAvLyBSZW5kZXJlciBzZXR1cCAoVGhyZWUuanMgMC4xODYuMSBiZXN0IHByYWN0aWNlcylcbiAgICB0aGlzLnJlbmRlcmVyID0gbmV3IFRIUkVFLldlYkdMUmVuZGVyZXIoe1xuICAgICAgY2FudmFzOiB0aGlzLmNhbnZhcyxcbiAgICAgIGFudGlhbGlhczogdHJ1ZSxcbiAgICAgIHBvd2VyUHJlZmVyZW5jZTogJ2hpZ2gtcGVyZm9ybWFuY2UnLFxuICAgIH0pO1xuICAgIHRoaXMucmVuZGVyZXIuc2V0UGl4ZWxSYXRpbyhNYXRoLm1pbih3aW5kb3cuZGV2aWNlUGl4ZWxSYXRpbyB8fCAxLCAyKSk7XG4gICAgdGhpcy5yZW5kZXJlci5vdXRwdXRDb2xvclNwYWNlID0gVEhSRUUuU1JHQkNvbG9yU3BhY2U7XG4gICAgdGhpcy5yZW5kZXJlci50b25lTWFwcGluZyA9IFRIUkVFLkFDRVNGaWxtaWNUb25lTWFwcGluZztcbiAgICB0aGlzLnJlbmRlcmVyLnRvbmVNYXBwaW5nRXhwb3N1cmUgPSAxLjEyO1xuICAgIHRoaXMucmVuZGVyZXIuc2hhZG93TWFwLmVuYWJsZWQgPSB0cnVlO1xuICAgIHRoaXMucmVuZGVyZXIuc2hhZG93TWFwLnR5cGUgPSBUSFJFRS5QQ0ZTaGFkb3dNYXA7XG5cbiAgICAvLyBTY2VuZSAmIHZpYnJhbnQgYXRtb3NwaGVyaWMganVuZ2xlIHNreS9mb2dcbiAgICB0aGlzLnNjZW5lID0gbmV3IFRIUkVFLlNjZW5lKCk7XG4gICAgdGhpcy5zY2VuZS5iYWNrZ3JvdW5kID0gbmV3IFRIUkVFLkNvbG9yKDB4NzRjN2M0KTtcbiAgICB0aGlzLnNjZW5lLmZvZyA9IG5ldyBUSFJFRS5Gb2dFeHAyKDB4NzhjOGJmLCAwLjAwODIpO1xuXG4gICAgLy8gQ2FtZXJhXG4gICAgdGhpcy5jYW1lcmEgPSBuZXcgVEhSRUUuUGVyc3BlY3RpdmVDYW1lcmEoNjIsIHdpbmRvdy5pbm5lcldpZHRoIC8gd2luZG93LmlubmVySGVpZ2h0LCAwLjIsIDIyMCk7XG4gICAgdGhpcy5jYW1lcmEucG9zaXRpb24uc2V0KDAsIDQuNiwgOC4yKTtcblxuICAgIC8vIFBoeXNpY2FsIGxpZ2h0aW5nOiBicmlnaHQgdHJvcGljYWwgc3VuICsgcmljaCBlbWVyYWxkL3NreSBoZW1pc3BoZXJlIGZpbGxcbiAgICBjb25zdCBoZW1pID0gbmV3IFRIUkVFLkhlbWlzcGhlcmVMaWdodCgweGQ5ZjdmZiwgMHgzYjZlM2MsIDEuNTUpO1xuICAgIHRoaXMuc2NlbmUuYWRkKGhlbWkpO1xuXG4gICAgdGhpcy5zdW5MaWdodCA9IG5ldyBUSFJFRS5EaXJlY3Rpb25hbExpZ2h0KDB4ZmZmMWNmLCAyLjgpO1xuICAgIHRoaXMuc3VuTGlnaHQucG9zaXRpb24uc2V0KDE2LCAyOCwgMTQpO1xuICAgIHRoaXMuc3VuTGlnaHQuY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgdGhpcy5zdW5MaWdodC5zaGFkb3cubWFwU2l6ZS5zZXQoMTAyNCwgMTAyNCk7XG4gICAgdGhpcy5zdW5MaWdodC5zaGFkb3cuY2FtZXJhLm5lYXIgPSAyO1xuICAgIHRoaXMuc3VuTGlnaHQuc2hhZG93LmNhbWVyYS5mYXIgPSA3NTtcbiAgICBjb25zdCBkID0gMjI7XG4gICAgdGhpcy5zdW5MaWdodC5zaGFkb3cuY2FtZXJhLmxlZnQgPSAtZDtcbiAgICB0aGlzLnN1bkxpZ2h0LnNoYWRvdy5jYW1lcmEucmlnaHQgPSBkO1xuICAgIHRoaXMuc3VuTGlnaHQuc2hhZG93LmNhbWVyYS50b3AgPSBkO1xuICAgIHRoaXMuc3VuTGlnaHQuc2hhZG93LmNhbWVyYS5ib3R0b20gPSAtZDtcbiAgICB0aGlzLnN1bkxpZ2h0LnNoYWRvdy5iaWFzID0gLTAuMDAwNTtcbiAgICB0aGlzLnNjZW5lLmFkZCh0aGlzLnN1bkxpZ2h0KTtcbiAgICB0aGlzLnNjZW5lLmFkZCh0aGlzLnN1bkxpZ2h0LnRhcmdldCk7XG5cbiAgICAvLyBTdWJ0bGUgZ2xvd2luZyBzdW4gZGlzYyBpbiBza3kgYWhlYWRcbiAgICBjb25zdCBzdW5EaXNjID0gbmV3IFRIUkVFLk1lc2goXG4gICAgICBuZXcgVEhSRUUuU3BoZXJlR2VvbWV0cnkoOSwgMTYsIDEyKSxcbiAgICAgIG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7IGNvbG9yOiAweGZmZjVjYywgZm9nOiBmYWxzZSB9KVxuICAgICk7XG4gICAgc3VuRGlzYy5wb3NpdGlvbi5zZXQoMjgsIDQ0LCAtMTQ1KTtcbiAgICB0aGlzLnNjZW5lLmFkZChzdW5EaXNjKTtcblxuICAgIC8vIEF1ZGlvLCBVSSwgSW5wdXRcbiAgICB0aGlzLmF1ZGlvID0gbmV3IEF1ZGlvTWFuYWdlcih0aGlzLnNhdmVEYXRhLnNldHRpbmdzKTtcbiAgICB0aGlzLnVpID0gbmV3IFVJQ29udHJvbGxlcih0aGlzLnNhdmVEYXRhLnNldHRpbmdzLCB7XG4gICAgICBvblBsYXk6ICgpID0+IHRoaXMuc3RhcnRSdW4oKSxcbiAgICAgIG9uUGF1c2U6ICgpID0+IHRoaXMucGF1c2VHYW1lKCksXG4gICAgICBvblJlc3VtZTogKCkgPT4gdGhpcy5yZXN1bWVHYW1lKCksXG4gICAgICBvblJlc3RhcnQ6ICgpID0+IHRoaXMuc3RhcnRSdW4oKSxcbiAgICAgIG9uTWFpbk1lbnU6ICgpID0+IHRoaXMucmV0dXJuVG9NZW51KCksXG4gICAgICBvblNldHRpbmdzQ2hhbmdlOiAobmV4dDogQXVkaW9TZXR0aW5ncykgPT4ge1xuICAgICAgICB0aGlzLnNhdmVEYXRhLnNldHRpbmdzID0geyAuLi5uZXh0IH07XG4gICAgICAgIHRoaXMuYXVkaW8udXBkYXRlU2V0dGluZ3MobmV4dCk7XG4gICAgICAgIHBlcnNpc3RTYXZlRGF0YSh0aGlzLnNhdmVEYXRhKTtcbiAgICAgIH0sXG4gICAgICBvblVpQ2xpY2s6ICgpID0+IHtcbiAgICAgICAgdGhpcy5hdWRpby51bmxvY2soKTtcbiAgICAgICAgdGhpcy5hdWRpby5wbGF5U2Z4KCd1aV9jbGljaycsIDAuOCk7XG4gICAgICB9LFxuICAgIH0pO1xuXG4gICAgdGhpcy5pbnB1dCA9IG5ldyBJbnB1dE1hbmFnZXIoXG4gICAgICB0aGlzLmNhbnZhcyxcbiAgICAgIChhY3Rpb24pID0+IHRoaXMuaGFuZGxlSW5wdXQoYWN0aW9uKSxcbiAgICAgICgpID0+IHRoaXMuYXVkaW8udW5sb2NrKClcbiAgICApO1xuXG4gICAgLy8gUmVzaXplICYgV2ViR0wgY29udGV4dCBsb3NzIGhhbmRsZXJzXG4gICAgdGhpcy5yZXNpemVIYW5kbGVyID0gKCkgPT4gdGhpcy5oYW5kbGVSZXNpemUoKTtcbiAgICB3aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcigncmVzaXplJywgdGhpcy5yZXNpemVIYW5kbGVyKTtcbiAgICB0aGlzLmhhbmRsZVJlc2l6ZSgpO1xuXG4gICAgdGhpcy5jYW52YXMuYWRkRXZlbnRMaXN0ZW5lcignd2ViZ2xjb250ZXh0bG9zdCcsIChlKSA9PiB7XG4gICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICBpZiAodGhpcy5zY3JlZW4gPT09ICdwbGF5aW5nJykgdGhpcy5wYXVzZUdhbWUoKTtcbiAgICB9KTtcblxuICAgIHRoaXMuZXhwb3NlRGVidWdIYW5kbGUoKTtcbiAgICB0aGlzLmh5ZHJhdGVTYXZlKCk7XG4gICAgdGhpcy5ib290QXNzZXRzKCk7XG4gIH1cblxuICBwcml2YXRlIGhhbmRsZVJlc2l6ZSgpOiB2b2lkIHtcbiAgICBjb25zdCB3ID0gd2luZG93LmlubmVyV2lkdGggfHwgMTI4MDtcbiAgICBjb25zdCBoID0gd2luZG93LmlubmVySGVpZ2h0IHx8IDcyMDtcbiAgICB0aGlzLmNhbWVyYS5hc3BlY3QgPSB3IC8gaDtcbiAgICAvLyBTbGlnaHRseSB3aWRlbiBGT1Ygb24gbmFycm93IHBvcnRyYWl0IHBob25lcyBzbyBhbGwgMyBsYW5lcyBzdGF5IGZyYW1lZCBjbGVhbmx5XG4gICAgY29uc3QgYmFzZUZvdiA9IHcgPCBoID8gNzIgOiA2MDtcbiAgICB0aGlzLmNhbWVyYS5mb3YgPSBiYXNlRm92O1xuICAgIHRoaXMuY2FtZXJhLnVwZGF0ZVByb2plY3Rpb25NYXRyaXgoKTtcbiAgICB0aGlzLnJlbmRlcmVyLnNldFNpemUodywgaCwgZmFsc2UpO1xuICB9XG5cbiAgcHJpdmF0ZSBhc3luYyBoeWRyYXRlU2F2ZSgpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICBjb25zdCBsb2FkZWQgPSBhd2FpdCBsb2FkU2F2ZURhdGEoKTtcbiAgICB0aGlzLnNhdmVEYXRhID0gbG9hZGVkO1xuICAgIHRoaXMuYXVkaW8udXBkYXRlU2V0dGluZ3MobG9hZGVkLnNldHRpbmdzKTtcbiAgICB0aGlzLnVpLmFwcGx5TG9hZGVkU2V0dGluZ3MobG9hZGVkLnNldHRpbmdzKTtcbiAgICB0aGlzLnVpLnN5bmModGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgICByZWdpc3RlckF1dG9TYXZlKCgpID0+IHRoaXMuc2F2ZURhdGEpO1xuICB9XG5cbiAgcHJpdmF0ZSBsb2FkVGV4dHVyZShsb2FkZXI6IFRIUkVFLlRleHR1cmVMb2FkZXIsIHBhdGg6IHN0cmluZywgaXNDb2xvcjogYm9vbGVhbik6IFRIUkVFLlRleHR1cmUge1xuICAgIGNvbnN0IHRleCA9IGxvYWRlci5sb2FkKHBhdGgpO1xuICAgIHRleC53cmFwUyA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIHRleC53cmFwVCA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIGlmIChpc0NvbG9yKSB7XG4gICAgICB0ZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuICAgIH1cbiAgICByZXR1cm4gdGV4O1xuICB9XG5cbiAgcHJpdmF0ZSBhc3luYyBib290QXNzZXRzKCk6IFByb21pc2U8dm9pZD4ge1xuICAgIGNvbnN0IHRleExvYWRlciA9IG5ldyBUSFJFRS5UZXh0dXJlTG9hZGVyKCk7XG4gICAgY29uc3QgZ2x0ZkxvYWRlciA9IG5ldyBHTFRGTG9hZGVyKCk7XG5cbiAgICBjb25zdCB0ZXh0dXJlczogV29ybGRUZXh0dXJlcyA9IHtcbiAgICAgIHRlbXBsZVN0b25lOiB0aGlzLmxvYWRUZXh0dXJlKHRleExvYWRlciwgJ2Fzc2V0cy90ZXh0dXJlcy90ZW1wbGVfc3RvbmUucG5nJywgdHJ1ZSksXG4gICAgICB0ZW1wbGVTdG9uZU5vcm1hbDogdGhpcy5sb2FkVGV4dHVyZSh0ZXhMb2FkZXIsICdhc3NldHMvdGV4dHVyZXMvdGVtcGxlX3N0b25lX25vcm1hbC5wbmcnLCBmYWxzZSksXG4gICAgICB0ZW1wbGVTdG9uZVJvdWdobmVzczogdGhpcy5sb2FkVGV4dHVyZSh0ZXhMb2FkZXIsICdhc3NldHMvdGV4dHVyZXMvdGVtcGxlX3N0b25lX3JvdWdobmVzcy5wbmcnLCBmYWxzZSksXG4gICAgICB3b29kUGxhbmtzOiB0aGlzLmxvYWRUZXh0dXJlKHRleExvYWRlciwgJ2Fzc2V0cy90ZXh0dXJlcy93b29kX3BsYW5rcy5wbmcnLCB0cnVlKSxcbiAgICAgIGp1bmdsZUZvbGlhZ2U6IHRoaXMubG9hZFRleHR1cmUodGV4TG9hZGVyLCAnYXNzZXRzL3RleHR1cmVzL2p1bmdsZV9mb2xpYWdlLnBuZycsIHRydWUpLFxuICAgICAgbW9zc1JvY2s6IHRoaXMubG9hZFRleHR1cmUodGV4TG9hZGVyLCAnYXNzZXRzL3RleHR1cmVzL2FuY2llbnRfbW9zc19yb2NrLnBuZycsIHRydWUpLFxuICAgICAgbW9zc1JvY2tOb3JtYWw6IHRoaXMubG9hZFRleHR1cmUodGV4TG9hZGVyLCAnYXNzZXRzL3RleHR1cmVzL2FuY2llbnRfbW9zc19yb2NrX25vcm1hbC5wbmcnLCBmYWxzZSksXG4gICAgICBtb3NzUm9ja1JvdWdobmVzczogdGhpcy5sb2FkVGV4dHVyZSh0ZXhMb2FkZXIsICdhc3NldHMvdGV4dHVyZXMvYW5jaWVudF9tb3NzX3JvY2tfcm91Z2huZXNzLnBuZycsIGZhbHNlKSxcbiAgICB9O1xuXG4gICAgdGhpcy53b3JsZCA9IG5ldyBXb3JsZE1hbmFnZXIodGV4dHVyZXMpO1xuICAgIHRoaXMub2JzdGFjbGVzID0gbmV3IE9ic3RhY2xlTWFuYWdlcih0ZXh0dXJlcyk7XG5cbiAgICB0aGlzLnNjZW5lLmFkZCh0aGlzLndvcmxkLmdyb3VwKTtcbiAgICB0aGlzLnNjZW5lLmFkZCh0aGlzLm9ic3RhY2xlcy5ncm91cCk7XG4gICAgdGhpcy5zY2VuZS5hZGQodGhpcy5leHBsb3Jlci5ncm91cCk7XG4gICAgdGhpcy5zY2VuZS5hZGQodGhpcy5ndWFyZGlhbi5ncm91cCk7XG5cbiAgICBhd2FpdCBQcm9taXNlLmFsbChbXG4gICAgICB0aGlzLndvcmxkLmxvYWRBc3NldHMoZ2x0ZkxvYWRlciksXG4gICAgICB0aGlzLm9ic3RhY2xlcy5sb2FkQXNzZXRzKGdsdGZMb2FkZXIpLFxuICAgICAgdGhpcy5leHBsb3Jlci5sb2FkKGdsdGZMb2FkZXIpLFxuICAgICAgdGhpcy5ndWFyZGlhbi5sb2FkKGdsdGZMb2FkZXIsIHtcbiAgICAgICAgc3RvbmVNYXA6IHRleHR1cmVzLm1vc3NSb2NrLFxuICAgICAgICBzdG9uZU5vcm1hbDogdGV4dHVyZXMubW9zc1JvY2tOb3JtYWwsXG4gICAgICAgIHN0b25lUm91Z2huZXNzOiB0ZXh0dXJlcy5tb3NzUm9ja1JvdWdobmVzcyxcbiAgICAgIH0pLFxuICAgIF0pO1xuXG4gICAgdGhpcy5leHBsb3Jlci5ncm91cC5wb3NpdGlvbi5zZXQoMCwgMCwgMCk7XG4gICAgdGhpcy5ndWFyZGlhbi5ncm91cC5wb3NpdGlvbi5zZXQoMCwgMCwgNy4wKTtcbiAgICB0aGlzLmFzc2V0c1JlYWR5ID0gdHJ1ZTtcbiAgICB0aGlzLnVpLnN5bmModGhpcy5nZXRTbmFwc2hvdCgpKTtcblxuICAgIHRoaXMudGltZXIucmVzZXQoKTtcbiAgICByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoKHQpID0+IHRoaXMubG9vcCh0KSk7XG4gIH1cblxuICBwcml2YXRlIHNwYXduQnVyc3QocG9zOiBUSFJFRS5WZWN0b3IzLCBjb2xvckhleDogbnVtYmVyLCBjb3VudDogbnVtYmVyLCBzcHJlYWQgPSA0LjUpOiB2b2lkIHtcbiAgICBjb25zdCBtYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoeyBjb2xvcjogY29sb3JIZXggfSk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBjb3VudDsgaSsrKSB7XG4gICAgICBjb25zdCBtID0gbmV3IFRIUkVFLk1lc2godGhpcy5wYXJ0aWNsZUdlbywgbWF0KTtcbiAgICAgIG0ucG9zaXRpb24uY29weShwb3MpO1xuICAgICAgdGhpcy5zY2VuZS5hZGQobSk7XG4gICAgICB0aGlzLnBhcnRpY2xlcy5wdXNoKHtcbiAgICAgICAgbWVzaDogbSxcbiAgICAgICAgdmVsOiBuZXcgVEhSRUUuVmVjdG9yMyhcbiAgICAgICAgICAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiBzcHJlYWQsXG4gICAgICAgICAgMi4wICsgTWF0aC5yYW5kb20oKSAqIHNwcmVhZCAqIDAuOSxcbiAgICAgICAgICAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiBzcHJlYWRcbiAgICAgICAgKSxcbiAgICAgICAgbGlmZTogMC40NSArIE1hdGgucmFuZG9tKCkgKiAwLjI1LFxuICAgICAgICBtYXhMaWZlOiAwLjcsXG4gICAgICB9KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHVwZGF0ZVBhcnRpY2xlcyhkdDogbnVtYmVyKTogdm9pZCB7XG4gICAgZm9yIChsZXQgaSA9IHRoaXMucGFydGljbGVzLmxlbmd0aCAtIDE7IGkgPj0gMDsgaS0tKSB7XG4gICAgICBjb25zdCBwID0gdGhpcy5wYXJ0aWNsZXNbaV07XG4gICAgICBwLmxpZmUgLT0gZHQ7XG4gICAgICBpZiAocC5saWZlIDw9IDApIHtcbiAgICAgICAgdGhpcy5zY2VuZS5yZW1vdmUocC5tZXNoKTtcbiAgICAgICAgdGhpcy5wYXJ0aWNsZXMuc3BsaWNlKGksIDEpO1xuICAgICAgICBjb250aW51ZTtcbiAgICAgIH1cbiAgICAgIHAubWVzaC5wb3NpdGlvbi5hZGRTY2FsZWRWZWN0b3IocC52ZWwsIGR0KTtcbiAgICAgIHAudmVsLnkgLT0gMTQgKiBkdDtcbiAgICAgIGNvbnN0IHMgPSBNYXRoLm1heCgwLjAxLCBwLmxpZmUgLyBwLm1heExpZmUpO1xuICAgICAgcC5tZXNoLnNjYWxlLnNldFNjYWxhcihzKTtcbiAgICAgIHAubWVzaC5yb3RhdGlvbi54ICs9IGR0ICogODtcbiAgICAgIHAubWVzaC5yb3RhdGlvbi55ICs9IGR0ICogNjtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgc3RhcnRSdW4oKTogdm9pZCB7XG4gICAgdGhpcy5hdWRpby51bmxvY2soKTtcbiAgICB0aGlzLnNjcmVlbiA9ICdwbGF5aW5nJztcbiAgICB0aGlzLmRpc3RhbmNlID0gMDtcbiAgICB0aGlzLnJ1bkNvaW5zID0gMDtcbiAgICB0aGlzLnNwZWVkID0gQkFTRV9TUEVFRDtcbiAgICB0aGlzLmlzTmV3QmVzdCA9IGZhbHNlO1xuXG4gICAgdGhpcy5sYW5lID0gMDtcbiAgICB0aGlzLnBsYXllclggPSAwO1xuICAgIHRoaXMucHJldlBsYXllclggPSAwO1xuICAgIHRoaXMucGxheWVyWSA9IDA7XG4gICAgdGhpcy52ZWxZID0gMDtcbiAgICB0aGlzLmlzSnVtcGluZyA9IGZhbHNlO1xuICAgIHRoaXMuaXNTbGlkaW5nID0gZmFsc2U7XG4gICAgdGhpcy5zbGlkZVRpbWVyID0gMDtcbiAgICB0aGlzLnN0dW1ibGVUaW1lciA9IDA7XG4gICAgdGhpcy5mZWxsSW5HYXAgPSBmYWxzZTtcblxuICAgIHRoaXMuZ3VhcmRpYW5EaXN0YW5jZSA9IDQuNjtcbiAgICB0aGlzLnRhcmdldEd1YXJkaWFuRGlzdGFuY2UgPSA1LjE7XG5cbiAgICB0aGlzLnBvd2VyVXBzID0geyBtYWduZXQ6IDAsIHNoaWVsZDogMCwgYm9vc3Q6IDAsIG11bHRpcGxpZXI6IDAgfTtcbiAgICB0aGlzLnNoYWtlSW50ZW5zaXR5ID0gMC4yODtcblxuICAgIHRoaXMuZXhwbG9yZXIucmVzZXQoKTtcbiAgICB0aGlzLmV4cGxvcmVyLmdyb3VwLnBvc2l0aW9uLnNldCgwLCAwLCAwKTtcbiAgICBpZiAodGhpcy53b3JsZCkgdGhpcy53b3JsZC5yZWJ1aWxkSW5pdGlhbENodW5rcygpO1xuICAgIGlmICh0aGlzLm9ic3RhY2xlcykgdGhpcy5vYnN0YWNsZXMucmVzZXQoKTtcbiAgICB0aGlzLmlucHV0LmNsZWFyQnVmZmVyKCk7XG5cbiAgICB0aGlzLmF1ZGlvLnNldE11c2ljSW50ZW5zaXR5KHRydWUsIGZhbHNlKTtcbiAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ2d1YXJkaWFuX3JvYXInLCAwLjcpO1xuICAgIHRoaXMudWkuc3luYyh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHVibGljIHBhdXNlR2FtZSgpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5zY3JlZW4gIT09ICdwbGF5aW5nJykgcmV0dXJuO1xuICAgIHRoaXMuc2NyZWVuID0gJ3BhdXNlZCc7XG4gICAgdGhpcy5hdWRpby5zZXRNdXNpY0ludGVuc2l0eShmYWxzZSwgZmFsc2UpO1xuICAgIHRoaXMudWkuc3luYyh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHVibGljIHJlc3VtZUdhbWUoKTogdm9pZCB7XG4gICAgaWYgKHRoaXMuc2NyZWVuICE9PSAncGF1c2VkJykgcmV0dXJuO1xuICAgIHRoaXMuc2NyZWVuID0gJ3BsYXlpbmcnO1xuICAgIHRoaXMuYXVkaW8uc2V0TXVzaWNJbnRlbnNpdHkodHJ1ZSwgdGhpcy5wb3dlclVwcy5ib29zdCA+IDApO1xuICAgIHRoaXMudWkuc3luYyh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHVibGljIHJldHVyblRvTWVudSgpOiB2b2lkIHtcbiAgICB0aGlzLnNjcmVlbiA9ICd0aXRsZSc7XG4gICAgdGhpcy5sYW5lID0gMDtcbiAgICB0aGlzLnBsYXllclggPSAwO1xuICAgIHRoaXMucGxheWVyWSA9IDA7XG4gICAgdGhpcy52ZWxZID0gMDtcbiAgICB0aGlzLmlzSnVtcGluZyA9IGZhbHNlO1xuICAgIHRoaXMuaXNTbGlkaW5nID0gZmFsc2U7XG4gICAgdGhpcy5mZWxsSW5HYXAgPSBmYWxzZTtcbiAgICB0aGlzLnBvd2VyVXBzID0geyBtYWduZXQ6IDAsIHNoaWVsZDogMCwgYm9vc3Q6IDAsIG11bHRpcGxpZXI6IDAgfTtcbiAgICB0aGlzLmV4cGxvcmVyLnJlc2V0KCk7XG4gICAgdGhpcy5leHBsb3Jlci5ncm91cC5wb3NpdGlvbi5zZXQoMCwgMCwgMCk7XG4gICAgaWYgKHRoaXMud29ybGQpIHRoaXMud29ybGQucmVidWlsZEluaXRpYWxDaHVua3MoKTtcbiAgICBpZiAodGhpcy5vYnN0YWNsZXMpIHRoaXMub2JzdGFjbGVzLnJlc2V0KCk7XG4gICAgdGhpcy5hdWRpby5zZXRNdXNpY0ludGVuc2l0eShmYWxzZSwgZmFsc2UpO1xuICAgIHRoaXMudWkuc3luYyh0aGlzLmdldFNuYXBzaG90KCkpO1xuICB9XG5cbiAgcHJpdmF0ZSB0cmlnZ2VyR2FtZU92ZXIoZmVsbEluR2FwOiBib29sZWFuKTogdm9pZCB7XG4gICAgaWYgKHRoaXMuc2NyZWVuID09PSAnZ2FtZW92ZXInKSByZXR1cm47XG4gICAgdGhpcy5zY3JlZW4gPSAnZ2FtZW92ZXInO1xuICAgIHRoaXMuZmVsbEluR2FwID0gZmVsbEluR2FwO1xuICAgIHRoaXMuc2hha2VJbnRlbnNpdHkgPSAwLjY1O1xuXG4gICAgY29uc3QgZmluYWxNZXRlcnMgPSBNYXRoLmZsb29yKHRoaXMuZGlzdGFuY2UpO1xuICAgIGlmIChmaW5hbE1ldGVycyA+IHRoaXMuc2F2ZURhdGEuYmVzdERpc3RhbmNlKSB7XG4gICAgICB0aGlzLnNhdmVEYXRhLmJlc3REaXN0YW5jZSA9IGZpbmFsTWV0ZXJzO1xuICAgICAgdGhpcy5pc05ld0Jlc3QgPSB0cnVlO1xuICAgIH1cbiAgICB0aGlzLnNhdmVEYXRhLnRvdGFsQ29pbnMgKz0gdGhpcy5ydW5Db2lucztcbiAgICBwZXJzaXN0U2F2ZURhdGEodGhpcy5zYXZlRGF0YSk7XG5cbiAgICB0aGlzLmF1ZGlvLnNldE11c2ljSW50ZW5zaXR5KGZhbHNlLCBmYWxzZSk7XG4gICAgdGhpcy5hdWRpby5wbGF5U2Z4KCdnYW1lb3ZlcicsIDAuOSk7XG4gICAgdGhpcy5hdWRpby5wbGF5U2Z4KCdndWFyZGlhbl9yb2FyJywgMC42NSwgMC45KTtcbiAgICB0aGlzLnVpLnN5bmModGhpcy5nZXRTbmFwc2hvdCgpKTtcbiAgfVxuXG4gIHB1YmxpYyBoYW5kbGVJbnB1dChhY3Rpb246IElucHV0QWN0aW9uKTogdm9pZCB7XG4gICAgaWYgKGFjdGlvbiA9PT0gJ3BhdXNlJykge1xuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHRoaXMucGF1c2VHYW1lKCk7XG4gICAgICBlbHNlIGlmICh0aGlzLnNjcmVlbiA9PT0gJ3BhdXNlZCcpIHRoaXMucmVzdW1lR2FtZSgpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIGlmICh0aGlzLnNjcmVlbiAhPT0gJ3BsYXlpbmcnKSByZXR1cm47XG5cbiAgICBpZiAoYWN0aW9uID09PSAnbGVmdCcpIHtcbiAgICAgIGlmICh0aGlzLmxhbmUgPiAtMSkge1xuICAgICAgICB0aGlzLmxhbmUgPSAodGhpcy5sYW5lIC0gMSkgYXMgTGFuZUluZGV4O1xuICAgICAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ2xhbmVfc3dpdGNoJywgMC42NSwgMC45NSk7XG4gICAgICB9XG4gICAgfSBlbHNlIGlmIChhY3Rpb24gPT09ICdyaWdodCcpIHtcbiAgICAgIGlmICh0aGlzLmxhbmUgPCAxKSB7XG4gICAgICAgIHRoaXMubGFuZSA9ICh0aGlzLmxhbmUgKyAxKSBhcyBMYW5lSW5kZXg7XG4gICAgICAgIHRoaXMuYXVkaW8ucGxheVNmeCgnbGFuZV9zd2l0Y2gnLCAwLjY1LCAxLjA1KTtcbiAgICAgIH1cbiAgICB9IGVsc2UgaWYgKGFjdGlvbiA9PT0gJ2p1bXAnKSB7XG4gICAgICBpZiAoIXRoaXMuaXNKdW1waW5nKSB7XG4gICAgICAgIHRoaXMucGVyZm9ybUp1bXAoKTtcbiAgICAgIH1cbiAgICB9IGVsc2UgaWYgKGFjdGlvbiA9PT0gJ3NsaWRlJykge1xuICAgICAgdGhpcy5wZXJmb3JtU2xpZGUoKTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHBlcmZvcm1KdW1wKCk6IHZvaWQge1xuICAgIHRoaXMuaXNKdW1waW5nID0gdHJ1ZTtcbiAgICB0aGlzLmlzU2xpZGluZyA9IGZhbHNlO1xuICAgIHRoaXMuc2xpZGVUaW1lciA9IDA7XG4gICAgdGhpcy52ZWxZID0gSlVNUF9WRUxPQ0lUWTtcbiAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ2p1bXAnLCAwLjc4KTtcbiAgICB0aGlzLnNwYXduQnVyc3QobmV3IFRIUkVFLlZlY3RvcjModGhpcy5wbGF5ZXJYLCAwLjE1LCAwLjIpLCAweGQ4Yzg5ZSwgNSwgMi41KTtcbiAgfVxuXG4gIHByaXZhdGUgcGVyZm9ybVNsaWRlKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLmlzSnVtcGluZykge1xuICAgICAgLy8gRmFzdC1mYWxsIHNsYW0gaW50byBpbW1lZGlhdGUgc2xpZGUhXG4gICAgICB0aGlzLnZlbFkgPSBNYXRoLm1pbih0aGlzLnZlbFksIC0yNCk7XG4gICAgfVxuICAgIHRoaXMuaXNTbGlkaW5nID0gdHJ1ZTtcbiAgICB0aGlzLnNsaWRlVGltZXIgPSBTTElERV9EVVJBVElPTjtcbiAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ3NsaWRlJywgMC43NSk7XG4gICAgdGhpcy5zcGF3bkJ1cnN0KG5ldyBUSFJFRS5WZWN0b3IzKHRoaXMucGxheWVyWCwgMC4xOCwgMC4zKSwgMHhjN2I4OTIsIDUsIDIuMik7XG4gIH1cblxuICBwdWJsaWMgZ3JhbnRQb3dlclVwKHR5cGU6IFBvd2VyVXBUeXBlKTogdm9pZCB7XG4gICAgdGhpcy5wb3dlclVwc1t0eXBlXSA9IFBPV0VSVVBfRFVSQVRJT05TW3R5cGVdO1xuICAgIHRoaXMuYXVkaW8ucGxheVNmeCgncG93ZXJ1cCcsIDAuODUpO1xuICAgIGNvbnN0IGxhYmVsczogUmVjb3JkPFBvd2VyVXBUeXBlLCBbc3RyaW5nLCBzdHJpbmddPiA9IHtcbiAgICAgIG1hZ25ldDogWydDT0lOIE1BR05FVCEnLCAnI2ZmYzgyYyddLFxuICAgICAgc2hpZWxkOiBbJ1JFTElDIFNISUVMRCEnLCAnIzI2ZThmZiddLFxuICAgICAgYm9vc3Q6IFsnU1BFRUQgQk9PU1QhJywgJyNmZjZlMjQnXSxcbiAgICAgIG11bHRpcGxpZXI6IFsnMlggQ09JTlMhJywgJyMzYmYwN2InXSxcbiAgICB9O1xuICAgIGNvbnN0IFt0eHQsIGNvbF0gPSBsYWJlbHNbdHlwZV07XG4gICAgdGhpcy51aS5zaG93VG9hc3QodHh0LCBjb2wpO1xuICAgIHRoaXMuc3Bhd25CdXJzdChuZXcgVEhSRUUuVmVjdG9yMyh0aGlzLnBsYXllclgsIHRoaXMucGxheWVyWSArIDEuMSwgMCksIG5ldyBUSFJFRS5Db2xvcihjb2wpLmdldEhleCgpLCAxMiwgNS4yKTtcbiAgICBpZiAodHlwZSA9PT0gJ2Jvb3N0Jykge1xuICAgICAgdGhpcy5hdWRpby5zZXRNdXNpY0ludGVuc2l0eSh0cnVlLCB0cnVlKTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHN0ZXBTaW11bGF0aW9uKGR0OiBudW1iZXIpOiB2b2lkIHtcbiAgICB0aGlzLmVsYXBzZWQgKz0gZHQ7XG4gICAgdGhpcy5pbnB1dC5wb2xsR2FtZXBhZCgpO1xuXG4gICAgaWYgKCF0aGlzLmFzc2V0c1JlYWR5KSByZXR1cm47XG5cbiAgICBpZiAodGhpcy5zY3JlZW4gPT09ICdwYXVzZWQnKSByZXR1cm47XG5cbiAgICBpZiAodGhpcy5zY3JlZW4gPT09ICd0aXRsZScpIHtcbiAgICAgIC8vIEdlbnRsZSBsaXZpbmcganVuZ2xlIGJhY2tkcm9wIGJlaGluZCB0aGUgdGl0bGUgbWVudVxuICAgICAgdGhpcy53b3JsZC51cGRhdGUoZHQsIHRoaXMuZWxhcHNlZCwgMy4yKTtcbiAgICAgIHRoaXMuZXhwbG9yZXIudXBkYXRlKGR0LCB0aGlzLmVsYXBzZWQsIHtcbiAgICAgICAgbW9kZTogJ3RpdGxlJyxcbiAgICAgICAgc3BlZWQ6IDAsXG4gICAgICAgIGxhbmVWZWxYOiAwLFxuICAgICAgICBpc0p1bXBpbmc6IGZhbHNlLFxuICAgICAgICBpc1NsaWRpbmc6IGZhbHNlLFxuICAgICAgICBmZWxsSW5HYXA6IGZhbHNlLFxuICAgICAgICBwb3dlclVwczogdGhpcy5wb3dlclVwcyxcbiAgICAgIH0pO1xuICAgICAgdGhpcy5ndWFyZGlhbi51cGRhdGUoZHQsIHRoaXMuZWxhcHNlZCwge1xuICAgICAgICBtb2RlOiAndGl0bGUnLFxuICAgICAgICB0YXJnZXRYOiAwLFxuICAgICAgICBkaXN0YW5jZUJlaGluZDogNi40LFxuICAgICAgICBzcGVlZDogMCxcbiAgICAgIH0pO1xuICAgICAgdGhpcy51cGRhdGVDYW1lcmEoZHQpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIGlmICh0aGlzLnNjcmVlbiA9PT0gJ2dhbWVvdmVyJykge1xuICAgICAgaWYgKHRoaXMuZmVsbEluR2FwKSB7XG4gICAgICAgIHRoaXMudmVsWSAtPSBHUkFWSVRZICogZHQ7XG4gICAgICAgIHRoaXMucGxheWVyWSA9IE1hdGgubWF4KC0xMiwgdGhpcy5wbGF5ZXJZICsgdGhpcy52ZWxZICogZHQpO1xuICAgICAgICB0aGlzLmV4cGxvcmVyLmdyb3VwLnBvc2l0aW9uLnkgPSB0aGlzLnBsYXllclk7XG4gICAgICB9XG4gICAgICB0aGlzLmV4cGxvcmVyLnVwZGF0ZShkdCwgdGhpcy5lbGFwc2VkLCB7XG4gICAgICAgIG1vZGU6ICdnYW1lb3ZlcicsXG4gICAgICAgIHNwZWVkOiAwLFxuICAgICAgICBsYW5lVmVsWDogMCxcbiAgICAgICAgaXNKdW1waW5nOiBmYWxzZSxcbiAgICAgICAgaXNTbGlkaW5nOiBmYWxzZSxcbiAgICAgICAgZmVsbEluR2FwOiB0aGlzLmZlbGxJbkdhcCxcbiAgICAgICAgcG93ZXJVcHM6IHRoaXMucG93ZXJVcHMsXG4gICAgICB9KTtcbiAgICAgIHRoaXMuZ3VhcmRpYW4udXBkYXRlKGR0LCB0aGlzLmVsYXBzZWQsIHtcbiAgICAgICAgbW9kZTogJ2dhbWVvdmVyJyxcbiAgICAgICAgdGFyZ2V0WDogdGhpcy5wbGF5ZXJYLFxuICAgICAgICBkaXN0YW5jZUJlaGluZDogdGhpcy5mZWxsSW5HYXAgPyA0LjggOiAyLjEsXG4gICAgICAgIHNwZWVkOiAwLFxuICAgICAgfSk7XG4gICAgICB0aGlzLnVwZGF0ZVBhcnRpY2xlcyhkdCk7XG4gICAgICB0aGlzLnVwZGF0ZUNhbWVyYShkdCk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgLy8gLS0tIEFDVElWRSBHQU1FUExBWSAtLS1cbiAgICAvLyBDb25zdW1lIGJ1ZmZlcmVkIGp1bXAgcmlnaHQgb24gbGFuZGluZ1xuICAgIGlmICghdGhpcy5pc0p1bXBpbmcpIHtcbiAgICAgIGNvbnN0IGJ1ZmZlcmVkID0gdGhpcy5pbnB1dC5jb25zdW1lQnVmZmVyZWQoKGEpID0+IGEgPT09ICdqdW1wJyk7XG4gICAgICBpZiAoYnVmZmVyZWQgPT09ICdqdW1wJykgdGhpcy5wZXJmb3JtSnVtcCgpO1xuICAgIH1cblxuICAgIC8vIFBvd2VyLXVwIHRpbWVyc1xuICAgIGNvbnN0IHdhc0Jvb3N0ZWQgPSB0aGlzLnBvd2VyVXBzLmJvb3N0ID4gMDtcbiAgICBmb3IgKGNvbnN0IGsgb2YgWydtYWduZXQnLCAnc2hpZWxkJywgJ2Jvb3N0JywgJ211bHRpcGxpZXInXSBhcyBQb3dlclVwVHlwZVtdKSB7XG4gICAgICBpZiAodGhpcy5wb3dlclVwc1trXSA+IDApIHtcbiAgICAgICAgdGhpcy5wb3dlclVwc1trXSA9IE1hdGgubWF4KDAsIHRoaXMucG93ZXJVcHNba10gLSBkdCk7XG4gICAgICB9XG4gICAgfVxuICAgIGlmICh3YXNCb29zdGVkICYmIHRoaXMucG93ZXJVcHMuYm9vc3QgPD0gMCkge1xuICAgICAgdGhpcy5hdWRpby5zZXRNdXNpY0ludGVuc2l0eSh0cnVlLCBmYWxzZSk7XG4gICAgfVxuXG4gICAgLy8gR3JhZHVhbCBzcGVlZCBlc2NhbGF0aW9uICsgc3BlZWQgYm9vc3RcbiAgICBjb25zdCBuYXR1cmFsU3BlZWQgPSBNYXRoLm1pbihNQVhfU1BFRUQsIEJBU0VfU1BFRUQgKyB0aGlzLmRpc3RhbmNlICogMC4wMTUpO1xuICAgIGNvbnN0IHRhcmdldFNwZWVkID0gdGhpcy5wb3dlclVwcy5ib29zdCA+IDAgPyBNYXRoLm1pbihNQVhfU1BFRUQgKyAxMCwgbmF0dXJhbFNwZWVkICogMS40OCkgOiBuYXR1cmFsU3BlZWQ7XG4gICAgdGhpcy5zcGVlZCA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuc3BlZWQsIHRhcmdldFNwZWVkLCBNYXRoLm1pbigxLCBkdCAqIDQuNSkpO1xuXG4gICAgLy8gQWR2YW5jZSBkaXN0YW5jZVxuICAgIHRoaXMuZGlzdGFuY2UgKz0gdGhpcy5zcGVlZCAqIGR0O1xuXG4gICAgLy8gSG9yaXpvbnRhbCBsYW5lIGludGVycG9sYXRpb25cbiAgICB0aGlzLnByZXZQbGF5ZXJYID0gdGhpcy5wbGF5ZXJYO1xuICAgIGNvbnN0IHRhcmdldFggPSB0aGlzLmxhbmUgKiBMQU5FX1dJRFRIO1xuICAgIHRoaXMucGxheWVyWCA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMucGxheWVyWCwgdGFyZ2V0WCwgTWF0aC5taW4oMSwgZHQgKiBMQU5FX1NXSVRDSF9TUEVFRCkpO1xuICAgIGNvbnN0IGxhbmVWZWxYID0gKHRoaXMucGxheWVyWCAtIHRoaXMucHJldlBsYXllclgpIC8gTWF0aC5tYXgoMC4wMDEsIGR0KTtcblxuICAgIC8vIFZlcnRpY2FsIGp1bXAgcGh5c2ljc1xuICAgIGlmICh0aGlzLmlzSnVtcGluZykge1xuICAgICAgdGhpcy52ZWxZIC09IEdSQVZJVFkgKiBkdDtcbiAgICAgIHRoaXMucGxheWVyWSArPSB0aGlzLnZlbFkgKiBkdDtcbiAgICAgIGlmICh0aGlzLnBsYXllclkgPD0gMCkge1xuICAgICAgICB0aGlzLnBsYXllclkgPSAwO1xuICAgICAgICB0aGlzLnZlbFkgPSAwO1xuICAgICAgICB0aGlzLmlzSnVtcGluZyA9IGZhbHNlO1xuICAgICAgICB0aGlzLnNwYXduQnVyc3QobmV3IFRIUkVFLlZlY3RvcjModGhpcy5wbGF5ZXJYLCAwLjEyLCAwKSwgMHhjN2I4OTIsIDQsIDIuMCk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gU2xpZGUgdGltZXJcbiAgICBpZiAodGhpcy5pc1NsaWRpbmcpIHtcbiAgICAgIHRoaXMuc2xpZGVUaW1lciAtPSBkdDtcbiAgICAgIGlmICh0aGlzLnNsaWRlVGltZXIgPD0gMCkge1xuICAgICAgICB0aGlzLmlzU2xpZGluZyA9IGZhbHNlO1xuICAgICAgICB0aGlzLnNsaWRlVGltZXIgPSAwO1xuICAgICAgfVxuICAgIH1cblxuICAgIC8vIFN0dW1ibGUgcmVjb3ZlcnkgJiBHdWFyZGlhbiBkaXN0YW5jZSB0ZW5zaW9uXG4gICAgaWYgKHRoaXMuc3R1bWJsZVRpbWVyID4gMCkge1xuICAgICAgdGhpcy5zdHVtYmxlVGltZXIgPSBNYXRoLm1heCgwLCB0aGlzLnN0dW1ibGVUaW1lciAtIGR0KTtcbiAgICAgIHRoaXMudGFyZ2V0R3VhcmRpYW5EaXN0YW5jZSA9IDIuOTtcbiAgICB9IGVsc2Uge1xuICAgICAgdGhpcy50YXJnZXRHdWFyZGlhbkRpc3RhbmNlID0gdGhpcy5wb3dlclVwcy5ib29zdCA+IDAgPyA3LjIgOiA1LjE7XG4gICAgfVxuICAgIHRoaXMuZ3VhcmRpYW5EaXN0YW5jZSA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuZ3VhcmRpYW5EaXN0YW5jZSwgdGhpcy50YXJnZXRHdWFyZGlhbkRpc3RhbmNlLCBNYXRoLm1pbigxLCBkdCAqIDIuMikpO1xuXG4gICAgdGhpcy5leHBsb3Jlci5ncm91cC5wb3NpdGlvbi5zZXQodGhpcy5wbGF5ZXJYLCB0aGlzLnBsYXllclksIDApO1xuXG4gICAgLy8gVXBkYXRlIHdvcmxkICYgb2JzdGFjbGVzXG4gICAgdGhpcy53b3JsZC51cGRhdGUoZHQsIHRoaXMuZWxhcHNlZCwgdGhpcy5zcGVlZCk7XG4gICAgY29uc3QgY29sbGVjdGVkID0gdGhpcy5vYnN0YWNsZXMudXBkYXRlKFxuICAgICAgZHQsXG4gICAgICB0aGlzLmVsYXBzZWQsXG4gICAgICB0aGlzLnNwZWVkLFxuICAgICAgdGhpcy5kaXN0YW5jZSxcbiAgICAgIHRoaXMucGxheWVyWCxcbiAgICAgIHRoaXMucGxheWVyWSxcbiAgICAgIHRoaXMucG93ZXJVcHMubWFnbmV0ID4gMFxuICAgICk7XG5cbiAgICBpZiAoY29sbGVjdGVkLmNvaW5zQ29sbGVjdGVkID4gMCkge1xuICAgICAgY29uc3QgbXVsdCA9IHRoaXMucG93ZXJVcHMubXVsdGlwbGllciA+IDAgPyAyIDogMTtcbiAgICAgIHRoaXMucnVuQ29pbnMgKz0gY29sbGVjdGVkLmNvaW5zQ29sbGVjdGVkICogbXVsdDtcbiAgICAgIHRoaXMuZXhwbG9yZXIudHJpZ2dlckNvaW5QdWxzZSgpO1xuICAgICAgdGhpcy5hdWRpby5wbGF5Q29pbigpO1xuICAgICAgdGhpcy5zcGF3bkJ1cnN0KG5ldyBUSFJFRS5WZWN0b3IzKHRoaXMucGxheWVyWCwgdGhpcy5wbGF5ZXJZICsgMS4wLCAtMC4zKSwgMHhmZmRjNDcsIDUsIDMuNCk7XG4gICAgfVxuXG4gICAgZm9yIChjb25zdCBwdSBvZiBjb2xsZWN0ZWQucG93ZXJVcHNDb2xsZWN0ZWQpIHtcbiAgICAgIHRoaXMuZ3JhbnRQb3dlclVwKHB1KTtcbiAgICB9XG5cbiAgICAvLyBSZWFsIGNvbGxpc2lvbiBkZXRlY3Rpb25cbiAgICBjb25zdCBoaXQgPSB0aGlzLm9ic3RhY2xlcy5jaGVja0NvbGxpc2lvbnMoXG4gICAgICB0aGlzLnBsYXllclgsXG4gICAgICB0aGlzLnBsYXllclksXG4gICAgICB0aGlzLmlzU2xpZGluZyxcbiAgICAgIHRoaXMucG93ZXJVcHMuc2hpZWxkID4gMCxcbiAgICAgIHRoaXMucG93ZXJVcHMuYm9vc3QgPiAwXG4gICAgKTtcblxuICAgIGlmIChoaXQudHlwZSA9PT0gJ2Jvb3N0X3NtYXNoJykge1xuICAgICAgdGhpcy5zaGFrZUludGVuc2l0eSA9IDAuMzI7XG4gICAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ3N0dW1ibGUnLCAwLjYsIDEuMzUpO1xuICAgICAgaWYgKGhpdC5vYnN0YWNsZVBvcykgdGhpcy5zcGF3bkJ1cnN0KGhpdC5vYnN0YWNsZVBvcy5jbG9uZSgpLnNldFkoMS4wKSwgMHhmZjhjMjQsIDEwLCA2LjUpO1xuICAgIH0gZWxzZSBpZiAoaGl0LnR5cGUgPT09ICdzaGllbGRfc2F2ZScpIHtcbiAgICAgIHRoaXMucG93ZXJVcHMuc2hpZWxkID0gMDtcbiAgICAgIHRoaXMuc2hha2VJbnRlbnNpdHkgPSAwLjQyO1xuICAgICAgdGhpcy5hdWRpby5wbGF5U2Z4KCdzaGllbGRfYnJlYWsnLCAwLjkpO1xuICAgICAgdGhpcy51aS5zaG93VG9hc3QoJ1NISUVMRCBTQVZFRCBZT1UhJywgJyMyNmU4ZmYnKTtcbiAgICAgIHRoaXMuc3Bhd25CdXJzdChuZXcgVEhSRUUuVmVjdG9yMyh0aGlzLnBsYXllclgsIHRoaXMucGxheWVyWSArIDEuMCwgMCksIDB4MzhmMmZmLCAxNCwgNi4wKTtcbiAgICB9IGVsc2UgaWYgKGhpdC50eXBlID09PSAnc3R1bWJsZScpIHtcbiAgICAgIGlmICh0aGlzLnN0dW1ibGVUaW1lciA+IDAuMikge1xuICAgICAgICAvLyBTZWNvbmQgc3R1bWJsZSB3aGlsZSBHdWFyZGlhbiBpcyByaWdodCBiZWhpbmQgeW91IC0+IGNhdWdodCFcbiAgICAgICAgdGhpcy50cmlnZ2VyR2FtZU92ZXIoZmFsc2UpO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgdGhpcy5zdHVtYmxlVGltZXIgPSA1LjA7XG4gICAgICAgIHRoaXMuZXhwbG9yZXIudHJpZ2dlclN0dW1ibGUoKTtcbiAgICAgICAgdGhpcy5zaGFrZUludGVuc2l0eSA9IDAuMzU7XG4gICAgICAgIHRoaXMuYXVkaW8ucGxheVNmeCgnc3R1bWJsZScsIDAuODUpO1xuICAgICAgICB0aGlzLmF1ZGlvLnBsYXlTZngoJ2d1YXJkaWFuX3JvYXInLCAwLjY1LCAxLjA1KTtcbiAgICAgICAgdGhpcy51aS5zaG93VG9hc3QoJ1NUVU1CTEVEISBHVUFSRElBTiBDTE9TSU5HIElOIScsICcjZmY3ZDNiJyk7XG4gICAgICB9XG4gICAgfSBlbHNlIGlmIChoaXQudHlwZSA9PT0gJ2dhcF9mYWxsJykge1xuICAgICAgdGhpcy50cmlnZ2VyR2FtZU92ZXIodHJ1ZSk7XG4gICAgfSBlbHNlIGlmIChoaXQudHlwZSA9PT0gJ2ZhdGFsJykge1xuICAgICAgdGhpcy50cmlnZ2VyR2FtZU92ZXIoZmFsc2UpO1xuICAgIH1cblxuICAgIC8vIENoYXJhY3RlciBhbmltYXRpb25zICYgZm9vdHN0ZXBzXG4gICAgY29uc3QgYmlvbWUgPSB0aGlzLndvcmxkLmdldEN1cnJlbnRCaW9tZSgpO1xuICAgIGNvbnN0IGlzRm9vdHN0ZXAgPSB0aGlzLmV4cGxvcmVyLnVwZGF0ZShkdCwgdGhpcy5lbGFwc2VkLCB7XG4gICAgICBtb2RlOiAncGxheWluZycsXG4gICAgICBzcGVlZDogdGhpcy5zcGVlZCxcbiAgICAgIGxhbmVWZWxYLFxuICAgICAgaXNKdW1waW5nOiB0aGlzLmlzSnVtcGluZyxcbiAgICAgIGlzU2xpZGluZzogdGhpcy5pc1NsaWRpbmcsXG4gICAgICBmZWxsSW5HYXA6IGZhbHNlLFxuICAgICAgcG93ZXJVcHM6IHRoaXMucG93ZXJVcHMsXG4gICAgfSk7XG4gICAgaWYgKGlzRm9vdHN0ZXApIHtcbiAgICAgIHRoaXMuYXVkaW8ucGxheUZvb3RzdGVwKGJpb21lID09PSAncm9wZV9icmlkZ2UnKTtcbiAgICB9XG5cbiAgICBjb25zdCBpc1N0b21wID0gdGhpcy5ndWFyZGlhbi51cGRhdGUoZHQsIHRoaXMuZWxhcHNlZCwge1xuICAgICAgbW9kZTogJ3BsYXlpbmcnLFxuICAgICAgdGFyZ2V0WDogdGhpcy5wbGF5ZXJYLFxuICAgICAgZGlzdGFuY2VCZWhpbmQ6IHRoaXMuZ3VhcmRpYW5EaXN0YW5jZSxcbiAgICAgIHNwZWVkOiB0aGlzLnNwZWVkLFxuICAgIH0pO1xuICAgIGlmIChpc1N0b21wICYmIHRoaXMuZ3VhcmRpYW5EaXN0YW5jZSA8IDUuNSkge1xuICAgICAgdGhpcy5zaGFrZUludGVuc2l0eSA9IE1hdGgubWF4KHRoaXMuc2hha2VJbnRlbnNpdHksIDAuMTQpO1xuICAgIH1cblxuICAgIHRoaXMudXBkYXRlUGFydGljbGVzKGR0KTtcbiAgICB0aGlzLnVwZGF0ZUNhbWVyYShkdCk7XG4gICAgdGhpcy51aS5zeW5jKHRoaXMuZ2V0U25hcHNob3QoKSk7XG4gIH1cblxuICBwcml2YXRlIHVwZGF0ZUNhbWVyYShkdDogbnVtYmVyKTogdm9pZCB7XG4gICAgdGhpcy5zaGFrZUludGVuc2l0eSA9IE1hdGgubWF4KDAsIHRoaXMuc2hha2VJbnRlbnNpdHkgLSBkdCAqIDEuNCk7XG4gICAgY29uc3Qgc3ggPSAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiB0aGlzLnNoYWtlSW50ZW5zaXR5O1xuICAgIGNvbnN0IHN5ID0gKE1hdGgucmFuZG9tKCkgLSAwLjUpICogdGhpcy5zaGFrZUludGVuc2l0eTtcblxuICAgIGNvbnN0IGFzcGVjdCA9IHRoaXMuY2FtZXJhLmFzcGVjdDtcbiAgICBjb25zdCBpc1BvcnRyYWl0ID0gYXNwZWN0IDwgMC44NTtcblxuICAgIGlmICh0aGlzLnNjcmVlbiA9PT0gJ3RpdGxlJykge1xuICAgICAgLy8gSGVyb2ljIGNpbmVtYXRpYyB0aHJlZS1xdWFydGVyIGFuZ2xlIGZyYW1pbmcgYm90aCBFeHBsb3JlciAmIGxvb21pbmcgR3VhcmRpYW5cbiAgICAgIGNvbnN0IG9yYml0ID0gTWF0aC5zaW4odGhpcy5lbGFwc2VkICogMC40NSkgKiAwLjg1O1xuICAgICAgdGhpcy5jYW1lcmEucG9zaXRpb24uc2V0KDQuNiArIG9yYml0LCAzLjAsIC00LjYpO1xuICAgICAgdGhpcy5jYW1lcmEubG9va0F0KDAsIDEuNjUsIDIuOCk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgaWYgKHRoaXMuc2NyZWVuID09PSAnZ2FtZW92ZXInKSB7XG4gICAgICB0aGlzLmNhbWVyYS5wb3NpdGlvbi5sZXJwKG5ldyBUSFJFRS5WZWN0b3IzKHRoaXMucGxheWVyWCAqIDAuNyArIDMuMiwgNC4wLCA2LjIpLCBNYXRoLm1pbigxLCBkdCAqIDMuNSkpO1xuICAgICAgdGhpcy5jYW1lcmEubG9va0F0KHRoaXMucGxheWVyWCAqIDAuNSwgMS40LCAwLjUpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cblxuICAgIC8vIFJlc3BvbnNpdmUgdGhpcmQtcGVyc29uIGNoYXNlIGNhbWVyYSB3aXRoIGR5bmFtaWMgRk9WIHNwZWVkIHNlbnNlXG4gICAgY29uc3QgdGFyZ2V0Rm92ID0gKGlzUG9ydHJhaXQgPyA3MiA6IDYwKSArICh0aGlzLnNwZWVkIC0gQkFTRV9TUEVFRCkgKiAwLjQyICsgKHRoaXMucG93ZXJVcHMuYm9vc3QgPiAwID8gNyA6IDApO1xuICAgIHRoaXMuY2FtZXJhLmZvdiA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuY2FtZXJhLmZvdiwgdGFyZ2V0Rm92LCBNYXRoLm1pbigxLCBkdCAqIDQuNSkpO1xuICAgIHRoaXMuY2FtZXJhLnVwZGF0ZVByb2plY3Rpb25NYXRyaXgoKTtcblxuICAgIGNvbnN0IGNhbVggPSBUSFJFRS5NYXRoVXRpbHMubGVycCh0aGlzLmNhbWVyYS5wb3NpdGlvbi54LCB0aGlzLnBsYXllclggKiAwLjY4LCBNYXRoLm1pbigxLCBkdCAqIDguNSkpO1xuICAgIGNvbnN0IGNhbVkgPSBUSFJFRS5NYXRoVXRpbHMubGVycChcbiAgICAgIHRoaXMuY2FtZXJhLnBvc2l0aW9uLnksXG4gICAgICAoaXNQb3J0cmFpdCA/IDYuMiA6IDUuNzUpICsgdGhpcy5wbGF5ZXJZICogMC4zNSAtICh0aGlzLmlzU2xpZGluZyA/IDAuMzUgOiAwKSxcbiAgICAgIE1hdGgubWluKDEsIGR0ICogNy41KVxuICAgICk7XG4gICAgY29uc3QgY2FtWiA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKFxuICAgICAgdGhpcy5jYW1lcmEucG9zaXRpb24ueixcbiAgICAgIChpc1BvcnRyYWl0ID8gMTAuMiA6IDkuMikgKyAodGhpcy5wb3dlclVwcy5ib29zdCA+IDAgPyAwLjYgOiAwKSxcbiAgICAgIE1hdGgubWluKDEsIGR0ICogNS4wKVxuICAgICk7XG5cbiAgICB0aGlzLmNhbWVyYS5wb3NpdGlvbi5zZXQoY2FtWCArIHN4LCBjYW1ZICsgc3ksIGNhbVopO1xuICAgIHRoaXMuY2FtZXJhLmxvb2tBdCh0aGlzLnBsYXllclggKiAwLjQyLCAxLjM1ICsgdGhpcy5wbGF5ZXJZICogMC4yNSwgLTEwLjApO1xuICB9XG5cbiAgcHJpdmF0ZSBsb29wKHRpbWU6IG51bWJlcik6IHZvaWQge1xuICAgIHRoaXMudGltZXIudXBkYXRlKHRpbWUpO1xuICAgIGNvbnN0IGR0ID0gTWF0aC5taW4odGhpcy50aW1lci5nZXREZWx0YSgpLCAwLjA1KTtcbiAgICB0aGlzLnN0ZXBTaW11bGF0aW9uKGR0KTtcbiAgICB0aGlzLnJlbmRlcmVyLnJlbmRlcih0aGlzLnNjZW5lLCB0aGlzLmNhbWVyYSk7XG4gICAgcmVxdWVzdEFuaW1hdGlvbkZyYW1lKCh0KSA9PiB0aGlzLmxvb3AodCkpO1xuICB9XG5cbiAgcHVibGljIGdldFNuYXBzaG90KCk6IEdhbWVTdGF0ZVNuYXBzaG90IHtcbiAgICByZXR1cm4ge1xuICAgICAgc2NyZWVuOiB0aGlzLnNjcmVlbixcbiAgICAgIHNjb3JlOiBNYXRoLmZsb29yKHRoaXMuZGlzdGFuY2UpLFxuICAgICAgZGlzdGFuY2U6IE51bWJlcih0aGlzLmRpc3RhbmNlLnRvRml4ZWQoMSkpLFxuICAgICAgY29pbnM6IHRoaXMucnVuQ29pbnMsXG4gICAgICB0b3RhbENvaW5zOiB0aGlzLnNhdmVEYXRhLnRvdGFsQ29pbnMsXG4gICAgICBiZXN0RGlzdGFuY2U6IHRoaXMuc2F2ZURhdGEuYmVzdERpc3RhbmNlLFxuICAgICAgbGl2ZXM6IHRoaXMuc2NyZWVuID09PSAnZ2FtZW92ZXInID8gMCA6IDEgKyAodGhpcy5wb3dlclVwcy5zaGllbGQgPiAwID8gMSA6IDApLFxuICAgICAgc3BlZWQ6IE51bWJlcih0aGlzLnNwZWVkLnRvRml4ZWQoMSkpLFxuICAgICAgYmlvbWU6IHRoaXMud29ybGQgPyB0aGlzLndvcmxkLmdldEN1cnJlbnRCaW9tZSgpIDogJ3RlbXBsZV9yb2FkJyxcbiAgICAgIHBvd2VyVXBzOiB7IC4uLnRoaXMucG93ZXJVcHMgfSxcbiAgICAgIGd1YXJkaWFuRGlzdGFuY2U6IE51bWJlcih0aGlzLmd1YXJkaWFuRGlzdGFuY2UudG9GaXhlZCgyKSksXG4gICAgICBwbGF5ZXI6IHtcbiAgICAgICAgbGFuZTogdGhpcy5sYW5lLFxuICAgICAgICB4OiBOdW1iZXIodGhpcy5wbGF5ZXJYLnRvRml4ZWQoMikpLFxuICAgICAgICB5OiBOdW1iZXIodGhpcy5wbGF5ZXJZLnRvRml4ZWQoMikpLFxuICAgICAgICBpc0p1bXBpbmc6IHRoaXMuaXNKdW1waW5nLFxuICAgICAgICBpc1NsaWRpbmc6IHRoaXMuaXNTbGlkaW5nLFxuICAgICAgICBzcGVlZDogTnVtYmVyKHRoaXMuc3BlZWQudG9GaXhlZCgxKSksXG4gICAgICAgIHN0dW1ibGVUaW1lcjogTnVtYmVyKHRoaXMuc3R1bWJsZVRpbWVyLnRvRml4ZWQoMikpLFxuICAgICAgICBzaGllbGRlZDogdGhpcy5wb3dlclVwcy5zaGllbGQgPiAwLFxuICAgICAgfSxcbiAgICAgIGlzTmV3QmVzdDogdGhpcy5pc05ld0Jlc3QsXG4gICAgfTtcbiAgfVxuXG4gIHByaXZhdGUgZXhwb3NlRGVidWdIYW5kbGUoKTogdm9pZCB7XG4gICAgY29uc3Qgc2VsZiA9IHRoaXM7XG4gICAgd2luZG93LmdhbWUgPSB7XG4gICAgICBnZXQgc3RhdGUoKSB7XG4gICAgICAgIHJldHVybiBzZWxmLmdldFNuYXBzaG90KCk7XG4gICAgICB9LFxuICAgICAgc2ltKHNlY29uZHM6IG51bWJlcikge1xuICAgICAgICBjb25zdCBzdGVwID0gMSAvIDYwO1xuICAgICAgICBjb25zdCBzdGVwcyA9IE1hdGgubWF4KDEsIE1hdGgucm91bmQoc2Vjb25kcyAvIHN0ZXApKTtcbiAgICAgICAgZm9yIChsZXQgaSA9IDA7IGkgPCBzdGVwczsgaSsrKSB7XG4gICAgICAgICAgc2VsZi5zdGVwU2ltdWxhdGlvbihzdGVwKTtcbiAgICAgICAgfVxuICAgICAgICBzZWxmLnJlbmRlcmVyLnJlbmRlcihzZWxmLnNjZW5lLCBzZWxmLmNhbWVyYSk7XG4gICAgICB9LFxuICAgICAgc3RhcnQ6ICgpID0+IHNlbGYuc3RhcnRSdW4oKSxcbiAgICAgIHBhdXNlOiAoKSA9PiBzZWxmLnBhdXNlR2FtZSgpLFxuICAgICAgcmVzdW1lOiAoKSA9PiBzZWxmLnJlc3VtZUdhbWUoKSxcbiAgICAgIHJlc3RhcnQ6ICgpID0+IHNlbGYuc3RhcnRSdW4oKSxcbiAgICAgIHRvTWVudTogKCkgPT4gc2VsZi5yZXR1cm5Ub01lbnUoKSxcbiAgICAgIHRyaWdnZXJBY3Rpb246IChhKSA9PiBzZWxmLmhhbmRsZUlucHV0KGEpLFxuICAgICAgZ3JhbnRQb3dlclVwOiAocCkgPT4gc2VsZi5ncmFudFBvd2VyVXAocCksXG4gICAgfTtcbiAgfVxufVxuXG53aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcignRE9NQ29udGVudExvYWRlZCcsICgpID0+IHtcbiAgbmV3IEp1bmdsZVJ1c2hHYW1lKCk7XG59KTtcbiIsICJpbXBvcnQgeyBBdWRpb1NldHRpbmdzIH0gZnJvbSAnLi90eXBlcyc7XG5cbmV4cG9ydCB0eXBlIFNmeE5hbWUgPVxuICB8ICdmb290c3RlcF9zdG9uZSdcbiAgfCAnZm9vdHN0ZXBfd29vZCdcbiAgfCAnY29pbidcbiAgfCAnanVtcCdcbiAgfCAnc2xpZGUnXG4gIHwgJ2xhbmVfc3dpdGNoJ1xuICB8ICdwb3dlcnVwJ1xuICB8ICdzaGllbGRfYnJlYWsnXG4gIHwgJ3N0dW1ibGUnXG4gIHwgJ2d1YXJkaWFuX3JvYXInXG4gIHwgJ2dhbWVvdmVyJ1xuICB8ICd1aV9jbGljayc7XG5cbmNvbnN0IFNGWF9GSUxFUzogUmVjb3JkPFNmeE5hbWUsIHN0cmluZz4gPSB7XG4gIGZvb3RzdGVwX3N0b25lOiAnYXNzZXRzL2F1ZGlvL2Zvb3RzdGVwX3N0b25lLndhdicsXG4gIGZvb3RzdGVwX3dvb2Q6ICdhc3NldHMvYXVkaW8vZm9vdHN0ZXBfd29vZC53YXYnLFxuICBjb2luOiAnYXNzZXRzL2F1ZGlvL2NvaW4ud2F2JyxcbiAganVtcDogJ2Fzc2V0cy9hdWRpby9qdW1wLndhdicsXG4gIHNsaWRlOiAnYXNzZXRzL2F1ZGlvL3NsaWRlLndhdicsXG4gIGxhbmVfc3dpdGNoOiAnYXNzZXRzL2F1ZGlvL2xhbmVfc3dpdGNoLndhdicsXG4gIHBvd2VydXA6ICdhc3NldHMvYXVkaW8vcG93ZXJ1cC53YXYnLFxuICBzaGllbGRfYnJlYWs6ICdhc3NldHMvYXVkaW8vc2hpZWxkX2JyZWFrLndhdicsXG4gIHN0dW1ibGU6ICdhc3NldHMvYXVkaW8vc3R1bWJsZS53YXYnLFxuICBndWFyZGlhbl9yb2FyOiAnYXNzZXRzL2F1ZGlvL2d1YXJkaWFuX3JvYXIud2F2JyxcbiAgZ2FtZW92ZXI6ICdhc3NldHMvYXVkaW8vZ2FtZW92ZXIud2F2JyxcbiAgdWlfY2xpY2s6ICdhc3NldHMvYXVkaW8vdWlfY2xpY2sud2F2Jyxcbn07XG5cbmV4cG9ydCBjbGFzcyBBdWRpb01hbmFnZXIge1xuICBwcml2YXRlIGN0eDogQXVkaW9Db250ZXh0IHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBidWZmZXJzID0gbmV3IE1hcDxTZnhOYW1lLCBBdWRpb0J1ZmZlcj4oKTtcbiAgcHJpdmF0ZSBiZ21FbDogSFRNTEF1ZGlvRWxlbWVudCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIHNldHRpbmdzOiBBdWRpb1NldHRpbmdzO1xuICBwcml2YXRlIHVubG9ja2VkID0gZmFsc2U7XG4gIHByaXZhdGUgbG9hZGluZ1N0YXJ0ZWQgPSBmYWxzZTtcbiAgcHJpdmF0ZSBjb2luUGl0Y2hTdGVwID0gMDtcbiAgcHJpdmF0ZSBsYXN0Q29pblRpbWUgPSAwO1xuXG4gIGNvbnN0cnVjdG9yKGluaXRpYWxTZXR0aW5nczogQXVkaW9TZXR0aW5ncykge1xuICAgIHRoaXMuc2V0dGluZ3MgPSB7IC4uLmluaXRpYWxTZXR0aW5ncyB9O1xuICB9XG5cbiAgcHVibGljIHVubG9jaygpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMudW5sb2NrZWQpIHtcbiAgICAgIHRoaXMudW5sb2NrZWQgPSB0cnVlO1xuICAgICAgdHJ5IHtcbiAgICAgICAgY29uc3QgQXVkaW9DdHggPSB3aW5kb3cuQXVkaW9Db250ZXh0IHx8ICh3aW5kb3cgYXMgdW5rbm93biBhcyB7IHdlYmtpdEF1ZGlvQ29udGV4dDogdHlwZW9mIEF1ZGlvQ29udGV4dCB9KS53ZWJraXRBdWRpb0NvbnRleHQ7XG4gICAgICAgIGlmIChBdWRpb0N0eCAmJiAhdGhpcy5jdHgpIHtcbiAgICAgICAgICB0aGlzLmN0eCA9IG5ldyBBdWRpb0N0eCgpO1xuICAgICAgICAgIHRoaXMuc2Z4R2FpbiA9IHRoaXMuY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgICAgICB0aGlzLnNmeEdhaW4uY29ubmVjdCh0aGlzLmN0eC5kZXN0aW5hdGlvbik7XG4gICAgICAgICAgdGhpcy5hcHBseVZvbHVtZXMoKTtcbiAgICAgICAgfVxuICAgICAgICBpZiAodGhpcy5jdHggJiYgdGhpcy5jdHguc3RhdGUgPT09ICdzdXNwZW5kZWQnKSB7XG4gICAgICAgICAgdGhpcy5jdHgucmVzdW1lKCkuY2F0Y2goKCkgPT4ge30pO1xuICAgICAgICB9XG4gICAgICB9IGNhdGNoIHtcbiAgICAgICAgLy8gSGVhZGxlc3Mgb3IgYXVkaW8tcmVzdHJpY3RlZCBlbnZpcm9ubWVudFxuICAgICAgfVxuICAgICAgaWYgKCF0aGlzLmxvYWRpbmdTdGFydGVkKSB7XG4gICAgICAgIHRoaXMubG9hZGluZ1N0YXJ0ZWQgPSB0cnVlO1xuICAgICAgICB0aGlzLnByZWxvYWRTZngoKTtcbiAgICAgIH1cbiAgICAgIHRoaXMuZW5zdXJlQmdtKCk7XG4gICAgfSBlbHNlIGlmICh0aGlzLmN0eCAmJiB0aGlzLmN0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcpIHtcbiAgICAgIHRoaXMuY3R4LnJlc3VtZSgpLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGVuc3VyZUJnbSgpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuYmdtRWwpIHtcbiAgICAgIHRoaXMuYmdtRWwgPSBuZXcgQXVkaW8oJ2Fzc2V0cy9hdWRpby9qdW5nbGVfdGhlbWUubXAzJyk7XG4gICAgICB0aGlzLmJnbUVsLmxvb3AgPSB0cnVlO1xuICAgICAgdGhpcy5iZ21FbC5wcmVsb2FkID0gJ2F1dG8nO1xuICAgICAgdGhpcy5hcHBseVZvbHVtZXMoKTtcbiAgICB9XG4gICAgaWYgKHRoaXMudW5sb2NrZWQgJiYgIXRoaXMuc2V0dGluZ3MubXV0ZWQgJiYgdGhpcy5iZ21FbC5wYXVzZWQpIHtcbiAgICAgIHRoaXMuYmdtRWwucGxheSgpLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGFzeW5jIHByZWxvYWRTZngoKTogUHJvbWlzZTx2b2lkPiB7XG4gICAgaWYgKCF0aGlzLmN0eCkgcmV0dXJuO1xuICAgIGNvbnN0IGVudHJpZXMgPSBPYmplY3QuZW50cmllcyhTRlhfRklMRVMpIGFzIFtTZnhOYW1lLCBzdHJpbmddW107XG4gICAgYXdhaXQgUHJvbWlzZS5hbGwoXG4gICAgICBlbnRyaWVzLm1hcChhc3luYyAoW25hbWUsIHVybF0pID0+IHtcbiAgICAgICAgdHJ5IHtcbiAgICAgICAgICBjb25zdCByZXNwID0gYXdhaXQgZmV0Y2godXJsKTtcbiAgICAgICAgICBpZiAoIXJlc3Aub2spIHJldHVybjtcbiAgICAgICAgICBjb25zdCBhcnIgPSBhd2FpdCByZXNwLmFycmF5QnVmZmVyKCk7XG4gICAgICAgICAgaWYgKCF0aGlzLmN0eCkgcmV0dXJuO1xuICAgICAgICAgIGNvbnN0IGJ1ZiA9IGF3YWl0IHRoaXMuY3R4LmRlY29kZUF1ZGlvRGF0YShhcnIpO1xuICAgICAgICAgIHRoaXMuYnVmZmVycy5zZXQobmFtZSwgYnVmKTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgLy8gSWdub3JlIGluZGl2aWR1YWwgZGVjb2RlIGZhaWx1cmVzIGluIGhlYWRsZXNzIG1vZGVcbiAgICAgICAgfVxuICAgICAgfSlcbiAgICApO1xuICB9XG5cbiAgcHVibGljIHVwZGF0ZVNldHRpbmdzKG5leHQ6IEF1ZGlvU2V0dGluZ3MpOiB2b2lkIHtcbiAgICB0aGlzLnNldHRpbmdzID0geyAuLi5uZXh0IH07XG4gICAgdGhpcy5hcHBseVZvbHVtZXMoKTtcbiAgICBpZiAodGhpcy5iZ21FbCkge1xuICAgICAgaWYgKHRoaXMuc2V0dGluZ3MubXV0ZWQgfHwgdGhpcy5zZXR0aW5ncy5tdXNpY1ZvbHVtZSA8PSAwLjAwMSkge1xuICAgICAgICB0aGlzLmJnbUVsLnBhdXNlKCk7XG4gICAgICB9IGVsc2UgaWYgKHRoaXMudW5sb2NrZWQgJiYgdGhpcy5iZ21FbC5wYXVzZWQpIHtcbiAgICAgICAgdGhpcy5iZ21FbC5wbGF5KCkuY2F0Y2goKCkgPT4ge30pO1xuICAgICAgfVxuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBnZXRTZXR0aW5ncygpOiBBdWRpb1NldHRpbmdzIHtcbiAgICByZXR1cm4geyAuLi50aGlzLnNldHRpbmdzIH07XG4gIH1cblxuICBwcml2YXRlIGFwcGx5Vm9sdW1lcygpOiB2b2lkIHtcbiAgICBjb25zdCBtdXRlZCA9IHRoaXMuc2V0dGluZ3MubXV0ZWQ7XG4gICAgaWYgKHRoaXMuc2Z4R2FpbiAmJiB0aGlzLmN0eCkge1xuICAgICAgdGhpcy5zZnhHYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUobXV0ZWQgPyAwIDogdGhpcy5zZXR0aW5ncy5zZnhWb2x1bWUsIHRoaXMuY3R4LmN1cnJlbnRUaW1lKTtcbiAgICB9XG4gICAgaWYgKHRoaXMuYmdtRWwpIHtcbiAgICAgIHRoaXMuYmdtRWwudm9sdW1lID0gbXV0ZWQgPyAwIDogTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgdGhpcy5zZXR0aW5ncy5tdXNpY1ZvbHVtZSAqIDAuNjUpKTtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgc2V0TXVzaWNJbnRlbnNpdHkoaXNQbGF5aW5nOiBib29sZWFuLCBib29zdGVkID0gZmFsc2UpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuYmdtRWwpIHJldHVybjtcbiAgICBjb25zdCBiYXNlID0gdGhpcy5zZXR0aW5ncy5tdXRlZCA/IDAgOiB0aGlzLnNldHRpbmdzLm11c2ljVm9sdW1lICogKGlzUGxheWluZyA/IDAuNjggOiAwLjM2KTtcbiAgICB0aGlzLmJnbUVsLnZvbHVtZSA9IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIGJhc2UpKTtcbiAgICB0aGlzLmJnbUVsLnBsYXliYWNrUmF0ZSA9IGJvb3N0ZWQgPyAxLjEyIDogMS4wO1xuICB9XG5cbiAgcHVibGljIHBsYXlTZngobmFtZTogU2Z4TmFtZSwgdm9sdW1lID0gMS4wLCBwbGF5YmFja1JhdGUgPSAxLjApOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMudW5sb2NrZWQgfHwgdGhpcy5zZXR0aW5ncy5tdXRlZCB8fCB0aGlzLnNldHRpbmdzLnNmeFZvbHVtZSA8PSAwLjAwMSkgcmV0dXJuO1xuICAgIGlmICghdGhpcy5jdHggfHwgIXRoaXMuc2Z4R2FpbikgcmV0dXJuO1xuICAgIGNvbnN0IGJ1ZiA9IHRoaXMuYnVmZmVycy5nZXQobmFtZSk7XG4gICAgaWYgKCFidWYpIHJldHVybjtcblxuICAgIHRyeSB7XG4gICAgICBjb25zdCBzcmMgPSB0aGlzLmN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICAgIHNyYy5idWZmZXIgPSBidWY7XG4gICAgICBzcmMucGxheWJhY2tSYXRlLnZhbHVlID0gcGxheWJhY2tSYXRlO1xuICAgICAgY29uc3QgZ2FpbiA9IHRoaXMuY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIGdhaW4uZ2Fpbi52YWx1ZSA9IE1hdGgubWF4KDAsIE1hdGgubWluKDEuNSwgdm9sdW1lKSk7XG4gICAgICBzcmMuY29ubmVjdChnYWluKTtcbiAgICAgIGdhaW4uY29ubmVjdCh0aGlzLnNmeEdhaW4pO1xuICAgICAgc3JjLnN0YXJ0KCk7XG4gICAgfSBjYXRjaCB7XG4gICAgICAvLyBTYWZlIG5vLW9wXG4gICAgfVxuICB9XG5cbiAgcHVibGljIHBsYXlDb2luKCk6IHZvaWQge1xuICAgIGNvbnN0IG5vdyA9IHBlcmZvcm1hbmNlLm5vdygpO1xuICAgIGlmIChub3cgLSB0aGlzLmxhc3RDb2luVGltZSA8IDQyMCkge1xuICAgICAgdGhpcy5jb2luUGl0Y2hTdGVwID0gTWF0aC5taW4oMTAsIHRoaXMuY29pblBpdGNoU3RlcCArIDEpO1xuICAgIH0gZWxzZSB7XG4gICAgICB0aGlzLmNvaW5QaXRjaFN0ZXAgPSAwO1xuICAgIH1cbiAgICB0aGlzLmxhc3RDb2luVGltZSA9IG5vdztcbiAgICBjb25zdCByYXRlID0gMS4wICsgdGhpcy5jb2luUGl0Y2hTdGVwICogMC4wNDU7XG4gICAgdGhpcy5wbGF5U2Z4KCdjb2luJywgMC43MiwgcmF0ZSk7XG4gIH1cblxuICBwdWJsaWMgcGxheUZvb3RzdGVwKGlzV29vZDogYm9vbGVhbik6IHZvaWQge1xuICAgIGNvbnN0IGppdHRlciA9IDAuOTIgKyBNYXRoLnJhbmRvbSgpICogMC4xNjtcbiAgICB0aGlzLnBsYXlTZngoaXNXb29kID8gJ2Zvb3RzdGVwX3dvb2QnIDogJ2Zvb3RzdGVwX3N0b25lJywgMC4zOCwgaml0dGVyKTtcbiAgfVxufVxuIiwgImltcG9ydCAqIGFzIFRIUkVFIGZyb20gJ3RocmVlJztcbmltcG9ydCB7IEdMVEZMb2FkZXIgfSBmcm9tICd0aHJlZS9hZGRvbnMvbG9hZGVycy9HTFRGTG9hZGVyLmpzJztcbmltcG9ydCB7IEFjdGl2ZVBvd2VyVXBzIH0gZnJvbSAnLi90eXBlcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgQ2hhcmFjdGVyQXNzZXRzIHtcbiAgc3RvbmVNYXA6IFRIUkVFLlRleHR1cmU7XG4gIHN0b25lTm9ybWFsOiBUSFJFRS5UZXh0dXJlO1xuICBzdG9uZVJvdWdobmVzczogVEhSRUUuVGV4dHVyZTtcbn1cblxuZXhwb3J0IGNsYXNzIEV4cGxvcmVyQ29udHJvbGxlciB7XG4gIHB1YmxpYyByZWFkb25seSBncm91cCA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICBwcml2YXRlIG1vZGVsUm9vdDogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBoaXBzOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIHRvcnNvOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGhlYWQ6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgYXJtTDogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBhcm1SOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGxlZ0w6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgbGVnUjogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBzY2FyZjogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcblxuICAvLyBQb3dlci11cCB2aXN1YWwgYXVyYXNcbiAgcHJpdmF0ZSBzaGllbGRNZXNoOiBUSFJFRS5NZXNoO1xuICBwcml2YXRlIG1hZ25ldFJpbmc6IFRIUkVFLk1lc2g7XG4gIHByaXZhdGUgYm9vc3RBdXJhOiBUSFJFRS5NZXNoO1xuICBwcml2YXRlIG11bHRHcm91cDogVEhSRUUuR3JvdXA7XG5cbiAgcHJpdmF0ZSBydW5QaGFzZSA9IDA7XG4gIHByaXZhdGUgcHJldlNpbiA9IDA7XG4gIHByaXZhdGUgY29pblB1bHNlID0gMDtcbiAgcHJpdmF0ZSBzdHVtYmxlQW5pbSA9IDA7XG4gIHByaXZhdGUgZmFsbEFuaW0gPSAwO1xuICBwcml2YXRlIGJhc2VIaXBzWSA9IDAuODY7XG5cbiAgY29uc3RydWN0b3IoKSB7XG4gICAgLy8gU2hpZWxkIGJ1YmJsZVxuICAgIGNvbnN0IHNoaWVsZEdlbyA9IG5ldyBUSFJFRS5TcGhlcmVHZW9tZXRyeSgxLjEyLCAyMCwgMTYpO1xuICAgIGNvbnN0IHNoaWVsZE1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHgzOGYyZmYsXG4gICAgICBlbWlzc2l2ZTogMHgxNmI4ZDgsXG4gICAgICBlbWlzc2l2ZUludGVuc2l0eTogMC43NSxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC4yOCxcbiAgICAgIHJvdWdobmVzczogMC4xLFxuICAgICAgbWV0YWxuZXNzOiAwLjIsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcbiAgICB0aGlzLnNoaWVsZE1lc2ggPSBuZXcgVEhSRUUuTWVzaChzaGllbGRHZW8sIHNoaWVsZE1hdCk7XG4gICAgdGhpcy5zaGllbGRNZXNoLnBvc2l0aW9uLnkgPSAwLjk1O1xuICAgIHRoaXMuc2hpZWxkTWVzaC52aXNpYmxlID0gZmFsc2U7XG4gICAgdGhpcy5ncm91cC5hZGQodGhpcy5zaGllbGRNZXNoKTtcblxuICAgIC8vIE1hZ25ldCByaW5nXG4gICAgY29uc3QgbWFnR2VvID0gbmV3IFRIUkVFLlRvcnVzR2VvbWV0cnkoMC45NSwgMC4wNTUsIDEwLCAyOCk7XG4gICAgY29uc3QgbWFnTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmZDU0YSxcbiAgICAgIGVtaXNzaXZlOiAweGZmOWQwMCxcbiAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAxLjIsXG4gICAgICByb3VnaG5lc3M6IDAuMixcbiAgICAgIG1ldGFsbmVzczogMC44LFxuICAgIH0pO1xuICAgIHRoaXMubWFnbmV0UmluZyA9IG5ldyBUSFJFRS5NZXNoKG1hZ0dlbywgbWFnTWF0KTtcbiAgICB0aGlzLm1hZ25ldFJpbmcucm90YXRpb24ueCA9IE1hdGguUEkgLyAyO1xuICAgIHRoaXMubWFnbmV0UmluZy5wb3NpdGlvbi55ID0gMC45O1xuICAgIHRoaXMubWFnbmV0UmluZy52aXNpYmxlID0gZmFsc2U7XG4gICAgdGhpcy5ncm91cC5hZGQodGhpcy5tYWduZXRSaW5nKTtcblxuICAgIC8vIFNwZWVkIGJvb3N0IGNvbmUgYXVyYVxuICAgIGNvbnN0IGJvb3N0R2VvID0gbmV3IFRIUkVFLkNvbmVHZW9tZXRyeSgwLjk1LCAyLjMsIDE0LCAxLCB0cnVlKTtcbiAgICBjb25zdCBib29zdE1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZjhjMjQsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuMzQsXG4gICAgICBzaWRlOiBUSFJFRS5Eb3VibGVTaWRlLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgdGhpcy5ib29zdEF1cmEgPSBuZXcgVEhSRUUuTWVzaChib29zdEdlbywgYm9vc3RNYXQpO1xuICAgIHRoaXMuYm9vc3RBdXJhLnJvdGF0aW9uLnggPSAtTWF0aC5QSSAvIDI7XG4gICAgdGhpcy5ib29zdEF1cmEucG9zaXRpb24uc2V0KDAsIDAuOTUsIDAuNCk7XG4gICAgdGhpcy5ib29zdEF1cmEudmlzaWJsZSA9IGZhbHNlO1xuICAgIHRoaXMuZ3JvdXAuYWRkKHRoaXMuYm9vc3RBdXJhKTtcblxuICAgIC8vIE11bHRpcGxpZXIgb3JiaXRpbmcgc3RhcnNcbiAgICB0aGlzLm11bHRHcm91cCA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICAgIHRoaXMubXVsdEdyb3VwLnBvc2l0aW9uLnkgPSAxLjY1O1xuICAgIGNvbnN0IHN0YXJHZW8gPSBuZXcgVEhSRUUuT2N0YWhlZHJvbkdlb21ldHJ5KDAuMTQsIDApO1xuICAgIGNvbnN0IHN0YXJNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmZlNDVlLFxuICAgICAgZW1pc3NpdmU6IDB4ZmZhZTAwLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDEuMyxcbiAgICAgIG1ldGFsbmVzczogMC43LFxuICAgICAgcm91Z2huZXNzOiAwLjIsXG4gICAgfSk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCAzOyBpKyspIHtcbiAgICAgIGNvbnN0IHMgPSBuZXcgVEhSRUUuTWVzaChzdGFyR2VvLCBzdGFyTWF0KTtcbiAgICAgIGNvbnN0IGEgPSAoaSAvIDMpICogTWF0aC5QSSAqIDI7XG4gICAgICBzLnBvc2l0aW9uLnNldChNYXRoLmNvcyhhKSAqIDAuNzUsIDAsIE1hdGguc2luKGEpICogMC43NSk7XG4gICAgICB0aGlzLm11bHRHcm91cC5hZGQocyk7XG4gICAgfVxuICAgIHRoaXMubXVsdEdyb3VwLnZpc2libGUgPSBmYWxzZTtcbiAgICB0aGlzLmdyb3VwLmFkZCh0aGlzLm11bHRHcm91cCk7XG4gIH1cblxuICBwdWJsaWMgYXN5bmMgbG9hZChsb2FkZXI6IEdMVEZMb2FkZXIpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICBjb25zdCBnbHRmID0gYXdhaXQgbG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL21vZGVscy9leHBsb3Jlci5nbGInKTtcbiAgICBjb25zdCBzY2VuZSA9IGdsdGYuc2NlbmU7XG4gICAgc2NlbmUudHJhdmVyc2UoKG9iaikgPT4ge1xuICAgICAgaWYgKChvYmogYXMgVEhSRUUuTWVzaCkuaXNNZXNoKSB7XG4gICAgICAgIG9iai5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgb2JqLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgICAgfVxuICAgIH0pO1xuXG4gICAgLy8gTm9ybWFsaXplIHNjYWxlICYgZ3JvdW5kIHk9MFxuICAgIGNvbnN0IGJveCA9IG5ldyBUSFJFRS5Cb3gzKCkuc2V0RnJvbU9iamVjdChzY2VuZSk7XG4gICAgY29uc3Qgc2l6ZSA9IG5ldyBUSFJFRS5WZWN0b3IzKCk7XG4gICAgYm94LmdldFNpemUoc2l6ZSk7XG4gICAgY29uc3QgdGFyZ2V0SGVpZ2h0ID0gMS43ODtcbiAgICBpZiAoc2l6ZS55ID4gMC4wMSkge1xuICAgICAgY29uc3QgcyA9IHRhcmdldEhlaWdodCAvIHNpemUueTtcbiAgICAgIHNjZW5lLnNjYWxlLnNldFNjYWxhcihzKTtcbiAgICB9XG4gICAgc2NlbmUudXBkYXRlTWF0cml4V29ybGQodHJ1ZSk7XG4gICAgY29uc3QgYm94MiA9IG5ldyBUSFJFRS5Cb3gzKCkuc2V0RnJvbU9iamVjdChzY2VuZSk7XG4gICAgc2NlbmUucG9zaXRpb24ueSAtPSBib3gyLm1pbi55O1xuXG4gICAgdGhpcy5tb2RlbFJvb3QgPSBzY2VuZTtcbiAgICB0aGlzLmdyb3VwLmFkZChzY2VuZSk7XG5cbiAgICB0aGlzLmhpcHMgPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ0hpcHMnKSA/PyBudWxsO1xuICAgIHRoaXMudG9yc28gPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ1RvcnNvJykgPz8gbnVsbDtcbiAgICB0aGlzLmhlYWQgPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ0hlYWQnKSA/PyBudWxsO1xuICAgIHRoaXMuYXJtTCA9IHNjZW5lLmdldE9iamVjdEJ5TmFtZSgnQXJtTCcpID8/IG51bGw7XG4gICAgdGhpcy5hcm1SID0gc2NlbmUuZ2V0T2JqZWN0QnlOYW1lKCdBcm1SJykgPz8gbnVsbDtcbiAgICB0aGlzLmxlZ0wgPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ0xlZ0wnKSA/PyBudWxsO1xuICAgIHRoaXMubGVnUiA9IHNjZW5lLmdldE9iamVjdEJ5TmFtZSgnTGVnUicpID8/IG51bGw7XG4gICAgdGhpcy5zY2FyZiA9IHNjZW5lLmdldE9iamVjdEJ5TmFtZSgnU2NhcmYnKSA/PyBudWxsO1xuICAgIGlmICh0aGlzLmhpcHMpIHtcbiAgICAgIHRoaXMuYmFzZUhpcHNZID0gdGhpcy5oaXBzLnBvc2l0aW9uLnk7XG4gICAgfVxuICB9XG5cbiAgcHVibGljIHRyaWdnZXJDb2luUHVsc2UoKTogdm9pZCB7XG4gICAgdGhpcy5jb2luUHVsc2UgPSAxLjA7XG4gIH1cblxuICBwdWJsaWMgdHJpZ2dlclN0dW1ibGUoKTogdm9pZCB7XG4gICAgdGhpcy5zdHVtYmxlQW5pbSA9IDAuNjU7XG4gIH1cblxuICBwdWJsaWMgcmVzZXQoKTogdm9pZCB7XG4gICAgdGhpcy5ydW5QaGFzZSA9IDA7XG4gICAgdGhpcy5wcmV2U2luID0gMDtcbiAgICB0aGlzLmNvaW5QdWxzZSA9IDA7XG4gICAgdGhpcy5zdHVtYmxlQW5pbSA9IDA7XG4gICAgdGhpcy5mYWxsQW5pbSA9IDA7XG4gICAgdGhpcy5ncm91cC5yb3RhdGlvbi5zZXQoMCwgMCwgMCk7XG4gICAgaWYgKHRoaXMubW9kZWxSb290KSB7XG4gICAgICB0aGlzLm1vZGVsUm9vdC5yb3RhdGlvbi5zZXQoMCwgMCwgMCk7XG4gICAgICB0aGlzLm1vZGVsUm9vdC5wb3NpdGlvbi54ID0gMDtcbiAgICAgIHRoaXMubW9kZWxSb290LnBvc2l0aW9uLnogPSAwO1xuICAgIH1cbiAgfVxuXG4gIC8qKlxuICAgKiBVcGRhdGVzIGNoYXJhY3RlciBhbmltYXRpb24uIFJldHVybnMgdHJ1ZSBvbiBhIGZvb3RzdGVwIGJlYXQgd2hpbGUgcnVubmluZyBvbiBncm91bmQuXG4gICAqL1xuICBwdWJsaWMgdXBkYXRlKFxuICAgIGR0OiBudW1iZXIsXG4gICAgdGltZTogbnVtYmVyLFxuICAgIG9wdHM6IHtcbiAgICAgIG1vZGU6ICd0aXRsZScgfCAncGxheWluZycgfCAncGF1c2VkJyB8ICdnYW1lb3Zlcic7XG4gICAgICBzcGVlZDogbnVtYmVyO1xuICAgICAgbGFuZVZlbFg6IG51bWJlcjtcbiAgICAgIGlzSnVtcGluZzogYm9vbGVhbjtcbiAgICAgIGlzU2xpZGluZzogYm9vbGVhbjtcbiAgICAgIGZlbGxJbkdhcDogYm9vbGVhbjtcbiAgICAgIHBvd2VyVXBzOiBBY3RpdmVQb3dlclVwcztcbiAgICB9XG4gICk6IGJvb2xlYW4ge1xuICAgIGxldCBmb290c3RlcCA9IGZhbHNlO1xuICAgIHRoaXMuY29pblB1bHNlID0gTWF0aC5tYXgoMCwgdGhpcy5jb2luUHVsc2UgLSBkdCAqIDUuMCk7XG4gICAgdGhpcy5zdHVtYmxlQW5pbSA9IE1hdGgubWF4KDAsIHRoaXMuc3R1bWJsZUFuaW0gLSBkdCAqIDEuNCk7XG5cbiAgICAvLyBVcGRhdGUgcG93ZXItdXAgYXVyYXNcbiAgICB0aGlzLnNoaWVsZE1lc2gudmlzaWJsZSA9IG9wdHMucG93ZXJVcHMuc2hpZWxkID4gMDtcbiAgICBpZiAodGhpcy5zaGllbGRNZXNoLnZpc2libGUpIHtcbiAgICAgIGNvbnN0IHB1bHNlID0gMS4wICsgTWF0aC5zaW4odGltZSAqIDYpICogMC4wNDtcbiAgICAgIHRoaXMuc2hpZWxkTWVzaC5zY2FsZS5zZXRTY2FsYXIocHVsc2UpO1xuICAgICAgdGhpcy5zaGllbGRNZXNoLnJvdGF0aW9uLnkgKz0gZHQgKiAxLjI7XG4gICAgICBjb25zdCBtYXQgPSB0aGlzLnNoaWVsZE1lc2gubWF0ZXJpYWwgYXMgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gICAgICBtYXQub3BhY2l0eSA9IG9wdHMucG93ZXJVcHMuc2hpZWxkIDwgMi41ID8gMC4xNiArIE1hdGguYWJzKE1hdGguc2luKHRpbWUgKiAxNikpICogMC4yMiA6IDAuMjg7XG4gICAgfVxuXG4gICAgdGhpcy5tYWduZXRSaW5nLnZpc2libGUgPSBvcHRzLnBvd2VyVXBzLm1hZ25ldCA+IDA7XG4gICAgaWYgKHRoaXMubWFnbmV0UmluZy52aXNpYmxlKSB7XG4gICAgICB0aGlzLm1hZ25ldFJpbmcucm90YXRpb24ueiA9IHRpbWUgKiA0LjU7XG4gICAgICB0aGlzLm1hZ25ldFJpbmcucG9zaXRpb24ueSA9IDAuODUgKyBNYXRoLnNpbih0aW1lICogNSkgKiAwLjEyO1xuICAgIH1cblxuICAgIHRoaXMuYm9vc3RBdXJhLnZpc2libGUgPSBvcHRzLnBvd2VyVXBzLmJvb3N0ID4gMDtcbiAgICBpZiAodGhpcy5ib29zdEF1cmEudmlzaWJsZSkge1xuICAgICAgdGhpcy5ib29zdEF1cmEucm90YXRpb24ueiA9IHRpbWUgKiAxMjtcbiAgICAgIGNvbnN0IHNjID0gMC45MiArIE1hdGguc2luKHRpbWUgKiAxOCkgKiAwLjE7XG4gICAgICB0aGlzLmJvb3N0QXVyYS5zY2FsZS5zZXQoc2MsIHNjLCAxLjAgKyBNYXRoLnNpbih0aW1lICogMTQpICogMC4xNSk7XG4gICAgfVxuXG4gICAgdGhpcy5tdWx0R3JvdXAudmlzaWJsZSA9IG9wdHMucG93ZXJVcHMubXVsdGlwbGllciA+IDA7XG4gICAgaWYgKHRoaXMubXVsdEdyb3VwLnZpc2libGUpIHtcbiAgICAgIHRoaXMubXVsdEdyb3VwLnJvdGF0aW9uLnkgPSB0aW1lICogMy44O1xuICAgICAgdGhpcy5tdWx0R3JvdXAucG9zaXRpb24ueSA9IDEuODUgKyBNYXRoLnNpbih0aW1lICogNCkgKiAwLjE7XG4gICAgfVxuXG4gICAgaWYgKCF0aGlzLmhpcHMgfHwgIXRoaXMudG9yc28gfHwgIXRoaXMubGVnTCB8fCAhdGhpcy5sZWdSIHx8ICF0aGlzLmFybUwgfHwgIXRoaXMuYXJtUikge1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIGlmIChvcHRzLm1vZGUgPT09ICdwYXVzZWQnKSByZXR1cm4gZmFsc2U7XG5cbiAgICBpZiAob3B0cy5tb2RlID09PSAndGl0bGUnKSB7XG4gICAgICAvLyBBbGVydCBpZGxlIHN0YW5jZSBsb29raW5nIHNsaWdodGx5IGJhY2sgJiBicmVhdGhpbmdcbiAgICAgIGNvbnN0IGJyZWF0aCA9IE1hdGguc2luKHRpbWUgKiAyLjgpO1xuICAgICAgdGhpcy5oaXBzLnBvc2l0aW9uLnkgPSB0aGlzLmJhc2VIaXBzWSArIGJyZWF0aCAqIDAuMDI1O1xuICAgICAgdGhpcy5oaXBzLnJvdGF0aW9uLnNldCgwLCAwLCAwKTtcbiAgICAgIHRoaXMudG9yc28ucm90YXRpb24uc2V0KDAuMDUgKyBicmVhdGggKiAwLjAyLCBNYXRoLnNpbih0aW1lICogMC45KSAqIDAuMjIsIDApO1xuICAgICAgaWYgKHRoaXMuaGVhZCkgdGhpcy5oZWFkLnJvdGF0aW9uLnNldCgtMC4wNCwgTWF0aC5zaW4odGltZSAqIDAuOSkgKiAwLjM1LCAwKTtcbiAgICAgIHRoaXMubGVnTC5yb3RhdGlvbi5zZXQoMC4wNiwgMCwgMCk7XG4gICAgICB0aGlzLmxlZ1Iucm90YXRpb24uc2V0KC0wLjA2LCAwLCAwKTtcbiAgICAgIHRoaXMuYXJtTC5yb3RhdGlvbi5zZXQoLTAuMTIsIDAsIDAuMTQpO1xuICAgICAgdGhpcy5hcm1SLnJvdGF0aW9uLnNldCgwLjEyLCAwLCAtMC4xNCk7XG4gICAgICBpZiAodGhpcy5zY2FyZikge1xuICAgICAgICB0aGlzLnNjYXJmLnJvdGF0aW9uLnggPSAwLjI1ICsgTWF0aC5zaW4odGltZSAqIDUpICogMC4xNTtcbiAgICAgICAgdGhpcy5zY2FyZi5yb3RhdGlvbi55ID0gTWF0aC5jb3ModGltZSAqIDMuMikgKiAwLjI7XG4gICAgICB9XG4gICAgICByZXR1cm4gZmFsc2U7XG4gICAgfVxuXG4gICAgaWYgKG9wdHMubW9kZSA9PT0gJ2dhbWVvdmVyJykge1xuICAgICAgdGhpcy5mYWxsQW5pbSA9IE1hdGgubWluKDEsIHRoaXMuZmFsbEFuaW0gKyBkdCAqIDMuMik7XG4gICAgICBpZiAob3B0cy5mZWxsSW5HYXApIHtcbiAgICAgICAgLy8gRmxhaWxpbmcgZmFsbFxuICAgICAgICB0aGlzLmhpcHMucG9zaXRpb24ueSA9IHRoaXMuYmFzZUhpcHNZO1xuICAgICAgICB0aGlzLnRvcnNvLnJvdGF0aW9uLnNldCgtMC40LCAwLCBNYXRoLnNpbih0aW1lICogMTgpICogMC4yKTtcbiAgICAgICAgdGhpcy5hcm1MLnJvdGF0aW9uLnNldCgtMi40LCAwLCAwLjUgKyBNYXRoLnNpbih0aW1lICogMjIpICogMC4zKTtcbiAgICAgICAgdGhpcy5hcm1SLnJvdGF0aW9uLnNldCgtMi40LCAwLCAtMC41IC0gTWF0aC5zaW4odGltZSAqIDIyKSAqIDAuMyk7XG4gICAgICAgIHRoaXMubGVnTC5yb3RhdGlvbi5zZXQoTWF0aC5zaW4odGltZSAqIDIwKSAqIDAuNSwgMCwgMCk7XG4gICAgICAgIHRoaXMubGVnUi5yb3RhdGlvbi5zZXQoLU1hdGguc2luKHRpbWUgKiAyMCkgKiAwLjUsIDAsIDApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgLy8gS25vY2tlZCBkb3duIG9udG8gc3RvbmUgZmxvb3JcbiAgICAgICAgdGhpcy5oaXBzLnBvc2l0aW9uLnkgPSBUSFJFRS5NYXRoVXRpbHMubGVycCh0aGlzLmJhc2VIaXBzWSwgMC4yMiwgdGhpcy5mYWxsQW5pbSk7XG4gICAgICAgIHRoaXMuaGlwcy5yb3RhdGlvbi54ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAoMCwgLTEuMzUsIHRoaXMuZmFsbEFuaW0pO1xuICAgICAgICB0aGlzLnRvcnNvLnJvdGF0aW9uLnNldCgwLjEsIDAsIDAuMiAqIHRoaXMuZmFsbEFuaW0pO1xuICAgICAgICB0aGlzLmFybUwucm90YXRpb24uc2V0KC0xLjEgKiB0aGlzLmZhbGxBbmltLCAwLCAwLjYgKiB0aGlzLmZhbGxBbmltKTtcbiAgICAgICAgdGhpcy5hcm1SLnJvdGF0aW9uLnNldCgtMC44ICogdGhpcy5mYWxsQW5pbSwgMCwgLTAuNyAqIHRoaXMuZmFsbEFuaW0pO1xuICAgICAgICB0aGlzLmxlZ0wucm90YXRpb24uc2V0KDAuMzUgKiB0aGlzLmZhbGxBbmltLCAwLCAwLjE1KTtcbiAgICAgICAgdGhpcy5sZWdSLnJvdGF0aW9uLnNldCgtMC4yICogdGhpcy5mYWxsQW5pbSwgMCwgLTAuMTUpO1xuICAgICAgfVxuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIC8vIFBsYXlpbmcgbW9kZSFcbiAgICBjb25zdCBiYW5rWiA9IFRIUkVFLk1hdGhVdGlscy5jbGFtcCgtb3B0cy5sYW5lVmVsWCAqIDAuMDMyLCAtMC4zNCwgMC4zNCk7XG4gICAgY29uc3QgYmFua1kgPSBUSFJFRS5NYXRoVXRpbHMuY2xhbXAoLW9wdHMubGFuZVZlbFggKiAwLjAxOCwgLTAuMjIsIDAuMjIpO1xuICAgIGNvbnN0IHN0dW1ibGVTaGFrZSA9IHRoaXMuc3R1bWJsZUFuaW0gPiAwID8gTWF0aC5zaW4odGltZSAqIDM4KSAqIDAuMjIgKiB0aGlzLnN0dW1ibGVBbmltIDogMDtcblxuICAgIGlmIChvcHRzLmlzU2xpZGluZykge1xuICAgICAgLy8gQ3Jpc3AgbG93IHBhcmtvdXIgc2xpZGVcbiAgICAgIHRoaXMuaGlwcy5wb3NpdGlvbi55ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5oaXBzLnBvc2l0aW9uLnksIDAuMzQsIE1hdGgubWluKDEsIGR0ICogMTgpKTtcbiAgICAgIHRoaXMuaGlwcy5yb3RhdGlvbi54ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5oaXBzLnJvdGF0aW9uLngsIDEuMDgsIE1hdGgubWluKDEsIGR0ICogMTgpKTtcbiAgICAgIHRoaXMuaGlwcy5yb3RhdGlvbi56ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5oaXBzLnJvdGF0aW9uLnosIGJhbmtaICogMC42LCBNYXRoLm1pbigxLCBkdCAqIDE0KSk7XG4gICAgICB0aGlzLnRvcnNvLnJvdGF0aW9uLnNldCgtMC4yNSwgYmFua1kgKiAwLjUsIDApO1xuICAgICAgaWYgKHRoaXMuaGVhZCkgdGhpcy5oZWFkLnJvdGF0aW9uLnNldCgtMC42NSwgMCwgMCk7XG4gICAgICB0aGlzLmxlZ0wucm90YXRpb24uc2V0KC0wLjI1LCAwLCAwLjEyKTtcbiAgICAgIHRoaXMubGVnUi5yb3RhdGlvbi5zZXQoMC4zNSwgMCwgLTAuMTUpO1xuICAgICAgdGhpcy5hcm1MLnJvdGF0aW9uLnNldCgtMC44LCAwLCAwLjY1KTtcbiAgICAgIHRoaXMuYXJtUi5yb3RhdGlvbi5zZXQoLTAuNSwgMCwgLTAuNjUpO1xuICAgIH0gZWxzZSBpZiAob3B0cy5pc0p1bXBpbmcpIHtcbiAgICAgIC8vIER5bmFtaWMgbWlkLWFpciBsZWFwXG4gICAgICB0aGlzLmhpcHMucG9zaXRpb24ueSA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuaGlwcy5wb3NpdGlvbi55LCB0aGlzLmJhc2VIaXBzWSArIDAuMDUsIE1hdGgubWluKDEsIGR0ICogMTQpKTtcbiAgICAgIHRoaXMuaGlwcy5yb3RhdGlvbi54ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5oaXBzLnJvdGF0aW9uLngsIC0wLjE2LCBNYXRoLm1pbigxLCBkdCAqIDEyKSk7XG4gICAgICB0aGlzLmhpcHMucm90YXRpb24ueiA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuaGlwcy5yb3RhdGlvbi56LCBiYW5rWiwgTWF0aC5taW4oMSwgZHQgKiAxNCkpO1xuICAgICAgdGhpcy50b3Jzby5yb3RhdGlvbi5zZXQoMC4xOCwgYmFua1ksIDApO1xuICAgICAgaWYgKHRoaXMuaGVhZCkgdGhpcy5oZWFkLnJvdGF0aW9uLnNldCgtMC4xLCAwLCAwKTtcbiAgICAgIHRoaXMubGVnTC5yb3RhdGlvbi5zZXQoLTAuNzUsIDAsIDAuMDgpO1xuICAgICAgdGhpcy5sZWdSLnJvdGF0aW9uLnNldCgwLjU1LCAwLCAtMC4wOCk7XG4gICAgICB0aGlzLmFybUwucm90YXRpb24uc2V0KC0xLjE1IC0gdGhpcy5jb2luUHVsc2UgKiAwLjMsIDAsIDAuNDIpO1xuICAgICAgdGhpcy5hcm1SLnJvdGF0aW9uLnNldCgwLjY1LCAwLCAtMC40Mik7XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIEZ1bGwtZW5lcmd5IHNwcmludCBjeWNsZVxuICAgICAgY29uc3Qgc3RyaWRlRnJlcSA9IDguOCArIChvcHRzLnNwZWVkIC0gMTcuNSkgKiAwLjI0O1xuICAgICAgdGhpcy5ydW5QaGFzZSArPSBkdCAqIHN0cmlkZUZyZXE7XG4gICAgICBjb25zdCBzID0gTWF0aC5zaW4odGhpcy5ydW5QaGFzZSk7XG4gICAgICBjb25zdCBjID0gTWF0aC5jb3ModGhpcy5ydW5QaGFzZSk7XG5cbiAgICAgIC8vIEZvb3RzdGVwIHRyaWdnZXIgb24gemVyby1jcm9zc2luZ3NcbiAgICAgIGlmICgodGhpcy5wcmV2U2luIDwgMCAmJiBzID49IDApIHx8ICh0aGlzLnByZXZTaW4gPiAwICYmIHMgPD0gMCkpIHtcbiAgICAgICAgZm9vdHN0ZXAgPSB0cnVlO1xuICAgICAgfVxuICAgICAgdGhpcy5wcmV2U2luID0gcztcblxuICAgICAgY29uc3QgYm91bmNlID0gTWF0aC5hYnMoYykgKiAwLjA5NTtcbiAgICAgIHRoaXMuaGlwcy5wb3NpdGlvbi55ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5oaXBzLnBvc2l0aW9uLnksIHRoaXMuYmFzZUhpcHNZICsgYm91bmNlLCBNYXRoLm1pbigxLCBkdCAqIDIwKSk7XG4gICAgICB0aGlzLmhpcHMucm90YXRpb24ueCA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuaGlwcy5yb3RhdGlvbi54LCAwLjA0LCBNYXRoLm1pbigxLCBkdCAqIDE2KSk7XG4gICAgICB0aGlzLmhpcHMucm90YXRpb24ueiA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKHRoaXMuaGlwcy5yb3RhdGlvbi56LCBiYW5rWiArIHN0dW1ibGVTaGFrZSwgTWF0aC5taW4oMSwgZHQgKiAxNSkpO1xuXG4gICAgICBjb25zdCBmb3J3YXJkTGVhbiA9IDAuMTYgKyAob3B0cy5zcGVlZCAtIDE3LjUpICogMC4wMDggKyB0aGlzLnN0dW1ibGVBbmltICogMC4zO1xuICAgICAgdGhpcy50b3Jzby5yb3RhdGlvbi5zZXQoZm9yd2FyZExlYW4sIHMgKiAwLjE2ICsgYmFua1ksIHN0dW1ibGVTaGFrZSAqIDAuNik7XG4gICAgICBpZiAodGhpcy5oZWFkKSB7XG4gICAgICAgIHRoaXMuaGVhZC5yb3RhdGlvbi5zZXQoLWZvcndhcmRMZWFuICogMC41NSwgLXMgKiAwLjA4LCAwKTtcbiAgICAgIH1cblxuICAgICAgLy8gTGVncyAmIGFybXMgb3Bwb3NpdGUgc3dpbmdcbiAgICAgIHRoaXMubGVnTC5yb3RhdGlvbi5zZXQocyAqIDAuOTUsIDAsIDApO1xuICAgICAgdGhpcy5sZWdSLnJvdGF0aW9uLnNldCgtcyAqIDAuOTUsIDAsIDApO1xuICAgICAgdGhpcy5hcm1MLnJvdGF0aW9uLnNldCgtcyAqIDAuODUgLSB0aGlzLmNvaW5QdWxzZSAqIDAuMzUsIDAsIDAuMTQpO1xuICAgICAgdGhpcy5hcm1SLnJvdGF0aW9uLnNldChzICogMC44NSAtIHRoaXMuY29pblB1bHNlICogMC4zNSwgMCwgLTAuMTQpO1xuICAgIH1cblxuICAgIC8vIEZsb3dpbmcgc2NhcmYgcGh5c2ljc1xuICAgIGlmICh0aGlzLnNjYXJmKSB7XG4gICAgICBjb25zdCBmbHV0dGVyID0gTWF0aC5zaW4odGltZSAqIDE2KSAqIDAuMjI7XG4gICAgICB0aGlzLnNjYXJmLnJvdGF0aW9uLnggPSAwLjU1ICsgTWF0aC5taW4oMC40LCBvcHRzLnNwZWVkICogMC4wMTIpICsgZmx1dHRlcjtcbiAgICAgIHRoaXMuc2NhcmYucm90YXRpb24ueSA9IE1hdGguY29zKHRpbWUgKiAxMSkgKiAwLjI2IC0gYmFua1ogKiAxLjQ7XG4gICAgfVxuXG4gICAgLy8gQ29pbiBwaWNrdXAgY2VsZWJyYXRvcnkgc2NhbGUgcG9wXG4gICAgaWYgKHRoaXMubW9kZWxSb290ICYmIHRoaXMuY29pblB1bHNlID4gMC4wMSkge1xuICAgICAgY29uc3QgcG9wID0gMS4wICsgTWF0aC5zaW4odGhpcy5jb2luUHVsc2UgKiBNYXRoLlBJKSAqIDAuMDQ1O1xuICAgICAgdGhpcy5tb2RlbFJvb3Quc2NhbGUueSA9IHRoaXMubW9kZWxSb290LnNjYWxlLnggKiBwb3A7XG4gICAgfSBlbHNlIGlmICh0aGlzLm1vZGVsUm9vdCkge1xuICAgICAgdGhpcy5tb2RlbFJvb3Quc2NhbGUueSA9IHRoaXMubW9kZWxSb290LnNjYWxlLng7XG4gICAgfVxuXG4gICAgcmV0dXJuIGZvb3RzdGVwO1xuICB9XG59XG5cbmV4cG9ydCBjbGFzcyBHdWFyZGlhbkNvbnRyb2xsZXIge1xuICBwdWJsaWMgcmVhZG9ubHkgZ3JvdXAgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgcHJpdmF0ZSBib2R5OiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGhlYWQ6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgYXJtTDogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBhcm1SOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIGxlZ0w6IFRIUkVFLk9iamVjdDNEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgbGVnUjogVEhSRUUuT2JqZWN0M0QgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBzdHJpZGVQaGFzZSA9IDA7XG4gIHByaXZhdGUgcHJldlNpbiA9IDA7XG5cbiAgcHVibGljIGFzeW5jIGxvYWQobG9hZGVyOiBHTFRGTG9hZGVyLCBhc3NldHM6IENoYXJhY3RlckFzc2V0cyk6IFByb21pc2U8dm9pZD4ge1xuICAgIGNvbnN0IGdsdGYgPSBhd2FpdCBsb2FkZXIubG9hZEFzeW5jKCdhc3NldHMvbW9kZWxzL2d1YXJkaWFuLmdsYicpO1xuICAgIGNvbnN0IHNjZW5lID0gZ2x0Zi5zY2VuZTtcbiAgICBzY2VuZS50cmF2ZXJzZSgob2JqKSA9PiB7XG4gICAgICBpZiAoKG9iaiBhcyBUSFJFRS5NZXNoKS5pc01lc2gpIHtcbiAgICAgICAgY29uc3QgbWVzaCA9IG9iaiBhcyBUSFJFRS5NZXNoO1xuICAgICAgICBtZXNoLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICBtZXNoLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgICAgICBjb25zdCBtYXQgPSBtZXNoLm1hdGVyaWFsIGFzIFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICAgICAgICBpZiAobWF0ICYmIG1hdC5uYW1lID09PSAnR3VhcmRpYW5TdG9uZScpIHtcbiAgICAgICAgICBtYXQubWFwID0gYXNzZXRzLnN0b25lTWFwO1xuICAgICAgICAgIG1hdC5ub3JtYWxNYXAgPSBhc3NldHMuc3RvbmVOb3JtYWw7XG4gICAgICAgICAgbWF0LmNvbG9yLnNldEhleCgweGQ2ZGVkMCk7XG4gICAgICAgICAgbWF0LnJvdWdobmVzcyA9IDAuODg7XG4gICAgICAgICAgbWF0Lm1ldGFsbmVzcyA9IDAuMDQ7XG4gICAgICAgICAgbWF0Lm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH0pO1xuXG4gICAgY29uc3QgYm94ID0gbmV3IFRIUkVFLkJveDMoKS5zZXRGcm9tT2JqZWN0KHNjZW5lKTtcbiAgICBjb25zdCBzaXplID0gbmV3IFRIUkVFLlZlY3RvcjMoKTtcbiAgICBib3guZ2V0U2l6ZShzaXplKTtcbiAgICBjb25zdCB0YXJnZXRIZWlnaHQgPSAyLjk1O1xuICAgIGlmIChzaXplLnkgPiAwLjAxKSB7XG4gICAgICBzY2VuZS5zY2FsZS5zZXRTY2FsYXIodGFyZ2V0SGVpZ2h0IC8gc2l6ZS55KTtcbiAgICB9XG4gICAgc2NlbmUudXBkYXRlTWF0cml4V29ybGQodHJ1ZSk7XG4gICAgY29uc3QgYm94MiA9IG5ldyBUSFJFRS5Cb3gzKCkuc2V0RnJvbU9iamVjdChzY2VuZSk7XG4gICAgc2NlbmUucG9zaXRpb24ueSAtPSBib3gyLm1pbi55O1xuXG4gICAgdGhpcy5ncm91cC5hZGQoc2NlbmUpO1xuICAgIHRoaXMuYm9keSA9IHNjZW5lLmdldE9iamVjdEJ5TmFtZSgnR3VhcmRpYW5Cb2R5JykgPz8gbnVsbDtcbiAgICB0aGlzLmhlYWQgPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ0d1YXJkaWFuSGVhZCcpID8/IG51bGw7XG4gICAgdGhpcy5hcm1MID0gc2NlbmUuZ2V0T2JqZWN0QnlOYW1lKCdBcm1MJykgPz8gbnVsbDtcbiAgICB0aGlzLmFybVIgPSBzY2VuZS5nZXRPYmplY3RCeU5hbWUoJ0FybVInKSA/PyBudWxsO1xuICAgIHRoaXMubGVnTCA9IHNjZW5lLmdldE9iamVjdEJ5TmFtZSgnTGVnTCcpID8/IG51bGw7XG4gICAgdGhpcy5sZWdSID0gc2NlbmUuZ2V0T2JqZWN0QnlOYW1lKCdMZWdSJykgPz8gbnVsbDtcbiAgfVxuXG4gIC8qKlxuICAgKiBSZXR1cm5zIHRydWUgb24gaGVhdnkgZ3VhcmRpYW4gc3RvbXAgYmVhdC5cbiAgICovXG4gIHB1YmxpYyB1cGRhdGUoXG4gICAgZHQ6IG51bWJlcixcbiAgICB0aW1lOiBudW1iZXIsXG4gICAgb3B0czoge1xuICAgICAgbW9kZTogJ3RpdGxlJyB8ICdwbGF5aW5nJyB8ICdwYXVzZWQnIHwgJ2dhbWVvdmVyJztcbiAgICAgIHRhcmdldFg6IG51bWJlcjtcbiAgICAgIGRpc3RhbmNlQmVoaW5kOiBudW1iZXI7XG4gICAgICBzcGVlZDogbnVtYmVyO1xuICAgIH1cbiAgKTogYm9vbGVhbiB7XG4gICAgaWYgKG9wdHMubW9kZSA9PT0gJ3BhdXNlZCcpIHJldHVybiBmYWxzZTtcbiAgICBsZXQgc3RvbXAgPSBmYWxzZTtcblxuICAgIC8vIFNtb290aGx5IHRyYWNrIHBsYXllciBYIGFuZCBsb29taW5nIFogZGlzdGFuY2VcbiAgICB0aGlzLmdyb3VwLnBvc2l0aW9uLnggPSBUSFJFRS5NYXRoVXRpbHMubGVycCh0aGlzLmdyb3VwLnBvc2l0aW9uLngsIG9wdHMudGFyZ2V0WCAqIDAuNzIsIE1hdGgubWluKDEsIGR0ICogNC41KSk7XG4gICAgdGhpcy5ncm91cC5wb3NpdGlvbi56ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAodGhpcy5ncm91cC5wb3NpdGlvbi56LCBvcHRzLmRpc3RhbmNlQmVoaW5kLCBNYXRoLm1pbigxLCBkdCAqIDUuMCkpO1xuXG4gICAgaWYgKCF0aGlzLmJvZHkgfHwgIXRoaXMuYXJtTCB8fCAhdGhpcy5hcm1SIHx8ICF0aGlzLmxlZ0wgfHwgIXRoaXMubGVnUikgcmV0dXJuIGZhbHNlO1xuXG4gICAgaWYgKG9wdHMubW9kZSA9PT0gJ3RpdGxlJykge1xuICAgICAgY29uc3QgYnJlYXRoID0gTWF0aC5zaW4odGltZSAqIDEuOSk7XG4gICAgICB0aGlzLmJvZHkucG9zaXRpb24ueSA9IDIuMCArIGJyZWF0aCAqIDAuMDg7XG4gICAgICB0aGlzLmJvZHkucm90YXRpb24uc2V0KDAuMDgsIE1hdGguc2luKHRpbWUgKiAwLjYpICogMC4wOCwgMCk7XG4gICAgICBpZiAodGhpcy5oZWFkKSB0aGlzLmhlYWQucm90YXRpb24uc2V0KDAuMDUsIE1hdGguc2luKHRpbWUgKiAwLjcpICogMC4xNCwgMCk7XG4gICAgICB0aGlzLmFybUwucm90YXRpb24uc2V0KC0wLjIgKyBicmVhdGggKiAwLjA4LCAwLCAwLjE4KTtcbiAgICAgIHRoaXMuYXJtUi5yb3RhdGlvbi5zZXQoLTAuMiAtIGJyZWF0aCAqIDAuMDgsIDAsIC0wLjE4KTtcbiAgICAgIHRoaXMubGVnTC5yb3RhdGlvbi5zZXQoMCwgMCwgMCk7XG4gICAgICB0aGlzLmxlZ1Iucm90YXRpb24uc2V0KDAsIDAsIDApO1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIGlmIChvcHRzLm1vZGUgPT09ICdnYW1lb3ZlcicpIHtcbiAgICAgIC8vIExvb21pbmcgdHJpdW1waGFudCBzbGFtIHBvc2VcbiAgICAgIHRoaXMuYm9keS5wb3NpdGlvbi55ID0gMi4wNSArIE1hdGguc2luKHRpbWUgKiAzLjUpICogMC4wNjtcbiAgICAgIHRoaXMuYm9keS5yb3RhdGlvbi5zZXQoMC4yOCwgMCwgMCk7XG4gICAgICB0aGlzLmFybUwucm90YXRpb24uc2V0KC0xLjM1ICsgTWF0aC5zaW4odGltZSAqIDQpICogMC4xNSwgMCwgMC4zNSk7XG4gICAgICB0aGlzLmFybVIucm90YXRpb24uc2V0KC0xLjM1IC0gTWF0aC5zaW4odGltZSAqIDQpICogMC4xNSwgMCwgLTAuMzUpO1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cblxuICAgIC8vIEhlYXZ5IHB1cnN1aXQgc3RyaWRlXG4gICAgY29uc3QgZnJlcSA9IDUuNCArIChvcHRzLnNwZWVkIC0gMTcuNSkgKiAwLjEyO1xuICAgIHRoaXMuc3RyaWRlUGhhc2UgKz0gZHQgKiBmcmVxO1xuICAgIGNvbnN0IHMgPSBNYXRoLnNpbih0aGlzLnN0cmlkZVBoYXNlKTtcbiAgICBjb25zdCBjID0gTWF0aC5jb3ModGhpcy5zdHJpZGVQaGFzZSk7XG5cbiAgICBpZiAoKHRoaXMucHJldlNpbiA8IDAgJiYgcyA+PSAwKSB8fCAodGhpcy5wcmV2U2luID4gMCAmJiBzIDw9IDApKSB7XG4gICAgICBzdG9tcCA9IHRydWU7XG4gICAgfVxuICAgIHRoaXMucHJldlNpbiA9IHM7XG5cbiAgICB0aGlzLmJvZHkucG9zaXRpb24ueSA9IDIuMCArIE1hdGguYWJzKGMpICogMC4yMjtcbiAgICB0aGlzLmJvZHkucm90YXRpb24uc2V0KDAuMjAsIHMgKiAwLjE0LCAtcyAqIDAuMDcpO1xuICAgIGlmICh0aGlzLmhlYWQpIHRoaXMuaGVhZC5yb3RhdGlvbi5zZXQoLTAuMTIsIC1zICogMC4xLCAwKTtcbiAgICB0aGlzLmxlZ0wucm90YXRpb24uc2V0KHMgKiAwLjcyLCAwLCAwKTtcbiAgICB0aGlzLmxlZ1Iucm90YXRpb24uc2V0KC1zICogMC43MiwgMCwgMCk7XG4gICAgdGhpcy5hcm1MLnJvdGF0aW9uLnNldCgtcyAqIDAuODUgLSAwLjM1LCAwLCAwLjIyKTtcbiAgICB0aGlzLmFybVIucm90YXRpb24uc2V0KHMgKiAwLjg1IC0gMC4zNSwgMCwgLTAuMjIpO1xuXG4gICAgcmV0dXJuIHN0b21wO1xuICB9XG59XG4iLCAiZXhwb3J0IHR5cGUgSW5wdXRBY3Rpb24gPSAnbGVmdCcgfCAncmlnaHQnIHwgJ2p1bXAnIHwgJ3NsaWRlJyB8ICdwYXVzZSc7XG5cbmludGVyZmFjZSBCdWZmZXJlZEFjdGlvbiB7XG4gIGFjdGlvbjogRXhjbHVkZTxJbnB1dEFjdGlvbiwgJ3BhdXNlJz47XG4gIGV4cGlyZXNBdDogbnVtYmVyO1xufVxuXG5jb25zdCBCVUZGRVJfV0lORE9XX01TID0gMTgwO1xuY29uc3QgU1dJUEVfVEhSRVNIT0xEX1BYID0gMjg7XG5cbmV4cG9ydCBjbGFzcyBJbnB1dE1hbmFnZXIge1xuICBwcml2YXRlIG9uQWN0aW9uOiAoYWN0aW9uOiBJbnB1dEFjdGlvbikgPT4gdm9pZDtcbiAgcHJpdmF0ZSBvbkZpcnN0R2VzdHVyZTogKCkgPT4gdm9pZDtcbiAgcHJpdmF0ZSBidWZmZXI6IEJ1ZmZlcmVkQWN0aW9uIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgdG91Y2hTdGFydFggPSAwO1xuICBwcml2YXRlIHRvdWNoU3RhcnRZID0gMDtcbiAgcHJpdmF0ZSB0b3VjaFRyYWNraW5nID0gZmFsc2U7XG4gIHByaXZhdGUgcHJldlBhZEF4ZXMgPSB7IHg6IDAsIHk6IDAgfTtcbiAgcHJpdmF0ZSBwcmV2UGFkQnV0dG9ucyA9IG5ldyBTZXQ8bnVtYmVyPigpO1xuICBwcml2YXRlIGtleWRvd25IYW5kbGVyOiAoZTogS2V5Ym9hcmRFdmVudCkgPT4gdm9pZDtcbiAgcHJpdmF0ZSB0b3VjaFN0YXJ0SGFuZGxlcjogKGU6IFRvdWNoRXZlbnQpID0+IHZvaWQ7XG4gIHByaXZhdGUgdG91Y2hNb3ZlSGFuZGxlcjogKGU6IFRvdWNoRXZlbnQpID0+IHZvaWQ7XG4gIHByaXZhdGUgdG91Y2hFbmRIYW5kbGVyOiAoKSA9PiB2b2lkO1xuICBwcml2YXRlIHBvaW50ZXJEb3duSGFuZGxlcjogKCkgPT4gdm9pZDtcblxuICBjb25zdHJ1Y3RvcihcbiAgICB0YXJnZXQ6IEhUTUxFbGVtZW50LFxuICAgIG9uQWN0aW9uOiAoYWN0aW9uOiBJbnB1dEFjdGlvbikgPT4gdm9pZCxcbiAgICBvbkZpcnN0R2VzdHVyZTogKCkgPT4gdm9pZFxuICApIHtcbiAgICB0aGlzLm9uQWN0aW9uID0gb25BY3Rpb247XG4gICAgdGhpcy5vbkZpcnN0R2VzdHVyZSA9IG9uRmlyc3RHZXN0dXJlO1xuXG4gICAgdGhpcy5rZXlkb3duSGFuZGxlciA9IChlOiBLZXlib2FyZEV2ZW50KSA9PiB7XG4gICAgICB0aGlzLm9uRmlyc3RHZXN0dXJlKCk7XG4gICAgICBpZiAoZS5yZXBlYXQpIHJldHVybjtcbiAgICAgIHN3aXRjaCAoZS5jb2RlKSB7XG4gICAgICAgIGNhc2UgJ0Fycm93TGVmdCc6XG4gICAgICAgIGNhc2UgJ0tleUEnOlxuICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICB0aGlzLmRpc3BhdGNoKCdsZWZ0Jyk7XG4gICAgICAgICAgYnJlYWs7XG4gICAgICAgIGNhc2UgJ0Fycm93UmlnaHQnOlxuICAgICAgICBjYXNlICdLZXlEJzpcbiAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgdGhpcy5kaXNwYXRjaCgncmlnaHQnKTtcbiAgICAgICAgICBicmVhaztcbiAgICAgICAgY2FzZSAnQXJyb3dVcCc6XG4gICAgICAgIGNhc2UgJ1NwYWNlJzpcbiAgICAgICAgY2FzZSAnS2V5Vyc6XG4gICAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgIHRoaXMuZGlzcGF0Y2goJ2p1bXAnKTtcbiAgICAgICAgICBicmVhaztcbiAgICAgICAgY2FzZSAnQXJyb3dEb3duJzpcbiAgICAgICAgY2FzZSAnS2V5Uyc6XG4gICAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgICAgIHRoaXMuZGlzcGF0Y2goJ3NsaWRlJyk7XG4gICAgICAgICAgYnJlYWs7XG4gICAgICAgIGNhc2UgJ0VzY2FwZSc6XG4gICAgICAgIGNhc2UgJ0tleVAnOlxuICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICB0aGlzLm9uQWN0aW9uKCdwYXVzZScpO1xuICAgICAgICAgIGJyZWFrO1xuICAgICAgfVxuICAgIH07XG5cbiAgICB0aGlzLnRvdWNoU3RhcnRIYW5kbGVyID0gKGU6IFRvdWNoRXZlbnQpID0+IHtcbiAgICAgIHRoaXMub25GaXJzdEdlc3R1cmUoKTtcbiAgICAgIGlmIChlLnRvdWNoZXMubGVuZ3RoICE9PSAxKSByZXR1cm47XG4gICAgICBjb25zdCB0ID0gZS50b3VjaGVzWzBdO1xuICAgICAgdGhpcy50b3VjaFN0YXJ0WCA9IHQuY2xpZW50WDtcbiAgICAgIHRoaXMudG91Y2hTdGFydFkgPSB0LmNsaWVudFk7XG4gICAgICB0aGlzLnRvdWNoVHJhY2tpbmcgPSB0cnVlO1xuICAgIH07XG5cbiAgICB0aGlzLnRvdWNoTW92ZUhhbmRsZXIgPSAoZTogVG91Y2hFdmVudCkgPT4ge1xuICAgICAgaWYgKCF0aGlzLnRvdWNoVHJhY2tpbmcgfHwgZS50b3VjaGVzLmxlbmd0aCAhPT0gMSkgcmV0dXJuO1xuICAgICAgY29uc3QgdCA9IGUudG91Y2hlc1swXTtcbiAgICAgIGNvbnN0IGR4ID0gdC5jbGllbnRYIC0gdGhpcy50b3VjaFN0YXJ0WDtcbiAgICAgIGNvbnN0IGR5ID0gdC5jbGllbnRZIC0gdGhpcy50b3VjaFN0YXJ0WTtcbiAgICAgIGNvbnN0IGF4ID0gTWF0aC5hYnMoZHgpO1xuICAgICAgY29uc3QgYXkgPSBNYXRoLmFicyhkeSk7XG4gICAgICBpZiAoYXggPCBTV0lQRV9USFJFU0hPTERfUFggJiYgYXkgPCBTV0lQRV9USFJFU0hPTERfUFgpIHJldHVybjtcblxuICAgICAgdGhpcy50b3VjaFRyYWNraW5nID0gZmFsc2U7XG4gICAgICBpZiAoYXggPiBheSkge1xuICAgICAgICB0aGlzLmRpc3BhdGNoKGR4IDwgMCA/ICdsZWZ0JyA6ICdyaWdodCcpO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgdGhpcy5kaXNwYXRjaChkeSA8IDAgPyAnanVtcCcgOiAnc2xpZGUnKTtcbiAgICAgIH1cbiAgICB9O1xuXG4gICAgdGhpcy50b3VjaEVuZEhhbmRsZXIgPSAoKSA9PiB7XG4gICAgICB0aGlzLnRvdWNoVHJhY2tpbmcgPSBmYWxzZTtcbiAgICB9O1xuXG4gICAgdGhpcy5wb2ludGVyRG93bkhhbmRsZXIgPSAoKSA9PiB7XG4gICAgICB0aGlzLm9uRmlyc3RHZXN0dXJlKCk7XG4gICAgfTtcblxuICAgIHdpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgdGhpcy5rZXlkb3duSGFuZGxlcik7XG4gICAgdGFyZ2V0LmFkZEV2ZW50TGlzdGVuZXIoJ3RvdWNoc3RhcnQnLCB0aGlzLnRvdWNoU3RhcnRIYW5kbGVyLCB7IHBhc3NpdmU6IHRydWUgfSk7XG4gICAgdGFyZ2V0LmFkZEV2ZW50TGlzdGVuZXIoJ3RvdWNobW92ZScsIHRoaXMudG91Y2hNb3ZlSGFuZGxlciwgeyBwYXNzaXZlOiB0cnVlIH0pO1xuICAgIHRhcmdldC5hZGRFdmVudExpc3RlbmVyKCd0b3VjaGVuZCcsIHRoaXMudG91Y2hFbmRIYW5kbGVyLCB7IHBhc3NpdmU6IHRydWUgfSk7XG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgdGhpcy5wb2ludGVyRG93bkhhbmRsZXIsIHsgcGFzc2l2ZTogdHJ1ZSB9KTtcbiAgfVxuXG4gIHByaXZhdGUgZGlzcGF0Y2goYWN0aW9uOiBFeGNsdWRlPElucHV0QWN0aW9uLCAncGF1c2UnPik6IHZvaWQge1xuICAgIHRoaXMuYnVmZmVyID0ge1xuICAgICAgYWN0aW9uLFxuICAgICAgZXhwaXJlc0F0OiBwZXJmb3JtYW5jZS5ub3coKSArIEJVRkZFUl9XSU5ET1dfTVMsXG4gICAgfTtcbiAgICB0aGlzLm9uQWN0aW9uKGFjdGlvbik7XG4gIH1cblxuICBwdWJsaWMgY29uc3VtZUJ1ZmZlcmVkKGFsbG93ZWQ6IChhOiBFeGNsdWRlPElucHV0QWN0aW9uLCAncGF1c2UnPikgPT4gYm9vbGVhbik6IEV4Y2x1ZGU8SW5wdXRBY3Rpb24sICdwYXVzZSc+IHwgbnVsbCB7XG4gICAgaWYgKCF0aGlzLmJ1ZmZlcikgcmV0dXJuIG51bGw7XG4gICAgaWYgKHBlcmZvcm1hbmNlLm5vdygpID4gdGhpcy5idWZmZXIuZXhwaXJlc0F0KSB7XG4gICAgICB0aGlzLmJ1ZmZlciA9IG51bGw7XG4gICAgICByZXR1cm4gbnVsbDtcbiAgICB9XG4gICAgaWYgKGFsbG93ZWQodGhpcy5idWZmZXIuYWN0aW9uKSkge1xuICAgICAgY29uc3QgYWN0ID0gdGhpcy5idWZmZXIuYWN0aW9uO1xuICAgICAgdGhpcy5idWZmZXIgPSBudWxsO1xuICAgICAgcmV0dXJuIGFjdDtcbiAgICB9XG4gICAgcmV0dXJuIG51bGw7XG4gIH1cblxuICBwdWJsaWMgY2xlYXJCdWZmZXIoKTogdm9pZCB7XG4gICAgdGhpcy5idWZmZXIgPSBudWxsO1xuICB9XG5cbiAgcHVibGljIHBvbGxHYW1lcGFkKCk6IHZvaWQge1xuICAgIGlmICh0eXBlb2YgbmF2aWdhdG9yID09PSAndW5kZWZpbmVkJyB8fCAhbmF2aWdhdG9yLmdldEdhbWVwYWRzKSByZXR1cm47XG4gICAgY29uc3QgcGFkcyA9IG5hdmlnYXRvci5nZXRHYW1lcGFkcygpO1xuICAgIGZvciAoY29uc3QgcGFkIG9mIHBhZHMpIHtcbiAgICAgIGlmICghcGFkKSBjb250aW51ZTtcbiAgICAgIGNvbnN0IGF4ID0gcGFkLmF4ZXNbMF0gPz8gMDtcbiAgICAgIGNvbnN0IGF5ID0gcGFkLmF4ZXNbMV0gPz8gMDtcbiAgICAgIGNvbnN0IGRlYWQgPSAwLjU7XG4gICAgICBpZiAoYXggPCAtZGVhZCAmJiB0aGlzLnByZXZQYWRBeGVzLnggPj0gLWRlYWQpIHRoaXMuZGlzcGF0Y2goJ2xlZnQnKTtcbiAgICAgIGlmIChheCA+IGRlYWQgJiYgdGhpcy5wcmV2UGFkQXhlcy54IDw9IGRlYWQpIHRoaXMuZGlzcGF0Y2goJ3JpZ2h0Jyk7XG4gICAgICBpZiAoYXkgPCAtZGVhZCAmJiB0aGlzLnByZXZQYWRBeGVzLnkgPj0gLWRlYWQpIHRoaXMuZGlzcGF0Y2goJ2p1bXAnKTtcbiAgICAgIGlmIChheSA+IGRlYWQgJiYgdGhpcy5wcmV2UGFkQXhlcy55IDw9IGRlYWQpIHRoaXMuZGlzcGF0Y2goJ3NsaWRlJyk7XG4gICAgICB0aGlzLnByZXZQYWRBeGVzLnggPSBheDtcbiAgICAgIHRoaXMucHJldlBhZEF4ZXMueSA9IGF5O1xuXG4gICAgICBjb25zdCBidG5BY3Rpb246IFtudW1iZXIsIElucHV0QWN0aW9uXVtdID0gW1xuICAgICAgICBbMCwgJ2p1bXAnXSwgIC8vIEEgLyBDcm9zc1xuICAgICAgICBbMSwgJ3NsaWRlJ10sIC8vIEIgLyBDaXJjbGVcbiAgICAgICAgWzEyLCAnanVtcCddLCAvLyBELXBhZCBVcFxuICAgICAgICBbMTMsICdzbGlkZSddLC8vIEQtcGFkIERvd25cbiAgICAgICAgWzE0LCAnbGVmdCddLCAvLyBELXBhZCBMZWZ0XG4gICAgICAgIFsxNSwgJ3JpZ2h0J10sLy8gRC1wYWQgUmlnaHRcbiAgICAgICAgWzksICdwYXVzZSddLCAvLyBTdGFydFxuICAgICAgXTtcbiAgICAgIGZvciAoY29uc3QgW2lkeCwgYWN0XSBvZiBidG5BY3Rpb24pIHtcbiAgICAgICAgY29uc3QgcHJlc3NlZCA9IEJvb2xlYW4ocGFkLmJ1dHRvbnNbaWR4XT8ucHJlc3NlZCk7XG4gICAgICAgIGNvbnN0IHdhc1ByZXNzZWQgPSB0aGlzLnByZXZQYWRCdXR0b25zLmhhcyhpZHgpO1xuICAgICAgICBpZiAocHJlc3NlZCAmJiAhd2FzUHJlc3NlZCkge1xuICAgICAgICAgIGlmIChhY3QgPT09ICdwYXVzZScpIHRoaXMub25BY3Rpb24oJ3BhdXNlJyk7XG4gICAgICAgICAgZWxzZSB0aGlzLmRpc3BhdGNoKGFjdCk7XG4gICAgICAgIH1cbiAgICAgICAgaWYgKHByZXNzZWQpIHRoaXMucHJldlBhZEJ1dHRvbnMuYWRkKGlkeCk7XG4gICAgICAgIGVsc2UgdGhpcy5wcmV2UGFkQnV0dG9ucy5kZWxldGUoaWR4KTtcbiAgICAgIH1cbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBkaXNwb3NlKHRhcmdldDogSFRNTEVsZW1lbnQpOiB2b2lkIHtcbiAgICB3aW5kb3cucmVtb3ZlRXZlbnRMaXN0ZW5lcigna2V5ZG93bicsIHRoaXMua2V5ZG93bkhhbmRsZXIpO1xuICAgIHRhcmdldC5yZW1vdmVFdmVudExpc3RlbmVyKCd0b3VjaHN0YXJ0JywgdGhpcy50b3VjaFN0YXJ0SGFuZGxlcik7XG4gICAgdGFyZ2V0LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3RvdWNobW92ZScsIHRoaXMudG91Y2hNb3ZlSGFuZGxlcik7XG4gICAgdGFyZ2V0LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3RvdWNoZW5kJywgdGhpcy50b3VjaEVuZEhhbmRsZXIpO1xuICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdwb2ludGVyZG93bicsIHRoaXMucG9pbnRlckRvd25IYW5kbGVyKTtcbiAgfVxufVxuIiwgImltcG9ydCAqIGFzIFRIUkVFIGZyb20gJ3RocmVlJztcbmltcG9ydCB7IEdMVEZMb2FkZXIgfSBmcm9tICd0aHJlZS9hZGRvbnMvbG9hZGVycy9HTFRGTG9hZGVyLmpzJztcbmltcG9ydCB7IExBTkVfV0lEVEgsIExhbmVJbmRleCwgT2JzdGFjbGVUeXBlLCBQb3dlclVwVHlwZSB9IGZyb20gJy4vdHlwZXMnO1xuaW1wb3J0IHsgV29ybGRUZXh0dXJlcyB9IGZyb20gJy4vd29ybGQnO1xuXG5leHBvcnQgaW50ZXJmYWNlIE9ic3RhY2xlRW50aXR5IHtcbiAgaWQ6IG51bWJlcjtcbiAgdHlwZTogT2JzdGFjbGVUeXBlO1xuICBsYW5lOiBMYW5lSW5kZXg7XG4gIG1lc2g6IFRIUkVFLkdyb3VwO1xuICB6OiBudW1iZXI7XG4gIGhhbGZXaWR0aDogbnVtYmVyO1xuICBoYWxmTGVuZ3RoOiBudW1iZXI7XG4gIG1pblk6IG51bWJlcjsgLy8gQm90dG9tIG9mIGhhemFyZCBoaXRib3hcbiAgbWF4WTogbnVtYmVyOyAvLyBUb3Agb2YgaGF6YXJkIGhpdGJveFxuICBpc0dhcDogYm9vbGVhbjtcbiAgcm9sbFNwZWVkOiBudW1iZXI7IC8vIEV4dHJhIFogc3BlZWQgZm9yIHJvbGxpbmcgYm91bGRlcnNcbiAgaGl0OiBib29sZWFuO1xuICBzbWFzaGVkOiBib29sZWFuO1xuICBzbWFzaFZlbDogVEhSRUUuVmVjdG9yMztcbiAgYW5pbU5vZGU/OiBUSFJFRS5PYmplY3QzRDtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBDb2luRW50aXR5IHtcbiAgbWVzaDogVEhSRUUuT2JqZWN0M0Q7XG4gIGxhbmU6IExhbmVJbmRleDtcbiAgeDogbnVtYmVyO1xuICB5OiBudW1iZXI7XG4gIHo6IG51bWJlcjtcbiAgY29sbGVjdGVkOiBib29sZWFuO1xuICBtYWduZXRpemVkOiBib29sZWFuO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIFBvd2VyVXBFbnRpdHkge1xuICB0eXBlOiBQb3dlclVwVHlwZTtcbiAgbWVzaDogVEhSRUUuR3JvdXA7XG4gIGxhbmU6IExhbmVJbmRleDtcbiAgeDogbnVtYmVyO1xuICB5OiBudW1iZXI7XG4gIHo6IG51bWJlcjtcbiAgY29sbGVjdGVkOiBib29sZWFuO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIENvbGxpc2lvblJlc3VsdCB7XG4gIHR5cGU6ICdub25lJyB8ICdmYXRhbCcgfCAnc3R1bWJsZScgfCAnZ2FwX2ZhbGwnIHwgJ3NoaWVsZF9zYXZlJyB8ICdib29zdF9zbWFzaCc7XG4gIG9ic3RhY2xlUG9zPzogVEhSRUUuVmVjdG9yMztcbn1cblxuY29uc3QgUE9XRVJVUF9DT0xPUlM6IFJlY29yZDxQb3dlclVwVHlwZSwgbnVtYmVyPiA9IHtcbiAgbWFnbmV0OiAweGZmYzgyYyxcbiAgc2hpZWxkOiAweDI2ZThmZixcbiAgYm9vc3Q6IDB4ZmY2ZTI0LFxuICBtdWx0aXBsaWVyOiAweDNiZjA3Yixcbn07XG5cbmNvbnN0IEFMTF9QT1dFUlVQUzogUG93ZXJVcFR5cGVbXSA9IFsnbWFnbmV0JywgJ3NoaWVsZCcsICdib29zdCcsICdtdWx0aXBsaWVyJ107XG5cbmV4cG9ydCBjbGFzcyBPYnN0YWNsZU1hbmFnZXIge1xuICBwdWJsaWMgcmVhZG9ubHkgZ3JvdXAgPSBuZXcgVEhSRUUuR3JvdXAoKTtcbiAgcHJpdmF0ZSBvYnN0YWNsZXM6IE9ic3RhY2xlRW50aXR5W10gPSBbXTtcbiAgcHJpdmF0ZSBjb2luczogQ29pbkVudGl0eVtdID0gW107XG4gIHByaXZhdGUgcG93ZXJVcHM6IFBvd2VyVXBFbnRpdHlbXSA9IFtdO1xuXG4gIHByaXZhdGUgY29pblRlbXBsYXRlOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIG5leHRJZCA9IDE7XG4gIHByaXZhdGUgc3Bhd25UaW1lclogPSAtMzQ7XG4gIHByaXZhdGUgd2F2ZXNTaW5jZVBvd2VyVXAgPSAwO1xuXG4gIC8vIE1hdGVyaWFsc1xuICBwcml2YXRlIHdvb2RNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIHN0b25lTWF0OiBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbDtcbiAgcHJpdmF0ZSBtb3NzUm9ja01hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgZm9saWFnZU1hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgZmlyZUNvcmVNYXQ6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsO1xuICBwcml2YXRlIGZpcmVPdXRlck1hdDogVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWw7XG4gIHByaXZhdGUgcnVuZVdhcm5NYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIGNoYXNtTWF0OiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbDtcbiAgcHJpdmF0ZSBmYWxsYmFja0NvaW5NYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuXG4gIGNvbnN0cnVjdG9yKHRleHR1cmVzOiBXb3JsZFRleHR1cmVzKSB7XG4gICAgdGhpcy53b29kTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogdGV4dHVyZXMud29vZFBsYW5rcyxcbiAgICAgIHJvdWdobmVzczogMC44NSxcbiAgICAgIGNvbG9yOiAweDhiNjIzZixcbiAgICB9KTtcbiAgICB0aGlzLnN0b25lTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogdGV4dHVyZXMudGVtcGxlU3RvbmUsXG4gICAgICBub3JtYWxNYXA6IHRleHR1cmVzLnRlbXBsZVN0b25lTm9ybWFsLFxuICAgICAgcm91Z2huZXNzOiAwLjgyLFxuICAgIH0pO1xuICAgIHRoaXMubW9zc1JvY2tNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgbWFwOiB0ZXh0dXJlcy5tb3NzUm9jayxcbiAgICAgIG5vcm1hbE1hcDogdGV4dHVyZXMubW9zc1JvY2tOb3JtYWwsXG4gICAgICByb3VnaG5lc3M6IDAuODgsXG4gICAgICBjb2xvcjogMHhiNmM0YjAsXG4gICAgfSk7XG4gICAgdGhpcy5mb2xpYWdlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogdGV4dHVyZXMuanVuZ2xlRm9saWFnZSxcbiAgICAgIHJvdWdobmVzczogMC43MixcbiAgICAgIGNvbG9yOiAweDdiZDg2YyxcbiAgICB9KTtcbiAgICB0aGlzLmZpcmVDb3JlTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHsgY29sb3I6IDB4ZmZmMDhhIH0pO1xuICAgIHRoaXMuZmlyZU91dGVyTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmNWExNCxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC44OCxcbiAgICB9KTtcbiAgICB0aGlzLnJ1bmVXYXJuTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmYTYyOSxcbiAgICAgIGVtaXNzaXZlOiAweGZmNmIwMCxcbiAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAxLjgsXG4gICAgICByb3VnaG5lc3M6IDAuMyxcbiAgICB9KTtcbiAgICB0aGlzLmNoYXNtTWF0ID0gbmV3IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsKHsgY29sb3I6IDB4MDkxMzE2IH0pO1xuICAgIHRoaXMuZmFsbGJhY2tDb2luTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIGNvbG9yOiAweGZmZDIzZixcbiAgICAgIGVtaXNzaXZlOiAweDcwNDgwMCxcbiAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAwLjQ1LFxuICAgICAgbWV0YWxuZXNzOiAwLjg1LFxuICAgICAgcm91Z2huZXNzOiAwLjIyLFxuICAgIH0pO1xuICB9XG5cbiAgcHVibGljIGFzeW5jIGxvYWRBc3NldHMobG9hZGVyOiBHTFRGTG9hZGVyKTogUHJvbWlzZTx2b2lkPiB7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IGdsdGYgPSBhd2FpdCBsb2FkZXIubG9hZEFzeW5jKCdhc3NldHMvbW9kZWxzL3JlbGljX2NvaW4uZ2xiJyk7XG4gICAgICBjb25zdCBjb2luID0gZ2x0Zi5zY2VuZTtcbiAgICAgIGNvaW4udHJhdmVyc2UoKG8pID0+IHtcbiAgICAgICAgaWYgKChvIGFzIFRIUkVFLk1lc2gpLmlzTWVzaCkge1xuICAgICAgICAgIG8uY2FzdFNoYWRvdyA9IGZhbHNlO1xuICAgICAgICB9XG4gICAgICB9KTtcbiAgICAgIHRoaXMuY29pblRlbXBsYXRlID0gY29pbjtcbiAgICB9IGNhdGNoIHtcbiAgICAgIHRoaXMuY29pblRlbXBsYXRlID0gbnVsbDtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgcmVzZXQoKTogdm9pZCB7XG4gICAgZm9yIChjb25zdCBvIG9mIHRoaXMub2JzdGFjbGVzKSB0aGlzLmdyb3VwLnJlbW92ZShvLm1lc2gpO1xuICAgIGZvciAoY29uc3QgYyBvZiB0aGlzLmNvaW5zKSB0aGlzLmdyb3VwLnJlbW92ZShjLm1lc2gpO1xuICAgIGZvciAoY29uc3QgcCBvZiB0aGlzLnBvd2VyVXBzKSB0aGlzLmdyb3VwLnJlbW92ZShwLm1lc2gpO1xuICAgIHRoaXMub2JzdGFjbGVzID0gW107XG4gICAgdGhpcy5jb2lucyA9IFtdO1xuICAgIHRoaXMucG93ZXJVcHMgPSBbXTtcbiAgICB0aGlzLnNwYXduVGltZXJaID0gLTM0O1xuICAgIHRoaXMud2F2ZXNTaW5jZVBvd2VyVXAgPSAwO1xuXG4gICAgLy8gU2VlZCB3ZWxjb21pbmcgb3BlbmluZyBjb2luIGxpbmUgYW5kIGZpcnN0IGZhaXIgd2F2ZXNcbiAgICB0aGlzLnNwYXduQ29pbkxpbmUoMCwgLTE0LCA1LCAyLjIsIDAuODUpO1xuICAgIHRoaXMuc3Bhd25UaW1lclogPSAtMzY7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCA0OyBpKyspIHtcbiAgICAgIHRoaXMuc3Bhd25OZXh0V2F2ZSgwLCAxNy41KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGxhbmVYKGxhbmU6IExhbmVJbmRleCk6IG51bWJlciB7XG4gICAgcmV0dXJuIGxhbmUgKiBMQU5FX1dJRFRIO1xuICB9XG5cbiAgcHJpdmF0ZSBjcmVhdGVPYnN0YWNsZU1lc2godHlwZTogT2JzdGFjbGVUeXBlKToge1xuICAgIG1lc2g6IFRIUkVFLkdyb3VwO1xuICAgIGhhbGZXaWR0aDogbnVtYmVyO1xuICAgIGhhbGZMZW5ndGg6IG51bWJlcjtcbiAgICBtaW5ZOiBudW1iZXI7XG4gICAgbWF4WTogbnVtYmVyO1xuICAgIGlzR2FwOiBib29sZWFuO1xuICAgIHJvbGxTcGVlZDogbnVtYmVyO1xuICAgIGFuaW1Ob2RlPzogVEhSRUUuT2JqZWN0M0Q7XG4gIH0ge1xuICAgIGNvbnN0IGcgPSBuZXcgVEhSRUUuR3JvdXAoKTtcblxuICAgIHN3aXRjaCAodHlwZSkge1xuICAgICAgY2FzZSAnZmFsbGVuX3RyZWUnOiB7XG4gICAgICAgIC8vIEhvcml6b250YWwgbW9zc3kgbG9nIHRvIGp1bXAgb3ZlclxuICAgICAgICBjb25zdCBsb2cgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQ3lsaW5kZXJHZW9tZXRyeSgwLjQ2LCAwLjUyLCBMQU5FX1dJRFRIICogMC45NCwgMTIpLCB0aGlzLndvb2RNYXQpO1xuICAgICAgICBsb2cucm90YXRpb24ueiA9IE1hdGguUEkgLyAyO1xuICAgICAgICBsb2cucG9zaXRpb24ueSA9IDAuNDg7XG4gICAgICAgIGxvZy5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgbG9nLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgICAgICBnLmFkZChsb2cpO1xuXG4gICAgICAgIC8vIE1vc3MgdHVmdHNcbiAgICAgICAgZm9yIChjb25zdCBveCBvZiBbLTAuNiwgMC41NV0pIHtcbiAgICAgICAgICBjb25zdCBtb3NzID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkRvZGVjYWhlZHJvbkdlb21ldHJ5KDAuMjgsIDApLCB0aGlzLmZvbGlhZ2VNYXQpO1xuICAgICAgICAgIG1vc3MucG9zaXRpb24uc2V0KG94LCAwLjg2LCAwLjEpO1xuICAgICAgICAgIGcuYWRkKG1vc3MpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybiB7XG4gICAgICAgICAgbWVzaDogZyxcbiAgICAgICAgICBoYWxmV2lkdGg6IDEuMDUsXG4gICAgICAgICAgaGFsZkxlbmd0aDogMC40OCxcbiAgICAgICAgICBtaW5ZOiAwLFxuICAgICAgICAgIG1heFk6IDAuOTYsXG4gICAgICAgICAgaXNHYXA6IGZhbHNlLFxuICAgICAgICAgIHJvbGxTcGVlZDogMCxcbiAgICAgICAgfTtcbiAgICAgIH1cblxuICAgICAgY2FzZSAnc3RvbmVfYmxvY2snOiB7XG4gICAgICAgIC8vIFRhbGwgY2FydmVkIGFuY2llbnQgbW9ub2xpdGggKG11c3Qgc3dpdGNoIGxhbmUpXG4gICAgICAgIGNvbnN0IGJhc2UgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQm94R2VvbWV0cnkoMi4xNSwgMi40NSwgMS41NSksIHRoaXMuc3RvbmVNYXQpO1xuICAgICAgICBiYXNlLnBvc2l0aW9uLnkgPSAxLjIyNTtcbiAgICAgICAgYmFzZS5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgYmFzZS5yZWNlaXZlU2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgZy5hZGQoYmFzZSk7XG5cbiAgICAgICAgY29uc3QgY2FwID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkJveEdlb21ldHJ5KDIuMzUsIDAuMzQsIDEuNzIpLCB0aGlzLm1vc3NSb2NrTWF0KTtcbiAgICAgICAgY2FwLnBvc2l0aW9uLnkgPSAyLjU1O1xuICAgICAgICBjYXAuY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgICAgIGcuYWRkKGNhcCk7XG5cbiAgICAgICAgY29uc3QgcnVuZSA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgwLjk1LCAwLjk1LCAxLjYyKSwgdGhpcy5ydW5lV2Fybk1hdCk7XG4gICAgICAgIHJ1bmUucG9zaXRpb24ueSA9IDEuMzU7XG4gICAgICAgIHJ1bmUucm90YXRpb24ueiA9IE1hdGguUEkgLyA0O1xuICAgICAgICBnLmFkZChydW5lKTtcblxuICAgICAgICByZXR1cm4ge1xuICAgICAgICAgIG1lc2g6IGcsXG4gICAgICAgICAgaGFsZldpZHRoOiAxLjAyLFxuICAgICAgICAgIGhhbGZMZW5ndGg6IDAuNzIsXG4gICAgICAgICAgbWluWTogMCxcbiAgICAgICAgICBtYXhZOiAyLjc1LFxuICAgICAgICAgIGlzR2FwOiBmYWxzZSxcbiAgICAgICAgICByb2xsU3BlZWQ6IDAsXG4gICAgICAgIH07XG4gICAgICB9XG5cbiAgICAgIGNhc2UgJ2ZpcmVfdHJhcCc6IHtcbiAgICAgICAgLy8gVGVtcGxlIHN0b25lIGJyYXppZXIgd2l0aCBhbmltYXRlZCBsZWFwaW5nIGZsYW1lIGpldCAoanVtcCBvdmVyIG9yIGRvZGdlKVxuICAgICAgICBjb25zdCBiYXNpbiA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgyLjAsIDAuNDIsIDEuMSksIHRoaXMubW9zc1JvY2tNYXQpO1xuICAgICAgICBiYXNpbi5wb3NpdGlvbi55ID0gMC4yMTtcbiAgICAgICAgYmFzaW4uY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgICAgIGcuYWRkKGJhc2luKTtcblxuICAgICAgICBjb25zdCBmbGFtZUdyb3VwID0gbmV3IFRIUkVFLkdyb3VwKCk7XG4gICAgICAgIGZsYW1lR3JvdXAucG9zaXRpb24ueSA9IDAuNDI7XG4gICAgICAgIGZvciAoY29uc3QgZnggb2YgWy0wLjU1LCAwLCAwLjU1XSkge1xuICAgICAgICAgIGNvbnN0IG91dGVyID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkNvbmVHZW9tZXRyeSgwLjMyLCAwLjk1LCA4KSwgdGhpcy5maXJlT3V0ZXJNYXQpO1xuICAgICAgICAgIG91dGVyLnBvc2l0aW9uLnNldChmeCwgMC40NSwgMCk7XG4gICAgICAgICAgZmxhbWVHcm91cC5hZGQob3V0ZXIpO1xuICAgICAgICAgIGNvbnN0IGlubmVyID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkNvbmVHZW9tZXRyeSgwLjE2LCAwLjYyLCA2KSwgdGhpcy5maXJlQ29yZU1hdCk7XG4gICAgICAgICAgaW5uZXIucG9zaXRpb24uc2V0KGZ4LCAwLjMyLCAwKTtcbiAgICAgICAgICBmbGFtZUdyb3VwLmFkZChpbm5lcik7XG4gICAgICAgIH1cbiAgICAgICAgZy5hZGQoZmxhbWVHcm91cCk7XG5cbiAgICAgICAgcmV0dXJuIHtcbiAgICAgICAgICBtZXNoOiBnLFxuICAgICAgICAgIGhhbGZXaWR0aDogMC45NixcbiAgICAgICAgICBoYWxmTGVuZ3RoOiAwLjUyLFxuICAgICAgICAgIG1pblk6IDAsXG4gICAgICAgICAgbWF4WTogMS4wNSxcbiAgICAgICAgICBpc0dhcDogZmFsc2UsXG4gICAgICAgICAgcm9sbFNwZWVkOiAwLFxuICAgICAgICAgIGFuaW1Ob2RlOiBmbGFtZUdyb3VwLFxuICAgICAgICB9O1xuICAgICAgfVxuXG4gICAgICBjYXNlICdicm9rZW5fYnJpZGdlJzoge1xuICAgICAgICAvLyBEYXJrIGNoYXNtIHBpdCBvdmVybGF5IHdpdGggamFnZ2VkIGJyb2tlbiBwbGFuayByaW1zIChqdW1wIG92ZXIhKVxuICAgICAgICBjb25zdCBwaXQgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQm94R2VvbWV0cnkoMi4zNSwgMC4xNCwgMy44KSwgdGhpcy5jaGFzbU1hdCk7XG4gICAgICAgIHBpdC5wb3NpdGlvbi55ID0gMC4wMjtcbiAgICAgICAgZy5hZGQocGl0KTtcblxuICAgICAgICAvLyBCcm9rZW4gd2FybmluZyBlZGdlIHNsYWJzIGZyb250ICYgYmFja1xuICAgICAgICBmb3IgKGNvbnN0IHN6IG9mIFstMS45NSwgMS45NV0pIHtcbiAgICAgICAgICBjb25zdCBlZGdlID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkJveEdlb21ldHJ5KDIuMzUsIDAuMTgsIDAuMzIpLCB0aGlzLndvb2RNYXQpO1xuICAgICAgICAgIGVkZ2UucG9zaXRpb24uc2V0KDAsIDAuMDgsIHN6KTtcbiAgICAgICAgICBlZGdlLnJvdGF0aW9uLnggPSBzeiA8IDAgPyAwLjE1IDogLTAuMTU7XG4gICAgICAgICAgZy5hZGQoZWRnZSk7XG4gICAgICAgIH1cbiAgICAgICAgLy8gQnJpZ2h0IGFtYmVyIGRhbmdlciBtYXJrZXJzIG9uIHNpZGVzIG9mIGdhcCBzbyBpdCByZWFkcyB1bm1pc3Rha2FibHlcbiAgICAgICAgZm9yIChjb25zdCBzeCBvZiBbLTEuMDUsIDEuMDVdKSB7XG4gICAgICAgICAgY29uc3Qgd2FybiA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgwLjE4LCAwLjIyLCAzLjYpLCB0aGlzLnJ1bmVXYXJuTWF0KTtcbiAgICAgICAgICB3YXJuLnBvc2l0aW9uLnNldChzeCwgMC4xMSwgMCk7XG4gICAgICAgICAgZy5hZGQod2Fybik7XG4gICAgICAgIH1cblxuICAgICAgICByZXR1cm4ge1xuICAgICAgICAgIG1lc2g6IGcsXG4gICAgICAgICAgaGFsZldpZHRoOiAwLjk1LFxuICAgICAgICAgIGhhbGZMZW5ndGg6IDEuNjUsXG4gICAgICAgICAgbWluWTogLTEsXG4gICAgICAgICAgbWF4WTogMC4yOCxcbiAgICAgICAgICBpc0dhcDogdHJ1ZSxcbiAgICAgICAgICByb2xsU3BlZWQ6IDAsXG4gICAgICAgIH07XG4gICAgICB9XG5cbiAgICAgIGNhc2UgJ3JvbGxpbmdfYm91bGRlcic6IHtcbiAgICAgICAgLy8gSHVnZSBtb3NzeSB0ZW1wbGUgYm91bGRlciByb2xsaW5nIHRvd2FyZCB0aGUgcnVubmVyIVxuICAgICAgICBjb25zdCBzcGhlcmUgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuRG9kZWNhaGVkcm9uR2VvbWV0cnkoMC45NSwgMSksIHRoaXMubW9zc1JvY2tNYXQpO1xuICAgICAgICBzcGhlcmUucG9zaXRpb24ueSA9IDAuOTY7XG4gICAgICAgIHNwaGVyZS5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgc3BoZXJlLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgICAgICBnLmFkZChzcGhlcmUpO1xuXG4gICAgICAgIC8vIEdsb3dpbmcgY2FydmVkIGJhbmQgYXJvdW5kIGJvdWxkZXIgZm9yIGNvbnRyYXN0XG4gICAgICAgIGNvbnN0IGJhbmQgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuVG9ydXNHZW9tZXRyeSgwLjkyLCAwLjA4LCA2LCAxNiksIHRoaXMucnVuZVdhcm5NYXQpO1xuICAgICAgICBzcGhlcmUuYWRkKGJhbmQpO1xuXG4gICAgICAgIHJldHVybiB7XG4gICAgICAgICAgbWVzaDogZyxcbiAgICAgICAgICBoYWxmV2lkdGg6IDAuODgsXG4gICAgICAgICAgaGFsZkxlbmd0aDogMC44NSxcbiAgICAgICAgICBtaW5ZOiAwLFxuICAgICAgICAgIG1heFk6IDEuNzUsXG4gICAgICAgICAgaXNHYXA6IGZhbHNlLFxuICAgICAgICAgIHJvbGxTcGVlZDogNi41LFxuICAgICAgICAgIGFuaW1Ob2RlOiBzcGhlcmUsXG4gICAgICAgIH07XG4gICAgICB9XG5cbiAgICAgIGNhc2UgJ2xvd19icmFuY2gnOiB7XG4gICAgICAgIC8vIE92ZXJoYW5naW5nIGp1bmdsZSBicmFuY2ggJiBsdXNoIGxlYXZlcyBcdTIwMTQgc2xpZGUgdW5kZXJuZWF0aCFcbiAgICAgICAgZm9yIChjb25zdCBzeCBvZiBbLTEuMTUsIDEuMTVdKSB7XG4gICAgICAgICAgY29uc3QgcG9zdCA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMTYsIDAuMjIsIDIuNCwgOCksIHRoaXMud29vZE1hdCk7XG4gICAgICAgICAgcG9zdC5wb3NpdGlvbi5zZXQoc3gsIDEuMiwgMCk7XG4gICAgICAgICAgcG9zdC5jYXN0U2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgICBnLmFkZChwb3N0KTtcbiAgICAgICAgfVxuICAgICAgICBjb25zdCBicmFuY2ggPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQ3lsaW5kZXJHZW9tZXRyeSgwLjMyLCAwLjM2LCAyLjU1LCAxMCksIHRoaXMud29vZE1hdCk7XG4gICAgICAgIGJyYW5jaC5yb3RhdGlvbi56ID0gTWF0aC5QSSAvIDI7XG4gICAgICAgIGJyYW5jaC5wb3NpdGlvbi55ID0gMS41ODtcbiAgICAgICAgYnJhbmNoLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICBnLmFkZChicmFuY2gpO1xuXG4gICAgICAgIGZvciAoY29uc3QgbHggb2YgWy0wLjc1LCAwLCAwLjc1XSkge1xuICAgICAgICAgIGNvbnN0IGxlYWYgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuRG9kZWNhaGVkcm9uR2VvbWV0cnkoMC40NSwgMCksIHRoaXMuZm9saWFnZU1hdCk7XG4gICAgICAgICAgbGVhZi5zY2FsZS5zZXQoMS4yLCAwLjY1LCAxLjApO1xuICAgICAgICAgIGxlYWYucG9zaXRpb24uc2V0KGx4LCAyLjAyLCAwKTtcbiAgICAgICAgICBnLmFkZChsZWFmKTtcbiAgICAgICAgfVxuXG4gICAgICAgIHJldHVybiB7XG4gICAgICAgICAgbWVzaDogZyxcbiAgICAgICAgICBoYWxmV2lkdGg6IDEuMDUsXG4gICAgICAgICAgaGFsZkxlbmd0aDogMC40NSxcbiAgICAgICAgICBtaW5ZOiAxLjEyLCAvLyBQbGF5ZXIgc2xpZGluZyBoZWlnaHQgaXMgfjAuODIgLT4gY2xlYXJzIGNsZWFubHkhXG4gICAgICAgICAgbWF4WTogMi41NSxcbiAgICAgICAgICBpc0dhcDogZmFsc2UsXG4gICAgICAgICAgcm9sbFNwZWVkOiAwLFxuICAgICAgICB9O1xuICAgICAgfVxuXG4gICAgICBjYXNlICd0ZW1wbGVfdHJhcCc6IHtcbiAgICAgICAgLy8gQW5jaWVudCBjYXJ2ZWQgc3RvbmUgYmVhbSB3aXRoIGFtYmVyIHdhcm5pbmcgcnVuZXMgJiBzcGlrZXMgXHUyMDE0IHNsaWRlIHVuZGVyIVxuICAgICAgICBmb3IgKGNvbnN0IHN4IG9mIFstMS4xNSwgMS4xNV0pIHtcbiAgICAgICAgICBjb25zdCBwaWxsYXIgPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC4zNCwgMi41LCAwLjQyKSwgdGhpcy5zdG9uZU1hdCk7XG4gICAgICAgICAgcGlsbGFyLnBvc2l0aW9uLnNldChzeCwgMS4yNSwgMCk7XG4gICAgICAgICAgcGlsbGFyLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICAgIGcuYWRkKHBpbGxhcik7XG4gICAgICAgIH1cbiAgICAgICAgY29uc3QgYmVhbSA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgyLjU1LCAwLjcyLCAwLjY4KSwgdGhpcy5tb3NzUm9ja01hdCk7XG4gICAgICAgIGJlYW0ucG9zaXRpb24ueSA9IDEuNjU7XG4gICAgICAgIGJlYW0uY2FzdFNoYWRvdyA9IHRydWU7XG4gICAgICAgIGcuYWRkKGJlYW0pO1xuXG4gICAgICAgIGNvbnN0IHN0cmlwID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLkJveEdlb21ldHJ5KDIuMSwgMC4xNiwgMC43NCksIHRoaXMucnVuZVdhcm5NYXQpO1xuICAgICAgICBzdHJpcC5wb3NpdGlvbi55ID0gMS40NTtcbiAgICAgICAgZy5hZGQoc3RyaXApO1xuXG4gICAgICAgIHJldHVybiB7XG4gICAgICAgICAgbWVzaDogZyxcbiAgICAgICAgICBoYWxmV2lkdGg6IDEuMDUsXG4gICAgICAgICAgaGFsZkxlbmd0aDogMC40NSxcbiAgICAgICAgICBtaW5ZOiAxLjEyLFxuICAgICAgICAgIG1heFk6IDIuNDUsXG4gICAgICAgICAgaXNHYXA6IGZhbHNlLFxuICAgICAgICAgIHJvbGxTcGVlZDogMCxcbiAgICAgICAgfTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHNwYXduT2JzdGFjbGUodHlwZTogT2JzdGFjbGVUeXBlLCBsYW5lOiBMYW5lSW5kZXgsIHo6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IGJ1aWx0ID0gdGhpcy5jcmVhdGVPYnN0YWNsZU1lc2godHlwZSk7XG4gICAgYnVpbHQubWVzaC5wb3NpdGlvbi5zZXQodGhpcy5sYW5lWChsYW5lKSwgMCwgeik7XG4gICAgdGhpcy5ncm91cC5hZGQoYnVpbHQubWVzaCk7XG4gICAgdGhpcy5vYnN0YWNsZXMucHVzaCh7XG4gICAgICBpZDogdGhpcy5uZXh0SWQrKyxcbiAgICAgIHR5cGUsXG4gICAgICBsYW5lLFxuICAgICAgbWVzaDogYnVpbHQubWVzaCxcbiAgICAgIHosXG4gICAgICBoYWxmV2lkdGg6IGJ1aWx0LmhhbGZXaWR0aCxcbiAgICAgIGhhbGZMZW5ndGg6IGJ1aWx0LmhhbGZMZW5ndGgsXG4gICAgICBtaW5ZOiBidWlsdC5taW5ZLFxuICAgICAgbWF4WTogYnVpbHQubWF4WSxcbiAgICAgIGlzR2FwOiBidWlsdC5pc0dhcCxcbiAgICAgIHJvbGxTcGVlZDogYnVpbHQucm9sbFNwZWVkLFxuICAgICAgaGl0OiBmYWxzZSxcbiAgICAgIHNtYXNoZWQ6IGZhbHNlLFxuICAgICAgc21hc2hWZWw6IG5ldyBUSFJFRS5WZWN0b3IzKCksXG4gICAgICBhbmltTm9kZTogYnVpbHQuYW5pbU5vZGUsXG4gICAgfSk7XG4gIH1cblxuICBwcml2YXRlIHNwYXduQ29pbihsYW5lOiBMYW5lSW5kZXgsIHo6IG51bWJlciwgeTogbnVtYmVyKTogdm9pZCB7XG4gICAgbGV0IG1lc2g6IFRIUkVFLk9iamVjdDNEO1xuICAgIGlmICh0aGlzLmNvaW5UZW1wbGF0ZSkge1xuICAgICAgbWVzaCA9IHRoaXMuY29pblRlbXBsYXRlLmNsb25lKCk7XG4gICAgfSBlbHNlIHtcbiAgICAgIG1lc2ggPSBuZXcgVEhSRUUuTWVzaChuZXcgVEhSRUUuQ3lsaW5kZXJHZW9tZXRyeSgwLjM0LCAwLjM0LCAwLjA5LCAxNCksIHRoaXMuZmFsbGJhY2tDb2luTWF0KTtcbiAgICAgIG1lc2gucm90YXRpb24ueCA9IE1hdGguUEkgLyAyO1xuICAgIH1cbiAgICBjb25zdCB4ID0gdGhpcy5sYW5lWChsYW5lKTtcbiAgICBtZXNoLnBvc2l0aW9uLnNldCh4LCB5LCB6KTtcbiAgICB0aGlzLmdyb3VwLmFkZChtZXNoKTtcbiAgICB0aGlzLmNvaW5zLnB1c2goe1xuICAgICAgbWVzaCxcbiAgICAgIGxhbmUsXG4gICAgICB4LFxuICAgICAgeSxcbiAgICAgIHosXG4gICAgICBjb2xsZWN0ZWQ6IGZhbHNlLFxuICAgICAgbWFnbmV0aXplZDogZmFsc2UsXG4gICAgfSk7XG4gIH1cblxuICBwcml2YXRlIHNwYXduQ29pbkxpbmUobGFuZTogTGFuZUluZGV4LCBzdGFydFo6IG51bWJlciwgY291bnQ6IG51bWJlciwgc3BhY2luZzogbnVtYmVyLCB5OiBudW1iZXIpOiB2b2lkIHtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IGNvdW50OyBpKyspIHtcbiAgICAgIHRoaXMuc3Bhd25Db2luKGxhbmUsIHN0YXJ0WiAtIGkgKiBzcGFjaW5nLCB5KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHNwYXduQ29pbkFyYyhsYW5lOiBMYW5lSW5kZXgsIGNlbnRlclo6IG51bWJlciwgY291bnQ6IG51bWJlciwgc3Bhblo6IG51bWJlciwgcGVha1k6IG51bWJlcik6IHZvaWQge1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgY291bnQ7IGkrKykge1xuICAgICAgY29uc3QgdCA9IGNvdW50ID4gMSA/IGkgLyAoY291bnQgLSAxKSA6IDAuNTsgLy8gMC4uMVxuICAgICAgY29uc3QgeiA9IGNlbnRlclogKyAoMC41IC0gdCkgKiBzcGFuWjtcbiAgICAgIGNvbnN0IGFyYyA9IDQgKiB0ICogKDEgLSB0KTsgLy8gMCAtPiAxIC0+IDBcbiAgICAgIGNvbnN0IHkgPSAwLjg1ICsgYXJjICogKHBlYWtZIC0gMC44NSk7XG4gICAgICB0aGlzLnNwYXduQ29pbihsYW5lLCB6LCB5KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHNwYXduUG93ZXJVcChsYW5lOiBMYW5lSW5kZXgsIHo6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IHR5cGUgPSBBTExfUE9XRVJVUFNbTWF0aC5mbG9vcihNYXRoLnJhbmRvbSgpICogQUxMX1BPV0VSVVBTLmxlbmd0aCldO1xuICAgIGNvbnN0IGNvbG9yID0gUE9XRVJVUF9DT0xPUlNbdHlwZV07XG4gICAgY29uc3QgZyA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuXG4gICAgY29uc3QgY29yZSA9IG5ldyBUSFJFRS5NZXNoKFxuICAgICAgbmV3IFRIUkVFLk9jdGFoZWRyb25HZW9tZXRyeSgwLjQ2LCAwKSxcbiAgICAgIG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICAgIGNvbG9yLFxuICAgICAgICBlbWlzc2l2ZTogY29sb3IsXG4gICAgICAgIGVtaXNzaXZlSW50ZW5zaXR5OiAxLjIsXG4gICAgICAgIHJvdWdobmVzczogMC4xNSxcbiAgICAgICAgbWV0YWxuZXNzOiAwLjQsXG4gICAgICB9KVxuICAgICk7XG4gICAgZy5hZGQoY29yZSk7XG5cbiAgICBjb25zdCBoYWxvID0gbmV3IFRIUkVFLk1lc2goXG4gICAgICBuZXcgVEhSRUUuVG9ydXNHZW9tZXRyeSgwLjY2LCAwLjA2LCA4LCAyMiksXG4gICAgICBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoeyBjb2xvciwgdHJhbnNwYXJlbnQ6IHRydWUsIG9wYWNpdHk6IDAuODUgfSlcbiAgICApO1xuICAgIGcuYWRkKGhhbG8pO1xuXG4gICAgY29uc3QgeCA9IHRoaXMubGFuZVgobGFuZSk7XG4gICAgY29uc3QgeSA9IDEuMTU7XG4gICAgZy5wb3NpdGlvbi5zZXQoeCwgeSwgeik7XG4gICAgdGhpcy5ncm91cC5hZGQoZyk7XG5cbiAgICB0aGlzLnBvd2VyVXBzLnB1c2goe1xuICAgICAgdHlwZSxcbiAgICAgIG1lc2g6IGcsXG4gICAgICBsYW5lLFxuICAgICAgeCxcbiAgICAgIHksXG4gICAgICB6LFxuICAgICAgY29sbGVjdGVkOiBmYWxzZSxcbiAgICB9KTtcbiAgfVxuXG4gIC8qKlxuICAgKiBHdWFyYW50ZWVkIGZhaXIgd2F2ZSBnZW5lcmF0b3I6XG4gICAqIEV2ZXJ5IHdhdmUgbGVhdmVzIGF0IGxlYXN0IG9uZSBzYWZlL2NsZWFyYWJsZSBwYXRoIGFuZCBzY2FsZXMgc3BhY2luZyB3aXRoIHNwZWVkLlxuICAgKi9cbiAgcHJpdmF0ZSBzcGF3bk5leHRXYXZlKGRpc3RhbmNlOiBudW1iZXIsIHNwZWVkOiBudW1iZXIpOiB2b2lkIHtcbiAgICBjb25zdCBsYW5lczogTGFuZUluZGV4W10gPSBbLTEsIDAsIDFdO1xuICAgIGNvbnN0IHogPSB0aGlzLnNwYXduVGltZXJaO1xuICAgIGNvbnN0IGRpZmZpY3VsdHkgPSBNYXRoLm1pbigxLCBkaXN0YW5jZSAvIDkwMCk7XG5cbiAgICAvLyBTaHVmZmxlIGxhbmVzXG4gICAgY29uc3Qgc2h1ZmZsZWQgPSBbLi4ubGFuZXNdLnNvcnQoKCkgPT4gTWF0aC5yYW5kb20oKSAtIDAuNSk7XG4gICAgY29uc3Qgc2FmZUxhbmUgPSBzaHVmZmxlZFswXTtcbiAgICBjb25zdCBsYW5lQiA9IHNodWZmbGVkWzFdO1xuICAgIGNvbnN0IGxhbmVDID0gc2h1ZmZsZWRbMl07XG5cbiAgICBjb25zdCBqdW1wVHlwZXM6IE9ic3RhY2xlVHlwZVtdID0gWydmYWxsZW5fdHJlZScsICdmaXJlX3RyYXAnLCAnYnJva2VuX2JyaWRnZSddO1xuICAgIGNvbnN0IHNsaWRlVHlwZXM6IE9ic3RhY2xlVHlwZVtdID0gWydsb3dfYnJhbmNoJywgJ3RlbXBsZV90cmFwJ107XG4gICAgY29uc3QgYmxvY2tUeXBlczogT2JzdGFjbGVUeXBlW10gPSBbJ3N0b25lX2Jsb2NrJywgJ3JvbGxpbmdfYm91bGRlciddO1xuICAgIGNvbnN0IHBpY2sgPSA8VD4oYXJyOiBUW10pOiBUID0+IGFycltNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiBhcnIubGVuZ3RoKV07XG5cbiAgICBjb25zdCBwYXR0ZXJuUm9sbCA9IE1hdGgucmFuZG9tKCk7XG5cbiAgICBpZiAocGF0dGVyblJvbGwgPCAwLjIyKSB7XG4gICAgICAvLyBQYXR0ZXJuIDE6IFNpbmdsZSBvYnN0YWNsZSArIGNvaW5zIG9uIG9wZW4gbGFuZVxuICAgICAgY29uc3Qgb2JzID0gTWF0aC5yYW5kb20oKSA8IDAuNSA/IHBpY2soanVtcFR5cGVzKSA6IHBpY2soc2xpZGVUeXBlcyk7XG4gICAgICB0aGlzLnNwYXduT2JzdGFjbGUob2JzLCBsYW5lQiwgeik7XG4gICAgICB0aGlzLnNwYXduQ29pbkxpbmUoc2FmZUxhbmUsIHogKyAzLCA1LCAyLjAsIDAuODUpO1xuICAgIH0gZWxzZSBpZiAocGF0dGVyblJvbGwgPCAwLjQ4KSB7XG4gICAgICAvLyBQYXR0ZXJuIDI6IFR3byBsYW5lcyBibG9ja2VkICgxIG1vbm9saXRoL2JvdWxkZXIgKyAxIGp1bXAvc2xpZGUpLCAxIGxhbmUgY29tcGxldGVseSBvcGVuXG4gICAgICB0aGlzLnNwYXduT2JzdGFjbGUocGljayhibG9ja1R5cGVzKSwgbGFuZUIsIHopO1xuICAgICAgY29uc3Qgc2Vjb25kVHlwZSA9IE1hdGgucmFuZG9tKCkgPCAwLjUgPyBwaWNrKGp1bXBUeXBlcykgOiBwaWNrKHNsaWRlVHlwZXMpO1xuICAgICAgdGhpcy5zcGF3bk9ic3RhY2xlKHNlY29uZFR5cGUsIGxhbmVDLCB6KTtcbiAgICAgIHRoaXMuc3Bhd25Db2luTGluZShzYWZlTGFuZSwgeiArIDQsIDUsIDIuMSwgMC44NSk7XG4gICAgfSBlbHNlIGlmIChwYXR0ZXJuUm9sbCA8IDAuNzIpIHtcbiAgICAgIC8vIFBhdHRlcm4gMzogQWxsIDMgbGFuZXMgaGF2ZSBhY3Rpb24sIGJ1dCBzYWZlTGFuZSBpcyBhIGNsZWFuIEpVTVAgd2l0aCBhIGd1aWRpbmcgY29pbiBhcmMhXG4gICAgICBjb25zdCBqVHlwZSA9IHBpY2soanVtcFR5cGVzKTtcbiAgICAgIHRoaXMuc3Bhd25PYnN0YWNsZShqVHlwZSwgc2FmZUxhbmUsIHopO1xuICAgICAgdGhpcy5zcGF3bkNvaW5BcmMoc2FmZUxhbmUsIHosIDUsIDYuNCwgMi40NSk7XG4gICAgICB0aGlzLnNwYXduT2JzdGFjbGUocGljayhibG9ja1R5cGVzKSwgbGFuZUIsIHopO1xuICAgICAgaWYgKGRpZmZpY3VsdHkgPiAwLjIgfHwgTWF0aC5yYW5kb20oKSA8IDAuNjUpIHtcbiAgICAgICAgdGhpcy5zcGF3bk9ic3RhY2xlKHBpY2soYmxvY2tUeXBlcyksIGxhbmVDLCB6KTtcbiAgICAgIH1cbiAgICB9IGVsc2Uge1xuICAgICAgLy8gUGF0dGVybiA0OiBBbGwgMyBsYW5lcyBoYXZlIGFjdGlvbiwgYnV0IHNhZmVMYW5lIGlzIGEgY2xlYW4gU0xJREUgd2l0aCBhIGxvdyBjb2luIHRyYWlsIVxuICAgICAgY29uc3Qgc1R5cGUgPSBwaWNrKHNsaWRlVHlwZXMpO1xuICAgICAgdGhpcy5zcGF3bk9ic3RhY2xlKHNUeXBlLCBzYWZlTGFuZSwgeik7XG4gICAgICB0aGlzLnNwYXduQ29pbkxpbmUoc2FmZUxhbmUsIHogKyAzLjUsIDQsIDIuMiwgMC41Mik7XG4gICAgICB0aGlzLnNwYXduT2JzdGFjbGUocGljayhibG9ja1R5cGVzKSwgbGFuZUIsIHopO1xuICAgICAgaWYgKGRpZmZpY3VsdHkgPiAwLjE1IHx8IE1hdGgucmFuZG9tKCkgPCAwLjYpIHtcbiAgICAgICAgdGhpcy5zcGF3bk9ic3RhY2xlKE1hdGgucmFuZG9tKCkgPCAwLjUgPyBwaWNrKGp1bXBUeXBlcykgOiAnc3RvbmVfYmxvY2snLCBsYW5lQywgeik7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gUGVyaW9kaWNhbGx5IHNwYXduIGEgcG93ZXItdXAgYWhlYWQgaW4gYSBzYWZlIHNwb3RcbiAgICB0aGlzLndhdmVzU2luY2VQb3dlclVwKys7XG4gICAgaWYgKHRoaXMud2F2ZXNTaW5jZVBvd2VyVXAgPj0gNCAmJiBNYXRoLnJhbmRvbSgpIDwgMC41Mikge1xuICAgICAgdGhpcy53YXZlc1NpbmNlUG93ZXJVcCA9IDA7XG4gICAgICBjb25zdCBwdUxhbmUgPSBsYW5lc1tNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiAzKV07XG4gICAgICB0aGlzLnNwYXduUG93ZXJVcChwdUxhbmUsIHogLSA4LjUpO1xuICAgIH1cblxuICAgIC8vIEZhaXIgc3BhY2luZyBzY2FsZXMgd2l0aCBydW5uaW5nIHNwZWVkIHNvIHBsYXllciBhbHdheXMgaGFzIHJlYWN0aW9uICYgbGFuZGluZyB0aW1lXG4gICAgY29uc3QgYmFzZUdhcCA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKDIwLjUsIDE2LjUsIGRpZmZpY3VsdHkpO1xuICAgIGNvbnN0IHNwZWVkRmFjdG9yID0gc3BlZWQgLyAxNy41O1xuICAgIHRoaXMuc3Bhd25UaW1lclogLT0gYmFzZUdhcCAqIE1hdGgubWF4KDEuMCwgc3BlZWRGYWN0b3IgKiAwLjkyKTtcbiAgfVxuXG4gIHB1YmxpYyB1cGRhdGUoXG4gICAgZHQ6IG51bWJlcixcbiAgICB0aW1lOiBudW1iZXIsXG4gICAgc3BlZWQ6IG51bWJlcixcbiAgICBkaXN0YW5jZTogbnVtYmVyLFxuICAgIHBsYXllclg6IG51bWJlcixcbiAgICBwbGF5ZXJZOiBudW1iZXIsXG4gICAgbWFnbmV0QWN0aXZlOiBib29sZWFuXG4gICk6IHsgY29pbnNDb2xsZWN0ZWQ6IG51bWJlcjsgcG93ZXJVcHNDb2xsZWN0ZWQ6IFBvd2VyVXBUeXBlW10gfSB7XG4gICAgY29uc3QgbW92ZVogPSBzcGVlZCAqIGR0O1xuICAgIHRoaXMuc3Bhd25UaW1lclogKz0gbW92ZVo7XG5cbiAgICAvLyBLZWVwIHNwYXduaW5nIGFoZWFkIG91dCB0byAtMTM1bVxuICAgIHdoaWxlICh0aGlzLnNwYXduVGltZXJaID4gLTEzNSkge1xuICAgICAgdGhpcy5zcGF3bk5leHRXYXZlKGRpc3RhbmNlLCBzcGVlZCk7XG4gICAgfVxuXG4gICAgLy8gVXBkYXRlIG9ic3RhY2xlc1xuICAgIGZvciAobGV0IGkgPSB0aGlzLm9ic3RhY2xlcy5sZW5ndGggLSAxOyBpID49IDA7IGktLSkge1xuICAgICAgY29uc3QgbyA9IHRoaXMub2JzdGFjbGVzW2ldO1xuICAgICAgaWYgKG8uc21hc2hlZCkge1xuICAgICAgICBvLm1lc2gucG9zaXRpb24uYWRkU2NhbGVkVmVjdG9yKG8uc21hc2hWZWwsIGR0KTtcbiAgICAgICAgby5zbWFzaFZlbC55IC09IDI0ICogZHQ7XG4gICAgICAgIG8ubWVzaC5yb3RhdGlvbi54ICs9IGR0ICogNztcbiAgICAgICAgby5tZXNoLnJvdGF0aW9uLnogKz0gZHQgKiA1O1xuICAgICAgICBpZiAoby5tZXNoLnBvc2l0aW9uLnkgPCAtMTAgfHwgby5tZXNoLnBvc2l0aW9uLnogPiAyMCkge1xuICAgICAgICAgIHRoaXMuZ3JvdXAucmVtb3ZlKG8ubWVzaCk7XG4gICAgICAgICAgdGhpcy5vYnN0YWNsZXMuc3BsaWNlKGksIDEpO1xuICAgICAgICB9XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICBjb25zdCBzdGVwWiA9IChzcGVlZCArIG8ucm9sbFNwZWVkKSAqIGR0O1xuICAgICAgby56ICs9IHN0ZXBaO1xuICAgICAgby5tZXNoLnBvc2l0aW9uLnogPSBvLno7XG5cbiAgICAgIGlmIChvLnR5cGUgPT09ICdyb2xsaW5nX2JvdWxkZXInICYmIG8uYW5pbU5vZGUpIHtcbiAgICAgICAgby5hbmltTm9kZS5yb3RhdGlvbi54ICs9IHN0ZXBaICogMS4xO1xuICAgICAgfSBlbHNlIGlmIChvLnR5cGUgPT09ICdmaXJlX3RyYXAnICYmIG8uYW5pbU5vZGUpIHtcbiAgICAgICAgY29uc3QgcyA9IDAuODggKyBNYXRoLnNpbih0aW1lICogMjAgKyBvLmlkKSAqIDAuMTg7XG4gICAgICAgIG8uYW5pbU5vZGUuc2NhbGUuc2V0KDEsIHMsIDEpO1xuICAgICAgfVxuXG4gICAgICBpZiAoby56ID4gMTgpIHtcbiAgICAgICAgdGhpcy5ncm91cC5yZW1vdmUoby5tZXNoKTtcbiAgICAgICAgdGhpcy5vYnN0YWNsZXMuc3BsaWNlKGksIDEpO1xuICAgICAgfVxuICAgIH1cblxuICAgIC8vIFVwZGF0ZSBjb2lucyAmIGNoZWNrIGNvbGxlY3Rpb25cbiAgICBsZXQgY29pbnNDb2xsZWN0ZWQgPSAwO1xuICAgIGZvciAobGV0IGkgPSB0aGlzLmNvaW5zLmxlbmd0aCAtIDE7IGkgPj0gMDsgaS0tKSB7XG4gICAgICBjb25zdCBjID0gdGhpcy5jb2luc1tpXTtcbiAgICAgIGMueiArPSBtb3ZlWjtcbiAgICAgIGMubWVzaC5yb3RhdGlvbi55ID0gdGltZSAqIDMuNCArIGkgKiAwLjQ7XG5cbiAgICAgIGlmIChtYWduZXRBY3RpdmUgJiYgYy56ID4gLTE2ICYmIGMueiA8IDMuNSkge1xuICAgICAgICBjLm1hZ25ldGl6ZWQgPSB0cnVlO1xuICAgICAgfVxuICAgICAgaWYgKGMubWFnbmV0aXplZCkge1xuICAgICAgICBjLnggPSBUSFJFRS5NYXRoVXRpbHMubGVycChjLngsIHBsYXllclgsIE1hdGgubWluKDEsIGR0ICogMTQpKTtcbiAgICAgICAgYy55ID0gVEhSRUUuTWF0aFV0aWxzLmxlcnAoYy55LCBwbGF5ZXJZICsgMC45LCBNYXRoLm1pbigxLCBkdCAqIDE0KSk7XG4gICAgICAgIGMueiA9IFRIUkVFLk1hdGhVdGlscy5sZXJwKGMueiwgMCwgTWF0aC5taW4oMSwgZHQgKiAxNCkpO1xuICAgICAgfVxuXG4gICAgICBjLm1lc2gucG9zaXRpb24uc2V0KGMueCwgYy55ICsgTWF0aC5zaW4odGltZSAqIDQgKyBpKSAqIDAuMDgsIGMueik7XG5cbiAgICAgIGNvbnN0IGR4ID0gTWF0aC5hYnMoYy54IC0gcGxheWVyWCk7XG4gICAgICBjb25zdCBkeSA9IE1hdGguYWJzKGMueSAtIChwbGF5ZXJZICsgMC44NSkpO1xuICAgICAgY29uc3QgZHogPSBNYXRoLmFicyhjLnopO1xuICAgICAgaWYgKGR4IDwgMS4wOCAmJiBkeSA8IDEuMTUgJiYgZHogPCAxLjE1KSB7XG4gICAgICAgIGMuY29sbGVjdGVkID0gdHJ1ZTtcbiAgICAgICAgY29pbnNDb2xsZWN0ZWQrKztcbiAgICAgICAgdGhpcy5ncm91cC5yZW1vdmUoYy5tZXNoKTtcbiAgICAgICAgdGhpcy5jb2lucy5zcGxpY2UoaSwgMSk7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICBpZiAoYy56ID4gMTYpIHtcbiAgICAgICAgdGhpcy5ncm91cC5yZW1vdmUoYy5tZXNoKTtcbiAgICAgICAgdGhpcy5jb2lucy5zcGxpY2UoaSwgMSk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gVXBkYXRlIHBvd2VyLXVwcyAmIGNoZWNrIGNvbGxlY3Rpb25cbiAgICBjb25zdCBwb3dlclVwc0NvbGxlY3RlZDogUG93ZXJVcFR5cGVbXSA9IFtdO1xuICAgIGZvciAobGV0IGkgPSB0aGlzLnBvd2VyVXBzLmxlbmd0aCAtIDE7IGkgPj0gMDsgaS0tKSB7XG4gICAgICBjb25zdCBwID0gdGhpcy5wb3dlclVwc1tpXTtcbiAgICAgIHAueiArPSBtb3ZlWjtcbiAgICAgIHAubWVzaC5wb3NpdGlvbi5zZXQocC54LCBwLnkgKyBNYXRoLnNpbih0aW1lICogMy44ICsgaSkgKiAwLjE2LCBwLnopO1xuICAgICAgcC5tZXNoLnJvdGF0aW9uLnkgPSB0aW1lICogMi42O1xuICAgICAgaWYgKHAubWVzaC5jaGlsZHJlblsxXSkge1xuICAgICAgICBwLm1lc2guY2hpbGRyZW5bMV0ucm90YXRpb24ueCA9IHRpbWUgKiAzLjI7XG4gICAgICB9XG5cbiAgICAgIGNvbnN0IGR4ID0gTWF0aC5hYnMocC54IC0gcGxheWVyWCk7XG4gICAgICBjb25zdCBkeSA9IE1hdGguYWJzKHAueSAtIChwbGF5ZXJZICsgMC45KSk7XG4gICAgICBjb25zdCBkeiA9IE1hdGguYWJzKHAueik7XG4gICAgICBpZiAoZHggPCAxLjE4ICYmIGR5IDwgMS4zICYmIGR6IDwgMS4yNSkge1xuICAgICAgICBwLmNvbGxlY3RlZCA9IHRydWU7XG4gICAgICAgIHBvd2VyVXBzQ29sbGVjdGVkLnB1c2gocC50eXBlKTtcbiAgICAgICAgdGhpcy5ncm91cC5yZW1vdmUocC5tZXNoKTtcbiAgICAgICAgdGhpcy5wb3dlclVwcy5zcGxpY2UoaSwgMSk7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICBpZiAocC56ID4gMTYpIHtcbiAgICAgICAgdGhpcy5ncm91cC5yZW1vdmUocC5tZXNoKTtcbiAgICAgICAgdGhpcy5wb3dlclVwcy5zcGxpY2UoaSwgMSk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgcmV0dXJuIHsgY29pbnNDb2xsZWN0ZWQsIHBvd2VyVXBzQ29sbGVjdGVkIH07XG4gIH1cblxuICBwdWJsaWMgY2hlY2tDb2xsaXNpb25zKFxuICAgIHBsYXllclg6IG51bWJlcixcbiAgICBwbGF5ZXJZOiBudW1iZXIsXG4gICAgaXNTbGlkaW5nOiBib29sZWFuLFxuICAgIHNoaWVsZEFjdGl2ZTogYm9vbGVhbixcbiAgICBib29zdEFjdGl2ZTogYm9vbGVhblxuICApOiBDb2xsaXNpb25SZXN1bHQge1xuICAgIGNvbnN0IHBIYWxmVyA9IDAuMzY7XG4gICAgY29uc3QgcEhhbGZMID0gMC4zNjtcbiAgICBjb25zdCBwTWluWSA9IHBsYXllclk7XG4gICAgY29uc3QgcE1heFkgPSBwbGF5ZXJZICsgKGlzU2xpZGluZyA/IDAuODIgOiAxLjY4KTtcblxuICAgIGZvciAoY29uc3QgbyBvZiB0aGlzLm9ic3RhY2xlcykge1xuICAgICAgaWYgKG8uaGl0IHx8IG8uc21hc2hlZCkgY29udGludWU7XG5cbiAgICAgIGNvbnN0IG94ID0gdGhpcy5sYW5lWChvLmxhbmUpO1xuICAgICAgY29uc3QgZHogPSBNYXRoLmFicyhvLnopO1xuICAgICAgaWYgKGR6ID4gby5oYWxmTGVuZ3RoICsgcEhhbGZMKSBjb250aW51ZTtcblxuICAgICAgY29uc3QgZHggPSBNYXRoLmFicyhveCAtIHBsYXllclgpO1xuICAgICAgaWYgKGR4ID4gby5oYWxmV2lkdGggKyBwSGFsZlcpIGNvbnRpbnVlO1xuXG4gICAgICAvLyBHYXAgY29sbGlzaW9uOiBwbGF5ZXIgZmFsbHMgaWYgb24gZ3JvdW5kIG92ZXIgdGhlIGNoYXNtXG4gICAgICBpZiAoby5pc0dhcCkge1xuICAgICAgICBpZiAocGxheWVyWSA8PSAwLjI0ICYmIGR6IDwgby5oYWxmTGVuZ3RoICogMC44MiAmJiBkeCA8IG8uaGFsZldpZHRoICogMC44NSkge1xuICAgICAgICAgIGlmIChib29zdEFjdGl2ZSkge1xuICAgICAgICAgICAgLy8gU3BlZWQgYm9vc3QgbGVhcHMvZ2xpZGVzIGFjcm9zcyBnYXBzIHNhZmVseSFcbiAgICAgICAgICAgIGNvbnRpbnVlO1xuICAgICAgICAgIH1cbiAgICAgICAgICBpZiAoc2hpZWxkQWN0aXZlKSB7XG4gICAgICAgICAgICBvLmhpdCA9IHRydWU7XG4gICAgICAgICAgICByZXR1cm4geyB0eXBlOiAnc2hpZWxkX3NhdmUnLCBvYnN0YWNsZVBvczogby5tZXNoLnBvc2l0aW9uLmNsb25lKCkgfTtcbiAgICAgICAgICB9XG4gICAgICAgICAgby5oaXQgPSB0cnVlO1xuICAgICAgICAgIHJldHVybiB7IHR5cGU6ICdnYXBfZmFsbCcsIG9ic3RhY2xlUG9zOiBvLm1lc2gucG9zaXRpb24uY2xvbmUoKSB9O1xuICAgICAgICB9XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuXG4gICAgICAvLyBWZXJ0aWNhbCBvdmVybGFwIGNoZWNrXG4gICAgICBpZiAocE1heFkgPiBvLm1pblkgJiYgcE1pblkgPCBvLm1heFkpIHtcbiAgICAgICAgaWYgKGJvb3N0QWN0aXZlKSB7XG4gICAgICAgICAgby5zbWFzaGVkID0gdHJ1ZTtcbiAgICAgICAgICBvLnNtYXNoVmVsLnNldCgob3ggPj0gcGxheWVyWCA/IDEgOiAtMSkgKiAoOCArIE1hdGgucmFuZG9tKCkgKiA2KSwgMTEsIC0xNCk7XG4gICAgICAgICAgcmV0dXJuIHsgdHlwZTogJ2Jvb3N0X3NtYXNoJywgb2JzdGFjbGVQb3M6IG8ubWVzaC5wb3NpdGlvbi5jbG9uZSgpIH07XG4gICAgICAgIH1cblxuICAgICAgICBpZiAoc2hpZWxkQWN0aXZlKSB7XG4gICAgICAgICAgby5zbWFzaGVkID0gdHJ1ZTtcbiAgICAgICAgICBvLnNtYXNoVmVsLnNldCgob3ggPj0gcGxheWVyWCA/IDEgOiAtMSkgKiA3LCA5LCAtOCk7XG4gICAgICAgICAgcmV0dXJuIHsgdHlwZTogJ3NoaWVsZF9zYXZlJywgb2JzdGFjbGVQb3M6IG8ubWVzaC5wb3NpdGlvbi5jbG9uZSgpIH07XG4gICAgICAgIH1cblxuICAgICAgICAvLyBGYWlyIHNpZGUtZ2xhbmNlIGNoZWNrOiBpZiBwbGF5ZXIgYmFyZWx5IGNsaXBwZWQgdGhlIG91dGVyIGVkZ2Ugb2YgYW4gb2JzdGFjbGUgZHVyaW5nIGEgbGFuZSBzd2l0Y2gsIHRyaWdnZXIgYSBzdHVtYmxlIGluc3RlYWQgb2YgaW5zdGFudCBkZWF0aCFcbiAgICAgICAgaWYgKGR4ID4gby5oYWxmV2lkdGggLSAwLjE2ICYmIG8udHlwZSAhPT0gJ2xvd19icmFuY2gnICYmIG8udHlwZSAhPT0gJ3RlbXBsZV90cmFwJykge1xuICAgICAgICAgIG8uaGl0ID0gdHJ1ZTtcbiAgICAgICAgICByZXR1cm4geyB0eXBlOiAnc3R1bWJsZScsIG9ic3RhY2xlUG9zOiBvLm1lc2gucG9zaXRpb24uY2xvbmUoKSB9O1xuICAgICAgICB9XG5cbiAgICAgICAgby5oaXQgPSB0cnVlO1xuICAgICAgICByZXR1cm4geyB0eXBlOiAnZmF0YWwnLCBvYnN0YWNsZVBvczogby5tZXNoLnBvc2l0aW9uLmNsb25lKCkgfTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICByZXR1cm4geyB0eXBlOiAnbm9uZScgfTtcbiAgfVxufVxuIiwgImV4cG9ydCB0eXBlIEdhbWVTY3JlZW4gPSAndGl0bGUnIHwgJ3BsYXlpbmcnIHwgJ3BhdXNlZCcgfCAnZ2FtZW92ZXInO1xuXG5leHBvcnQgdHlwZSBQb3dlclVwVHlwZSA9ICdtYWduZXQnIHwgJ3NoaWVsZCcgfCAnYm9vc3QnIHwgJ211bHRpcGxpZXInO1xuXG5leHBvcnQgdHlwZSBCaW9tZVR5cGUgPSAndGVtcGxlX3JvYWQnIHwgJ3JvcGVfYnJpZGdlJyB8ICd3YXRlcmZhbGxfZ29yZ2UnIHwgJ3J1aW5fY2F2ZXJuJztcblxuZXhwb3J0IHR5cGUgT2JzdGFjbGVUeXBlID1cbiAgfCAnZmFsbGVuX3RyZWUnXG4gIHwgJ3N0b25lX2Jsb2NrJ1xuICB8ICdmaXJlX3RyYXAnXG4gIHwgJ2Jyb2tlbl9icmlkZ2UnXG4gIHwgJ3JvbGxpbmdfYm91bGRlcidcbiAgfCAnbG93X2JyYW5jaCdcbiAgfCAndGVtcGxlX3RyYXAnO1xuXG5leHBvcnQgdHlwZSBMYW5lSW5kZXggPSAtMSB8IDAgfCAxO1xuXG5leHBvcnQgaW50ZXJmYWNlIEF1ZGlvU2V0dGluZ3Mge1xuICBtdXNpY1ZvbHVtZTogbnVtYmVyOyAvLyAwLi4xXG4gIHNmeFZvbHVtZTogbnVtYmVyOyAgIC8vIDAuLjFcbiAgbXV0ZWQ6IGJvb2xlYW47XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgU2F2ZURhdGEge1xuICBzY2hlbWFWZXJzaW9uOiBudW1iZXI7XG4gIGJlc3REaXN0YW5jZTogbnVtYmVyO1xuICB0b3RhbENvaW5zOiBudW1iZXI7XG4gIHNldHRpbmdzOiBBdWRpb1NldHRpbmdzO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIEFjdGl2ZVBvd2VyVXBzIHtcbiAgbWFnbmV0OiBudW1iZXI7ICAgICAvLyByZW1haW5pbmcgc2Vjb25kc1xuICBzaGllbGQ6IG51bWJlcjsgICAgIC8vIHJlbWFpbmluZyBzZWNvbmRzIChvciA+MCB3aGlsZSBhY3RpdmUpXG4gIGJvb3N0OiBudW1iZXI7ICAgICAgLy8gcmVtYWluaW5nIHNlY29uZHNcbiAgbXVsdGlwbGllcjogbnVtYmVyOyAvLyByZW1haW5pbmcgc2Vjb25kc1xufVxuXG5leHBvcnQgY29uc3QgUE9XRVJVUF9EVVJBVElPTlM6IFJlY29yZDxQb3dlclVwVHlwZSwgbnVtYmVyPiA9IHtcbiAgbWFnbmV0OiAxMCxcbiAgc2hpZWxkOiAxNixcbiAgYm9vc3Q6IDUuNSxcbiAgbXVsdGlwbGllcjogMTIsXG59O1xuXG5leHBvcnQgaW50ZXJmYWNlIFBsYXllclNuYXBzaG90IHtcbiAgbGFuZTogTGFuZUluZGV4O1xuICB4OiBudW1iZXI7XG4gIHk6IG51bWJlcjtcbiAgaXNKdW1waW5nOiBib29sZWFuO1xuICBpc1NsaWRpbmc6IGJvb2xlYW47XG4gIHNwZWVkOiBudW1iZXI7XG4gIHN0dW1ibGVUaW1lcjogbnVtYmVyO1xuICBzaGllbGRlZDogYm9vbGVhbjtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBHYW1lU3RhdGVTbmFwc2hvdCB7XG4gIHNjcmVlbjogR2FtZVNjcmVlbjtcbiAgc2NvcmU6IG51bWJlcjsgICAgICAgLy8gZGlzdGFuY2UgaW4gbWV0ZXJzIChpbnRlZ2VyKVxuICBkaXN0YW5jZTogbnVtYmVyOyAgICAvLyBmbG9hdCBtZXRlcnNcbiAgY29pbnM6IG51bWJlcjsgICAgICAgLy8gY29pbnMgY29sbGVjdGVkIHRoaXMgcnVuXG4gIHRvdGFsQ29pbnM6IG51bWJlcjsgIC8vIGxpZmV0aW1lIHRvdGFsIGNvaW5zXG4gIGJlc3REaXN0YW5jZTogbnVtYmVyO1xuICBsaXZlczogbnVtYmVyOyAgICAgICAvLyAxICgrMSBpZiBzaGllbGRlZClcbiAgc3BlZWQ6IG51bWJlcjtcbiAgYmlvbWU6IEJpb21lVHlwZTtcbiAgcG93ZXJVcHM6IEFjdGl2ZVBvd2VyVXBzO1xuICBndWFyZGlhbkRpc3RhbmNlOiBudW1iZXI7XG4gIHBsYXllcjogUGxheWVyU25hcHNob3Q7XG4gIGlzTmV3QmVzdDogYm9vbGVhbjtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBHYW1lSGFuZGxlIHtcbiAgc3RhdGU6IEdhbWVTdGF0ZVNuYXBzaG90O1xuICBzaW0oc2Vjb25kczogbnVtYmVyKTogdm9pZDtcbiAgc3RhcnQoKTogdm9pZDtcbiAgcGF1c2UoKTogdm9pZDtcbiAgcmVzdW1lKCk6IHZvaWQ7XG4gIHJlc3RhcnQoKTogdm9pZDtcbiAgdG9NZW51KCk6IHZvaWQ7XG4gIHRyaWdnZXJBY3Rpb24oYWN0aW9uOiAnbGVmdCcgfCAncmlnaHQnIHwgJ2p1bXAnIHwgJ3NsaWRlJyk6IHZvaWQ7XG4gIGdyYW50UG93ZXJVcCh0eXBlOiBQb3dlclVwVHlwZSk6IHZvaWQ7XG59XG5cbmRlY2xhcmUgZ2xvYmFsIHtcbiAgaW50ZXJmYWNlIFdpbmRvdyB7XG4gICAgZ2FtZT86IEdhbWVIYW5kbGU7XG4gICAgcGlsbG93Zm9ydD86IHtcbiAgICAgIHN0b3JhZ2U/OiB7XG4gICAgICAgIGdldDxUID0gdW5rbm93bj4oa2V5OiBzdHJpbmcsIGRlZmF1bHRWYWx1ZT86IFQpOiBQcm9taXNlPFQgfCBudWxsPjtcbiAgICAgICAgc2V0PFQ+KGtleTogc3RyaW5nLCB2YWx1ZTogVCk6IFByb21pc2U8VD47XG4gICAgICAgIGRlbGV0ZShrZXk6IHN0cmluZyk6IFByb21pc2U8dm9pZD47XG4gICAgICAgIG9uQXV0b1NhdmU/KFxuICAgICAgICAgIGNiOiAocmVhc29uOiBzdHJpbmcpID0+IFJlY29yZDxzdHJpbmcsIHVua25vd24+IHwgdW5rbm93biB8IHZvaWQsXG4gICAgICAgICAgb3B0aW9ucz86IHsgaW50ZXJ2YWxNcz86IG51bWJlcjsga2V5Pzogc3RyaW5nIH1cbiAgICAgICAgKTogKCkgPT4gdm9pZDtcbiAgICAgIH07XG4gICAgICBnYW1lcGFkPzoge1xuICAgICAgICBzZXRDb250cm9scyhjb250cm9sczogdW5rbm93bik6IHZvaWQ7XG4gICAgICB9O1xuICAgIH07XG4gIH1cbn1cblxuLy8gVHJhY2sgZ2VvbWV0cnkgY29uc3RhbnRzIHNoYXJlZCBhY3Jvc3Mgd29ybGQsIG9ic3RhY2xlcywgYW5kIGNoYXJhY3RlcnNcbmV4cG9ydCBjb25zdCBMQU5FX1dJRFRIID0gMi42O1xuZXhwb3J0IGNvbnN0IFRSQUNLX1dJRFRIID0gOC40O1xuZXhwb3J0IGNvbnN0IENIVU5LX0xFTkdUSCA9IDI0O1xuZXhwb3J0IGNvbnN0IFBMQVlFUl9aID0gMDtcbmV4cG9ydCBjb25zdCBCQVNFX1NQRUVEID0gMTcuNTtcbmV4cG9ydCBjb25zdCBNQVhfU1BFRUQgPSAzNi4wO1xuIiwgImltcG9ydCB7IFNhdmVEYXRhIH0gZnJvbSAnLi90eXBlcyc7XG5cbmNvbnN0IFNUT1JBR0VfS0VZID0gJ2p1bmdsZV9ydXNoX3NhdmVfdjEnO1xuXG5leHBvcnQgY29uc3QgREVGQVVMVF9TQVZFOiBTYXZlRGF0YSA9IHtcbiAgc2NoZW1hVmVyc2lvbjogMSxcbiAgYmVzdERpc3RhbmNlOiAwLFxuICB0b3RhbENvaW5zOiAwLFxuICBzZXR0aW5nczoge1xuICAgIG11c2ljVm9sdW1lOiAwLjU1LFxuICAgIHNmeFZvbHVtZTogMC44NSxcbiAgICBtdXRlZDogZmFsc2UsXG4gIH0sXG59O1xuXG5jb25zdCBtZW1vcnlGYWxsYmFjayA9IG5ldyBNYXA8c3RyaW5nLCBzdHJpbmc+KCk7XG5cbmZ1bmN0aW9uIHNhbml0aXplU2F2ZShyYXc6IHVua25vd24pOiBTYXZlRGF0YSB7XG4gIGlmICghcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnKSB7XG4gICAgcmV0dXJuIHN0cnVjdHVyZWRDbG9uZShERUZBVUxUX1NBVkUpO1xuICB9XG4gIGNvbnN0IG9iaiA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcbiAgY29uc3QgcmF3U2V0dGluZ3MgPVxuICAgIG9iai5zZXR0aW5ncyAmJiB0eXBlb2Ygb2JqLnNldHRpbmdzID09PSAnb2JqZWN0J1xuICAgICAgPyAob2JqLnNldHRpbmdzIGFzIFJlY29yZDxzdHJpbmcsIHVua25vd24+KVxuICAgICAgOiB7fTtcblxuICBjb25zdCBjbGFtcDAxID0gKHY6IHVua25vd24sIGZhbGxiYWNrOiBudW1iZXIpOiBudW1iZXIgPT4ge1xuICAgIGNvbnN0IG4gPSB0eXBlb2YgdiA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKHYpID8gdiA6IGZhbGxiYWNrO1xuICAgIHJldHVybiBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBuKSk7XG4gIH07XG5cbiAgcmV0dXJuIHtcbiAgICBzY2hlbWFWZXJzaW9uOiAxLFxuICAgIGJlc3REaXN0YW5jZTpcbiAgICAgIHR5cGVvZiBvYmouYmVzdERpc3RhbmNlID09PSAnbnVtYmVyJyAmJiBOdW1iZXIuaXNGaW5pdGUob2JqLmJlc3REaXN0YW5jZSkgJiYgb2JqLmJlc3REaXN0YW5jZSA+PSAwXG4gICAgICAgID8gTWF0aC5mbG9vcihvYmouYmVzdERpc3RhbmNlKVxuICAgICAgICA6IERFRkFVTFRfU0FWRS5iZXN0RGlzdGFuY2UsXG4gICAgdG90YWxDb2luczpcbiAgICAgIHR5cGVvZiBvYmoudG90YWxDb2lucyA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKG9iai50b3RhbENvaW5zKSAmJiBvYmoudG90YWxDb2lucyA+PSAwXG4gICAgICAgID8gTWF0aC5mbG9vcihvYmoudG90YWxDb2lucylcbiAgICAgICAgOiBERUZBVUxUX1NBVkUudG90YWxDb2lucyxcbiAgICBzZXR0aW5nczoge1xuICAgICAgbXVzaWNWb2x1bWU6IGNsYW1wMDEocmF3U2V0dGluZ3MubXVzaWNWb2x1bWUsIERFRkFVTFRfU0FWRS5zZXR0aW5ncy5tdXNpY1ZvbHVtZSksXG4gICAgICBzZnhWb2x1bWU6IGNsYW1wMDEocmF3U2V0dGluZ3Muc2Z4Vm9sdW1lLCBERUZBVUxUX1NBVkUuc2V0dGluZ3Muc2Z4Vm9sdW1lKSxcbiAgICAgIG11dGVkOiB0eXBlb2YgcmF3U2V0dGluZ3MubXV0ZWQgPT09ICdib29sZWFuJyA/IHJhd1NldHRpbmdzLm11dGVkIDogREVGQVVMVF9TQVZFLnNldHRpbmdzLm11dGVkLFxuICAgIH0sXG4gIH07XG59XG5cbmZ1bmN0aW9uIHJlYWRMb2NhbEZhbGxiYWNrKCk6IHVua25vd24ge1xuICB0cnkge1xuICAgIGNvbnN0IHMgPSB3aW5kb3cubG9jYWxTdG9yYWdlLmdldEl0ZW0oU1RPUkFHRV9LRVkpO1xuICAgIGlmIChzKSByZXR1cm4gSlNPTi5wYXJzZShzKTtcbiAgfSBjYXRjaCB7XG4gICAgLy8gU2FuZGJveGVkIGlmcmFtZSBcdTIwMTQgdXNlIGluLW1lbW9yeSBmYWxsYmFja1xuICB9XG4gIGNvbnN0IG1lbSA9IG1lbW9yeUZhbGxiYWNrLmdldChTVE9SQUdFX0tFWSk7XG4gIHJldHVybiBtZW0gPyBKU09OLnBhcnNlKG1lbSkgOiBudWxsO1xufVxuXG5mdW5jdGlvbiB3cml0ZUxvY2FsRmFsbGJhY2soZGF0YTogU2F2ZURhdGEpOiB2b2lkIHtcbiAgY29uc3Qgc2VyaWFsaXplZCA9IEpTT04uc3RyaW5naWZ5KGRhdGEpO1xuICBtZW1vcnlGYWxsYmFjay5zZXQoU1RPUkFHRV9LRVksIHNlcmlhbGl6ZWQpO1xuICB0cnkge1xuICAgIHdpbmRvdy5sb2NhbFN0b3JhZ2Uuc2V0SXRlbShTVE9SQUdFX0tFWSwgc2VyaWFsaXplZCk7XG4gIH0gY2F0Y2gge1xuICAgIC8vIFNhbmRib3hlZCBpZnJhbWUgXHUyMDE0IGlnbm9yZSBTZWN1cml0eUVycm9yXG4gIH1cbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGxvYWRTYXZlRGF0YSgpOiBQcm9taXNlPFNhdmVEYXRhPiB7XG4gIGNvbnN0IHN0b3JhZ2UgPSB3aW5kb3cucGlsbG93Zm9ydD8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2UpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgUHJvbWlzZS5yYWNlKFtcbiAgICAgICAgc3RvcmFnZS5nZXQ8U2F2ZURhdGE+KFNUT1JBR0VfS0VZLCB1bmRlZmluZWQpLFxuICAgICAgICBuZXcgUHJvbWlzZTxudWxsPigocmVzb2x2ZSkgPT4gc2V0VGltZW91dCgoKSA9PiByZXNvbHZlKG51bGwpLCA2MDApKSxcbiAgICAgIF0pO1xuICAgICAgaWYgKHJlc3VsdCkge1xuICAgICAgICByZXR1cm4gc2FuaXRpemVTYXZlKHJlc3VsdCk7XG4gICAgICB9XG4gICAgfSBjYXRjaCB7XG4gICAgICAvLyBGYWxsIHRocm91Z2ggdG8gbG9jYWwvZGVmYXVsdFxuICAgIH1cbiAgfVxuICByZXR1cm4gc2FuaXRpemVTYXZlKHJlYWRMb2NhbEZhbGxiYWNrKCkpO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gcGVyc2lzdFNhdmVEYXRhKGRhdGE6IFNhdmVEYXRhKTogdm9pZCB7XG4gIGNvbnN0IGNsZWFuID0gc2FuaXRpemVTYXZlKGRhdGEpO1xuICBjb25zdCBzdG9yYWdlID0gd2luZG93LnBpbGxvd2ZvcnQ/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlKSB7XG4gICAgc3RvcmFnZS5zZXQoU1RPUkFHRV9LRVksIGNsZWFuKS5jYXRjaCgoKSA9PiB7fSk7XG4gIH0gZWxzZSB7XG4gICAgd3JpdGVMb2NhbEZhbGxiYWNrKGNsZWFuKTtcbiAgfVxufVxuXG5leHBvcnQgZnVuY3Rpb24gcmVnaXN0ZXJBdXRvU2F2ZShnZXRTbmFwc2hvdDogKCkgPT4gU2F2ZURhdGEpOiAoKSA9PiB2b2lkIHtcbiAgY29uc3Qgc3RvcmFnZSA9IHdpbmRvdy5waWxsb3dmb3J0Py5zdG9yYWdlO1xuICBpZiAoc3RvcmFnZT8ub25BdXRvU2F2ZSkge1xuICAgIHJldHVybiBzdG9yYWdlLm9uQXV0b1NhdmUoKCkgPT4gKHsgW1NUT1JBR0VfS0VZXTogc2FuaXRpemVTYXZlKGdldFNuYXBzaG90KCkpIH0pLCB7XG4gICAgICBpbnRlcnZhbE1zOiAxMDAwMCxcbiAgICB9KTtcbiAgfVxuICByZXR1cm4gKCkgPT4ge307XG59XG4iLCAiaW1wb3J0IHsgQXVkaW9TZXR0aW5ncywgR2FtZVN0YXRlU25hcHNob3QsIFBPV0VSVVBfRFVSQVRJT05TLCBQb3dlclVwVHlwZSB9IGZyb20gJy4vdHlwZXMnO1xuXG5leHBvcnQgaW50ZXJmYWNlIFVpQ2FsbGJhY2tzIHtcbiAgb25QbGF5OiAoKSA9PiB2b2lkO1xuICBvblBhdXNlOiAoKSA9PiB2b2lkO1xuICBvblJlc3VtZTogKCkgPT4gdm9pZDtcbiAgb25SZXN0YXJ0OiAoKSA9PiB2b2lkO1xuICBvbk1haW5NZW51OiAoKSA9PiB2b2lkO1xuICBvblNldHRpbmdzQ2hhbmdlOiAobmV4dDogQXVkaW9TZXR0aW5ncykgPT4gdm9pZDtcbiAgb25VaUNsaWNrOiAoKSA9PiB2b2lkO1xufVxuXG5jb25zdCBQT1dFUlVQX01FVEE6IFJlY29yZDxQb3dlclVwVHlwZSwgeyBsYWJlbDogc3RyaW5nOyBjb2xvcjogc3RyaW5nOyBpY29uOiBzdHJpbmcgfT4gPSB7XG4gIG1hZ25ldDogeyBsYWJlbDogJ01BR05FVCcsIGNvbG9yOiAnI2ZmYzgyYycsIGljb246ICdVJyB9LFxuICBzaGllbGQ6IHsgbGFiZWw6ICdTSElFTEQnLCBjb2xvcjogJyMyNmU4ZmYnLCBpY29uOiAnTycgfSxcbiAgYm9vc3Q6IHsgbGFiZWw6ICdCT09TVCcsIGNvbG9yOiAnI2ZmNmUyNCcsIGljb246ICc+PicgfSxcbiAgbXVsdGlwbGllcjogeyBsYWJlbDogJzJYIENPSU5TJywgY29sb3I6ICcjM2JmMDdiJywgaWNvbjogJzJ4JyB9LFxufTtcblxuZXhwb3J0IGNsYXNzIFVJQ29udHJvbGxlciB7XG4gIHByaXZhdGUgdGl0bGVPdmVybGF5OiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBodWRPdmVybGF5OiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBwYXVzZU92ZXJsYXk6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGdhbWVvdmVyT3ZlcmxheTogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgc2V0dGluZ3NPdmVybGF5OiBIVE1MRWxlbWVudDtcblxuICAvLyBUaXRsZSBlbGVtZW50c1xuICBwcml2YXRlIHRpdGxlQmVzdEVsOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSB0aXRsZUNvaW5zRWw6IEhUTUxFbGVtZW50O1xuXG4gIC8vIEhVRCBlbGVtZW50c1xuICBwcml2YXRlIGh1ZERpc3RhbmNlRWw6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGh1ZENvaW5zRWw6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGh1ZE11bHRCYWRnZTogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgaHVkUG93ZXJ1cHNFbDogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgaHVkVG9hc3RFbDogSFRNTEVsZW1lbnQ7XG5cbiAgLy8gR2FtZSBvdmVyIGVsZW1lbnRzXG4gIHByaXZhdGUgZ29EaXN0YW5jZUVsOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBnb0NvaW5zRWw6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGdvQmVzdEVsOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBnb05ld0Jlc3RFbDogSFRNTEVsZW1lbnQ7XG5cbiAgLy8gU2V0dGluZ3MgZWxlbWVudHNcbiAgcHJpdmF0ZSBtdXNpY1NsaWRlcjogSFRNTElucHV0RWxlbWVudDtcbiAgcHJpdmF0ZSBzZnhTbGlkZXI6IEhUTUxJbnB1dEVsZW1lbnQ7XG4gIHByaXZhdGUgbXV0ZUJ0bjogSFRNTEJ1dHRvbkVsZW1lbnQ7XG5cbiAgcHJpdmF0ZSBzZXR0aW5nczogQXVkaW9TZXR0aW5ncztcbiAgcHJpdmF0ZSB0b2FzdFRpbWVvdXQ6IG51bWJlciB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIHNldHRpbmdzUmV0dXJuVG86ICd0aXRsZScgfCAncGF1c2VkJyA9ICd0aXRsZSc7XG5cbiAgY29uc3RydWN0b3IoaW5pdGlhbFNldHRpbmdzOiBBdWRpb1NldHRpbmdzLCBjYjogVWlDYWxsYmFja3MpIHtcbiAgICB0aGlzLnNldHRpbmdzID0geyAuLi5pbml0aWFsU2V0dGluZ3MgfTtcblxuICAgIHRoaXMudGl0bGVPdmVybGF5ID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3NjcmVlbi10aXRsZScpITtcbiAgICB0aGlzLmh1ZE92ZXJsYXkgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLWdhbWVwbGF5JykhO1xuICAgIHRoaXMucGF1c2VPdmVybGF5ID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3NjcmVlbi1wYXVzZScpITtcbiAgICB0aGlzLmdhbWVvdmVyT3ZlcmxheSA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzY3JlZW4tZ2FtZW92ZXInKSE7XG4gICAgdGhpcy5zZXR0aW5nc092ZXJsYXkgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc2NyZWVuLXNldHRpbmdzJykhO1xuXG4gICAgdGhpcy50aXRsZUJlc3RFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd0aXRsZS1iZXN0JykhO1xuICAgIHRoaXMudGl0bGVDb2luc0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3RpdGxlLWNvaW5zJykhO1xuXG4gICAgdGhpcy5odWREaXN0YW5jZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZC1kaXN0YW5jZScpITtcbiAgICB0aGlzLmh1ZENvaW5zRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLWNvaW5zJykhO1xuICAgIHRoaXMuaHVkTXVsdEJhZGdlID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZC1tdWx0LWJhZGdlJykhO1xuICAgIHRoaXMuaHVkUG93ZXJ1cHNFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtcG93ZXJ1cHMnKSE7XG4gICAgdGhpcy5odWRUb2FzdEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2h1ZC10b2FzdCcpITtcblxuICAgIHRoaXMuZ29EaXN0YW5jZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2dvLWRpc3RhbmNlJykhO1xuICAgIHRoaXMuZ29Db2luc0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2dvLWNvaW5zJykhO1xuICAgIHRoaXMuZ29CZXN0RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZ28tYmVzdCcpITtcbiAgICB0aGlzLmdvTmV3QmVzdEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2dvLW5ldy1iZXN0JykhO1xuXG4gICAgdGhpcy5tdXNpY1NsaWRlciA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzbGlkZXItbXVzaWMnKSBhcyBIVE1MSW5wdXRFbGVtZW50O1xuICAgIHRoaXMuc2Z4U2xpZGVyID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3NsaWRlci1zZngnKSBhcyBIVE1MSW5wdXRFbGVtZW50O1xuICAgIHRoaXMubXV0ZUJ0biA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tbXV0ZScpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuXG4gICAgLy8gQmluZCBidXR0b25zXG4gICAgZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1wbGF5JykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICBjYi5vblBsYXkoKTtcbiAgICB9KTtcbiAgICBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXRpdGxlLXNldHRpbmdzJykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICB0aGlzLm9wZW5TZXR0aW5ncygndGl0bGUnKTtcbiAgICB9KTtcbiAgICBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXBhdXNlJykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICBjYi5vblBhdXNlKCk7XG4gICAgfSk7XG4gICAgZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1yZXN1bWUnKSEuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICBjYi5vblVpQ2xpY2soKTtcbiAgICAgIGNiLm9uUmVzdW1lKCk7XG4gICAgfSk7XG4gICAgZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1wYXVzZS1yZXN0YXJ0JykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICBjYi5vblJlc3RhcnQoKTtcbiAgICB9KTtcbiAgICBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXBhdXNlLXNldHRpbmdzJykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICB0aGlzLm9wZW5TZXR0aW5ncygncGF1c2VkJyk7XG4gICAgfSk7XG4gICAgZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1wYXVzZS1tZW51JykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICBjYi5vbk1haW5NZW51KCk7XG4gICAgfSk7XG4gICAgZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1nby1yZXN0YXJ0JykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICBjYi5vblJlc3RhcnQoKTtcbiAgICB9KTtcbiAgICBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLWdvLW1lbnUnKSEuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICBjYi5vblVpQ2xpY2soKTtcbiAgICAgIGNiLm9uTWFpbk1lbnUoKTtcbiAgICB9KTtcbiAgICBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXNldHRpbmdzLWNsb3NlJykhLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgY2Iub25VaUNsaWNrKCk7XG4gICAgICB0aGlzLmNsb3NlU2V0dGluZ3MoKTtcbiAgICB9KTtcblxuICAgIHRoaXMubXVzaWNTbGlkZXIuYWRkRXZlbnRMaXN0ZW5lcignaW5wdXQnLCAoKSA9PiB7XG4gICAgICB0aGlzLnNldHRpbmdzLm11c2ljVm9sdW1lID0gTnVtYmVyKHRoaXMubXVzaWNTbGlkZXIudmFsdWUpIC8gMTAwO1xuICAgICAgaWYgKHRoaXMuc2V0dGluZ3MubXVzaWNWb2x1bWUgPiAwICYmIHRoaXMuc2V0dGluZ3MubXV0ZWQpIHtcbiAgICAgICAgdGhpcy5zZXR0aW5ncy5tdXRlZCA9IGZhbHNlO1xuICAgICAgfVxuICAgICAgdGhpcy5zeW5jU2V0dGluZ3NVaSgpO1xuICAgICAgY2Iub25TZXR0aW5nc0NoYW5nZSh7IC4uLnRoaXMuc2V0dGluZ3MgfSk7XG4gICAgfSk7XG5cbiAgICB0aGlzLnNmeFNsaWRlci5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IHtcbiAgICAgIHRoaXMuc2V0dGluZ3Muc2Z4Vm9sdW1lID0gTnVtYmVyKHRoaXMuc2Z4U2xpZGVyLnZhbHVlKSAvIDEwMDtcbiAgICAgIGlmICh0aGlzLnNldHRpbmdzLnNmeFZvbHVtZSA+IDAgJiYgdGhpcy5zZXR0aW5ncy5tdXRlZCkge1xuICAgICAgICB0aGlzLnNldHRpbmdzLm11dGVkID0gZmFsc2U7XG4gICAgICB9XG4gICAgICB0aGlzLnN5bmNTZXR0aW5nc1VpKCk7XG4gICAgICBjYi5vblNldHRpbmdzQ2hhbmdlKHsgLi4udGhpcy5zZXR0aW5ncyB9KTtcbiAgICB9KTtcblxuICAgIHRoaXMubXV0ZUJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICAgIGNiLm9uVWlDbGljaygpO1xuICAgICAgdGhpcy5zZXR0aW5ncy5tdXRlZCA9ICF0aGlzLnNldHRpbmdzLm11dGVkO1xuICAgICAgdGhpcy5zeW5jU2V0dGluZ3NVaSgpO1xuICAgICAgY2Iub25TZXR0aW5nc0NoYW5nZSh7IC4uLnRoaXMuc2V0dGluZ3MgfSk7XG4gICAgfSk7XG5cbiAgICB0aGlzLnN5bmNTZXR0aW5nc1VpKCk7XG4gIH1cblxuICBwdWJsaWMgYXBwbHlMb2FkZWRTZXR0aW5ncyhzOiBBdWRpb1NldHRpbmdzKTogdm9pZCB7XG4gICAgdGhpcy5zZXR0aW5ncyA9IHsgLi4ucyB9O1xuICAgIHRoaXMuc3luY1NldHRpbmdzVWkoKTtcbiAgfVxuXG4gIHByaXZhdGUgc3luY1NldHRpbmdzVWkoKTogdm9pZCB7XG4gICAgdGhpcy5tdXNpY1NsaWRlci52YWx1ZSA9IFN0cmluZyhNYXRoLnJvdW5kKHRoaXMuc2V0dGluZ3MubXVzaWNWb2x1bWUgKiAxMDApKTtcbiAgICB0aGlzLnNmeFNsaWRlci52YWx1ZSA9IFN0cmluZyhNYXRoLnJvdW5kKHRoaXMuc2V0dGluZ3Muc2Z4Vm9sdW1lICogMTAwKSk7XG4gICAgdGhpcy5tdXRlQnRuLnRleHRDb250ZW50ID0gdGhpcy5zZXR0aW5ncy5tdXRlZCA/ICdTT1VORDogT0ZGJyA6ICdTT1VORDogT04nO1xuICAgIHRoaXMubXV0ZUJ0bi5jbGFzc0xpc3QudG9nZ2xlKCdpcy1tdXRlZCcsIHRoaXMuc2V0dGluZ3MubXV0ZWQpO1xuICB9XG5cbiAgcHJpdmF0ZSBvcGVuU2V0dGluZ3MocmV0dXJuVG86ICd0aXRsZScgfCAncGF1c2VkJyk6IHZvaWQge1xuICAgIHRoaXMuc2V0dGluZ3NSZXR1cm5UbyA9IHJldHVyblRvO1xuICAgIHRoaXMuc2V0dGluZ3NPdmVybGF5LmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpO1xuICAgIGlmIChyZXR1cm5UbyA9PT0gJ3RpdGxlJykgdGhpcy50aXRsZU92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgaWYgKHJldHVyblRvID09PSAncGF1c2VkJykgdGhpcy5wYXVzZU92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gIH1cblxuICBwcml2YXRlIGNsb3NlU2V0dGluZ3MoKTogdm9pZCB7XG4gICAgdGhpcy5zZXR0aW5nc092ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgaWYgKHRoaXMuc2V0dGluZ3NSZXR1cm5UbyA9PT0gJ3RpdGxlJykgdGhpcy50aXRsZU92ZXJsYXkuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJyk7XG4gICAgaWYgKHRoaXMuc2V0dGluZ3NSZXR1cm5UbyA9PT0gJ3BhdXNlZCcpIHRoaXMucGF1c2VPdmVybGF5LmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpO1xuICB9XG5cbiAgcHVibGljIHNob3dUb2FzdCh0ZXh0OiBzdHJpbmcsIGFjY2VudENvbG9yID0gJyNmZmQ4NGQnKTogdm9pZCB7XG4gICAgdGhpcy5odWRUb2FzdEVsLnRleHRDb250ZW50ID0gdGV4dDtcbiAgICB0aGlzLmh1ZFRvYXN0RWwuc3R5bGUuYm9yZGVyQ29sb3IgPSBhY2NlbnRDb2xvcjtcbiAgICB0aGlzLmh1ZFRvYXN0RWwuc3R5bGUuY29sb3IgPSBhY2NlbnRDb2xvcjtcbiAgICB0aGlzLmh1ZFRvYXN0RWwuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJywgJ3RvYXN0LXBvcCcpO1xuICAgIC8vIEZvcmNlIHJlZmxvdyBmb3IgcG9wIGFuaW1hdGlvblxuICAgIHZvaWQgdGhpcy5odWRUb2FzdEVsLm9mZnNldFdpZHRoO1xuICAgIHRoaXMuaHVkVG9hc3RFbC5jbGFzc0xpc3QuYWRkKCd0b2FzdC1wb3AnKTtcbiAgICBpZiAodGhpcy50b2FzdFRpbWVvdXQgIT09IG51bGwpIHtcbiAgICAgIHdpbmRvdy5jbGVhclRpbWVvdXQodGhpcy50b2FzdFRpbWVvdXQpO1xuICAgIH1cbiAgICB0aGlzLnRvYXN0VGltZW91dCA9IHdpbmRvdy5zZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIHRoaXMuaHVkVG9hc3RFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB9LCAxNDAwKTtcbiAgfVxuXG4gIHB1YmxpYyBzeW5jKHN0YXRlOiBHYW1lU3RhdGVTbmFwc2hvdCk6IHZvaWQge1xuICAgIGNvbnN0IGlzU2V0dGluZ3NPcGVuID0gIXRoaXMuc2V0dGluZ3NPdmVybGF5LmNsYXNzTGlzdC5jb250YWlucygnaGlkZGVuJyk7XG5cbiAgICBpZiAoc3RhdGUuc2NyZWVuID09PSAndGl0bGUnKSB7XG4gICAgICBpZiAoIWlzU2V0dGluZ3NPcGVuKSB0aGlzLnRpdGxlT3ZlcmxheS5jbGFzc0xpc3QucmVtb3ZlKCdoaWRkZW4nKTtcbiAgICAgIHRoaXMuaHVkT3ZlcmxheS5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICAgIHRoaXMucGF1c2VPdmVybGF5LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5nYW1lb3Zlck92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgICB0aGlzLnRpdGxlQmVzdEVsLnRleHRDb250ZW50ID0gYCR7c3RhdGUuYmVzdERpc3RhbmNlfW1gO1xuICAgICAgdGhpcy50aXRsZUNvaW5zRWwudGV4dENvbnRlbnQgPSBTdHJpbmcoc3RhdGUudG90YWxDb2lucyk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgaWYgKHN0YXRlLnNjcmVlbiA9PT0gJ3BsYXlpbmcnKSB7XG4gICAgICB0aGlzLnRpdGxlT3ZlcmxheS5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICAgIHRoaXMuc2V0dGluZ3NPdmVybGF5LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5wYXVzZU92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgICB0aGlzLmdhbWVvdmVyT3ZlcmxheS5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICAgIHRoaXMuaHVkT3ZlcmxheS5jbGFzc0xpc3QucmVtb3ZlKCdoaWRkZW4nKTtcbiAgICB9IGVsc2UgaWYgKHN0YXRlLnNjcmVlbiA9PT0gJ3BhdXNlZCcpIHtcbiAgICAgIHRoaXMudGl0bGVPdmVybGF5LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5odWRPdmVybGF5LmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5nYW1lb3Zlck92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgICBpZiAoIWlzU2V0dGluZ3NPcGVuKSB0aGlzLnBhdXNlT3ZlcmxheS5jbGFzc0xpc3QucmVtb3ZlKCdoaWRkZW4nKTtcbiAgICB9IGVsc2UgaWYgKHN0YXRlLnNjcmVlbiA9PT0gJ2dhbWVvdmVyJykge1xuICAgICAgdGhpcy50aXRsZU92ZXJsYXkuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgICB0aGlzLnNldHRpbmdzT3ZlcmxheS5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICAgIHRoaXMucGF1c2VPdmVybGF5LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5odWRPdmVybGF5LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgdGhpcy5nYW1lb3Zlck92ZXJsYXkuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJyk7XG5cbiAgICAgIHRoaXMuZ29EaXN0YW5jZUVsLnRleHRDb250ZW50ID0gYCR7c3RhdGUuc2NvcmV9bWA7XG4gICAgICB0aGlzLmdvQ29pbnNFbC50ZXh0Q29udGVudCA9IFN0cmluZyhzdGF0ZS5jb2lucyk7XG4gICAgICB0aGlzLmdvQmVzdEVsLnRleHRDb250ZW50ID0gYCR7c3RhdGUuYmVzdERpc3RhbmNlfW1gO1xuICAgICAgdGhpcy5nb05ld0Jlc3RFbC5jbGFzc0xpc3QudG9nZ2xlKCdoaWRkZW4nLCAhc3RhdGUuaXNOZXdCZXN0KTtcbiAgICAgIHJldHVybjtcbiAgICB9XG5cbiAgICAvLyBVcGRhdGUgbGl2ZSBIVUQgY291bnRlcnNcbiAgICB0aGlzLmh1ZERpc3RhbmNlRWwudGV4dENvbnRlbnQgPSBgJHtzdGF0ZS5zY29yZX1tYDtcbiAgICB0aGlzLmh1ZENvaW5zRWwudGV4dENvbnRlbnQgPSBTdHJpbmcoc3RhdGUuY29pbnMpO1xuICAgIHRoaXMuaHVkTXVsdEJhZGdlLmNsYXNzTGlzdC50b2dnbGUoJ2hpZGRlbicsIHN0YXRlLnBvd2VyVXBzLm11bHRpcGxpZXIgPD0gMCk7XG5cbiAgICAvLyBSZW5kZXIgYWN0aXZlIHBvd2VyLXVwIGJhcnNcbiAgICBjb25zdCBhY3RpdmVUeXBlcyA9IChPYmplY3Qua2V5cyhzdGF0ZS5wb3dlclVwcykgYXMgUG93ZXJVcFR5cGVbXSkuZmlsdGVyKFxuICAgICAgKGspID0+IHN0YXRlLnBvd2VyVXBzW2tdID4gMFxuICAgICk7XG4gICAgaWYgKGFjdGl2ZVR5cGVzLmxlbmd0aCA9PT0gMCkge1xuICAgICAgaWYgKHRoaXMuaHVkUG93ZXJ1cHNFbC5jaGlsZEVsZW1lbnRDb3VudCA+IDApIHtcbiAgICAgICAgdGhpcy5odWRQb3dlcnVwc0VsLmlubmVySFRNTCA9ICcnO1xuICAgICAgfVxuICAgIH0gZWxzZSB7XG4gICAgICB0aGlzLmh1ZFBvd2VydXBzRWwuaW5uZXJIVE1MID0gYWN0aXZlVHlwZXNcbiAgICAgICAgLm1hcCgodHlwZSkgPT4ge1xuICAgICAgICAgIGNvbnN0IG1ldGEgPSBQT1dFUlVQX01FVEFbdHlwZV07XG4gICAgICAgICAgY29uc3QgcmVtID0gc3RhdGUucG93ZXJVcHNbdHlwZV07XG4gICAgICAgICAgY29uc3QgcGN0ID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMTAwLCAocmVtIC8gUE9XRVJVUF9EVVJBVElPTlNbdHlwZV0pICogMTAwKSk7XG4gICAgICAgICAgcmV0dXJuIGBcbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJwdS1waWxsXCIgc3R5bGU9XCItLXB1LWNvbG9yOiR7bWV0YS5jb2xvcn1cIj5cbiAgICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJwdS1iYWRnZVwiPiR7bWV0YS5pY29ufTwvc3Bhbj5cbiAgICAgICAgICAgICAgPGRpdiBjbGFzcz1cInB1LWluZm9cIj5cbiAgICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwicHUtbGFiZWxcIj4ke21ldGEubGFiZWx9PC9kaXY+XG4gICAgICAgICAgICAgICAgPGRpdiBjbGFzcz1cInB1LWJhclwiPjxkaXYgY2xhc3M9XCJwdS1maWxsXCIgc3R5bGU9XCJ3aWR0aDoke3BjdC50b0ZpeGVkKDEpfSVcIj48L2Rpdj48L2Rpdj5cbiAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICBgO1xuICAgICAgICB9KVxuICAgICAgICAuam9pbignJyk7XG4gICAgfVxuICB9XG59XG4iLCAiaW1wb3J0ICogYXMgVEhSRUUgZnJvbSAndGhyZWUnO1xuaW1wb3J0IHsgR0xURkxvYWRlciB9IGZyb20gJ3RocmVlL2FkZG9ucy9sb2FkZXJzL0dMVEZMb2FkZXIuanMnO1xuaW1wb3J0IHsgQmlvbWVUeXBlLCBDSFVOS19MRU5HVEgsIExBTkVfV0lEVEgsIFRSQUNLX1dJRFRIIH0gZnJvbSAnLi90eXBlcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgV29ybGRUZXh0dXJlcyB7XG4gIHRlbXBsZVN0b25lOiBUSFJFRS5UZXh0dXJlO1xuICB0ZW1wbGVTdG9uZU5vcm1hbDogVEhSRUUuVGV4dHVyZTtcbiAgdGVtcGxlU3RvbmVSb3VnaG5lc3M6IFRIUkVFLlRleHR1cmU7XG4gIHdvb2RQbGFua3M6IFRIUkVFLlRleHR1cmU7XG4gIGp1bmdsZUZvbGlhZ2U6IFRIUkVFLlRleHR1cmU7XG4gIG1vc3NSb2NrOiBUSFJFRS5UZXh0dXJlO1xuICBtb3NzUm9ja05vcm1hbDogVEhSRUUuVGV4dHVyZTtcbiAgbW9zc1JvY2tSb3VnaG5lc3M6IFRIUkVFLlRleHR1cmU7XG59XG5cbmludGVyZmFjZSBUcmFja0NodW5rIHtcbiAgZ3JvdXA6IFRIUkVFLkdyb3VwO1xuICB6OiBudW1iZXI7XG4gIGJpb21lOiBCaW9tZVR5cGU7XG4gIHN3YXlJdGVtczogVEhSRUUuT2JqZWN0M0RbXTtcbiAgd2F0ZXJNZXNoZXM6IFRIUkVFLk1lc2hbXTtcbiAgZmxhbWVNZXNoZXM6IFRIUkVFLk1lc2hbXTtcbiAgbWlzdE1lc2hlczogVEhSRUUuTWVzaFtdO1xufVxuXG5jb25zdCBDSFVOS19DT1VOVCA9IDk7XG5jb25zdCBCSU9NRV9PUkRFUjogQmlvbWVUeXBlW10gPSBbXG4gICd0ZW1wbGVfcm9hZCcsXG4gICdyb3BlX2JyaWRnZScsXG4gICd3YXRlcmZhbGxfZ29yZ2UnLFxuICAncnVpbl9jYXZlcm4nLFxuXTtcblxuZXhwb3J0IGNsYXNzIFdvcmxkTWFuYWdlciB7XG4gIHB1YmxpYyByZWFkb25seSBncm91cCA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICBwcml2YXRlIGNodW5rczogVHJhY2tDaHVua1tdID0gW107XG4gIHByaXZhdGUgYXJjaFRlbXBsYXRlOiBUSFJFRS5PYmplY3QzRCB8IG51bGwgPSBudWxsO1xuICBwcml2YXRlIHRleHR1cmVzOiBXb3JsZFRleHR1cmVzO1xuXG4gIC8vIFNoYXJlZCBtYXRlcmlhbHNcbiAgcHJpdmF0ZSBzdG9uZVJvYWRNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIHN0b25lQ3VyYk1hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgd29vZEJyaWRnZU1hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgbW9zc1JvY2tNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIGZvbGlhZ2VNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIGJhcmtNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuICBwcml2YXRlIHdhdGVyTWF0OiBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbDtcbiAgcHJpdmF0ZSBtaXN0TWF0OiBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbDtcbiAgcHJpdmF0ZSBydW5lR2xvd01hdDogVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWw7XG4gIHByaXZhdGUgZmxhbWVNYXQ6IFRIUkVFLk1lc2hCYXNpY01hdGVyaWFsO1xuICBwcml2YXRlIHJvcGVNYXQ6IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsO1xuXG4gIC8vIFNoYXJlZCBnZW9tZXRyaWVzXG4gIHByaXZhdGUgdHJ1bmtHZW86IFRIUkVFLkN5bGluZGVyR2VvbWV0cnk7XG4gIHByaXZhdGUgZnJvbmRHZW86IFRIUkVFLkNvbmVHZW9tZXRyeTtcbiAgcHJpdmF0ZSBidXNoR2VvOiBUSFJFRS5Eb2RlY2FoZWRyb25HZW9tZXRyeTtcbiAgcHJpdmF0ZSBjbGlmZkdlbzogVEhSRUUuRG9kZWNhaGVkcm9uR2VvbWV0cnk7XG5cbiAgLy8gQW1iaWVudCBmaXJlZmxpZXMgLyBqdW5nbGUgc3BvcmVzXG4gIHByaXZhdGUgc3BvcmVQb2ludHM6IFRIUkVFLlBvaW50cztcbiAgcHJpdmF0ZSBzcG9yZVBvc2l0aW9uczogRmxvYXQzMkFycmF5O1xuICBwcml2YXRlIGNodW5rQ291bnRlciA9IDA7XG5cbiAgY29uc3RydWN0b3IodGV4dHVyZXM6IFdvcmxkVGV4dHVyZXMpIHtcbiAgICB0aGlzLnRleHR1cmVzID0gdGV4dHVyZXM7XG5cbiAgICBjb25zdCBzdG9uZVJvYWRUZXggPSB0ZXh0dXJlcy50ZW1wbGVTdG9uZS5jbG9uZSgpO1xuICAgIHN0b25lUm9hZFRleC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgc3RvbmVSb2FkVGV4LndyYXBTID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgc3RvbmVSb2FkVGV4LndyYXBUID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgc3RvbmVSb2FkVGV4LnJlcGVhdC5zZXQoMiwgNik7XG4gICAgc3RvbmVSb2FkVGV4LmNvbG9yU3BhY2UgPSBUSFJFRS5TUkdCQ29sb3JTcGFjZTtcblxuICAgIGNvbnN0IHN0b25lUm9hZE5vcm0gPSB0ZXh0dXJlcy50ZW1wbGVTdG9uZU5vcm1hbC5jbG9uZSgpO1xuICAgIHN0b25lUm9hZE5vcm0ubmVlZHNVcGRhdGUgPSB0cnVlO1xuICAgIHN0b25lUm9hZE5vcm0ud3JhcFMgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICBzdG9uZVJvYWROb3JtLndyYXBUID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgc3RvbmVSb2FkTm9ybS5yZXBlYXQuc2V0KDIsIDYpO1xuXG4gICAgY29uc3Qgc3RvbmVSb2FkUm91Z2ggPSB0ZXh0dXJlcy50ZW1wbGVTdG9uZVJvdWdobmVzcy5jbG9uZSgpO1xuICAgIHN0b25lUm9hZFJvdWdoLm5lZWRzVXBkYXRlID0gdHJ1ZTtcbiAgICBzdG9uZVJvYWRSb3VnaC53cmFwUyA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIHN0b25lUm9hZFJvdWdoLndyYXBUID0gVEhSRUUuUmVwZWF0V3JhcHBpbmc7XG4gICAgc3RvbmVSb2FkUm91Z2gucmVwZWF0LnNldCgyLCA2KTtcblxuICAgIHRoaXMuc3RvbmVSb2FkTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogc3RvbmVSb2FkVGV4LFxuICAgICAgbm9ybWFsTWFwOiBzdG9uZVJvYWROb3JtLFxuICAgICAgcm91Z2huZXNzTWFwOiBzdG9uZVJvYWRSb3VnaCxcbiAgICAgIHJvdWdobmVzczogMC44NSxcbiAgICAgIG1ldGFsbmVzczogMC4wNSxcbiAgICB9KTtcblxuICAgIHRoaXMuc3RvbmVDdXJiTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogdGV4dHVyZXMubW9zc1JvY2ssXG4gICAgICBub3JtYWxNYXA6IHRleHR1cmVzLm1vc3NSb2NrTm9ybWFsLFxuICAgICAgcm91Z2huZXNzTWFwOiB0ZXh0dXJlcy5tb3NzUm9ja1JvdWdobmVzcyxcbiAgICAgIHJvdWdobmVzczogMC44OCxcbiAgICAgIGNvbG9yOiAweGMyY2FiOCxcbiAgICB9KTtcblxuICAgIGNvbnN0IHdvb2RUZXggPSB0ZXh0dXJlcy53b29kUGxhbmtzLmNsb25lKCk7XG4gICAgd29vZFRleC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgd29vZFRleC53cmFwUyA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIHdvb2RUZXgud3JhcFQgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB3b29kVGV4LnJlcGVhdC5zZXQoMiwgNik7XG4gICAgd29vZFRleC5jb2xvclNwYWNlID0gVEhSRUUuU1JHQkNvbG9yU3BhY2U7XG5cbiAgICB0aGlzLndvb2RCcmlkZ2VNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgbWFwOiB3b29kVGV4LFxuICAgICAgcm91Z2huZXNzOiAwLjgyLFxuICAgICAgbWV0YWxuZXNzOiAwLjA1LFxuICAgIH0pO1xuXG4gICAgdGhpcy5tb3NzUm9ja01hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBtYXA6IHRleHR1cmVzLm1vc3NSb2NrLFxuICAgICAgbm9ybWFsTWFwOiB0ZXh0dXJlcy5tb3NzUm9ja05vcm1hbCxcbiAgICAgIHJvdWdobmVzczogMC45LFxuICAgICAgY29sb3I6IDB4OWFhODkyLFxuICAgIH0pO1xuXG4gICAgdGhpcy5mb2xpYWdlTWF0ID0gbmV3IFRIUkVFLk1lc2hTdGFuZGFyZE1hdGVyaWFsKHtcbiAgICAgIG1hcDogdGV4dHVyZXMuanVuZ2xlRm9saWFnZSxcbiAgICAgIHJvdWdobmVzczogMC43MixcbiAgICAgIGNvbG9yOiAweDhlZTI3YSxcbiAgICB9KTtcblxuICAgIHRoaXMuYmFya01hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBtYXA6IHRleHR1cmVzLndvb2RQbGFua3MsXG4gICAgICByb3VnaG5lc3M6IDAuOSxcbiAgICAgIGNvbG9yOiAweDZiNDcyYixcbiAgICB9KTtcblxuICAgIC8vIFByb2NlZHVyYWwgd2F0ZXIgdGV4dHVyZSBmb3Igc2Nyb2xsaW5nIHdhdGVyZmFsbFxuICAgIGNvbnN0IHdhdGVyQ2FudmFzID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnY2FudmFzJyk7XG4gICAgd2F0ZXJDYW52YXMud2lkdGggPSAxMjg7XG4gICAgd2F0ZXJDYW52YXMuaGVpZ2h0ID0gMTI4O1xuICAgIGNvbnN0IHdjdHggPSB3YXRlckNhbnZhcy5nZXRDb250ZXh0KCcyZCcpITtcbiAgICBjb25zdCBncmFkID0gd2N0eC5jcmVhdGVMaW5lYXJHcmFkaWVudCgwLCAwLCAxMjgsIDApO1xuICAgIGdyYWQuYWRkQ29sb3JTdG9wKDAsICcjMWZhOGI4Jyk7XG4gICAgZ3JhZC5hZGRDb2xvclN0b3AoMC4zLCAnIzVjZTZmMicpO1xuICAgIGdyYWQuYWRkQ29sb3JTdG9wKDAuNTUsICcjYzhmYmZmJyk7XG4gICAgZ3JhZC5hZGRDb2xvclN0b3AoMC44LCAnIzM4YzhkOCcpO1xuICAgIGdyYWQuYWRkQ29sb3JTdG9wKDEsICcjMWZhOGI4Jyk7XG4gICAgd2N0eC5maWxsU3R5bGUgPSBncmFkO1xuICAgIHdjdHguZmlsbFJlY3QoMCwgMCwgMTI4LCAxMjgpO1xuICAgIHdjdHguZmlsbFN0eWxlID0gJ3JnYmEoMjU1LDI1NSwyNTUsMC40MiknO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgMTg7IGkrKykge1xuICAgICAgd2N0eC5maWxsUmVjdCgoaSAqIDE5KSAlIDEyMCwgKGkgKiAyOSkgJSAxMjAsIDYsIDM2KTtcbiAgICB9XG4gICAgY29uc3Qgd2F0ZXJUZXggPSBuZXcgVEhSRUUuQ2FudmFzVGV4dHVyZSh3YXRlckNhbnZhcyk7XG4gICAgd2F0ZXJUZXgud3JhcFMgPSBUSFJFRS5SZXBlYXRXcmFwcGluZztcbiAgICB3YXRlclRleC53cmFwVCA9IFRIUkVFLlJlcGVhdFdyYXBwaW5nO1xuICAgIHdhdGVyVGV4LnJlcGVhdC5zZXQoMSwgMyk7XG4gICAgd2F0ZXJUZXguY29sb3JTcGFjZSA9IFRIUkVFLlNSR0JDb2xvclNwYWNlO1xuXG4gICAgdGhpcy53YXRlck1hdCA9IG5ldyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbCh7XG4gICAgICBtYXA6IHdhdGVyVGV4LFxuICAgICAgY29sb3I6IDB4N2VmM2ZmLFxuICAgICAgZW1pc3NpdmU6IDB4MTY2YzdhLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDAuNSxcbiAgICAgIHRyYW5zcGFyZW50OiB0cnVlLFxuICAgICAgb3BhY2l0eTogMC44NixcbiAgICAgIHJvdWdobmVzczogMC4xNSxcbiAgICB9KTtcblxuICAgIHRoaXMubWlzdE1hdCA9IG5ldyBUSFJFRS5NZXNoQmFzaWNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhkZmY4ZjIsXG4gICAgICB0cmFuc3BhcmVudDogdHJ1ZSxcbiAgICAgIG9wYWNpdHk6IDAuMjgsXG4gICAgICBkZXB0aFdyaXRlOiBmYWxzZSxcbiAgICB9KTtcblxuICAgIHRoaXMucnVuZUdsb3dNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4MjJmNWM1LFxuICAgICAgZW1pc3NpdmU6IDB4MThlMGIwLFxuICAgICAgZW1pc3NpdmVJbnRlbnNpdHk6IDIuMCxcbiAgICAgIHJvdWdobmVzczogMC4yNSxcbiAgICB9KTtcblxuICAgIHRoaXMuZmxhbWVNYXQgPSBuZXcgVEhSRUUuTWVzaEJhc2ljTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4ZmY5YTIyLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjksXG4gICAgfSk7XG5cbiAgICB0aGlzLnJvcGVNYXQgPSBuZXcgVEhSRUUuTWVzaFN0YW5kYXJkTWF0ZXJpYWwoe1xuICAgICAgY29sb3I6IDB4YjY4ZDUyLFxuICAgICAgcm91Z2huZXNzOiAwLjkyLFxuICAgIH0pO1xuXG4gICAgdGhpcy50cnVua0dlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMjQsIDAuNDIsIDYuMiwgOCk7XG4gICAgdGhpcy5mcm9uZEdlbyA9IG5ldyBUSFJFRS5Db25lR2VvbWV0cnkoMi4xLCAzLjIsIDcpO1xuICAgIHRoaXMuYnVzaEdlbyA9IG5ldyBUSFJFRS5Eb2RlY2FoZWRyb25HZW9tZXRyeSgxLjQsIDEpO1xuICAgIHRoaXMuY2xpZmZHZW8gPSBuZXcgVEhSRUUuRG9kZWNhaGVkcm9uR2VvbWV0cnkoNC41LCAxKTtcblxuICAgIC8vIEZsb2F0aW5nIHN1bmxpdCBqdW5nbGUgc3BvcmVzIC8gZmlyZWZsaWVzXG4gICAgY29uc3Qgc3BvcmVDb3VudCA9IDExMDtcbiAgICB0aGlzLnNwb3JlUG9zaXRpb25zID0gbmV3IEZsb2F0MzJBcnJheShzcG9yZUNvdW50ICogMyk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCBzcG9yZUNvdW50OyBpKyspIHtcbiAgICAgIHRoaXMuc3BvcmVQb3NpdGlvbnNbaSAqIDNdID0gKE1hdGgucmFuZG9tKCkgLSAwLjUpICogMjY7XG4gICAgICB0aGlzLnNwb3JlUG9zaXRpb25zW2kgKiAzICsgMV0gPSAwLjggKyBNYXRoLnJhbmRvbSgpICogOC41O1xuICAgICAgdGhpcy5zcG9yZVBvc2l0aW9uc1tpICogMyArIDJdID0gMTAgLSBNYXRoLnJhbmRvbSgpICogMTQ1O1xuICAgIH1cbiAgICBjb25zdCBzcG9yZUdlbyA9IG5ldyBUSFJFRS5CdWZmZXJHZW9tZXRyeSgpO1xuICAgIHNwb3JlR2VvLnNldEF0dHJpYnV0ZSgncG9zaXRpb24nLCBuZXcgVEhSRUUuQnVmZmVyQXR0cmlidXRlKHRoaXMuc3BvcmVQb3NpdGlvbnMsIDMpKTtcbiAgICBjb25zdCBzcG9yZU1hdCA9IG5ldyBUSFJFRS5Qb2ludHNNYXRlcmlhbCh7XG4gICAgICBjb2xvcjogMHhmZmYzYTgsXG4gICAgICBzaXplOiAwLjIyLFxuICAgICAgdHJhbnNwYXJlbnQ6IHRydWUsXG4gICAgICBvcGFjaXR5OiAwLjgyLFxuICAgICAgZGVwdGhXcml0ZTogZmFsc2UsXG4gICAgfSk7XG4gICAgdGhpcy5zcG9yZVBvaW50cyA9IG5ldyBUSFJFRS5Qb2ludHMoc3BvcmVHZW8sIHNwb3JlTWF0KTtcbiAgICB0aGlzLmdyb3VwLmFkZCh0aGlzLnNwb3JlUG9pbnRzKTtcbiAgfVxuXG4gIHB1YmxpYyBhc3luYyBsb2FkQXNzZXRzKGxvYWRlcjogR0xURkxvYWRlcik6IFByb21pc2U8dm9pZD4ge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBnbHRmID0gYXdhaXQgbG9hZGVyLmxvYWRBc3luYygnYXNzZXRzL21vZGVscy90ZW1wbGVfYXJjaC5nbGInKTtcbiAgICAgIGNvbnN0IGFyY2ggPSBnbHRmLnNjZW5lO1xuICAgICAgYXJjaC50cmF2ZXJzZSgob2JqKSA9PiB7XG4gICAgICAgIGlmICgob2JqIGFzIFRIUkVFLk1lc2gpLmlzTWVzaCkge1xuICAgICAgICAgIGNvbnN0IG0gPSBvYmogYXMgVEhSRUUuTWVzaDtcbiAgICAgICAgICBtLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICAgIG0ucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgICAgICAgY29uc3QgbWF0ID0gbS5tYXRlcmlhbCBhcyBUSFJFRS5NZXNoU3RhbmRhcmRNYXRlcmlhbDtcbiAgICAgICAgICBpZiAobWF0ICYmIG1hdC5uYW1lID09PSAnQXJjaFN0b25lJykge1xuICAgICAgICAgICAgbWF0Lm1hcCA9IHRoaXMudGV4dHVyZXMudGVtcGxlU3RvbmU7XG4gICAgICAgICAgICBtYXQubm9ybWFsTWFwID0gdGhpcy50ZXh0dXJlcy50ZW1wbGVTdG9uZU5vcm1hbDtcbiAgICAgICAgICAgIG1hdC5uZWVkc1VwZGF0ZSA9IHRydWU7XG4gICAgICAgICAgfSBlbHNlIGlmIChtYXQgJiYgbWF0Lm5hbWUgPT09ICdBcmNoRGFyaycpIHtcbiAgICAgICAgICAgIG1hdC5tYXAgPSB0aGlzLnRleHR1cmVzLm1vc3NSb2NrO1xuICAgICAgICAgICAgbWF0Lm5vcm1hbE1hcCA9IHRoaXMudGV4dHVyZXMubW9zc1JvY2tOb3JtYWw7XG4gICAgICAgICAgICBtYXQubmVlZHNVcGRhdGUgPSB0cnVlO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfSk7XG4gICAgICB0aGlzLmFyY2hUZW1wbGF0ZSA9IGFyY2g7XG4gICAgfSBjYXRjaCB7XG4gICAgICB0aGlzLmFyY2hUZW1wbGF0ZSA9IG51bGw7XG4gICAgfVxuXG4gICAgdGhpcy5yZWJ1aWxkSW5pdGlhbENodW5rcygpO1xuICB9XG5cbiAgcHJpdmF0ZSBnZXRCaW9tZUZvckluZGV4KGluZGV4OiBudW1iZXIpOiBCaW9tZVR5cGUge1xuICAgIC8vIFJvdGF0ZSBiaW9tZSBldmVyeSA3IGNodW5rcyAofjE2OG0pXG4gICAgY29uc3QgY3ljbGUgPSBNYXRoLmZsb29yKGluZGV4IC8gNykgJSBCSU9NRV9PUkRFUi5sZW5ndGg7XG4gICAgcmV0dXJuIEJJT01FX09SREVSW2N5Y2xlXTtcbiAgfVxuXG4gIHB1YmxpYyBnZXRDdXJyZW50QmlvbWUoKTogQmlvbWVUeXBlIHtcbiAgICAvLyBSZXR1cm4gYmlvbWUgb2YgY2h1bmsgY292ZXJpbmcgeiA9IDBcbiAgICBmb3IgKGNvbnN0IGMgb2YgdGhpcy5jaHVua3MpIHtcbiAgICAgIGlmIChjLnogPj0gLUNIVU5LX0xFTkdUSCAqIDAuNSAmJiBjLnogPD0gQ0hVTktfTEVOR1RIICogMC41KSB7XG4gICAgICAgIHJldHVybiBjLmJpb21lO1xuICAgICAgfVxuICAgIH1cbiAgICByZXR1cm4gJ3RlbXBsZV9yb2FkJztcbiAgfVxuXG4gIHB1YmxpYyByZWJ1aWxkSW5pdGlhbENodW5rcygpOiB2b2lkIHtcbiAgICBmb3IgKGNvbnN0IGMgb2YgdGhpcy5jaHVua3MpIHtcbiAgICAgIHRoaXMuZ3JvdXAucmVtb3ZlKGMuZ3JvdXApO1xuICAgIH1cbiAgICB0aGlzLmNodW5rcyA9IFtdO1xuICAgIHRoaXMuY2h1bmtDb3VudGVyID0gMDtcblxuICAgIC8vIFBsYWNlIGNodW5rcyBmcm9tIHogPSArQ0hVTktfTEVOR1RIIGJlaGluZCBwbGF5ZXIgYWxsIHRoZSB3YXkgdG8gLTE2OG0gYWhlYWRcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IENIVU5LX0NPVU5UOyBpKyspIHtcbiAgICAgIGNvbnN0IHogPSBDSFVOS19MRU5HVEggLSBpICogQ0hVTktfTEVOR1RIO1xuICAgICAgY29uc3QgYmlvbWUgPSBpIDwgMiA/ICd0ZW1wbGVfcm9hZCcgOiB0aGlzLmdldEJpb21lRm9ySW5kZXgodGhpcy5jaHVua0NvdW50ZXIpO1xuICAgICAgY29uc3QgY2h1bmsgPSB0aGlzLmNyZWF0ZUNodW5rKHosIGJpb21lLCB0aGlzLmNodW5rQ291bnRlcik7XG4gICAgICB0aGlzLmNodW5rQ291bnRlcisrO1xuICAgICAgdGhpcy5jaHVua3MucHVzaChjaHVuayk7XG4gICAgICB0aGlzLmdyb3VwLmFkZChjaHVuay5ncm91cCk7XG4gICAgfVxuICB9XG5cbiAgcHJpdmF0ZSBjcmVhdGVQYWxtVHJlZSh4OiBudW1iZXIsIHo6IG51bWJlciwgc2NhbGU6IG51bWJlcik6IFRIUkVFLkdyb3VwIHtcbiAgICBjb25zdCBnID0gbmV3IFRIUkVFLkdyb3VwKCk7XG4gICAgZy5wb3NpdGlvbi5zZXQoeCwgMCwgeik7XG4gICAgY29uc3QgdHJ1bmsgPSBuZXcgVEhSRUUuTWVzaCh0aGlzLnRydW5rR2VvLCB0aGlzLmJhcmtNYXQpO1xuICAgIHRydW5rLnBvc2l0aW9uLnkgPSAzLjAgKiBzY2FsZTtcbiAgICB0cnVuay5zY2FsZS5zZXQoc2NhbGUsIHNjYWxlLCBzY2FsZSk7XG4gICAgdHJ1bmsucm90YXRpb24ueiA9ICh4IDwgMCA/IC0xIDogMSkgKiAwLjEyO1xuICAgIHRydW5rLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgIGcuYWRkKHRydW5rKTtcblxuICAgIGNvbnN0IGNhbm9weSA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICAgIGNhbm9weS5wb3NpdGlvbi5zZXQoKHggPCAwID8gMC4zNSA6IC0wLjM1KSAqIHNjYWxlLCA1LjggKiBzY2FsZSwgMCk7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCA0OyBpKyspIHtcbiAgICAgIGNvbnN0IGZyb25kID0gbmV3IFRIUkVFLk1lc2godGhpcy5mcm9uZEdlbywgdGhpcy5mb2xpYWdlTWF0KTtcbiAgICAgIGNvbnN0IGFuZyA9IChpIC8gNCkgKiBNYXRoLlBJICogMiArIDAuNDtcbiAgICAgIGZyb25kLnNjYWxlLnNldChzY2FsZSAqIDAuOSwgc2NhbGUgKiAwLjcyLCBzY2FsZSAqIDAuOSk7XG4gICAgICBmcm9uZC5wb3NpdGlvbi5zZXQoTWF0aC5jb3MoYW5nKSAqIDAuOSAqIHNjYWxlLCAwLjIgKiBzY2FsZSwgTWF0aC5zaW4oYW5nKSAqIDAuOSAqIHNjYWxlKTtcbiAgICAgIGZyb25kLnJvdGF0aW9uLnogPSBNYXRoLmNvcyhhbmcpICogMC41NTtcbiAgICAgIGZyb25kLnJvdGF0aW9uLnggPSBNYXRoLnNpbihhbmcpICogMC41NTtcbiAgICAgIGNhbm9weS5hZGQoZnJvbmQpO1xuICAgIH1cbiAgICBnLmFkZChjYW5vcHkpO1xuICAgIGcudXNlckRhdGEuY2Fub3B5ID0gY2Fub3B5O1xuICAgIHJldHVybiBnO1xuICB9XG5cbiAgcHJpdmF0ZSBjcmVhdGVDaHVuayh6UG9zOiBudW1iZXIsIGJpb21lOiBCaW9tZVR5cGUsIGlkeDogbnVtYmVyKTogVHJhY2tDaHVuayB7XG4gICAgY29uc3QgZyA9IG5ldyBUSFJFRS5Hcm91cCgpO1xuICAgIGcucG9zaXRpb24ueiA9IHpQb3M7XG4gICAgY29uc3Qgc3dheUl0ZW1zOiBUSFJFRS5PYmplY3QzRFtdID0gW107XG4gICAgY29uc3Qgd2F0ZXJNZXNoZXM6IFRIUkVFLk1lc2hbXSA9IFtdO1xuICAgIGNvbnN0IGZsYW1lTWVzaGVzOiBUSFJFRS5NZXNoW10gPSBbXTtcbiAgICBjb25zdCBtaXN0TWVzaGVzOiBUSFJFRS5NZXNoW10gPSBbXTtcblxuICAgIGNvbnN0IGlzQnJpZGdlID0gYmlvbWUgPT09ICdyb3BlX2JyaWRnZSc7XG5cbiAgICAvLyAxLiBNYWluIFJ1bm5pbmcgU3VyZmFjZVxuICAgIGNvbnN0IGRlY2tHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoVFJBQ0tfV0lEVEgsIGlzQnJpZGdlID8gMC40NSA6IDEuMiwgQ0hVTktfTEVOR1RIKTtcbiAgICBjb25zdCBkZWNrID0gbmV3IFRIUkVFLk1lc2goZGVja0dlbywgaXNCcmlkZ2UgPyB0aGlzLndvb2RCcmlkZ2VNYXQgOiB0aGlzLnN0b25lUm9hZE1hdCk7XG4gICAgZGVjay5wb3NpdGlvbi55ID0gaXNCcmlkZ2UgPyAtMC4yMjUgOiAtMC42O1xuICAgIGRlY2sucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgZy5hZGQoZGVjayk7XG5cbiAgICAvLyBTdWJ0bGUgY2FydmVkIGxhbmUgZGl2aWRlciBzdHJpcHMgc28gMyBsYW5lcyByZWFkIGVmZm9ydGxlc3NseVxuICAgIGNvbnN0IGRpdmlkZXJHZW8gPSBuZXcgVEhSRUUuQm94R2VvbWV0cnkoMC4xNCwgMC4wNCwgQ0hVTktfTEVOR1RIKTtcbiAgICBjb25zdCBkaXZpZGVyTWF0ID0gaXNCcmlkZ2UgPyB0aGlzLnJvcGVNYXQgOiB0aGlzLnN0b25lQ3VyYk1hdDtcbiAgICBmb3IgKGNvbnN0IGx4IG9mIFstTEFORV9XSURUSCAqIDAuNSwgTEFORV9XSURUSCAqIDAuNV0pIHtcbiAgICAgIGNvbnN0IHN0cmlwID0gbmV3IFRIUkVFLk1lc2goZGl2aWRlckdlbywgZGl2aWRlck1hdCk7XG4gICAgICBzdHJpcC5wb3NpdGlvbi5zZXQobHgsIDAuMDEsIDApO1xuICAgICAgc3RyaXAucmVjZWl2ZVNoYWRvdyA9IHRydWU7XG4gICAgICBnLmFkZChzdHJpcCk7XG4gICAgfVxuXG4gICAgLy8gMi4gU2lkZSBDdXJicyBvciBSb3BlIEJyaWRnZSBSYWlsaW5nc1xuICAgIGlmIChpc0JyaWRnZSkge1xuICAgICAgY29uc3QgcG9zdEdlbyA9IG5ldyBUSFJFRS5DeWxpbmRlckdlb21ldHJ5KDAuMTQsIDAuMTYsIDEuNSwgOCk7XG4gICAgICBjb25zdCByYWlsR2VvID0gbmV3IFRIUkVFLkN5bGluZGVyR2VvbWV0cnkoMC4wNiwgMC4wNiwgQ0hVTktfTEVOR1RILCA2KTtcbiAgICAgIHJhaWxHZW8ucm90YXRlWChNYXRoLlBJIC8gMik7XG4gICAgICBmb3IgKGNvbnN0IHNpZGUgb2YgWy0xLCAxXSkge1xuICAgICAgICBjb25zdCBlZGdlWCA9IHNpZGUgKiAoVFJBQ0tfV0lEVEggKiAwLjUgKyAwLjE1KTtcbiAgICAgICAgY29uc3QgcmFpbFRvcCA9IG5ldyBUSFJFRS5NZXNoKHJhaWxHZW8sIHRoaXMucm9wZU1hdCk7XG4gICAgICAgIHJhaWxUb3AucG9zaXRpb24uc2V0KGVkZ2VYLCAxLjE1LCAwKTtcbiAgICAgICAgZy5hZGQocmFpbFRvcCk7XG4gICAgICAgIGNvbnN0IHJhaWxNaWQgPSBuZXcgVEhSRUUuTWVzaChyYWlsR2VvLCB0aGlzLnJvcGVNYXQpO1xuICAgICAgICByYWlsTWlkLnBvc2l0aW9uLnNldChlZGdlWCwgMC42MiwgMCk7XG4gICAgICAgIGcuYWRkKHJhaWxNaWQpO1xuICAgICAgICBmb3IgKGxldCBweiA9IC1DSFVOS19MRU5HVEggKiAwLjQ7IHB6IDw9IENIVU5LX0xFTkdUSCAqIDAuNDsgcHogKz0gNikge1xuICAgICAgICAgIGNvbnN0IHBvc3QgPSBuZXcgVEhSRUUuTWVzaChwb3N0R2VvLCB0aGlzLmJhcmtNYXQpO1xuICAgICAgICAgIHBvc3QucG9zaXRpb24uc2V0KGVkZ2VYLCAwLjYsIHB6KTtcbiAgICAgICAgICBwb3N0LmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICAgIGcuYWRkKHBvc3QpO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgICAvLyBEZWVwIHJpdmVyIGZhciBiZWxvdyBicmlkZ2VcbiAgICAgIGNvbnN0IHJpdmVyID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLlBsYW5lR2VvbWV0cnkoNTIsIENIVU5LX0xFTkdUSCksIHRoaXMud2F0ZXJNYXQpO1xuICAgICAgcml2ZXIucm90YXRpb24ueCA9IC1NYXRoLlBJIC8gMjtcbiAgICAgIHJpdmVyLnBvc2l0aW9uLnkgPSAtMTEuNTtcbiAgICAgIGcuYWRkKHJpdmVyKTtcbiAgICAgIHdhdGVyTWVzaGVzLnB1c2gocml2ZXIpO1xuICAgIH0gZWxzZSB7XG4gICAgICBjb25zdCBjdXJiR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDAuNzUsIDAuNjUsIENIVU5LX0xFTkdUSCk7XG4gICAgICBmb3IgKGNvbnN0IHNpZGUgb2YgWy0xLCAxXSkge1xuICAgICAgICBjb25zdCBjdXJiID0gbmV3IFRIUkVFLk1lc2goY3VyYkdlbywgdGhpcy5zdG9uZUN1cmJNYXQpO1xuICAgICAgICBjdXJiLnBvc2l0aW9uLnNldChzaWRlICogKFRSQUNLX1dJRFRIICogMC41ICsgMC4zNiksIDAuMTIsIDApO1xuICAgICAgICBjdXJiLnJlY2VpdmVTaGFkb3cgPSB0cnVlO1xuICAgICAgICBjdXJiLmNhc3RTaGFkb3cgPSB0cnVlO1xuICAgICAgICBnLmFkZChjdXJiKTtcbiAgICAgIH1cblxuICAgICAgLy8gTHVzaCBqdW5nbGUgZmxvb3IgZmxhbmtzIG91dHNpZGUgdGhlIHRlbXBsZSByb2FkXG4gICAgICBjb25zdCBiYW5rR2VvID0gbmV3IFRIUkVFLkJveEdlb21ldHJ5KDI2LCAyLjAsIENIVU5LX0xFTkdUSCk7XG4gICAgICBmb3IgKGNvbnN0IHNpZGUgb2YgWy0xLCAxXSkge1xuICAgICAgICBjb25zdCBiYW5rID0gbmV3IFRIUkVFLk1lc2goYmFua0dlbywgdGhpcy5mb2xpYWdlTWF0KTtcbiAgICAgICAgYmFuay5wb3NpdGlvbi5zZXQoc2lkZSAqIChUUkFDS19XSURUSCAqIDAuNSArIDEzLjcpLCAtMS4xLCAwKTtcbiAgICAgICAgYmFuay5yZWNlaXZlU2hhZG93ID0gdHJ1ZTtcbiAgICAgICAgZy5hZGQoYmFuayk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gMy4gQmlvbWUtc3BlY2lmaWMgYXJjaGl0ZWN0dXJlICYgbmF0dXJlXG4gICAgaWYgKHRoaXMuYXJjaFRlbXBsYXRlICYmIChiaW9tZSA9PT0gJ3J1aW5fY2F2ZXJuJyB8fCBpZHggJSAyID09PSAxKSkge1xuICAgICAgY29uc3QgYXJjaCA9IHRoaXMuYXJjaFRlbXBsYXRlLmNsb25lKCk7XG4gICAgICBhcmNoLnBvc2l0aW9uLnNldCgwLCAwLCAwKTtcbiAgICAgIGcuYWRkKGFyY2gpO1xuICAgIH1cblxuICAgIGlmIChiaW9tZSA9PT0gJ3dhdGVyZmFsbF9nb3JnZScpIHtcbiAgICAgIC8vIFRvd2VyaW5nIG1vc3N5IGNsaWZmcyB3aXRoIGNhc2NhZGluZyB3YXRlcmZhbGxzICYgcmlzaW5nIG1pc3RcbiAgICAgIGZvciAoY29uc3Qgc2lkZSBvZiBbLTEsIDFdKSB7XG4gICAgICAgIGNvbnN0IGNsaWZmID0gbmV3IFRIUkVFLk1lc2godGhpcy5jbGlmZkdlbywgdGhpcy5tb3NzUm9ja01hdCk7XG4gICAgICAgIGNsaWZmLnNjYWxlLnNldCgxLjQsIDIuOCwgMi42KTtcbiAgICAgICAgY2xpZmYucG9zaXRpb24uc2V0KHNpZGUgKiAxMy41LCA2LjUsIDApO1xuICAgICAgICBnLmFkZChjbGlmZik7XG5cbiAgICAgICAgLy8gV2F0ZXJmYWxsIHJpYmJvblxuICAgICAgICBjb25zdCB3ZiA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5QbGFuZUdlb21ldHJ5KDQuNCwgMTgpLCB0aGlzLndhdGVyTWF0KTtcbiAgICAgICAgd2YucG9zaXRpb24uc2V0KHNpZGUgKiA5LjMsIDYuOCwgc2lkZSAqIDIuNSk7XG4gICAgICAgIHdmLnJvdGF0aW9uLnkgPSBzaWRlIDwgMCA/IE1hdGguUEkgLyAyIDogLU1hdGguUEkgLyAyO1xuICAgICAgICBnLmFkZCh3Zik7XG4gICAgICAgIHdhdGVyTWVzaGVzLnB1c2god2YpO1xuXG4gICAgICAgIC8vIFJpc2luZyBtaXN0IHNwaGVyZXMgYXQgd2F0ZXJmYWxsIGJhc2VcbiAgICAgICAgZm9yIChsZXQgbSA9IDA7IG0gPCAzOyBtKyspIHtcbiAgICAgICAgICBjb25zdCBtaXN0ID0gbmV3IFRIUkVFLk1lc2gobmV3IFRIUkVFLlNwaGVyZUdlb21ldHJ5KDEuOSwgMTAsIDgpLCB0aGlzLm1pc3RNYXQpO1xuICAgICAgICAgIG1pc3QucG9zaXRpb24uc2V0KHNpZGUgKiA4LjAsIDAuNiArIG0gKiAwLjgsIChtIC0gMSkgKiAzLjUpO1xuICAgICAgICAgIG1pc3QudXNlckRhdGEuYmFzZVkgPSBtaXN0LnBvc2l0aW9uLnk7XG4gICAgICAgICAgbWlzdC51c2VyRGF0YS5waGFzZSA9IG0gKiAyLjEgKyBpZHg7XG4gICAgICAgICAgZy5hZGQobWlzdCk7XG4gICAgICAgICAgbWlzdE1lc2hlcy5wdXNoKG1pc3QpO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgfSBlbHNlIGlmIChiaW9tZSA9PT0gJ3J1aW5fY2F2ZXJuJykge1xuICAgICAgLy8gQW5jaWVudCBydWluIHBpbGxhcnMgd2l0aCBnbG93aW5nIHJ1bmVzIGFuZCB3YXJtIHRlbXBsZSB0b3JjaGVzXG4gICAgICBjb25zdCB0b3JjaFBvc3RHZW8gPSBuZXcgVEhSRUUuQ3lsaW5kZXJHZW9tZXRyeSgwLjIyLCAwLjMwLCAyLjIsIDgpO1xuICAgICAgY29uc3QgZmxhbWVHZW8gPSBuZXcgVEhSRUUuQ29uZUdlb21ldHJ5KDAuMzIsIDAuODUsIDcpO1xuICAgICAgZm9yIChjb25zdCBzaWRlIG9mIFstMSwgMV0pIHtcbiAgICAgICAgY29uc3Qgd2FsbCA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuY2xpZmZHZW8sIHRoaXMubW9zc1JvY2tNYXQpO1xuICAgICAgICB3YWxsLnNjYWxlLnNldCgxLjUsIDIuNiwgMi43KTtcbiAgICAgICAgd2FsbC5wb3NpdGlvbi5zZXQoc2lkZSAqIDEyLjYsIDUuNSwgMCk7XG4gICAgICAgIGcuYWRkKHdhbGwpO1xuXG4gICAgICAgIC8vIEdsb3dpbmcgYW5jaWVudCBydW5lIHNsYWIgb24gY2FueW9uIHdhbGxcbiAgICAgICAgY29uc3QgcnVuZSA9IG5ldyBUSFJFRS5NZXNoKG5ldyBUSFJFRS5Cb3hHZW9tZXRyeSgwLjI1LCAyLjQsIDAuOSksIHRoaXMucnVuZUdsb3dNYXQpO1xuICAgICAgICBydW5lLnBvc2l0aW9uLnNldChzaWRlICogNy42LCAzLjIsIC01LjUpO1xuICAgICAgICBnLmFkZChydW5lKTtcblxuICAgICAgICAvLyBUb3JjaCBicmF6aWVyXG4gICAgICAgIGNvbnN0IHBvc3QgPSBuZXcgVEhSRUUuTWVzaCh0b3JjaFBvc3RHZW8sIHRoaXMuc3RvbmVDdXJiTWF0KTtcbiAgICAgICAgcG9zdC5wb3NpdGlvbi5zZXQoc2lkZSAqIChUUkFDS19XSURUSCAqIDAuNSArIDAuODUpLCAxLjEsIDYpO1xuICAgICAgICBnLmFkZChwb3N0KTtcblxuICAgICAgICBjb25zdCBmbGFtZSA9IG5ldyBUSFJFRS5NZXNoKGZsYW1lR2VvLCB0aGlzLmZsYW1lTWF0KTtcbiAgICAgICAgZmxhbWUucG9zaXRpb24uc2V0KHNpZGUgKiAoVFJBQ0tfV0lEVEggKiAwLjUgKyAwLjg1KSwgMi41NSwgNik7XG4gICAgICAgIGcuYWRkKGZsYW1lKTtcbiAgICAgICAgZmxhbWVNZXNoZXMucHVzaChmbGFtZSk7XG4gICAgICB9XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIERlbnNlIHRyb3BpY2FsIHBhbG0gdHJlZXMsIGJ1c2hlcywgYW5kIG1vc3N5IGJvdWxkZXJzIGZsYW5raW5nIHRoZSBwYXRoXG4gICAgICBmb3IgKGNvbnN0IHNpZGUgb2YgWy0xLCAxXSkge1xuICAgICAgICBjb25zdCB0cmVlMSA9IHRoaXMuY3JlYXRlUGFsbVRyZWUoc2lkZSAqICg3LjIgKyAoaWR4ICUgMykgKiAwLjkpLCAtNi4wLCAxLjA1ICsgKGlkeCAlIDIpICogMC4xOCk7XG4gICAgICAgIGcuYWRkKHRyZWUxKTtcbiAgICAgICAgaWYgKHRyZWUxLnVzZXJEYXRhLmNhbm9weSkgc3dheUl0ZW1zLnB1c2godHJlZTEudXNlckRhdGEuY2Fub3B5KTtcblxuICAgICAgICBjb25zdCB0cmVlMiA9IHRoaXMuY3JlYXRlUGFsbVRyZWUoc2lkZSAqICg4LjYgKyAoKGlkeCArIDEpICUgMykgKiAxLjEpLCA1LjUsIDAuOTIgKyAoaWR4ICUgMykgKiAwLjEyKTtcbiAgICAgICAgZy5hZGQodHJlZTIpO1xuICAgICAgICBpZiAodHJlZTIudXNlckRhdGEuY2Fub3B5KSBzd2F5SXRlbXMucHVzaCh0cmVlMi51c2VyRGF0YS5jYW5vcHkpO1xuXG4gICAgICAgIGlmICghaXNCcmlkZ2UpIHtcbiAgICAgICAgICBmb3IgKGxldCBiID0gMDsgYiA8IDM7IGIrKykge1xuICAgICAgICAgICAgY29uc3QgYnVzaCA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuYnVzaEdlbywgdGhpcy5mb2xpYWdlTWF0KTtcbiAgICAgICAgICAgIGJ1c2guc2NhbGUuc2V0KDEuMSwgMC43MiwgMS4xKTtcbiAgICAgICAgICAgIGJ1c2gucG9zaXRpb24uc2V0KHNpZGUgKiAoNS45ICsgKGIgJSAyKSAqIDEuNCksIDAuNTUsIC04ICsgYiAqIDgpO1xuICAgICAgICAgICAgZy5hZGQoYnVzaCk7XG4gICAgICAgICAgICBzd2F5SXRlbXMucHVzaChidXNoKTtcbiAgICAgICAgICB9XG4gICAgICAgICAgLy8gT3V0ZXIgbHVzaCBqdW5nbGUgcmlkZ2Ugc2lsaG91ZXR0ZXMgZm9yIGhvcml6b24gZGVwdGhcbiAgICAgICAgICBjb25zdCByaWRnZSA9IG5ldyBUSFJFRS5NZXNoKHRoaXMuY2xpZmZHZW8sIHRoaXMuZm9saWFnZU1hdCk7XG4gICAgICAgICAgcmlkZ2Uuc2NhbGUuc2V0KDIuNCwgMS40ICsgKGlkeCAlIDMpICogMC4zNSwgMy4wKTtcbiAgICAgICAgICByaWRnZS5wb3NpdGlvbi5zZXQoc2lkZSAqIDIyLjAsIDIuMiwgKGlkeCAlIDIgPT09IDAgPyAtNCA6IDQpKTtcbiAgICAgICAgICBnLmFkZChyaWRnZSk7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG5cbiAgICByZXR1cm4ge1xuICAgICAgZ3JvdXA6IGcsXG4gICAgICB6OiB6UG9zLFxuICAgICAgYmlvbWUsXG4gICAgICBzd2F5SXRlbXMsXG4gICAgICB3YXRlck1lc2hlcyxcbiAgICAgIGZsYW1lTWVzaGVzLFxuICAgICAgbWlzdE1lc2hlcyxcbiAgICB9O1xuICB9XG5cbiAgcHVibGljIHVwZGF0ZShkdDogbnVtYmVyLCB0aW1lOiBudW1iZXIsIHNwZWVkOiBudW1iZXIpOiB2b2lkIHtcbiAgICAvLyBTY3JvbGwgd2F0ZXJmYWxscyAmIHJpdmVyIHRleHR1cmVcbiAgICBpZiAodGhpcy53YXRlck1hdC5tYXApIHtcbiAgICAgIHRoaXMud2F0ZXJNYXQubWFwLm9mZnNldC55ICs9IGR0ICogMS42NTtcbiAgICB9XG5cbiAgICAvLyBNb3ZlIGNodW5rcyB0b3dhcmQgK1ogKGJlaGluZCBjYW1lcmEpIGFuZCByZWN5Y2xlIHRvIGZhciAtWlxuICAgIGxldCBtaW5aID0gSW5maW5pdHk7XG4gICAgZm9yIChjb25zdCBjIG9mIHRoaXMuY2h1bmtzKSB7XG4gICAgICBjLnogKz0gc3BlZWQgKiBkdDtcbiAgICAgIGMuZ3JvdXAucG9zaXRpb24ueiA9IGMuejtcbiAgICAgIGlmIChjLnogPCBtaW5aKSBtaW5aID0gYy56O1xuXG4gICAgICAvLyBBbmltYXRlIHN3YXlpbmcgbGVhdmVzICYgYnVzaGVzXG4gICAgICBmb3IgKGxldCBpID0gMDsgaSA8IGMuc3dheUl0ZW1zLmxlbmd0aDsgaSsrKSB7XG4gICAgICAgIGMuc3dheUl0ZW1zW2ldLnJvdGF0aW9uLnogPSBNYXRoLnNpbih0aW1lICogMi4yICsgaSAqIDEuMyArIGMueiAqIDAuMDUpICogMC4wNjU7XG4gICAgICB9XG5cbiAgICAgIC8vIEFuaW1hdGUgdG9yY2ggZmxhbWVzXG4gICAgICBmb3IgKGxldCBpID0gMDsgaSA8IGMuZmxhbWVNZXNoZXMubGVuZ3RoOyBpKyspIHtcbiAgICAgICAgY29uc3QgZiA9IGMuZmxhbWVNZXNoZXNbaV07XG4gICAgICAgIGNvbnN0IGZsaWNrZXIgPSAwLjg4ICsgTWF0aC5zaW4odGltZSAqIDE4ICsgaSAqIDIuNCkgKiAwLjE4O1xuICAgICAgICBmLnNjYWxlLnNldChmbGlja2VyLCAwLjkgKyBNYXRoLmNvcyh0aW1lICogMjMgKyBpKSAqIDAuMjIsIGZsaWNrZXIpO1xuICAgICAgfVxuXG4gICAgICAvLyBBbmltYXRlIGRyaWZ0aW5nIG1pc3RcbiAgICAgIGZvciAobGV0IGkgPSAwOyBpIDwgYy5taXN0TWVzaGVzLmxlbmd0aDsgaSsrKSB7XG4gICAgICAgIGNvbnN0IG0gPSBjLm1pc3RNZXNoZXNbaV07XG4gICAgICAgIGNvbnN0IHBoID0gKG0udXNlckRhdGEucGhhc2UgYXMgbnVtYmVyKSB8fCAwO1xuICAgICAgICBtLnBvc2l0aW9uLnkgPSAobS51c2VyRGF0YS5iYXNlWSBhcyBudW1iZXIpICsgTWF0aC5zaW4odGltZSAqIDEuNCArIHBoKSAqIDAuNDU7XG4gICAgICAgIGNvbnN0IHNjID0gMC45NSArIE1hdGguc2luKHRpbWUgKiAxLjEgKyBwaCkgKiAwLjE1O1xuICAgICAgICBtLnNjYWxlLnNldFNjYWxhcihzYyk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gUmVjeWNsZSBhbnkgY2h1bmsgdGhhdCBwYXNzZWQgd2VsbCBiZWhpbmQgdGhlIGNhbWVyYVxuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgdGhpcy5jaHVua3MubGVuZ3RoOyBpKyspIHtcbiAgICAgIGNvbnN0IGMgPSB0aGlzLmNodW5rc1tpXTtcbiAgICAgIGlmIChjLnogPiBDSFVOS19MRU5HVEggKiAxLjQ1KSB7XG4gICAgICAgIHRoaXMuZ3JvdXAucmVtb3ZlKGMuZ3JvdXApO1xuICAgICAgICBjb25zdCBuZXdaID0gbWluWiAtIENIVU5LX0xFTkdUSDtcbiAgICAgICAgbWluWiA9IG5ld1o7XG4gICAgICAgIGNvbnN0IG5leHRCaW9tZSA9IHRoaXMuZ2V0QmlvbWVGb3JJbmRleCh0aGlzLmNodW5rQ291bnRlcik7XG4gICAgICAgIGNvbnN0IGZyZXNoID0gdGhpcy5jcmVhdGVDaHVuayhuZXdaLCBuZXh0QmlvbWUsIHRoaXMuY2h1bmtDb3VudGVyKTtcbiAgICAgICAgdGhpcy5jaHVua0NvdW50ZXIrKztcbiAgICAgICAgdGhpcy5jaHVua3NbaV0gPSBmcmVzaDtcbiAgICAgICAgdGhpcy5ncm91cC5hZGQoZnJlc2guZ3JvdXApO1xuICAgICAgfVxuICAgIH1cblxuICAgIC8vIFNjcm9sbCBhbWJpZW50IGp1bmdsZSBmaXJlZmxpZXMvc3BvcmVzXG4gICAgY29uc3QgcG9zID0gdGhpcy5zcG9yZVBvaW50cy5nZW9tZXRyeS5hdHRyaWJ1dGVzLnBvc2l0aW9uIGFzIFRIUkVFLkJ1ZmZlckF0dHJpYnV0ZTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IHBvcy5jb3VudDsgaSsrKSB7XG4gICAgICBsZXQgeiA9IHBvcy5nZXRaKGkpICsgc3BlZWQgKiBkdCAqIDAuNzI7XG4gICAgICBsZXQgeSA9IHBvcy5nZXRZKGkpICsgTWF0aC5zaW4odGltZSAqIDIuMCArIGkpICogZHQgKiAwLjM1O1xuICAgICAgaWYgKHogPiAxNCkge1xuICAgICAgICB6IC09IDE1NTtcbiAgICAgICAgeSA9IDAuOCArIE1hdGgucmFuZG9tKCkgKiA4LjI7XG4gICAgICB9XG4gICAgICBwb3Muc2V0WShpLCB5KTtcbiAgICAgIHBvcy5zZXRaKGksIHopO1xuICAgIH1cbiAgICBwb3MubmVlZHNVcGRhdGUgPSB0cnVlO1xuICB9XG59XG4iXSwKICAibWFwcGluZ3MiOiAiO0FBQUEsWUFBWUEsWUFBVztBQUN2QixTQUFTLGtCQUFrQjs7O0FDZTNCLElBQU0sWUFBcUM7QUFBQSxFQUN6QyxnQkFBZ0I7QUFBQSxFQUNoQixlQUFlO0FBQUEsRUFDZixNQUFNO0FBQUEsRUFDTixNQUFNO0FBQUEsRUFDTixPQUFPO0FBQUEsRUFDUCxhQUFhO0FBQUEsRUFDYixTQUFTO0FBQUEsRUFDVCxjQUFjO0FBQUEsRUFDZCxTQUFTO0FBQUEsRUFDVCxlQUFlO0FBQUEsRUFDZixVQUFVO0FBQUEsRUFDVixVQUFVO0FBQ1o7QUFFTyxJQUFNLGVBQU4sTUFBbUI7QUFBQSxFQUNoQixNQUEyQjtBQUFBLEVBQzNCLFVBQTJCO0FBQUEsRUFDM0IsVUFBVSxvQkFBSSxJQUEwQjtBQUFBLEVBQ3hDLFFBQWlDO0FBQUEsRUFDakM7QUFBQSxFQUNBLFdBQVc7QUFBQSxFQUNYLGlCQUFpQjtBQUFBLEVBQ2pCLGdCQUFnQjtBQUFBLEVBQ2hCLGVBQWU7QUFBQSxFQUV2QixZQUFZLGlCQUFnQztBQUMxQyxTQUFLLFdBQVcsRUFBRSxHQUFHLGdCQUFnQjtBQUFBLEVBQ3ZDO0FBQUEsRUFFTyxTQUFlO0FBQ3BCLFFBQUksQ0FBQyxLQUFLLFVBQVU7QUFDbEIsV0FBSyxXQUFXO0FBQ2hCLFVBQUk7QUFDRixjQUFNLFdBQVcsT0FBTyxnQkFBaUIsT0FBa0U7QUFDM0csWUFBSSxZQUFZLENBQUMsS0FBSyxLQUFLO0FBQ3pCLGVBQUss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
