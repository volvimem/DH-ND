'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createRecoveryHandlers}=require('../account-recovery/temporary-login');
const clone=v=>v==null?null:JSON.parse(JSON.stringify(v));
const CPF='12345678901';
class HttpsError extends Error{constructor(code,message){super(message);this.code=code;}}
function fixture(){
 const state={now:1800000000000,resetCalls:0,reports:[],onReset:()=>{}};
 const admin={uid:'administrator-test',disabled:false,tokensValidAfterTime:new Date(state.now-60000).toISOString()};
 const athlete={uid:'athlete-test',email:CPF+'@dhpe.com.br',disabled:false,customClaims:{}};
 const records=new Map([['dhpe_v25_final_stable_fix/users',{one:{cpf:CPF,uid:athlete.uid,role:'USER'}}]]);
 const snapshot=v=>({val:()=>clone(v)});
 function ref(key,field,match){return{
  orderByChild:f=>ref(key,f,match),equalTo:v=>ref(key,field,v),
  get:async()=>{let v=records.get(key)??null;if(field)v=Object.fromEntries(Object.entries(v||{}).filter(([,r])=>r[field]===match));return snapshot(v);},
  set:async v=>{records.set(key,clone(v));},
  transaction:async update=>{const v=update(clone(records.get(key)??null));if(v===undefined)return{committed:false,snapshot:snapshot(records.get(key))};records.set(key,clone(v));return{committed:true,snapshot:snapshot(v)};}
 };}
 const missing=()=>{throw Object.assign(new Error('missing'),{code:'auth/user-not-found'});};
 const auth={getUser:async uid=>uid===admin.uid?clone(admin):uid===athlete.uid?clone(athlete):missing(),getUserByEmail:async email=>email===athlete.email?clone(athlete):missing(),generatePasswordResetLink:async()=>{state.resetCalls++;state.onReset();return'https://auth.example.test/reset?mode=resetPassword&oobCode=abcdefghijklmnopqrstuv';}};
 const handlers=createRecoveryHandlers({auth,getDatabase:()=>({ref}),getAdminUid:()=>admin.uid,HttpsError,now:()=>state.now,randomInteger:()=>123456,reportFailure:v=>state.reports.push(v)});
 const adminRequest=()=>({auth:{uid:admin.uid,token:{auth_time:Math.floor(state.now/1000)}},data:{cpf:CPF,format:'pin'}});
 const redeemRequest=code=>({data:{cpf:CPF,code}});
 return{state,admin,athlete,records,handlers,adminRequest,redeemRequest,auth};
}
const hasCode=code=>e=>e?.code===code;
test('Only the configured administrator can issue a temporary code',async()=>{const f=fixture();await assert.rejects(f.handlers.issue({auth:{uid:'untrusted'},data:{cpf:CPF}}),hasCode('permission-denied'));});
test('Disabled administrators cannot issue temporary codes',async()=>{const f=fixture();f.admin.disabled=true;await assert.rejects(f.handlers.issue(f.adminRequest()),hasCode('permission-denied'));});
test('Revoked administrator sessions cannot issue temporary codes',async()=>{const f=fixture(),r=f.adminRequest();r.auth.token.auth_time-=120;await assert.rejects(f.handlers.issue(r),hasCode('permission-denied'));});
test('Missing, malformed and future authentication times are rejected',async()=>{for(const t of [undefined,'1800000000',1800000060]){const f=fixture(),r=f.adminRequest();r.auth.token.auth_time=t;await assert.rejects(f.handlers.issue(r),hasCode('permission-denied'));}});
test('Valid administrator issues a six-digit salted digest with five-minute expiry',async()=>{const f=fixture(),r=await f.handlers.issue(f.adminRequest());assert.match(r.code,/^\d{6}$/);const g=[...f.records.entries()].find(([k])=>k.startsWith('dhnd_auth_recovery_v1/'))[1];assert.match(g.pinSalt,/^[a-f0-9]{32}$/);assert.match(g.pinDigest,/^[a-f0-9]{64}$/);assert.equal(g.expiresAt,f.state.now+300000);assert.equal(g.code,undefined);assert.equal(g.pin,undefined);assert.notEqual(g.pinDigest,r.code);});
test('Legacy and mismatched roster identities cannot receive reset codes',async()=>{for(const uid of [undefined,'another-account']){const f=fixture();f.records.get('dhpe_v25_final_stable_fix/users').one.uid=uid;await assert.rejects(f.handlers.issue(f.adminRequest()),hasCode('failed-precondition'));}});
test('A temporary code is usable only once',async()=>{const f=fixture(),{code}=await f.handlers.issue(f.adminRequest());assert.equal((await f.handlers.redeem(f.redeemRequest(code))).uid,f.athlete.uid);await assert.rejects(f.handlers.redeem(f.redeemRequest(code)),hasCode('permission-denied'));assert.equal(f.state.resetCalls,1);});
test('Expired codes never generate password reset links',async()=>{const f=fixture(),{code}=await f.handlers.issue(f.adminRequest());f.state.now+=300001;await assert.rejects(f.handlers.redeem(f.redeemRequest(code)),hasCode('permission-denied'));assert.equal(f.state.resetCalls,0);});
test('Incorrect guesses reserve a cooldown before retrying',async()=>{const f=fixture(),{code}=await f.handlers.issue(f.adminRequest());await assert.rejects(f.handlers.redeem(f.redeemRequest('654321')),hasCode('permission-denied'));await assert.rejects(f.handlers.redeem(f.redeemRequest(code)),hasCode('resource-exhausted'));f.state.now+=45001;assert.equal((await f.handlers.redeem(f.redeemRequest(code))).uid,f.athlete.uid);});
test('Concurrent requests cannot redeem the same grant twice',async()=>{const f=fixture(),{code}=await f.handlers.issue(f.adminRequest());const r=await Promise.allSettled([f.handlers.redeem(f.redeemRequest(code)),f.handlers.redeem(f.redeemRequest(code))]);assert.equal(r.filter(v=>v.status==='fulfilled').length,1);assert.equal(f.state.resetCalls,1);});
test('Athlete recovery cannot reset administrator or organizer accounts',async()=>{for(const claims of [{admin:true},{organizer:true},{role:'ADMIN'},{superAdmin:true}]){const f=fixture();f.athlete.customClaims=claims;await assert.rejects(f.handlers.issue(f.adminRequest()),hasCode('failed-precondition'));}});
test('Privilege promotion during reset invalidates its response',async()=>{const f=fixture(),{code}=await f.handlers.issue(f.adminRequest());f.state.onReset=()=>{f.athlete.customClaims={admin:true};};await assert.rejects(f.handlers.redeem(f.redeemRequest(code)),hasCode('permission-denied'));});
test('Provisional registration stays closed until verified ownership is implemented',async()=>{const f=fixture();await assert.rejects(f.handlers.issue({auth:{uid:f.athlete.uid,token:{email:f.athlete.email,auth_time:Math.floor(f.state.now/1000)}},data:{cpf:CPF,action:'registration-start'}}),hasCode('failed-precondition'));});
test('Dependency diagnostics never expose secret-bearing raw errors',async()=>{const f=fixture();f.auth.getUser=async()=>{throw Object.assign(new Error('private-marker'),{code:'auth/insufficient-permission'});};await assert.rejects(f.handlers.issue(f.adminRequest()),e=>e.code==='unavailable'&&!e.message.includes('private-marker'));assert.equal(f.state.reports[0].category,'permission');assert.ok(!JSON.stringify(f.state.reports).includes('private-marker'));});
