// Sparse backward patch search. Coordinates here are raw camera pixels, y down.
// No landmark velocity enters this estimator. The previous frame lives in the worker.
export const maskTTL = 200;
export const frameTTL = 180;
const radius = 7;
const clamp = (x, max = 1) => Math.max(-max, Math.min(max, x));

export function neutral(reason) {
    return { valid: false, reason, confidence: 0, vx: 0, vy: 0, energy: 0,
        expansion: 0, curl: 0, field: [], camera: null };
}

export function usableMask(m, f) {
    return m && m.generation === f.generation && m.data?.length === m.width * m.height &&
        m.width > 0 && m.height > 0 && m.t <= f.t && f.t - m.t <= maskTTL &&
        m.mediaTime <= f.mediaTime + .035 && f.mediaTime - m.mediaTime <= maskTTL / 1000;
}

// Suppress DC offsets before matching. Each patch spans nine pixels.
function prepare(f) {
    const { width: w, pixels: p } = f;
    const high = new Int16Array(p.length);
    let sum = 0;
    for (let i = 2 * w + 2; i < p.length - 2 * w - 2; i++) {
        sum += p[i];
        high[i] = 4 * p[i] - p[i-2] - p[i+2] - p[i-2*w] - p[i+2*w];
    }
    return { ...f, high, mean: sum / (p.length - 4*w - 4) };
}

function match(a, b, i, w) {
    let texture = 0;
    for (let y = -4; y <= 4; y += 2)
        for (let j = i + y*w - 4; j <= i + y*w + 4; j += 2) texture += Math.abs(a[j]);
    if (texture < 450) return null;
    const cost = (offset) => {
        let e = 0;
        for (let y = -4; y <= 4; y += 2) {
            const end = i + y*w + 4;
            for (let j = end - 8; j <= end; j += 2) e += Math.abs(a[j] - b[j - offset]);
        }
        return e;
    };
    let best = Infinity, second = Infinity, dx = 0, dy = 0;
    for (let y = -radius; y <= radius; y++) {
        for (let x = -radius; x <= radius; x++) {
            const e = cost(y*w + x);
            if (e < best) {
                second = best;
                best = e;
                dx = x;
                dy = y;
            } else if (e < second) second = e;
        }
    }
    // A perfect but repeated texture has no unique displacement.
    if (!second || best > texture * .96 || best > second * .98) return null;
    const offset = dy*w + dx;
    function refine(d) {
        const l = cost(offset - d), r = cost(offset + d);
        return clamp((l - r) / (2 * (l + r - 2 * best)), .5);
    }
    return { dx: dx + refine(1), dy: dy + refine(w),
        weight: (1 - best / texture) * Math.min(1, 4 * (1 - best / second)) };
}

// Least squares similarity velocity about the weighted centroid. In pixel
// coordinates the real and imaginary parts are dilation and clockwise spin.
function fit(points) {
    let n = 0, x = 0, y = 0, dx = 0, dy = 0;
    for (const p of points) {
        const k = p.weight;
        n += k;
        x += k*p.x; y += k*p.y;
        dx += k*p.dx; dy += k*p.dy;
    }
    x /= n; y /= n; dx /= n; dy /= n;
    let dot = 0, cross = 0, norm = 0;
    for (const p of points) {
        const u = p.x - x, v = p.y - y;
        dot += p.weight * (u*p.dx + v*p.dy);
        cross += p.weight * (u*p.dy - v*p.dx);
        norm += p.weight * (u*u + v*v);
    }
    return { x, y, dx, dy, expansion: dot / norm || 0, spin: cross / norm || 0 };
}

function residual(p, m) {
    const x = p.x - m.x, y = p.y - m.y;
    return { dx: p.dx - m.dx - x*m.expansion + y*m.spin,
        dy: p.dy - m.dy - y*m.expansion - x*m.spin };
}

// Deterministic consensus, requiring independent support across the frame.
// Reject a small moving patch even if it is the only textured background.
function cameraFit(bg, w, h, slots) {
    if (bg.length < Math.max(12, slots * .24)) return null;
    let best = [];
    for (let i = 0; i < 48; i++) {
        const a = bg[(i*37 + 3) % bg.length], b = bg[(i*11 + bg.length - 1) % bg.length];
        if (Math.hypot(a.x-b.x, a.y-b.y) < Math.min(w,h)*.35) continue;
        const m = fit([a,b]);
        const votes = bg.filter(p => {
            const r = residual(p,m);
            return r.dx*r.dx + r.dy*r.dy < .65;
        });
        if (votes.length > best.length) best = votes;
    }
    const quadrants = new Set(best.map(p => (p.x < w/2 ? 1 : 0) + (p.y < h/2 ? 2 : 0)));
    if (best.length < Math.max(10, .62*bg.length) || quadrants.size < 3) return null;
    return { ...fit(best), support: best.length/bg.length };
}

function estimate(a,b,dt) {
    const { width: w, height: h, mask } = a;
    const wholeFrame = a.wholeFrame === true;
    if (Math.abs(a.mean - b.mean) > 18) return neutral('exposure step');
    const candidates = [], bg = [];
    let background = 0, foreground = 0;
    const sample = (m,x,y) => m.data[Math.floor(y*m.height/h)*m.width + Math.floor(x*m.width/w)];
    for (let y = 14; y < h-14; y += 6) {
        for (let x = 14; x < w-14; x += 6) {
            // In explicit camera-only mode, edge patches vote on camera
            // motion and also remain eligible to drive the field.
            if (wholeFrame) {
                const edge = x < w*.23 || x > w*.77 || y < h*.23 || y > h*.77;
                if (edge) background++;
                const p = match(a.high,b.high,y*w+x,w);
                if (p) {
                    const point = { ...p, x, y };
                    candidates.push(point);
                    if (edge) bg.push(point);
                }
                continue;
            }
            const level = sample(mask,x,y);
            const inside = level >= 160;
            if (inside) foreground++;
            else if (level < 40 && sample(b.mask,x,y) < 40) background++;
            else continue;
            const p = match(a.high,b.high,y*w+x,w);
            if (!p) continue;
            if (inside && sample(b.mask, x-p.dx, y-p.dy) < 100) continue;
            (inside ? candidates : bg).push({ ...p, x, y });
        }
    }
    if (!wholeFrame && !foreground) return neutral('no person');
    // Reject isolated aliases without averaging over an opposing sweep.
    let fg = candidates.filter(p => candidates.some(q => p !== q &&
        (p.x-q.x)**2 + (p.y-q.y)**2 <= 12**2 &&
        (p.dx-q.dx)**2 + (p.dy-q.dy)**2 < 1.8**2));
    if (fg.length < 5) return neutral('low texture');
    const camera = cameraFit(bg,w,h,background);
    if (!camera && !wholeFrame) return neutral('camera uncertain');
    for (const p of fg) {
        if (camera) Object.assign(p, residual(p,camera));
        if (Math.hypot(p.dx,p.dy) < (wholeFrame && camera ? .55 : .37)) p.dx = p.dy = 0;
    }
    if (wholeFrame) {
        // A small moving patch should not be drowned out by a static room.
        // With no reliable edge consensus, label the uncorrected measurement.
        fg = fg.filter(p => (p.dx || p.dy) && p.weight >= .10);
        if (fg.length < 4) return neutral('still');
        foreground = fg.length;
    }
    let energy = 0, mass = 0;
    for (const p of fg) {
        mass += p.weight;
        energy += p.weight * Math.hypot(p.dx/w,p.dy/h);
    }
    const confidence = Math.min(1, mass / Math.max(10, foreground * .45)) * (camera?.support ?? .5);
    if (confidence < .12) return neutral('weak matches');
    const mean = fit(fg);
    const field = fg.map(p => {
        const near = fg.filter(q => (q.x-p.x)**2 + (q.y-p.y)**2 <= 15**2);
        const local = near.length >= 4 ? fit(near) : null;
        return { x: p.x/w, y: p.y/h, vx: p.dx/w/dt, vy: p.dy/h/dt, confidence: p.weight,
            curl: local ? 2*local.spin/dt : 0, expansion: local ? local.expansion/dt : 0 };
    });
    return { valid: true, reason: camera ? 'corrected' : 'uncorrected', confidence, camera, field,
        vx: mean.dx/w/dt, vy: mean.dy/h/dt, energy: energy/mass/dt,
        expansion: mean.expansion/dt, curl: 2*mean.spin/dt };
}

export function estimator() {
    let previous;
    return frame => {
        const last = previous;
        previous = null;
        if (frame.wholeFrame !== true && !usableMask(frame.mask,frame)) return neutral('mask unavailable');
        const current = prepare(frame);
        previous = current;
        if (!last || (frame.wholeFrame === true) !== (last.wholeFrame === true) || frame.generation !== last.generation || frame.width !== last.width ||
            frame.height !== last.height) return neutral('priming');
        const dt = frame.mediaTime - last.mediaTime;
        if (!(dt > 0 && dt <= frameTTL/1000 && frame.presentedFrames > last.presentedFrames &&
            frame.t >= last.t && frame.t - last.t <= frameTTL)) return neutral('discontinuity');
        return estimate(current,last,dt);
    };
}

// Mirror once at the UI boundary, never in the physical estimator.
export function mirror(f) {
    const flip = p => ({ ...p, vx: -p.vx, curl: -p.curl });
    return { ...flip(f), field: f.field.map(p => ({ ...flip(p), x: 1-p.x })) };
}
