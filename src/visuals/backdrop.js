// WebGL GLSL 3D Raymarching Purple Sculptural Backdrop (OffPossible-inspired)
export function initBackdrop(canvas, getAudioEnergy) {
  const gl = canvas.getContext('webgl');
  let mode = 0; // 0: Violet, 1: Ultraviolet, 2: Dusk
  let mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
  let viewOffset = 0;
  let targetViewOffset = 0;

  window.addEventListener('mousemove', (e) => {
    mouse.tx = e.clientX / window.innerWidth;
    mouse.ty = 1.0 - e.clientY / window.innerHeight;
  });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);
  resize();

  if (!gl) return { setMode: () => {}, setView: () => {} };

  const vs = `
    attribute vec2 p;
    void main() { gl_Position = vec4(p, 0.0, 1.0); }
  `;

  const fs = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;
    uniform float u_audio;
    uniform float u_view;
    uniform float u_mode;

    mat2 rot(float a) {
      float s = sin(a), c = cos(a);
      return mat2(c, -s, s, c);
    }

    float smin(float a, float b, float k) {
      float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
      return mix(b, a, h) - k * h * (1.0 - h);
    }

    float sdTorus(vec3 p, vec2 t) {
      vec2 q = vec2(length(p.xz) - t.x, p.y);
      return length(q) - t.y;
    }

    float map(vec3 p) {
      vec3 q = p;
      q.x -= u_view * 0.65;
      q.xy *= rot(u_time * 0.14 + u_mouse.x * 0.6);
      q.yz *= rot(u_time * 0.11 + u_mouse.y * 0.5);

      float d1 = sdTorus(q, vec2(1.15 + u_audio * 0.18, 0.34));
      vec3 s1 = q - vec3(sin(u_time * 0.5) * 1.1, cos(u_time * 0.4) * 0.6, 0.3);
      float d2 = length(s1) - (0.58 + u_audio * 0.15);
      vec3 s2 = q + vec3(cos(u_time * 0.35) * 1.2, sin(u_time * 0.45) * 0.7, -0.4);
      float d3 = length(s2) - 0.48;

      return smin(smin(d1, d2, 0.75), d3, 0.75);
    }

    vec3 calcNormal(vec3 p) {
      vec2 e = vec2(0.002, 0.0);
      return normalize(vec3(
        map(p + e.xyy) - map(p - e.xyy),
        map(p + e.yxy) - map(p - e.yxy),
        map(p + e.yyx) - map(p - e.yyx)
      ));
    }

    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
      vec3 ro = vec3(0.0, 0.0, 3.6);
      vec3 rd = normalize(vec3(uv, -1.35));

      float t = 0.0;
      bool hit = false;
      for (int i = 0; i < 64; i++) {
        vec3 p = ro + rd * t;
        float d = map(p);
        if (d < 0.002) { hit = true; break; }
        if (t > 10.0) break;
        t += d;
      }

      vec3 bg = mix(vec3(0.035, 0.025, 0.055), vec3(0.07, 0.04, 0.12), uv.y + 0.5);
      if (u_mode > 0.5 && u_mode < 1.5) bg = vec3(0.02, 0.01, 0.04);
      if (u_mode >= 1.5) bg = vec3(0.04, 0.035, 0.05);

      vec3 col = bg;
      if (hit) {
        vec3 p = ro + rd * t;
        vec3 n = calcNormal(p);
        vec3 l = normalize(vec3(1.5, 2.0, 2.5));
        float diff = max(dot(n, l), 0.0);
        float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);

        vec3 baseCol = vec3(0.24, 0.10, 0.44);
        vec3 rimCol = vec3(0.76, 0.55, 0.98);
        if (u_mode > 0.5 && u_mode < 1.5) {
          baseCol = vec3(0.18, 0.05, 0.48);
          rimCol = vec3(0.88, 0.45, 1.0);
        } else if (u_mode >= 1.5) {
          baseCol = vec3(0.16, 0.12, 0.22);
          rimCol = vec3(0.60, 0.52, 0.72);
        }

        col = baseCol * (0.35 + diff * 0.85) + rimCol * fres * (1.1 + u_audio * 0.9);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'u_res');
  const uTime = gl.getUniformLocation(prog, 'u_time');
  const uMouse = gl.getUniformLocation(prog, 'u_mouse');
  const uAudio = gl.getUniformLocation(prog, 'u_audio');
  const uView = gl.getUniformLocation(prog, 'u_view');
  const uMode = gl.getUniformLocation(prog, 'u_mode');

  const start = performance.now();
  function frame(now) {
    mouse.x += (mouse.tx - mouse.x) * 0.06;
    mouse.y += (mouse.ty - mouse.y) * 0.06;
    viewOffset += (targetViewOffset - viewOffset) * 0.07;

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, (now - start) * 0.001);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    gl.uniform1f(uAudio, getAudioEnergy());
    gl.uniform1f(uView, viewOffset);
    gl.uniform1f(uMode, mode);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setMode: (m) => { mode = m; },
    setView: (v) => { targetViewOffset = v; },
  };
}
