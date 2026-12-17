const {createEnrollment, locate} = require('./enrollment');
const {createHash, randomBytes, randomInt, scrypt, timingSafeEqual} = require('node:crypto');
const {createCipheriv,createDecipheriv}=require('node:crypto');
function vaultKey() {
    const secret=process.env.DHND_PROFILE_KEY_V1;
    if (!/^[0-9a-f]{64}$/.test(secret || '')) throw new Error('Configuração da chave indisponível');
    return Buffer.from(secret,'hex');
}
function sealKey(key,uid,cpf,salt) {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',vaultKey(),iv);
    cipher.setAAD(Buffer.from(JSON.stringify([1,uid,cpf,salt])));
    const body=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
}
function openKey(row,uid,cpf) {
    const bytes=Buffer.from(row.sealedV1,'base64');
    const decipher=createDecipheriv('aes-256-gcm',vaultKey(),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(JSON.stringify([1,uid,cpf,row.salt])));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
const {promisify} = require('node:util');

const GRANTS = 'dhnd_auth_recovery_v1';
const RECOVERY_KEYS = 'dhnd_recovery_key_v1';
const PENDING_REGISTRATIONS = 'dhnd_pending_registration_v1';
const USERS = 'dhpe_v25_final_stable_fix/users';
const EXPIRATION_MS = 5 * 60 * 1000;
const RECENT_AUTH_MS = 5 * 60 * 1000;
const NEW_ACCOUNT_MS = 10 * 60 * 1000;
const PENDING_EXPIRATION_MS = 24 * 60 * 60 * 1000;
const PIN_COOLDOWN_MS = 45 * 1000;
const MAX_PIN_ATTEMPTS = 5;
const deriveKey = promisify(scrypt);

function normalizeCpf(value) {
    if (typeof value !== 'string') return null;
    const cpf = value.trim();
    if (/^\d{11}$/.test(cpf)) return cpf;
    if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(cpf)) return cpf.replace(/\D/g, '');
    return null;
}

function formatCpf(cpf) {
    return cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
}

function digest(value) {
    return createHash('sha256').update(value).digest('hex');
}

function hasStaffRole(role) {
    return ['ADMIN', 'SUPERADMIN', 'SUPER-ADM', 'ORGANIZER'].includes(String(role || '').trim().toUpperCase());
}

function isSafeUid(uid) {
    return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid);
}

function isAthleteAccount(account, adminUid) {
    if (!isSafeUid(account?.uid) || account.disabled || account.uid === adminUid) return false;
    const claims = account.customClaims;
    return !(claims?.admin || claims?.superAdmin || claims?.organizer || hasStaffRole(claims?.role));
}

function matchesRegistrationIdentity(record, uid, cpfDigest) {
    return record?.uid === uid && record.cpfDigest === cpfDigest;
}

function isActivePendingRegistration(record, uid, cpfDigest, currentTime) {
    return matchesRegistrationIdentity(record, uid, cpfDigest) && record.status === 'pending' &&
        Number.isSafeInteger(record.expiresAt) && record.expiresAt > currentTime;
}

function isActiveGrant(grant, currentTime) {
    return typeof grant?.uid === 'string' && Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > currentTime;
}

function equalDigest(stored, candidate) {
    return typeof stored === 'string' && /^[a-f0-9]{64}$/.test(stored) &&
        timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(candidate, 'hex'));
}

function matchesLongGrant(grant, codeDigest, currentTime) {
    return isActiveGrant(grant, currentTime) && !grant.format && equalDigest(grant.codeDigest, codeDigest);
}

function matchesRecoveryKey(record, codeDigest) {
    return isSafeUid(record?.uid) && equalDigest(record.codeDigest, codeDigest);
}

function isActivePinGrant(grant, currentTime) {
    // Uma liberação pode preceder a criação do UID. Ela vive em outra
    // referência e sempre precisa de finalidade, aprovação e recibo próprios.
    const live = grant?.stage === 'issued'
        ? typeof grant.expectedUid === 'string' && Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > currentTime
        : isActiveGrant(grant, currentTime);
    return live && grant.format === 'pin' &&
        typeof grant.pinSalt === 'string' && /^[a-f0-9]{32}$/.test(grant.pinSalt) &&
        typeof grant.pinDigest === 'string' && /^[a-f0-9]{64}$/.test(grant.pinDigest) &&
        Number.isSafeInteger(grant.attempts) && grant.attempts >= 0 &&
        (grant.nextAttemptAt == null || (Number.isSafeInteger(grant.nextAttemptAt) && grant.nextAttemptAt >= 0));
}

function matchesPinGrant(current, issued, currentTime) {
    return isActivePinGrant(current, currentTime) && current.uid === issued.uid &&
        current.stage === issued.stage && current.kind === issued.kind &&
        current.expectedUid === issued.expectedUid && current.adminUid === issued.adminUid &&
        current.pinSalt === issued.pinSalt && current.pinDigest === issued.pinDigest;
}

async function digestPin(pin, salt) {
    const key = await deriveKey(pin, Buffer.from(salt, 'hex'), 32);
    return key.toString('hex');
}

function extractResetCode(link) {
    const url = new URL(link);
    const [mode, ...otherModes] = url.searchParams.getAll('mode');
    const [code, ...otherCodes] = url.searchParams.getAll('oobCode');
    if (url.protocol !== 'https:' || mode !== 'resetPassword' || otherModes.length ||
        otherCodes.length || !code || !/^[A-Za-z0-9_-]{16,2048}$/.test(code)) {
        throw Object.assign(new Error('Invalid Firebase reset link'), {code: 'invalid-reset-link'});
    }
    return code;
}

function dependencyFailureCategory(error) {
    const code = String(error?.code ?? '').toLowerCase();
    const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
    const message = typeof error?.message === 'string' ? error.message : '';
    if (code === 'invalid-reset-link' || code === 'err_invalid_url') return 'invalid-response';
    if (code === 'invalid-configuration') return 'configuration';
    if (/^index not defined\b/i.test(message)) return 'index-missing';
    if (status === 403 || ['7', 'permission-denied', 'permission_denied', 'auth/insufficient-permission'].includes(code) ||
        /^permission[ _]denied\b/i.test(message)) return 'permission';
    if (status === 401 || ['16', 'unauthenticated', 'auth/invalid-credential', 'app/invalid-credential'].includes(code)) {
        return 'authentication';
    }
    if (status === 429 || ['8', 'resource-exhausted', 'auth/quota-exceeded', 'auth/too-many-requests'].includes(code)) {
        return 'quota';
    }
    if (status === 408 || status === 504 || ['4', 'deadline-exceeded', 'etimedout'].includes(code)) return 'timeout';
    if ((status >= 500 && status < 600) ||
        ['14', 'unavailable', 'enotfound', 'econnrefused', 'econnreset', 'eai_again', 'app/network-error'].includes(code)) {
        return 'unavailable';
    }
    return 'unknown';
}

function createRecoveryHandlers({
    auth, getDatabase, getAdminUid, HttpsError, now = Date.now, randomInteger = randomInt, reportFailure = () => {},
}) {
    function unavailable(stage, error) {
        reportFailure({stage, category: dependencyFailureCategory(error)});
        return new HttpsError('unavailable', 'A recuperação de acesso está indisponível. Tente novamente.');
    }

    function invalidCode() {
        return new HttpsError('permission-denied', 'Código temporário inválido, expirado ou já utilizado.');
    }

    function pinCooldown() {
        return new HttpsError('resource-exhausted', 'Aguarde um pouco antes de tentar o código novamente.');
    }

    function registrationDenied() {
        return new HttpsError('failed-precondition', 'Não foi possível confirmar o cadastro para esta conta.');
    }

    function configuredAdmin(stage) {
        let uid;
        try {
            uid = getAdminUid();
        } catch (error) {
            throw unavailable(stage, error);
        }
        if (!isSafeUid(uid)) {
            throw unavailable(stage, {code: 'invalid-configuration'});
        }
        return uid;
    }

    async function serviceCall(stage, operation) {
        try {
            return await operation();
        } catch (error) {
            throw unavailable(stage, error);
        }
    }

    async function findAuthUser(stage, operation) {
        try {
            return await operation();
        } catch (error) {
            if (error?.code === 'auth/user-not-found') return null;
            throw unavailable(stage, error);
        }
    }

    async function rosterMatches(database, account, cpf, stage) {
        const roster = database.ref(USERS);
        const matches = await serviceCall(stage, () => Promise.all([
            roster.orderByChild('uid').equalTo(account.uid).get(),
            roster.orderByChild('cpf').equalTo(cpf).get(),
            roster.orderByChild('cpf').equalTo(formatCpf(cpf)).get(),
            roster.orderByChild('cpf').equalTo(Number(cpf)).get(),
        ]));
        return Object.fromEntries(matches.flatMap(snapshot => Object.entries(snapshot.val() || {})));
    }

    async function rosterLink(database, account, cpf, stage) {
        const profiles = await rosterMatches(database, account, cpf, stage);
        return locate(profiles,cpf,account.uid).kind;
    }

    function registrationReference(database, uid) {
        return database.ref(PENDING_REGISTRATIONS + '/' + uid);
    }

    async function pendingRegistration(database, uid, cpfDigest, stage) {
        const snapshot = await serviceCall(stage, () => registrationReference(database, uid).get());
        return isActivePendingRegistration(snapshot.val(), uid, cpfDigest, now());
    }

    async function eligibleAthlete(database, account, cpf, adminUid, stage, exactLinkOnly = false) {
        if (!isAthleteAccount(account, adminUid)) return false;
        const link = await rosterLink(database, account, cpf, stage + '_roster_read');
        // A provisional registration does not prove ownership of the CPF.
        // Existing grants must also stop working if the profile is not UID-linked.
        return link === 'linked';
    }

    function grantReference(database, cpf, recoveryKey = false) {
        return database.ref((recoveryKey ? RECOVERY_KEYS : GRANTS) + '/' + digest(cpf));
    }

    function updateGrant(reference, stage, update) {
        // RTDB can first call the update function with an empty local cache.
        return serviceCall(stage, () => reference.transaction(current => update(current) ?? current ?? null, undefined, false));
    }

    async function createPin() {
        const code = String(randomInteger(0, 1_000_000)).padStart(6, '0');
        const pinSalt = randomBytes(16).toString('hex');
        const pinDigest = await serviceCall('issue_pin_hash', () => digestPin(code, pinSalt));
        return {code, credentials:{format:'pin', pinSalt, pinDigest, attempts:0}};
    }

    async function verifyPinAttempt(reference, grant, pin) {
        const startedAt = now();
        if (!isActivePinGrant(grant, startedAt)) throw invalidCode();
        if (grant.attempts >= MAX_PIN_ATTEMPTS) throw invalidCode();
        if (grant.nextAttemptAt > startedAt) throw pinCooldown();

        // Reserve the cooldown before running scrypt so concurrent guesses cannot bypass it.
        const reservation = randomBytes(16).toString('base64url');
        const result = await updateGrant(reference, 'redeem_pin_reserve', current => {
            const currentTime = now();
            if (!matchesPinGrant(current, grant, currentTime) || current.nextAttemptAt > currentTime ||
                current.attempts >= MAX_PIN_ATTEMPTS) return;
            return {...current, attempts:current.attempts+1, nextAttemptAt:currentTime + PIN_COOLDOWN_MS, reservation};
        });
        const reserved = result.snapshot.val();
        if (!result.committed || reserved?.reservation !== reservation) {
            const currentTime = now();
            if (matchesPinGrant(reserved, grant, currentTime) && reserved.nextAttemptAt > currentTime) throw pinCooldown();
            throw invalidCode();
        }

        const submittedDigest = await serviceCall('redeem_pin_hash', () => digestPin(pin, grant.pinSalt));
        if (!equalDigest(grant.pinDigest, submittedDigest)) throw invalidCode();
        return reservation;
    }

    async function authenticatedAthlete(request, cpf, adminUid, recent) {
        const uid = request.auth?.uid;
        const email = cpf + '@dhpe.com.br';
        const token = request.auth?.token;
        const denied = () => new HttpsError('permission-denied', 'Confirme o acesso à sua própria conta.');
        if (!isSafeUid(uid) || uid === adminUid || String(token?.email || '').toLowerCase() !== email) throw denied();
        const currentTime = now();
        const authTime = token?.auth_time;
        if (!Number.isSafeInteger(authTime) || authTime < 0 || authTime * 1000 > currentTime + 5000 ||
            (recent && currentTime - authTime * 1000 > RECENT_AUTH_MS)) throw denied();

        const account = await findAuthUser('self_athlete_lookup', () => auth.getUser(uid));
        if (!isAthleteAccount(account, adminUid) || account.uid !== uid ||
            String(account.email || '').toLowerCase() !== email) throw denied();
        const validAfter = Date.parse(account.tokensValidAfterTime);
        if (Number.isFinite(validAfter) && authTime * 1000 < validAfter) throw denied();
        return account;
    }

    async function prepareKey(db,cpf,uid,value) {
        const key=typeof value==='string' ? value.trim().normalize('NFC') : '';
        if (key.length<10 || key.length>80 || key.replace(/\D/g,'')===cpf || /^(.)\1+$/u.test(key) ||
            /^(1234567890|0123456789|0987654321|9876543210|abcdefghij|12345678910)$/i.test(key))
            throw new HttpsError('invalid-argument','Escolha outra chave.');
        const salt=randomBytes(16).toString('hex');
        const hash=await digestPin(key,salt);
        const sealedV1=await serviceCall('key_seal',()=>sealKey(key,uid,cpf,salt));
        return ()=>serviceCall('personal_key_save',()=>grantReference(db,cpf,true).set({
            uid,format:'personal',salt,hash,sealedV1,attempts:0
        }));
    }

    async function personalReset(db,cpf,code,adminUid) {
        if (!cpf || code.length<10 || code.length>80) throw invalidCode();
        const ref=grantReference(db,cpf,true);
        const ticket=randomBytes(16).toString('hex');
        const result=await updateGrant(ref,'personal_attempt',row=>{
            if (row?.format!=='personal' || row.next>now()) return;
            const attempts=(row.attempts||0)+1;
            return {...row,ticket,attempts,next:now()+(attempts>=5 ? 900000 : 3000)};
        });
        const row=result.snapshot.val();
        if (!result.committed || row?.ticket!==ticket) {
            if (row?.format==='personal' && row.next>now()) throw pinCooldown();
            throw invalidCode();
        }
        if (!equalDigest(row.hash,await digestPin(code.normalize('NFC'),row.salt))) throw invalidCode();
        const email=cpf+'@dhpe.com.br';
        const account=await findAuthUser('personal_account',()=>auth.getUserByEmail(email));
        if (!account || account.uid!==row.uid || !await eligibleAthlete(db,account,cpf,adminUid,'personal',true))
            throw invalidCode();
        const link=await serviceCall('personal_link',()=>auth.generatePasswordResetLink(email));
        const resetCode=await serviceCall('personal_parse',()=>extractResetCode(link));
        const latest=await findAuthUser('personal_recheck',()=>auth.getUserByEmail(email));
        if (latest?.uid!==row.uid || !isAthleteAccount(latest,adminUid)) throw invalidCode();
        const done=await updateGrant(ref,'personal_confirm',current=>{
            if (current?.ticket!==ticket || current.hash!==row.hash) return;
            return {...current,attempts:0,next:now()+3000,confirmed:ticket};
        });
        if (!done.committed || done.snapshot.val()?.confirmed!==ticket) throw invalidCode();
        return {uid:row.uid,resetCode};
    }

    async function issueForSelf(request, action, adminUid) {
        if (!['profile-key','recovery-key', 'registration-start', 'registration-status', 'registration-finish'].includes(action)) {
            throw new HttpsError('invalid-argument', 'Operação de recuperação inválida.');
        }
        const cpf = normalizeCpf(request.data?.cpf);
        if (!cpf) throw new HttpsError('invalid-argument', 'Informe um CPF com 11 dígitos.');
        const needsRecentAuth = action === 'profile-key' || action === 'recovery-key' || action === 'registration-start';
        const account = await authenticatedAthlete(request, cpf, adminUid, needsRecentAuth);
        const database = await serviceCall('self_database_connect', getDatabase);
        const link = await rosterLink(database, account, cpf, 'self_roster_read');
        const cpfDigest = digest(cpf);

        if (action==='profile-key') {
            if (link!=='linked' || request.auth.token.firebase?.sign_in_provider!=='password') throw registrationDenied();
            const ref=grantReference(database,cpf,true);
            const row=(await serviceCall('key_read',()=>ref.get())).val();
            if (!row?.uid) return {state:'empty'};
            if (row.uid!==account.uid) throw registrationDenied();
            if (!row.sealedV1) return {state:'legacy'};
            const key=await serviceCall('key_open',()=>openKey(row,account.uid,cpf));
            if (!equalDigest(row.hash,await digestPin(key,row.salt))) throw registrationDenied();
            return {state:'ready',key};
        }
        if (action === 'recovery-key') {
            if (link !== 'linked') throw registrationDenied();
            if (request.data.personalKey!=null) {
                const save=await prepareKey(database,cpf,account.uid,request.data.personalKey);
                await save();
                return {saved:true};
            }
            const code = 'CHAVE-' + randomBytes(16).toString('base64url');
            await serviceCall('self_recovery_key_write', () => grantReference(database, cpf, true).set({
                uid: account.uid, codeDigest: digest(code),
            }));
            return {code};
        }

        const uid = account.uid;
        const reference = registrationReference(database, uid);
        if (action === 'registration-status') {
            return {allowed: false};
        }
        if (action === 'registration-start') {
            // The old client could create an Auth account without identity review.
            // A liberação pelo Super ADM usa o fluxo separado de ativação.
            throw registrationDenied();
        }

        if (link !== 'linked') throw registrationDenied();
        const completed = {uid, cpfDigest, status: 'completed'};
        const result = await updateGrant(reference, 'self_pending_finish', current => {
            if (current == null || (matchesRegistrationIdentity(current, uid, cpfDigest) && current.status === 'pending')) {
                return completed;
            }
        });
        const stored = result.snapshot.val();
        if (!result.committed || !matchesRegistrationIdentity(stored, uid, cpfDigest) || stored.status !== 'completed') {
            throw registrationDenied();
        }
        return {completed: true};
    }

    const enrollment = createEnrollment({auth, now, HttpsError, serviceCall, findAuthUser, isAthleteAccount,
        authenticatedAthlete, extractResetCode, normalizeCpf, formatCpf, rosterMatches, createPin, verifyPinAttempt});

    async function issue(request) {
        const adminUid = configuredAdmin('issue_config');
        const action = request.data?.action;
        if (action === 'activation-ready') return {activation:'v2',personal:1,profileKey:/^[a-f0-9]{64}$/.test(process.env.DHND_PROFILE_KEY_V1||'')?1:0};
        if (action==='signup-personal') {
            const cpf=normalizeCpf(request.data.cpf);
            if (!request.auth?.uid || !cpf) throw invalidCode();
            const db=await serviceCall('signup_db',getDatabase);
            return enrollment.register(request,db,adminUid,cpf,uid=>prepareKey(db,cpf,uid,request.data.personalKey));
        }
        if (action === 'athlete-season-ready') return {seasonAccess:1};
        if (action === 'activation-finish' || action === 'own-profile' || action === 'athlete-season') {
            if (!request.auth?.uid) throw invalidCode();
            return enrollment.self(request, await serviceCall('self_connect', getDatabase), adminUid);
        }
        if (action != null && action !== 'approve-activation') return issueForSelf(request, action, adminUid);
        const denied = () => new HttpsError('permission-denied', 'Apenas a administração autorizada pode gerar códigos.');
        if (request.auth?.uid !== adminUid) throw denied();
        const administrator = await findAuthUser('issue_admin_lookup', () => auth.getUser(adminUid));
        if (!administrator || administrator.disabled) throw denied();

        const cpf = normalizeCpf(request.data?.cpf);
        if (!cpf) throw new HttpsError('invalid-argument', 'Informe um CPF com 11 dígitos.');
        const database = await serviceCall('issue_database_connect', getDatabase);
        if (action === 'approve-activation') return enrollment.approve(request, database, adminUid, administrator, cpf);
        const account = await findAuthUser('issue_athlete_lookup', () => auth.getUserByEmail(cpf + '@dhpe.com.br'));
        const rejectPin = reason => new HttpsError('failed-precondition', 'Confira o cadastro do atleta.', {reason});
        if (!account) throw rejectPin('no-account');
        if (!isAthleteAccount(account, adminUid)) throw rejectPin('protected');
        const link = await rosterLink(database, account, cpf, 'issue_roster_read');
        if (link !== 'linked') throw rejectPin(link === 'legacy' ? 'unlinked' : 'check-registration');

        let code;
        let credentials;
        if (request.data?.format === 'pin') {
            ({code,credentials} = await createPin());
        } else {
            code = 'DHND-' + randomBytes(16).toString('base64url');
            credentials = {codeDigest: digest(code)};
        }
        await serviceCall('issue_grant_write', () => grantReference(database, cpf).set({
            uid: account.uid,
            ...credentials,
            expiresAt: now() + EXPIRATION_MS,
        }));
        return {code};
    }

    async function redeem(request) {
        if (request.data?.action === 'activation-ready') {
            configuredAdmin('redeem_config');
            return {activation:'v2',personal:1};
        }
        const cpf = normalizeCpf(request.data?.cpf);
        const code = typeof request.data?.code === 'string' ? request.data.code.trim() : '';
        if (request.data?.action==='personal-reset') {
            const db=await serviceCall('personal_db',getDatabase);
            const row=cpf && (await serviceCall('personal_type',()=>grantReference(db,cpf,true).get())).val();
            if (row?.format==='personal' || !/^CHAVE-[A-Za-z0-9_-]{22}$/.test(code))
                return personalReset(db,cpf,code,configuredAdmin('personal_config'));
        }
        if (cpf && /^ATIVAR-[A-Za-z0-9_-]{22}$/.test(code)) {
            const adminUid = configuredAdmin('activation_config');
            return enrollment.redeem(request, await serviceCall('activation_connect', getDatabase), adminUid, cpf, code);
        }
        const isPin = /^\d{6}$/.test(code);
        const isRecoveryKey = /^CHAVE-[A-Za-z0-9_-]{22}$/.test(code);
        if (!cpf || (!isPin && !isRecoveryKey && !/^DHND-[A-Za-z0-9_-]{22}$/.test(code))) throw invalidCode();

        const adminUid = configuredAdmin('redeem_config');
        const database = await serviceCall('redeem_database_connect', getDatabase);
        if (isPin && request.data?.kind != null) {
            return enrollment.redeem(request,database,adminUid,cpf,code);
        }
        if (isPin && request.data?.action === 'login-code') {
            // O mesmo campo recebe o PIN de uma conta vinculada ou de uma ficha antiga.
            // Um código de cadastro novo nunca pode ativar uma ficha no login.
            const activation = await enrollment.redeem(request,database,adminUid,cpf,code,true);
            if (activation) return activation;
        }
        const reference = grantReference(database, cpf, isRecoveryKey);
        const grant = (await serviceCall('redeem_grant_read', () => reference.get())).val();
        const codeDigest = isPin ? null : digest(code);
        let reservation;
        if (isPin) {
            reservation = await verifyPinAttempt(reference, grant, code);
        } else if (isRecoveryKey) {
            if (!matchesRecoveryKey(grant, codeDigest)) throw invalidCode();
        } else if (!matchesLongGrant(grant, codeDigest, now())) {
            throw invalidCode();
        }

        const claim = randomBytes(16).toString('base64url');
        const result = await updateGrant(reference, 'redeem_grant_claim', current => {
            if (current?.uid !== grant.uid) return;
            const matches = isPin
                ? matchesPinGrant(current, grant, now()) && current.reservation === reservation
                : isRecoveryKey ? matchesRecoveryKey(current, codeDigest) : matchesLongGrant(current, codeDigest, now());
            if (!matches) return;
            return {claim};
        });
        if (!result.committed || result.snapshot.val()?.claim !== claim) throw invalidCode();

        const email = cpf + '@dhpe.com.br';
        const account = await findAuthUser('redeem_athlete_lookup', () => auth.getUserByEmail(email));
        if (account?.uid !== grant.uid || !await eligibleAthlete(database, account, cpf, adminUid, 'redeem', isRecoveryKey)) {
            throw invalidCode();
        }
        const resetLink = await serviceCall('redeem_reset_link', () => auth.generatePasswordResetLink(email));
        const resetCode = await serviceCall('redeem_reset_link_parse', () => extractResetCode(resetLink));
        const updatedAccount = await findAuthUser('redeem_athlete_recheck', () => auth.getUserByEmail(email));
        if (updatedAccount?.uid !== account.uid || updatedAccount.disabled) throw invalidCode();
        const retained = await serviceCall('redeem_claim_recheck', () => reference.get());
        if (retained.val()?.claim !== claim) throw invalidCode();
        return {resetCode, uid: account.uid};
    }

    return {issue, redeem};
}

module.exports = {createRecoveryHandlers};
