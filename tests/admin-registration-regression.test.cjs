'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const roster = require('../roster-policy.js');

const pending = {id:123, status:'PENDENTE', date:'2026-12-15T10:00:00.000Z', extraCat:null};

function fixture() {
    const raw = {
        selected:{cpf:'11111111111', uid:'atleta-sintetico', nome:'Atleta Teste'},
        other:{cpf:'22222222222', uid:'outro-sintetico', nome:'Outro Atleta'}
    };
    const state = roster.capture(raw);
    return {raw, state};
}

test('prepara apenas a inscrição do atleta escolhido e preserva alterações concorrentes em outros campos', () => {
    const {raw,state} = fixture();
    const [selected,other] = state.users;
    other.nome = 'Edição ainda não enviada';
    const edit = {user:selected,fields:{inscricoes:[pending]}};
    const request = roster.plan(state, state.users, {edit});
    assert.deepEqual(request.changes.map(change => [change.key,change.fields]), [['selected',['inscricoes']]]);
    assert.equal(selected.inscricoes, undefined);

    const live = structuredClone(raw);
    live.selected.team = 'Equipe atualizada';
    const saved = roster.apply(live, request);
    assert.deepEqual(saved.selected.inscricoes, [pending]);
    assert.equal(saved.selected.team, live.selected.team);
    assert.deepEqual(saved.other, raw.other);
});

test('o plano idêntico é idempotente e uma inscrição concorrente é preservada', () => {
    const {raw,state} = fixture();
    const user = state.users[0];
    const request = roster.plan(state, state.users, {edit:{user,fields:{inscricoes:[pending]}}});
    const saved = roster.apply(raw, request);
    assert.deepEqual(roster.apply(saved, request), saved);

    const updated = structuredClone(raw);
    updated.selected.inscricoes = [{...pending,status:'CONFIRMADO'}];
    assert.equal(roster.apply(updated, request), undefined);
    assert.equal(updated.selected.inscricoes[0].status, 'CONFIRMADO');
});

test('um cadastro substituído ou fora da lista confirmada não recebe a gravação', () => {
    const {raw,state} = fixture();
    const user = state.users[0];
    const edit = {user,fields:{inscricoes:[pending]}};
    const request = roster.plan(state, state.users, {edit});
    const updated = structuredClone(raw);
    updated.selected.uid = 'uid-alterado';
    assert.equal(roster.apply(updated, request), undefined);
    assert.equal(roster.plan(state, state.users, {edit:{...edit,user:{...user}}}).invalid, true);
});
