import { cameraSource } from '../lib/camera-source.js';
import { frameTTL, maskTTL, neutral, usableMask } from './estimate.js';
import { cadence } from './fixture.js';

export function percentiles(values) {
    values.sort((a,b) => a-b);
    const at = p => values[Math.ceil(p*values.length)-1] ?? null;
    return { p50: at(.5), p95: at(.95), p99: at(.99) };
}

// Exactly one job, no FIFO. Drop before copying pixels. A session discontinuity
// destroys worker history, including any reply still on its way to the page.
export function initFlow() {
    const bus = window.MotionBus;
    bus._channels.opticFlow = 'opticFlow';
    bus.state.opticFlow = null;
    const consumers = new Set();
    let worker, busy, source, mask, stopMask, timer, callback, demo, epoch;
    let revision = 0, wholeFrame = false;
    // During permission acquisition the video can decode before ACQUIRE_OK.
    const videoOnly = () => Boolean(window.SharedCameraManager?.permissions?.video ||
        window.SharedCameraManager?.videoOnly);
    let lastIndex = -1, dropped = 0, lastStamp, error;
    const samples = [], poses = new Map(), off = [];
    const now = () => performance.now();

    function clear(reason) {
        revision++;
        if (worker && busy) {
            // Let the one transferred VideoFrame close before retiring the worker.
            const retiring = worker;
            const timeout = setTimeout(()=>retiring.terminate(),frameTTL);
            retiring.onmessage = () => { clearTimeout(timeout); retiring.terminate(); };
        } else worker?.terminate();
        worker = null;
        busy = false;
        if (reason == null || bus.state.opticFlow?.reason !== reason)
            bus.emit('opticFlow',reason ? { ...neutral(reason), t: now() } : null);
    }

    function submit(frame) {
        if (!worker) {
            const session = worker = new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
            session.onmessage = ({data}) => {
                if (worker !== session) return;
                busy = false;
                const arrived = now();
                const age = arrived-data.t;
                if (age > frameTTL || arrived-data.presentationTime > frameTTL || (data.generation !== -1 && (!source || source !== cameraSource() ||
                    data.generation !== source.generation || wholeFrame !== videoOnly() ||
                    (!wholeFrame && (!mask || arrived-data.maskTime > maskTTL))))) {
                    clear('stale');
                    return;
                }
                data.arrived = arrived;
                data.age = age;
                data.presentationAge = arrived-data.presentationTime;
                samples.push({ arrived, age, cost:data.cost, capture:data.captureMs,
                    estimate:data.estimateMs, display: arrived-data.presentationTime, valid:data.valid });
                while (samples.length > 300) samples.shift();
                bus.emit('opticFlow',data);
            };
            session.onerror = e => {
                if (worker !== session) return;
                error = e.message || 'Worker failed';
                clear('worker error');
            };
        }
        busy = true;
        lastStamp = frame.t;
        worker.postMessage(frame, frame.image ? [frame.image] : []);
    }

    async function capture(videoSource, meta) {
        if (videoSource !== source || source !== cameraSource()) return;
        callback = source.video.requestVideoFrameCallback((_,m) => capture(videoSource,m));
        const t = now();
        if (error || document.hidden) return;
        if (busy) { dropped++; return; }
        if (t-meta.presentationTime > frameTTL) return clear('stale');
        const { generation, video } = source;
        const { mediaTime, presentedFrames, presentationTime } = meta;
        if (wholeFrame !== videoOnly()) return;
        const frame = { generation, mediaTime, presentedFrames, presentationTime, t, wholeFrame };
        if (!wholeFrame && !usableMask(mask, frame)) return clear('waiting for mask');
        const width = Math.min(160,Math.round(200*source.width/source.height));
        const height = Math.round(width*source.height/source.width);
        const pose = wholeFrame ? undefined : ['hand','body','face'].map(k => poses.get(k)).find(p => p && t-p.t < 240);
        const stamp = revision, capturedMask = mask;
        busy = true;
        lastStamp = t;
        let image;
        try {
            // Snapshot the decoded frame now. Readback and luma conversion run off-thread.
            image = typeof VideoFrame === 'function' ? new VideoFrame(video) : await createImageBitmap(video);
            if (revision !== stamp) return image.close();
            submit({ ...frame, width, height, image, mask:capturedMask, pose, captureMs: now()-t });
        } catch (e) {
            image?.close();
            if (revision !== stamp) return;
            error = e.message;
            clear('frame unavailable');
        }
    }

    function detach() {
        if (source && callback != null) source.video.cancelVideoFrameCallback(callback);
        source = mask = callback = null;
        wholeFrame = false;
        poses.clear();
        stopMask?.();
        stopMask = null;
        samples.length = dropped = 0;
        error = null;
        clear(null);
    }

    function tick() {
        const t = now();
        if (document.hidden) {
            if (source || worker) detach();
            epoch = t;
            lastIndex = -1;
            return;
        }
        const next = cameraSource();
        if (next !== source || (next && wholeFrame !== videoOnly())) {
            detach();
            source = next;
            if (source) {
                demo = null;
                wholeFrame = videoOnly();
                if (!source.video.requestVideoFrameCallback) return clear('frame clock unavailable');
                if (!wholeFrame) stopMask = window.PersonMask.subscribe(m => {
                    mask = m;
                    if (!m || m.generation !== source?.generation) clear('waiting for mask');
                });
                callback = source.video.requestVideoFrameCallback((_,m) => capture(next,m));
            }
        }
        const state = bus.state.opticFlow;
        if ((busy && t-lastStamp > frameTTL) || (state?.valid && t-state.t > frameTTL) ||
            (mask && t-mask.t > maskTTL)) clear('stale');
        if (source || error) return;
        if (!demo) return clear('camera off');
        const index = Math.floor((t-epoch)*cadence/1000);
        if (index <= lastIndex || busy) return;
        dropped += Math.max(0,index-lastIndex-1);
        lastIndex = index;
        submit({ demo, index, t, presentationTime:t });
    }

    // Raw detector results are a separate observation. Snapshot once per input
    // for both renderers. Never feed pose back into flow or the gesture channels.
    function track(key, pick) {
        off.push(bus.subscribe('raw_'+key,r => {
            const p = pick(r);
            if (!wholeFrame && p && source && source === cameraSource())
                poses.set(key,{key,x:p.x,y:p.y,t:now()});
            else poses.delete(key);
        }));
    }

    return window.OpticFlow = {
        setDemo(mode) {
            demo = mode;
            epoch = now();
            lastIndex = -1;
            if (!source && consumers.size) detach();
        },
        subscribe(fn) {
            const unsubscribe = bus.subscribe('opticFlow',value => fn(value));
            consumers.add(unsubscribe);
            if (!timer) {
                track('hand',r => r?.multiHandLandmarks?.[0]?.[9]);
                track('face',r => r?.multiFaceLandmarks?.[0]?.[1]);
                track('body',r => r?.poseLandmarks?.[15]);
                epoch = now();
                lastIndex = -1;
                document.addEventListener('visibilitychange',tick);
                timer = setInterval(tick,10);
                tick();
            }
            return () => {
                unsubscribe();
                if (!consumers.delete(unsubscribe)) return;
                if (consumers.size) return;
                document.removeEventListener('visibilitychange',tick);
                clearInterval(timer);
                timer = null;
                off.splice(0).forEach(fn => fn());
                detach();
            };
        },
        stats() {
            const end = now(), rows = samples.filter(r => end-r.arrived<8000);
            const span = (end-rows[0]?.arrived)/1000;
            const metric = k => percentiles(rows.map(r=>r[k]));
            return { source: source ? 'camera' : demo, wholeFrame, active: !!worker, error, dropped,
                hz: span>0 ? (rows.length-1)/span : 0, n: rows.length, valid: rows.filter(r=>r.valid).length,
                age:metric('age'), display:metric('display'), cost:metric('cost'), estimate:metric('estimate'), capture:metric('capture') };
        },
    };
}
