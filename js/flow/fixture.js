// Exact, deterministic 30 Hz grayscale frames. Evaluate transforms directly
// at every timestamp, without a codec, interpolation in time or video playback.
export const cadence = 30;
const width = 160, height = 100;
const noise = new Uint8Array(256*256);
let seed = 417;
for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    noise[i] = 40 + (seed >>> 24) * .67;
}
function texture(x,y) {
    const i = Math.floor(x), j = Math.floor(y), u = x-i, v = y-j;
    const n = (a,b) => noise[(a & 255) + (b & 255)*256];
    return (1-v)*((1-u)*n(i,j)+u*n(i+1,j)) + v*((1-u)*n(i,j+1)+u*n(i+1,j+1));
}
function inverse(x,y,{ dx=0, dy=0, angle=0, scale=1 }) {
    const c = Math.cos(angle)/scale, s = Math.sin(angle)/scale;
    return [c*(x-dx)+s*(y-dy), c*(y-dy)-s*(x-dx)];
}

export function fixture(index, { camera={}, subject={}, split=false, light=0, flat=false,
    distractor=0, generation=-1 } = {}) {
    const pixels = new Uint8ClampedArray(width*height);
    const data = new Uint8Array(pixels.length);
    const mediaTime = index/cadence;
    const meta = { t: mediaTime*1000, mediaTime, presentedFrames: index+1, generation, width, height };
    for (let i = 0; i < pixels.length; i++) {
        const [x,y] = inverse(i%width - width/2, Math.floor(i/width) - height/2, camera);
        const inside = (x/42)**2 + (y/33)**2 < 1;
        data[i] = inside ? 255 : 0;
        const [a,b] = inside ? inverse(x,y,split && x < 0 ? { ...subject, dy: -subject.dy } : subject)
            : [x - (x < -43 && y > 0 ? distractor : 0),y];
        pixels[i] = (flat ? 120 : texture(a + (inside ? 120 : 0),b)) + light;
    }
    return { ...meta, pixels, mask: { ...meta, data } };
}

export function rehearsal(index, mode) {
    const s = index/cadence;
    const motion = mode === 'Cycle' ? ['Twist','Bloom','Counterflow','Sweep'][Math.floor(s/4)%4] : mode;
    const wave = Math.sin(Math.PI*s);
    const subject = {
        angle: motion === 'Twist' ? .94*wave : 0,
        scale: motion === 'Bloom' ? Math.exp(.77*wave) : 1,
        dy: motion === 'Counterflow' ? 35*wave : 0,
        dx: motion === 'Sweep' ? 35*wave : 0,
    };
    const f = fixture(index, { subject, split: motion === 'Counterflow' });
    // An anchor at the rotation centre stays still while surface texture turns.
    f.pose = { x: .5 + subject.dx/width, y: .5 };
    f.motion = motion;
    return f;
}
