import { MODEL_URLS, TASKS_VISION_VERSION } from './tasks-vision/runtime-config.js';
import { cameraError, closeCamera, jsonDownload, loadVision, openCamera, sampleVideo } from './capture-utils.js';
import { ARM_EDGES, ARM_POINTS, VISIBILITY_THRESHOLD, bodyFrame, takeSummary } from './arm-capture-data.js';

const video = document.querySelector('video');
const canvas = document.querySelector('canvas');
const context = canvas.getContext('2d');
const status = document.querySelector('#status');
const coverage = document.querySelector('#coverage');
const start = document.querySelector('#start');
const record = document.querySelector('#record');
const finish = document.querySelector('#finish');
const stop = document.querySelector('#stop');
const cue = document.querySelector('#cue');
const reference = document.querySelector('#reference');
const resultPanel = document.querySelector('#result');
const saveData = document.querySelector('#save-data');
const saveVideo = document.querySelector('#save-video');
const TAKE_MS = 15000;

let landmarker;
let starting = false;
let cancelSamples;
let take;
let finishing = false;
let objectURLs = [];

function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
}

function updateControls() {
    const active = Boolean(video.srcObject && landmarker);
    start.disabled = starting || active || finishing;
    record.disabled = !active || starting || Boolean(take) || finishing;
    finish.disabled = !take || finishing;
    stop.disabled = !active || starting || finishing;
    cue.disabled = Boolean(take) || finishing;
    reference.disabled = cue.disabled || typeof MediaRecorder === 'undefined';
}

function discardTake() {
    for (const url of objectURLs) URL.revokeObjectURL(url);
    objectURLs = [];
    saveData.removeAttribute('href');
    saveVideo.removeAttribute('href');
    resultPanel.hidden = true;
}

function closePreview() {
    cancelSamples?.();
    cancelSamples = null;
    closeCamera(video);
    context.clearRect(0, 0, canvas.width, canvas.height);
    coverage.hidden = true;
    updateControls();
}

function drawBody(frame) {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    const points = frame.landmarks;
    if (!points) return;
    context.strokeStyle = '#80e9df';
    context.fillStyle = '#f4f2f8';
    context.lineWidth = Math.max(3, width / 240);
    for (const [a, b] of ARM_EDGES) {
        const [x0, y0, , visibility0] = points[a];
        const [x1, y1, , visibility1] = points[b];
        if (visibility0 < VISIBILITY_THRESHOLD || visibility1 < VISIBILITY_THRESHOLD) continue;
        context.beginPath();
        context.moveTo(x0 * width, y0 * height);
        context.lineTo(x1 * width, y1 * height);
        context.stroke();
    }
    for (const index of ARM_POINTS) {
        const [x, y, , visibility] = points[index];
        if (visibility < VISIBILITY_THRESHOLD) continue;
        context.beginPath();
        context.arc(x * width, y * height, context.lineWidth, 0, 2 * Math.PI);
        context.fill();
    }
}

function reviewFrame(timestamp, mediaTime) {
    const result = landmarker.detectForVideo(video, timestamp);
    const firstMediaTime = take ? (take.firstMediaTime ??= mediaTime) : mediaTime;
    const frame = bodyFrame(result, Math.round((mediaTime - firstMediaTime) * 1000));
    drawBody(frame);
    coverage.hidden = false;
    const reading = frame.bothArmsVisible ? 'Both arms in view.'
        : frame.landmarks ? 'Keep shoulders, elbows, and wrists visible.' : 'Waiting for a body in frame.';
    if (coverage.textContent !== reading) coverage.textContent = reading;
    if (take) take.frames.push(frame);
}

function openReference(stream) {
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const ready = new Promise(resolve => {
        recorder.addEventListener('dataavailable', event => {
            if (event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type: recorder.mimeType })), { once: true });
        recorder.addEventListener('error', () => resolve(null), { once: true });
    });
    recorder.start();
    return { recorder, ready };
}

function startTake() {
    let videoCapture;
    try {
        if (reference.checked) videoCapture = openReference(video.srcObject);
    } catch (error) {
        setStatus(`Reference video could not start. Uncheck it to record landmarks. ${error.message}`);
        return;
    }
    take = {
        startedAt: new Date().toISOString(),
        cue: cue.value,
        imageSize: { width: video.videoWidth, height: video.videoHeight },
        frames: [],
        videoCapture,
        timeout: setTimeout(finishTake, TAKE_MS),
    };
    updateControls();
    setStatus('Recording. Perform the action, then finish the take.');
}

async function finishTake() {
    if (!take) return;
    const completed = take;
    take = null;
    finishing = true;
    updateControls();
    clearTimeout(completed.timeout);
    const videoCapture = completed.videoCapture;
    if (videoCapture?.recorder.state === 'recording') videoCapture.recorder.stop();
    const clip = await videoCapture?.ready;
    finishing = false;
    updateControls();
    if (!completed.frames.length) {
        setStatus('No camera frames arrived. Try a longer take.');
        return;
    }
    discardTake();
    const filename = `surfer-arms-${completed.startedAt.replace(/[:.]/g, '-')}`;
    const summary = takeSummary(completed.frames);
    const data = {
        schemaVersion: 1,
        provider: 'mediapipe-tasks-vision',
        modelVersion: TASKS_VISION_VERSION,
        model: 'pose-landmarker-lite',
        startedAt: completed.startedAt,
        action: completed.cue,
        imageSize: completed.imageSize,
        summary,
        frames: completed.frames,
    };
    saveData.href = jsonDownload(data);
    saveData.download = `${filename}.json`;
    objectURLs.push(saveData.href);
    saveVideo.hidden = !clip?.size;
    if (clip?.size) {
        const extension = clip.type.includes('mp4') ? 'mp4' : 'webm';
        saveVideo.href = URL.createObjectURL(clip);
        saveVideo.download = `${filename}.${extension}`;
        objectURLs.push(saveVideo.href);
    }
    document.querySelector('#summary').textContent =
        `${summary.frameCount} frames. Both arms visible in ${summary.bothArmsVisibleFrames}.`;
    resultPanel.hidden = false;
    setStatus(videoCapture && !clip?.size ? 'Landmarks ready. Reference video was unavailable.' : 'Take ready to save.');
}

start.addEventListener('click', async () => {
    starting = true;
    updateControls();
    setStatus('Starting camera and loading body tracking…');
    try {
        await openCamera(video, () => {
            closePreview();
            if (take) finishTake();
            else setStatus('Camera disconnected.');
        });
        if (!landmarker) {
            const { PoseLandmarker, fileset } = await loadVision();
            landmarker = await PoseLandmarker.createFromOptions(fileset, {
                baseOptions: { modelAssetPath: MODEL_URLS.poseLite, delegate: 'CPU' },
                runningMode: 'VIDEO',
                numPoses: 1,
            });
        }
        if (!video.srcObject) return;
        cancelSamples = sampleVideo(video, 50, (timestamp, mediaTime) => {
            try {
                reviewFrame(timestamp, mediaTime);
            } catch (error) {
                closePreview();
                if (take) finishTake();
                else setStatus(error.message);
            }
        });
        setStatus('When you can see both arms, record a take.');
    } catch (error) {
        closePreview();
        setStatus(cameraError(error));
    } finally {
        starting = false;
        updateControls();
    }
});

record.addEventListener('click', startTake);
finish.addEventListener('click', finishTake);
stop.addEventListener('click', () => {
    if (take) finishTake();
    else setStatus('Camera stopped.');
    closePreview();
});
document.querySelector('#discard').addEventListener('click', () => {
    discardTake();
    setStatus('Take discarded.');
});
window.addEventListener('pagehide', closePreview);
updateControls();
