import { frameFromMediaPipe } from './tasks-vision/face-feature-channel.js';

export const HEAD_TURN_STEPS = [
    { angle: 'center', instruction: 'Look straight at the camera and hold still.' },
    { angle: 'left', instruction: 'Turn toward the left side of the preview and hold.' },
    { angle: 'right', instruction: 'Turn toward the right side of the preview and hold.' },
];

export const HEAD_TURN_SAMPLES = 3;
export const HEAD_TURN_HOLD_MS = 450;

export function faceFrame(detection, timestampMs, imageSize) {
    if (detection.faceLandmarks.length !== 1) return null;
    const landmarks = detection.faceLandmarks[0];
    const pose = detection.facialTransformationMatrixes?.[0];
    if (landmarks.length !== 478 || pose?.rows !== 4 || pose.columns !== 4 || pose.data?.length !== 16) return null;
    const points = landmarks.map(({ x, y, z }) => [x, y, z]);
    const matrix = Array.from(pose.data);
    if (!points.every(point => point.every(Number.isFinite)) || !matrix.every(Number.isFinite)) return null;
    return {
        timestampMs,
        imageSize,
        landmarks: points,
        poseMatrix: { rows: pose.rows, columns: pose.columns, data: matrix },
    };
}

export function previewFacePose(detection) {
    const landmarks = detection.faceLandmarks[0];
    const { yaw, roll, confidence, faceScale, cx, cy } = frameFromMediaPipe(null, { landmarks });
    if (!confidence || faceScale < .12 || cy < .22 || cy > .77 || cx < .22 || cx > .78 || Math.abs(roll) > .36) {
        return null;
    }
    return -yaw;
}

export function headTurnMatches(angle, yaw, centerYaw) {
    if (yaw === null) return false;
    if (angle === 'center') return Math.abs(yaw) <= .19;
    const turn = (yaw - centerYaw) * (angle === 'left' ? -1 : 1);
    return turn >= .25 && turn <= .84;
}

export function spreadHeadTurnSamples(samples) {
    return [samples[0], samples[Math.floor(samples.length / 2)], samples.at(-1)];
}
