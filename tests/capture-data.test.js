import assert from 'node:assert/strict';
import test from 'node:test';
import { bodyFrame, takeSummary } from '../js/arm-capture-data.js';
import { faceFrame, headTurnMatches, previewFacePose, spreadHeadTurnSamples } from '../js/face-capture-data.js';

function face(noseX = .5) {
    const landmarks = Array.from({ length: 478 }, () => ({ x: .5, y: .5, z: 0 }));
    landmarks[1].x = noseX;
    landmarks[234].x = .35;
    landmarks[454].x = .65;
    landmarks[10].y = .25;
    landmarks[152].y = .75;
    return {
        faceLandmarks: [landmarks],
        facialTransformationMatrixes: [{ rows: 4, columns: 4, data: Float32Array.from({ length: 16 }, (_, index) => index) }],
    };
}

test('face captures preserve 478 points and a numeric 4×4 matrix', () => {
    const detection = face();
    const frame = faceFrame(detection, 123, { width: 1280, height: 960 });
    assert.equal(frame.landmarks.length, 478);
    assert.deepEqual(frame.landmarks[1], [.5, .5, 0]);
    assert.deepEqual(frame.poseMatrix.data, Array.from({ length: 16 }, (_, index) => index));
    assert.equal(frame.timestampMs, 123);

    detection.faceLandmarks[0][1].x = NaN;
    assert.equal(faceFrame(detection, 123, {}), null);
    detection.faceLandmarks.push(face().faceLandmarks[0]);
    assert.equal(faceFrame(detection, 123, {}), null);
    assert.equal(faceFrame({ ...face(), facialTransformationMatrixes: [] }, 123, {}), null);
});

test('guided angle matching follows the mirrored preview and the center baseline', () => {
    const center = previewFacePose(face(.49));
    const left = previewFacePose(face(.55));
    const right = previewFacePose(face(.43));
    assert.ok(headTurnMatches('center', center, 0));
    assert.ok(headTurnMatches('left', left, center));
    assert.ok(headTurnMatches('right', right, center));
    assert.equal(headTurnMatches('left', right, center), false);
    assert.equal(headTurnMatches('right', null, center), false);
    assert.deepEqual(spreadHeadTurnSamples([0, 1, 2, 3, 4]), [0, 2, 4]);
});

test('arm takes preserve misses and flag both occlusion and going out of frame', () => {
    const points = Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: .9 }));
    const result = { landmarks: [points], worldLandmarks: [points] };
    const visible = bodyFrame(result, 0);
    assert.equal(visible.bothArmsVisible, true);
    assert.equal(visible.worldLandmarks.length, 33);
    points[15].visibility = .49;
    const occluded = bodyFrame(result, 60);
    points[15].visibility = .9;
    points[15].x = 1.01;
    const outside = bodyFrame(result, 120);
    const missing = bodyFrame({}, 180);
    assert.equal(occluded.bothArmsVisible, false);
    assert.equal(outside.bothArmsVisible, false);
    assert.equal(missing.landmarks, null);
    assert.deepEqual(takeSummary([visible, occluded, outside, missing]), {
        frameCount: 4, detectedFrames: 3, bothArmsVisibleFrames: 1,
    });
});
