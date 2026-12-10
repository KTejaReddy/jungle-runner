import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BiomeType, CHUNK_LENGTH, LANE_WIDTH, TRACK_WIDTH } from './types';

export interface WorldTextures {
  templeStone: THREE.Texture;
  templeStoneNormal: THREE.Texture;
  templeStoneRoughness: THREE.Texture;
  woodPlanks: THREE.Texture;
  jungleFoliage: THREE.Texture;
  mossRock: THREE.Texture;
  mossRockNormal: THREE.Texture;
  mossRockRoughness: THREE.Texture;
}

interface TrackChunk {
  group: THREE.Group;
  z: number;
  biome: BiomeType;
  swayItems: THREE.Object3D[];
  waterMeshes: THREE.Mesh[];
  flameMeshes: THREE.Mesh[];
  mistMeshes: THREE.Mesh[];
}

const CHUNK_COUNT = 9;
const BIOME_ORDER: BiomeType[] = [
  'temple_road',
  'rope_bridge',
  'waterfall_gorge',
  'ruin_cavern',
];

export class WorldManager {
  public readonly group = new THREE.Group();
  private chunks: TrackChunk[] = [];
  private archTemplate: THREE.Object3D | null = null;
  private textures: WorldTextures;

  // Shared materials
  private stoneRoadMat: THREE.MeshStandardMaterial;
  private stoneCurbMat: THREE.MeshStandardMaterial;
  private woodBridgeMat: THREE.MeshStandardMaterial;
  private mossRockMat: THREE.MeshStandardMaterial;
  private foliageMat: THREE.MeshStandardMaterial;
  private barkMat: THREE.MeshStandardMaterial;
  private waterMat: THREE.MeshStandardMaterial;
  private mistMat: THREE.MeshBasicMaterial;
  private runeGlowMat: THREE.MeshStandardMaterial;
  private flameMat: THREE.MeshBasicMaterial;
  private ropeMat: THREE.MeshStandardMaterial;

  // Shared geometries
  private trunkGeo: THREE.CylinderGeometry;
  private frondGeo: THREE.ConeGeometry;
  private bushGeo: THREE.DodecahedronGeometry;
  private cliffGeo: THREE.DodecahedronGeometry;

  // Ambient fireflies / jungle spores
  private sporePoints: THREE.Points;
  private sporePositions: Float32Array;
  private chunkCounter = 0;

  constructor(textures: WorldTextures) {
    this.textures = textures;

    const stoneRoadTex = textures.templeStone.clone();
    stoneRoadTex.needsUpdate = true;
    stoneRoadTex.wrapS = THREE.RepeatWrapping;
    stoneRoadTex.wrapT = THREE.RepeatWrapping;
    stoneRoadTex.repeat.set(2, 6);
    stoneRoadTex.colorSpace = THREE.SRGBColorSpace;

    const stoneRoadNorm = textures.templeStoneNormal.clone();
    stoneRoadNorm.needsUpdate = true;
    stoneRoadNorm.wrapS = THREE.RepeatWrapping;
    stoneRoadNorm.wrapT = THREE.RepeatWrapping;
    stoneRoadNorm.repeat.set(2, 6);

    const stoneRoadRough = textures.templeStoneRoughness.clone();
    stoneRoadRough.needsUpdate = true;
    stoneRoadRough.wrapS = THREE.RepeatWrapping;
    stoneRoadRough.wrapT = THREE.RepeatWrapping;
    stoneRoadRough.repeat.set(2, 6);

    this.stoneRoadMat = new THREE.MeshStandardMaterial({
      map: stoneRoadTex,
      normalMap: stoneRoadNorm,
      roughnessMap: stoneRoadRough,
      roughness: 0.85,
      metalness: 0.05,
    });

    this.stoneCurbMat = new THREE.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughnessMap: textures.mossRockRoughness,
      roughness: 0.88,
      color: 0xc2cab8,
    });

    const woodTex = textures.woodPlanks.clone();
    woodTex.needsUpdate = true;
    woodTex.wrapS = THREE.RepeatWrapping;
    woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(2, 6);
    woodTex.colorSpace = THREE.SRGBColorSpace;

    this.woodBridgeMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.82,
      metalness: 0.05,
    });

    this.mossRockMat = new THREE.MeshStandardMaterial({
      map: textures.mossRock,
      normalMap: textures.mossRockNormal,
      roughness: 0.9,
      color: 0x9aa892,
    });

    this.foliageMat = new THREE.MeshStandardMaterial({
      map: textures.jungleFoliage,
      roughness: 0.72,
      color: 0x8ee27a,
    });

    this.barkMat = new THREE.MeshStandardMaterial({
      map: textures.woodPlanks,
      roughness: 0.9,
      color: 0x6b472b,
    });

    // Procedural water texture for scrolling waterfall
    const waterCanvas = document.createElement('canvas');
    waterCanvas.width = 128;
    waterCanvas.height = 128;
    const wctx = waterCanvas.getContext('2d')!;
    const grad = wctx.createLinearGradient(0, 0, 128, 0);
    grad.addColorStop(0, '#1fa8b8');
    grad.addColorStop(0.3, '#5ce6f2');
    grad.addColorStop(0.55, '#c8fbff');
    grad.addColorStop(0.8, '#38c8d8');
    grad.addColorStop(1, '#1fa8b8');
    wctx.fillStyle = grad;
    wctx.fillRect(0, 0, 128, 128);
    wctx.fillStyle = 'rgba(255,255,255,0.42)';
    for (let i = 0; i < 18; i++) {
      wctx.fillRect((i * 19) % 120, (i * 29) % 120, 6, 36);
    }
    const waterTex = new THREE.CanvasTexture(waterCanvas);
    waterTex.wrapS = THREE.RepeatWrapping;
    waterTex.wrapT = THREE.RepeatWrapping;
    waterTex.repeat.set(1, 3);
    waterTex.colorSpace = THREE.SRGBColorSpace;

    this.waterMat = new THREE.MeshStandardMaterial({
      map: waterTex,
      color: 0x7ef3ff,
      emissive: 0x166c7a,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.86,
      roughness: 0.15,
    });

    this.mistMat = new THREE.MeshBasicMaterial({
      color: 0xdff8f2,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    this.runeGlowMat = new THREE.MeshStandardMaterial({
      color: 0x22f5c5,
      emissive: 0x18e0b0,
      emissiveIntensity: 2.0,
      roughness: 0.25,
    });

    this.flameMat = new THREE.MeshBasicMaterial({
      color: 0xff9a22,
      transparent: true,
      opacity: 0.9,
    });

    this.ropeMat = new THREE.MeshStandardMaterial({
      color: 0xb68d52,
      roughness: 0.92,
    });

    this.trunkGeo = new THREE.CylinderGeometry(0.24, 0.42, 6.2, 8);
    this.frondGeo = new THREE.ConeGeometry(2.1, 3.2, 7);
    this.bushGeo = new THREE.DodecahedronGeometry(1.4, 1);
    this.cliffGeo = new THREE.DodecahedronGeometry(4.5, 1);

    // Floating sunlit jungle spores / fireflies
    const sporeCount = 110;
    this.sporePositions = new Float32Array(sporeCount * 3);
    for (let i = 0; i < sporeCount; i++) {
      this.sporePositions[i * 3] = (Math.random() - 0.5) * 26;
      this.sporePositions[i * 3 + 1] = 0.8 + Math.random() * 8.5;
      this.sporePositions[i * 3 + 2] = 10 - Math.random() * 145;
    }
    const sporeGeo = new THREE.BufferGeometry();
    sporeGeo.setAttribute('position', new THREE.BufferAttribute(this.sporePositions, 3));
    const sporeMat = new THREE.PointsMaterial({
      color: 0xfff3a8,
      size: 0.22,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.sporePoints = new THREE.Points(sporeGeo, sporeMat);
    this.group.add(this.sporePoints);
  }

  public async loadAssets(loader: GLTFLoader): Promise<void> {
    try {
      const gltf = await loader.loadAsync('assets/models/temple_arch.glb');
      const arch = gltf.scene;
      arch.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          const mat = m.material as THREE.MeshStandardMaterial;
          if (mat && mat.name === 'ArchStone') {
            mat.map = this.textures.templeStone;
            mat.normalMap = this.textures.templeStoneNormal;
            mat.needsUpdate = true;
          } else if (mat && mat.name === 'ArchDark') {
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

  private getBiomeForIndex(index: number): BiomeType {
    // Rotate biome every 7 chunks (~168m)
    const cycle = Math.floor(index / 7) % BIOME_ORDER.length;
    return BIOME_ORDER[cycle];
  }

  public getCurrentBiome(): BiomeType {
    // Return biome of chunk covering z = 0
    for (const c of this.chunks) {
      if (c.z >= -CHUNK_LENGTH * 0.5 && c.z <= CHUNK_LENGTH * 0.5) {
        return c.biome;
      }
    }
    return 'temple_road';
  }

  public rebuildInitialChunks(): void {
    for (const c of this.chunks) {
      this.group.remove(c.group);
    }
    this.chunks = [];
    this.chunkCounter = 0;

    // Place chunks from z = +CHUNK_LENGTH behind player all the way to -168m ahead
    for (let i = 0; i < CHUNK_COUNT; i++) {
      const z = CHUNK_LENGTH - i * CHUNK_LENGTH;
      const biome = i < 2 ? 'temple_road' : this.getBiomeForIndex(this.chunkCounter);
      const chunk = this.createChunk(z, biome, this.chunkCounter);
      this.chunkCounter++;
      this.chunks.push(chunk);
      this.group.add(chunk.group);
    }
  }

  private createPalmTree(x: number, z: number, scale: number): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const trunk = new THREE.Mesh(this.trunkGeo, this.barkMat);
    trunk.position.y = 3.0 * scale;
    trunk.scale.set(scale, scale, scale);
    trunk.rotation.z = (x < 0 ? -1 : 1) * 0.12;
    trunk.castShadow = true;
    g.add(trunk);

    const canopy = new THREE.Group();
    canopy.position.set((x < 0 ? 0.35 : -0.35) * scale, 5.8 * scale, 0);
    for (let i = 0; i < 4; i++) {
      const frond = new THREE.Mesh(this.frondGeo, this.foliageMat);
      const ang = (i / 4) * Math.PI * 2 + 0.4;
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

  private createChunk(zPos: number, biome: BiomeType, idx: number): TrackChunk {
    const g = new THREE.Group();
    g.position.z = zPos;
    const swayItems: THREE.Object3D[] = [];
    const waterMeshes: THREE.Mesh[] = [];
    const flameMeshes: THREE.Mesh[] = [];
    const mistMeshes: THREE.Mesh[] = [];

    const isBridge = biome === 'rope_bridge';

    // 1. Main Running Surface
    const deckGeo = new THREE.BoxGeometry(TRACK_WIDTH, isBridge ? 0.45 : 1.2, CHUNK_LENGTH);
    const deck = new THREE.Mesh(deckGeo, isBridge ? this.woodBridgeMat : this.stoneRoadMat);
    deck.position.y = isBridge ? -0.225 : -0.6;
    deck.receiveShadow = true;
    g.add(deck);

    // Subtle carved lane divider strips so 3 lanes read effortlessly
    const dividerGeo = new THREE.BoxGeometry(0.14, 0.04, CHUNK_LENGTH);
    const dividerMat = isBridge ? this.ropeMat : this.stoneCurbMat;
    for (const lx of [-LANE_WIDTH * 0.5, LANE_WIDTH * 0.5]) {
      const strip = new THREE.Mesh(dividerGeo, dividerMat);
      strip.position.set(lx, 0.01, 0);
      strip.receiveShadow = true;
      g.add(strip);
    }

    // 2. Side Curbs or Rope Bridge Railings
    if (isBridge) {
      const postGeo = new THREE.CylinderGeometry(0.14, 0.16, 1.5, 8);
      const railGeo = new THREE.CylinderGeometry(0.06, 0.06, CHUNK_LENGTH, 6);
      railGeo.rotateX(Math.PI / 2);
      for (const side of [-1, 1]) {
        const edgeX = side * (TRACK_WIDTH * 0.5 + 0.15);
        const railTop = new THREE.Mesh(railGeo, this.ropeMat);
        railTop.position.set(edgeX, 1.15, 0);
        g.add(railTop);
        const railMid = new THREE.Mesh(railGeo, this.ropeMat);
        railMid.position.set(edgeX, 0.62, 0);
        g.add(railMid);
        for (let pz = -CHUNK_LENGTH * 0.4; pz <= CHUNK_LENGTH * 0.4; pz += 6) {
          const post = new THREE.Mesh(postGeo, this.barkMat);
          post.position.set(edgeX, 0.6, pz);
          post.castShadow = true;
          g.add(post);
        }
      }
      // Deep river far below bridge
      const river = new THREE.Mesh(new THREE.PlaneGeometry(52, CHUNK_LENGTH), this.waterMat);
      river.rotation.x = -Math.PI / 2;
      river.position.y = -11.5;
      g.add(river);
      waterMeshes.push(river);
    } else {
      const curbGeo = new THREE.BoxGeometry(0.75, 0.65, CHUNK_LENGTH);
      for (const side of [-1, 1]) {
        const curb = new THREE.Mesh(curbGeo, this.stoneCurbMat);
        curb.position.set(side * (TRACK_WIDTH * 0.5 + 0.36), 0.12, 0);
        curb.receiveShadow = true;
        curb.castShadow = true;
        g.add(curb);
      }

      // Lush jungle floor flanks outside the temple road
      const bankGeo = new THREE.BoxGeometry(26, 2.0, CHUNK_LENGTH);
      for (const side of [-1, 1]) {
        const bank = new THREE.Mesh(bankGeo, this.foliageMat);
        bank.position.set(side * (TRACK_WIDTH * 0.5 + 13.7), -1.1, 0);
        bank.receiveShadow = true;
        g.add(bank);
      }
    }

    // 3. Biome-specific architecture & nature
    if (this.archTemplate && (biome === 'ruin_cavern' || idx % 2 === 1)) {
      const arch = this.archTemplate.clone();
      arch.position.set(0, 0, 0);
      g.add(arch);
    }

    if (biome === 'waterfall_gorge') {
      // Towering mossy cliffs with cascading waterfalls & rising mist
      for (const side of [-1, 1]) {
        const cliff = new THREE.Mesh(this.cliffGeo, this.mossRockMat);
        cliff.scale.set(1.4, 2.8, 2.6);
        cliff.position.set(side * 13.5, 6.5, 0);
        g.add(cliff);

        // Waterfall ribbon
        const wf = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 18), this.waterMat);
        wf.position.set(side * 9.3, 6.8, side * 2.5);
        wf.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        g.add(wf);
        waterMeshes.push(wf);

        // Rising mist spheres at waterfall base
        for (let m = 0; m < 3; m++) {
          const mist = new THREE.Mesh(new THREE.SphereGeometry(1.9, 10, 8), this.mistMat);
          mist.position.set(side * 8.0, 0.6 + m * 0.8, (m - 1) * 3.5);
          mist.userData.baseY = mist.position.y;
          mist.userData.phase = m * 2.1 + idx;
          g.add(mist);
          mistMeshes.push(mist);
        }
      }
    } else if (biome === 'ruin_cavern') {
      // Ancient ruin pillars with glowing runes and warm temple torches
      const torchPostGeo = new THREE.CylinderGeometry(0.22, 0.30, 2.2, 8);
      const flameGeo = new THREE.ConeGeometry(0.32, 0.85, 7);
      for (const side of [-1, 1]) {
        const wall = new THREE.Mesh(this.cliffGeo, this.mossRockMat);
        wall.scale.set(1.5, 2.6, 2.7);
        wall.position.set(side * 12.6, 5.5, 0);
        g.add(wall);

        // Glowing ancient rune slab on canyon wall
        const rune = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.4, 0.9), this.runeGlowMat);
        rune.position.set(side * 7.6, 3.2, -5.5);
        g.add(rune);

        // Torch brazier
        const post = new THREE.Mesh(torchPostGeo, this.stoneCurbMat);
        post.position.set(side * (TRACK_WIDTH * 0.5 + 0.85), 1.1, 6);
        g.add(post);

        const flame = new THREE.Mesh(flameGeo, this.flameMat);
        flame.position.set(side * (TRACK_WIDTH * 0.5 + 0.85), 2.55, 6);
        g.add(flame);
        flameMeshes.push(flame);
      }
    } else {
      // Dense tropical palm trees, bushes, and mossy boulders flanking the path
      for (const side of [-1, 1]) {
        const tree1 = this.createPalmTree(side * (7.2 + (idx % 3) * 0.9), -6.0, 1.05 + (idx % 2) * 0.18);
        g.add(tree1);
        if (tree1.userData.canopy) swayItems.push(tree1.userData.canopy);

        const tree2 = this.createPalmTree(side * (8.6 + ((idx + 1) % 3) * 1.1), 5.5, 0.92 + (idx % 3) * 0.12);
        g.add(tree2);
        if (tree2.userData.canopy) swayItems.push(tree2.userData.canopy);

        if (!isBridge) {
          for (let b = 0; b < 3; b++) {
            const bush = new THREE.Mesh(this.bushGeo, this.foliageMat);
            bush.scale.set(1.1, 0.72, 1.1);
            bush.position.set(side * (5.9 + (b % 2) * 1.4), 0.55, -8 + b * 8);
            g.add(bush);
            swayItems.push(bush);
          }
          // Outer lush jungle ridge silhouettes for horizon depth
          const ridge = new THREE.Mesh(this.cliffGeo, this.foliageMat);
          ridge.scale.set(2.4, 1.4 + (idx % 3) * 0.35, 3.0);
          ridge.position.set(side * 22.0, 2.2, (idx % 2 === 0 ? -4 : 4));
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
      mistMeshes,
    };
  }

  public update(dt: number, time: number, speed: number): void {
    // Scroll waterfalls & river texture
    if (this.waterMat.map) {
      this.waterMat.map.offset.y += dt * 1.65;
    }

    // Move chunks toward +Z (behind camera) and recycle to far -Z
    let minZ = Infinity;
    for (const c of this.chunks) {
      c.z += speed * dt;
      c.group.position.z = c.z;
      if (c.z < minZ) minZ = c.z;

      // Animate swaying leaves & bushes
      for (let i = 0; i < c.swayItems.length; i++) {
        c.swayItems[i].rotation.z = Math.sin(time * 2.2 + i * 1.3 + c.z * 0.05) * 0.065;
      }

      // Animate torch flames
      for (let i = 0; i < c.flameMeshes.length; i++) {
        const f = c.flameMeshes[i];
        const flicker = 0.88 + Math.sin(time * 18 + i * 2.4) * 0.18;
        f.scale.set(flicker, 0.9 + Math.cos(time * 23 + i) * 0.22, flicker);
      }

      // Animate drifting mist
      for (let i = 0; i < c.mistMeshes.length; i++) {
        const m = c.mistMeshes[i];
        const ph = (m.userData.phase as number) || 0;
        m.position.y = (m.userData.baseY as number) + Math.sin(time * 1.4 + ph) * 0.45;
        const sc = 0.95 + Math.sin(time * 1.1 + ph) * 0.15;
        m.scale.setScalar(sc);
      }
    }

    // Recycle any chunk that passed well behind the camera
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

    // Scroll ambient jungle fireflies/spores
    const pos = this.sporePoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let z = pos.getZ(i) + speed * dt * 0.72;
      let y = pos.getY(i) + Math.sin(time * 2.0 + i) * dt * 0.35;
      if (z > 14) {
        z -= 155;
        y = 0.8 + Math.random() * 8.2;
      }
      pos.setY(i, y);
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
  }
}
