import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initFlow } from '../js/flow/channel.js';
import { cameraSource } from '../js/lib/camera-source.js';
import { initPersonMaskChannel } from '../js/lib/person-mask-channel.js';

function setup(t) {
    const workers = [], handlers = new Map();
    const bus = {
        state:{}, _channels:{},
        subscribe(name,fn) {
            if (!handlers.has(name)) handlers.set(name,new Set());
            handlers.get(name).add(fn);
            return ()=>handlers.get(name).delete(fn);
        },
        emit(name,value) {
            this.state[name] = value;
            handlers.get(name)?.forEach(fn=>fn(value));
        },
    };
    const track = {readyState:'live'};
    const video = {
        videoWidth:640,videoHeight:480,readyState:4,currentTime:1,
        srcObject:{ getVideoTracks:()=>[track] },
        requestVideoFrameCallback(fn) { this.next = fn; return 1; },
        cancelVideoFrameCallback() { this.next = null; },
    };
    globalThis.window = { MotionBus:bus, SharedCameraManager:{videoElement:video} };
    globalThis.document = { hidden:false, addEventListener(){},removeEventListener(){} };
    globalThis.VideoFrame = class {};
    globalThis.Worker = class {
        constructor() { workers.push(this); this.sent = []; }
        postMessage(m) { this.sent.push(m); }
        terminate() { this.dead = true; }
        reply(data) { this.onmessage({data}); }
    };
    t.after(()=>{
        for (const key of ['window','document','Worker','VideoFrame','createImageBitmap']) delete globalThis[key];
    });
    return { bus,video,workers };
}

test('single flight, immediate loss, no late results after final unsubscribe', async t => {
    const {bus,video,workers} = setup(t);
    let sendMask, subscriptions = 0;
    window.PersonMask = {subscribe(fn) {
        subscriptions++;
        sendMask = fn;
        return ()=>subscriptions--;
    }};
    const flow = initFlow();
    const generation = cameraSource().generation;
    const mask = { width:1,height:1,data:[255],generation,mediaTime:1,t:performance.now() };
    assert.equal(workers.length,0);
    const off = flow.subscribe(()=>{});
    const other = flow.subscribe(()=>{});
    t.after(other);
    assert.equal(subscriptions,1);
    off();
    assert.equal(subscriptions,1);
    const frame = i=>video.next(null,{mediaTime:1+i/30,presentedFrames:i,presentationTime:performance.now()});
    sendMask({...mask,generation:generation+1});
    await frame(1);
    assert.equal(workers.length,0);
    sendMask(mask);
    await frame(2);
    await frame(3);
    assert.equal(workers[0].sent.length,1);
    assert.equal(flow.stats().dropped,1);
    sendMask(null);
    workers[0].reply({valid:true});
    assert.equal(bus.state.opticFlow.valid,false);
    assert.ok(workers[0].dead);
    sendMask({...mask,t:performance.now()});
    await frame(4);
    assert.equal(workers[1].sent[0].presentedFrames,4);
    other();
    workers[1].reply({valid:true});
    assert.equal(bus.state.opticFlow,null);
    assert.equal(video.next,null);
    assert.equal(subscriptions,0);
    assert.ok(workers[1].dead);
});

test('mask polls stamp before bitmap creation, publish empty and reject switched streams',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const {video,workers,bus} = setup(t);
    globalThis.createImageBitmap = async () => { video.currentTime += .05; return {}; };
    const channel = initPersonMaskChannel();
    const seen = [];
    const off = channel.subscribe(m=>seen.push(m));
    t.after(off);
    const worker = workers[0];
    worker.reply({type:'ready'});
    const next = async () => { t.mock.timers.tick(101); await Promise.resolve(); };
    const mask = {type:'mask',width:1,height:1,data:[255],ms:1};
    await next();
    worker.reply(mask);
    const first = seen.at(-1);
    assert.equal(first.mediaTime,1);
    assert.equal(first.generation,cameraSource().generation);
    await next();
    worker.reply({type:'mask',empty:true});
    assert.equal(seen.at(-1),null);
    await next();
    video.srcObject = {getVideoTracks:video.srcObject.getVideoTracks};
    worker.reply(mask);
    assert.equal(bus.state.personMask,null);
    assert.notEqual(first.generation,cameraSource().generation);
});

test('camera only skips segmentation and pose, rejects late results on a mode switch', async t => {
    const {bus,video,workers} = setup(t);
    const manager = window.SharedCameraManager;
    manager.permissions = {video:true};
    window.PersonMask = {subscribe(){assert.fail('unexpected mask subscription');}};
    const flow = initFlow();
    const off = flow.subscribe(()=>{});
    t.after(off);
    bus.emit('raw_body',{poseLandmarks:{15:{x:.2,y:.4}}});
    const next = i => video.next(null,{mediaTime:1+i/30,presentedFrames:i,presentationTime:performance.now()});
    await next(1);
    const worker = workers[0];
    const first = worker.sent[0];
    assert.equal(first.wholeFrame,true);
    assert.equal(first.mask,null);
    assert.equal(first.pose,undefined);
    worker.reply({...first,valid:true});
    assert.equal(bus.state.opticFlow.valid,true);
    await next(2);
    manager.permissions = {head:true};
    worker.reply({...worker.sent[1],valid:true});
    assert.equal(bus.state.opticFlow.reason,'stale');
    off();
    assert.equal(video.next,null);
    assert.ok(worker.dead);
});
