export const ARM_POINTS = [11, 12, 13, 14, 15, 16];
export const ARM_EDGES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];
export const VISIBILITY_THRESHOLD = .5;

function pointsOf(landmarks) {
    if (landmarks?.length !== 33) return null;
    return landmarks.map(({ x, y, z, visibility }) => [x, y, z, visibility]);
}

export function bodyFrame(result, timestampMs) {
    const landmarks = pointsOf(result.landmarks?.[0]);
    const worldLandmarks = pointsOf(result.worldLandmarks?.[0]);
    return {
        timestampMs,
        landmarks,
        worldLandmarks,
        bothArmsVisible: ARM_POINTS.every(index => landmarks?.[index][3] >= VISIBILITY_THRESHOLD
            && landmarks[index][0] >= 0 && landmarks[index][0] <= 1
            && landmarks[index][1] >= 0 && landmarks[index][1] <= 1),
    };
}

export function takeSummary(frames) {
    return {
        frameCount: frames.length,
        detectedFrames: frames.filter(frame => frame.landmarks).length,
        bothArmsVisibleFrames: frames.filter(frame => frame.bothArmsVisible).length,
    };
}
