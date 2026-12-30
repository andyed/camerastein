import { estimator } from './estimate.js';
import { rehearsal } from './fixture.js';

const measure = estimator();
let ctx;
function downsample({ image, width, height }) {
    try {
        if (ctx?.canvas.width !== width || ctx.canvas.height !== height) {
            ctx = new OffscreenCanvas(width,height).getContext('2d',{ willReadFrequently:true });
        }
        ctx.drawImage(image,0,0,width,height);
        const rgba = ctx.getImageData(0,0,width,height).data;
        const pixels = new Uint8Array(width*height);
        for (let i=0; i<pixels.length; i++)
            pixels[i] = (rgba[4*i]*77 + rgba[4*i+1]*150 + rgba[4*i+2]*29) >> 8;
        return pixels;
    } finally {
        image.close();
    }
}

self.onmessage = ({data}) => {
    const start = performance.now();
    const frame = data.demo ? rehearsal(data.index, data.demo) : data;
    if (!data.demo) {
        frame.pixels = downsample(data);
        delete frame.image;
    }
    const { generation, mediaTime, presentedFrames, pose, motion, width, height } = frame;
    const sampled = performance.now();
    const result = measure(frame);
    const end = performance.now();
    self.postMessage({ ...result, generation, mediaTime, presentedFrames, width, height,
        wholeFrame: data.wholeFrame === true, t: data.t, maskTime:data.mask?.t, pose: pose ?? data.pose, motion,
        cost: end-start, estimateMs:end-sampled,
        captureMs: data.captureMs || 0, presentationTime: data.presentationTime });
};
