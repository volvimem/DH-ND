'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = filename => readFileSync(path.join(__dirname, '..', filename), 'utf8');
const source = read('script.js');
const club = read('dhclub.js');
const html = read('index.html');
const cpf = '00000000000';
const uid = 'usuario-ficticio';
const cleanCPF = value => String(value ?? '').replace(/\D/g, '');

function loadFunction(code, name, context) {
    const start = code.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    const indentation = code.slice(code.lastIndexOf('\n', start) + 1, start);
    const end = code.indexOf('\n' + indentation + '}', start);
    assert.ok(end > start, name);
    vm.runInContext(code.slice(start, end + indentation.length + 2), context);
}

test('o cadastro vinculado entra pelo UID e o Super ADM legado depende de confirmação do servidor', () => {
    const ctx = vm.createContext({cleanCPF, verifiedLoginIdentity:null});
    loadFunction(source, 'selectAuthenticatedProfile', ctx);
    const profile = {cpf, role:'ADMIN'};
    assert.equal(ctx.selectAuthenticatedProfile([{...profile,uid}], cpf, uid).user.uid, uid);
    assert.equal(ctx.selectAuthenticatedProfile([profile], cpf, uid).user, null);
    assert.equal(ctx.selectAuthenticatedProfile([profile], cpf, uid, true).user.role, 'ADMIN');
    assert.equal(ctx.selectAuthenticatedProfile([{...profile,role:'USER'}], cpf, uid, true).user, null);
    assert.equal(ctx.selectAuthenticatedProfile([{...profile,uid:'outra-conta'}], cpf, uid, true).user, null);
    ctx.verifiedLoginIdentity = {cpf,uid,legacyAdmin:true};
    assert.equal(ctx.selectAuthenticatedProfile([profile], cpf, uid).user.role, 'ADMIN');
    assert.equal(ctx.selectAuthenticatedProfile([profile], cpf, 'outra-conta').user, null);
});

test('o painel do organizador só é completo para a conta confirmada pelo servidor', () => {
    const account = {uid, email:cpf + '@dhpe.com.br'};
    const auth = {currentUser:account};
    const actor = {uid,cpf,role:'ORGANIZER'};
    const ctx = vm.createContext({cleanCPF,auth,verifiedLoginIdentity:null});
    loadFunction(source, 'getAuthenticatedProfileAccount', ctx);
    loadFunction(source.replace('window.isSuperAdmin = ', ''), 'isSuperAdmin', ctx);
    assert.equal(ctx.isSuperAdmin({...actor,role:'ADMIN'}), true);
    assert.equal(ctx.isSuperAdmin({...actor,serverAdmin:true}), false);
    ctx.verifiedLoginIdentity = {uid,cpf,serverAdmin:false};
    assert.equal(ctx.isSuperAdmin(actor), false);
    ctx.verifiedLoginIdentity.serverAdmin = true;
    assert.equal(ctx.isSuperAdmin(actor), true);
    for (const changes of [{uid:''},{uid:'outro'},{cpf:'11111111111'},{role:'USER'}]) {
        assert.equal(ctx.isSuperAdmin({...actor,...changes}), false);
    }
    auth.currentUser = {...account,email:'outra-conta@example.invalid'};
    assert.equal(ctx.isSuperAdmin(actor), false);
    auth.currentUser = {...account,uid:'outro'};
    assert.equal(ctx.isSuperAdmin(actor), false);
    auth.currentUser = null;
    assert.equal(ctx.isSuperAdmin(actor), false);
});

test('a cronometragem exige senha configurada no painel principal e na janela ao vivo', () => {
    const ctx = vm.createContext({db:{config:{}}});
    loadFunction(source, 'matchesTimingMasterPassword', ctx);
    assert.equal(ctx.matchesTimingMasterPassword(''), false);
    assert.equal(ctx.matchesTimingMasterPassword('chave-ficticia'), false);
    ctx.db.config.rerunPass = 'chave-ficticia';
    assert.equal(ctx.matchesTimingMasterPassword('chave-ficticia'), true);
    assert.equal(ctx.matchesTimingMasterPassword('outra-chave'), false);
    ctx.db.config.rerunPass = '';
    assert.equal(ctx.matchesTimingMasterPassword(''), false);

    let reads = 0;
    const input = {value:''};
    Object.assign(ctx, {
        document:{getElementById: () => input}, rerunPassword:null, athletes:[],
        activeDbKey:'teste', actionRiderId:1, alert(){},
        dbFirebase:{ref: () => ({once: () => {reads++; return new Promise(() => {});}})}
    });
    loadFunction(html, 'verifyPassword', ctx);
    ctx.verifyPassword();
    assert.equal(reads, 0);
    ctx.rerunPassword = 'chave-ficticia';
    input.value = 'outra-chave';
    ctx.verifyPassword();
    assert.equal(reads, 0);
    input.value = 'chave-ficticia';
    ctx.verifyPassword();
    assert.equal(reads, 1);
});

test('a sessão salva somente os dados do perfil necessários à interface', () => {
    const ctx = vm.createContext({});
    loadFunction(source, 'sessionProfileForStorage', ctx);
    const profile = {cpf,uid,role:'USER',pass:'valor-ficticio',recoveryKey:'chave-ficticia',inscricoes:[]};
    const safe = ctx.sessionProfileForStorage(profile);
    assert.equal(safe.cpf, cpf);
    assert.equal(safe.uid, uid);
    assert.equal(Object.hasOwn(safe, 'pass'), false);
    assert.equal(Object.hasOwn(safe, 'recoveryKey'), false);
    assert.equal(profile.pass, 'valor-ficticio');
});

test('DH-Club exige autenticação Firebase e a confirmação da mesma conta para o acesso administrativo geral', () => {
    const account = {uid,email:cpf + '@dhpe.com.br'};
    const profile = {cpf,role:'ADMIN'};
    const ctx = vm.createContext({auth:{currentUser:account},cleanCPF,clubVerifiedAdmin:null});
    loadFunction(club, 'clubAccountMatchesSession', ctx);
    loadFunction(club, 'isGeneralAdmin', ctx);
    loadFunction(club, 'clubFindSessionProfile', ctx);
    assert.equal(ctx.clubFindSessionProfile([profile], account, profile), null);
    ctx.clubVerifiedAdmin = {uid,cpf};
    assert.equal(ctx.clubFindSessionProfile([profile], account, profile).role, 'ADMIN');
    assert.equal(ctx.clubFindSessionProfile([{cpf,role:'USER'}], account, profile), null);
    ctx.auth.currentUser = null;
    assert.equal(ctx.isGeneralAdmin(profile), false);
    assert.equal(/loggedUser\.pass\b/.test(club), false);
});

test('arquivos de interface ficam sem senhas padrão e CPFs administrativos fixos', () => {
    const fixedCredential = /LEGACY_SUPER_ADMIN|['"][0-9]{11}['"]|\brerunPass\s*:\s*['"][^'"]+['"]/;
    assert.equal(fixedCredential.test(source), false);
    assert.equal(fixedCredential.test(club), false);
    assert.equal(fixedCredential.test(html), false);
});
