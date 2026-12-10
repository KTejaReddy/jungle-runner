import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ActivePowerUps } from './types';

export interface CharacterAssets {
  stoneMap: THREE.Texture;
  stoneNormal: THREE.Texture;
  stoneRoughness: THREE.Texture;
}

export class ExplorerController {
  public readonly group = new THREE.Group();
  private modelRoot: THREE.Object3D | null = null;
  private hips: THREE.Object3D | null = null;
  private torso: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private scarf: THREE.Object3D | null = null;

  // Power-up visual auras
  private shieldMesh: THREE.Mesh;
  private magnetRing: THREE.Mesh;
  private boostAura: THREE.Mesh;
  private multGroup: THREE.Group;

  private runPhase = 0;
  private prevSin = 0;
  private coinPulse = 0;
  private stumbleAnim = 0;
  private fallAnim = 0;
  private baseHipsY = 0.86;

  constructor() {
    // Shield bubble
    const shieldGeo = new THREE.SphereGeometry(1.12, 20, 16);
    const shieldMat = new THREE.MeshStandardMaterial({
      color: 0x38f2ff,
      emissive: 0x16b8d8,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.28,
      roughness: 0.1,
      metalness: 0.2,
      depthWrite: false,
    });
    this.shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldMesh.position.y = 0.95;
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);

    // Magnet ring
    const magGeo = new THREE.TorusGeometry(0.95, 0.055, 10, 28);
    const magMat = new THREE.MeshStandardMaterial({
      color: 0xffd54a,
      emissive: 0xff9d00,
      emissiveIntensity: 1.2,
      roughness: 0.2,
      metalness: 0.8,
    });
    this.magnetRing = new THREE.Mesh(magGeo, magMat);
    this.magnetRing.rotation.x = Math.PI / 2;
    this.magnetRing.position.y = 0.9;
    this.magnetRing.visible = false;
    this.group.add(this.magnetRing);

    // Speed boost cone aura
    const boostGeo = new THREE.ConeGeometry(0.95, 2.3, 14, 1, true);
    const boostMat = new THREE.MeshBasicMaterial({
      color: 0xff8c24,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.boostAura = new THREE.Mesh(boostGeo, boostMat);
    this.boostAura.rotation.x = -Math.PI / 2;
    this.boostAura.position.set(0, 0.95, 0.4);
    this.boostAura.visible = false;
    this.group.add(this.boostAura);

    // Multiplier orbiting stars
    this.multGroup = new THREE.Group();
    this.multGroup.position.y = 1.65;
    const starGeo = new THREE.OctahedronGeometry(0.14, 0);
    const starMat = new THREE.MeshStandardMaterial({
      color: 0xffe45e,
      emissive: 0xffae00,
      emissiveIntensity: 1.3,
      metalness: 0.7,
      roughness: 0.2,
    });
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Mesh(starGeo, starMat);
      const a = (i / 3) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.75, 0, Math.sin(a) * 0.75);
      this.multGroup.add(s);
    }
    this.multGroup.visible = false;
    this.group.add(this.multGroup);
  }

  public async load(loader: GLTFLoader): Promise<void> {
    const gltf = await loader.loadAsync('assets/models/explorer.glb');
    const scene = gltf.scene;
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    // Normalize scale & ground y=0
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

    this.hips = scene.getObjectByName('Hips') ?? null;
    this.torso = scene.getObjectByName('Torso') ?? null;
    this.head = scene.getObjectByName('Head') ?? null;
    this.armL = scene.getObjectByName('ArmL') ?? null;
    this.armR = scene.getObjectByName('ArmR') ?? null;
    this.legL = scene.getObjectByName('LegL') ?? null;
    this.legR = scene.getObjectByName('LegR') ?? null;
    this.scarf = scene.getObjectByName('Scarf') ?? null;
    if (this.hips) {
      this.baseHipsY = this.hips.position.y;
    }
  }

  public triggerCoinPulse(): void {
    this.coinPulse = 1.0;
  }

  public triggerStumble(): void {
    this.stumbleAnim = 0.65;
  }

  public reset(): void {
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
  public update(
    dt: number,
    time: number,
    opts: {
      mode: 'title' | 'playing' | 'paused' | 'gameover';
      speed: number;
      laneVelX: number;
      isJumping: boolean;
      isSliding: boolean;
      fellInGap: boolean;
      powerUps: ActivePowerUps;
    }
  ): boolean {
    let footstep = false;
    this.coinPulse = Math.max(0, this.coinPulse - dt * 5.0);
    this.stumbleAnim = Math.max(0, this.stumbleAnim - dt * 1.4);

    // Update power-up auras
    this.shieldMesh.visible = opts.powerUps.shield > 0;
    if (this.shieldMesh.visible) {
      const pulse = 1.0 + Math.sin(time * 6) * 0.04;
      this.shieldMesh.scale.setScalar(pulse);
      this.shieldMesh.rotation.y += dt * 1.2;
      const mat = this.shieldMesh.material as THREE.MeshStandardMaterial;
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
      this.boostAura.scale.set(sc, sc, 1.0 + Math.sin(time * 14) * 0.15);
    }

    this.multGroup.visible = opts.powerUps.multiplier > 0;
    if (this.multGroup.visible) {
      this.multGroup.rotation.y = time * 3.8;
      this.multGroup.position.y = 1.85 + Math.sin(time * 4) * 0.1;
    }

    if (!this.hips || !this.torso || !this.legL || !this.legR || !this.armL || !this.armR) {
      return false;
    }

    if (opts.mode === 'paused') return false;

    if (opts.mode === 'title') {
      // Alert idle stance looking slightly back & breathing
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

    if (opts.mode === 'gameover') {
      this.fallAnim = Math.min(1, this.fallAnim + dt * 3.2);
      if (opts.fellInGap) {
        // Flailing fall
        this.hips.position.y = this.baseHipsY;
        this.torso.rotation.set(-0.4, 0, Math.sin(time * 18) * 0.2);
        this.armL.rotation.set(-2.4, 0, 0.5 + Math.sin(time * 22) * 0.3);
        this.armR.rotation.set(-2.4, 0, -0.5 - Math.sin(time * 22) * 0.3);
        this.legL.rotation.set(Math.sin(time * 20) * 0.5, 0, 0);
        this.legR.rotation.set(-Math.sin(time * 20) * 0.5, 0, 0);
      } else {
        // Knocked down onto stone floor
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

    // Playing mode!
    const bankZ = THREE.MathUtils.clamp(-opts.laneVelX * 0.032, -0.34, 0.34);
    const bankY = THREE.MathUtils.clamp(-opts.laneVelX * 0.018, -0.22, 0.22);
    const stumbleShake = this.stumbleAnim > 0 ? Math.sin(time * 38) * 0.22 * this.stumbleAnim : 0;

    if (opts.isSliding) {
      // Crisp low parkour slide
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
      // Dynamic mid-air leap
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
      // Full-energy sprint cycle
      const strideFreq = 8.8 + (opts.speed - 17.5) * 0.24;
      this.runPhase += dt * strideFreq;
      const s = Math.sin(this.runPhase);
      const c = Math.cos(this.runPhase);

      // Footstep trigger on zero-crossings
      if ((this.prevSin < 0 && s >= 0) || (this.prevSin > 0 && s <= 0)) {
        footstep = true;
      }
      this.prevSin = s;

      const bounce = Math.abs(c) * 0.095;
      this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, this.baseHipsY + bounce, Math.min(1, dt * 20));
      this.hips.rotation.x = THREE.MathUtils.lerp(this.hips.rotation.x, 0.04, Math.min(1, dt * 16));
      this.hips.rotation.z = THREE.MathUtils.lerp(this.hips.rotation.z, bankZ + stumbleShake, Math.min(1, dt * 15));

      const forwardLean = 0.16 + (opts.speed - 17.5) * 0.008 + this.stumbleAnim * 0.3;
      this.torso.rotation.set(forwardLean, s * 0.16 + bankY, stumbleShake * 0.6);
      if (this.head) {
        this.head.rotation.set(-forwardLean * 0.55, -s * 0.08, 0);
      }

      // Legs & arms opposite swing
      this.legL.rotation.set(s * 0.95, 0, 0);
      this.legR.rotation.set(-s * 0.95, 0, 0);
      this.armL.rotation.set(-s * 0.85 - this.coinPulse * 0.35, 0, 0.14);
      this.armR.rotation.set(s * 0.85 - this.coinPulse * 0.35, 0, -0.14);
    }

    // Flowing scarf physics
    if (this.scarf) {
      const flutter = Math.sin(time * 16) * 0.22;
      this.scarf.rotation.x = 0.55 + Math.min(0.4, opts.speed * 0.012) + flutter;
      this.scarf.rotation.y = Math.cos(time * 11) * 0.26 - bankZ * 1.4;
    }

    // Coin pickup celebratory scale pop
    if (this.modelRoot && this.coinPulse > 0.01) {
      const pop = 1.0 + Math.sin(this.coinPulse * Math.PI) * 0.045;
      this.modelRoot.scale.y = this.modelRoot.scale.x * pop;
    } else if (this.modelRoot) {
      this.modelRoot.scale.y = this.modelRoot.scale.x;
    }

    return footstep;
  }
}

export class GuardianController {
  public readonly group = new THREE.Group();
  private body: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private stridePhase = 0;
  private prevSin = 0;

  public async load(loader: GLTFLoader, assets: CharacterAssets): Promise<void> {
    const gltf = await loader.loadAsync('assets/models/guardian.glb');
    const scene = gltf.scene;
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat && mat.name === 'GuardianStone') {
          mat.map = assets.stoneMap;
          mat.normalMap = assets.stoneNormal;
          mat.color.setHex(0xd6ded0);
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
    this.body = scene.getObjectByName('GuardianBody') ?? null;
    this.head = scene.getObjectByName('GuardianHead') ?? null;
    this.armL = scene.getObjectByName('ArmL') ?? null;
    this.armR = scene.getObjectByName('ArmR') ?? null;
    this.legL = scene.getObjectByName('LegL') ?? null;
    this.legR = scene.getObjectByName('LegR') ?? null;
  }

  /**
   * Returns true on heavy guardian stomp beat.
   */
  public update(
    dt: number,
    time: number,
    opts: {
      mode: 'title' | 'playing' | 'paused' | 'gameover';
      targetX: number;
      distanceBehind: number;
      speed: number;
    }
  ): boolean {
    if (opts.mode === 'paused') return false;
    let stomp = false;

    // Smoothly track player X and looming Z distance
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, opts.targetX * 0.72, Math.min(1, dt * 4.5));
    this.group.position.z = THREE.MathUtils.lerp(this.group.position.z, opts.distanceBehind, Math.min(1, dt * 5.0));

    if (!this.body || !this.armL || !this.armR || !this.legL || !this.legR) return false;

    if (opts.mode === 'title') {
      const breath = Math.sin(time * 1.9);
      this.body.position.y = 2.0 + breath * 0.08;
      this.body.rotation.set(0.08, Math.sin(time * 0.6) * 0.08, 0);
      if (this.head) this.head.rotation.set(0.05, Math.sin(time * 0.7) * 0.14, 0);
      this.armL.rotation.set(-0.2 + breath * 0.08, 0, 0.18);
      this.armR.rotation.set(-0.2 - breath * 0.08, 0, -0.18);
      this.legL.rotation.set(0, 0, 0);
      this.legR.rotation.set(0, 0, 0);
      return false;
    }

    if (opts.mode === 'gameover') {
      // Looming triumphant slam pose
      this.body.position.y = 2.05 + Math.sin(time * 3.5) * 0.06;
      this.body.rotation.set(0.28, 0, 0);
      this.armL.rotation.set(-1.35 + Math.sin(time * 4) * 0.15, 0, 0.35);
      this.armR.rotation.set(-1.35 - Math.sin(time * 4) * 0.15, 0, -0.35);
      return false;
    }

    // Heavy pursuit stride
    const freq = 5.4 + (opts.speed - 17.5) * 0.12;
    this.stridePhase += dt * freq;
    const s = Math.sin(this.stridePhase);
    const c = Math.cos(this.stridePhase);

    if ((this.prevSin < 0 && s >= 0) || (this.prevSin > 0 && s <= 0)) {
      stomp = true;
    }
    this.prevSin = s;

    this.body.position.y = 2.0 + Math.abs(c) * 0.22;
    this.body.rotation.set(0.20, s * 0.14, -s * 0.07);
    if (this.head) this.head.rotation.set(-0.12, -s * 0.1, 0);
    this.legL.rotation.set(s * 0.72, 0, 0);
    this.legR.rotation.set(-s * 0.72, 0, 0);
    this.armL.rotation.set(-s * 0.85 - 0.35, 0, 0.22);
    this.armR.rotation.set(s * 0.85 - 0.35, 0, -0.22);

    return stomp;
  }
}
