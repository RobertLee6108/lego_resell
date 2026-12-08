import { computeHomographyFromUnitSquare, projectPoint } from "./homography";
import type { FaceState } from "./types";

const VS_SOURCE = `
  attribute vec2 a_pos;
  varying vec2 v_uv;
  void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
    v_uv = vec2((a_pos.x + 1.0) * 0.5, (1.0 - a_pos.y) * 0.5);
  }
`;

const FS_SOURCE = `
  precision highp float;
  varying vec2 v_uv;
  uniform sampler2D u_tex;
  uniform mat3 u_H;
  uniform float u_trim;
  uniform int u_rot;
  uniform int u_flipH;
  uniform float u_brightness;
  uniform float u_contrast;
  uniform float u_saturation;
  uniform float u_temperature;
  uniform float u_highlight;
  uniform int u_bypassColor;

  void main() {
    vec2 uv = v_uv;

    // 좌우 반전
    if (u_flipH == 1) {
      uv.x = 1.0 - uv.x;
    }

    // 90도 단위 시계방향 회전
    if (u_rot == 1) {
      uv = vec2(uv.y, 1.0 - uv.x);
    } else if (u_rot == 2) {
      uv = vec2(1.0 - uv.x, 1.0 - uv.y);
    } else if (u_rot == 3) {
      uv = vec2(1.0 - uv.y, uv.x);
    }

    // 테두리 미세 크롭 (Edge Trim)
    uv = mix(vec2(u_trim), vec2(1.0 - u_trim), uv);

    // 4점 호모그래피 원근 역매핑
    vec3 mapped = u_H * vec3(uv, 1.0);
    vec2 srcUv = mapped.xy / mapped.z;

    if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) {
      gl_FragColor = vec4(0.08, 0.08, 0.1, 1.0);
      return;
    }

    vec4 col = texture2D(u_tex, srcUv);

    if (u_bypassColor == 0) {
      vec3 rgb = col.rgb;

      // 1) 빛반사 / 하이라이트 제어
      float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
      if (u_highlight < 0.0) {
        float hlMask = smoothstep(0.42, 0.98, lum);
        float strength = -u_highlight;
        vec3 darkened = pow(max(rgb, vec3(0.0001)), vec3(1.0 + strength * 0.85));
        rgb = mix(rgb, darkened * (1.0 - strength * 0.14), hlMask);
      } else if (u_highlight > 0.0) {
        float hlMask = smoothstep(0.35, 1.0, lum);
        rgb = mix(rgb, rgb + vec3(u_highlight * 0.25), hlMask);
      }

      // 2) 밝기
      rgb += vec3(u_brightness);

      // 3) 대비
      rgb = (rgb - 0.5) * u_contrast + 0.5;

      // 4) 색온도 (따뜻함/차가움)
      rgb.r += u_temperature * 0.16;
      rgb.g += u_temperature * 0.03;
      rgb.b -= u_temperature * 0.16;

      // 5) 채도
      float l2 = dot(rgb, vec3(0.299, 0.587, 0.114));
      rgb = mix(vec3(l2), rgb, u_saturation);

      col.rgb = clamp(rgb, 0.0, 1.0);
    }

    gl_FragColor = vec4(col.rgb, 1.0);
  }
`;

/**
 * GPU 가속 WebGL 오프스크린 이미지 보정/워핑 엔진 (2D 폴백 포함)
 */
export class BoxImageProcessor {
  private glCanvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private isReady = false;

  init(): void {
    try {
      this.glCanvas = document.createElement("canvas");
      this.gl = this.glCanvas.getContext("webgl", {
        preserveDrawingBuffer: true,
        premultipliedAlpha: false,
      });
      if (!this.gl) return;

      const gl = this.gl;
      const vs = this.compileShader(gl, gl.VERTEX_SHADER, VS_SOURCE);
      const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FS_SOURCE);
      const program = gl.createProgram();
      if (!program) return;

      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      this.program = program;

      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
      );

      const aPos = gl.getAttribLocation(program, "a_pos");
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.texture = texture;

      const uNames = [
        "u_tex",
        "u_H",
        "u_trim",
        "u_rot",
        "u_flipH",
        "u_brightness",
        "u_contrast",
        "u_saturation",
        "u_temperature",
        "u_highlight",
        "u_bypassColor",
      ];
      for (const name of uNames) {
        this.uniforms[name] = gl.getUniformLocation(program, name);
      }

      this.isReady = true;
    } catch (err) {
      console.warn("WebGL 이미지 프로세서 초기화 실패, 2D 폴백 사용:", err);
      this.isReady = false;
    }
  }

  private compileShader(
    gl: WebGLRenderingContext,
    type: number,
    src: string,
  ): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("셰이더 생성 실패");
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "셰이더 컴파일 실패");
    }
    return shader;
  }

  process(
    state: FaceState,
    outWidth: number,
    outHeight: number,
    bypassColor = false,
  ): HTMLCanvasElement | null {
    if (!state.originalImage) return null;
    if (!state.outputCanvas) {
      state.outputCanvas = document.createElement("canvas");
    }

    const outCanvas = state.outputCanvas;
    outCanvas.width = outWidth;
    outCanvas.height = outHeight;

    const H = computeHomographyFromUnitSquare(state.corners);

    if (this.isReady && this.gl && this.glCanvas && this.program && this.texture) {
      const gl = this.gl;
      this.glCanvas.width = outWidth;
      this.glCanvas.height = outHeight;
      gl.viewport(0, 0, outWidth, outHeight);
      gl.useProgram(this.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        state.originalImage,
      );
      gl.uniform1i(this.uniforms.u_tex, 0);

      // GLSL mat3는 열 우선(column-major)
      const colMajorH = new Float32Array([
        H[0], H[3], H[6],
        H[1], H[4], H[7],
        H[2], H[5], H[8],
      ]);
      gl.uniformMatrix3fv(this.uniforms.u_H, false, colMajorH);
      gl.uniform1f(this.uniforms.u_trim, state.trim / 100);
      gl.uniform1i(this.uniforms.u_rot, state.rotation);
      gl.uniform1i(this.uniforms.u_flipH, state.flipH ? 1 : 0);

      const adj = state.adjustments;
      gl.uniform1f(this.uniforms.u_brightness, adj.brightness / 120);
      gl.uniform1f(this.uniforms.u_contrast, (adj.contrast + 100) / 100);
      gl.uniform1f(this.uniforms.u_saturation, (adj.saturation + 100) / 100);
      gl.uniform1f(this.uniforms.u_temperature, adj.temperature / 50);
      gl.uniform1f(this.uniforms.u_highlight, adj.highlight / 100);
      gl.uniform1i(this.uniforms.u_bypassColor, bypassColor ? 1 : 0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      const ctx2d = outCanvas.getContext("2d");
      if (ctx2d) {
        ctx2d.clearRect(0, 0, outWidth, outHeight);
        ctx2d.drawImage(this.glCanvas, 0, 0);
      }
      return outCanvas;
    }

    return this.fallbackWarp2D(state, outCanvas, H);
  }

  private fallbackWarp2D(
    state: FaceState,
    outCanvas: HTMLCanvasElement,
    H: number[],
  ): HTMLCanvasElement {
    const img = state.originalImage!;
    const w = outCanvas.width;
    const h = outCanvas.height;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return outCanvas;

    const srcC = document.createElement("canvas");
    srcC.width = img.naturalWidth || img.width;
    srcC.height = img.naturalHeight || img.height;
    const sctx = srcC.getContext("2d");
    if (!sctx) return outCanvas;

    sctx.drawImage(img, 0, 0);
    const srcData = sctx.getImageData(0, 0, srcC.width, srcC.height).data;
    const dstImg = ctx.createImageData(w, h);
    const dstData = dstImg.data;
    const sw = srcC.width;
    const sh = srcC.height;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = projectPoint(H, x / w, y / h);
        const sx = Math.floor(p.x * sw);
        const sy = Math.floor(p.y * sh);
        const di = (y * w + x) * 4;
        if (sx >= 0 && sx < sw && sy >= 0 && sy < sh) {
          const si = (sy * sw + sx) * 4;
          dstData[di] = srcData[si];
          dstData[di + 1] = srcData[si + 1];
          dstData[di + 2] = srcData[si + 2];
          dstData[di + 3] = 255;
        }
      }
    }
    ctx.putImageData(dstImg, 0, 0);
    return outCanvas;
  }

  dispose(): void {
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.glCanvas = null;
    this.program = null;
    this.texture = null;
    this.isReady = false;
  }
}
