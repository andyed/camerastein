import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(readFileSync(new URL('../js/lib/camera-machine.js',import.meta.url),'utf8'),{window});
const start = {type:'SET_DESIRED',desired:{video:true}};

test('a tracker takes over the live camera and turning it off releases video', () => {
    for (const mode of ['head','body','hand']) {
        const machine = window.CameraMachine.create();
        const [acquire] = machine.dispatch(start);
        assert.equal(acquire.target.primary,'video');
        assert.equal(acquire.target.overlay,false);
        machine.dispatch({type:'ACQUIRE_OK',opSeq:acquire.opSeq,achieved:acquire.target});
        const [apply] = machine.dispatch({type:'TOGGLE',mode});
        assert.equal(apply.do,'apply');
        assert.equal(apply.to.primary,mode);
        assert.ok(!machine.state.desired.video);
        machine.dispatch({type:'APPLY_OK',opSeq:apply.opSeq,achieved:apply.to});
        const [stop] = machine.dispatch({type:'TOGGLE',mode});
        assert.equal(stop.do,'stop');
        machine.dispatch({type:'STOP_OK',opSeq:stop.opSeq});
        assert.equal(machine.state.phase,'idle');
        assert.equal(machine.violations.length,0);
    }
});

test('video-only permission denial allows retry and cancellation while acquiring', () => {
    const machine = window.CameraMachine.create();
    const [first] = machine.dispatch(start);
    const [failure] = machine.dispatch({type:'ACQUIRE_FAIL',opSeq:first.opSeq,errClass:'denied'});
    assert.ok(failure.modes.includes('video'));
    assert.ok(!machine.state.desired.video);
    const [retry] = machine.dispatch(start);
    machine.dispatch({type:'SET_DESIRED',desired:{}});
    const effects = machine.dispatch({type:'ACQUIRE_OK',opSeq:retry.opSeq,achieved:retry.target});
    assert.ok(effects.some(e=>e.do==='stop'));
    assert.equal(machine.violations.length,0);
});
