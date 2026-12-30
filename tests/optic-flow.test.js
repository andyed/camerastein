import { test } from 'node:test';
import assert from 'node:assert/strict';
import { impulse } from '../js/flow/vortex.js';
import { fixture, cadence, rehearsal } from '../js/flow/fixture.js';
import { estimator, mirror } from '../js/flow/estimate.js';

function pair(options, index=1) {
    const measure = estimator();
    assert.equal(measure(fixture(0)).reason,'priming');
    return measure(fixture(index,options));
}
function close(actual,expected,tolerance=.02) {
    assert.ok(Math.abs(actual-expected) < tolerance, actual+' vs '+expected);
}
function quiet(f) {
    close(f.energy,0,.04);
    close(f.vx,0);
    close(f.vy,0);
    close(f.curl,0,.22);
    close(f.expansion,0,.13);
}

test('signed two-axis velocity uses source time, mirror changes handedness', () => {
    for (const k of [-1,1]) {
        const f = pair({ subject: {dx: 3*k,dy: -2*k} },2);
        assert.ok(f.valid);
        close(f.vx,3*k*cadence/160/2);
        close(f.vy,-2*k*cadence/100/2);
        close(mirror(f).vx,-f.vx);
        close(mirror(f).vy,f.vy);
        close(mirror(f).field[0].x,1-f.field[0].x);
    }
});
test('signed curl and expansion are image-plane rates', () => {
    for (const k of [-1,1]) {
        const spin = pair({subject:{angle:k*.09}});
        close(spin.curl,2*k*.09*cadence,.55);
        close(mirror(spin).curl,-spin.curl);
        close(pair({subject:{scale:1+k*.08}}).expansion,k*.08*cadence,.45);
    }
});
test('opposing sweeps survive cancellation', () => {
    const f = pair({split:true,subject:{dy:3}});
    close(f.vy,0,.15);
    assert.ok(f.energy > .75);
    for (const k of [-1,1]) {
        const side = f.field.filter(p => k*(p.x-.5)>.05);
        assert.ok(side.length>8 && side.every(p => k*p.vy>.8));
    }
});
test('stationary person with camera shake, roll, zoom or background distractor', () => {
    for (const camera of [{},{dx:3,dy:-2},{angle:.055},{scale:1.05}]) {
        const f = pair({camera});
        assert.ok(f.valid, f.reason);
        quiet(f);
    }
    quiet(pair({distractor:4}));
    close(pair({camera:{dx:3},subject:{dx:-2}}).vx,-2*cadence/160);
});
test('exposure, low texture, ambiguous background and missing masks fail closed', () => {
    assert.equal(pair({light:40}).reason,'exposure step');
    assert.equal(pair({flat:true}).reason,'low texture');
    for (const change of [m=>m.data.fill(255),m=>m.data.fill(0),m=>m.generation++,
        m=>m.t-=250,m=>m.mediaTime-=.3]) {
        const measure = estimator(), f = fixture(1);
        measure(fixture(0));
        change(f.mask);
        const r = measure(f);
        assert.equal(r.valid,false);
        quiet(r);
    }
});
test('loss, restart and skipped or repeated timestamps never bridge motion', () => {
    const measure = estimator();
    measure(fixture(0));
    assert.equal(measure({...fixture(1),mask:null}).valid,false);
    assert.equal(measure(fixture(2)).reason,'priming');
    assert.equal(measure(fixture(2)).reason,'discontinuity');
    assert.equal(measure(fixture(15)).reason,'discontinuity');
    assert.equal(measure(fixture(16,{generation:2})).reason,'priming');
});

test('native 30 Hz pixels drive signed mirrored impulses with a shared pose sample', () => {
    for (const mode of ['Twist','Bloom','Sweep','Counterflow']) {
        const measure = estimator();
        let previous, attempted = 0, correct = 0;
        for (let i=0; i<=2*cadence; i++) {
            const f = rehearsal(i,mode);
            const result = { ...mirror(measure(f)), mediaTime:f.mediaTime,
                generation:f.generation, presentedFrames:f.presentedFrames,
                pose:{ x:1-f.pose.x, y:f.pose.y } };
            const packet = impulse(result,previous);
            previous = result;
            assert.equal(packet.seed,417);
            assert.equal(packet.local.length,24);
            if (mode !== 'Sweep') assert.deepEqual(packet.pose,{x:0,y:0});
            const slope = Math.cos(Math.PI*(i-.5)/cadence);
            if (!i || Math.abs(slope)<.25) continue; // exclude turns near rest
            attempted++;
            if (!result.valid) continue;
            const expected = Math.sign(slope)*(mode==='Bloom'?1:-1);
            const value = mode==='Bloom' ? packet.bloom : mode==='Sweep' ? result.vx : packet.twist;
            assert.equal(Math.sign(value),expected,mode+' frame '+i);
            if (mode==='Counterflow') {
                assert.ok(packet.local.some(([,y])=>y<-.08));
                assert.ok(packet.local.some(([,y])=>y>.08));
            }
            correct++;
        }
        assert.ok(correct/attempted>.95, mode+' '+correct+'/'+attempted);
    }
});

test('missing support yields no applied residuals or captured pixels', () => {
    const f = pair({flat:true});
    const packet = impulse({...f,mediaTime:0});
    assert.equal(packet.twist,0);
    assert.equal(packet.bloom,0);
    assert.equal(packet.energy,0);
    assert.ok(packet.local.flat().every(z=>z===0));
    assert.ok(!('pixels' in packet || 'mask' in packet || 'field' in packet));
});

function fullFrame(index, options, plainWall=false) {
    const f = fixture(index,options);
    if (plainWall) {
        for (let i=0; i<f.pixels.length; i++)
            if (!f.mask.data[i]) f.pixels[i] = 120;
    }
    return {...f,mask:null,wholeFrame:true};
}

function fullPair(options,plainWall) {
    const measure = estimator();
    assert.equal(measure(fullFrame(0,{},plainWall)).reason,'priming');
    return measure(fullFrame(1,options,plainWall));
}

test('camera only measures a moving object without a mask or landmarks', () => {
    for (const k of [-1,1]) {
        close(fullPair({subject:{dx:3*k}}).vx,3*k*cadence/160);
        close(fullPair({subject:{angle:k*.09}}).curl,2*k*.09*cadence,.55);
        close(fullPair({subject:{scale:1+k*.08}}).expansion,k*.08*cadence,.45);
    }
    const both = fullPair({split:true,subject:{dy:3}});
    assert.ok(both.energy>.75);
    close(both.vy,0,.15);
    const plain = fullPair({subject:{dx:3}},true);
    assert.equal(plain.reason,'uncorrected');
    assert.ok(plain.confidence>0 && plain.confidence<=.5);
    close(plain.vx,3*cadence/160);
});

test('camera only rejects coherent camera motion and exposure changes', () => {
    for (const camera of [{},{dx:3,dy:-2},{angle:.055},{angle:-.055},{scale:.95},{scale:1.05}])
        quiet(fullPair({camera}));
    assert.equal(fullPair({light:40}).reason,'exposure step');
    assert.equal(fullPair({flat:true}).reason,'low texture');
});

test('only an explicit mode change bypasses masks and resets pixel history', () => {
    const measure = estimator();
    measure(fixture(0));
    assert.equal(measure(fullFrame(1)).reason,'priming');
    assert.equal(measure(fixture(2)).reason,'priming');
    assert.equal(measure({...fixture(3),mask:null}).reason,'mask unavailable');
});
