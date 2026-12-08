import type { Point2D } from "./types";

export interface DemoSpec {
  face: number;
  type: "front" | "left" | "top";
  title: string;
  subtitle: string;
  color: string;
  corners: [Point2D, Point2D, Point2D, Point2D];
}

export const DEMO_SPECS: DemoSpec[] = [
  {
    face: 4,
    type: "front",
    title: "COLLECTOR EDITION",
    subtitle: "FRONT ARTWORK • #7519",
    color: "#059669",
    corners: [
      { x: 0.19, y: 0.1 },
      { x: 0.81, y: 0.12 },
      { x: 0.85, y: 0.9 },
      { x: 0.15, y: 0.88 },
    ],
  },
  {
    face: 1,
    type: "left",
    title: "SIDE SPEC",
    subtitle: "LIMITED SERIES",
    color: "#0284c7",
    corners: [
      { x: 0.28, y: 0.09 },
      { x: 0.72, y: 0.11 },
      { x: 0.76, y: 0.91 },
      { x: 0.24, y: 0.89 },
    ],
  },
  {
    face: 2,
    type: "top",
    title: "SEALED TOP",
    subtitle: "AUTHENTIC PACKAGE",
    color: "#d97706",
    corners: [
      { x: 0.14, y: 0.24 },
      { x: 0.86, y: 0.26 },
      { x: 0.89, y: 0.76 },
      { x: 0.11, y: 0.74 },
    ],
  },
];

/** 원근 왜곡이 포함된 샘플 촬영 이미지 생성 */
export function createSkewedSampleImage(spec: DemoSpec): HTMLImageElement {
  const c = document.createElement("canvas");
  c.width = 900;
  c.height = 900;
  const ctx = c.getContext("2d")!;

  // 배경: 촬영 테이블 (원목 느낌)
  const bgGrad = ctx.createLinearGradient(0, 0, 900, 900);
  bgGrad.addColorStop(0, "#5c4632");
  bgGrad.addColorStop(1, "#3d2d1f");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 900, 900);

  // 테이블 결 패턴
  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  ctx.lineWidth = 3;
  for (let y = 0; y < 900; y += 22) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(300, y + 8, 600, y - 8, 900, y);
    ctx.stroke();
  }

  // 사다리꼴(원근 왜곡) 박스 폴리곤
  const p = spec.corners.map((pt) => ({ x: pt.x * 900, y: pt.y * 900 }));
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 14;
  ctx.beginPath();
  ctx.moveTo(p[0].x, p[0].y);
  ctx.lineTo(p[1].x, p[1].y);
  ctx.lineTo(p[2].x, p[2].y);
  ctx.lineTo(p[3].x, p[3].y);
  ctx.closePath();
  ctx.fillStyle = "#18181b";
  ctx.fill();
  ctx.restore();

  // 박스 내부 아트워크 (클리핑)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p[0].x, p[0].y);
  ctx.lineTo(p[1].x, p[1].y);
  ctx.lineTo(p[2].x, p[2].y);
  ctx.lineTo(p[3].x, p[3].y);
  ctx.closePath();
  ctx.clip();

  const artGrad = ctx.createLinearGradient(p[0].x, p[0].y, p[2].x, p[2].y);
  artGrad.addColorStop(0, "#1e1b4b");
  artGrad.addColorStop(0.55, "#18181b");
  artGrad.addColorStop(1, spec.color);
  ctx.fillStyle = artGrad;
  ctx.fillRect(0, 0, 900, 900);

  // 레드 브랜드 배지
  ctx.fillStyle = "#dc2626";
  ctx.fillRect(p[0].x + 36, p[0].y + 36, 92, 92);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 28px Inter, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("BOX", p[0].x + 82, p[0].y + 82);

  // 중앙 그래픽 원형
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4;
  const cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  ctx.beginPath();
  ctx.arc(cx, cy - 10, spec.type === "top" ? 90 : 145, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = spec.color;
  ctx.stroke();

  // 타이틀
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 ${spec.type === "top" ? 54 : 66}px Pretendard, sans-serif`;
  ctx.fillText(spec.title, cx, cy - 14);

  ctx.fillStyle = "#e4e4e7";
  ctx.font = "600 28px Pretendard, sans-serif";
  ctx.fillText(spec.subtitle, cx, cy + 44);

  // 유광 빛반사 시뮬레이션
  const glare = ctx.createRadialGradient(
    cx - 80,
    cy - 110,
    10,
    cx - 80,
    cy - 110,
    260,
  );
  glare.addColorStop(0, "rgba(255,255,255,0.52)");
  glare.addColorStop(0.5, "rgba(255,255,255,0.14)");
  glare.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glare;
  ctx.fillRect(0, 0, 900, 900);

  // 외곽 테두리
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.restore();

  const img = new Image();
  img.src = c.toDataURL("image/jpeg", 0.92);
  return img;
}
