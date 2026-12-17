'use strict';

const {createHash, randomBytes, timingSafeEqual} = require('node:crypto');
const USERS = 'dhpe_v25_final_stable_fix/users';
const TTL = 5 * 60 * 1000;
const ACTIVATIONS = 'dhnd_activation_v1';
const digest = text => createHash('sha256').update(text).digest('hex');
const random = () => randomBytes(16).toString('base64url');
const same = (stored, input) => typeof stored === 'string' && /^[a-f0-9]{64}$/.test(stored) &&
    timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(digest(input), 'hex'));

function validCpf(cpf) {
    if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
    for (const n of [9, 10]) {
        const sum = [...cpf.slice(0, n)].reduce((s, c, i) => s + Number(c) * (n + 1 - i), 0);
        if (((sum * 10) % 11) % 10 !== Number(cpf[n])) return false;
    }
    return true;
}

function cpfOf(profile) {
    if (typeof profile?.cpf === 'number' && Number.isSafeInteger(profile.cpf)) return String(profile.cpf).padStart(11, '0');
    return String(profile?.cpf ?? '').replace(/[.\s-]/g, '');
}

function athleteRow(profile) {
    return !!profile && !profile.disabled && profile.active !== false && !profile.admin &&
        !profile.superAdmin && !profile.organizer &&
        ['', 'ATLETA', 'ATHLETE', 'USER'].includes(String(profile.role ?? '').trim().toUpperCase());
}

// O servidor delimita o perfil retornado e nunca replica toda a lista de atletas.
function ownProfile(profile) {
    const result = {role:'USER'};
    for (const field of ['uid','nome','cpf','tel','city','uf','gender','cat','nasc','team','cbc','selfie',
        'idReleased','cardReleasedYear','filiadoPE','placa','num']) {
        if (['boolean','number','string'].includes(typeof profile[field])) result[field] = profile[field];
    }
    result.cpf = cpfOf(profile).replace(/^(\d{3})(\d{3})(\d{3})(\d\d)$/, '$1.$2.$3-$4');
    result.inscricoes = Object.values(profile.inscricoes || {}).filter(Boolean).map(entry => {
        const record = {};
        for (const field of ['id','status','date','extraCat','placa','num','isento','valor']) {
            if (['boolean','number','string'].includes(typeof entry[field])) record[field] = entry[field];
        }
        return record;
    });
    return result;
}

function registrationFields(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const text = key => typeof data[key] === 'string' ? data[key].trim() : '';
    const nome=text('nome').toUpperCase(), city=text('city').toUpperCase(), tel=text('tel');
    const uf=text('uf'), gender=text('gender'), nasc=text('nasc'), cat=text('cat'), cbc=text('cbc');
    const label=/^[\p{L}\p{M}\d .’'-]{2,90}$/u;
    if (!label.test(nome) || !label.test(city) || !/^[\d ()+-]{10,20}$/.test(tel) ||
        !/^\d{10,13}$/.test(tel.replace(/\D/g,'')) || !/^(PE|PB|AL|RN|BA|CE|SE|MA|PI|OUTRO)$/.test(uf) ||
        !/^[MF]$/.test(gender) || !/^\d{0,22}$/.test(cbc) || !/^[\p{Lu}\d -]{2,35}$/u.test(cat) ||
        !/^\d{4}-\d\d-\d\d$/.test(nasc) || !Number.isFinite(Date.parse(nasc)) ||
        new Date(nasc).toISOString().slice(0,10) !== nasc || nasc < '1900-01-01' || Date.parse(nasc) > Date.now()) return null;
    return {nome, city, tel, uf, gender, nasc, cat, cbc};
}

function locate(users, cpf, uid) {
    const matches = Object.entries(users || {}).filter(([,p]) => p && (cpfOf(p) === cpf || (uid && p.uid === uid)));
    if (!matches.length) return {kind:'new'};
    if (matches.length !== 1) return {kind:'conflict'};
    const [key,profile] = matches[0];
    if (!athleteRow(profile) || cpfOf(profile) !== cpf) return {kind:'conflict'};
    if (profile.uid == null || profile.uid === '') return {kind:'legacy', key, profile};
    if (uid && profile.uid === uid) return {kind:'linked', key, profile};
    return {kind:'conflict'};
}

function createEnrollment({auth, now, HttpsError, serviceCall, findAuthUser, isAthleteAccount,
    authenticatedAthlete, extractResetCode, normalizeCpf, formatCpf, rosterMatches, createPin, verifyPinAttempt}) {
    const denied = () => new HttpsError('permission-denied', 'Liberação inválida ou expirada. Procure o suporte.');
    const blocked = reason => new HttpsError('failed-precondition', 'Verifique o vínculo antes de continuar.', {reason});
    const ref = (db,cpf) => db.ref(ACTIVATIONS + '/' + digest(cpf));
    const lookup = cpf => findAuthUser('activation_lookup', () => auth.getUserByEmail(cpf+'@dhpe.com.br'));
    const usersAt = async db => (await serviceCall('activation_roster', () => db.ref(USERS).get())).val();
    const isValid = (state, stage) => state?.stage === stage && Number.isSafeInteger(state.expiresAt) && state.expiresAt > now();
    function sameProfile(row, state) {
        return row.kind === state.kind && (row.kind === 'new' || (row.kind === 'legacy' && row.key === state.rowKey &&
            digest(JSON.stringify(row.profile)) === state.rowHash));
    }
    async function ensureOnline(db) {
        const maintenance = await serviceCall('activation_maintenance', () => db.ref('dhnd_maintenance/public/enabled').get());
        if (maintenance.val() === true) throw new HttpsError('unavailable','Cadastro pausado durante a manutenção.');
    }
    function validAccount(account, cpf, adminUid) {
        return isAthleteAccount(account, adminUid) && String(account.email || '').toLowerCase() === cpf+'@dhpe.com.br' &&
            !account.multiFactor?.enrolledFactors?.length &&
            (account.providerData || []).every(provider => provider.providerId === 'password') &&
            !Object.keys(account.customClaims || {}).length;
    }
    async function approve(request, db, adminUid, admin, cpf) {
        const data = request.data;
        const time = request.auth?.token?.auth_time;
        const revokedAt = Date.parse(admin.tokensValidAfterTime);
        if (request.auth?.uid !== adminUid || admin.uid !== adminUid || admin.disabled || data.verified !== true ||
            !Number.isSafeInteger(time) || time*1000 > now()+5000 || now()-time*1000 > TTL ||
            (Number.isFinite(revokedAt) && time*1000 < revokedAt)) throw blocked('recent-admin');
        if (!validCpf(cpf) || !['new','legacy'].includes(data.kind)) throw blocked('check-registration');
        await ensureOnline(db);
        const account = await lookup(cpf);
        if (account && !validAccount(account,cpf,adminUid)) throw blocked('protected');
        const row = locate(await usersAt(db),cpf,account?.uid);
        if (row.kind !== data.kind) throw blocked('check-registration');
        const {code,credentials} = await createPin();
        const grant = {stage:'issued',kind:row.kind,adminUid,...credentials,
            expectedUid:account?.uid || '',expiresAt:now()+TTL};
        if (row.kind === 'legacy') {
            grant.rowKey = row.key;
            grant.rowHash = digest(JSON.stringify(row.profile));
        }
        await serviceCall('activation_issue', () => ref(db,cpf).set(grant));
        return {code, kind:row.kind};
    }

    async function take(reference, from, to, check) {
        const nonce = random();
        let previous;
        const result = await serviceCall('activation_claim', () => reference.transaction(current => {
            if (!current) return null;
            if (!isValid(current,from) || !check(current)) return;
            previous = current;
            const next = {...current,stage:to,nonce};
            delete next.codeDigest;
            delete next.receiptDigest;
            for (const name of ['format','pinSalt','pinDigest','attempts','nextAttemptAt','reservation']) delete next[name];
            return next;
        },undefined,false));
        if (!result.committed || result.snapshot.val()?.nonce !== nonce || !previous) throw denied();
        return {previous,nonce};
    }

    async function redeem(request, db, adminUid, cpf, code, fromLogin=false) {
        const kind = fromLogin ? 'legacy' : request.data?.kind;
        if (fromLogin && !validCpf(cpf)) return null;
        if (!validCpf(cpf) || !['new','legacy'].includes(kind)) throw denied();
        const fields = kind==='new' ? registrationFields(request.data.profile) : null;
        if (kind==='new' && !fields) throw new HttpsError('invalid-argument','Revise os campos do cadastro.');
        const reference=ref(db,cpf);
        const grant=(await serviceCall('activation_read',()=>reference.get())).val();
        const eligible = g => isValid(g,'issued') && g.kind===kind && g.adminUid===adminUid;
        if (fromLogin && (!eligible(grant) || grant.format !== 'pin')) return null;
        if (!eligible(grant)) throw denied();
        let matches;
        if (grant.format === 'pin') {
            if (!/^\d{6}$/.test(code)) throw denied();
            const reservation=await verifyPinAttempt(reference,grant,code);
            matches = g => eligible(g) && g.format === 'pin' && g.pinSalt === grant.pinSalt &&
                g.pinDigest === grant.pinDigest && g.reservation === reservation && g.expectedUid === grant.expectedUid;
        } else {
            // Aceitar apenas liberações antigas ainda válidas na passagem de versão.
            if (grant.format || !/^ATIVAR-[A-Za-z0-9_-]{22}$/.test(code)) throw denied();
            matches = g => eligible(g) && !g.format && same(g.codeDigest,code);
            if (!matches(grant)) throw denied();
        }
        await ensureOnline(db);
        const admin=await findAuthUser('activation_admin',()=>auth.getUser(adminUid));
        if (!admin || admin.disabled) throw denied();
        let account=await lookup(cpf);
        if ((account?.uid || '')!==grant.expectedUid || (account && !validAccount(account,cpf,adminUid))) throw denied();
        if (!sameProfile(locate(await usersAt(db),cpf,account?.uid),grant)) throw denied();
        const {nonce}=await take(reference,'issued','processing',matches);
        const email=cpf+'@dhpe.com.br';
        if (!account) {
            // A conta sem senha só é provisionada após a prova entregue pelo administrador.
            account=await serviceCall('activation_auth_create',()=>auth.createUser({email}));
        }
        if (!validAccount(account,cpf,adminUid)) throw denied();
        const link=await serviceCall('activation_reset',()=>auth.generatePasswordResetLink(email));
        const resetCode=await serviceCall('activation_link',()=>extractResetCode(link));
        const checked=await lookup(cpf);
        if (checked?.uid!==account.uid || !validAccount(checked,cpf,adminUid)) throw denied();
        const receipt=random();
        const result=await serviceCall('activation_prepare',()=>reference.transaction(current=>{
            if (!current) return null;
            if (current.nonce!==nonce || !isValid(current,'processing')) return;
            return {...current,stage:'ready',uid:account.uid,receiptDigest:digest(receipt),
                profileDigest:fields ? digest(JSON.stringify(fields)) : '',preparedAt:now(),expiresAt:now()+TTL};
        },undefined,false));
        if (!result.committed || result.snapshot.val()?.nonce!==nonce) throw denied();
        return {resetCode,uid:account.uid,receipt};
    }

    async function self(request,db,adminUid) {
        const cpf=normalizeCpf(request.data?.cpf);
        if (!cpf) throw denied();
        const finish=request.data.action==='activation-finish';
        const account=await authenticatedAthlete(request,cpf,adminUid,finish);
        const uid=account.uid;
        if (!finish) {
            const row=locate(await rosterMatches(db,account,cpf,'own_profile_read'),cpf,uid);
            if (row.kind!=='linked') throw denied();
            if (request.data.action==='athlete-season') {
                const year=request.data.year;
                if(!Number.isInteger(year) || year<2026 || year>Math.max(new Date(now()).getUTCFullYear()+1,2027)) {
                    throw new HttpsError('invalid-argument','Temporada inválida.');
                }
                await ensureOnline(db);
                const {readAthleteSeason}=require('./athlete-season');
                return readAthleteSeason(db,row.profile,cpf,year,serviceCall);
            }
            return {profile:ownProfile(row.profile),seasonAccess:1};
        }
        await ensureOnline(db);
        const {receipt}=request.data;
        if (typeof receipt!=='string' || !/^[A-Za-z0-9_-]{22}$/.test(receipt) ||
            !validAccount(account,cpf,adminUid) || request.auth.token.firebase?.sign_in_provider!=='password') throw denied();
        const fields=registrationFields(request.data.profile);
        const reference=ref(db,cpf);
        const validSince = Date.parse(account.tokensValidAfterTime);
        const {previous:grant,nonce}=await take(reference,'ready','finishing',state=>
            state.uid===uid && state.adminUid===adminUid && same(state.receiptDigest,receipt) &&
            request.auth.token.auth_time*1000+999 >= state.preparedAt &&
            Number.isFinite(validSince) && validSince+999 >= state.preparedAt &&
            (state.kind==='legacy' || (state.kind==='new' && fields && digest(JSON.stringify(fields))===state.profileDigest)));
        const admin=await findAuthUser('activation_admin_recheck',()=>auth.getUser(adminUid));
        if (!admin || admin.disabled) throw denied();
        const target=db.ref(USERS);
        const key=grant.kind==='new' ? target.push().key : grant.rowKey;
        const inserted=await serviceCall('activation_bind',()=>target.transaction(current=>{
            if (!current && grant.kind==='legacy') return null;
            const row=locate(current,cpf,uid);
            if (!sameProfile(row,grant) || grant.expiresAt<=now()) return;
            const profile=grant.kind==='new' ? {...fields,uid,cpf:formatCpf(cpf),role:'USER',team:'',idReleased:false,filiadoPE:false} :
                {...row.profile,uid};
            for(const field of ['senha','pass','password','temporaryPassword','temporaryCode','recoveryKey','resetCode']) delete profile[field];
            if (grant.kind==='new' && current?.[key]) return;
            return {...(current || {}), [key]:profile};
        },undefined,false));
        if (!inserted.committed || inserted.snapshot.child(key).val()?.uid!==uid) throw denied();
        await serviceCall('activation_close',()=>reference.transaction(current=>current?.nonce===nonce ? null : undefined,undefined,false));
        return {completed:true};
    }
    // Nunca vincular uma ficha antiga a partir de CPF e chave escolhida no cadastro.
    async function register(request,db,adminUid,cpf,makeKey) {
        const fields=registrationFields(request.data.profile);
        if (!validCpf(cpf) || !fields) throw new HttpsError('invalid-argument','Confira o cadastro.');
        await ensureOnline(db);
        const account=await authenticatedAthlete(request,cpf,adminUid,true);
        const uid=account.uid;
        if (!validAccount(account,cpf,adminUid) || request.auth.token.firebase?.sign_in_provider!=='password' ||
            locate(await usersAt(db),cpf,uid).kind!=='new') throw denied();
        const saveKey=await makeKey(uid);
        const users=db.ref(USERS);
        const key=users.push().key;
        const record={...fields,uid,cpf:formatCpf(cpf),role:'USER',team:'',idReleased:false,filiadoPE:false};
        const result=await serviceCall('signup',()=>users.transaction(rows=>{
            if (rows?.[key] || locate(rows,cpf,uid).kind!=='new') return;
            return {...rows,[key]:record};
        },undefined,false));
        if (!result.committed || result.snapshot.child(key).val()?.uid!==uid) throw denied();
        try { await saveKey(); } catch (_) { return {completed:true,keySaved:false}; }
        return {completed:true,keySaved:true};
    }
    return {approve,redeem,self,register};
}
module.exports={createEnrollment,cpfOf,athleteRow,locate,validCpf};
