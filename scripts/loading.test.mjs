import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {beginLoading} from '../loading.js';

test('overlapping operations share a spinner and keep it until every operation finishes',()=>{
  const window=new Window(),d=window.document;
  try{
    const first=beginLoading('Loading…',d),second=beginLoading('Saving…',d);
    assert.equal(d.querySelectorAll('.loading-notice').length,1);assert.equal(d.querySelectorAll('.loading-notice .loading-spinner').length,1);
    assert.equal(d.querySelector('.loading-message').textContent,'Saving…');assert.equal(d.querySelectorAll('.loading-notice .loading-dot').length,8);assert.equal(d.querySelector('.loading-progress'),null);assert.doesNotMatch(d.querySelector('.loading-notice').textContent,/%/);
    second();second();assert.equal(d.querySelector('.loading-message').textContent,'Loading…');
    first();assert.equal(d.querySelector('.loading-notice'),null);
  }finally{window.happyDOM.abort();}
});

test('dialog loading notices stay inside the active modal and recover after its content is replaced',()=>{
  const window=new Window(),d=window.document;
  try{
    d.body.innerHTML='<dialog open><header>Payment</header></dialog>';
    const first=beginLoading('Saving…',d);assert.ok(d.querySelector('dialog .loading-notice'));
    d.querySelector('dialog').innerHTML='<header>Updated payment</header>';
    const second=beginLoading('Loading…',d);first();assert.ok(d.querySelector('dialog .loading-notice'));second();assert.equal(d.querySelector('.loading-notice'),null);

  }finally{window.happyDOM.abort();}
});

test('staff dashboard shows exactly one centered loader while data is pending',async()=>{
  const window=new Window({url:'http://localhost/internal'}),d=window.document;
  const keys=['document','window','history','location','fetch','FormData'],previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  d.body.innerHTML='<div id="internal-app"></div>';let complete;
  Object.assign(globalThis,{document:d,window,history:window.history,location:window.location,FormData:window.FormData,fetch:async url=>String(url).endsWith('/session')?Response.json({user:{email:'staff@example.com',role:'staff'}}):new Promise(resolve=>{complete=resolve;})});
  try{
    const mounted=import('../internal.js?single-loader='+Math.random());
    for(let i=0;i<100&&!complete;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(d.querySelectorAll('.loading-spinner').length,1);assert.ok(d.querySelector('.loading-notice .loading-spinner'));assert.equal(d.querySelector('#staff-content .loading-spinner'),null);
    complete(Response.json({counts:{shipments:0,pending:0,inTransit:0,delivered:0,exceptions:0},recent:[]}));await mounted;
    assert.equal(d.querySelectorAll('.loading-spinner').length,0);
  }finally{Object.assign(globalThis,previous);window.happyDOM.abort();}
});

for(const status of [200,503])test(`staff request shows a spinner until the response finishes and clears it for HTTP ${status}`,async()=>{
  const window=new Window({url:'http://localhost/internal'}),d=window.document;
  const keys=['document','window','history','location','fetch','FormData'],previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  d.body.innerHTML='<div id="internal-app"></div>';
  let finishRequest,finishBody;
  Object.assign(globalThis,{document:d,window,history:window.history,location:window.location,FormData:window.FormData,fetch:()=>new Promise(resolve=>{finishRequest=resolve;})});
  try{
    const mounted=import('../internal.js?loading='+status+'-'+Math.random());
    for(let i=0;i<100&&!finishRequest;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.ok(d.querySelector('.loading-notice .loading-spinner'));
    finishRequest({ok:status===200,status,json:()=>new Promise(resolve=>{finishBody=resolve;})});
    for(let i=0;i<100&&!finishBody;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(d.querySelectorAll('.loading-notice .loading-dot').length,8);assert.equal(d.querySelector('.loading-progress'),null);
    finishBody(status===200?{user:null}:{error:'Temporary failure'});await mounted;
    assert.equal(d.querySelector('.loading-notice'),null);
    assert.ok(d.querySelector(status===200?'.login-page':'.load-error'));
  }finally{Object.assign(globalThis,previous);window.happyDOM.abort();}
});
