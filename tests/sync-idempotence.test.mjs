import assert from 'node:assert/strict';
import test from 'node:test';
import {applyRemoteSnapshot,toCloudRow,fromCloudRow} from '../src/sync-engine.mjs';
import {selectLatestRecord} from '../src/data-model.mjs';
const t='2026-12-15T15:45:33.749Z';
const pg='2026-12-15T15:45:33.749+00:00';
const original={id:'a',revision:2,createdAt:t,updatedAt:t,deviceId:'browser',deletedAt:null,fields:{a:1,b:2},note:'same'};
const row=toCloudRow({userId:'u',entityType:'inbox',record:original});
const stored={...row,created_at:pg,updated_at:pg};
const sync=(record,remote=stored)=>applyRemoteSnapshot({userId:'u',local:{inbox:[record]},remoteRows:[remote]});
test('repeated pulls never echo a cloud record back as a mutation',()=>{
  const first=sync({...original,fields:{b:2,a:1}});
  assert.equal(first.uploads.length,0);
  assert.equal(first.collections.inbox[0].note,'same');
  assert.equal(sync(fromCloudRow(stored)).uploads.length,0);
  assert.equal(sync({...original,sessionToken:'local only'}).uploads.length,0);
});
test('equivalent instants use revision and device tie-breaks, preserving later edits',()=>{
  const instant={...original,updatedAt:'2026-12-15T23:45:33.749+08:00'};
  assert.equal(sync(instant).uploads.length,0);
  const higher={...original,updatedAt:pg,revision:3};
  assert.equal(selectLatestRecord(instant,higher),higher);
  const later={...original,updatedAt:'2026-12-15T15:45:33.749001+00:00'};
  assert.equal(selectLatestRecord(original,later),later);
  assert.equal(sync({...original,revision:3}).uploads.length,1);
  assert.equal(sync({...original,note:'changed'}).uploads.length,1);
  assert.equal(sync({...original,updatedAt:'2026-12-15T15:45:34Z'}).uploads.length,1);
  assert.equal(sync(original,{...stored,updated_at:'2026-12-15T15:45:34Z'}).uploads.length,0);
});
test('one local edit is uploaded once, no repeated write after a round trip',()=>{
  const edit={...original,note:'changed',revision:3};
  const {uploads}=sync(edit);
  assert.equal(uploads.length,1);
  assert.equal(sync(edit,uploads[0]).uploads.length,0);
  assert.equal(sync(original,uploads[0]).collections.inbox[0].note,'changed');
});
test('a mapped entity keeps its logical identity after a same-version pull',()=>{
  const entityType='content_assets';
  const cloud=toCloudRow({userId:'u',entityType,record:original});
  const result=applyRemoteSnapshot({userId:'u',local:{[entityType]:[original]},remoteRows:[cloud]});
  assert.equal(result.uploads.length,0);
  assert.equal(result.collections[entityType][0].id,original.id);
});
