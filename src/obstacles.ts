import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LANE_WIDTH, LaneIndex, ObstacleType, PowerUpType } from './types';
import { WorldTextures } from './world';

export interface ObstacleEntity {
  id: number;
  type: ObstacleType;
  lane: LaneIndex;
  mesh: THREE.Group;
  z: number;
  halfWidth: number;
  halfLength: number;
  minY: number; // Bottom of hazard hitbox
  maxY: number; // Top of hazard hitbox
  isGap: boolean;
  rollSpeed: number; // Extra Z speed for rolling boulders
  hit: boolean;
  smashed: boolean;
  smashVel: THREE.Vector3;
  animNode?: THREE.Object3D;
}

export interface CoinEntity {
  mesh: THREE.Object3D;
  lane: LaneIndex;
  x: number;
  y: number;
  z: number;
  collected: boolean;
  magnetized: boolean;
}

export interface PowerUpEntity {
  type: PowerUpType;
  mesh: THREE.Group;
  lane: LaneIndex;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface CollisionResult {
  type: 'none' | 'fatal' | 'stumble' | 'gap_fall' | 'shield_save' | 'boost_smash';
  obstaclePos?: THREE.Vector3;
}

const POWERUP_COLORS: Record<PowerUpType, number> = {
  magnet: 0xffc82c,
  shield: 0x26e8ff,
  boost: 0xff6e24,
  multiplier: 0x3bf07b,
};

const ALL_POWERUPS: PowerUpType[] = ['magnet', 'shield', 'boost', 'multiplier'];

export class ObstacleManager {
  public readonly group = new THREE.Group();
  private obstacles: ObstacleEntity[] = [];
  private coins: CoinEntity[] = [];
  private powerUps: PowerUpEntity[] = [];

  private coinTemplate: THREE.Object3D | null = null;
  private nextId = 1;
  private spawnTimerZ = -34;
  private wavesSincePowerUp = 0;

  // Materials
  private woodMat: THREE.MeshStandardMaterial;
  private stoneMat: THREE.MeshStandardMaterial;
  private mossRockMat: THREE.MeshStandardMaterial;
  private foliageMat: THREE.MeshStandardMaterial;
  private fireCoreMat: THREE.MeshBasicMaterial;
  private fireOuterMat: THREE.MeshBasicMaterial;
  private runeWarnMat: THREE.MeshStandardMaterial;
  private chasmMat: THREE.MeshBasicMaterial;
  private fallbackCoinMat: THREE.MeshStandardMaterial;

  constructor(textures: WorldTextures) {
    this.woodMat = new THREE.MeshStandardMaterial({
      map: textures.woodPlanks,
      roughness: 0.85,
      color: 0x8b623f,
    });
    this.stoneMat = new THREE.MeshStandardMaterial({
      map: textures.templeStone,
      normalMap: textures.templeStoneNormal,
      roughness: 0.82,
    });
    this.mossRockMat = new THREE.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughness: 0.88,
      color: 0xb6c4b0,
    });
    this.foliageMat = new THREE.MeshStandardMaterial({
      map: textures.jungleFoliage,
      roughness: 0.72,
      color: 0x7bd86c,
    });
    this.fireCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff08a });
    this.fireOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff5a14,
      transparent: true,
      opacity: 0.88,
    });
    this.runeWarnMat = new THREE.MeshStandardMaterial({
      color: 0xffa629,
      emissive: 0xff6b00,
      emissiveIntensity: 1.8,
      roughness: 0.3,
    });
    this.chasmMat = new THREE.MeshBasicMaterial({ color: 0x091316 });
    this.fallbackCoinMat = new THREE.MeshStandardMaterial({
      color: 0xffd23f,
      emissive: 0x704800,
      emissiveIntensity: 0.45,
      metalness: 0.85,
      roughness: 0.22,
    });
  }

  public async loadAssets(loader: GLTFLoader): Promise<void> {
    try {
      const gltf = await loader.loadAsync('assets/models/relic_coin.glb');
      const coin = gltf.scene;
      coin.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = false;
        }
      });
      this.coinTemplate = coin;
    } catch {
      this.coinTemplate = null;
    }
  }

  public reset(): void {
    for (const o of this.obstacles) this.group.remove(o.mesh);
    for (const c of this.coins) this.group.remove(c.mesh);
    for (const p of this.powerUps) this.group.remove(p.mesh);
    this.obstacles = [];
    this.coins = [];
    this.powerUps = [];
    this.spawnTimerZ = -34;
    this.wavesSincePowerUp = 0;

    // Seed welcoming opening coin line and first fair waves
    this.spawnCoinLine(0, -14, 5, 2.2, 0.85);
    this.spawnTimerZ = -36;
    for (let i = 0; i < 4; i++) {
      this.spawnNextWave(0, 17.5);
    }
  }

  private laneX(lane: LaneIndex): number {
    return lane * LANE_WIDTH;
  }

  private createObstacleMesh(type: ObstacleType): {
    mesh: THREE.Group;
    halfWidth: number;
    halfLength: number;
    minY: number;
    maxY: number;
    isGap: boolean;
    rollSpeed: number;
    animNode?: THREE.Object3D;
  } {
    const g = new THREE.Group();

    switch (type) {
      case 'fallen_tree': {
        // Horizontal mossy log to jump over
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, LANE_WIDTH * 0.94, 12), this.woodMat);
        log.rotation.z = Math.PI / 2;
        log.position.y = 0.48;
        log.castShadow = true;
        log.receiveShadow = true;
        g.add(log);

        // Moss tufts
        for (const ox of [-0.6, 0.55]) {
          const moss = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), this.foliageMat);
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
          rollSpeed: 0,
        };
      }

      case 'stone_block': {
        // Tall carved ancient monolith (must switch lane)
        const base = new THREE.Mesh(new THREE.BoxGeometry(2.15, 2.45, 1.55), this.stoneMat);
        base.position.y = 1.225;
        base.castShadow = true;
        base.receiveShadow = true;
        g.add(base);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.34, 1.72), this.mossRockMat);
        cap.position.y = 2.55;
        cap.castShadow = true;
        g.add(cap);

        const rune = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 1.62), this.runeWarnMat);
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
          rollSpeed: 0,
        };
      }

      case 'fire_trap': {
        // Temple stone brazier with animated leaping flame jet (jump over or dodge)
        const basin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.42, 1.1), this.mossRockMat);
        basin.position.y = 0.21;
        basin.castShadow = true;
        g.add(basin);

        const flameGroup = new THREE.Group();
        flameGroup.position.y = 0.42;
        for (const fx of [-0.55, 0, 0.55]) {
          const outer = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.95, 8), this.fireOuterMat);
          outer.position.set(fx, 0.45, 0);
          flameGroup.add(outer);
          const inner = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.62, 6), this.fireCoreMat);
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
          animNode: flameGroup,
        };
      }

      case 'broken_bridge': {
        // Dark chasm pit overlay with jagged broken plank rims (jump over!)
        const pit = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.14, 3.8), this.chasmMat);
        pit.position.y = 0.02;
        g.add(pit);

        // Broken warning edge slabs front & back
        for (const sz of [-1.95, 1.95]) {
          const edge = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.18, 0.32), this.woodMat);
          edge.position.set(0, 0.08, sz);
          edge.rotation.x = sz < 0 ? 0.15 : -0.15;
          g.add(edge);
        }
        // Bright amber danger markers on sides of gap so it reads unmistakably
        for (const sx of [-1.05, 1.05]) {
          const warn = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 3.6), this.runeWarnMat);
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
          rollSpeed: 0,
        };
      }

      case 'rolling_boulder': {
        // Huge mossy temple boulder rolling toward the runner!
        const sphere = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 1), this.mossRockMat);
        sphere.position.y = 0.96;
        sphere.castShadow = true;
        sphere.receiveShadow = true;
        g.add(sphere);

        // Glowing carved band around boulder for contrast
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.08, 6, 16), this.runeWarnMat);
        sphere.add(band);

        return {
          mesh: g,
          halfWidth: 0.88,
          halfLength: 0.85,
          minY: 0,
          maxY: 1.75,
          isGap: false,
          rollSpeed: 6.5,
          animNode: sphere,
        };
      }

      case 'low_branch': {
        // Overhanging jungle branch & lush leaves — slide underneath!
        for (const sx of [-1.15, 1.15]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.4, 8), this.woodMat);
          post.position.set(sx, 1.2, 0);
          post.castShadow = true;
          g.add(post);
        }
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 2.55, 10), this.woodMat);
        branch.rotation.z = Math.PI / 2;
        branch.position.y = 1.58;
        branch.castShadow = true;
        g.add(branch);

        for (const lx of [-0.75, 0, 0.75]) {
          const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), this.foliageMat);
          leaf.scale.set(1.2, 0.65, 1.0);
          leaf.position.set(lx, 2.02, 0);
          g.add(leaf);
        }

        return {
          mesh: g,
          halfWidth: 1.05,
          halfLength: 0.45,
          minY: 1.12, // Player sliding height is ~0.82 -> clears cleanly!
          maxY: 2.55,
          isGap: false,
          rollSpeed: 0,
        };
      }

      case 'temple_trap': {
        // Ancient carved stone beam with amber warning runes & spikes — slide under!
        for (const sx of [-1.15, 1.15]) {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.5, 0.42), this.stoneMat);
          pillar.position.set(sx, 1.25, 0);
          pillar.castShadow = true;
          g.add(pillar);
        }
        const beam = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.72, 0.68), this.mossRockMat);
        beam.position.y = 1.65;
        beam.castShadow = true;
        g.add(beam);

        const strip = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 0.74), this.runeWarnMat);
        strip.position.y = 1.45;
        g.add(strip);

        return {
          mesh: g,
          halfWidth: 1.05,
          halfLength: 0.45,
          minY: 1.12,
          maxY: 2.45,
          isGap: false,
          rollSpeed: 0,
        };
      }
    }
  }

  private spawnObstacle(type: ObstacleType, lane: LaneIndex, z: number): void {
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
      smashVel: new THREE.Vector3(),
      animNode: built.animNode,
    });
  }

  private spawnCoin(lane: LaneIndex, z: number, y: number): void {
    let mesh: THREE.Object3D;
    if (this.coinTemplate) {
      mesh = this.coinTemplate.clone();
    } else {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.09, 14), this.fallbackCoinMat);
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
      magnetized: false,
    });
  }

  private spawnCoinLine(lane: LaneIndex, startZ: number, count: number, spacing: number, y: number): void {
    for (let i = 0; i < count; i++) {
      this.spawnCoin(lane, startZ - i * spacing, y);
    }
  }

  private spawnCoinArc(lane: LaneIndex, centerZ: number, count: number, spanZ: number, peakY: number): void {
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0.5; // 0..1
      const z = centerZ + (0.5 - t) * spanZ;
      const arc = 4 * t * (1 - t); // 0 -> 1 -> 0
      const y = 0.85 + arc * (peakY - 0.85);
      this.spawnCoin(lane, z, y);
    }
  }

  private spawnPowerUp(lane: LaneIndex, z: number): void {
    const type = ALL_POWERUPS[Math.floor(Math.random() * ALL_POWERUPS.length)];
    const color = POWERUP_COLORS[type];
    const g = new THREE.Group();

    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.46, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.2,
        roughness: 0.15,
        metalness: 0.4,
      })
    );
    g.add(core);

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.66, 0.06, 8, 22),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })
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
      collected: false,
    });
  }

  /**
   * Guaranteed fair wave generator:
   * Every wave leaves at least one safe/clearable path and scales spacing with speed.
   */
  private spawnNextWave(distance: number, speed: number): void {
    const lanes: LaneIndex[] = [-1, 0, 1];
    const z = this.spawnTimerZ;
    const difficulty = Math.min(1, distance / 900);

    // Shuffle lanes
    const shuffled = [...lanes].sort(() => Math.random() - 0.5);
    const safeLane = shuffled[0];
    const laneB = shuffled[1];
    const laneC = shuffled[2];

    const jumpTypes: ObstacleType[] = ['fallen_tree', 'fire_trap', 'broken_bridge'];
    const slideTypes: ObstacleType[] = ['low_branch', 'temple_trap'];
    const blockTypes: ObstacleType[] = ['stone_block', 'rolling_boulder'];
    const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

    const patternRoll = Math.random();

    if (patternRoll < 0.22) {
      // Pattern 1: Single obstacle + coins on open lane
      const obs = Math.random() < 0.5 ? pick(jumpTypes) : pick(slideTypes);
      this.spawnObstacle(obs, laneB, z);
      this.spawnCoinLine(safeLane, z + 3, 5, 2.0, 0.85);
    } else if (patternRoll < 0.48) {
      // Pattern 2: Two lanes blocked (1 monolith/boulder + 1 jump/slide), 1 lane completely open
      this.spawnObstacle(pick(blockTypes), laneB, z);
      const secondType = Math.random() < 0.5 ? pick(jumpTypes) : pick(slideTypes);
      this.spawnObstacle(secondType, laneC, z);
      this.spawnCoinLine(safeLane, z + 4, 5, 2.1, 0.85);
    } else if (patternRoll < 0.72) {
      // Pattern 3: All 3 lanes have action, but safeLane is a clean JUMP with a guiding coin arc!
      const jType = pick(jumpTypes);
      this.spawnObstacle(jType, safeLane, z);
      this.spawnCoinArc(safeLane, z, 5, 6.4, 2.45);
      this.spawnObstacle(pick(blockTypes), laneB, z);
      if (difficulty > 0.2 || Math.random() < 0.65) {
        this.spawnObstacle(pick(blockTypes), laneC, z);
      }
    } else {
      // Pattern 4: All 3 lanes have action, but safeLane is a clean SLIDE with a low coin trail!
      const sType = pick(slideTypes);
      this.spawnObstacle(sType, safeLane, z);
      this.spawnCoinLine(safeLane, z + 3.5, 4, 2.2, 0.52);
      this.spawnObstacle(pick(blockTypes), laneB, z);
      if (difficulty > 0.15 || Math.random() < 0.6) {
        this.spawnObstacle(Math.random() < 0.5 ? pick(jumpTypes) : 'stone_block', laneC, z);
      }
    }

    // Periodically spawn a power-up ahead in a safe spot
    this.wavesSincePowerUp++;
    if (this.wavesSincePowerUp >= 4 && Math.random() < 0.52) {
      this.wavesSincePowerUp = 0;
      const puLane = lanes[Math.floor(Math.random() * 3)];
      this.spawnPowerUp(puLane, z - 8.5);
    }

    // Fair spacing scales with running speed so player always has reaction & landing time
    const baseGap = THREE.MathUtils.lerp(20.5, 16.5, difficulty);
    const speedFactor = speed / 17.5;
    this.spawnTimerZ -= baseGap * Math.max(1.0, speedFactor * 0.92);
  }

  public update(
    dt: number,
    time: number,
    speed: number,
    distance: number,
    playerX: number,
    playerY: number,
    magnetActive: boolean
  ): { coinsCollected: number; powerUpsCollected: PowerUpType[] } {
    const moveZ = speed * dt;
    this.spawnTimerZ += moveZ;

    // Keep spawning ahead out to -135m
    while (this.spawnTimerZ > -135) {
      this.spawnNextWave(distance, speed);
    }

    // Update obstacles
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

      if (o.type === 'rolling_boulder' && o.animNode) {
        o.animNode.rotation.x += stepZ * 1.1;
      } else if (o.type === 'fire_trap' && o.animNode) {
        const s = 0.88 + Math.sin(time * 20 + o.id) * 0.18;
        o.animNode.scale.set(1, s, 1);
      }

      if (o.z > 18) {
        this.group.remove(o.mesh);
        this.obstacles.splice(i, 1);
      }
    }

    // Update coins & check collection
    let coinsCollected = 0;
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += moveZ;
      c.mesh.rotation.y = time * 3.4 + i * 0.4;

      if (magnetActive && c.z > -16 && c.z < 3.5) {
        c.magnetized = true;
      }
      if (c.magnetized) {
        c.x = THREE.MathUtils.lerp(c.x, playerX, Math.min(1, dt * 14));
        c.y = THREE.MathUtils.lerp(c.y, playerY + 0.9, Math.min(1, dt * 14));
        c.z = THREE.MathUtils.lerp(c.z, 0, Math.min(1, dt * 14));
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

    // Update power-ups & check collection
    const powerUpsCollected: PowerUpType[] = [];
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

  public checkCollisions(
    playerX: number,
    playerY: number,
    isSliding: boolean,
    shieldActive: boolean,
    boostActive: boolean
  ): CollisionResult {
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

      // Gap collision: player falls if on ground over the chasm
      if (o.isGap) {
        if (playerY <= 0.24 && dz < o.halfLength * 0.82 && dx < o.halfWidth * 0.85) {
          if (boostActive) {
            // Speed boost leaps/glides across gaps safely!
            continue;
          }
          if (shieldActive) {
            o.hit = true;
            return { type: 'shield_save', obstaclePos: o.mesh.position.clone() };
          }
          o.hit = true;
          return { type: 'gap_fall', obstaclePos: o.mesh.position.clone() };
        }
        continue;
      }

      // Vertical overlap check
      if (pMaxY > o.minY && pMinY < o.maxY) {
        if (boostActive) {
          o.smashed = true;
          o.smashVel.set((ox >= playerX ? 1 : -1) * (8 + Math.random() * 6), 11, -14);
          return { type: 'boost_smash', obstaclePos: o.mesh.position.clone() };
        }

        if (shieldActive) {
          o.smashed = true;
          o.smashVel.set((ox >= playerX ? 1 : -1) * 7, 9, -8);
          return { type: 'shield_save', obstaclePos: o.mesh.position.clone() };
        }

        // Fair side-glance check: if player barely clipped the outer edge of an obstacle during a lane switch, trigger a stumble instead of instant death!
        if (dx > o.halfWidth - 0.16 && o.type !== 'low_branch' && o.type !== 'temple_trap') {
          o.hit = true;
          return { type: 'stumble', obstaclePos: o.mesh.position.clone() };
        }

        o.hit = true;
        return { type: 'fatal', obstaclePos: o.mesh.position.clone() };
      }
    }

    return { type: 'none' };
  }
}
