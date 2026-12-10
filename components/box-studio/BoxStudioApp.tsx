"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  Box,
  Camera,
  CheckCircle2,
  Columns2,
  CopyCheck,
  Crop,
  Eye,
  FlipHorizontal2,
  FolderOpen,
  ImagePlus,
  Layers,
  Maximize2,
  Minimize2,
  RotateCw,
  Scan,
  SlidersHorizontal,
  Sparkles,
  SunMedium,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DEMO_SPECS, createSkewedSampleImage } from "@/lib/box-studio/demoImages";
import { computeHomographyFromUnitSquare, projectPoint } from "@/lib/box-studio/homography";
import { BoxImageProcessor } from "@/lib/box-studio/imageProcessor";
import {
  DEFAULT_BOX_DIM,
  FACE_META,
  createDefaultFaceState,
  getFaceOutputSize,
  type BackgroundTheme,
  type BoxDimensions,
  type CameraMode,
  type EditorToolTab,
  type EditorViewMode,
  type FaceAdjustments,
  type FaceState,
  type Point2D,
  type ShadingMode,
  type ViewPreset,
  type WorkspaceLayout,
} from "@/lib/box-studio/types";

const FRUSTUM_SIZE = 700;
const PRIMARY_FACE_IDS = [4, 1, 2];
const SECONDARY_FACE_IDS = [0, 5, 3];

export function BoxStudioApp() {
  // UI 상태
  const [workspaceLayout, setWorkspaceLayout] = useState<WorkspaceLayout>("split");
  const [activeFaceIndex, setActiveFaceIndex] = useState<number>(4);
  const [editorViewMode, setEditorViewMode] = useState<EditorViewMode>("quad");
  const [editorToolTab, setEditorToolTab] = useState<EditorToolTab>("geo");
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // 각 면 업로드 여부 및 현재 면 슬라이더 UI 동기화용 상태
  const [uploadedFaces, setUploadedFaces] = useState<boolean[]>([
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
  const [trim, setTrim] = useState<number>(0);
  const [adjustments, setAdjustments] = useState<FaceAdjustments>({
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    highlight: 0,
  });

  // 3D 뷰어 상태
  const [boxDim, setBoxDim] = useState<BoxDimensions>(DEFAULT_BOX_DIM);
  const [cameraMode, setCameraMode] = useState<CameraMode>("orthographic");
  const [shadingMode, setShadingMode] = useState<ShadingMode>("unlit");
  const [bgTheme, setBgTheme] = useState<BackgroundTheme>("dark");
  const [isAutoRotating, setIsAutoRotating] = useState<boolean>(false);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState<boolean>(false);

  // 분할 패널 너비 (데스크톱 split 모드 전용)
  const [splitWidthPct, setSplitWidthPct] = useState<number | null>(null);

  // 토스트
  const [toast, setToast] = useState<{ visible: boolean; message: string }>({
    visible: false,
    message: "알림",
  });

  // DOM refs
  const mainRef = useRef<HTMLElement | null>(null);
  const editorStageRef = useRef<HTMLDivElement | null>(null);
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);

  // Mutable 엔진 refs (드래그/애니메이션 루프에서 60fps 직접 접근)
  const faceStatesRef = useRef<FaceState[]>(
    Array.from({ length: 6 }, () => createDefaultFaceState()),
  );
  const processorRef = useRef<BoxImageProcessor | null>(null);
  const activeFaceRef = useRef<number>(4);
  const editorViewModeRef = useRef<EditorViewMode>("quad");
  const showGridRef = useRef<boolean>(true);
  const isBeforeCompareRef = useRef<boolean>(false);
  const boxDimRef = useRef<BoxDimensions>(DEFAULT_BOX_DIM);
  const shadingModeRef = useRef<ShadingMode>("unlit");

  // 2D 에디터 드래그 상태 refs
  const imageDrawRectRef = useRef({ x: 0, y: 0, w: 1, h: 1 });
  const draggingCornerRef = useRef<number>(-1);

  // Three.js refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const orthoCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const perspCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const activeCameraRef = useRef<THREE.OrthographicCamera | THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const boxMeshRef = useRef<THREE.Mesh | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const dimRebuildTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast({ visible: true, message });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => ({ ...prev, visible: false }));
    }, 2400);
  }, []);

  /** 미업로드 면용 기본 격자 캔버스 텍스처 생성 */
  const createDefaultCanvasTexture = useCallback((index: number): THREE.CanvasTexture => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d")!;

    ctx.fillStyle = "#e4e2da";
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = "rgba(0,0,0,0.06)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= 512; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(0,0,0,0.16)";
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 492, 492);

    ctx.fillStyle = "#44403c";
    ctx.font = "bold 40px Pretendard, Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(FACE_META[index].name, 256, 238);

    ctx.fillStyle = "#78716c";
    ctx.font = "500 20px Pretendard, Inter, sans-serif";
    ctx.fillText("사진 보정 패널에서 업로드", 256, 286);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = rendererRef.current
      ? rendererRef.current.capabilities.getMaxAnisotropy()
      : 8;
    return texture;
  }, []);

  /** 3D 박스 메시 생성 / 재구성 */
  const createBoxMesh = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (boxMeshRef.current) {
      scene.remove(boxMeshRef.current);
      boxMeshRef.current.geometry.dispose();
      const mats = boxMeshRef.current.material;
      if (Array.isArray(mats)) {
        mats.forEach((m) => m.dispose());
      } else {
        mats.dispose();
      }
    }

    const dim = boxDimRef.current;
    const geometry = new THREE.BoxGeometry(dim.width, dim.height, dim.depth);
    const materials: THREE.Material[] = [];

    for (let i = 0; i < 6; i++) {
      const tex =
        faceStatesRef.current[i].threeTexture ?? createDefaultCanvasTexture(i);
      if (shadingModeRef.current === "unlit") {
        materials.push(new THREE.MeshBasicMaterial({ map: tex }));
      } else {
        materials.push(
          new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.42,
            metalness: 0.05,
          }),
        );
      }
    }

    const mesh = new THREE.Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    boxMeshRef.current = mesh;

    const shadowPlane = scene.getObjectByName("shadowPlane");
    if (shadowPlane) {
      shadowPlane.position.y = -dim.height / 2 - 0.5;
    }
  }, [createDefaultCanvasTexture]);

  /** 특정 면의 보정 결과를 3D 텍스처로 즉시 반영 */
  const syncFaceTo3D = useCallback(
    (faceIndex: number, bypassColor = false) => {
      const state = faceStatesRef.current[faceIndex];
      const processor = processorRef.current;
      if (!state.originalImage || !processor) return;

      const { w, h } = getFaceOutputSize(faceIndex, boxDimRef.current, 1024);
      const canvas = processor.process(state, w, h, bypassColor);
      if (!canvas) return;

      if (
        !state.threeTexture ||
        state.textureWidth !== w ||
        state.textureHeight !== h
      ) {
        if (state.threeTexture) {
          state.threeTexture.dispose();
        }
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = rendererRef.current
          ? rendererRef.current.capabilities.getMaxAnisotropy()
          : 8;
        state.threeTexture = tex;
        state.textureWidth = w;
        state.textureHeight = h;

        const mesh = boxMeshRef.current;
        if (mesh && Array.isArray(mesh.material)) {
          const mat = mesh.material[faceIndex] as
            | THREE.MeshBasicMaterial
            | THREE.MeshStandardMaterial
            | undefined;
          if (mat) {
            mat.map = tex;
            mat.needsUpdate = true;
          } else {
            createBoxMesh();
          }
        } else {
          createBoxMesh();
        }
      } else {
        state.threeTexture.image = canvas;
        state.threeTexture.needsUpdate = true;
      }
    },
    [createBoxMesh],
  );

  /** 돋보기(Magnifier Loupe) 렌더링 */
  const drawMagnifierLoupe = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    normPt: Point2D,
    screenPt: Point2D,
    cw: number,
    ch: number,
  ) => {
    const radius = 54;
    const zoom = 2.8;
    let lx = screenPt.x;
    let ly = screenPt.y - radius - 34;
    if (ly - radius < 10) ly = screenPt.y + radius + 34;
    lx = Math.min(cw - radius - 10, Math.max(radius + 10, lx));
    ly = Math.min(ch - radius - 10, Math.max(radius + 10, ly));

    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const rect = imageDrawRectRef.current;
    const srcW = ((radius * 2) / zoom) * (iw / rect.w);
    const srcH = ((radius * 2) / zoom) * (ih / rect.h);
    const srcX = normPt.x * iw - srcW / 2;
    const srcY = normPt.y * ih - srcH / 2;

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(lx, ly, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#09090b";
    ctx.fill();
    ctx.clip();

    ctx.drawImage(
      img,
      srcX,
      srcY,
      srcW,
      srcH,
      lx - radius,
      ly - radius,
      radius * 2,
      radius * 2,
    );

    ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(lx - 14, ly);
    ctx.lineTo(lx + 14, ly);
    ctx.moveTo(lx, ly - 14);
    ctx.lineTo(lx, ly + 14);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, ly, radius, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#38bdf8";
    ctx.stroke();
    ctx.restore();
  };

  /** 2D 편집 캔버스 렌더링 */
  const drawEditorCanvas = useCallback(() => {
    const canvas = editorCanvasRef.current;
    const stage = editorStageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    if (cw === 0 || ch === 0) return;

    ctx.clearRect(0, 0, cw, ch);

    const st = faceStatesRef.current[activeFaceRef.current];
    if (!st.originalImage) return;

    const padTop = 44;
    const padBottom = 36;
    const padX = 24;
    const availW = Math.max(40, cw - padX * 2);
    const availH = Math.max(40, ch - padTop - padBottom);

    // 모드 2: 결과 2D 미리보기
    if (editorViewModeRef.current === "result" && st.outputCanvas) {
      const ow = st.outputCanvas.width;
      const oh = st.outputCanvas.height;
      const scale = Math.min(availW / ow, availH / oh);
      const dw = ow * scale;
      const dh = oh * scale;
      const dx = (cw - dw) / 2;
      const dy = padTop + (availH - dh) / 2;

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = 24;
      ctx.drawImage(st.outputCanvas, dx, dy, dw, dh);
      ctx.restore();

      ctx.strokeStyle = "rgba(99,102,241,0.6)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dx, dy, dw, dh);
      return;
    }

    // 모드 1: 4점 원근 크롭 편집
    const img = st.originalImage;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(availW / iw, availH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (cw - dw) / 2;
    const dy = padTop + (availH - dh) / 2;
    imageDrawRectRef.current = { x: dx, y: dy, w: dw, h: dh };

    // 1) 원본 이미지
    ctx.drawImage(img, dx, dy, dw, dh);

    const pts = st.corners.map((c) => ({
      x: dx + c.x * dw,
      y: dy + c.y * dh,
    }));

    // 2) 선택 영역 바깥쪽 어둡게 마스킹
    ctx.save();
    ctx.fillStyle = "rgba(8, 8, 12, 0.58)";
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.fill("evenodd");
    ctx.restore();

    // 3) 원근 투영된 3x3 내부 보조 격자선
    if (showGridRef.current) {
      const H = computeHomographyFromUnitSquare(st.corners);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (let t = 1; t <= 2; t++) {
        const f = t / 3;
        const v1 = projectPoint(H, f, 0);
        const v2 = projectPoint(H, f, 1);
        ctx.beginPath();
        ctx.moveTo(dx + v1.x * dw, dy + v1.y * dh);
        ctx.lineTo(dx + v2.x * dw, dy + v2.y * dh);
        ctx.stroke();

        const h1 = projectPoint(H, 0, f);
        const h2 = projectPoint(H, 1, f);
        ctx.beginPath();
        ctx.moveTo(dx + h1.x * dw, dy + h1.y * dh);
        ctx.lineTo(dx + h2.x * dw, dy + h2.y * dh);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4) 사각형 외곽선
    ctx.save();
    ctx.strokeStyle = "#6366f1";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    pts.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // 5) 4개 꼭짓점 핀 핸들
    const labels = ["TL", "TR", "BR", "BL"];
    const draggingIdx = draggingCornerRef.current;
    pts.forEach((p, idx) => {
      const isActive = idx === draggingIdx;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, isActive ? 13 : 10, 0, Math.PI * 2);
      ctx.fillStyle = isActive
        ? "rgba(99, 102, 241, 0.4)"
        : "rgba(15, 23, 42, 0.65)";
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isActive ? "#38bdf8" : "#ffffff";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? "#38bdf8" : "#818cf8";
      ctx.fill();

      ctx.font = "bold 9px Inter, sans-serif";
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.textAlign = "center";
      ctx.fillText(labels[idx], p.x, p.y - 14);
      ctx.restore();
    });

    // 6) 드래그 중 정밀 돋보기
    if (draggingIdx !== -1) {
      drawMagnifierLoupe(ctx, img, st.corners[draggingIdx], pts[draggingIdx], cw, ch);
    }
  }, []);

  /** 2D 캔버스 리사이즈 */
  const resizeEditorCanvas = useCallback(() => {
    const stage = editorStageRef.current;
    const canvas = editorCanvasRef.current;
    if (!stage || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w === 0 || h === 0) return;

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawEditorCanvas();
  }, [drawEditorCanvas]);

  /** 3D 캔버스 리사이즈 */
  const resizeThreeCanvas = useCallback(() => {
    const container = canvasContainerRef.current;
    const renderer = rendererRef.current;
    const orthoCamera = orthoCameraRef.current;
    const perspCamera = perspCameraRef.current;
    if (!container || !renderer || !orthoCamera || !perspCamera) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    const aspect = width / height;
    orthoCamera.left = (-FRUSTUM_SIZE * aspect) / 2;
    orthoCamera.right = (FRUSTUM_SIZE * aspect) / 2;
    orthoCamera.top = FRUSTUM_SIZE / 2;
    orthoCamera.bottom = -FRUSTUM_SIZE / 2;
    orthoCamera.updateProjectionMatrix();

    perspCamera.aspect = aspect;
    perspCamera.updateProjectionMatrix();

    renderer.setSize(width, height);
  }, []);

  /** 뷰 프리셋 설정 */
  const setViewPreset = useCallback((preset: ViewPreset) => {
    const cam = activeCameraRef.current;
    const controls = controlsRef.current;
    if (!cam) return;

    const dist = 620;
    switch (preset) {
      case "isometric":
        cam.position.set(-dist * 0.65, dist * 0.55, dist * 0.88);
        break;
      case "front":
        cam.position.set(0, 0, dist);
        break;
      case "left":
        cam.position.set(-dist, 0, 0);
        break;
      case "top":
        cam.position.set(0, dist, 0.001);
        break;
      case "right":
        cam.position.set(dist, 0, 0);
        break;
    }
    cam.lookAt(0, 0, 0);
    if (controls) {
      controls.target.set(0, 0, 0);
      controls.update();
    }
  }, []);

  /** Three.js & WebGL 이미지 프로세서 초기화 */
  useEffect(() => {
    const processor = new BoxImageProcessor();
    processor.init();
    processorRef.current = processor;

    const container = canvasContainerRef.current;
    if (!container) return;

    const width = container.clientWidth || 600;
    const height = container.clientHeight || 400;
    const aspect = width / height;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x151518, 1);
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const orthoCamera = new THREE.OrthographicCamera(
      (-FRUSTUM_SIZE * aspect) / 2,
      (FRUSTUM_SIZE * aspect) / 2,
      FRUSTUM_SIZE / 2,
      -FRUSTUM_SIZE / 2,
      1,
      5000,
    );
    orthoCameraRef.current = orthoCamera;

    const perspCamera = new THREE.PerspectiveCamera(40, aspect, 1, 5000);
    perspCamera.position.set(420, 360, 520);
    perspCameraRef.current = perspCamera;

    activeCameraRef.current = orthoCamera;

    const controls = new OrbitControls(orthoCamera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.screenSpacePanning = true;
    controlsRef.current = controls;

    // 초기 등각 시점
    const dist = 620;
    orthoCamera.position.set(-dist * 0.65, dist * 0.55, dist * 0.88);
    orthoCamera.lookAt(0, 0, 0);
    controls.target.set(0, 0, 0);
    controls.update();

    // 조명 세팅 (Lit 모드용)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.78);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight.position.set(300, 500, 400);
    dirLight.castShadow = true;
    scene.add(dirLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
    fillLight.position.set(-300, -200, -300);
    scene.add(fillLight);

    // 바닥 그림자 평면
    const shadowPlaneGeo = new THREE.PlaneGeometry(1400, 1400);
    const shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.16 });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -boxDimRef.current.height / 2 - 0.5;
    shadowPlane.receiveShadow = true;
    shadowPlane.name = "shadowPlane";
    scene.add(shadowPlane);

    createBoxMesh();

    // ResizeObserver로 분할 변경·창 크기 변화 자동 대응
    const ro = new ResizeObserver(() => {
      resizeEditorCanvas();
      resizeThreeCanvas();
    });
    if (editorStageRef.current) ro.observe(editorStageRef.current);
    ro.observe(container);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      if (activeCameraRef.current) {
        renderer.render(scene, activeCameraRef.current);
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      processor.dispose();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (dimRebuildTimerRef.current) window.clearTimeout(dimRebuildTimerRef.current);
    };
  }, [createBoxMesh, resizeEditorCanvas, resizeThreeCanvas]);

  /** 레이아웃 변경 시 캔버스 리사이즈 */
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      resizeEditorCanvas();
      resizeThreeCanvas();
    });
    return () => cancelAnimationFrame(id);
  }, [workspaceLayout, splitWidthPct, resizeEditorCanvas, resizeThreeCanvas]);

  /** 슬라이더 상태를 현재 면에서 읽어 UI에 반영 */
  const syncSlidersFromFace = useCallback((faceIdx: number) => {
    const st = faceStatesRef.current[faceIdx];
    setTrim(st.trim);
    setAdjustments({ ...st.adjustments });
  }, []);

  /** 면 선택 */
  const selectFace = useCallback(
    (index: number) => {
      activeFaceRef.current = index;
      setActiveFaceIndex(index);
      syncSlidersFromFace(index);
      drawEditorCanvas();
    },
    [drawEditorCanvas, syncSlidersFromFace],
  );

  /** 업로드 여부 배열 동기화 */
  const refreshUploadedFlags = useCallback(() => {
    setUploadedFaces(faceStatesRef.current.map((f) => Boolean(f.originalImage)));
  }, []);

  /** 파일 로드 공통 처리 */
  const loadImageFileToFace = useCallback(
    (file: File, faceIndex: number) => {
      if (!file || !file.type.startsWith("image/")) {
        showToast("이미지 파일만 업로드할 수 있습니다.");
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = e.target?.result;
        if (typeof result !== "string") return;
        const img = new Image();
        img.onload = () => {
          const st = faceStatesRef.current[faceIndex];
          st.originalImage = img;
          st.corners = [
            { x: 0.04, y: 0.04 },
            { x: 0.96, y: 0.04 },
            { x: 0.96, y: 0.96 },
            { x: 0.04, y: 0.96 },
          ];
          syncFaceTo3D(faceIndex);
          refreshUploadedFlags();
          drawEditorCanvas();
          showToast(
            `${FACE_META[faceIndex].name} 사진 적용 완료! 꼭짓점을 조절해 보세요.`,
          );
        };
        img.src = result;
      };
      reader.readAsDataURL(file);
    },
    [drawEditorCanvas, refreshUploadedFlags, showToast, syncFaceTo3D],
  );

  const handleFaceFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadImageFileToFace(file, activeFaceRef.current);
    e.target.value = "";
  };

  /** 샘플 3면 로드 */
  const loadDemoPackage = () => {
    DEMO_SPECS.forEach((spec) => {
      const img = createSkewedSampleImage(spec);
      img.onload = () => {
        const st = faceStatesRef.current[spec.face];
        st.originalImage = img;
        st.corners = [
          { ...spec.corners[0] },
          { ...spec.corners[1] },
          { ...spec.corners[2] },
          { ...spec.corners[3] },
        ];
        st.rotation = 0;
        st.flipH = false;
        st.trim = 0.6;
        st.adjustments = {
          brightness: 0,
          contrast: 5,
          saturation: 5,
          temperature: 0,
          highlight: -20,
        };
        syncFaceTo3D(spec.face);
        refreshUploadedFlags();
        if (spec.face === activeFaceRef.current) {
          syncSlidersFromFace(spec.face);
          drawEditorCanvas();
        }
      };
    });

    selectFace(4);
    setViewPreset("isometric");
    showToast("샘플 3면(정면·좌측·상단)이 원근 보정되어 적용되었습니다!");
  };

  /** 편집 액션 */
  const handleChangeEditorViewMode = (mode: EditorViewMode) => {
    editorViewModeRef.current = mode;
    setEditorViewMode(mode);
    requestAnimationFrame(() => drawEditorCanvas());
  };

  const handleBeforeCompare = (active: boolean) => {
    isBeforeCompareRef.current = active;
    const st = faceStatesRef.current[activeFaceRef.current];
    if (!st.originalImage) return;
    syncFaceTo3D(activeFaceRef.current, active);
    drawEditorCanvas();
  };

  const rotateCurrentFace = () => {
    const idx = activeFaceRef.current;
    const st = faceStatesRef.current[idx];
    st.rotation = (st.rotation + 1) % 4;
    if (st.originalImage) {
      syncFaceTo3D(idx);
      drawEditorCanvas();
    }
    showToast(`${FACE_META[idx].name} 90° 회전됨`);
  };

  const flipCurrentFace = () => {
    const idx = activeFaceRef.current;
    const st = faceStatesRef.current[idx];
    st.flipH = !st.flipH;
    if (st.originalImage) {
      syncFaceTo3D(idx);
      drawEditorCanvas();
    }
    showToast(`${FACE_META[idx].name} 좌우 반전됨`);
  };

  const resetCorners = (margin = 0.08) => {
    const idx = activeFaceRef.current;
    const st = faceStatesRef.current[idx];
    st.corners = [
      { x: margin, y: margin },
      { x: 1 - margin, y: margin },
      { x: 1 - margin, y: 1 - margin },
      { x: margin, y: 1 - margin },
    ];
    if (st.originalImage) {
      syncFaceTo3D(idx);
      drawEditorCanvas();
    }
  };

  const resetCurrentEdits = () => {
    const idx = activeFaceRef.current;
    const st = faceStatesRef.current[idx];
    st.rotation = 0;
    st.flipH = false;
    st.trim = 0;
    st.adjustments = {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      highlight: 0,
    };
    resetCorners(0.05);
    syncSlidersFromFace(idx);
    if (st.originalImage) {
      syncFaceTo3D(idx);
      drawEditorCanvas();
    }
    showToast(`${FACE_META[idx].name} 보정값이 초기화되었습니다.`);
  };

  const copyColorToAllFaces = () => {
    const idx = activeFaceRef.current;
    const srcAdj = faceStatesRef.current[idx].adjustments;
    let count = 0;
    for (let i = 0; i < 6; i++) {
      if (i === idx) continue;
      faceStatesRef.current[i].adjustments = { ...srcAdj };
      if (faceStatesRef.current[i].originalImage) {
        syncFaceTo3D(i);
        count++;
      }
    }
    showToast(
      count > 0
        ? `현재 색감 설정이 다른 ${count}개 면에 동일 적용되었습니다.`
        : "색감 프리셋이 모든 면 슬롯에 복사되었습니다.",
    );
  };

  const clearCurrentFace = () => {
    const idx = activeFaceRef.current;
    const st = faceStatesRef.current[idx];
    if (!st.originalImage) return;
    if (st.threeTexture) {
      st.threeTexture.dispose();
      st.threeTexture = null;
    }
    faceStatesRef.current[idx] = createDefaultFaceState();
    createBoxMesh();
    refreshUploadedFlags();
    syncSlidersFromFace(idx);
    drawEditorCanvas();
    showToast(`${FACE_META[idx].name} 사진이 삭제되었습니다.`);
  };

  /** 슬라이더 입력 핸들러 */
  const handleTrimChange = (val: number) => {
    const idx = activeFaceRef.current;
    faceStatesRef.current[idx].trim = val;
    setTrim(val);
    if (faceStatesRef.current[idx].originalImage) {
      syncFaceTo3D(idx, isBeforeCompareRef.current);
      if (editorViewModeRef.current === "result") drawEditorCanvas();
    }
  };

  const handleAdjChange = (key: keyof FaceAdjustments, val: number) => {
    const idx = activeFaceRef.current;
    faceStatesRef.current[idx].adjustments[key] = val;
    setAdjustments((prev) => ({ ...prev, [key]: val }));
    if (faceStatesRef.current[idx].originalImage) {
      syncFaceTo3D(idx, isBeforeCompareRef.current);
      if (editorViewModeRef.current === "result") drawEditorCanvas();
    }
  };

  /** 2D 캔버스 포인터 이벤트 (4점 원근 핸들 드래그) */
  const getCanvasLocalPos = (e: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = faceStatesRef.current[activeFaceRef.current];
    if (!st.originalImage || editorViewModeRef.current !== "quad") return;

    const pos = getCanvasLocalPos(e);
    const drawRect = imageDrawRectRef.current;

    let bestIdx = -1;
    let bestDist = 28;
    st.corners.forEach((c, idx) => {
      const cx = drawRect.x + c.x * drawRect.w;
      const cy = drawRect.y + c.y * drawRect.h;
      const dist = Math.hypot(pos.x - cx, pos.y - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });

    if (bestIdx !== -1) {
      draggingCornerRef.current = bestIdx;
      e.currentTarget.setPointerCapture(e.pointerId);
      drawEditorCanvas();
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = faceStatesRef.current[activeFaceRef.current];
    if (!st.originalImage || editorViewModeRef.current !== "quad") return;

    const pos = getCanvasLocalPos(e);
    const drawRect = imageDrawRectRef.current;

    if (draggingCornerRef.current !== -1) {
      const nx = Math.min(1, Math.max(0, (pos.x - drawRect.x) / drawRect.w));
      const ny = Math.min(1, Math.max(0, (pos.y - drawRect.y) / drawRect.h));
      st.corners[draggingCornerRef.current] = { x: nx, y: ny };
      syncFaceTo3D(activeFaceRef.current, isBeforeCompareRef.current);
      drawEditorCanvas();
    } else {
      let near = false;
      st.corners.forEach((c) => {
        const cx = drawRect.x + c.x * drawRect.w;
        const cy = drawRect.y + c.y * drawRect.h;
        if (Math.hypot(pos.x - cx, pos.y - cy) < 22) near = true;
      });
      e.currentTarget.style.cursor = near ? "grab" : "default";
    }
  };

  const handleCanvasPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingCornerRef.current !== -1) {
      draggingCornerRef.current = -1;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      drawEditorCanvas();
    }
  };

  /** 데스크톱 분할 리사이저 핸들러 */
  const handleSplitResizerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.innerWidth < 1024 || workspaceLayout !== "split") return;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      const main = mainRef.current;
      if (!main) return;
      const rect = main.getBoundingClientRect();
      const pct = Math.min(
        75,
        Math.max(25, ((ev.clientX - rect.left) / rect.width) * 100),
      );
      setSplitWidthPct(pct);
    };

    const onUp = (ev: PointerEvent) => {
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /** 3D 박스 치수 업데이트 */
  const updateBoxDimensions = (next: BoxDimensions) => {
    boxDimRef.current = next;
    setBoxDim(next);
    createBoxMesh();

    if (dimRebuildTimerRef.current) window.clearTimeout(dimRebuildTimerRef.current);
    dimRebuildTimerRef.current = window.setTimeout(() => {
      for (let i = 0; i < 6; i++) {
        if (faceStatesRef.current[i].originalImage) syncFaceTo3D(i);
      }
      if (editorViewModeRef.current === "result") {
        drawEditorCanvas();
      }
    }, 150);
  };

  const applyDimPreset = (w: number, h: number, d: number) => {
    updateBoxDimensions({ width: w, height: h, depth: d });
    showToast(`박스 치수 ${w}×${h}×${d}mm 적용됨`);
  };

  /** 카메라 모드 전환 */
  const handleCameraMode = (mode: CameraMode) => {
    const currentCam = activeCameraRef.current;
    const controls = controlsRef.current;
    const orthoCamera = orthoCameraRef.current;
    const perspCamera = perspCameraRef.current;
    if (!currentCam || !controls || !orthoCamera || !perspCamera) return;

    const curPos = currentCam.position.clone();
    const curTarget = controls.target.clone();

    const nextCam = mode === "orthographic" ? orthoCamera : perspCamera;
    activeCameraRef.current = nextCam;
    nextCam.position.copy(curPos);
    controls.object = nextCam;
    controls.target.copy(curTarget);
    controls.update();

    setCameraMode(mode);
    resizeThreeCanvas();
    showToast(
      mode === "orthographic"
        ? "직교투영(Orthographic) 모드 활성화"
        : "원근투영(Perspective) 모드 활성화",
    );
  };

  /** 렌더링 색감 모드 전환 */
  const handleShadingMode = (mode: ShadingMode) => {
    shadingModeRef.current = mode;
    setShadingMode(mode);
    createBoxMesh();
  };

  /** 배경 테마 전환 */
  const handleBackgroundTheme = (theme: BackgroundTheme) => {
    setBgTheme(theme);
    const renderer = rendererRef.current;
    if (!renderer) return;
    if (theme === "dark") {
      renderer.setClearColor(0x151518, 1);
    } else if (theme === "white") {
      renderer.setClearColor(0xf4f4f5, 1);
    } else {
      renderer.setClearColor(0x000000, 0);
    }
  };

  /** 자동 회전 토글 */
  const handleToggleAutoRotate = () => {
    const next = !isAutoRotating;
    setIsAutoRotating(next);
    if (controlsRef.current) {
      controlsRef.current.autoRotate = next;
      controlsRef.current.autoRotateSpeed = 2.0;
    }
  };

  /** 3D 캡처 저장 */
  const exportScreenshot = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const cam = activeCameraRef.current;
    if (!renderer || !scene || !cam) return;
    renderer.render(scene, cam);
    const dataUrl = renderer.domElement.toDataURL("image/png");
    const link = document.createElement("a");
    link.download = `3d-box-studio-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
    showToast("3D 박스 고해상도 PNG 이미지가 다운로드되었습니다.");
  };

  const activeMeta = FACE_META[activeFaceIndex];
  const hasCurrentImage = uploadedFaces[activeFaceIndex];
  const aspectW = boxDim[activeMeta.dimKeys[0]];
  const aspectH = boxDim[activeMeta.dimKeys[1]];

  const editorPanelClass =
    workspaceLayout === "split"
      ? "flex flex-col bg-[#131317] border-b lg:border-b-0 lg:border-r border-zinc-800/90 min-h-0 min-w-0 w-full h-1/2 lg:h-full lg:w-1/2 relative"
      : workspaceLayout === "editor"
        ? "flex flex-col bg-[#131317] min-h-0 min-w-0 w-full h-full relative"
        : "hidden";

  const viewerPanelClass =
    workspaceLayout === "split"
      ? "flex flex-col bg-[#151518] min-h-0 min-w-0 w-full h-1/2 lg:h-full lg:flex-1 relative"
      : workspaceLayout === "viewer"
        ? "flex flex-col bg-[#151518] min-h-0 min-w-0 w-full h-full relative"
        : "hidden";

  return (
    <>
      {/* =====================================================================
          상위 페이지 헤더 (Parent Hub: 레이아웃 전환 및 글로벌 액션)
         ===================================================================== */}
      <header className="h-14 px-3 sm:px-4 border-b border-zinc-800/90 bg-zinc-950/95 backdrop-blur flex items-center justify-between gap-2 z-30 shrink-0">
        {/* 좌측 브랜드 로고 */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500/30 to-cyan-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <div className="truncate">
            <h1 className="text-sm font-bold tracking-tight text-white flex items-center gap-2 truncate">
              <span>3D Box Studio</span>
              <span className="hidden md:inline-block text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 px-1.5 py-0.5 rounded-md">
                사진 보정 + 직교투영
              </span>
            </h1>
          </div>
        </div>

        {/* 중앙 하위 뷰 레이아웃 전환 스위처 */}
        <nav
          className="flex items-center bg-zinc-900/90 border border-zinc-800 p-1 rounded-xl text-xs shrink-0"
          aria-label="작업 영역 전환"
        >
          <button
            type="button"
            onClick={() => {
              setSplitWidthPct(null);
              setWorkspaceLayout("split");
            }}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition ${
              workspaceLayout === "split"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>통합 보기</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSplitWidthPct(null);
              setWorkspaceLayout("editor");
            }}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition ${
              workspaceLayout === "editor"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>사진 보정</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSplitWidthPct(null);
              setWorkspaceLayout("viewer");
            }}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 transition ${
              workspaceLayout === "viewer"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>3D 뷰어</span>
          </button>
        </nav>

        {/* 우측 글로벌 액션 */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={loadDemoPackage}
            className="hidden sm:flex px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white text-xs font-medium items-center gap-1.5 transition"
            title="원근 왜곡이 있는 샘플 박스 3면 불러오기"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden xl:inline">샘플 3면 테스트</span>
            <span className="xl:hidden">샘플</span>
          </button>
          <button
            type="button"
            onClick={exportScreenshot}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-lg shadow-indigo-600/20"
            title="3D 박스 고해상도 PNG 저장"
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">3D 캡처 저장</span>
            <span className="sm:hidden">저장</span>
          </button>
        </div>
      </header>

      {/* =====================================================================
          메인 작업 컨테이너 (좌측 사진 보정 + 우측 3D 뷰어)
         ===================================================================== */}
      <main
        ref={mainRef}
        className="flex-1 min-h-0 w-full flex flex-col lg:flex-row overflow-hidden relative"
      >
        {/* 하위 모듈 1: 사진 보정 스튜디오 */}
        <section
          className={editorPanelClass}
          style={
            workspaceLayout === "split" && splitWidthPct !== null
              ? { width: `${splitWidthPct}%` }
              : undefined
          }
        >
          {/* 에디터 상단 헤더: 면 선택 탭 & 파일 업로드 */}
          <div className="px-3 py-2 border-b border-zinc-800/80 bg-zinc-950/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 max-w-full">
              {PRIMARY_FACE_IDS.map((id) => {
                const meta = FACE_META[id];
                const isSelected = activeFaceIndex === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectFace(id)}
                    className={`px-2.5 py-1 rounded-lg text-xs flex items-center gap-1.5 border transition shrink-0 ${
                      isSelected
                        ? "font-semibold border-indigo-500 bg-indigo-500/20 text-white"
                        : "font-medium border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                    <span>{meta.short}</span>
                    {uploadedFaces[id] && (
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                    )}
                  </button>
                );
              })}

              <div className="w-px h-4 bg-zinc-800 mx-0.5 shrink-0" />

              {SECONDARY_FACE_IDS.map((id) => {
                const meta = FACE_META[id];
                const isSelected = activeFaceIndex === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectFace(id)}
                    className={`px-2 py-1 rounded-lg text-[11px] flex items-center gap-1 border transition shrink-0 ${
                      isSelected
                        ? "font-semibold border-indigo-500 bg-indigo-500/20 text-white"
                        : "font-medium border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    <span>{meta.short}</span>
                    {uploadedFaces[id] && (
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <label className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium cursor-pointer flex items-center gap-1.5 transition border border-zinc-700/80">
                <Upload className="w-3.5 h-3.5 text-indigo-400" />
                <span>사진 불러오기</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleFaceFileInput}
                />
              </label>
              <button
                type="button"
                onClick={clearCurrentFace}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-400 transition"
                title="현재 면 사진 삭제"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 에디터 중앙 캔버스 */}
          <div
            ref={editorStageRef}
            onDragEnter={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) loadImageFileToFace(file, activeFaceRef.current);
            }}
            className={`flex-1 min-h-0 relative flex items-center justify-center overflow-hidden bg-[#0c0c0f] ${
              isDragOver ? "ring-2 ring-inset ring-indigo-500/70" : ""
            }`}
          >
            <canvas
              id="editor-canvas"
              ref={editorCanvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerEnd}
              onPointerCancel={handleCanvasPointerEnd}
              className="w-full h-full block"
            />

            {/* 빈 상태 오버레이 */}
            {!hasCurrentImage && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center z-10">
                <div className="max-w-sm w-full p-5 sm:p-6 rounded-2xl border-2 border-dashed border-zinc-700/80 bg-zinc-900/50 hover:border-indigo-500/60 hover:bg-zinc-900/80 transition flex flex-col items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                    <ImagePlus className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-zinc-100">
                      <span className="text-indigo-400">{activeMeta.name}</span> 사진을
                      올려주세요
                    </p>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      이미지를 끌어다 놓거나 클릭하여 업로드하면
                      <br />
                      4점 원근 보정과 색감 보정이 바로 3D에 반영됩니다.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <label className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition shadow-md shadow-indigo-600/20">
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>사진 선택하기</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleFaceFileInput}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={loadDemoPackage}
                      className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition border border-zinc-700"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>샘플 3면 체험</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 상단 플로팅 토글 (4점 원근 편집 vs 결과 2D 확인 & 원본 비교) */}
            {hasCurrentImage && (
              <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none z-20">
                <div className="pointer-events-auto flex items-center bg-zinc-950/85 backdrop-blur border border-zinc-800 p-0.5 rounded-lg text-[11px] shadow-lg">
                  <button
                    type="button"
                    onClick={() => handleChangeEditorViewMode("quad")}
                    className={`px-2.5 py-1 rounded-md font-medium transition ${
                      editorViewMode === "quad"
                        ? "bg-indigo-600 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    4점 원근 편집
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeEditorViewMode("result")}
                    className={`px-2.5 py-1 rounded-md font-medium transition ${
                      editorViewMode === "result"
                        ? "bg-indigo-600 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    결과 2D 확인
                  </button>
                </div>

                <div className="pointer-events-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onPointerDown={() => handleBeforeCompare(true)}
                    onPointerUp={() => handleBeforeCompare(false)}
                    onPointerLeave={() => handleBeforeCompare(false)}
                    className="px-2.5 py-1 rounded-lg bg-zinc-950/85 hover:bg-zinc-800 backdrop-blur border border-zinc-800 text-[11px] text-zinc-300 font-medium flex items-center gap-1 shadow-lg transition"
                    title="누르고 있는 동안 보정 전 원본 표시"
                  >
                    <Eye className="w-3 h-3 text-cyan-400" />
                    <span>원본 비교</span>
                  </button>
                </div>
              </div>
            )}

            {/* 하단 안내 뱃지 */}
            {hasCurrentImage && editorViewMode === "quad" && (
              <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 pointer-events-none z-20 px-3 py-1 rounded-full bg-zinc-950/80 border border-zinc-800/90 text-[11px] text-zinc-400 backdrop-blur whitespace-nowrap">
                모서리 핀 4개를 박스 꼭짓점에 맞추세요 • 드래그 시 돋보기 자동 표시
              </div>
            )}
          </div>

          {/* 에디터 하단 도구 패널 */}
          <div className="border-t border-zinc-800/90 bg-zinc-950/90 shrink-0">
            <div className="flex items-center justify-between px-3 border-b border-zinc-800/70">
              <div className="flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => setEditorToolTab("geo")}
                  className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition ${
                    editorToolTab === "geo"
                      ? "border-indigo-500 text-white"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Scan className="w-3.5 h-3.5 text-indigo-400" />
                  <span>원근 · 회전</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorToolTab("color")}
                  className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition ${
                    editorToolTab === "color"
                      ? "border-indigo-500 text-white"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <SunMedium className="w-3.5 h-3.5 text-amber-400" />
                  <span>색감 · 빛반사</span>
                </button>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                <span className="hidden sm:inline font-mono text-zinc-500">
                  출력 비율 {aspectW}×{aspectH}
                </span>
                <button
                  type="button"
                  onClick={resetCurrentEdits}
                  className="text-zinc-400 hover:text-white px-2 py-1 rounded hover:bg-zinc-800 transition"
                >
                  보정 초기화
                </button>
              </div>
            </div>

            <div className="p-3 max-h-44 overflow-y-auto">
              {editorToolTab === "geo" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={rotateCurrentFace}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 flex items-center gap-1.5 transition"
                    >
                      <RotateCw className="w-3.5 h-3.5 text-indigo-400" />
                      <span>90° 회전</span>
                    </button>
                    <button
                      type="button"
                      onClick={flipCurrentFace}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 flex items-center gap-1.5 transition"
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>좌우 반전</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => resetCorners(0.08)}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-1.5 transition"
                      title="꼭짓점을 8% 안쪽으로 정렬"
                    >
                      <Minimize2 className="w-3.5 h-3.5 text-zinc-400" />
                      <span>여백 맞춤</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => resetCorners(0.0)}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-1.5 transition"
                      title="꼭짓점을 사진 전체 끝으로 초기화"
                    >
                      <Maximize2 className="w-3.5 h-3.5 text-zinc-400" />
                      <span>전체 선택</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center pt-1">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">
                          테두리 미세 안쪽 자르기 (배경선 제거)
                        </span>
                        <span className="font-mono text-indigo-400">
                          {trim.toFixed(1)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={6}
                        step={0.2}
                        value={trim}
                        onChange={(e) => handleTrimChange(parseFloat(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showGrid}
                          onChange={(e) => {
                            showGridRef.current = e.target.checked;
                            setShowGrid(e.target.checked);
                            drawEditorCanvas();
                          }}
                          className="rounded accent-indigo-500"
                        />
                        <span>내부 3×3 수평 격자 표시</span>
                      </label>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2.5">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">밝기</span>
                        <span className="font-mono text-indigo-400">
                          {adjustments.brightness}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        step={1}
                        value={adjustments.brightness}
                        onChange={(e) =>
                          handleAdjChange("brightness", parseFloat(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">대비</span>
                        <span className="font-mono text-indigo-400">
                          {adjustments.contrast}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        step={1}
                        value={adjustments.contrast}
                        onChange={(e) =>
                          handleAdjChange("contrast", parseFloat(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">채도</span>
                        <span className="font-mono text-indigo-400">
                          {adjustments.saturation}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-100}
                        max={100}
                        step={1}
                        value={adjustments.saturation}
                        onChange={(e) =>
                          handleAdjChange("saturation", parseFloat(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">색온도 (차갑게 ↔ 따뜻)</span>
                        <span className="font-mono text-amber-400">
                          {adjustments.temperature}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        step={1}
                        value={adjustments.temperature}
                        onChange={(e) =>
                          handleAdjChange("temperature", parseFloat(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">빛반사 완화 (하이라이트)</span>
                        <span className="font-mono text-cyan-400">
                          {adjustments.highlight}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-100}
                        max={50}
                        step={1}
                        value={adjustments.highlight}
                        onChange={(e) =>
                          handleAdjChange("highlight", parseFloat(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={copyColorToAllFaces}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-300 text-[11px] font-medium flex items-center justify-center gap-1.5 transition"
                        title="현재 면의 밝기·대비·색온도 설정을 업로드된 모든 면에 동일하게 적용"
                      >
                        <CopyCheck className="w-3.5 h-3.5" />
                        <span>이 색감을 모든 면에 복사</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* 데스크톱 분할 너비 조절 핸들 */}
        <div
          onPointerDown={handleSplitResizerPointerDown}
          className={`${
            workspaceLayout === "split" ? "hidden lg:flex" : "hidden"
          } w-1.5 bg-zinc-900 hover:bg-indigo-500/70 active:bg-indigo-500 cursor-col-resize items-center justify-center transition-colors shrink-0 z-20`}
          title="드래그하여 좌우 영역 비율 조절"
        >
          <div className="w-0.5 h-8 rounded-full bg-zinc-600" />
        </div>

        {/* 하위 모듈 2: 3D 직교투영 뷰어 */}
        <section className={viewerPanelClass}>
          {/* 3D 뷰어 상단 미니 툴바 */}
          <div className="px-3 py-2 border-b border-zinc-800/80 bg-zinc-950/60 flex items-center justify-between gap-2 shrink-0 z-10">
            <div className="flex items-center gap-1 overflow-x-auto">
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-md mr-1 shrink-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    cameraMode === "orthographic" ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                {cameraMode === "orthographic" ? "직교투영" : "원근투영"}
              </span>
              {(
                [
                  ["isometric", "등각"],
                  ["front", "정면"],
                  ["left", "좌측"],
                  ["top", "상단"],
                  ["right", "우측"],
                ] as [ViewPreset, string][]
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setViewPreset(preset)}
                  className="px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white transition shrink-0"
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleToggleAutoRotate}
                className={`p-1.5 rounded-lg border text-xs flex items-center gap-1 transition ${
                  isAutoRotating
                    ? "bg-indigo-600/30 border-indigo-500/50 text-indigo-300"
                    : "bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-400 hover:text-zinc-100"
                }`}
                title="자동 회전"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowSettingsDrawer((prev) => !prev)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium flex items-center gap-1.5 transition"
                title="박스 치수 · 조명 · 배경 설정"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                <span className="hidden sm:inline">박스 설정</span>
              </button>
            </div>
          </div>

          {/* Three.js 캔버스 컨테이너 */}
          <div
            ref={canvasContainerRef}
            className={`flex-1 min-h-0 w-full relative cursor-grab active:cursor-grabbing outline-none overflow-hidden ${
              bgTheme === "transparent" ? "checker-bg" : ""
            }`}
            style={{
              backgroundColor:
                bgTheme === "dark"
                  ? "#151518"
                  : bgTheme === "white"
                    ? "#f4f4f5"
                    : undefined,
            }}
          >
            {/* 하단 조작 가이드 */}
            <div className="absolute bottom-3 left-3 z-10 pointer-events-none">
              <div className="text-[11px] text-zinc-400 bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-1 rounded-lg backdrop-blur">
                좌클릭: 회전 • 우클릭: 이동 • 휠: 줌
              </div>
            </div>

            {/* 3D 설정 플로팅 드로어 */}
            {showSettingsDrawer && (
              <div className="absolute top-2 right-2 bottom-2 w-72 max-w-[calc(100%-1rem)] rounded-2xl bg-zinc-950/92 backdrop-blur-xl border border-zinc-800 shadow-2xl z-20 flex flex-col overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-zinc-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                    박스 규격 & 렌더링 설정
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSettingsDrawer(false)}
                    className="p-1 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
                  {/* 1. 박스 치수 */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-zinc-200">박스 치수 (mm)</span>
                      <button
                        type="button"
                        onClick={() => applyDimPreset(200, 320, 120)}
                        className="text-[11px] text-zinc-500 hover:text-zinc-300"
                      >
                        초기화
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1 text-[10px]">
                      <button
                        type="button"
                        onClick={() => applyDimPreset(200, 320, 120)}
                        className="py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300"
                      >
                        세로형
                      </button>
                      <button
                        type="button"
                        onClick={() => applyDimPreset(380, 260, 90)}
                        className="py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300"
                      >
                        레고형
                      </button>
                      <button
                        type="button"
                        onClick={() => applyDimPreset(220, 220, 220)}
                        className="py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300"
                      >
                        정육면체
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">가로 (W)</span>
                        <span className="font-mono text-indigo-400">{boxDim.width} mm</span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={600}
                        step={5}
                        value={boxDim.width}
                        onChange={(e) =>
                          updateBoxDimensions({
                            ...boxDim,
                            width: parseFloat(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">높이 (H)</span>
                        <span className="font-mono text-indigo-400">
                          {boxDim.height} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        min={50}
                        max={700}
                        step={5}
                        value={boxDim.height}
                        onChange={(e) =>
                          updateBoxDimensions({
                            ...boxDim,
                            height: parseFloat(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">깊이 (D)</span>
                        <span className="font-mono text-indigo-400">{boxDim.depth} mm</span>
                      </div>
                      <input
                        type="range"
                        min={30}
                        max={500}
                        step={5}
                        value={boxDim.depth}
                        onChange={(e) =>
                          updateBoxDimensions({
                            ...boxDim,
                            depth: parseFloat(e.target.value),
                          })
                        }
                        className="w-full"
                      />
                    </div>
                  </div>

                  <hr className="border-zinc-800/80" />

                  {/* 2. 카메라 투영 방식 */}
                  <div className="space-y-2">
                    <span className="font-semibold text-zinc-200 block">
                      카메라 투영 방식
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleCameraMode("orthographic")}
                        className={`py-1.5 px-2 rounded-lg border font-medium transition ${
                          cameraMode === "orthographic"
                            ? "border-indigo-500 bg-indigo-500/15 text-white"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                        }`}
                      >
                        직교투영 (기본)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCameraMode("perspective")}
                        className={`py-1.5 px-2 rounded-lg border font-medium transition ${
                          cameraMode === "perspective"
                            ? "border-indigo-500 bg-indigo-500/15 text-white"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                        }`}
                      >
                        원근투영
                      </button>
                    </div>
                  </div>

                  <hr className="border-zinc-800/80" />

                  {/* 3. 렌더링 색감 */}
                  <div className="space-y-2">
                    <span className="font-semibold text-zinc-200 block">렌더링 색감</span>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleShadingMode("unlit")}
                        className={`py-1.5 px-2 rounded-lg border font-medium transition ${
                          shadingMode === "unlit"
                            ? "border-indigo-500 bg-indigo-500/15 text-white"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                        }`}
                      >
                        무보정 (Unlit)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShadingMode("lit")}
                        className={`py-1.5 px-2 rounded-lg border font-medium transition ${
                          shadingMode === "lit"
                            ? "border-indigo-500 bg-indigo-500/15 text-white"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                        }`}
                      >
                        실사 조명 (Lit)
                      </button>
                    </div>
                  </div>

                  <hr className="border-zinc-800/80" />

                  {/* 4. 배경 테마 */}
                  <div className="space-y-2">
                    <span className="font-semibold text-zinc-200 block">
                      배경 테마 (캡처 반영)
                    </span>
                    <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleBackgroundTheme("dark")}
                        className={`py-1.5 rounded-lg border bg-[#151518] text-zinc-200 ${
                          bgTheme === "dark"
                            ? "border-indigo-500 ring-1 ring-indigo-500"
                            : "border-zinc-800"
                        }`}
                      >
                        다크
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBackgroundTheme("white")}
                        className={`py-1.5 rounded-lg border bg-zinc-100 text-zinc-900 font-medium ${
                          bgTheme === "white"
                            ? "border-indigo-500 ring-1 ring-indigo-500"
                            : "border-zinc-700"
                        }`}
                      >
                        화이트
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBackgroundTheme("transparent")}
                        className={`py-1.5 rounded-lg border bg-zinc-900 text-zinc-300 ${
                          bgTheme === "transparent"
                            ? "border-indigo-500 ring-1 ring-indigo-500"
                            : "border-zinc-800"
                        }`}
                      >
                        투명 PNG
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 글로벌 플로팅 토스트 메시지 */}
        <div
          className={`pointer-events-none transition-all duration-300 fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl text-xs font-medium bg-zinc-900/95 border border-zinc-700 text-white shadow-2xl flex items-center gap-2 ${
            toast.visible ? "opacity-100" : "opacity-0"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toast.message}</span>
        </div>
      </main>
    </>
  );
}
