import { SIM_HZ } from '../../../packages/core/src/index.ts';
import { DEFAULT_FLY_PARAMS } from '../../../packages/flight/src/index.ts';
import { CAPSULE_RADII } from '../../../packages/hands/src/index.ts';
import { clipId, type ReviewClip } from './near.ts';

/** Self-contained offline viewer. Only public clip fields are embedded, never detector output. */
export function reviewPage(clips: ReviewClip[]): string {
  const data = clips.map((c) => ({ id: clipId(c), frames: c.frames }));
  return `<!doctype html>
<html lang="vi">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chấm clip Near Miss</title>
<style>
  * {box-sizing:border-box}
  body {background:#101725;color:#eef4ff;font:16px/1.45 system-ui;margin:2em auto;padding:0 16px;max-width:980px}
  button,select {font:inherit;color:inherit;padding:.55em .9em;background:#26354d;border:1px solid #667da3;border-radius:6px}
  button {cursor:pointer}
  button[aria-pressed="true"] {color:#101725;background:#ffcd74}
  button:disabled {opacity:.5;cursor:default}
  p {max-width:78ch}
  section {display:flex;flex-wrap:wrap;align-items:center;gap:.7em;margin:1em 0}
  canvas {display:block;background:#161f31;border:1px solid #465672;width:100%}
  input {accent-color:#ffcd74;flex:1}
  output {font-variant-numeric:tabular-nums}
</style>
<h1>Chấm clip Near Miss</h1>
<p>Chọn “Có” nếu ruồi thoát, tay vung nhanh hơn 2 m/s và khoảng hở nhỏ nhất dưới 8 mm.
Xem cả hai hình chiếu để tránh nhầm khi các vật chồng lên nhau.</p>
<p>Ruồi màu vàng, vòng đứt cách thân 8 mm. Tay trái màu xanh, tay phải màu hồng.
Mỗi khung cách nhau ${(1000 / SIM_HZ).toFixed(2)} ms. Vạch dưới mỗi hình dài 10 mm.</p>
<section><button id="back">Trước</button><strong id="number"></strong><button id="next">Sau</button>
<label>Góc nhìn <select id="view"><option>Trước và trên</option><option>Trước và bên</option><option>Trên và bên</option></select></label>
<label>Phóng to <input id="zoom" type="range" min="0.5" max="4" value="1.5" step="0.25"></label></section>
<canvas id="film" width="1100" height="490" aria-label="Hai hình chiếu của tay và đường bay"></canvas>
<section><button id="play">Phát chậm</button><button id="prevFrame">−1</button>
<input id="time" type="range" min="0" aria-label="Khung hình"><button id="nextFrame">+1</button>
<output id="tick"></output></section>
<output id="motion"></output>
<section><button id="yes">Có</button><button id="no">Không</button>
<output id="count"></output><button id="download">Tải nhãn JSON</button></section>
<script>
const clips = ${JSON.stringify(data)};
const radii = ${JSON.stringify(CAPSULE_RADII.map((r) => Math.round(r * 10000)))};
const radius = ${Math.round(DEFAULT_FLY_PARAMS.radius * 10000)};
const byId = (id) => document.getElementById(id);
const canvas = byId('film'), g = canvas.getContext('2d'), time = byId('time');
const labels = {};
let index = 0, timer;
function draw() {
  const frames = clips[index].frames, n = Number(time.value), frame = frames[n];
  byId('tick').textContent = 'Tick ' + frame.tick;
  const speeds = frame.hands.map((hand, side) => {
    const prev = frames[Math.max(n-1, 0)].hands[side];
    // Mean displacement of both endpoints of the four palm capsules.
    const delta = [0, 0, 0];
    for (let i = 0; i < 24; i++) delta[i%3] += (hand[i] - prev[i]) / 8;
    return (Math.hypot(...delta) * ${SIM_HZ} / 10000).toFixed(2);
  });
  byId('motion').textContent = n === 0 ? '' :
    'Tốc độ ước tính ở khung này · Tay trái ' + speeds[0] + ' m/s · Tay phải ' + speeds[1] + ' m/s';
  g.clearRect(0, 0, canvas.width, canvas.height);
  const scale = Number(byId('zoom').value) / 8;
  const pair = [[0, 1], [0, 2], [1, 2]][byId('view').selectedIndex];
  pair.forEach((plane, panel) => {
    g.save();
    g.translate(275 + 550 * panel, 245);
    g.beginPath(); g.rect(-274, -245, 548, 490); g.clip();
    const [x, y] = [[0, 1], [0, 2], [2, 1]][plane];
    const X = (p, o = 0) => (p[o+x] - frame.fly[x]) * scale;
    const Y = (p, o = 0) => (p[o+y] - frame.fly[y]) * scale * (y === 1 ? -1 : 1);
    g.lineCap = 'round';
    frame.hands.forEach((hand, side) => {
      g.strokeStyle = side ? '#f297ad' : '#6eafff';
      radii.forEach((r, j) => {
        const a = j * 6;
        g.beginPath(); g.lineWidth = r * 2 * scale;
        g.moveTo(X(hand,a), Y(hand,a)); g.lineTo(X(hand,a+3), Y(hand,a+3)); g.stroke();
      });
    });
    g.beginPath();
    for (let j = Math.max(0,n-24); j <= n; j++) {
      const p = frames[j].fly;
      g.lineTo(X(p),Y(p));
    }
    g.strokeStyle = '#ffd97e'; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.arc(0,0,radius*scale,0,2*Math.PI);
    g.fillStyle = '#ffd97e'; g.fill(); g.strokeStyle = '#101725'; g.stroke();
    g.beginPath(); g.setLineDash([4,4]); g.arc(0,0,(radius+80)*scale,0,2*Math.PI);
    g.strokeStyle = '#ffffff'; g.stroke();
    g.fillStyle = '#ffffff'; g.fillRect(-250,215,100*scale,3);
    g.font = '20px system-ui'; g.fillText(['Trước','Trên','Bên'][plane],-250,-212);
    g.restore();
  });
}
function stop() {
  clearInterval(timer); timer = undefined; byId('play').textContent = 'Phát chậm';
}
function show(i) {
  stop();
  index = i;
  time.max = clips[i].frames.length - 1;
  time.value = Math.floor(time.max / 2);
  byId('number').textContent = 'Clip ' + (i+1) + ' / ' + clips.length;
  byId('back').disabled = i === 0;
  byId('next').disabled = i === clips.length - 1;
  const count = Object.keys(labels).length;
  byId('count').textContent = 'Đã chấm ' + count + ' / ' + clips.length;
  byId('download').disabled = count !== clips.length;
  byId('yes').setAttribute('aria-pressed',labels[clips[i].id] === true);
  byId('no').setAttribute('aria-pressed',labels[clips[i].id] === false);
  draw();
}
function label(value) {
  labels[clips[index].id] = value;
  show(Math.min(index + 1, clips.length - 1));
}
byId('back').onclick = () => show(index-1);
byId('next').onclick = () => show(index+1);
byId('yes').onclick = () => label(true);
byId('no').onclick = () => label(false);
byId('view').onchange = byId('zoom').oninput = draw;
time.oninput = () => { stop(); draw(); };
byId('prevFrame').onclick = () => { stop(); time.stepDown(); draw(); };
byId('nextFrame').onclick = () => { stop(); time.stepUp(); draw(); };
byId('play').onclick = () => {
  if (timer !== undefined) return stop();
  if (time.value === time.max) time.value = 0;
  byId('play').textContent = 'Dừng';
  timer = setInterval(() => {
    time.stepUp(); draw();
    if (time.value === time.max) stop();
  }, 4000 / ${SIM_HZ});
};
byId('download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(labels,null,2)],{type:'application/json'}));
  a.download = 'labels.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
};
show(0);
</script>
</html>`;
}
