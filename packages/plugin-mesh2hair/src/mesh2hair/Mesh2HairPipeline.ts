import * as THREE from 'three';
import { createDefaultPipelineConfig } from './presets';
import {
  collectRenderAndGuideStrands,
  computeGroomExportBoundsInUE5Cm,
  computeGroomPhysicalExportMetrics,
  serializeStrandCloudToAlembicBlob,
} from './alembicExporter';
import {
  buildPhysicalExportPreviewGuidesGeometry,
  buildPhysicalExportPreviewHairGeometry,
  buildUnifiedGroomExportPayload,
  type GroomPhysicalExportMetrics,
  type UnifiedGroomExportPayload,
} from './groomExportContract';
import {
  type SerializedHairCurveDocument,
  buildBlenderMetaHumanPythonScript,
  resolveExportAllowedGroupIds,
  serializeStrandCloudToBlenderOBJ,
  serializeStrandCloudToJSON,
} from './serializers';
import { extractIntermediateSurface } from './stages/1_surfaceExtractor';
import { solveSurfaceFlowField } from './stages/2_flowFieldSolver';
import { segmentHairVolume } from './stages/3_regionSegmenter';
import { traceStrandCloud } from './stages/4_strandTracer';
import {
  buildFlowGuideLinesGeometry,
  buildHairBufferGeometry,
} from './stages/5_geometryBuilder';
import {
  captureStrandSculptSnapshot,
  restoreStrandSculptSnapshot,
} from './groom/StrandSculptEngine';
import {
  extractTargetHeadSurface,
  type TargetHeadSurface,
} from './targetFitting';
import type {
  AnalyzedSurface,
  GeometryBuildConfig,
  GroomCoordinateSpace,
  GroomExportBoundsCm,
  GroomExportFilter,
  GroomExportTransform,
  Mesh2HairBuildOutput,
  Mesh2HairPipelineConfig,
  SegmentationConfig,
  SegmentedHairVolume,
  StrandSculptSnapshot,
  StrandTraceConfig,
  TracedStrandCloud,
} from './types';

function buildSegmentationCacheKey(cfg: SegmentationConfig): string {
  return [
    cfg.characterArchetype ?? 'auto',
    cfg.hairstyleType ?? 'auto',
    cfg.facialHairMode ?? 'auto',
    cfg.enableScalpHair ?? 'auto',
    cfg.enableMustache ?? 'auto',
    cfg.enableBeard ?? 'auto',
    cfg.enableStubble ?? 'auto',
    cfg.enableEyebrows ?? 'auto',
    (cfg.templeUnderlayerFill ?? 0.85).toFixed(4),
    cfg.useChromaKey ?? true ? 'ck1' : 'ck0',
    cfg.regionMode ?? '',
    cfg.chromaThreshold.toFixed(4),
    (cfg.chromaSpillSuppression ?? 0.92).toFixed(4),
    cfg.customRootPoints && cfg.customRootPoints.length > 0
      ? cfg.customRootPoints
          .map((p) => `${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`)
          .join(';')
      : 'autoRoots',
    cfg.manualOverrideVersion ?? 0,
    cfg.customFilter ? 'custom' : 'std',
  ].join('|');
}

function buildTraceCacheKey(cfg: StrandTraceConfig): string {
  return [
    cfg.generationMethod ?? 'auto',
    cfg.seed,
    Math.round(cfg.strandCount),
    cfg.strandLength.toFixed(4),
    Math.round(cfg.segments),
    (cfg.rootDepth ?? 0.88).toFixed(4),
    (cfg.volumeFill ?? 0.78).toFixed(4),
    cfg.autoCleanInterior ?? true ? 'ic1' : 'ic0',
    (cfg.underfillRefinement ?? 0).toFixed(4),
    (cfg.scalpUnderlayerRatio ?? 0.3).toFixed(4),
    (cfg.rootShingling ?? 0.82).toFixed(4),
    cfg.silhouetteLock.toFixed(4),
    cfg.clumping.toFixed(4),
    (cfg.lockRoundness ?? 0.64).toFixed(4),
    (cfg.lockInternalDisarray ?? 0.52).toFixed(4),
    (cfg.lockRootLift ?? 0.45).toFixed(4),
    Math.round(cfg.mustacheStrandCount ?? 3800),
    (cfg.mustacheLengthScale ?? 1.0).toFixed(4),
    (cfg.mustacheWidthScale ?? 1.0).toFixed(4),
    (cfg.mustacheExitAngleDeg ?? 14.5).toFixed(2),
    (cfg.mustacheWingSweep ?? 0.55).toFixed(4),
    (cfg.mustacheLayerFill ?? 0.82).toFixed(4),
    (cfg.mustacheDensityScale ?? 1.0).toFixed(4),
    Math.round(cfg.beardStrandCount ?? 2600),
    (cfg.beardLengthScale ?? 1.0).toFixed(4),
    (cfg.beardWidthScale ?? 1.0).toFixed(4),
    (cfg.beardWaveAmount ?? 0.22).toFixed(4),
    (cfg.beardSilhouetteLock ?? 0.8).toFixed(4),
    Math.round(cfg.stubbleStrandCount ?? 3200),
    (cfg.stubbleLengthScale ?? 1.0).toFixed(4),
    (cfg.stubbleWidthScale ?? 1.0).toFixed(4),
    Math.round(cfg.eyebrowStrandCount ?? 950),
    (cfg.eyebrowLengthScale ?? 1.0).toFixed(4),
    (cfg.eyebrowWidthScale ?? 1.0).toFixed(4),
    cfg.curlAmount.toFixed(4),
    cfg.curlFrequency.toFixed(4),
    cfg.tipFlyaways.toFixed(4),
    cfg.textureMode,
    cfg.textureFlowWeight.toFixed(4),
  ].join('|');
}

export interface PipelineRunOptions {
  forceSegment?: boolean;
  forceTrace?: boolean;
}

/**
 * Stateful, incremental 6-stage Mesh-to-Hair Pipeline Orchestrator.
 *
 * Caches intermediate representations (`AnalyzedSurface`, `SegmentedHairVolume`, `TracedStrandCloud`)
 * so upstream stages are skipped automatically when only downstream parameters (such as ribbon profile,
 * strand width, or GPU shader properties) change.
 */
export class Mesh2HairPipeline {
  private surface: AnalyzedSurface | null = null;
  private volume: SegmentedHairVolume | null = null;
  private strands: TracedStrandCloud | null = null;
  private untouchedSculptSnapshot: StrandSculptSnapshot | null = null;
  private mannequinGeometry: THREE.BufferGeometry | null = null;
  private targetHead: TargetHeadSurface | null = null;

  private lastSegKey = '';
  private lastTraceKey = '';

  private lastAnalyzeMs = 0;
  private lastSegmentMs = 0;
  private lastTraceMs = 0;

  /**
   * Loads & analyzes a Three.js Object3D (Stages 1 & 2):
   * normalizes scale, extracts & despills embedded UV textures, welds topology,
   * and solves smoothed proxy normals + 3D ridge & 2D painted texture flow fields.
   */
  public setSource(
    rawRoot: THREE.Object3D,
    name = 'model',
    targetHeight = 1.8
  ): AnalyzedSurface {
    const t0 = performance.now();
    const intermediate = extractIntermediateSurface(rawRoot, name, targetHeight);
    const analyzed = solveSurfaceFlowField(intermediate);
    this.lastAnalyzeMs = performance.now() - t0;

    this.disposeMannequin();
    this.surface = analyzed;
    this.volume = null;
    this.strands = null;
    this.untouchedSculptSnapshot = null;
    this.lastSegKey = '';
    this.lastTraceKey = '';

    return analyzed;
  }

  public hasSource(): boolean {
    return this.surface !== null;
  }

  public getSurface(): AnalyzedSurface | null {
    return this.surface;
  }

  public getVolume(): SegmentedHairVolume | null {
    return this.volume;
  }

  public getStrandCloud(): TracedStrandCloud | null {
    return this.strands;
  }

  public getUntouchedSculptSnapshot(): StrandSculptSnapshot | null {
    return this.untouchedSculptSnapshot;
  }

  public restoreSculptSnapshot(snapshot: StrandSculptSnapshot | null): boolean {
    if (!this.strands) return false;
    const target = snapshot ?? this.untouchedSculptSnapshot;
    if (!target) return false;
    return restoreStrandSculptSnapshot(this.strands, target);
  }

  /**
   * Attaches or clears a lightweight MetaHuman / custom Target Head `.GLB` (`Object3D`)
   * in its untouched native coordinates (zero re-centering or re-normalization) for scalp root
   * snapping, `FLOAT2` `groom_root_uv` interpolation, preview, and unified `.ABC` / Blender Bundle export.
   */
  public setTargetHead(
    rawRoot: THREE.Object3D | null,
    name = 'target-head.glb'
  ): TargetHeadSurface | null {
    if (!rawRoot) {
      this.targetHead = null;
      return null;
    }
    this.targetHead = extractTargetHeadSurface(rawRoot, name);
    return this.targetHead;
  }

  public getTargetHead(): TargetHeadSurface | null {
    return this.targetHead;
  }

  public buildUnifiedExportPayload(
    geoConfig: GeometryBuildConfig,
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): UnifiedGroomExportPayload | null {
    if (!this.strands) return null;
    return buildUnifiedGroomExportPayload(this.strands, {
      volume: this.volume,
      targetHead: this.targetHead,
      allowedGroups,
      exportTransform,
      baseStrandWidth: geoConfig.strandWidth,
      facialStrandWidth: geoConfig.facialStrandWidth,
      tipTaperPower: geoConfig.tipTaperPower ?? 0.68,
    });
  }

  public buildPhysicalExportPreviewGeometries(
    geoConfig: GeometryBuildConfig,
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): {
    hairGeometry: THREE.BufferGeometry;
    guidesGeometry: THREE.BufferGeometry;
    payload: UnifiedGroomExportPayload;
  } | null {
    const payload = this.buildUnifiedExportPayload(
      geoConfig,
      allowedGroups,
      exportTransform
    );
    if (!payload) return null;
    return {
      hairGeometry: buildPhysicalExportPreviewHairGeometry(payload),
      guidesGeometry: buildPhysicalExportPreviewGuidesGeometry(payload),
      payload,
    };
  }

  public getPhysicalExportMetrics(
    geoConfig: GeometryBuildConfig,
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomPhysicalExportMetrics | null {
    if (!this.strands) return null;
    return computeGroomPhysicalExportMetrics(this.strands, {
      volume: this.volume,
      targetHead: this.targetHead,
      allowedGroups,
      exportTransform,
      baseStrandWidth: geoConfig.strandWidth,
      facialStrandWidth: geoConfig.facialStrandWidth,
      tipTaperPower: geoConfig.tipTaperPower ?? 0.68,
    });
  }

  public buildCleanExportGeometry(
    geoConfig: GeometryBuildConfig,
    allowedGroups?: GroomExportFilter | readonly number[] | null
  ): THREE.BufferGeometry {
    if (!this.strands) return new THREE.BufferGeometry();
    return buildHairBufferGeometry(this.strands, geoConfig, {
      skipInactive: true,
      allowedGroupIds: resolveExportAllowedGroupIds(allowedGroups),
    });
  }

  /**
   * Builds a `THREE.LineSegments` geometry for the exported simulation guide curves (`groom_guide = 1`)
   * matching the active `allowedGroups` filter so render strands and guides can be previewed together
   * under the shared UE5 Export Transform.
   */
  public buildExportGuideLinesGeometry(
    allowedGroups?: GroomExportFilter | readonly number[] | null
  ): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    if (!this.strands) return geo;
    const allowedSet = resolveExportAllowedGroupIds(allowedGroups);
    const { guideIndices } = collectRenderAndGuideStrands(
      this.strands,
      allowedSet
    );
    const P = this.strands.pointsPerStrand;
    if (guideIndices.length === 0 || P < 2) return geo;

    const segsPerGuide = P - 1;
    const totalVerts = guideIndices.length * segsPerGuide * 2;
    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const srcPos = this.strands.positions;

    let dst = 0;
    for (let g = 0; g < guideIndices.length; g++) {
      const s = guideIndices[g];
      const sBase = s * P * 3;
      for (let p = 0; p < segsPerGuide; p++) {
        const t0 = p / segsPerGuide;
        const t1 = (p + 1) / segsPerGuide;
        const i0 = sBase + p * 3;
        const i1 = sBase + (p + 1) * 3;

        positions[dst] = srcPos[i0];
        positions[dst + 1] = srcPos[i0 + 1];
        positions[dst + 2] = srcPos[i0 + 2];
        // Root-to-tip gradient: bright cyan-teal at root -> warm amber-gold at tip
        colors[dst] = 0.16 + t0 * 0.82;
        colors[dst + 1] = 0.86 - t0 * 0.18;
        colors[dst + 2] = 0.96 - t0 * 0.74;
        dst += 3;

        positions[dst] = srcPos[i1];
        positions[dst + 1] = srcPos[i1 + 1];
        positions[dst + 2] = srcPos[i1 + 2];
        colors[dst] = 0.16 + t1 * 0.82;
        colors[dst + 1] = 0.86 - t1 * 0.18;
        colors[dst + 2] = 0.96 - t1 * 0.74;
        dst += 3;
      }
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  /**
   * Computes live UE5 Z-Up (`cm`) bounding box of the filtered exported strands & guides.
   */
  public computeUE5ExportBoundsCm(
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomExportBoundsCm | null {
    if (!this.strands) return null;
    return computeGroomExportBoundsInUE5Cm(
      this.strands,
      this.volume,
      allowedGroups,
      exportTransform,
      this.targetHead
    );
  }

  /**
   * Runs ONLY Stage 3 (Semantic Zone & Volume Segmentation + Base Mannequin shell)
   * without tracing any 3D hair strands or building hair ribbon geometry (used on Steps 1 & 2).
   */
  public runSegmentation(
    segConfig: SegmentationConfig,
    options: { forceSegment?: boolean } = {}
  ): {
    surface: AnalyzedSurface;
    volume: SegmentedHairVolume;
    mannequinGeometry: THREE.BufferGeometry;
    didResegment: boolean;
    timings: Mesh2HairBuildOutput['timings'];
  } {
    if (!this.surface) {
      throw new Error(
        'Mesh2HairPipeline.runSegmentation() called before setSource(object3d).'
      );
    }

    const totalStart = performance.now();
    const segKey = buildSegmentationCacheKey(segConfig);
    const needsSegment =
      Boolean(options.forceSegment) ||
      !this.volume ||
      !this.mannequinGeometry ||
      segKey !== this.lastSegKey ||
      Boolean(segConfig.customFilter);

    let segmentMs = 0;
    if (needsSegment) {
      const tSeg = performance.now();
      this.volume = segmentHairVolume(this.surface, segConfig);
      this.disposeMannequin();
      this.mannequinGeometry = this.volume.buildBaseMannequinGeometry();
      segmentMs = performance.now() - tSeg;
      this.lastSegmentMs = segmentMs;
      this.lastSegKey = segKey;
      // Segmentation invalidates any previously traced strands until Step 3 runs
      this.strands = null;
      this.untouchedSculptSnapshot = null;
      this.lastTraceKey = '';
    }

    const totalMs = performance.now() - totalStart;
    return {
      surface: this.surface,
      volume: this.volume!,
      mannequinGeometry: this.mannequinGeometry!,
      didResegment: needsSegment,
      timings: {
        analyzeMs: this.lastAnalyzeMs,
        segmentMs: segmentMs || this.lastSegmentMs,
        traceMs: 0,
        geometryMs: 0,
        totalMs,
      },
    };
  }

  /**
   * Runs Stages 3–5 incrementally, reusing cached segmentation and traced curves whenever valid.
   */
  public run(
    config: Mesh2HairPipelineConfig,
    options: PipelineRunOptions = {}
  ): Mesh2HairBuildOutput {
    if (!this.surface) {
      throw new Error(
        'Mesh2HairPipeline.run() called before setSource(object3d).'
      );
    }

    const totalStart = performance.now();
    const segOut = this.runSegmentation(config.segmentation, {
      forceSegment: options.forceSegment,
    });
    const needsSegment = segOut.didResegment;

    const traceKey = buildTraceCacheKey(config.trace);
    const needsTrace =
      options.forceTrace ||
      needsSegment ||
      !this.strands ||
      traceKey !== this.lastTraceKey;

    let traceMs = 0;
    if (needsTrace) {
      const tTrace = performance.now();
      this.strands = traceStrandCloud(
        this.surface,
        this.volume!,
        config.trace
      );
      this.untouchedSculptSnapshot = captureStrandSculptSnapshot(this.strands);
      traceMs = performance.now() - tTrace;
      this.lastTraceMs = traceMs;
      this.lastTraceKey = traceKey;
    }

    const tGeo = performance.now();
    const hairGeometry = buildHairBufferGeometry(this.strands!, config.geometry);
    const geometryMs = performance.now() - tGeo;

    const totalMs = performance.now() - totalStart;

    return {
      surface: this.surface,
      volume: this.volume!,
      strands: this.strands!,
      hairGeometry,
      mannequinGeometry: this.mannequinGeometry!,
      timings: {
        analyzeMs: this.lastAnalyzeMs,
        segmentMs: segOut.timings.segmentMs,
        traceMs: traceMs || this.lastTraceMs,
        geometryMs,
        totalMs,
      },
    };
  }

  /**
   * Builds diagnostic vector lines showing the solved tangent flow field over the active hair region.
   */
  public buildFlowGuides(
    textureFlowWeight = 0.55,
    maxArrows = 1400
  ): THREE.BufferGeometry {
    if (!this.surface || !this.volume) {
      return new THREE.BufferGeometry();
    }
    return buildFlowGuideLinesGeometry(
      this.surface,
      this.volume,
      textureFlowWeight,
      maxArrows
    );
  }

  /**
   * Builds diagnostic stems visualizing the inferred inner growth origins (`место начала роста`)
   * emerging outward to the sculpted hair volume.
   */
  public buildGrowthZoneGuides(
    rootDepth = 0.88,
    maxStems = 1600
  ): THREE.BufferGeometry {
    if (!this.volume) {
      return new THREE.BufferGeometry();
    }
    return this.volume.buildGrowthZonePreviewGeometry(rootDepth, maxStems);
  }

  /**
   * Builds @uni15g-style colored Macro-Lock mesh + full-length spine preview geometries
   * for inspecting Stage 3b Geodesic Lock Decomposition (`Пряди -> Длина -> Детали`).
   */
  public buildMacroLocksPreview(): {
    coloredLocksMeshGeometry: THREE.BufferGeometry;
    lockSpinesLineGeometry: THREE.BufferGeometry;
  } {
    if (!this.volume) {
      return {
        coloredLocksMeshGeometry: new THREE.BufferGeometry(),
        lockSpinesLineGeometry: new THREE.BufferGeometry(),
      };
    }
    return this.volume.buildMacroLocksPreviewGeometry();
  }

  /**
   * Builds color-coded 5-zone semantic mesh geometry for Wizard Step 2 (`Разметка объёмов`)
   * and interactive 3D brush painting.
   */
  public buildSemanticZonesPreview(): THREE.BufferGeometry {
    if (!this.volume) {
      return new THREE.BufferGeometry();
    }
    return this.volume.buildSemanticZonesPreviewGeometry();
  }

  /**
   * Builds live chroma-keyed bust + despilled remaining hair mesh geometry for Step 01 (`01. Модель`).
   */
  public buildKeyedPreviewGeometry(): THREE.BufferGeometry {
    if (!this.volume || !this.volume.buildKeyedPreviewGeometry) {
      return new THREE.BufferGeometry();
    }
    return this.volume.buildKeyedPreviewGeometry();
  }

  /**
   * Paints source mesh triangles within `radius` around `(x, y, z)` (and optionally X-mirrored
   * across `semantics.noseTip[0]`) into `targetZoneCode` (`0 = exclude/skin`, `1..5 = groupId 0..4`, `-1 = restore auto`).
   * Returns the number of triangles modified.
   */
  public paintTrianglesAtSphere(
    overridesBuffer: Int8Array,
    x: number,
    y: number,
    z: number,
    hitNormalX: number,
    hitNormalY: number,
    hitNormalZ: number,
    radius: number,
    targetZoneCode: number,
    mirrorX = true
  ): number {
    if (!this.surface || overridesBuffer.length !== this.surface.totalTriangles) {
      return 0;
    }
    const { samples, totalTriangles } = this.surface;
    const r2 = radius * radius;
    const noseX = this.volume ? this.volume.semantics.noseTip[0] : 0;
    const mx = 2 * noseX - x;
    const mnx = -hitNormalX;

    let changed = 0;
    for (let t = 0; t < totalTriangles; t++) {
      const s = samples[t];
      const dx = s.px - x;
      const dy = s.py - y;
      const dz = s.pz - z;
      let hit =
        dx * dx + dy * dy + dz * dz <= r2 &&
        s.pnx * hitNormalX + s.pny * hitNormalY + s.pnz * hitNormalZ > -0.15;

      if (!hit && mirrorX) {
        const mdx = s.px - mx;
        hit =
          mdx * mdx + dy * dy + dz * dz <= r2 &&
          s.pnx * mnx + s.pny * hitNormalY + s.pnz * hitNormalZ > -0.15;
      }

      if (hit && overridesBuffer[t] !== targetZoneCode) {
        overridesBuffer[t] = targetZoneCode;
        changed++;
      }
    }
    return changed;
  }

  /**
   * Builds a mannequin shell containing ONLY the non-hair triangles (e.g. face/neck),
   * completely removing the original mesh's hair/beard polygons.
   */
  public buildFaceOnlyMannequinGeometry(): THREE.BufferGeometry {
    if (!this.volume) {
      return new THREE.BufferGeometry();
    }
    return this.volume.buildBaseMannequinGeometry({
      includeHairUnderCap: false,
    });
  }

  /**
   * Exports the headless 3D strand curve cloud to a portable `mesh2hair.curves.v3` JSON structure,
   * respecting both `allowedGroups` and the shared `exportTransform` without modifying the scene groom.
   */
  public exportCurvesJSON(
    maxStrands = 100000,
    coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
    baseStrandWidth = 0.0165,
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null,
    facialStrandWidth?: number,
    tipTaperPower = 0.68
  ): SerializedHairCurveDocument {
    if (!this.strands) {
      throw new Error(
        'Mesh2HairPipeline.exportCurvesJSON() requires at least one pipeline run.'
      );
    }
    return serializeStrandCloudToJSON(
      this.strands,
      this.surface,
      maxStrands,
      this.volume,
      coordinateSpace,
      baseStrandWidth,
      allowedGroups,
      exportTransform,
      {
        targetHead: this.targetHead,
        facialStrandWidth,
        tipTaperPower,
      }
    );
  }

  /**
   * Exports native Wavefront `.OBJ` polyline hair curves (`v` + `l`) separated by
   * `groom_group_id` and `groom_guide` for direct plugin-free import into Blender, Houdini, or Maya.
   */
  public exportBlenderCurvesOBJ(
    coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string {
    if (!this.strands) {
      throw new Error(
        'Mesh2HairPipeline.exportBlenderCurvesOBJ() requires at least one pipeline run.'
      );
    }
    return serializeStrandCloudToBlenderOBJ(
      this.strands,
      this.volume,
      coordinateSpace,
      this.surface?.name ?? 'model',
      allowedGroups,
      exportTransform,
      this.targetHead
    );
  }

  /**
   * Generates a ready-to-run Blender 3.6 / 4.x+ Python script (`bpy.data.hair_curves`)
   * that stamps UE5 MetaHuman Groom attributes (`groom_root_uv` as FLOAT2, `groom_width` in UE5 cm),
   * enforces `allowedGroups`, documents the baked UE5 Export Transform & metadata-only `surface` reference,
   * and exports a curves-only `.abc` matching Direct `.ABC`.
   */
  public exportBlenderMetaHumanScript(
    jsonFilename: string,
    abcFilename: string,
    locale: 'en' | 'ru' = 'en',
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string {
    return buildBlenderMetaHumanPythonScript(
      jsonFilename,
      abcFilename,
      locale,
      allowedGroups,
      exportTransform
    );
  }

  /**
   * Exports a binary Ogawa v1 `.abc` Alembic Groom directly in the browser (zero Blender/Python intermediate step)
   * conforming to Epic Games' Unreal Engine 5 Groom Spec v1.5 and applying the shared `exportTransform`
   * identically across `/Groom/Guides` and `/Groom/RenderStrands`.
   */
  public exportGroomAlembic(
    coordinateSpace: GroomCoordinateSpace = 'ue5MetaHumanCentimeters',
    baseStrandWidth = 0.0165,
    tipTaperPower = 0.68,
    allowedGroups?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null,
    facialStrandWidth?: number
  ): Blob {
    if (!this.strands) {
      throw new Error(
        'Mesh2HairPipeline.exportGroomAlembic() requires at least one pipeline run.'
      );
    }
    return serializeStrandCloudToAlembicBlob(this.strands, {
      coordinateSpace,
      volume: this.volume,
      targetHead: this.targetHead,
      sourceName: this.surface?.name ?? 'model',
      baseStrandWidth,
      facialStrandWidth,
      tipTaperPower,
      allowedGroups,
      exportTransform,
    });
  }

  private disposeMannequin(): void {
    if (this.mannequinGeometry) {
      this.mannequinGeometry.dispose();
      this.mannequinGeometry = null;
    }
  }

  public dispose(): void {
    this.disposeMannequin();
    this.surface = null;
    this.volume = null;
    this.strands = null;
    this.targetHead = null;
    this.lastSegKey = '';
    this.lastTraceKey = '';
  }
}

export interface PartialPipelineConfig {
  segmentation?: Partial<Mesh2HairPipelineConfig['segmentation']>;
  trace?: Partial<Mesh2HairPipelineConfig['trace']>;
  geometry?: Partial<Mesh2HairPipelineConfig['geometry']>;
  shader?: Partial<Mesh2HairPipelineConfig['shader']>;
}

/**
 * Stateless single-call convenience helper for converting a Three.js Object3D into stylized 3D hair.
 */
export function convertMeshToHair(
  source: THREE.Object3D,
  partialConfig: PartialPipelineConfig = {},
  name = 'model'
): Mesh2HairBuildOutput {
  const defaults = createDefaultPipelineConfig();
  const merged: Mesh2HairPipelineConfig = {
    segmentation: { ...defaults.segmentation, ...partialConfig.segmentation },
    trace: { ...defaults.trace, ...partialConfig.trace },
    geometry: { ...defaults.geometry, ...partialConfig.geometry },
    shader: { ...defaults.shader, ...partialConfig.shader },
  };
  const pipeline = new Mesh2HairPipeline();
  pipeline.setSource(source, name);
  return pipeline.run(merged);
}
