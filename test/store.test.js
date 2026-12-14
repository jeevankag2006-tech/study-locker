const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openStore } = require('../store');
// A format-only fixture, not a real password hash. Actual bcrypt verification is an integration test.
const fixtureHash = '$2b$10$' + 'x'.repeat(53);
const user = (id, email = `${id}@example.com`) => ({id, name:id, email, passwordHash:fixtureHash, createdAt:'2026-01-01T00:00:00.000Z'});
const goal = (id,userId) => ({id,userId,text:'Revise SQL',done:false,createdAt:'2026-01-01T00:00:00.000Z'});
function fixture(t) { const s = openStore(':memory:'); t.after(()=>s.close()); return s; }
test('unique case-insensitive email', t=>{const s=fixture(t); assert.equal(s.addUser(user('a')),true); assert.equal(s.addUser(user('b','A@EXAMPLE.COM')),false); assert.equal(s.userByEmail('A@example.com').id,'a');});
test('database rejects plaintext password field', t=>{const s=fixture(t); assert.throws(()=>s.addUser({...user('a'),passwordHash:'Practice123'}));});
test('private queries deny another owner update and deletion', t=>{const s=fixture(t);s.addUser(user('a'));s.addUser(user('b'));s.addGoal(goal('g','a'));assert.equal(s.listGoals('b').length,0);assert.equal(s.updateGoal('g','b',true),undefined);assert.equal(s.deleteGoal('g','b'),false);assert.equal(s.updateGoal('g','a',true).done,1);assert.equal(s.deleteGoal('g','a'),true);});
test('account deletion cascades and missing owner is rejected',t=>{const s=fixture(t);s.addUser(user('a'));s.addUser(user('b'));s.addGoal(goal('g','a'));s.addGoal(goal('h','b'));assert.throws(()=>s.addGoal(goal('i','unknown')));assert.equal(s.deleteUser('a'),true);assert.equal(s.userById('a'),undefined);assert.equal(s.listGoals('a').length,0);assert.equal(s.listGoals('b').length,1);});
test('database persists across reopen',t=>{const dir=mkdtempSync(join(tmpdir(),'study-locker-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const f=join(dir,'test.sqlite');let s=openStore(f);s.addUser(user('a'));s.addGoal(goal('g','a'));s.close();s=openStore(f);try{assert.equal(s.userById('a').passwordHash,fixtureHash);assert.equal(s.listGoals('a')[0].id,'g');}finally{s.close();}});
