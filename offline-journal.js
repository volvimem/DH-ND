(function (root, createPolicy) {
    'use strict';
    const policy = createPolicy();
    if (typeof module === 'object' && module.exports) module.exports = policy;
    else root.DHNDOfflineJournal = policy;
})(typeof globalThis === 'object' ? globalThis : this, function () {
    'use strict';
    const VERSION = 1;
    const PREFIX = 'dhnd_offline_journal_v1:';
    const MODULES = new Set(['events', 'tempos', 'users']);
    const OWN_FIELDS = new Set(['tel', 'city', 'uf', 'team']);
    const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
    const owns = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
    const object = value => value !== null && typeof value === 'object';
    const record = value => object(value) && !Array.isArray(value);
    const copy = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
    const validText = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
    const safeField = key => validText(key) && !forbidden.has(key) && !/[.#$\[\]\/\x00-\x1F\x7F]/.test(key);

    // Realtime Database omits empty collections and null children and may return
    // numeric-keyed collections either as arrays or objects. Compare semantically.
    function comparable(value) {
        if (!object(value)) return value ?? null;
        const children = Object.keys(value).sort().map(key => [key, comparable(value[key])]).filter(([, val]) => val !== null);
        return children.length ? Object.fromEntries(children) : null;
    }
    const equivalent = (a, b) => a === b || JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));
    const collection = value => value == null || Array.isArray(value) || record(value);

    function textIdentity(value) {
        if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
        const val = String(value).trim();
        return validText(val) ? val : null;
    }
    function cpfDigits(value, requireExact = false) {
        const text = textIdentity(value);
        if (!text || !/^[\d.\-\s]+$/.test(text)) return null;
        const digits = text.replace(/\D/g, '');
        if (!digits || digits.length > 11 || (requireExact && digits.length !== 11)) return null;
        return digits.padStart(11, '0');
    }
    function normalized(value) {
        return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
    }
    function runCode(value) {
        switch (normalized(value)) {
            case '': case '1ST': case 'OFICIAL': case '1ª DESCIDA': case '1A DESCIDA': case 'OFICIAL (1ª DESCIDA)': return '1st';
            case 'QUALIFY': case 'CLASSIFICATORIA': case 'QUALIFY (CLASSIFICATORIA)': return 'qualify';
            case '2ND': case 'SEGUNDA': case '2ª DESCIDA': case '2A DESCIDA': case '2ª DESCIDA (OPCIONAL)': return '2nd';
            default: return null;
        }
    }

    function identity(module, row) {
        if (!record(row)) return null;
        if (module === 'events') {
            const id = textIdentity(row.id);
            return id ? JSON.stringify([id]) : null;
        }
        if (module === 'tempos') {
            const event = textIdentity(row.evtId), cpf = cpfDigits(row.cpf);
            const category = normalized(row.cat ?? row.category).replace(/\s*\((?:EXTRA|OFICIAL)\)$/, '');
            const run = runCode(row.runType);
            return event && cpf && validText(category) && run ? JSON.stringify([event, cpf, category, run]) : null;
        }
        if (module === 'users') {
            const uid = typeof row.uid === 'string' && validText(row.uid) ? row.uid : null;
            const cpf = cpfDigits(row.cpf, true);
            return uid && cpf ? JSON.stringify([uid, cpf]) : null;
        }
        return null;
    }

    function inventory(module, raw) {
        if (!collection(raw)) return null;
        const indexed = new Map(), unknown = [];
        for (const [key, value] of Object.entries(raw || {})) {
            if (value == null) continue;
            const id = identity(module, value);
            if (!id) { unknown.push(value); continue; }
            if (!indexed.has(id)) indexed.set(id, []);
            indexed.get(id).push({key, value});
        }
        return {indexed, unknown};
    }
    const multiset = entries => entries.map(value => JSON.stringify(comparable(value))).sort();
    const sameMultiset = (a, b) => JSON.stringify(multiset(a)) === JSON.stringify(multiset(b));

    function safeJSON(value, depth = 0) {
        if (depth > 40) return false;
        if (value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return true;
        if (Array.isArray(value)) return value.every(child => safeJSON(child, depth + 1));
        if (!record(value)) return false;
        return Object.entries(value).every(([key, child]) => safeField(key) && safeJSON(child, depth + 1));
    }
    function validIdentity(module, id) {
        try {
            if (typeof id !== 'string') return false;
            const parts = JSON.parse(id);
            if (!Array.isArray(parts) || JSON.stringify(parts) !== id) return false;
            if (module === 'events') return parts.length === 1 && validText(parts[0]);
            if (module === 'tempos') return parts.length === 4 && validText(parts[0]) && /^\d{11}$/.test(parts[1]) && validText(parts[2]) && ['1st','2nd','qualify'].includes(parts[3]);
            if (module === 'users') return parts.length === 2 && validText(parts[0]) && /^\d{11}$/.test(parts[1]);
        } catch (_) {}
        return false;
    }
    function actorIdentity(actorUid, actorCpf) {
        const cpf = cpfDigits(actorCpf, true);
        return validText(actorUid) && cpf ? JSON.stringify([actorUid, cpf]) : null;
    }
    function validPlan(plan, journalUid) {
        if (!record(plan) || plan.version !== VERSION || !MODULES.has(plan.module) || !Array.isArray(plan.changes)) return false;
        if (plan.module === 'users' && (!validText(plan.actorUid) || !/^\d{11}$/.test(plan.actorCpf) || (journalUid && plan.actorUid !== journalUid))) return false;
        const seen = new Set();
        for (const change of plan.changes) {
            if (!record(change) || !validIdentity(plan.module, change.identity) || seen.has(change.identity)) return false;
            seen.add(change.identity);
            if (plan.module === 'users' && change.identity !== actorIdentity(plan.actorUid, plan.actorCpf)) return false;
            if (change.insert) {
                if (plan.module === 'users' || !record(change.insert) || !safeJSON(change.insert) || identity(plan.module, change.insert) !== change.identity || owns(change,'fields')) return false;
            } else {
                if (!record(change.fields) || !Object.keys(change.fields).length || owns(change,'insert')) return false;
                for (const [field, edit] of Object.entries(change.fields)) {
                    if (!safeField(field) || (plan.module === 'users' && !OWN_FIELDS.has(field)) || !record(edit) ||
                        !owns(edit,'before') || !owns(edit,'after') || !safeJSON(edit.before) || !safeJSON(edit.after) || equivalent(edit.before, edit.after)) return false;
                    if (plan.module === 'users' && ![edit.before,edit.after].every(value => value == null || typeof value === 'string' || Number.isFinite(value))) return false;
                }
            }
        }
        return true;
    }

    // Diff only identity-bearing records and reject deletions or changes to an
    // ambiguous/malformed historical record. Unchanged legacy rows are preserved.
    function diff(module, before, after, {actorUid, actorCpf} = {}) {
        if (!MODULES.has(module)) return null;
        const old = inventory(module,before), next = inventory(module,after);
        if (!old || !next || !sameMultiset(old.unknown,next.unknown)) return null;
        const plan = {version:VERSION,module,changes:[]};
        const actor = actorIdentity(actorUid, actorCpf);
        if (module === 'users') {
            if (!actor) return null;
            plan.actorUid = actorUid;
            plan.actorCpf = cpfDigits(actorCpf, true);
        }
        for (const id of new Set([...old.indexed.keys(), ...next.indexed.keys()])) {
            const a = old.indexed.get(id) || [], b = next.indexed.get(id) || [];
            if (!b.length) return null; // record deletion is never queued
            if (a.length > 1 || b.length > 1) {
                if (!sameMultiset(a.map(item=>item.value),b.map(item=>item.value))) return null;
                continue;
            }
            if (!a.length) {
                if (module === 'users') return null;
                plan.changes.push({identity:id,insert:copy(b[0].value)});
                continue;
            }
            const left = a[0].value, right = b[0].value;
            const fields = Object.create(null);
            for (const field of new Set([...Object.keys(left),...Object.keys(right)])) {
                if (!equivalent(left[field],right[field])) {
                    if (!safeField(field) || (module === 'users' && (id !== actor || !OWN_FIELDS.has(field)))) return null;
                    fields[field]={before:copy(left[field]),after:copy(right[field])};
                }
            }
            if (Object.keys(fields).length) plan.changes.push({identity:id,fields});
        }
        return validPlan(plan) ? plan : null;
    }

    function insertRecord(raw, row) {
        if (Array.isArray(raw)) { raw.push(row); return; }
        const keys=Object.keys(raw), numeric=keys.filter(key => /^\d+$/.test(key)).map(Number).filter(Number.isSafeInteger);
        let index = (numeric.length ? Math.max(...numeric) : -1) + 1;
        if (!Number.isSafeInteger(index)) { index = 0; while (owns(raw,String(index))) index++; }
        raw[String(index)] = row;
    }

    // Atomic compare-and-apply. A stale field never overwrites a newer server
    // field. Independent remote fields and rows are not replaced. Same desired
    // value is idempotent (ack lost or multiple tabs replaying the same op).
    function apply(raw, plan) {
        if (!validPlan(plan) || !collection(raw)) return undefined;
        const state = inventory(plan.module,raw);
        if (!state) return undefined;
        const next = raw == null ? [] : copy(raw);
        for (const change of plan.changes) {
            const matches=state.indexed.get(change.identity) || [];
            if (matches.length>1) return undefined;
            if (change.insert) {
                if (matches.length) {
                    if (!equivalent(matches[0].value,change.insert)) return undefined;
                } else insertRecord(next,copy(change.insert));
                continue;
            }
            if (matches.length!==1) return undefined;
            const {key,value}=matches[0];
            const edited=copy(value);
            for (const [field, edit] of Object.entries(change.fields)) {
                if (equivalent(value[field],edit.after)) continue;
                if (!equivalent(value[field],edit.before)) return undefined;
                if (edit.after === null) delete edited[field];
                else edited[field]=copy(edit.after);
            }
            if (identity(plan.module,edited)!==change.identity) return undefined;
            next[key]=edited;
        }
        return next;
    }

    function uniqueId() {
        if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
        if (typeof globalThis.crypto?.getRandomValues === 'function') return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('');
        return Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2);
    }
    function codeError(code, message) { return Object.assign(new Error(message),{code}); }

    // One storage key per operation, rather than a rewritten queue blob, avoids
    // cross-tab overwrites of different operations. Scope does not include CPF.
    function create({storage,project,root,uid}) {
        if (!storage || !validText(project) || !validText(root) || !validText(uid) || root.includes('archive'))
            throw codeError('offline/scope','A fila precisa de uma sessão e temporada atuais.');
        const prefix=PREFIX+[project,root,uid].map(encodeURIComponent).join(':')+':';
        let active=null;
        function read(key) {
            const raw=storage.getItem(key);
            if (raw===null) return null;
            try {
                const entry=JSON.parse(raw);
                if (!record(entry) || entry.version!==VERSION || entry.id!==key.slice(prefix.length) || !Number.isFinite(entry.createdAt) ||
                    !['pending','conflict'].includes(entry.status) || !validPlan(entry.plan,uid)) throw new Error('invalid entry');
                return {...entry,key};
            } catch (_) { return {id:key.slice(prefix.length),key,createdAt:0,status:'corrupt',plan:null}; }
        }
        function list() {
            const keys=[];
            for (let i=0;i<storage.length;i++) {
                const key=storage.key(i);
                if (typeof key==='string' && key.startsWith(prefix)) keys.push(key);
            }
            return [...new Set(keys)].map(read).filter(Boolean).sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
        }
        function enqueue(plan) {
            if (!validPlan(plan,uid)) throw codeError('offline/unsafe','Esta alteração precisa de verificação online.');
            if (!plan.changes.length) return null;
            const id=uniqueId(),key=prefix+id;
            try {
                const last=list().at(-1)?.createdAt || 0;
                const entry={version:VERSION,id,createdAt:Math.max(Date.now(),last+1),status:'pending',plan:copy(plan)};
                const encoded=JSON.stringify(entry);
                storage.setItem(key,encoded);
                if (storage.getItem(key)!==encoded) throw new Error('not persisted');
                return {...entry,key};
            } catch (_) { throw codeError('offline/storage','Não foi possível guardar a alteração neste aparelho. Não feche a tela; tente online.'); }
        }
        function overlay(module, raw) {
            let value=raw;
            const blocked=new Set();
            for (const entry of list()) {
                if (!entry.plan || entry.plan.module!==module) continue;
                const ids=entry.plan.changes.map(change=>change.identity);
                if (entry.status!=='pending'||ids.some(id=>blocked.has(id))) {ids.forEach(id=>blocked.add(id));continue;}
                const planned=apply(value,entry.plan);
                if (planned!==undefined) value=planned;
                else ids.forEach(id=>blocked.add(id));
            }
            return value;
        }
        function markConflict(entry) {
            const current=read(entry.key);
            if (!current || current.status!=='pending' || !equivalent(current.plan,entry.plan)) return;
            const stored={version:VERSION,id:current.id,createdAt:current.createdAt,status:'conflict',plan:current.plan};
            storage.setItem(current.key,JSON.stringify(stored));
        }
        function replay({canSync, transaction}) {
            if (active) return active;
            if (typeof canSync!=='function'||typeof transaction!=='function') return Promise.reject(codeError('offline/replay','Verificação de acesso necessária.'));
            active=(async()=>{
                const summary={synced:0,conflicts:0,remaining:0};
                const blocked=new Set();
                for (const entry of list()) {
                    if (entry.status==='corrupt') continue;
                    const ids=entry.plan.changes.map(change=>entry.plan.module+'\n'+change.identity);
                    if (entry.status==='conflict') {ids.forEach(id=>blocked.add(id));continue;}
                    if (ids.some(id=>blocked.has(id))) continue;
                    if (canSync(entry.plan)!==true) break;
                    // Keep the original entry until Firebase explicitly confirms;
                    // rejected and timed-out operations remain durable for retry.
                    let attempted=false, mismatch=false, denied=false;
                    try {
                        const result=await transaction(entry.plan.module,current=>{
                            if (canSync(entry.plan)!==true) {denied=true;return undefined;}
                            attempted=true;
                            const next=apply(current,entry.plan);
                            mismatch=next===undefined;
                            return next;
                        });
                        if (result?.committed===true) {
                            const original=read(entry.key);
                            if (original && equivalent(original.plan,entry.plan)) storage.removeItem(entry.key);
                            summary.synced++;
                        } else if (attempted && mismatch && !denied && canSync(entry.plan)===true) {
                            markConflict(entry);
                            ids.forEach(id=>blocked.add(id));
                            summary.conflicts++;
                        } else break;
                    } catch (_) { break; }
                }
                summary.remaining=list().length;
                return summary;
            })().finally(()=>{active=null;});
            return active;
        }
        return {list, enqueue, overlay, replay, pendingCount:()=>list().length};
    }

    return {identity,diff,apply,create};
});
