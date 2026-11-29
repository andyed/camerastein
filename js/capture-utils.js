import { VISION_BUNDLE, WASM_BASE } from './tasks-vision/runtime-config.js';

let visionPromise;

export function loadVision() {
    visionPromise ??= (async () => {
        const { FaceLandmarker, FilesetResolver, PoseLandmarker } = await import(VISION_BUNDLE);
        const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
        return { FaceLandmarker, PoseLandmarker, fileset };
    })().catch(error => {
        visionPromise = null;
        throw error;
    });
    return visionPromise;
}

export async function openCamera(video, onEnded) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or a local address.');
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: 'user' },
    });
    for (const track of stream.getVideoTracks()) track.addEventListener('ended', onEnded, { once: true });
    video.srcObject = stream;
    try {
        await video.play();
        return stream;
    } catch (error) {
        closeCamera(video);
        throw error;
    }
}

export function closeCamera(video) {
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
}

export function cameraError(error) {
    return error.name === 'NotAllowedError' ? 'Camera access was denied.' : error.message;
}

export function sampleVideo(video, intervalMs, onFrame) {
    let handle;
    let cancelled = false;
    let lastTime = -Infinity;
    let lastMediaTime = -1;
    const hasVideoCallback = typeof video.requestVideoFrameCallback === 'function';
    const request = hasVideoCallback
        ? video.requestVideoFrameCallback.bind(video)
        : requestAnimationFrame;
    const cancel = hasVideoCallback
        ? video.cancelVideoFrameCallback.bind(video)
        : cancelAnimationFrame;

    function tick(timestamp, metadata) {
        const mediaTime = metadata?.mediaTime ?? video.currentTime;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
            && mediaTime !== lastMediaTime && timestamp - lastTime >= intervalMs - 2) {
            lastTime = timestamp;
            lastMediaTime = mediaTime;
            onFrame(timestamp, mediaTime);
        }
        if (!cancelled) handle = request(tick);
    }

    handle = request(tick);
    return () => {
        cancelled = true;
        cancel(handle);
    };
}

export function jsonDownload(data) {
    return URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
}
