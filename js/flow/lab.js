import { initFlow, percentiles } from './channel.js';
import { mirror } from './estimate.js';
import { drawField, impulse, vortex } from './vortex.js';

const metrics = [
    ['vx','Sweep X','width/s',1], ['vy','Sweep Y','height/s',1],
    ['curl','Curl','/s',6], ['expansion','Expansion','/s',2.5],
    ['energy','Energy','/s',1], ['confidence','Confidence','%',1],
];
const fmt = n => Number.isFinite(n) ? n.toFixed(1) : '–';

export function initFlowLab() {
    const flow = initFlow();
    const toggle = document.getElementById('flow-toggle');
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.id = 'flow-lab';
    panel.setAttribute('aria-label','Optic flow experiment');
    panel.innerHTML = `
    <div class="flow-wrap">
      <div class="flow-head">
        <h2>Optic flow</h2>
        <span id="flow-source" role="status"></span>
        <button id="flow-camera" title="Use the full camera image without landmark tracking">Camera only</button>
        <button hidden id="flow-stop">Stop camera</button>
        <select id="flow-demo" aria-label="Synthetic motion">
          <option disabled value="">Choose demo</option>
          <option value="Cycle">Auto cycle</option><option>Twist</option><option>Bloom</option>
          <option>Counterflow</option><option>Sweep</option>
        </select>
        <button id="flow-field" aria-pressed="false">Vectors</button>
        <button id="flow-pause">Pause</button>
        <button id="flow-close" aria-label="Close flow lab">✕</button>
      </div>
      <p id="flow-help"></p>
      <p role="alert" id="flow-error" hidden></p>
      <div class="flow-pair">
        <figure>
          <canvas id="flow-left" width="800" height="560" aria-label="Pose-only vortex"></canvas>
          <figcaption><b>A</b> <span id="flow-a">Pose only</span></figcaption>
        </figure>
        <figure>
          <video id="flow-live" autoplay muted playsinline hidden></video>
          <canvas id="flow-right" width="800" height="560" aria-label="Pose plus residual flow vortex"></canvas>
          <canvas hidden id="flow-arrows" width="800" height="560" aria-label="Mirrored velocity field"></canvas>
          <figcaption><b>B</b> <span id="flow-b">Pose + flow</span></figcaption>
          <span id="flow-reason"></span>
        </figure>
      </div>
      <div class="flow-signals">
        ${metrics.map(([key,name,units]) => `<div>${name}<br><strong id="value-${key}">–</strong> ${units}
          <canvas width="280" height="60" id="trace-${key}"></canvas></div>`).join('')}
      </div>
      <div class="flow-footer">
        <span id="flow-stats"></span>
        <button id="flow-save" disabled>Save impulses</button>
      </div>
      <details><summary>Timing &amp; controls</summary>
        <p id="flow-detail"></p>
        <p>Both views use seed 417. Camera only compares a steady vortex with one driven by motion anywhere in the frame. Head, Body or Hand adds the same pose sample to both views. Try Twist with vectors on. The anchor stays still while texture rotates.
        Right, down, clockwise and outward are positive in this mirrored view. Curl and expansion describe the image plane.
        With the camera on, leave some textured background visible and turn your shoulders or sweep both hands in opposite directions.
        Pause stops flow only. Stop camera ends all tracking.
        Save impulses keeps up to 30 seconds of applied controls as local JSON without pixels or landmarks.</p>
      </details>
    </div>`;
    document.getElementById('main-area').append(panel);
    const manager = window.SharedCameraManager;
    const get = id => panel.querySelector('#flow-'+id);
    const left = vortex(get('left'),false), right = vortex(get('right'),true);
    const arrows = get('arrows'), selector = get('demo');
    selector.value = 'Cycle';
    let last, stop, interval, paused, lastMode;
    const history = [], costs = [], take = [], intervals = [];
    let raf, previousPaint;
    function paint(t) {
        if (previousPaint != null) {
            intervals.push(t-previousPaint);
            if (intervals.length > 480) intervals.shift();
        }
        previousPaint = t;
        raf = requestAnimationFrame(paint);
    }

    function reset(keepTake = false) {
        last = null;
        history.length = costs.length = intervals.length = 0;
        previousPaint = null;
        if (!keepTake) take.length = 0;
        left.reset();
        right.reset();
        drawField(arrows,null);
        get('save').disabled = !take.length;
    }

    function draw(frame) {
        const start = performance.now();
        if (!frame) return reset(true);
        if (frame.generation != null) {
            if (take.length && (take.at(-1).generation !== frame.generation || lastMode !== frame.wholeFrame)) reset();
            lastMode = frame.wholeFrame;
        }
        const f = mirror(frame);
        if (f.pose) f.pose = { ...f.pose, x:1-f.pose.x };
        if (f.mediaTime != null) {
            const packet = impulse(f,last);
            left.step(packet);
            right.step(packet);
            take.push(packet);
            while (take.length>1800 || take[0].time < packet.time-30) take.shift();
            get('save').disabled = false;
            last = f;
        }
        if (f.width && f.height) {
            // Keep the overlay at the same aspect as the underlying camera.
            const ratio = f.width/f.height;
            if (arrows.width !== Math.round(arrows.height*ratio))
                arrows.width = Math.round(arrows.height*ratio);
        }
        if (!arrows.hidden) drawField(arrows,f);
        if (f.mediaTime == null) last = null;
        history.push(metrics.map(([k])=>f[k]));
        if (history.length>110) history.shift();
        costs.push(performance.now()-start);
        if (costs.length>240) costs.shift();
    }

    function traces() {
        metrics.forEach(([key,,,range],i) => {
            const value = history.at(-1)?.[i] || 0;
            const unsigned = i >= 4;
            panel.querySelector('#value-'+key).textContent = i===5 ? Math.round(value*100)
                : (value>0 && !unsigned ? '+' : '')+value.toFixed(2);
            const ctx = panel.querySelector('#trace-'+key).getContext('2d');
            const base = unsigned ? 57 : 30;
            ctx.clearRect(0,0,280,60);
            ctx.fillStyle = '#34364f';
            ctx.fillRect(0,base,280,2);
            ctx.beginPath();
            history.forEach((row,j) => {
                const y = base - Math.max(-1,Math.min(1,row[i]/range))*(base-2);
                ctx.lineTo(279-(history.length-1-j)*2.54,y);
            });
            ctx.lineWidth = 3;
            ctx.strokeStyle = ['#76eee0','#acbaff','#f9b3cb','#ffd39a','#c9adff','#76eee0'][i];
            ctx.stroke();
        });
    }

    function update() {
        const cameraOn = Boolean(manager.stream || Object.values(manager.permissions).some(Boolean));
        get('stop').hidden = !cameraOn;
        get('camera').hidden = paused || !!manager.permissions.video || manager.videoOnly;
        if (paused) return;
        const s = flow.stats(), t = window.CameraTrackingStats.detail().channels;
        const mask = window.PersonMask.stats();
        const f = window.MotionBus.state.opticFlow;
        const live = s.source === 'camera';
        const only = s.wholeFrame;
        if (live && !get('error').hidden && manager.stream?.active) showError();
        const a = only ? 'Baseline' : 'Pose only', b = only ? 'Optic flow' : 'Pose + flow';
        if (get('a').textContent !== a) {
            get('a').textContent = a;
            get('b').textContent = b;
            get('left').setAttribute('aria-label',a+' vortex');
            get('right').setAttribute('aria-label',b+' vortex');
        }
        selector.hidden = cameraOn;
        selector.disabled = live;
        if (!s.source) selector.value = '';
        const video = get('live');
        const stream = live && document.getElementById('cb-video-overlay').checked
            ? window.SharedCameraManager.stream : null;
        if (video.srcObject !== stream) video.srcObject = stream;
        video.hidden = !stream;
        const sourceLabel = only ? 'Camera only · Full frame' : live ? 'Shared camera' : cameraOn ? 'Starting camera…' : s.source ? 'Demo · '+(f?.motion || 'Starting') : 'Camera off';
        if (get('source').textContent !== sourceLabel) get('source').textContent = sourceLabel;
        get('help').textContent = only
            ? 'Move a hand or an object anywhere in view. Keep the camera steady. Turn on Vectors to see what drives B.'
            : cameraOn
            ? 'Keep some background in frame. Sweep both hands apart or rotate your shoulders. Use Stop camera to end all tracking.'
            : s.source ? 'Demo · Camera off. Choose Camera only to start without tracking, or Head, Body or Hand to compare with pose.'
            : 'Choose Camera only to start without tracking, or pick a demo.';
        const status = { corrected:'Background corrected', uncorrected:'Full frame · Camera motion included',
            still:'Ready · Move something', 'low texture':'Try a textured object' };
        get('reason').textContent = s.error || (live && !only && mask.error) || status[f?.reason] || f?.reason || 'Waiting';
        get('stats').textContent = `${fmt(s.hz)} Hz flow · ${fmt(s.age.p95)} ms age · ${fmt(s.cost.p95)} ms worker · ${fmt(percentiles([...costs]).p95)} ms draw  (p95)`;
        const triplet = m => [m.p50,m.p95,m.p99].map(fmt).join(' / ');
        get('detail').textContent = `p50 / p95 / p99 ms · Callback to result ${triplet(s.age)} · Presentation to result ${triplet(s.display)} · Copy ${triplet(s.capture)} · Worker ${triplet(s.cost)} · Estimator ${triplet(s.estimate)} · Draw commands ${triplet(percentiles([...costs]))} · Animation interval ${triplet(percentiles([...intervals]))}. Valid ${s.valid}/${s.n} · Skipped ${s.dropped}. Face ${fmt(t.face.hz)} Hz · Hand ${fmt(t.hand.hz)} Hz · Body ${fmt(t.pose.hz)} Hz · Mask ${fmt(mask.hz)} Hz.`;
        traces();
    }
    function start() {
        paused = false;
        reset();
        flow.setDemo(selector.value || null);
        clearInterval(interval);
        stop = flow.subscribe(draw);
        raf = requestAnimationFrame(paint);
        interval = setInterval(update,200);
        update();
        get('pause').textContent = 'Pause';
    }
    function pause() {
        paused = true;
        get('live').srcObject = null;
        get('live').hidden = true;
        stop?.();
        cancelAnimationFrame(raf);
        clearInterval(interval);
        interval = setInterval(update,500);
        get('pause').textContent = 'Resume';
        get('source').textContent = 'Flow paused';
        get('help').textContent = 'Pause only stops flow. Use Stop camera to turn off the camera.';
        update();
        selector.disabled = true;
    }
    function open(show) {
        panel.hidden = !show;
        document.body.classList.toggle('flow-open',show);
        toggle.setAttribute('aria-expanded',String(show));
        if (show) { start(); get('pause').focus({preventScroll:true}); }
        else {
            pause();
            clearInterval(interval);
            if (manager.permissions.video) manager.setVideoOnly(false);
            reset();
            toggle.focus();
        }
    }
    toggle.onclick = () => open(panel.hidden);
    function showError(message = '') {
        get('error').hidden = !message;
        get('error').textContent = message;
    }
    get('camera').onclick = async () => {
        showError();
        get('camera').disabled = true;
        try {
            if (!HTMLVideoElement.prototype.requestVideoFrameCallback || typeof OffscreenCanvas === 'undefined')
                throw new Error('Camera only needs video frame callbacks and OffscreenCanvas. Try a current browser.');
            const ready = manager.setVideoOnly(true);
            update();
            await ready;
            if (manager.videoOnly && manager.permissions.video) {
                const track = manager.stream.getVideoTracks()[0];
                track.addEventListener('ended', () => {
                    if (manager.permissions.video && manager.stream?.getVideoTracks()[0] === track) {
                        manager.setVideoOnly(false);
                        showError('Camera disconnected. Choose Camera only to retry.');
                    }
                }, { once:true });
            }
        } catch (error) {
            showError(error.message);
        } finally {
            get('camera').disabled = false;
            update();
        }
    };
    window.addEventListener('pagehide', () => {
        if (manager.permissions.video) manager.setVideoOnly(false);
    });
    get('stop').onclick = async () => {
        get('stop').disabled = true;
        try {
            if (manager.permissions.video) await manager.setVideoOnly(false);
            else await manager.shutdown();
        }
        finally { get('stop').disabled = false; update(); }
    };
    get('close').onclick = () => open(false);
    get('pause').onclick = () => paused ? start() : pause();
    get('field').onclick = e => {
        arrows.hidden = !arrows.hidden;
        e.currentTarget.setAttribute('aria-pressed',String(!arrows.hidden));
        drawField(arrows,last);
    };
    selector.onchange = () => { showError(); reset(); flow.setDemo(selector.value); };
    get('save').onclick = () => {
        const a = document.createElement('a');
        a.download = 'vortex-417.json';
        a.href = URL.createObjectURL(new Blob([JSON.stringify(take)],{type:'application/json'}));
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    };
    window.addEventListener('keydown',e => {
        if (!panel.hidden && e.key === 'Escape') open(false);
    });
    if (new URLSearchParams(location.search).has('flow')) open(true);
}
