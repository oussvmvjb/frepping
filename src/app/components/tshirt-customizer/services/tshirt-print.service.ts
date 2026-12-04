import { Injectable } from '@angular/core';
import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry';
import { DesignDecal } from '../models/tshirt-customizer.models';
import { TshirtMaterialService } from './tshirt-material.service';

@Injectable({
  providedIn: 'root'
})
export class TshirtPrintService {
  private targetMesh: THREE.Mesh | null = null;
  private fabricNormalMap: THREE.Texture | null = null;
  private fabricNormalScale = 0.08;
  private decalMeshes: Map<string, THREE.Mesh> = new Map();
  private decalTextures: Map<string, THREE.Texture> = new Map();

  // Raycaster for finding exact 3D surface points and surface normals
  private raycaster = new THREE.Raycaster();
  // Local proxy mesh for local-coordinate raycasting and projection (avoids double-transformations)
  private localProxyMesh = new THREE.Mesh();

  constructor(private materialService: TshirtMaterialService) {}

  /**
   * Set target T-shirt mesh for decal projection & fabric normal map
   */
  setTargetMesh(
    mesh: THREE.Mesh,
    fabricNormalMap?: THREE.Texture | null,
    fabricNormalScale?: number
  ): void {
    this.targetMesh = mesh;
    this.localProxyMesh.geometry = mesh.geometry;
    this.localProxyMesh.matrixWorld.identity();
    this.localProxyMesh.matrix.identity();
    if (fabricNormalMap !== undefined) {
      this.fabricNormalMap = fabricNormalMap;
    }
    if (fabricNormalScale !== undefined) {
      this.fabricNormalScale = fabricNormalScale;
    }
    this.removeAllDecals();
  }

  /**
   * Set or update the active fabric normal map so prints inherit fabric weave
   */
  setFabricNormalMap(normalMap: THREE.Texture | null, normalScale?: number): void {
    this.fabricNormalMap = normalMap;
    if (normalScale !== undefined) {
      this.fabricNormalScale = normalScale;
    }
    // Update existing decal materials
    this.decalMeshes.forEach((mesh) => {
      const mat = mesh.material as THREE.MeshPhysicalMaterial;
      if (mat) {
        mat.normalMap = normalMap;
        mat.normalScale = new THREE.Vector2(this.fabricNormalScale, this.fabricNormalScale);
        mat.needsUpdate = true;
      }
    });
  }

  /**
   * Create or update a surface-conforming decal on the 3D T-shirt
   */
  applyPrint(decal: DesignDecal, layerIndex = 0): void {
    if (!this.targetMesh) return;

    // 1. Calculate and lock aspect ratio and physical dimensions (cm)
    if (!decal.aspectRatio || decal.aspectRatio <= 0) {
      if (decal.image && decal.image.width > 0 && decal.image.height > 0) {
        decal.aspectRatio = decal.image.width / decal.image.height;
      } else {
        decal.aspectRatio = 1.0;
      }
    }

    if (decal.lockAspectRatio === undefined) {
      decal.lockAspectRatio = true;
    }

    // Default reference width: 22 cm for a standard graphic at 1.0x scale
    const baseWidthCm = 22.0;
    if (decal.lockAspectRatio) {
      decal.widthCm = Math.round(baseWidthCm * (decal.scale || 1.0) * 10) / 10;
      decal.heightCm = Math.round((decal.widthCm / decal.aspectRatio) * 10) / 10;
    } else {
      if (!decal.widthCm) decal.widthCm = Math.round(baseWidthCm * (decal.scale || 1.0) * 10) / 10;
      if (!decal.heightCm) decal.heightCm = Math.round((decal.widthCm / decal.aspectRatio) * 10) / 10;
    }

    // Compute scale relative to actual geometry height (normalized ~1.82 units = ~72 cm garment length)
    this.targetMesh.geometry.computeBoundingBox();
    const geomSize = new THREE.Vector3(1.5, 1.82, 0.5);
    const geomCenter = new THREE.Vector3(0, 0, 0);
    if (this.targetMesh.geometry.boundingBox) {
      this.targetMesh.geometry.boundingBox.getSize(geomSize);
      this.targetMesh.geometry.boundingBox.getCenter(geomCenter);
    }

    const unitsPerCm = Math.max(1.2, geomSize.y) / 72.0;
    const printSizeX = Math.max(0.08, decal.widthCm * unitsPerCm);
    const printSizeY = Math.max(0.08, decal.heightCm * unitsPerCm);
    const isSleeve = decal.side === 'sleeve-left' || decal.side === 'sleeve-right';
    // Sufficient depth to wrap curved torso/folds without clipping edges;
    // opposite-side/back-facing faces are explicitly filtered out below.
    const printDepth = isSleeve ? 0.30 : 0.42;
    const decalSize = new THREE.Vector3(printSizeX, printSizeY, printDepth);

    // 2. Exact Surface Sampling via Raycasting + Smoothed Macro-Normal
    const surfaceSample = this.sampleGarmentSurface(decal, geomSize, geomCenter);
    if (!surfaceSample) {
      console.warn('Could not find surface intersection on garment for decal', decal.name);
      return;
    }

    const { hitPoint, projectorNormal } = surfaceSample;

    // 3. Compute Projector Orientation
    // Shift projector box slightly inward along projectorNormal so curved chest/fold valleys
    // stay comfortably inside the depth volume while raised crests do not clip out the front.
    const projectorOrigin = hitPoint.clone().addScaledVector(projectorNormal, -0.04);
    const dummy = new THREE.Object3D();
    dummy.position.copy(projectorOrigin);
    dummy.lookAt(projectorOrigin.clone().add(projectorNormal));

    // Apply rotation around the surface normal (Z axis in the projector local space)
    dummy.rotateZ(THREE.MathUtils.degToRad(-(decal.rotation || 0)));

    // 4. Remove previous decal mesh for this ID
    this.removeDecalMesh(decal.id);

    // 5. Load or retrieve high-quality texture with cache invalidation on dataUrl change
    let texture = this.decalTextures.get(decal.id);
    const cachedUrl = texture?.userData?.['dataUrl'];
    if (!texture || cachedUrl !== decal.dataUrl) {
      if (texture) {
        texture.dispose();
      }
      const loader = new THREE.TextureLoader();
      texture = loader.load(decal.dataUrl, (loadedTex) => {
        loadedTex.needsUpdate = true;
      });
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = 8;
      texture.userData = { dataUrl: decal.dataUrl };
      this.decalTextures.set(decal.id, texture);
    }

    try {
      // 6. Generate Surface-Conforming Geometry in LOCAL space using localProxyMesh
      const rawDecalGeometry = new DecalGeometry(
        this.localProxyMesh,
        projectorOrigin,
        dummy.rotation,
        decalSize
      );

      // Filter out any back-facing / opposite-wall triangles captured by the deeper projector box
      const decalGeometry = this.filterFrontFacingDecalTriangles(
        rawDecalGeometry,
        projectorNormal,
        hitPoint,
        isSleeve ? 0.16 : 0.24
      );
      if (decalGeometry !== rawDecalGeometry) {
        rawDecalGeometry.dispose();
      }

      const layerRank = decal.zIndex !== undefined ? decal.zIndex : layerIndex + 1;

      // Controlled outward offset along each vertex's smooth surface normal so the print
      // sits cleanly above folded/curved garment triangles without z-fighting or clipping.
      const normalOffset = 0.004 + layerRank * 0.0006;
      const posAttr = decalGeometry.attributes['position'] as THREE.BufferAttribute;
      const normAttr = decalGeometry.attributes['normal'] as THREE.BufferAttribute;
      if (posAttr && normAttr) {
        const n = new THREE.Vector3();
        for (let i = 0; i < posAttr.count; i++) {
          n.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
          if (n.lengthSq() > 1e-6) {
            n.normalize();
          } else {
            n.copy(projectorNormal);
          }
          posAttr.setXYZ(
            i,
            posAttr.getX(i) + n.x * normalOffset,
            posAttr.getY(i) + n.y * normalOffset,
            posAttr.getZ(i) + n.z * normalOffset
          );
        }
        posAttr.needsUpdate = true;
      }

      // 7. Realistic Fabric-Printed Material
      const decalMaterial = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0xffffff),
        map: texture,
        normalMap: this.fabricNormalMap,
        normalScale: new THREE.Vector2(this.fabricNormalScale, this.fabricNormalScale),
        transparent: true,
        alphaTest: 0.01,
        opacity: decal.opacity !== undefined ? decal.opacity : 1.0,
        depthTest: true,
        depthWrite: false,
        side: THREE.FrontSide,
        // Depth bias handles sub-pixel z-fighting across curved folds
        polygonOffset: true,
        polygonOffsetFactor: -4.0 - layerRank,
        polygonOffsetUnits: -4.0,
        // Textile ink properties (matte screenprint / DTG ink)
        roughness: 0.85,
        metalness: 0.0,
        specularIntensity: 0.12,
        sheen: 0.2,
        sheenRoughness: 0.75,
        sheenColor: new THREE.Color(0xf8fafc)
      });

      // Inject fabric motion shader so decal vertices sway synchronously with garment
      this.materialService.injectFabricPhysicsShader(decalMaterial);

      const decalMesh = new THREE.Mesh(decalGeometry, decalMaterial);
      decalMesh.name = `Decal_${decal.id}`;
      decalMesh.renderOrder = layerRank;
      decalMesh.position.set(0, 0, 0);
      decalMesh.rotation.set(0, 0, 0);
      decalMesh.scale.set(1, 1, 1);

      this.targetMesh.add(decalMesh);
      this.decalMeshes.set(decal.id, decalMesh);
    } catch (e) {
      console.warn('Error creating surface-conforming decal geometry:', e);
    }
  }

  /**
   * Filter out back-facing / opposite-wall triangles from DecalGeometry so deep
   * projection volumes wrap curved chests & folds without bleeding onto the back/inside.
   */
  private filterFrontFacingDecalTriangles(
    geometry: THREE.BufferGeometry,
    projectorNormal: THREE.Vector3,
    hitPoint: THREE.Vector3,
    maxBackDistance: number
  ): THREE.BufferGeometry {
    const pos = geometry.attributes['position'] as THREE.BufferAttribute;
    const norm = geometry.attributes['normal'] as THREE.BufferAttribute;
    const uv = geometry.attributes['uv'] as THREE.BufferAttribute;
    if (!pos || !norm || !uv || pos.count < 3) return geometry;

    const keptPos: number[] = [];
    const keptNorm: number[] = [];
    const keptUv: number[] = [];

    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const faceNormal = new THREE.Vector3();
    const avgVertNormal = new THREE.Vector3();
    const triCenter = new THREE.Vector3();

    for (let i = 0; i < pos.count; i += 3) {
      p0.fromBufferAttribute(pos, i);
      p1.fromBufferAttribute(pos, i + 1);
      p2.fromBufferAttribute(pos, i + 2);

      e1.subVectors(p1, p0);
      e2.subVectors(p2, p0);
      faceNormal.crossVectors(e1, e2);
      const lenSq = faceNormal.lengthSq();
      if (lenSq < 1e-12) continue;
      faceNormal.multiplyScalar(1 / Math.sqrt(lenSq));

      avgVertNormal
        .set(
          norm.getX(i) + norm.getX(i + 1) + norm.getX(i + 2),
          norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2),
          norm.getZ(i) + norm.getZ(i + 1) + norm.getZ(i + 2)
        )
        .normalize();

      // Reject triangles facing away from the projector (back wall / inner garment lining)
      if (faceNormal.dot(projectorNormal) <= 0.05 && avgVertNormal.dot(projectorNormal) <= 0.05) {
        continue;
      }
      if (avgVertNormal.dot(projectorNormal) <= -0.05) {
        continue;
      }

      // Reject triangles far behind the hit surface along the projection axis
      triCenter.copy(p0).add(p1).add(p2).multiplyScalar(1 / 3);
      const signedDepth = triCenter.sub(hitPoint).dot(projectorNormal);
      if (signedDepth < -maxBackDistance) {
        continue;
      }

      for (let k = 0; k < 3; k++) {
        const idx = i + k;
        keptPos.push(pos.getX(idx), pos.getY(idx), pos.getZ(idx));
        keptNorm.push(norm.getX(idx), norm.getY(idx), norm.getZ(idx));
        keptUv.push(uv.getX(idx), uv.getY(idx));
      }
    }

    if (keptPos.length === pos.count * 3 || keptPos.length === 0) {
      return geometry;
    }

    const filtered = new THREE.BufferGeometry();
    filtered.setAttribute('position', new THREE.Float32BufferAttribute(keptPos, 3));
    filtered.setAttribute('normal', new THREE.Float32BufferAttribute(keptNorm, 3));
    filtered.setAttribute('uv', new THREE.Float32BufferAttribute(keptUv, 2));
    return filtered;
  }

  /**
   * Cast rays from outside the garment towards the target placement zone in LOCAL coordinate space.
   * Returns exact 3D surface point and a smoothed macro-surface normal so local wrinkle facets
   * do not skew the decal projector box.
   */
  private sampleGarmentSurface(
    decal: DesignDecal,
    geomSize: THREE.Vector3,
    geomCenter: THREE.Vector3
  ): { hitPoint: THREE.Vector3; projectorNormal: THREE.Vector3 } | null {
    if (!this.targetMesh) return null;

    // Ensure localProxyMesh geometry is in sync with targetMesh
    this.localProxyMesh.geometry = this.targetMesh.geometry;
    this.localProxyMesh.matrixWorld.identity();
    this.localProxyMesh.matrix.identity();

    const origin = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const chestCenterY = geomCenter.y + geomSize.y * 0.12;
    const spanX = Math.min(0.42, geomSize.x * 0.25);
    const spanY = Math.min(0.42, geomSize.y * 0.23);

    switch (decal.side) {
      case 'front': {
        const targetX = geomCenter.x + decal.x * spanX;
        const targetY = chestCenterY + decal.y * spanY;
        origin.set(targetX, targetY, 2.5);
        direction.set(0, 0, -1);
        break;
      }
      case 'back': {
        const targetX = geomCenter.x - decal.x * spanX;
        const targetY = chestCenterY + decal.y * spanY;
        origin.set(targetX, targetY, -2.5);
        direction.set(0, 0, 1);
        break;
      }
      case 'sleeve-left': {
        const targetY = chestCenterY + decal.y * (geomSize.y * 0.12);
        const targetZ = geomCenter.z + 0.04 + decal.x * 0.12;
        origin.set(2.5, targetY, targetZ);
        direction.set(-1, 0, 0);
        break;
      }
      case 'sleeve-right': {
        const targetY = chestCenterY + decal.y * (geomSize.y * 0.12);
        const targetZ = geomCenter.z + 0.04 - decal.x * 0.12;
        origin.set(-2.5, targetY, targetZ);
        direction.set(1, 0, 0);
        break;
      }
    }

    const outwardDir = direction.clone().negate().normalize();
    this.raycaster.set(origin, direction.normalize());
    let intersections = this.raycaster.intersectObject(this.localProxyMesh, false);

    // Fallback ray towards zone center if decal was dragged slightly past silhouette edge
    if (intersections.length === 0) {
      const clampedOrigin = origin.clone();
      if (decal.side === 'front' || decal.side === 'back') {
        clampedOrigin.x = THREE.MathUtils.lerp(origin.x, geomCenter.x, 0.45);
        clampedOrigin.y = THREE.MathUtils.lerp(origin.y, chestCenterY, 0.45);
      } else {
        clampedOrigin.y = THREE.MathUtils.lerp(origin.y, chestCenterY - 0.1, 0.5);
        clampedOrigin.z = geomCenter.z + 0.04;
      }
      this.raycaster.set(clampedOrigin, direction);
      intersections = this.raycaster.intersectObject(this.localProxyMesh, false);
    }

    if (intersections.length > 0) {
      const hit = intersections[0];
      const hitPoint = hit.point.clone();

      // Smooth macro-normal: blend local hit normal with outward zone direction
      // so sharp wrinkle facets never tilt the decal projector into the fabric
      const rawNormal = hit.face ? hit.face.normal.clone() : outwardDir.clone();
      if (rawNormal.dot(outwardDir) < 0) {
        rawNormal.negate();
      }
      const projectorNormal = rawNormal.multiplyScalar(0.35).addScaledVector(outwardDir, 0.65).normalize();

      return { hitPoint, projectorNormal };
    }

    const fallbackPoint = origin.clone().addScaledVector(direction, 2.2);
    return { hitPoint: fallbackPoint, projectorNormal: outwardDir };
  }

  /**
   * Re-project all active decals (called after garment resizing, measurement changes, or fit style switches)
   */
  reprojectAll(decals: DesignDecal[]): void {
    if (!this.targetMesh) return;
    decals.forEach((decal, index) => {
      this.applyPrint(decal, index);
    });
  }

  /**
   * Bring a decal forward in layer order
   */
  bringForward(decalId: string, decals: DesignDecal[]): void {
    const idx = decals.findIndex((d) => d.id === decalId);
    if (idx < decals.length - 1) {
      const temp = decals[idx];
      decals[idx] = decals[idx + 1];
      decals[idx + 1] = temp;
      this.updateZIndices(decals);
      this.reprojectAll(decals);
    }
  }

  /**
   * Send a decal backward in layer order
   */
  sendBackward(decalId: string, decals: DesignDecal[]): void {
    const idx = decals.findIndex((d) => d.id === decalId);
    if (idx > 0) {
      const temp = decals[idx];
      decals[idx] = decals[idx - 1];
      decals[idx - 1] = temp;
      this.updateZIndices(decals);
      this.reprojectAll(decals);
    }
  }

  private updateZIndices(decals: DesignDecal[]): void {
    decals.forEach((d, i) => {
      d.zIndex = i + 1;
    });
  }

  /**
   * Center a design on the chest or back
   */
  centerDesign(decal: DesignDecal): void {
    decal.x = 0;
    decal.y = 0;
    this.applyPrint(decal);
  }

  /**
   * Reset design transformations to default
   */
  resetDesign(decal: DesignDecal): void {
    decal.x = 0;
    decal.y = 0;
    decal.rotation = 0;
    decal.scale = 1.0;
    decal.lockAspectRatio = true;
    decal.opacity = 1.0;
    this.applyPrint(decal);
  }

  /**
   * Remove a single decal by ID
   */
  removeDecal(id: string): void {
    this.removeDecalMesh(id);
    const tex = this.decalTextures.get(id);
    if (tex) {
      tex.dispose();
      this.decalTextures.delete(id);
    }
  }

  private removeDecalMesh(id: string): void {
    const mesh = this.decalMeshes.get(id);
    if (mesh) {
      if (this.targetMesh) {
        this.targetMesh.remove(mesh);
      }
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.decalMeshes.delete(id);
    }
  }

  /**
   * Remove all decals
   */
  removeAllDecals(): void {
    this.decalMeshes.forEach((mesh) => {
      if (this.targetMesh) {
        this.targetMesh.remove(mesh);
      }
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
    this.decalMeshes.clear();
  }

  dispose(): void {
    this.removeAllDecals();
    this.decalTextures.forEach((t) => t.dispose());
    this.decalTextures.clear();
    this.targetMesh = null;
    this.fabricNormalMap = null;
  }
}

