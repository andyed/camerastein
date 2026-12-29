// A decoder can restart at mediaTime zero. Never use time alone as identity.
let current = null;
let generation = 0;
export function cameraSource() {
    const video = window.SharedCameraManager?.videoElement;
    const stream = video?.srcObject;
    const track = stream?.getVideoTracks()[0];
    if (!video?.videoWidth || !video.videoHeight || video.readyState < 2 ||
        !track || track.readyState !== 'live' || track.muted || video.paused) {
        current = null;
    } else if (current?.video !== video || current.stream !== stream || current.track !== track ||
        current.width !== video.videoWidth || current.height !== video.videoHeight) {
        current = { video, stream, track, generation: ++generation,
            width: video.videoWidth, height: video.videoHeight };
    }
    return current;
}
