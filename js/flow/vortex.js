// The entire expressive input is a small replayable packet. No pixels,
// masks, landmark arrays or inference needed to render it again.
const cap = (v,m=1) => Math.min(m, Math.max(-m,v));
export const seed = 417;

export function impulse(frame, previous) {
    const p = frame.pose, q = previous?.pose;
    const dt = frame.mediaTime - previous?.mediaTime;
    const continuous = previous?.generation === frame.generation && dt > 0 && dt <= .18;
    const speed = continuous && p && q && p.key===q.key ? 1/dt : 0;
    const pose = { x: speed ? cap((p.x-q.x)*speed) : 0, y: speed ? cap((p.y-q.y)*speed) : 0 };
    const gain = frame.valid ? Math.min(1,frame.confidence*2.5) : 0;
    // Six by four local forces preserve opposing motion even when the mean vanishes.
    const cells = Array.from({length:24},()=>[0,0,0]);
    for (const v of frame.field) {
        const c = cells[Math.floor(v.x*6)+6*Math.floor(v.y*4)];
        c[0] += v.confidence*v.vx;
        c[1] += v.confidence*v.vy;
        c[2] += v.confidence;
    }
    const local = cells.map(([x,y,w]) => [gain*cap(x/Math.max(w,.45)),gain*cap(y/Math.max(w,.45))]);
    return { seed, time:frame.mediaTime, generation:frame.generation, id:frame.presentedFrames,
        dt: continuous ? dt : 1/30, pose, local,
        twist: gain*cap(frame.curl/5), bloom: gain*cap(frame.expansion/2),
        energy: gain*cap(frame.energy*1.6) };
}

const tau = 2*Math.PI;
const ink = ['#57ffdf','#6bd9ff','#8390ff','#c995ff','#f9d8ff','#f5ffff','#ff9259','#ff5f92'];
export function vortex(canvas, assisted) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    let particles;
    function reset() {
        ctx.clearRect(0,0,w,h);
        let state = seed;
        const random = () => ((state = (Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
        particles = Array.from({length:1700}, (_,i) => {
            const arm = i%6;
            const t = random();
            const radius = .078 + .32*t + (random()-.5)**3*.24;
            const angle = arm*tau/6 - t*4.3 + (random()-.5)**3*3.8;
            return { angle, radius, arm, age: random(), r:radius, phase:random()*tau,
                hue: i%17 === 0 ? 5 : (arm + (random()<.28 ? 1 : 0))%5, u:0,v:0 };
        });
    }
    reset();

    function step(packet) {
        const { dt, pose } = packet;
        const twist = assisted ? packet.twist : 0, bloom = assisted ? packet.bloom : 0;
        const energy = assisted ? packet.energy : 0;
        const paths = ink.map(()=>new Path2D());
        // Fade in media time. History does not depend on the monitor refresh rate.
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0,0,0,'+(1-Math.exp(-dt*5.6))+')';
        ctx.fillRect(0,0,w,h);
        ctx.globalCompositeOperation = 'lighter';
        for (const p of particles) {
            const oldX = p.x, oldY = p.y;
            const ix = Math.floor(6*(oldX??.5)), iy = Math.floor(4*(oldY??.5));
            const force = assisted && ix>=0 && ix<6 && iy>=0 && iy<4 ? packet.local[ix+6*iy] : null;
            const spin = 1.47 + .15*Math.cos(p.age*1.6)/p.radius + 5.5*twist + pose.x*2;
            p.angle += dt*spin;
            p.age += dt;
            p.r += dt*((p.radius-p.r)*4 + (bloom*1.06+energy*.19)*p.radius);
            const fade = Math.exp(-dt*3.2);
            p.u = fade*p.u + dt*(pose.x*.92 + (force?.[0]||0)*1.44);
            p.v = fade*p.v + dt*(pose.y*.92 + (force?.[1]||0)*1.3);
            const a = p.angle, ripple = Math.sin(3*a+p.age*2+p.arm)*.015;
            const r = p.r + ripple + .011*Math.cos(p.phase+p.age*3);
            p.x = .5 + (h/w)*(r*Math.cos(a) + p.u);
            p.y = .5 + (r*Math.sin(a)*.91 + .051*Math.sin(a*2+p.age) + p.v);
            if (oldX == null) continue;
            const path = paths[energy>.15 && p.phase < energy*3.6 ? (twist+bloom<0 ? 7 : 6) : p.hue];
            path.moveTo(oldX*w,oldY*h);
            path.lineTo(p.x*w,p.y*h);
        }
        paths.forEach((path,i) => {
            ctx.lineWidth = i===5 ? 2.1 : 1.25;
            ctx.globalAlpha = i<5 ? .56 : .82;
            ctx.strokeStyle = ink[i];
            ctx.stroke(path);
        });
        ctx.globalAlpha = 1;
    }
    return { reset, step };
}

export function drawField(canvas, f) {
    const c = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    c.clearRect(0,0,w,h);
    if (!f?.valid) return;
    c.lineWidth = 2;
    for (const v of f.field) {
        const x = w*v.x, y = h*v.y;
        const angle = Math.atan2(v.vy*h,v.vx*w);
        const length = Math.min(35,Math.hypot(v.vx*w,v.vy*h)*.065);
        c.strokeStyle = Math.cos(angle) > 0 ? '#9cfff1' : '#ffd0ad';
        c.globalAlpha = .45 + .55*v.confidence;
        c.save();
        c.translate(x,y);
        c.rotate(angle);
        c.beginPath();
        c.moveTo(0,0);
        c.lineTo(Math.max(2,length),0);
        if (length > 5) {
            c.moveTo(length-5,-4); c.lineTo(length,0); c.lineTo(length-5,4);
        }
        c.stroke();
        c.restore();
    }
}
