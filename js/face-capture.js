import { MODEL_URLS, TASKS_VISION_VERSION } from './tasks-vision/runtime-config.js';
import { cameraError, closeCamera, jsonDownload, loadVision, openCamera, sampleVideo } from './capture-utils.js';
import {
    HEAD_TURN_HOLD_MS, HEAD_TURN_SAMPLES, HEAD_TURN_STEPS,
    faceFrame, headTurnMatches, previewFacePose, spreadHeadTurnSamples,
} from './face-capture-data.js';

const video = document.querySelector('video');
const status = document.querySelector('#status');
const start = document.querySelector('#start');
const single = document.querySelector('#single');
const guided = document.querySelector('#guided');
const stop = document.querySelector('#stop');
const steps = document.querySelector('#steps');
const stepItems = Array.from(steps.children);
const resultPanel = document.querySelector('#result');
const photoPreview = document.querySelector('#photo-preview');
const savePhoto = document.querySelector('#save-photo');
const saveData = document.querySelector('#save-data');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d');

let landmarker;
let starting = false;
let lastTimestamp = 0;
let jsonURL;
let cancelSamples;

function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
}

function updateControls() {
    const active = Boolean(video.srcObject && landmarker);
    start.disabled = starting || active;
    single.disabled = starting || !active || Boolean(cancelSamples);
    guided.disabled = single.disabled;
    stop.disabled = !active || starting;
}

async function loadLandmarker() {
    const { FaceLandmarker, fileset } = await loadVision();
    return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URLS.face, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 2,
        outputFacialTransformationMatrixes: true,
    });
}

function discardCapture() {
    if (jsonURL) URL.revokeObjectURL(jsonURL);
    jsonURL = null;
    photoPreview.removeAttribute('src');
    savePhoto.removeAttribute('href');
    saveData.removeAttribute('href');
    resultPanel.hidden = true;
}

function stopCamera() {
    cancelSamples?.();
    cancelSamples = null;
    closeCamera(video);
    canvas.width = 0;
    canvas.height = 0;
    updateControls();
}

function readFrame() {
    if (!video.srcObject || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        throw new Error('The camera is still warming up.');
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.drawImage(video, 0, 0, width, height);
    lastTimestamp = Math.max(performance.now(), lastTimestamp + 1);
    const detection = landmarker.detectForVideo(canvas, lastTimestamp);
    return { detection, frame: faceFrame(detection, lastTimestamp, { width, height }) };
}

function jpegDataURL() {
    return canvas.toDataURL('image/jpeg', .92);
}

function showCapture(mode, frames) {
    discardCapture();
    const front = frames.find(frame => frame.angle === 'center');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `surfer-face-${stamp}`;
    jsonURL = jsonDownload({
        schemaVersion: 1,
        mode,
        provider: 'mediapipe-tasks-vision',
        modelVersion: TASKS_VISION_VERSION,
        frames,
    });
    document.querySelector('#result-title').textContent =
        mode === 'single' ? 'Captured photo' : `Captured ${frames.length} frames at 3 angles`;
    photoPreview.src = front.jpeg;
    savePhoto.href = front.jpeg;
    savePhoto.download = `${filename}.jpg`;
    saveData.href = jsonURL;
    saveData.download = `${filename}.json`;
    resultPanel.hidden = false;
}

function indicateStep(index) {
    stepItems.forEach((item, position) => {
        item.classList.toggle('complete', position < index);
        if (position === index) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
    });
}

function beginHeadTurn() {
    const frames = [];
    let samples = [];
    let centerYaw = 0;
    let index = 0;

    steps.hidden = false;
    indicateStep(index);
    setStatus(HEAD_TURN_STEPS[index].instruction);
    cancelSamples = sampleVideo(video, 120, () => {
        const step = HEAD_TURN_STEPS[index];
        try {
            const { frame, detection } = readFrame();
            const yaw = frame ? previewFacePose(detection) : null;
            if (!headTurnMatches(step.angle, yaw, centerYaw)) {
                samples = [];
                setStatus(yaw === null ? 'Keep one face centered and upright in the oval.' : step.instruction);
                return;
            }
            const previous = samples.at(-1);
            if (previous && (frame.timestampMs - previous.timestampMs > 700 || Math.abs(yaw - previous.yaw) > .16)) {
                samples = [];
            }
            samples.push({ ...frame, angle: step.angle, yaw, jpeg: jpegDataURL() });
            setStatus('Hold still…');
            if (samples.length < HEAD_TURN_SAMPLES || frame.timestampMs - samples[0].timestampMs < HEAD_TURN_HOLD_MS) return;

            const selected = spreadHeadTurnSamples(samples);
            frames.push(...selected);
            if (step.angle === 'center') centerYaw = selected[1].yaw;
            samples = [];
            index += 1;
            indicateStep(index);
            if (index === HEAD_TURN_STEPS.length) {
                showCapture('guided', frames);
                stopCamera();
                setStatus('Head turn captured. Save the JPEG and face data below.');
            } else {
                setStatus(HEAD_TURN_STEPS[index].instruction);
            }
        } catch (error) {
            stopCamera();
            setStatus(error.message);
        }
    });
    updateControls();
}

start.addEventListener('click', async () => {
    starting = true;
    updateControls();
    steps.hidden = true;
    setStatus('Starting camera and loading face tracking…');
    try {
        await openCamera(video, () => {
            stopCamera();
            setStatus('Camera disconnected.');
        });
        landmarker ??= await loadLandmarker();
        if (video.srcObject) setStatus('Center your face, then take a photo or start a guided head turn.');
    } catch (error) {
        stopCamera();
        setStatus(cameraError(error));
    } finally {
        starting = false;
        updateControls();
    }
});

single.addEventListener('click', () => {
    try {
        const { frame, detection } = readFrame();
        if (detection.faceLandmarks.length !== 1) throw new Error('Center one face in the frame and try again.');
        if (!frame) throw new Error('Face geometry is incomplete. Try again.');
        showCapture('single', [{ ...frame, angle: 'center', jpeg: jpegDataURL() }]);
        stopCamera();
        setStatus('Photo captured. Save the JPEG and face data below.');
    } catch (error) {
        setStatus(error.message);
    }
});

guided.addEventListener('click', beginHeadTurn);
stop.addEventListener('click', () => {
    steps.hidden = true;
    stopCamera();
    setStatus('Camera stopped.');
});
document.querySelector('#discard').addEventListener('click', () => {
    discardCapture();
    setStatus('Capture discarded.');
});
window.addEventListener('pagehide', stopCamera);
