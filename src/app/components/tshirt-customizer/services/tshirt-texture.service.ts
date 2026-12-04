import { Injectable } from '@angular/core';
import * as THREE from 'three';
import { FabricPreset } from '../models/tshirt-customizer.models';

export const FABRIC_PRESETS: FabricPreset[] = [
  {
    id: 'cotton',
    name: 'Ring-Spun Cotton',
    description: 'Clean, smooth everyday combed cotton with ultra-fine micro-weave and soft matte finish.',
    roughness: 0.91,
    sheen: 0.18,
    sheenRoughness: 0.85,
    sheenColor: '#ffffff',
    specularIntensity: 0.08,
    normalScale: 0.08,
    repeat: 1.0
  },
  {
    id: 'heavy-cotton',
    name: 'Heavyweight 240 GSM',
    description: 'Structured streetwear jersey with dense yarn, minimal surface detail and deep matte drape.',
    roughness: 0.95,
    sheen: 0.12,
    sheenRoughness: 0.9,
    sheenColor: '#f8fafc',
    specularIntensity: 0.05,
    normalScale: 0.14,
    repeat: 1.0
  },
  {
    id: 'linen',
    name: 'Slub Linen Blend',
    description: 'Natural organic cross-hatch woven fibers with subtle textured slub character.',
    roughness: 0.88,
    sheen: 0.22,
    sheenRoughness: 0.72,
    sheenColor: '#f8fafc',
    specularIntensity: 0.12,
    normalScale: 0.28,
    repeat: 1.2
  },
  {
    id: 'silk-blend',
    name: 'Silk-Lustre Modal',
    description: 'Ultra-smooth high-drape luxury finish with soft, realistic microfiber sheen.',
    roughness: 0.56,
    sheen: 0.78,
    sheenRoughness: 0.38,
    sheenColor: '#ffffff',
    specularIntensity: 0.32,
    normalScale: 0.04,
    repeat: 1.0
  },
  {
    id: 'tech-mesh',
    name: 'Athletic Cool-Dry',
    description: 'Performance technical knit with subtle breathable micro-pique pattern.',
    roughness: 0.74,
    sheen: 0.38,
    sheenRoughness: 0.55,
    sheenColor: '#f1f5f9',
    specularIntensity: 0.24,
    normalScale: 0.26,
    repeat: 1.4
  }
];

@Injectable({
  providedIn: 'root'
})
export class TshirtTextureService {
  private textureLoader = new THREE.TextureLoader();
  private loadedTextures: Map<string, THREE.Texture> = new Map();

  /**
   * Load base asset texture with proper colorSpace and wrapping
   */
  loadTexture(url: string, isSRGB: boolean): Promise<THREE.Texture> {
    const cached = this.loadedTextures.get(url);
    if (cached) return Promise.resolve(cached);

    return new Promise((resolve) => {
      this.textureLoader.load(
        url,
        (tex) => {
          tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          this.loadedTextures.set(url, tex);
          resolve(tex);
        },
        undefined,
        (err) => {
          console.warn(`Failed loading texture from ${url}`, err);
          // Fallback 1x1 data texture
          const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
          fallback.needsUpdate = true;
          this.loadedTextures.set(url, fallback);
          resolve(fallback);
        }
      );
    });
  }

  /**
   * Convert Gloss map into PBR Roughness map using offscreen canvas
   */
  createRoughnessFromGloss(glossTex: THREE.Texture, baseFloor = 0.45): THREE.Texture {
    if (!glossTex.image || !(glossTex.image instanceof HTMLImageElement)) {
      return glossTex;
    }

    try {
      const img = glossTex.image;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(img.width || 1024, 2048);
      canvas.height = Math.min(img.height || 1024, 2048);
      const ctx = canvas.getContext('2d');
      if (!ctx) return glossTex;

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;

      // Invert gloss: Roughness = 1.0 - Gloss
      for (let i = 0; i < data.length; i += 4) {
        const gloss = data[i] / 255.0;
        const clothRoughness = Math.min(0.98, Math.max(baseFloor, (1.0 - gloss) * 0.85 + 0.15));
        const val = Math.round(clothRoughness * 255);
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }

      ctx.putImageData(imgData, 0, 0);
      const roughnessTex = new THREE.CanvasTexture(canvas);
      roughnessTex.wrapS = THREE.RepeatWrapping;
      roughnessTex.wrapT = THREE.RepeatWrapping;
      roughnessTex.generateMipmaps = true;
      roughnessTex.needsUpdate = true;
      this.loadedTextures.set('generated-roughness', roughnessTex);
      return roughnessTex;
    } catch (e) {
      console.warn('Roughness conversion skipped', e);
      return glossTex;
    }
  }

  /**
   * Create and cache a pure solid-white (#FFFFFF) diffuse texture for clean cotton rendering
   */
  getCleanWhiteTexture(): THREE.CanvasTexture {
    const cacheKey = 'procedural-clean-white';
    const cached = this.loadedTextures.get(cacheKey);
    if (cached && cached instanceof THREE.CanvasTexture) {
      return cached;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.center.set(0.5, 0.5);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    this.loadedTextures.set(cacheKey, tex);
    return tex;
  }

  /**
   * Generate and cache a seamless, periodic procedural fabric micro-weave normal map
   */
  generateProceduralWeaveNormal(presetId: string): THREE.CanvasTexture {
    const cacheKey = `procedural-normal:${presetId}`;
    const cached = this.loadedTextures.get(cacheKey);
    if (cached && cached instanceof THREE.CanvasTexture) {
      return cached;
    }

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.createImageData(size, size);
    const data = imgData.data;

    // Precompute seamless periodic heightfield h(x, y) using integer cycles over [0, 2*PI)
    const heightField = new Float32Array(size * size);
    const twoPi = Math.PI * 2;

    for (let y = 0; y < size; y++) {
      const v = (y / size) * twoPi;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * twoPi;
        let h = 0;

        if (presetId === 'linen') {
          // Natural slubbed warp & weft plain weave with organic thread thickness variation
          const slubU = 1.0 + 0.22 * Math.sin(u * 2 + Math.cos(v * 3));
          const slubV = 1.0 + 0.22 * Math.cos(v * 2 + Math.sin(u * 3));
          const warp = Math.sin(u * 10) * slubU;
          const weft = Math.sin(v * 10) * slubV;
          const overUnder = Math.sin(u * 10) * Math.sin(v * 10) * 0.45;
          h = (warp + weft) * 0.45 + overUnder;
        } else if (presetId === 'tech-mesh') {
          // Clean staggered micro-pique / athletic knit dimples
          const a = Math.cos(u * 12) * Math.cos(v * 12);
          const b = Math.cos((u + Math.PI / 12) * 12) * Math.cos((v + Math.PI / 12) * 12);
          h = Math.max(a, b * 0.85) * 0.75;
        } else if (presetId === 'heavy-cotton') {
          // Denser structured jersey knit
          const wale = Math.cos(u * 12);
          const course = Math.cos(v * 12 + 0.45 * Math.cos(u * 12));
          h = (wale * 0.4 + course * 0.6) * 0.55;
        } else if (presetId === 'silk-blend') {
          // Ultra-fine satin/modal diagonal twill
          const satin = Math.sin(u * 20 + v * 10) * 0.28 + Math.cos(v * 20) * 0.12;
          h = satin;
        } else {
          // Ring-spun cotton: fine single-jersey micro-knit
          const wale = Math.cos(u * 16);
          const course = Math.cos(v * 16 + 0.35 * Math.cos(u * 16));
          h = (wale * 0.35 + course * 0.65) * 0.38;
        }

        heightField[y * size + x] = h;
      }
    }

    const strength = 1.35;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;

        const dX = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
        const dY = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;

        let nx = -dX;
        let ny = -dY;
        let nz = 1.0;
        const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const idx = (y * size + x) * 4;
        data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.center.set(0.5, 0.5);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;

    const baseRepeatMap: Record<string, number> = {
      'cotton': 18,
      'heavy-cotton': 14,
      'linen': 12,
      'silk-blend': 22,
      'tech-mesh': 15
    };
    const baseRepeat = baseRepeatMap[presetId] ?? 18;
    tex.userData['baseRepeat'] = baseRepeat;
    tex.repeat.set(baseRepeat, baseRepeat);
    tex.needsUpdate = true;

    this.loadedTextures.set(cacheKey, tex);
    return tex;
  }

  /**
   * Generates a surface-conforming Garment Atlas UV attribute.
   * Maps 3D garment sections (front, back, left sleeve, right sleeve, collar, patch)
   * to their respective pattern pieces on a 16:9 texture atlas.
   */
  generateGarmentAtlasUV(geometry: THREE.BufferGeometry): THREE.BufferAttribute {
    const pos = geometry.attributes['position'] as THREE.BufferAttribute;
    const rawUV = geometry.attributes['uv'] as THREE.BufferAttribute;
    if (!pos || !rawUV) return rawUV;

    const count = pos.count;
    const atlasData = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const u = rawUV.getX(i);
      const v = rawUV.getY(i);

      let nu = u;
      let nv = v;

      if (v > 2.0) {
        // Collar / Neckband (Raw U: [0.58, 1.04], V: [2.20, 2.22])
        nu = ((u - 0.58) / 0.457) * (0.640 - 0.496) + 0.496;
        nv = ((v - 2.201) / 0.019) * (0.988 - 0.912) + 0.912;
      } else if (u < -0.5) {
        // Left Sleeve (Person's right, negative X)
        if (v > 1.326) {
          // Upper sleeve
          nu = ((u + 1.058) / 0.416) * (0.133 - 0.007) + 0.007;
          nv = ((v - 1.326) / 0.327) * (0.960 - 0.385) + 0.385;
        } else {
          // Cuff / Lower sleeve
          nu = ((u + 1.058) / 0.416) * (0.105 - 0.005) + 0.005;
          nv = ((v - 1.304) / 0.023) * (0.380 - 0.035) + 0.035;
        }
      } else if (x > 70 && (y > 1200 || y > 0)) {
        // Right Sleeve (Person's left, positive X)
        if (v > 0.055) {
          // Upper sleeve
          nu = ((u + 0.208) / 0.416) * (0.993 - 0.870) + 0.870;
          nv = ((v - 0.055) / 0.326) * (0.960 - 0.385) + 0.385;
        } else {
          // Cuff / Lower sleeve
          nu = ((u + 0.208) / 0.416) * (0.995 - 0.895) + 0.895;
          nv = Math.max(0.035, Math.min(0.380, ((v - 0.002) / 0.053) * (0.380 - 0.035) + 0.035));
        }
      } else if (u > 0.9 && v > 1.5) {
        // Neck Patch / Tag
        nu = ((u - 0.956) / 0.048) * (0.535 - 0.490) + 0.490;
        nv = ((v - 1.567) / 0.025) * (0.885 - 0.765) + 0.765;
      } else if (z >= -5) {
        // Front Body
        nu = ((u + 0.298) / 0.596) * (0.505 - 0.098) + 0.098;
        nv = ((v + 0.247) / 0.661) * (0.985 - 0.012) + 0.012;
      } else {
        // Back Body
        nu = ((u + 0.298) / 0.596) * (0.915 - 0.518) + 0.518;
        nv = ((v + 0.292) / 0.689) * (0.895 - 0.012) + 0.012;
      }

      atlasData[i * 2] = Math.max(0, Math.min(1, nu));
      atlasData[i * 2 + 1] = Math.max(0, Math.min(1, nv));
    }

    return new THREE.BufferAttribute(atlasData, 2);
  }

  /**
   * Builds clean, continuous, distortion-free UV channels (rawUV for repeating fabric patterns,
   * atlasUV for 16:9 sewing atlases) for the sculpted Hoodie GLB mesh while preserving its
   * original fragmented UV attribute as userData['bakedUV'] for Original Fleece mode.
   * Seam vertices are selectively split so patterns never wrap or stretch across islands.
   */
  prepareHoodieGeometry(sourceGeom: THREE.BufferGeometry): THREE.BufferGeometry {
    const pos = sourceGeom.attributes['position'] as THREE.BufferAttribute;
    const norm = sourceGeom.attributes['normal'] as THREE.BufferAttribute;
    const origUV = sourceGeom.attributes['uv'] as THREE.BufferAttribute;
    if (!pos || !origUV) return sourceGeom;

    const indexAttr = sourceGeom.index;
    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(pos.count / 3);

    const newPos: number[] = [];
    const newNorm: number[] = [];
    const newBakedUV: number[] = [];
    const newRawUV: number[] = [];
    const newAtlasUV: number[] = [];
    const newIndices: number[] = [];

    const vertCache = new Map<string, number>();

    const zMidAt = (x: number, y: number): number => {
      if (y > 0.56) return -0.048;
      const sleeveBlend = Math.min(1, Math.max(0, (Math.abs(x) - 0.35) / 0.2));
      return 0.046 * (1 - sleeveBlend) + 0.087 * sleeveBlend;
    };

    const getCornerUVs = (
      x: number,
      y: number,
      z: number,
      isFront: boolean,
      zone: number // 0=front, 1=back, 2=lsleeve, 3=rsleeve
    ): [number, number, number, number] => {
      // 1. Continuous Front/Back arc-length tileable UVs (consistent world-space scale)
      const zm = zMidAt(x, y);
      const sSign = x / Math.sqrt(x * x + 0.04);
      const arc = isFront ? Math.max(0, 0.22 - (z - zm)) : Math.max(0, 0.22 - (zm - z));
      const uWorld = x + 0.55 * sSign * arc;
      const rawU = isFront ? 0.5 + uWorld * 0.55 : 0.5 - uWorld * 0.55;
      const rawV = (y + 0.91) * 0.55;

      // 2. 16:9 Sewing-Atlas UVs mapped cleanly to front, back, left sleeve, right sleeve
      let atlasU = 0.5;
      let atlasV = 0.5;

      if (zone === 2) {
        // Left Sleeve
        const nx = THREE.MathUtils.clamp((x - -0.821) / (-0.36 - -0.821), 0, 1);
        const ny = THREE.MathUtils.clamp((y - -0.91) / (0.56 - -0.91), 0, 1);
        atlasU = 0.015 + nx * (0.125 - 0.015);
        atlasV = 0.05 + ny * (0.94 - 0.05);
      } else if (zone === 3) {
        // Right Sleeve
        const nx = THREE.MathUtils.clamp((x - 0.36) / (0.821 - 0.36), 0, 1);
        const ny = THREE.MathUtils.clamp((y - -0.91) / (0.56 - -0.91), 0, 1);
        atlasU = 0.875 + nx * (0.985 - 0.875);
        atlasV = 0.05 + ny * (0.94 - 0.05);
      } else if (zone === 0) {
        // Front Body + Hood Front
        const nx = THREE.MathUtils.clamp((x - -0.48) / 0.96, 0, 1);
        const ny = THREE.MathUtils.clamp((y - -0.91) / 1.82, 0, 1);
        atlasU = 0.11 + nx * (0.49 - 0.11);
        atlasV = 0.03 + ny * (0.96 - 0.03);
      } else {
        // Back Body + Hood Back
        const nx = THREE.MathUtils.clamp((-x - -0.48) / 0.96, 0, 1);
        const ny = THREE.MathUtils.clamp((y - -0.91) / 1.82, 0, 1);
        atlasU = 0.53 + nx * (0.9 - 0.53);
        atlasV = 0.03 + ny * (0.88 - 0.03);
      }

      return [rawU, rawV, atlasU, atlasV];
    };

    for (let t = 0; t < triCount; t++) {
      const ia = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const ib = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const ic = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

      const mx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
      const my = (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3;
      const mz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;

      const isFront = mz >= zMidAt(mx, my);
      const sleeveThresh = my < 0.56 ? 0.48 - Math.max(0, (my + 0.9) / 1.46) * 0.12 : 99;
      let zone = isFront ? 0 : 1;
      if (mx < -sleeveThresh) zone = 2;
      else if (mx > sleeveThresh) zone = 3;

      const corners = [ia, ib, ic];
      for (const vIdx of corners) {
        const key = `${vIdx}_${isFront ? 1 : 0}_${zone}`;
        let mappedIdx = vertCache.get(key);
        if (mappedIdx === undefined) {
          const x = pos.getX(vIdx);
          const y = pos.getY(vIdx);
          const z = pos.getZ(vIdx);

          newPos.push(x, y, z);
          if (norm) {
            newNorm.push(norm.getX(vIdx), norm.getY(vIdx), norm.getZ(vIdx));
          } else {
            newNorm.push(0, 0, 1);
          }
          newBakedUV.push(origUV.getX(vIdx), origUV.getY(vIdx));

          const [rawU, rawV, atlasU, atlasV] = getCornerUVs(x, y, z, isFront, zone);
          newRawUV.push(rawU, rawV);
          newAtlasUV.push(atlasU, atlasV);

          mappedIdx = newPos.length / 3 - 1;
          vertCache.set(key, mappedIdx);
        }
        newIndices.push(mappedIdx);
      }
    }

    const outGeom = new THREE.BufferGeometry();
    outGeom.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
    outGeom.setAttribute('normal', new THREE.Float32BufferAttribute(newNorm, 3));
    const bakedAttr = new THREE.Float32BufferAttribute(newBakedUV, 2);
    const rawAttr = new THREE.Float32BufferAttribute(newRawUV, 2);
    const atlasAttr = new THREE.Float32BufferAttribute(newAtlasUV, 2);

    outGeom.setAttribute('uv', rawAttr);
    outGeom.setIndex(newIndices);
    outGeom.userData['bakedUV'] = bakedAttr;
    outGeom.userData['rawUV'] = rawAttr;
    outGeom.userData['atlasUV'] = atlasAttr;
    outGeom.computeBoundingBox();
    outGeom.computeBoundingSphere();

    return outGeom;
  }

  dispose(): void {
    this.loadedTextures.forEach((tex) => tex.dispose());
    this.loadedTextures.clear();
  }
}

