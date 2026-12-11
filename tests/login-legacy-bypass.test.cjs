'use strict';

const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const source = readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
const start = source.indexOf('window.fazerLogin = async function() {');
const end = source.indexOf('\nfunction selectAuthenticatedProfile(', start);
assert.ok(start >= 0 && end > start, 'Login function must be located for this regression test');
const loginSource = source.slice(start, end);

function harness(signIn) {
  let createCalls = 0;
  let completed = 0;
  const fields = {
    'login-cpf': {value:'123.456.789-01'},
    'login-pass': {value:'existing-password'},
    'login-remember': {checked:false},
    'btn-acessar': {disabled:false}
  };
  const context = {
    window:{}, document:{getElementById:id=>fields[id]},
    cleanCPF:value=>value.replace(/\D/g,''),
    auth:{signInWithEmailAndPassword:signIn,
      createUserWithEmailAndPassword:async()=>{createCalls++; throw new Error('Unexpected account creation');}},
    toast:()=>{},
    finishLogin:async()=>{completed++;return true},
    requestTemporaryPasswordReset:async()=>{throw new Error('Unexpected reset')},
    openTemporaryPasswordSetup:()=>{throw new Error('Unexpected setup')}
  };
  vm.runInNewContext(`let loginInProgress=false;\n${loginSource}`, context);
  return {login:()=>context.window.fazerLogin(),fields,counts:()=>({createCalls,completed})};
}

test('an old roster password cannot create a Firebase account on failed sign-in', async () => {
  const h = harness(async()=>{throw {code:'auth/invalid-credential'}});
  h.fields['login-pass'].value = 'legacy-roster-secret';
  assert.equal(await h.login(), false);
  assert.deepEqual(h.counts(), {createCalls:0,completed:0});
});

test('an existing Firebase password proceeds without account creation or password update', async () => {
  const h = harness(async()=>({user:{uid:'test-user'}}));
  assert.equal(await h.login(), true);
  assert.deepEqual(h.counts(), {createCalls:0,completed:1});
});
