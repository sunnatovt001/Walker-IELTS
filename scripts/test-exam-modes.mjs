import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { gradeAnswers } from '../reading.js';
import { listeningSections } from '../public/listening-exam.js';

const listeningPrompt = 'Part 1\nQuestions 1–2\n1. What colour?\n2. Which season?\nPart 2\nQuestions 3–4\n3. Which animal?\n4. Which fruit?';
const cd = [
  {title:'First passage', passage:'Birds migrate each winter.', groups:[
    {text:'Questions 1–2\nBirds migrate in [1] ____.\nThey go to [2] ____.',numbers:[1,2],choices:[],unordered:false}
  ]},
  {title:'Second passage',passage:'Trees grow through spring and summer.',groups:[
    {text:'Questions 3–4\nTrees grow in [3] ____ and [4] ____.',numbers:[3,4],choices:[],unordered:false}
  ]}
];

function audioFixture() {
  const clip = Buffer.alloc(16044);
  clip.write('RIFF'); clip.writeUInt32LE(16036,4);
  clip.write('WAVEfmt ',8); clip.writeUInt32LE(16,16);
  clip.writeUInt16LE(1,20); clip.writeUInt16LE(1,22);
  clip.writeUInt32LE(8000,24); clip.writeUInt32LE(16000,28);
  clip.writeUInt16LE(2,32); clip.writeUInt16LE(16,34);
  clip.write('data',36); clip.writeUInt32LE(16000,40);
  return {name:'fixture.wav',type:'audio/wav',data:clip.toString('base64')};
}

test('Spaced slashes accept either spelling without splitting a fraction or changing stored grades', () => {
  const normalize = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const keys = ['8 / eight', '1/2', '1000 | a thousand'];
  assert.deepEqual(gradeAnswers(['8','1/2','1,000'],keys,null,normalize),[true,true,true]);
  assert.deepEqual(gradeAnswers(['eight','1','a thousand'],keys,null,normalize),[true,false,true]);
  assert.deepEqual(gradeAnswers(['8','1/2','1,000'],keys,null,normalize,2),[false,true,true]);
});

test('Listening part boundaries come from headings, with the standard 40-question fallback', () => {
  assert.deepEqual(listeningSections({kind:'Listening',questions:4,prompt:listeningPrompt}).map(p=>[p.start,p.end]), [[0,2],[2,4]]);
  assert.deepEqual(listeningSections({kind:'Listening',questions:40,prompt:'No reliable headings'}).map(p=>[p.start,p.end]),
    [[0,10],[10,20],[20,30],[30,40]]);
});

test('practice scores are private and independently scoped; both mocks are full and non-pausable', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'walker-exam-modes-'));
  Object.assign(process.env, { VERCEL:'0', WALKER_DEMO:'1', WALKER_SECURE_COOKIE:'0', WALKER_DATA:directory,
    WALKER_ADMIN_USERNAME:'exam-qa', WALKER_ADMIN_PASSWORD:'LocalDemoExam42' });
  const { handler } = await import('../server.js');
  const server = createServer(handler).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const call = (path, data, cookie = '') => fetch(base + path, {method:data===undefined?'GET':'POST',
    headers:{'Content-Type':'application/json',Cookie:cookie}, ...(data===undefined?{}:{body:JSON.stringify(data)})});
  const session = async (path, data) => {
    const reply = await call(path,data);
    assert.equal(reply.status,200);
    return reply.headers.getSetCookie()[0].split(';')[0];
  };
  try {
    const admin = await session('admin/login',{username:'exam-qa',password:'LocalDemoExam42'});
    const student = await session('login',{email:'student@walker.test',password:'WalkerDemo2026'});
    for (const [kind, material, answers, range, duration] of [
      ['Reading',{cd},['winter','south','spring','summer'],[2,4],60],
      ['Listening',{audio:audioFixture(),htmlPrompt:listeningPrompt,htmlQuestionCount:4},['blue','winter','dog','pear'],[2,4],32]
    ]) {
      const created = await call('admin/assignments',{kind,title:kind+' modes QA',level:'Academic',keys:(kind === 'Listening' ? ['blue / azure', 'winter', 'dog / hound', 'pear | pears'].join('\n\n') : answers.join('\n')),...material},admin);
      assert.equal(created.status,201,await created.clone().text());
      const {id} = await created.json();
      const path = 'assignments/' + id;
      if (kind === 'Listening') {
        const audio = (range, cookie = student) => fetch(base + path + '/audio', { headers: { Cookie: cookie, Range: range } });
        const result = await audio('bytes=10-19');
        assert.equal(result.status, 206);
        assert.equal(result.headers.get('content-range'),'bytes 10-19/16044');
        assert.equal((await result.arrayBuffer()).byteLength,10);
        assert.equal((await audio('bytes=17000-')).status,416);
        assert.equal((await audio('bytes=10-19','')).status,401);
      }
      const [start,end]=range;
      const practice = {start,end,answers:['','',kind==='Listening'?'hound':answers[2],kind==='Listening'?'pears':answers[3]]};
      assert.equal((await call(path+'/submit',{answers},student)).status,409);
      const part = await call(path+'/practice-score',practice,student);
      assert.equal(part.status,200,await part.clone().text());
      assert.deepEqual(await part.json(),{raw:2,total:2});
      assert.equal((await call(path+'/practice-score',{start:1,end:3,answers},student)).status,400);
      assert.deepEqual(await (await call(path+'/timer',{action:'status'},student)).json(),{attempt:null});
      const mock = await call(path+'/timer',{action:'start',mode:'mock'},student);
      assert.equal(mock.status,200,await mock.clone().text());
      const current=await mock.json();
      assert.equal(current.mode,'mock');
      assert.equal(current.paused,false);
      assert.equal(current.duration,duration*60_000);
      assert.equal(current.answers.length,4);
      assert.ok(current.remaining>0 && current.remaining<=current.duration);
      assert.equal((await call(path+'/timer',{action:'pause',answers},student)).status,409);
      assert.equal((await call(path+'/practice-score',practice,student)).status,409);
      assert.equal((await call(path+'/timer',{action:'save',answers},student)).status,200);
      const resumed=await (await call(path+'/timer',{action:'status'},student)).json();
      assert.deepEqual(resumed.attempt.answers,answers);
      const submitted=await call(path+'/submit',{answers},student);
      assert.equal(submitted.status,201,await submitted.clone().text());
      assert.equal((await submitted.json()).raw,4);
    }
  } finally {
    await new Promise(resolve=>server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  }
});
