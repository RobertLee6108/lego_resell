import type * as THREE from "three";

export type DimKey = "width" | "height" | "depth";

export interface BoxDimensions {
  width: number;
  height: number;
  depth: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface FaceAdjustments {
  brightness: number; // -50 ~ 50
  contrast: number; // -50 ~ 50
  saturation: number; // -100 ~ 100
  temperature: number; // -50 ~ 50
  highlight: number; // -100 ~ 50
}

export interface FaceState {
  originalImage: HTMLImageElement | null;
  /** 정규화 꼭짓점 [TL, TR, BR, BL] (0.0 ~ 1.0) */
  corners: [Point2D, Point2D, Point2D, Point2D];
  /** 90도 시계방향 회전 횟수 (0, 1, 2, 3) */
  rotation: number;
  flipH: boolean;
  /** 테두리 미세 안쪽 자르기 (0 ~ 6 %) */
  trim: number;
  adjustments: FaceAdjustments;
  outputCanvas: HTMLCanvasElement | null;
  threeTexture: THREE.CanvasTexture | null;
  textureWidth: number;
  textureHeight: number;
}

export interface FaceMeta {
  id: number;
  name: string;
  short: string;
  dimKeys: [DimKey, DimKey];
  dotClass?: string;
  primary: boolean;
}

export type WorkspaceLayout = "split" | "editor" | "viewer";
export type EditorViewMode = "quad" | "result";
export type EditorToolTab = "geo" | "color";
export type CameraMode = "orthographic" | "perspective";
export type ShadingMode = "unlit" | "lit";
export type BackgroundTheme = "dark" | "white" | "transparent";
export type ViewPreset = "isometric" | "front" | "left" | "top" | "right";

/**
 * Three.js BoxGeometry 면 인덱스:
 * 0: 우측 (+X), 1: 좌측 (-X), 2: 상단 (+Y), 3: 하단 (-Y), 4: 정면 (+Z), 5: 후면 (-Z)
 */
export const FACE_META: FaceMeta[] = [
  { id: 0, name: "우측 (Right)", short: "우측", dimKeys: ["depth", "height"], primary: false },
  { id: 1, name: "좌측 (Left)", short: "좌측", dimKeys: ["depth", "height"], dotClass: "bg-cyan-400", primary: true },
  { id: 2, name: "상단 (Top)", short: "상단", dimKeys: ["width", "depth"], dotClass: "bg-amber-400", primary: true },
  { id: 3, name: "하단 (Bottom)", short: "하단", dimKeys: ["width", "depth"], primary: false },
  { id: 4, name: "정면 (Front)", short: "정면", dimKeys: ["width", "height"], dotClass: "bg-emerald-400", primary: true },
  { id: 5, name: "후면 (Back)", short: "후면", dimKeys: ["width", "height"], primary: false },
];

export const DEFAULT_BOX_DIM: BoxDimensions = {
  width: 200,
  height: 320,
  depth: 120,
};

export function createDefaultFaceState(): FaceState {
  return {
    originalImage: null,
    corners: [
      { x: 0.08, y: 0.08 },
      { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 },
      { x: 0.08, y: 0.92 },
    ],
    rotation: 0,
    flipH: false,
    trim: 0,
    adjustments: {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      highlight: 0,
    },
    outputCanvas: null,
    threeTexture: null,
    textureWidth: 0,
    textureHeight: 0,
  };
}

/** 특정 면의 출력 해상도 계산 (실제 3D 박스 비율에 자동 정합) */
export function getFaceOutputSize(
  faceIndex: number,
  boxDim: BoxDimensions,
  maxSide = 1024,
): { w: number; h: number } {
  const meta = FACE_META[faceIndex];
  const wVal = boxDim[meta.dimKeys[0]];
  const hVal = boxDim[meta.dimKeys[1]];
  if (wVal >= hVal) {
    return { w: maxSide, h: Math.max(128, Math.round(maxSide * (hVal / wVal))) };
  }
  return { w: Math.max(128, Math.round(maxSide * (wVal / hVal))), h: maxSide };
}
