// ==========================================================
// 1. CONFIGURAÇÃO FIREBASE E VARIÁVEIS GLOBAIS
// ==========================================================
const firebaseConfig = {
    apiKey: "AIzaSyDilUDfyFsebnbQ9pAXyL7ptbSy5CY_cmk",
    authDomain: "fpc-per.firebaseapp.com",
    databaseURL: "https://fpc-per-default-rtdb.firebaseio.com",
    projectId: "fpc-per",
    storageBucket: "fpc-per.firebasestorage.app",
    messagingSenderId: "817616563956",
    appId: "1:817616563956:web:21dbbbcbb69e0cae10f8a1"
};
var database = null; var storage = null; var auth = null;
const CLOCK_YEAR = new Date().getFullYear();
const SEASON_CONTEXT = window.DHNDSeasons.context(localStorage, CLOCK_YEAR);
const SYSTEM_YEAR = SEASON_CONTEXT.year;
const defaultKey = SEASON_CONTEXT.root;
let DB_KEY = SEASON_CONTEXT.root;

const SESS_KEY = 'dhpe_sess_v25';
const LAST_TAB_KEY = 'dhpe_last_tab_v25';
const LAST_ADM_KEY = 'dhpe_last_adm_v25';
const BLANK_POINTS = Array(20).fill("");
const DEFAULT_CATS = [
    {name: "ELITE", active: true}, {name: "SUB-30", active: true}, {name: "JUNIOR", active: true},
    {name: "JUVENIL", active: true}, {name: "INFANTO-JUVENIL", active: true}, {name: "MASTER A1", active: true},
    {name: "MASTER A2", active: true}, {name: "MASTER B1", active: true}, {name: "MASTER B2", active: true},
    {name: "MASTER C1", active: true}, {name: "MASTER C2", active: true}, {name: "MASTER D", active: true},
    {name: "FEMININO ELITE", active: true}, {name: "FEMININO MASTER", active: true},
    {name: "OPEN", active: true}, {name: "RÍGIDA", active: true}, {name: "ENDURO", active: true}, {name: "ESTREANTE", active: true},
    {name: "E-BIKE", active: true}, {name: "PCD", active: true}
];
const DEFAULT_DB = { users: [], events: [], tempos: [], ranking: [], notifications: [], auditLog: [], x1_duels: [], config: { phone: '', rerunPass: '', allowAllIDs: false, categories: DEFAULT_CATS } };
var db = DEFAULT_DB;

function getSeasonEvents() {
    return (db.events || []).filter(event => window.DHNDSeasons.inYear(event, SYSTEM_YEAR, DB_KEY));
}
function getSeasonTimes() {
    const ids = new Set(getSeasonEvents().map(event => String(event.id)));
    return (db.tempos || []).filter(time => time && ids.has(String(time.evtId)));
}
function getEventYear(event) {
    return window.DHNDSeasons.eventYear(event, DB_KEY);
}


let currentTab = 'calendar'; let loggedUser = null; let currentAdmSection = null;
let verifiedLoginIdentity = null;
let athleteCalendar = null;
let offlineWaitTimer = null, offlineWaitExpired = false;
let maintenanceDomReady = false;
let maintenanceAppOpened = false;
let maintenanceSavedSession = null;
let maintenanceRestoringUser = null;
function maintenanceAllowsApp() {
    return !window.dhndMaintenance || window.dhndMaintenance.guard();
}
function offlineDraftMode() {
    return window.dhndMaintenance?.state.offline === true && maintenanceAllowsApp();
}
function maintenanceOnlineReady() {
    return navigator.onLine !== false && (window.dhndMaintenance?.guardOnline?.() ?? maintenanceAllowsApp());
}
function mainMaintenanceChanged(state) {
    if (typeof updateOfflineStatus === 'function') updateOfflineStatus();
    if (maintenanceDomReady && state.ready && !state.waitingForConnection && maintenanceSavedSession) {
        const saved = maintenanceSavedSession;
        maintenanceSavedSession = null;
        const account = auth?.currentUser;
        const email = cleanCPF(saved.user.cpf) + '@dhpe.com.br';
        const matchingAccount = !!account?.uid && String(account.email || '').toLowerCase() === email &&
            (!saved.user.uid || saved.user.uid === account.uid);
        if (state.allowed && matchingAccount) {
            maintenanceRestoringUser = saved.user;
            document.documentElement.setAttribute('data-dhnd-restoring', 'true');
            void finishLogin(cleanCPF(saved.user.cpf), saved.remember, true).catch(() => false).finally(() => {
                maintenanceRestoringUser = null;
                document.documentElement.removeAttribute('data-dhnd-restoring');
                if (!loggedUser) {
                    window.dhndMaintenance.refreshIdentity();
                    mostrarLoginInicial();
                }
            });
        } else if (!matchingAccount) {
            try { localStorage.removeItem(SESS_KEY); } catch (_) {}
            try { sessionStorage.removeItem(SESS_KEY); } catch (_) {}
        }
    }
    if (!state.allowed) {
        stopAthleteRead();
        resetOfflineWait();
        maintenanceAppOpened = false;
        if (activeDatabaseRef) { activeDatabaseRef.off('value'); activeDatabaseRef = null; }
        stopRosterSync();
        window.DHNDDirectDesk?.close();
        if (saveTimeout) clearTimeout(saveTimeout);
        pendingSaves.clear();
        document.querySelectorAll('.modal-overlay').forEach(el => { el.style.display = 'none'; });
        if (window.liveTimingWindow && !window.liveTimingWindow.closed) window.liveTimingWindow.close();
        if (state.loginRequested && maintenanceDomReady) mostrarLoginInicial();
        return;
    }
    if (!maintenanceDomReady) return;
    if (state.offline) {
        if (athleteCalendar) stopAthleteRead();
        if (currentTab === 'adm' && currentAdmSection && !['menu','events','results'].includes(currentAdmSection)) openAdmSection('menu');
        window.DHNDDirectDesk?.refresh();
        return;
    }
    if (database && !athleteCalendar && !activeDatabaseRef) startDatabaseSync();
    if (loggedUser && !maintenanceAppOpened) initApp(true);
    else if (!loggedUser && !maintenanceRestoringUser) mostrarLoginInicial();
    if (athleteCalendar) {
        if (!state.onlineReady && !athleteCalendar.request) athleteCalendar.started = false;
        if (state.onlineReady && !athleteCalendar.started) void readAthleteCalendar();
        return;
    }
    if (state.onlineReady && loggedUser && typeof flushOfflineJournal === 'function') {
        if (rosterReady() && verifiedOfflineIdentity()) void flushOfflineJournal();
        else if (rosterConnected) void confirmRosterFromFirebase();
    }
}
let currentPayId = null;
let currentFilterStatus = 'ALL'; let tempEvtIdExtra = null;
let currentInscricaoPendente = null; let currentGalleryList = []; let currentGalleryIndex = 0;

// ==========================================================
// 2. FUNÇÕES UTILITÁRIAS E LÓGICA DE DIVISÃO DO MENU
// ==========================================================
function eventSealFields() {
    return [1, 2, 3].map(number => document.getElementById('adm-evt-seal-' + number));
}

function updateEventSealFields(type) {
    const isNonOfficial = type === 'NON_OFFICIAL';
    const third = document.getElementById('adm-evt-seal-third');
    const help = document.getElementById('adm-evt-seal-help');
    if (third) third.style.display = isNonOfficial ? '' : 'none';
    if (help) help.textContent = isNonOfficial
        ? 'Escolha até três selos para o calendário.'
        : 'O tipo selecionado já conta como um selo. Você pode acrescentar mais dois.';

    const selected = new Set(isNonOfficial ? [] : [type]);
    const fields = eventSealFields();
    fields.forEach((field, index) => {
        field.disabled = !isNonOfficial && index === 2;
        if (field.value && (field.disabled || selected.has(field.value))) {
            field.value = '';
            localStorage.removeItem('autosave_' + field.id);
        }
        if (field.value) selected.add(field.value);
    });
    for (const field of fields) {
        for (const option of field.options) {
            option.disabled = option.value !== field.value && selected.has(option.value);
        }
    }
}

window.toggleEventType = function() {
    const type = document.getElementById('adm-evt-type').value;
    const isNonOfficial = (type === 'NON_OFFICIAL');
    updateEventSealFields(type);

    const offGroup = document.getElementById('adm-evt-official-group');
    const nonOffGroup = document.getElementById('adm-evt-nonofficial-group');

    if (offGroup) offGroup.style.display = isNonOfficial ? 'none' : 'block';
    if (nonOffGroup) nonOffGroup.style.display = isNonOfficial ? 'block' : 'none';
    const choice = document.getElementById('adm-evt-scoring-choice');
    const scoring = document.getElementById('adm-evt-scoring-group');
    const enabled = document.getElementById('adm-evt-points-enabled');
    if (choice) choice.style.display = isNonOfficial ? 'block' : 'none';
    if (scoring) scoring.style.display = !isNonOfficial || (enabled && enabled.value === 'true') ? 'block' : 'none';
};
function getBadgeHtml(event, inline = false) {
    const status = inline ? '' : {POSTPONED: 'ADIADO', CANCELLED: 'CANCELADO'}[event.status] || '';
    const {eventSeals, eventSealLabels} = window.DHNDScoring;
    const badges = status
        ? [[status, 'badge-postponed']]
        : eventSeals(event).map(code => [eventSealLabels[code], 'badge-' + code.toLowerCase()]);
    if (!badges.length) return '';
    const placement = inline ? ' evt-badges-inline' : '';
    return `<div class="evt-badges${placement}">${badges.map(([label, style]) => `<span class="evt-badge ${style}">${label}</span>`).join('')}</div>`;
}

function toast(m, type="info") { 
    const t = document.getElementById('toast');
    if(t){ 
        t.className = "toast"; 
        let icon = '<i class="fas fa-info-circle"></i>';
        if(type === "error") { t.classList.add("error"); icon = '<i class="fas fa-exclamation-triangle"></i>'; } 
        t.innerHTML = `${icon} <span></span>`;
        t.querySelector('span').textContent = String(m ?? '');
        t.classList.add('show'); 
        setTimeout(()=>t.classList.remove('show'), 3000);
    } 
}

function cleanCPF(v) { return String(v).replace(/\D/g, ""); }
function openWhatsApp(p, t) { if(p) window.open(`https://wa.me/55${cleanCPF(p)}?text=${encodeURIComponent(t)}`); }
function normalizeEventMapsUrl(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    let url;
    try { url = new URL(text); } catch (_) { throw new Error('COLE UM LINK VÁLIDO DO GOOGLE MAPS.'); }
    const host = url.hostname.toLowerCase();
    const direct = ['maps.google.com', 'maps.google.com.br'].includes(host);
    const google = ['google.com', 'www.google.com', 'google.com.br', 'www.google.com.br'].includes(host) && /^\/maps(?:\/|$)/.test(url.pathname);
    const short = (host === 'maps.app.goo.gl' && url.pathname.length > 1) ||
        (host === 'goo.gl' && url.pathname.startsWith('/maps/')) || (host === 'g.co' && url.pathname.startsWith('/kgs/'));
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !(direct || google || short)) {
        throw new Error('USE O LINK DE COMPARTILHAMENTO DA PISTA NO GOOGLE MAPS.');
    }
    url.protocol = 'https:';
    return url.href;
}
function getEventMapsLink(event) {
    let url;
    try { url = normalizeEventMapsUrl(event && event.mapsUrl); } catch (_) { return ''; }
    if (!url) return '';
    return `<a href="${escapeRegistrationOption(url)}" target="_blank" rel="noopener noreferrer" title="Localização da pista no Google Maps" aria-label="Abrir localização da pista no Google Maps" style="display:inline-flex; align-items:center; color:#4285f4; font-size:20px; text-decoration:none;"><i class="fas fa-map-marker-alt" aria-hidden="true"></i></a>`;
}
function supportPhone() {
    const configured = cleanCPF(db?.config?.phone || '');
    if (configured) return configured;
    const link = document.getElementById('btn-support-login');
    return link?.hostname === 'wa.me' ? cleanCPF(link.pathname).replace(/^55/, '') : '';
}

function updateSupportLink() {
    const phone = supportPhone();
    const btn = document.getElementById('btn-support-header');
    if (btn) btn.href = `https://wa.me/55${phone}`; 
}

function compressImage(file, maxWidth, callback) {
    if(!file) { callback(null); return; } const reader = new FileReader(); reader.readAsDataURL(file);
    reader.onload = event => { 
        const img = new Image();
        img.onload = () => { 
            try { 
                const canvas = document.createElement('canvas');
                let width = img.width; let height = img.height;
                if (width > maxWidth) { height *= maxWidth / width; width = maxWidth; } 
                canvas.width = width; canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                callback(canvas.toDataURL('image/jpeg', 0.7));
            } catch (e) { callback(event.target.result); } 
        };
        img.onerror = () => callback(null); img.src = event.target.result; 
    };
    reader.onerror = () => callback(null);
}

function matchesTimingMasterPassword(password) {
    return typeof password === 'string' && password.length > 0 && password === db.config?.rerunPass;
}

function uploadImageToStorage(base64Data, path) {
    let task = null;
    const upload = Promise.resolve().then(() => {
        if (!storage) throw Object.assign(new Error('Storage não inicializado'), {code:'storage/not-initialized'});
        if (!navigator.onLine) throw Object.assign(new Error('Sem conexão para enviar a foto'), {code:'storage/offline'});
        task = storage.ref(path).putString(base64Data, 'data_url');
        return task;
    }).then(snapshot => snapshot.ref.getDownloadURL());
    return awaitWithTimeout(upload, 30000, 'storage/timeout', 'Tempo de envio da foto esgotado').catch(error => {
        if (error.code === 'storage/timeout' && task && typeof task.cancel === 'function') {
            try { task.cancel(); } catch (_) {}
        }
        throw error;
    });
}

function validarCPF(strCPF) {
    const cpf = cleanCPF(strCPF);

    // CPF precisa ter exatamente 11 números
    if (cpf.length !== 11) return false;

    // Bloqueia CPFs com todos os números iguais
    if (/^(\d)\1{10}$/.test(cpf)) return false;

    // Primeiro dígito verificador
    let soma = 0;

    for (let i = 0; i < 9; i++) {
        soma += parseInt(cpf.charAt(i), 10) * (10 - i);
    }

    let digito1 = 11 - (soma % 11);

    if (digito1 >= 10) {
        digito1 = 0;
    }

    if (digito1 !== parseInt(cpf.charAt(9), 10)) {
        return false;
    }

    // Segundo dígito verificador
    soma = 0;

    for (let i = 0; i < 10; i++) {
        soma += parseInt(cpf.charAt(i), 10) * (11 - i);
    }

    let digito2 = 11 - (soma % 11);

    if (digito2 >= 10) {
        digito2 = 0;
    }

    if (digito2 !== parseInt(cpf.charAt(10), 10)) {
        return false;
    }

    return true;
}

function mascaraCPF(i){ var v = i.value; v=v.replace(/\D/g,""); v=v.replace(/(\d{3})(\d)/,"$1.$2"); v=v.replace(/(\d{3})(\d)/,"$1.$2");
v=v.replace(/(\d{3})(\d{1,2})$/,"$1-$2"); i.value = v; }
function mascaraTel(i){ var v=i.value; v=v.replace(/\D/g,""); v=v.replace(/^(\d{2})(\d)/g,"($1) $2"); v=v.replace(/(\d)(\d{4})$/,"$1-$2"); i.value = v; }
function mascaraDias(i){ var v=i.value; v=v.replace(/\D/g,"");
v=v.replace(/^(\d{2})(\d)/g,"$1/$2"); i.value = v; }

window.mascaraTempo = function(i) {
    let v = i.value.replace(/\D/g, "");
    if(v.length > 7) v = v.substring(0,7);
    if(v.length > 4) { v = v.replace(/^(\d{2})(\d{2})(\d{1,3})/, "$1:$2.$3"); }
    else if(v.length > 2) { v = v.replace(/^(\d{2})(\d{1,2})/, "$1:$2"); }
    i.value = v;
};

function copiarPix(){navigator.clipboard.writeText(document.getElementById('pix-copy').innerText);toast("COPIADO!");}

function checkCPFLive(input) {
    mascaraCPF(input);
    const v = cleanCPF(input.value);
    input.classList.remove('cpf-valid', 'cpf-invalid');
    if(v.length === 11) {
        if(validarCPF(v)) input.classList.add('cpf-valid');
        else input.classList.add('cpf-invalid');
    } else if (v.length > 0) {
        input.classList.add('cpf-invalid');
    }
}

const appFeatureScripts = {
    html2canvas:'https://html2canvas.hertzen.com/dist/html2canvas.min.js',
    XLSX:'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js'
};
const appFeatureRequests = new Map();
function loadAppFeature(name) {
    if (window[name]) return Promise.resolve(window[name]);
    if (appFeatureRequests.has(name)) return appFeatureRequests.get(name);
    const request = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const finish = () => {
            clearTimeout(timer);
            script.onload = script.onerror = null;
            if (window[name]) resolve(window[name]);
            else {
                script.remove();
                reject(new Error('A ferramenta não pôde ser carregada.'));
            }
        };
        const timer = setTimeout(finish, 12000);
        script.src = appFeatureScripts[name];
        script.onload = script.onerror = finish;
        document.head.append(script);
    }).finally(() => appFeatureRequests.delete(name));
    appFeatureRequests.set(name, request);
    return request;
}

window.baixarImagem = function(elementId, fileName) {
    const element = document.getElementById(elementId);
    if (!element) return toast("ELEMENTO NÃO ENCONTRADO", "error");
    const btnClicado = document.activeElement;
    const textoOriginal = btnClicado ? btnClicado.innerHTML : "";
    if(btnClicado && btnClicado.tagName === 'BUTTON') {
        btnClicado.disabled = true;
        btnClicado.innerHTML = '<i class="fas fa-spinner fa-spin"></i> GERANDO...';
    }

    toast("GERANDO IMAGEM EM ALTA QUALIDADE...");
    const options = { scale: 2, useCORS: true, backgroundColor: "#ffffff", logging: false, scrollY: -window.scrollY };
    loadAppFeature('html2canvas').then(renderCanvas => renderCanvas(element, options)).then(canvas => {
        try {
            const imgData = canvas.toDataURL("image/png", 1.0);
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

            if (isIOS) {
                const iosImg = document.getElementById('ios-print-img');
                
                if(iosImg) {
                    iosImg.src = imgData;
                    openModal('modal-ios-print');
                    toast("PRONTO! SEGURE A IMAGEM PARA SALVAR.");
                }
            } else {
  
                const link = document.createElement('a');
                link.download = `${fileName}_${new Date().getTime()}.png`;
                link.href = imgData;
                document.body.appendChild(link);
                link.click();
              
                document.body.removeChild(link);
                toast("DOWNLOAD CONCLUÍDO!");
            }
        } catch (err) {
            toast("ERRO DE SEGURANÇA (CORS) NA FOTO.", "error");
        }
        if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.innerHTML = textoOriginal; btnClicado.disabled = false; }
    }).catch(err => {
        toast("FALHA AO GERAR IMAGEM.", "error");
        if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.innerHTML = textoOriginal; btnClicado.disabled = false; }
    });
};

function openModal(id){ const el=document.getElementById(id); if(el) el.style.display='flex'; }
function fecharModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.style.display = 'none';
    if (id === 'modal-super-edit') {
        document.getElementById('super-edit-old-cpf').value = '';
        document.getElementById('super-edit-temp-pass-display').textContent = '';
    }
}

// ==========================================================
// 3. FUNÇÕES GERAIS E BANCO DE DADOS
// ==========================================================
function tempoParaMilissegundos(tempoStr) {
    if (!tempoStr || tempoStr === "--:--.---" || !tempoStr.includes(':')) return Infinity;
    let partes = tempoStr.split(':'); let minutos = parseInt(partes[0]) || 0;
    let segundosEms = (partes[1] || "0").split('.');
    let segundos = parseInt(segundosEms[0]) || 0; let ms = parseInt(segundosEms[1]) || 0;
    return (minutos * 60000) + (segundos * 1000) + ms;
}

function msToTime(ms) {
    const valor = Number(ms);

    if (!Number.isFinite(valor) || valor < 0) {
        return "--:--.---";
    }

    const totalMs = Math.round(valor);

    const minutos = Math.floor(totalMs / 60000);
    const segundos = Math.floor((totalMs % 60000) / 1000);
    const milissegundos = totalMs % 1000;

    return (
        String(minutos).padStart(2, '0') +
        ':' +
        String(segundos).padStart(2, '0') +
        '.' +
        String(milissegundos).padStart(3, '0')
    );
}

function formatarDiferenca(msDiferenca) {
    if (msDiferenca <= 0 || msDiferenca === Infinity) return "";
    let minutos = Math.floor(msDiferenca / 60000); msDiferenca %= 60000;
    let segundos = Math.floor(msDiferenca / 1000);
    let ms = msDiferenca % 1000;
    let secStr = segundos.toString().padStart(2, '0'); let msStr = ms.toString().padStart(3, '0');
    if (minutos > 0) return `+${minutos.toString().padStart(2, '0')}:${secStr}.${msStr}`; return `+${secStr}.${msStr}`;
}

window.getPilotName = function(cpf, fallbackName) { const u = db.users.find(user => String(user.cpf) === String(cpf));
return (u && u.nome) ? u.nome.toUpperCase() : (fallbackName || "").toUpperCase(); };
window.getPilotCityUF = function(cpf, fallbackCity) { const u = db.users.find(user => String(user.cpf) === String(cpf)); const city = (u && u.city) ?
u.city : (fallbackCity || ""); const uf = (u && u.uf) ? u.uf : "PE"; return `${city}-${uf}`.toUpperCase(); };
window.getCatClass = function(catName) { if(catName && catName.includes("EXTRA")) return "badge-cat badge-cat-extra"; return "badge-cat"; };
window.normalizeCatName = function(catName) { if(!catName) return "GERAL";
let c = window.DHNDCategories.categoryLabel(catName); if(c === "OPEN") return "OPEN (EXTRA)"; if(c === "ESTREANTE") return "ESTREANTE (EXTRA)";
if(c === "RÍGIDA" || c === "RIGIDA") return "RÍGIDA (EXTRA)"; if (/^ENDURO(?:\s*\((?:EXTRA|OFICIAL)\))?$/.test(c)) return "ENDURO"; if(c === "E-BIKE") return "E-BIKE (EXTRA)";
if(c === "PCD") return "PCD (EXTRA)"; return c; };

// A conta geral também pode constar como organizador de etapas. A confirmação
// privada vale somente na sessão autenticada e nunca é gravada no cadastro.
window.isSuperAdmin = function isSuperAdmin(user) {
    if (user?.role === 'ADMIN') return true;
    const identity = verifiedLoginIdentity;
    return user?.role === 'ORGANIZER' && identity?.serverAdmin === true &&
        user.uid === identity.uid && cleanCPF(user.cpf) === identity.cpf &&
        !!getAuthenticatedProfileAccount(user);
};

function revokeServerAdmin() {
    verifiedLoginIdentity.serverAdmin = false;
    if (currentTab !== 'adm') return;
    applyAdminPermissions();
    openAdmSection('menu');
}

window.canManageEvent = function(evtId) {
    if(isSuperAdmin(loggedUser)) return true;
    if(loggedUser && loggedUser.role === 'ORGANIZER' && loggedUser.allowedEvts && loggedUser.allowedEvts.includes(String(evtId))) return true;
    return false;
};

// Placa por etapa: um atleta usa a mesma placa em todas as suas categorias neste evento.
// A busca no cadastro geral serve apenas para registros anteriores a esta atualização.
window.getPlacaAtletaEvento = function(atleta, evtId, inscricao = null) {
    if (!atleta) return '';
    const inscricoesEvento = (atleta.inscricoes || []).filter(i => String(i.id) === String(evtId));
    if (inscricao && inscricao.placa != null && String(inscricao.placa).trim()) return String(inscricao.placa).trim();
    const comPlaca = inscricoesEvento.find(i => i.placa != null && String(i.placa).trim());
    if (comPlaca) return String(comPlaca.placa).trim();
    // Campo intencionalmente limpo pela organização: não herdar placa de outra etapa.
    if (inscricoesEvento.some(i => Object.prototype.hasOwnProperty.call(i, 'placa'))) return '';
    return String(atleta.numero || atleta.numPlaca || atleta.placa || '').trim();
};

function validarPlacaParaEvento(cpf, evtId, placa) {
    if (!canManageEvent(evtId)) { toast('SEM PERMISSÃO PARA ESTE EVENTO', 'error'); return false; }
    if (placa && !/^\d{1,6}$/.test(placa)) {
        toast('A PLACA DEVE TER DE 1 A 6 DÍGITOS', 'error'); return false;
    }
    if (placa) {
        const ocupado = db.users.find(u =>
            cleanCPF(u.cpf) !== cleanCPF(cpf) &&
            (u.inscricoes || []).some(i => String(i.id) === String(evtId)) &&
            /^\d+$/.test(getPlacaAtletaEvento(u, evtId)) &&
            Number(getPlacaAtletaEvento(u, evtId)) === Number(placa)
        );
        if (ocupado) { toast(`PLACA ${placa} JÁ USADA POR ${ocupado.nome} NESTA ETAPA!`, 'error'); return false; }
    }
    return true;
}

function registrarPlacaAtletaEvento(cpf, evtId, placa, auditar = true, shouldSave = true) {
    const atleta = db.users.find(u => cleanCPF(u.cpf) === cleanCPF(cpf));
    if (!atleta || !(atleta.inscricoes || []).some(i => String(i.id) === String(evtId))) {
        toast('INSCRIÇÃO NÃO ENCONTRADA', 'error'); return false;
    }
    if (!validarPlacaParaEvento(cpf, evtId, placa)) return false;
    const inscricoesEvento = atleta.inscricoes.filter(i => String(i.id) === String(evtId));
    if (inscricoesEvento.every(i => Object.prototype.hasOwnProperty.call(i, 'placa') && String(i.placa) === placa)) return true;
    inscricoesEvento.forEach(i => { i.placa = placa; });
    if (!shouldSave) return true;
    return saveDB('users').then(saved => {
        if (saved && auditar) window.logAction(`Atualizou placa de ${atleta.nome} no evento ${evtId}: ${placa || 'SEM PLACA'}`);
        return saved;
    });
}

window.salvarPlacaInscricao = async function(cpf, evtId, botao) {
    const input = botao && botao.closest('.adm-placa-row')?.querySelector('.adm-placa-input');
    if (!input) return toast('CAMPO DE PLACA NÃO ENCONTRADO', 'error');
    const placa = input.value.trim();
    if (await registrarPlacaAtletaEvento(cpf, evtId, placa)) {
        toast(placa ? `PLACA ${placa} SALVA NA INSCRIÇÃO!` : 'PLACA REMOVIDA DESTA ETAPA!', 'success');
        renderInscriptions();
    }
};

// Ao aprovar ou isentar, aproveita também a placa digitada no próprio cartão.
function salvarPlacaNoAtoDaAprovacao(cpf, evtId, botao, shouldSave = true) {
    const input = botao && botao.closest('.adm-card')?.querySelector('.adm-placa-input');
    if (!input || !input.value.trim()) return true;
    return registrarPlacaAtletaEvento(cpf, evtId, input.value.trim(), shouldSave, shouldSave);
}

function applyAdminPermissions() {
    if(!loggedUser) return;
    const isSuper = isSuperAdmin(loggedUser); const displayMode = isSuper ? 'flex' : 'none';
    document.getElementById('btn-adm-events').style.display = displayMode; document.getElementById('btn-adm-cats').style.display = displayMode;
    document.getElementById('btn-adm-users').style.display = displayMode; document.getElementById('btn-adm-org').style.display = displayMode; document.getElementById('btn-adm-cfg').style.display = displayMode;
    const auditBtn = document.getElementById('btn-adm-audit');
    if(auditBtn) auditBtn.style.display = displayMode;
    document.getElementById('btn-adm-results').style.display = 'flex'; document.getElementById('btn-adm-fin').style.display = 'flex'; document.getElementById('btn-adm-backup').style.display = 'flex'; document.getElementById('btn-adm-restore').style.display = 'flex';
    
    // NOVO: Libera o botão de Importar Excel apenas para o Super Admin
    const btnImport = document.getElementById('btn-import-excel');
    if(btnImport) btnImport.style.display = isSuper ? 'flex' : 'none';
}

function setupAutoSave() {
    try { localStorage.removeItem('autosave_adm-cfg-rerun-pass'); } catch (_) {}
    const elements = document.querySelectorAll('input:not([type="password"]):not([type="file"]), select, textarea');
    elements.forEach(el => {
        if(!el.id) return;
        const ignoreList = ['prof-personal','login-cpf', 'login-pass', 'rec-cpf', 'adm-incomplete-cpf', 'cad-nome', 'cad-cpf', 'cad-tel', 'cad-city', 'cad-uf', 'cad-gender', 'cad-nasc', 'cad-cat-override', 'cad-sec-a', 'cad-pass', 'adm-pass-check', 'prof-current-pass', 'prof-new-pass', 'backup-input-file', 'adm-res-idx-edit', 'adm-res-id', 'adm-evt-id-edit', 'adm-org-selected-cpf', 'super-edit-old-cpf', 'adm-edit-user-search', 'adm-cfg-search', 'adm-org-search', 'cad-cbc', 'prof-edit-cbc', 'super-edit-cbc'];
        if(ignoreList.includes(el.id) || el.id === 'adm-cfg-rerun-pass' || el.id === 'login-code' || el.id.startsWith('adm-registration-')) return;
        const savedVal = localStorage.getItem('autosave_' + el.id);
        if(savedVal !== null) { if(el.type === 'checkbox') el.checked = (savedVal === 'true'); else el.value = savedVal; }
    
        const saveFn = () => { if(el.type === 'checkbox') localStorage.setItem('autosave_' + el.id, el.checked); else localStorage.setItem('autosave_' + el.id, el.value); };
        el.addEventListener('input', saveFn);
        el.addEventListener('change', saveFn);
    });
}

window.showConfirm = function(title, msg, iconHtml, callback) {
    document.getElementById('custom-dialog-title').innerText = title; document.getElementById('custom-dialog-msg').innerHTML = msg;
    document.getElementById('custom-dialog-icon').innerHTML = iconHtml || '<i class="fas fa-exclamation-triangle" style="color:#f59e0b"></i>';
    document.getElementById('custom-dialog-input').style.display = 'none'; document.getElementById('custom-dialog-input').value = ''; document.getElementById('btn-dialog-cancel').style.display = 'inline-block';
    document.getElementById('btn-dialog-confirm').onclick = function() { fecharModal('modal-custom-dialog'); if(callback) callback(true); }; openModal('modal-custom-dialog');
};
window.showPrompt = function(title, msg, callback) {
    document.getElementById('custom-dialog-title').innerText = title; document.getElementById('custom-dialog-msg').innerHTML = msg;
    document.getElementById('custom-dialog-icon').innerHTML = '<i class="fas fa-lock" style="color:var(--pe-red)"></i>';
    const inputEl = document.getElementById('custom-dialog-input'); inputEl.style.display = 'block'; inputEl.value = ''; document.getElementById('btn-dialog-cancel').style.display = 'inline-block';
    document.getElementById('btn-dialog-confirm').onclick = function() { const val = inputEl.value; fecharModal('modal-custom-dialog'); if(callback) callback(val); }; openModal('modal-custom-dialog'); setTimeout(() => inputEl.focus(), 100);
};
window.cancelCustomDialog = function() { fecharModal('modal-custom-dialog'); };

// ==========================================================
// 4. FIREBASE SYNC E INICIALIZAÇÃO DA APLICAÇÃO
// ==========================================================
try { if (typeof firebase !== 'undefined') { firebase.initializeApp(firebaseConfig);
database = firebase.database(); storage = firebase.storage(); auth = firebase.auth(); } } catch (e) { console.log("Firebase Error");
}
try { 
    const localData = localStorage.getItem(DB_KEY);
    if(localData) { 
        db = JSON.parse(localData); 
        if (db.config) db.config.categories = window.DHNDCategories.withEnduro(db.config.categories || DEFAULT_CATS);
        if(db.users && !Array.isArray(db.users)) db.users = Object.values(db.users);
        if(db.events && !Array.isArray(db.events)) db.events = Object.values(db.events);
        if(db.tempos && !Array.isArray(db.tempos)) db.tempos = Object.values(db.tempos);
        if(db.ranking && !Array.isArray(db.ranking)) db.ranking = Object.values(db.ranking);
        if(db.notifications && !Array.isArray(db.notifications)) db.notifications = Object.values(db.notifications);
        
        // PROTEÇÃO 1: Limpa qualquer "sujeira" do Firebase antes de iniciar o app
        if(db.users) db.users = db.users.filter(x => x !== null && x !== undefined);
        if(db.events) db.events = db.events.filter(x => x !== null && x !== undefined);
        if(db.tempos) db.tempos = db.tempos.filter(x => x !== null && x !== undefined);
        if(db.notifications) db.notifications = db.notifications.filter(x => x !== null && x !== undefined);
    } 
} catch (e) { db = DEFAULT_DB; }

// ==========================================================
// Modo de manutenção separado dos dados de temporada.
function loadStartupSession() {
    try {
        if (sessionStorage.getItem('dhnd_login_after_logout') === '1') {
            try { sessionStorage.removeItem('dhnd_login_after_logout'); } catch (_) {}
            return true;
        }
    } catch (_) {}
    try {
        const persistent = localStorage.getItem(SESS_KEY);
        const stored = persistent || sessionStorage.getItem(SESS_KEY);
        const profile = stored && JSON.parse(stored);
        if (profile && /^\d{11}$/.test(cleanCPF(profile.cpf))) {
            maintenanceSavedSession = {user:profile, remember:!!persistent};
        }
    } catch (_) {}
    return false;
}

const showLoginAfterLogout = loadStartupSession();
window.dhndMaintenance = window.DHNDMaintenance.create({
    database, auth, databaseURL: firebaseConfig.databaseURL,
    identity: () => loggedUser || maintenanceRestoringUser || maintenanceSavedSession?.user,
    offlineIdentity: () => athleteCalendar ? athleteReadIdentity() : verifiedOfflineIdentity(),
    onChange: state => { void Promise.resolve().then(() => mainMaintenanceChanged(window.dhndMaintenance.state || state)); },
    onLogin: () => mostrarLoginInicial(),
    onLogout: () => window.fazerLogout()
});
if (showLoginAfterLogout) window.dhndMaintenance.beginLogin(false);
// CONTROLE DE PRAZOS DO EVENTO / INSCRIÇÕES
// ==========================================================

// Retorna a data/hora limite das inscrições.
// Eventos antigos que possuem somente YYYY-MM-DD
// continuam funcionando até 23:59 daquele dia.
function getRegistrationDeadline(evt) {

    if (!evt || !evt.closeDate) return null;

    let valor = String(evt.closeDate).trim();

    if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
        valor += "T23:59:59";
    }

    const data = new Date(valor);

    if (isNaN(data.getTime())) return null;

    return data;
}


// Diz se as inscrições daquele evento já encerraram.
function inscricoesEstaoEncerradas(evt) {

    if (!evt) return true;

    // Status administrativo também pode impedir inscrição.
    if (
        evt.status === "CANCELLED" ||
        evt.status === "CLOSED"
    ) {
        return true;
    }

    const limite = getRegistrationDeadline(evt);

    if (!limite) return false;

    return new Date() >= limite;
}


// Descobre o último dia do evento.
// Exemplo:
// d = "21/22", m = "OUT"
// resultado = 22/10 do ano atual às 23:59:59.
function getEventoEndDate(evt) {
    if (!evt || !evt.d || !evt.m) return null;
    const months = {JAN:0, FEV:1, MAR:2, ABR:3, MAI:4, JUN:5, JUL:6, AGO:7, SET:8, OUT:9, NOV:10, DEZ:11};
    const month = months[String(evt.m).trim().toUpperCase()];
    if (month === undefined || !/^\d{1,2}(?:\/\d{1,2})*$/.test(String(evt.d).trim())) return null;
    const days = String(evt.d).trim().split('/').map(Number);
    const year = getEventYear(evt);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || days.some(day => day < 1 || day > 31)) return null;
    for (const day of days) {
        const date = new Date(year, month, day, 23, 59, 59, 999);
        if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return null;
    }
    return new Date(year, month, days[days.length - 1], 23, 59, 59, 999);
}


// Formatação bonita para mostrar no calendário.
function formatarPrazoInscricao(evt) {

    const limite = getRegistrationDeadline(evt);

    if (!limite) return "---";

    return limite.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function checkDbIntegrity() {
    if(!db.users || !Array.isArray(db.users)) db.users = db.users ? Object.values(db.users) : [];
    if(!db.events || !Array.isArray(db.events)) db.events = db.events ? Object.values(db.events) : [];
    if(!db.tempos || !Array.isArray(db.tempos)) db.tempos = db.tempos ? Object.values(db.tempos) : [];
    if(!db.ranking || !Array.isArray(db.ranking)) db.ranking = db.ranking ? Object.values(db.ranking) : [];
    if(!db.notifications || !Array.isArray(db.notifications)) db.notifications = db.notifications ? Object.values(db.notifications) : [];
    if(!db.auditLog || !Array.isArray(db.auditLog)) db.auditLog = db.auditLog ? Object.values(db.auditLog) : [];
    if(!db.x1_duels || !Array.isArray(db.x1_duels)) db.x1_duels = db.x1_duels ? Object.values(db.x1_duels) : [];
    // PROTEÇÃO 2: Limpa novamente sempre que o Firebase enviar atualização
    db.users = db.users.filter(x => x !== null && x !== undefined);
    db.users.forEach(user => {
        if (user.inscricoes && !Array.isArray(user.inscricoes)) user.inscricoes = Object.values(user.inscricoes);
        if (Array.isArray(user.inscricoes)) user.inscricoes = user.inscricoes.filter(Boolean);
    });
    db.events = db.events.filter(x => x !== null && x !== undefined);
    db.tempos = db.tempos.filter(x => x !== null && x !== undefined);
    db.notifications = db.notifications.filter(x => x !== null && x !== undefined);
    const monthMap = { "JAN":1, "FEV":2, "MAR":3, "ABR":4, "MAI":5, "JUN":6, "JUL":7, "AGO":8, "SET":9, "OUT":10, "NOV":11, "DEZ":12 };
    db.events.sort((a, b) => {
        if(!a || !b || !a.t || !b.t) return 0;
        const numA = parseInt((a.t.match(/\d+/) || [999])[0]);
        const numB = parseInt((b.t.match(/\d+/) || [999])[0]);
        if (numA !== numB) return numA - numB; 
        const mA = monthMap[a.m] || 0;
        const mB = monthMap[b.m] || 0;
        if (mA !== mB) return mB - mA; 
        const dayA = parseInt((a.d || "0").split('/')[0], 10) || 0;
        const dayB = parseInt((b.d || "0").split('/')[0], 10) || 0;
        return dayB - dayA; 
    });
    // O encerramento das INSCRIÇÕES não encerra mais o EVENTO.
// O evento só passa automaticamente para CLOSED depois
// que terminar o último dia da etapa.
db.events.forEach(e => {

    if (!e || e.status !== "OPEN") return;

    const fimEvento = getEventoEndDate(e);

    if (
        fimEvento &&
        new Date() > fimEvento
    ) {
        e.status = "CLOSED";
    }
});
    if(!db.config) db.config = { phone: '', rerunPass: '', allowAllIDs: false, categories: DEFAULT_CATS };
    db.config.categories = window.DHNDCategories.withEnduro(db.config.categories || DEFAULT_CATS);
    ensureAdminExists();
}

function ensureAdminExists() {
    const hasAdmin =
        Array.isArray(db.users) &&
        db.users.some(
            u => u && u.role === 'ADMIN'
        );

    if (!hasAdmin) {
        console.warn(
            "[SEGURANÇA] Nenhum administrador cadastrado no banco."
        );
    }

    return hasAdmin;
}

// ==========================================================
// CARTEIRINHA DIGITAL POR TEMPORADA
// ==========================================================

// Verifica se a liberação GLOBAL vale para o ano atual
window.isCarteirinhaGlobalLiberada = function() {

    if (!db || !db.config) return false;

    // Nova regra anual
    if (
        Number(db.config.allowAllIDsYear) ===
        Number(SYSTEM_YEAR)
    ) {
        return true;
    }

    // Compatibilidade com a temporada 2026
    // Mantém tudo funcionando exatamente como já está hoje.
    if (
        SYSTEM_YEAR === 2026 &&
        db.config.allowAllIDs === true
    ) {
        return true;
    }

    return false;
};


// Verifica se UM atleta possui carteirinha válida no ano atual
window.isCarteirinhaLiberada = function(user) {

    if (!user) return false;
    if (athleteCalendar?.seasonAccess) {
        return sameAthleteView(athleteCalendar) && user.uid === athleteCalendar.uid &&
            cleanCPF(user.cpf) === athleteCalendar.cpf && athleteCalendar.cardReleased === true;
    }

    // Caso a organização tenha liberado todo mundo
    if (window.isCarteirinhaGlobalLiberada()) {
        return true;
    }

    // Nova regra:
    // a carteirinha precisa ter sido liberada no ano atual.
    if (
        Number(user.cardReleasedYear) ===
        Number(SYSTEM_YEAR)
    ) {
        return true;
    }

    // Compatibilidade somente para 2026.
    // Quem já está liberado hoje NÃO será bloqueado agora.
    if (
        SYSTEM_YEAR === 2026 &&
        user.idReleased === true
    ) {
        return true;
    }

    return false;
};

let pendingSaves = new Set(); let saveTimeout = null;
// A confirmed roster and a scoped durable journal are kept separate from the optimistic UI.
let offlineAuthorityUid = '', localJournal = null, localJournalScope = '', journalDraining = null;
const offlineServerScoring = Object.create(null), offlineScoringView = Object.create(null);
const offlineClone = value => JSON.parse(JSON.stringify(value ?? null));
const offlineRows = value => (Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : []).filter(Boolean);

// A missing persisted UID is supported only when an actual native Firebase account
// has a unique, matching, server-confirmed legacy profile. A conflicting UID or
// duplicate CPF/UID never qualifies. This helper must not call the maintenance gate.
function confirmedOfflineProfile(raw, cpf, uid) {
    const rows=offlineRows(raw);
    const matches=rows.filter(row=>cleanCPF(row.cpf)===cpf);
    if (!uid || !/^\d{11}$/.test(cpf) || matches.length!==1) return null;
    const profile=matches[0];
    if (profile.uid!=null && profile.uid!=='' && profile.uid!==uid) return null;
    if (rows.some(row=>row!==profile && row.uid===uid)) return null;
    return profile;
}

function verifiedOfflineIdentity() {
    if (!maintenanceAppOpened || !loggedUser || typeof offlineAuthorityUid==='undefined' || typeof verifiedLoginIdentity==='undefined') return null;
    const account = auth?.currentUser;
    const cpf = cleanCPF(loggedUser.cpf);
    if (DB_KEY.includes('archive') || !account?.uid ||
        account.uid !== offlineAuthorityUid || account.email?.toLowerCase() !== cpf + '@dhpe.com.br' ||
        (loggedUser.uid && loggedUser.uid !== account.uid) || verifiedLoginIdentity?.uid !== account.uid || verifiedLoginIdentity.cpf !== cpf) return null;
    return confirmedOfflineProfile(rosterState.raw,cpf,account.uid) ? {uid:account.uid,cpf} : null;
}

function offlineTimingActor() {
    const identity=verifiedOfflineIdentity();
    if (!identity || !maintenanceAllowsApp()) return null;
    const profile=confirmedOfflineProfile(rosterState.raw,identity.cpf,identity.uid);
    // Scope the local journal by actual Auth UID without assigning it to a legacy database row.
    return profile?.uid ? profile : profile ? {...profile,uid:identity.uid,offlineLegacy:true} : null;
}

function currentOfflineJournal() {
    const actor = offlineTimingActor();
    if (!actor || !window.DHNDOfflineJournal) return null;
    const key = JSON.stringify([firebaseConfig.projectId, DB_KEY, actor.uid]);
    if (key !== localJournalScope) {
        localJournal = window.DHNDOfflineJournal.create({storage:localStorage, project:firebaseConfig.projectId, root:DB_KEY, uid:actor.uid});
        localJournalScope = key;
    }
    return localJournal;
}

function journalForDisplay() {
    try { return currentOfflineJournal(); } catch (_) { return null; }
}

function hasJournalWork() {
    try { return (currentOfflineJournal()?.pendingCount() || 0) > 0; } catch (_) { return true; }
}
function offlineHasQueuedScoring(moduleName) {
    try {return !!currentOfflineJournal()?.list().some(entry=>entry.plan?.module===moduleName);}
    catch (_) {return true;}
}

function recordOfflineRoster(account) {
    const match=String(account?.email||'').toLowerCase().match(/^(\d{11})@dhpe\.com\.br$/);
    const current=auth?.currentUser;
    const cpf=match?.[1];
    const sameAccount=!!account?.uid && current?.uid===account.uid && current?.email?.toLowerCase()===account.email?.toLowerCase();
    const profile=sameAccount && cpf ? confirmedOfflineProfile(rosterState.raw,cpf,account.uid) : null;
    offlineAuthorityUid=profile ? account.uid : '';
    if (profile && loggedUser && cleanCPF(loggedUser.cpf)===cpf && (!loggedUser.uid || loggedUser.uid===account.uid)) {
        if (verifiedLoginIdentity?.cpf !== cpf || verifiedLoginIdentity?.uid !== account.uid) {
            verifiedLoginIdentity={cpf,uid:account.uid};
        }
        if (!window.dhndMaintenance?.confirmOpenSession?.() && navigator.onLine!==false) void window.dhndMaintenance?.refreshIdentity?.();
    }
}

function overlayOfflineProfile() {
    const actor=offlineTimingActor(), journal=journalForDisplay();
    if (!actor || !journal || !journal.list().some(entry=>entry.plan?.module==='users')) return;
    const rows=offlineRows(journal.overlay('users',rosterState.raw));
    const profile=selectAuthenticatedProfile(rows,cleanCPF(actor.cpf),actor.uid).user;
    if (!profile) return;
    db.users=db.users.map(user=>{
        if(user.uid!==actor.uid) return user;
        const copy={...user,...profile}, key=rosterState.keys.get(user);
        if(key!=null) rosterState.keys.set(copy,key);
        return copy;
    });
    loggedUser=db.users.find(user=>user.uid===actor.uid) || loggedUser;
}

function queueOwnOfflineProfile(fields) {
    try {
        const actor=offlineTimingActor(), journal=currentOfflineJournal();
        if (!actor || !journal) throw new Error('AGUARDE A ATUALIZAÇÃO DE SEU PERFIL ANTES DE SALVAR SEM INTERNET.');
        if (actor.offlineLegacy) throw new Error('O PERFIL ANTIGO PRECISA DO VÍNCULO AO FIREBASE PARA ALTERAR OS DADOS SEM INTERNET.');
        const before=offlineRows(journal.overlay('users',rosterState.raw));
        const after=before.map(user=>user.uid===actor.uid ? {...user,...fields} : user);
        const plan=window.DHNDOfflineJournal.diff('users',before,after,{actorUid:actor.uid,actorCpf:cleanCPF(actor.cpf)});
        if (!plan || !canJournalPlan(plan,actor)) throw new Error('ESTES DADOS PRECISAM DE INTERNET PARA SEREM ALTERADOS.');
        journal.enqueue(plan);
        overlayOfflineProfile(); updateOfflineStatus();
        if (maintenanceOnlineReady() && rosterReady()) void flushOfflineJournal();
        return true;
    } catch (error) {toast(error?.message || 'NÃO FOI POSSÍVEL GUARDAR OS DADOS DO PERFIL.', 'error');return false;}
}

function canJournalPlan(plan, actor) {
    if (!actor || !plan || !Array.isArray(plan.changes)) return false;
    if (plan.module === 'users') return !actor.offlineLegacy && plan.changes.every(change => {
        try {const [uid,cpf]=JSON.parse(change.identity);return uid===actor.uid && cpf===cleanCPF(actor.cpf);} catch (_) {return false;}
    });
    if (plan.module === 'events') return isSuperAdmin(actor);
    if (plan.module === 'tempos') return plan.changes.every(change => {
        try {
            const [evtId]=JSON.parse(change.identity);
            if(!offlineRows(db.events).some(event=>String(event.id)===String(evtId) && event.status!=='CANCELLED')) return false;
            return isSuperAdmin(actor) || (actor.role === 'ORGANIZER' && Object.values(actor.allowedEvts || {}).some(id=>String(id)===String(evtId)));
        } catch (_) {return false;}
    });
    return false;
}

// A ficha individual é confirmada pelo servidor. Esta sessão só consulta
// eventos e tempos pelas regras existentes, sem acesso à lista de atletas.
function sameAthleteView(view) {
    const user = auth?.currentUser;
    return !!view && view === athleteCalendar && view.root === DB_KEY &&
        loggedUser?.role === 'USER' && loggedUser.uid === view.uid && cleanCPF(loggedUser.cpf) === view.cpf &&
        user?.uid === view.uid && user.email?.toLowerCase() === view.cpf + '@dhpe.com.br' &&
        verifiedLoginIdentity?.uid === view.uid && verifiedLoginIdentity.cpf === view.cpf;
}

// Continuação somente da consulta já aberta. Não autoriza edições ou a fila de gravações.
function athleteReadIdentity() {
    const view = athleteCalendar;
    if (!maintenanceAppOpened || !sameAthleteView(view) || view.root.includes('archive') ||
        view.events !== 'ok' || view.tempos !== 'ok') return null;
    return {uid:view.uid, cpf:view.cpf};
}

function stopAthleteRead() {
    const view = athleteCalendar;
    if (!view) return;
    view.request?.abort();
    view.request = null;
    view.started = false;
}

function openAthleteCalendar(uid, cpf, seasonAccess) {
    stopAthleteRead();
    if (activeDatabaseRef) activeDatabaseRef.off('value');
    activeDatabaseRef = null;
    stopRosterSync();
    rosterStatus = 'unavailable';
    offlineAuthorityUid = '';
    for (const key of ['events', 'tempos']) {
        delete offlineServerScoring[key];
        delete offlineScoringView[key];
    }
    athleteCalendar = {root:DB_KEY, uid, cpf, events:'waiting', tempos:'waiting', started:false,
        seasonAccess:seasonAccess && DB_KEY === loginProfileRoot(), cardReleased:null};
    resetOfflineWait();
}

function refreshDataNotice() {
    updateOfflineStatus();
    if (maintenanceAppOpened && currentTab === 'calendar' && maintenanceAllowsApp()) renderContent('calendar');
}

async function readAthleteCalendar() {
    const view = athleteCalendar;
    if (!sameAthleteView(view) || !maintenanceAppOpened || !maintenanceOnlineReady() || view.request) return;
    const request = view.request = new AbortController();
    const current = () => sameAthleteView(view) && view.request === request && maintenanceAppOpened &&
        window.dhndMaintenance.state.allowed && !window.dhndMaintenance.state.offline;
    view.started = true;
    view.events = view.tempos = 'loading';
    resetOfflineWait();
    refreshDataNotice();
    const timeout = setTimeout(() => request.abort(), 12000);
    async function load(name, token) {
        try {
            const path = firebaseConfig.databaseURL + '/' + view.root + '/' + name + '.json';
            const response = await fetch(path + '?auth=' + encodeURIComponent(token), {
                signal:request.signal, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', redirect:'error'
            });
            if (!current()) return;
            if (response.status === 401 || response.status === 403) {
                db[name] = [];
                view[name] = 'denied';
                return;
            }
            if (!response.ok) throw new Error();
            const value = await response.json();
            if (!current() || request.signal.aborted) return;
            if (value !== null && typeof value !== 'object') throw new Error();
            const rows = Object.values(value || {}).filter(item => item != null);
            if (rows.some(item => typeof item !== 'object' || Array.isArray(item) ||
                (name === 'events' && (item.id == null || typeof item.t !== 'string')))) throw new Error();
            db[name] = rows;
            checkDbIntegrity();
            view[name] = 'ok';
        } catch (_) {
            if (current()) view[name] = 'failed';
        } finally {
            if (current() && name === 'events') refreshDataNotice();
        }
    }
    try {
        if (view.seasonAccess) {
            // A função verifica a ficha e a temporada. O cliente não recebe a configuração
            // administrativa nem os documentos dos demais atletas.
            const result = await awaitWithTimeout(accountAction(auth.currentUser, {
                action:'athlete-season', cpf:view.cpf, year:SYSTEM_YEAR
            }), 12000, 'calendar/timeout', 'Consulta pendente');
            if (!current() || request.signal.aborted) return;
            if (result?.year !== SYSTEM_YEAR || typeof result.cardReleased !== 'boolean' ||
                !Array.isArray(result.events) || !Array.isArray(result.results) ||
                result.events.some(e=>!e || e.year!==SYSTEM_YEAR || !Number.isSafeInteger(e.id) || typeof e.t!=='string')) throw new Error();
            const ids = new Set(result.events.map(e=>e.id));
            const times = result.results.map(t=>{
                if (!t || !ids.has(t.evtId) || !/^p\d+$/.test(t.pilot) || typeof t.own!=='boolean') throw new Error();
                // A interface antiga agrupa por cpf. Apenas o próprio piloto recupera o
                // identificador local. Para todos os demais usamos a referência da resposta.
                return {...t, cpf:t.own ? loggedUser.cpf : t.pilot};
            });
            db.events = result.events;
            db.tempos = times;
            checkDbIntegrity();
            recalcRanking();
            view.cardReleased = result.cardReleased;
            view.events = view.tempos = 'ok';
            return;
        }
        const token = await awaitWithTimeout(auth.currentUser.getIdToken(), 8000, 'calendar/auth-timeout', 'Sessão não confirmada');
        if (!token || !current() || request.signal.aborted) return;
        await Promise.all([load('events',token), load('tempos',token)]);
    } catch (error) {
        if (current() && view.seasonAccess) {
            view.cardReleased = null;
            if (['functions/permission-denied','functions/unauthenticated'].includes(error?.code)) {
                db.events = []; db.tempos = []; db.ranking = [];
                view.events = view.tempos = 'denied';
            }
        }
        // O estado final distingue falta de confirmação de uma temporada vazia.
    } finally {
        clearTimeout(timeout);
        if (current()) {
            view.request = null;
            if (view.seasonAccess && view.events !== 'ok') view.cardReleased = null;
            for (const key of ['events','tempos']) if (view[key] === 'loading') view[key] = 'failed';
            view.updated = Date.now();
            if (athleteReadIdentity()) window.dhndMaintenance.confirmOpenSession();
            if (currentTab === 'profile') updateCardLive();
            refreshDataNotice();
            if (['tempos','ranking','race'].includes(currentTab)) {
                if (currentTab !== 'race') populatePublicFilters(currentTab);
                refreshCurrentView();
            }
        }
    }
}

function refreshAthleteCalendarIfNeeded() {
    if (athleteCalendar && !athleteCalendar.request && Date.now() - athleteCalendar.updated > 60000) {
        void readAthleteCalendar();
    }
}

function resetOfflineWait() {
    clearTimeout(offlineWaitTimer);
    offlineWaitTimer = null;
    offlineWaitExpired = false;
}

function calendarEmptyMessage() {
    const status = athleteCalendar?.events;
    if (status === 'denied') return 'O acesso ao calendário não foi autorizado para esta conta.';
    if (status === 'failed') return 'Não foi possível atualizar o calendário.';
    const confirmed = athleteCalendar ? status === 'ok' : Object.hasOwn(offlineScoringView,'events');
    if (confirmed) return 'Nenhum evento cadastrado para ' + SYSTEM_YEAR + '.';
    if (offlineWaitExpired || (!athleteCalendar && rosterStatus === 'unavailable') || navigator.onLine === false) {
        return 'Calendário ainda não confirmado.';
    }
    return 'Carregando calendário…';
}

window.retryOfflineData = function() {
    if (!maintenanceAppOpened || !loggedUser || athleteCalendar?.request) return;
    if (navigator.onLine === false) return toast('VERIFIQUE SUA CONEXÃO.', 'error');
    resetOfflineWait();
    if (!maintenanceOnlineReady()) {
        if (athleteCalendar) athleteCalendar.started = false;
        void window.dhndMaintenance.refreshIdentity();
    } else if (athleteCalendar) {
        void readAthleteCalendar();
    } else {
        startDatabaseSync();
    }
    refreshDataNotice();
};

function updateOfflineStatus() {
    const banner = document.getElementById('offline-sync-banner');
    if (!banner) return;
    const active = window.dhndMaintenance?.state.offline === true;
    let entries = [], inaccessible = false;
    try { entries = currentOfflineJournal()?.list() || []; } catch (_) { inaccessible = true; }
    const conflicts = entries.filter(entry => entry.status !== 'pending').length;
    const pending = entries.length - conflicts;
    const readOnly = !!athleteCalendar;
    const ready = window.dhndMaintenance?.offlineAvailable?.() === true && (readOnly ? !!athleteReadIdentity() :
        Object.hasOwn(offlineScoringView,'events') && Object.hasOwn(offlineScoringView,'tempos'));
    const maintenance = window.dhndMaintenance?.state.enabled;
    const archive = DB_KEY.includes('archive');
    const failed = readOnly ? ['failed','denied'].includes(athleteCalendar.events) ||
        (!athleteCalendar.request && ['failed','denied'].includes(athleteCalendar.tempos)) : rosterStatus === 'unavailable';
    const waiting = maintenanceAppOpened && !active && !ready && !maintenance && !archive && !failed;
    if (!waiting) resetOfflineWait();
    else if (!offlineWaitTimer && !offlineWaitExpired) {
        offlineWaitTimer = setTimeout(() => {
            offlineWaitTimer = null;
            offlineWaitExpired = true;
            refreshDataNotice();
        }, 15000);
    }
    const retry = banner.querySelector('[data-retry-offline]');
    if (retry) retry.hidden = !maintenanceAppOpened || active || ready || !!athleteCalendar?.request ||
        !(failed || offlineWaitExpired);
    let message;
    if (active) message = readOnly ? 'SEM INTERNET · consulta dos dados carregados.' : 'SEM INTERNET · trabalhando com os dados carregados.';
    else if (maintenance) message = 'MANUTENÇÃO ATIVA · modo offline indisponível.';
    else if (ready) message = readOnly ? 'PRONTO PARA CONSULTA OFFLINE.' : 'PRONTO PARA USO OFFLINE.';
    else if (failed && athleteCalendar?.events === 'ok') message = 'CALENDÁRIO CARREGADO · tempos não confirmados.';
    else if (failed || offlineWaitExpired) message = 'MODO ONLINE · dados offline não confirmados.';
    else if (archive) message = 'TEMPORADA ARQUIVADA · consulta online.';
    else message = 'ATUALIZANDO DADOS…';
    banner.hidden = !maintenanceAppOpened;
    const warning = active || pending || conflicts || inaccessible || failed || offlineWaitExpired;
    banner.style.background = warning ? '#fff3cd' : ready ? '#e7f6ec' : '#f1f5f9';
    banner.style.color = warning ? '#603a00' : ready ? '#146c38' : '#425166';
    const text = banner.querySelector('[data-offline-message]');
    if (text) text.textContent = message + ' ' +
        (pending ? `${pending} alteração(ões) guardada(s) neste aparelho, aguardando confirmação. ` : '') +
        (conflicts ? `${conflicts} pendência(s) precisam de conferência: o servidor foi preservado. ` : '') +
        (inaccessible ? 'Não foi possível ler as pendências deste aparelho. ' : '');
    const backup = banner.querySelector('button');
    if (backup) backup.hidden = !entries.length;
}

window.exportOfflinePending = function() {
    try {
        const entries = currentOfflineJournal()?.list() || [];
        if (!entries.length) return;
        const file = new Blob([JSON.stringify({version:1,season:SYSTEM_YEAR,entries},null,2)], {type:'application/json'});
        const url = URL.createObjectURL(file), a = document.createElement('a');
        a.href=url; a.download='DH-ND-pendencias-'+SYSTEM_YEAR+'.json'; a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch (_) { toast('NÃO FOI POSSÍVEL EXPORTAR AS PENDÊNCIAS.', 'error'); }
};

function captureOfflineScoring(data) {
    if (navigator.onLine === false || offlineDraftMode()) return;
    for (const moduleName of ['events','tempos']) {
        if (!persistScoringModule.pendingWrites?.has(DB_KEY+'/'+moduleName)) offlineServerScoring[moduleName] = offlineClone(data[moduleName] ?? null);
    }
    const journal = journalForDisplay();
    if (journal) for (const moduleName of ['events','tempos']) data[moduleName] = journal.overlay(moduleName, data[moduleName]);
}

function captureOfflineView() {
    for (const name of ['events','tempos']) if (Object.hasOwn(offlineServerScoring,name)) offlineScoringView[name] = offlineClone(db[name]);
}

function offlineConfirmedTimes() {
    return Object.hasOwn(offlineServerScoring,'tempos') ? offlineRows(offlineServerScoring.tempos) : db.tempos;
}

function offlineQueuedResult(record) {
    const identity = window.DHNDOfflineJournal?.identity('tempos',record);
    if (!identity) return false;
    try {return !!currentOfflineJournal()?.list().some(entry=>entry.plan?.module==='tempos' && entry.plan.changes.some(change=>change.identity===identity));}
    catch (_) {return false;}
}

function queueScoringDraft(moduleName, records) {
    try {
        const actor = offlineTimingActor(), journal = currentOfflineJournal();
        if (!actor || !journal || !Object.hasOwn(offlineScoringView,moduleName)) throw new Error('AGUARDE O CARREGAMENTO DOS DADOS ANTES DE SALVAR SEM CONEXÃO.');
        const plan = window.DHNDOfflineJournal.diff(moduleName, offlineScoringView[moduleName], records, {actorUid:actor.uid,actorCpf:cleanCPF(actor.cpf)});
        if (!plan || !canJournalPlan(plan,actor)) throw new Error('NÃO É POSSÍVEL GUARDAR ESTA ALTERAÇÃO SEM CONEXÃO. MANTENHA OS CAMPOS E TENTE ONLINE.');
        journal.enqueue(plan);
        db[moduleName]=offlineRows(offlineClone(records));
        offlineScoringView[moduleName]=offlineClone(db[moduleName]);
        updateOfflineStatus();
        if (maintenanceOnlineReady() && rosterReady()) void flushOfflineJournal();
        return true;
    } catch (error) {
        if (Object.hasOwn(offlineScoringView,moduleName)) db[moduleName]=offlineClone(offlineScoringView[moduleName]);
        toast(error?.message || 'NÃO FOI POSSÍVEL GUARDAR A ALTERAÇÃO NESTE APARELHO.', 'error');
        return false;
    }
}

async function flushOfflineJournal() {
    if (journalDraining || !maintenanceOnlineReady() || !rosterReady()) return journalDraining;
    const actor = offlineTimingActor(), journal = journalForDisplay();
    if (!actor || !journal || !journal.pendingCount()) {updateOfflineStatus();return;}
    const root=DB_KEY, uid=actor.uid;
    const stillAuthorized = plan => DB_KEY===root && auth?.currentUser?.uid===uid && maintenanceOnlineReady() && rosterReady() && canJournalPlan(plan,offlineTimingActor()) &&
        (plan.module!=='tempos' || plan.changes.every(change=> {
            try {const [id]=JSON.parse(change.identity);return offlineRows(offlineServerScoring.events).some(event=>String(event.id)===String(id) && event.status!=='CANCELLED');} catch (_) {return false;}
        }));
    journalDraining = (async()=>{
        if(journal.list().some(entry=>entry.status==='pending'&&entry.plan?.module==='tempos')) {
            const eventSnapshot=await awaitWithTimeout(database.ref(root+'/events').get(),12000,'offline/event-read','Etapas aguardando confirmação');
            if (!maintenanceOnlineReady() || !rosterReady() || auth?.currentUser?.uid!==uid || DB_KEY!==root) return {synced:0,conflicts:0};
            offlineServerScoring.events=offlineClone(eventSnapshot.val());
            db.events=offlineRows(journal.overlay('events',offlineServerScoring.events));
        }
        return journal.replay({canSync:stillAuthorized, transaction:async(moduleName, update)=>{
        if (!maintenanceOnlineReady() || !rosterReady() || auth?.currentUser?.uid!==uid || DB_KEY!==root) return {committed:false};
        const ref=database.ref(root+'/'+moduleName);
        await awaitWithTimeout(ref.get(),12000,'offline/read-timeout','Sincronização pendente');
        if (!maintenanceOnlineReady() || !rosterReady() || auth?.currentUser?.uid!==uid || DB_KEY!==root) return {committed:false};
        const result=await awaitWithTimeout(ref.transaction(update,undefined,false),20000,'offline/write-timeout','Confirmação pendente');
        if (result?.committed && DB_KEY===root && auth?.currentUser?.uid===uid && moduleName!=='users') offlineServerScoring[moduleName]=offlineClone(result.snapshot.val());
        return result;
        }});
    })().then(result=>{
        if (DB_KEY!==root || auth?.currentUser?.uid!==uid) return;
        for (const moduleName of ['events','tempos']) if (Object.hasOwn(offlineServerScoring,moduleName)) db[moduleName]=offlineRows(journal.overlay(moduleName,offlineServerScoring[moduleName]));
        checkDbIntegrity(); captureOfflineView(); cacheDatabase(); refreshCurrentView();
        if (result.synced && rosterConnected && maintenanceOnlineReady()) void confirmRosterFromFirebase();
        if (result.synced) toast(`${result.synced} ALTERAÇÃO(ÕES) CONFIRMADA(S) NO FIREBASE!`);
        if (result.conflicts) toast('HÁ ALTERAÇÕES QUE PRECISAM DE CONFERÊNCIA. AS PENDÊNCIAS FORAM PRESERVADAS.', 'error');
    }).catch(()=>{}).finally(()=>{journalDraining=null;updateOfflineStatus();});
    return journalDraining;
}
function awaitWithTimeout(promise, milliseconds, code, message) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Object.assign(new Error(message), {code})), milliseconds);
        Promise.resolve(promise).then(value => {
            clearTimeout(timer); resolve(value);
        }, error => {
            clearTimeout(timer); reject(error);
        });
    });
}
async function persistScoringModule(moduleName, records) {
    if (window.dhndMaintenance && !window.dhndMaintenance.guard()) throw Object.assign(new Error('APP EM MANUTENÇÃO'), {code:'maintenance/blocked'});
    if (DB_KEY.includes('archive')) throw Object.assign(new Error('Temporada histórica protegida'), {code:'save/archive'});
    if (!['events', 'tempos'].includes(moduleName)) throw new Error('Módulo de gravação inválido');
    if (typeof offlineDraftMode==='function' && (offlineDraftMode() || (typeof hasJournalWork==='function' && hasJournalWork()))) {
        if (queueScoringDraft(moduleName,records)) return {queued:true};
        throw Object.assign(new Error('Não foi possível guardar a alteração'),{code:'offline/storage'});
    }
    if (!database || !auth || !auth.currentUser || !navigator.onLine || (typeof maintenanceOnlineReady==='function' && !maintenanceOnlineReady())) {
        throw Object.assign(new Error('Entre online para gravar'), {code:'save/not-connected'});
    }
    const season = DB_KEY, uid = auth.currentUser.uid, target = season + '/' + moduleName;
    const signature = JSON.stringify(records);
    const writes = persistScoringModule.pendingWrites || (persistScoringModule.pendingWrites = new Map());
    let pending = writes.get(target);
    if (!pending) {
        const connected = database.ref('.info/connected');
        await new Promise((resolve, reject) => {
            let finished = false;
            const finish = error => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                connected.off('value', onValue);
                if (error) reject(error); else resolve();
            };
            const onValue = snapshot => { if (snapshot.val() === true) finish(); };
            const timer = setTimeout(() => finish(Object.assign(new Error('Firebase sem conexão confirmada'), {code:'save/connection-timeout'})), 8000);
            try { connected.on('value', onValue, error => finish(error)); }
            catch (error) { finish(error); }
        });
        if (window.dhndMaintenance && !window.dhndMaintenance.guard()) throw Object.assign(new Error('APP EM MANUTENÇÃO'), {code:'maintenance/blocked'});
        if (!auth.currentUser || auth.currentUser.uid !== uid || DB_KEY !== season || !navigator.onLine) {
            throw Object.assign(new Error('A sessão ou a conexão mudou durante a gravação'), {code:'save/not-connected'});
        }
        pending = writes.get(target);
        if (!pending) {
            const payload = JSON.parse(signature);
            pending = {signature, uid, timedOut:false, promise:Promise.resolve().then(() => {
                if (window.dhndMaintenance && !window.dhndMaintenance.guard()) throw Object.assign(new Error('APP EM MANUTENÇÃO'), {code:'maintenance/blocked'});
                if (!auth.currentUser || auth.currentUser.uid !== uid || DB_KEY !== season || !navigator.onLine) {
                    throw Object.assign(new Error('A sessão ou a conexão mudou durante a gravação'), {code:'save/not-connected'});
                }
                return database.ref(target).set(payload);
            })};
            writes.set(target, pending);
            const current = pending;
            const release = () => { if (writes.get(target) === current) writes.delete(target); };
            pending.promise.then(() => {
                release();
                if (DB_KEY === season && auth.currentUser && auth.currentUser.uid === uid) {
                    db[moduleName] = payload;
                    if(typeof captureOfflineView==='function') {offlineServerScoring[moduleName]=offlineClone(payload);captureOfflineView();}
                    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (_) {}
                    try { if (typeof refreshCurrentView === 'function') refreshCurrentView(); } catch (_) {}
                    if (current.timedOut) toast('A GRAVAÇÃO ANTERIOR FOI CONFIRMADA. CONFIRA A LISTA ANTES DE SALVAR NOVAMENTE.');
                }
            }, release);
        }
    }
    if (pending.uid !== uid || pending.signature !== signature) {
        throw Object.assign(new Error('Existe uma gravação anterior aguardando confirmação'), {code:'save/pending'});
    }
    try {
        await awaitWithTimeout(pending.promise, 20000, 'save/timeout', 'O servidor ainda não confirmou a gravação');
    } catch (error) {
        if (error.code === 'save/timeout') pending.timedOut = true;
        throw error;
    }
}
window.saveDB = function(moduleName = null, rosterOptions) {
    const modules = moduleName ? (Array.isArray(moduleName) ? moduleName : [moduleName]) : ['events', 'tempos', 'config', 'notifications', 'auditLog', 'x1_duels'];
    if (modules.includes('users')) {
        return saveRosterChanges(rosterOptions || {}).then(saved => {
            const others = modules.filter(name => name !== 'users');
            if (saved && others.length) window.saveDB(others);
            return saved;
        });
    }
    if (!maintenanceAllowsApp() || DB_KEY.includes('archive')) return;
    if (typeof offlineDraftMode==='function' && offlineDraftMode()) {
        const scoring=modules.filter(name=>['events','tempos'].includes(name));
        const saved=scoring.every(name=>queueScoringDraft(name,db[name]));
        if (modules.some(name=>!['events','tempos'].includes(name))) toast('ESTA OPERAÇÃO PRECISA DE INTERNET PARA SER CONFIRMADA.', 'error');
        return saved && scoring.length===modules.length;
    }
    cacheDatabase();
    if (!database) return;
    modules.forEach(name => pendingSaves.add(name));
    if(saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        if (window.dhndMaintenance && !window.dhndMaintenance.guard()) { pendingSaves.clear(); return; }
        const modulesToSave = [...pendingSaves];
        pendingSaves.clear();
        const otherUpdates = {};
        modulesToSave.forEach(name => {
            if (db[name] === undefined) return;
            if (name === 'events' || name === 'tempos') {
                persistScoringModule(name, db[name]).catch(error => {
                    console.warn('[SAVE] Gravação de ' + name + ' falhou:', error.code || error.message);
                    const uncertain = error.code === 'save/timeout' || error.code === 'save/pending';
                    toast(uncertain ? 'A GRAVAÇÃO AINDA NÃO FOI CONFIRMADA E PODE CONCLUIR QUANDO A CONEXÃO VOLTAR.' : 'NÃO FOI POSSÍVEL GRAVAR ' + (name === 'events' ? 'OS EVENTOS' : 'OS TEMPOS') + ' NO SERVIDOR.', 'error');
                });
            } else {
                otherUpdates['/' + DB_KEY + '/' + name] = db[name];
            }
        });
        if (Object.keys(otherUpdates).length) {
            if (typeof maintenanceOnlineReady==='function' && !maintenanceOnlineReady()) return;
            database.ref().update(otherUpdates).catch(error => console.warn('[SAVE] Dados auxiliares não foram gravados:', error.code || error.message));
        }
    }, 250);
};

let activeDatabaseRef = null;
let rosterConnectionRef = null, rosterConnectionListener = null;
let rosterConnected = false;
let rosterStatus = 'loading';
let rosterReadNumber = 0;
let rosterState = window.DHNDRoster.capture(db.users);
db.users = rosterState.users;

function rosterReady() {
    return rosterConnected && navigator.onLine !== false && rosterStatus === 'current';
}

function refreshRosterPanel() {
    if (currentTab === 'adm' && currentAdmSection === 'users-edit' &&
        document.getElementById('adm-panel-real')?.style.display === 'block') {
        filterPilots('edit-user', true);
    }
}

function cacheDatabase() {
    if (athleteCalendar) return;
    // Rascunhos locais de cadastros não entram no cache antes de o Firebase confirmar.
    try {
        const snapshot={...db, users:Object.values(rosterState.raw || {}).filter(Boolean)};
        if (typeof hasJournalWork==='function' && (hasJournalWork() || offlineDraftMode())) {
            for(const name of ['events','tempos']) if(Object.hasOwn(offlineServerScoring,name)) snapshot[name]=offlineRows(offlineServerScoring[name]);
        }
        localStorage.setItem(DB_KEY, JSON.stringify(snapshot));
    }
    catch (_) {}
}

function replaceRoster(rawUsers) {
    rosterState = window.DHNDRoster.capture(rawUsers);
    db.users = rosterState.users;
    if (!loggedUser || DB_KEY.includes('archive')) return;
    const uid = auth?.currentUser?.uid || loggedUser.uid;
    const cpf = cleanCPF(loggedUser.cpf);
    const current = uid
        ? selectAuthenticatedProfile(db.users, cpf, uid).user
        : db.users.find(user => cleanCPF(user.cpf) === cpf);
    if (current) {
        loggedUser = current;
        updateSessionStorage();
    }
    if (verifiedLoginIdentity?.serverAdmin && (current?.role !== 'ORGANIZER' ||
        current.uid !== verifiedLoginIdentity.uid || !confirmedOfflineProfile(rawUsers, cpf, uid))) {
        revokeServerAdmin();
    }
}

function stopRosterSync() {
    ++rosterReadNumber;
    // A manutenção observa a mesma referência. Desligar apenas este observador.
    if (rosterConnectionRef && rosterConnectionListener) rosterConnectionRef.off('value', rosterConnectionListener);
    rosterConnectionListener = null;
    rosterConnectionRef = null;
    rosterConnected = false;
    rosterStatus = 'loading';
}

async function confirmRosterFromFirebase() {
    if (!activeDatabaseRef || !rosterConnected || !maintenanceAllowsApp()) return false;
    const root = DB_KEY;
    const account = auth?.currentUser;
    const sameAccount = () => (auth?.currentUser?.uid || '') === (account?.uid || '') &&
        String(auth?.currentUser?.email || '').toLowerCase() === String(account?.email || '').toLowerCase();
    const readNumber = ++rosterReadNumber;
    const stillCurrent = () => rosterReadNumber === readNumber && rosterConnected && navigator.onLine !== false &&
        DB_KEY === root && maintenanceAllowsApp() && sameAccount();
    rosterStatus = 'loading';
    refreshRosterPanel();
    const controller = new AbortController();
    try {
        const token = account
            ? await awaitWithTimeout(account.getIdToken(), 8000, 'roster/auth-timeout', 'Sessão ainda não confirmada')
            : '';
        if (!stillCurrent()) return false;
        const endpoint = firebaseConfig.databaseURL + '/' + root + '/users.json' + (token ? '?auth=' + encodeURIComponent(token) : '');
        const rawUsers = await awaitWithTimeout(fetch(endpoint, {
            cache:'no-store', referrerPolicy:'no-referrer', signal:controller.signal
        }).then(response => {
            if (!response.ok) throw new Error('Cadastro indisponível');
            return response.json();
        }), 12000, 'roster/read-timeout', 'Cadastro ainda não sincronizado');
        if (!stillCurrent()) return false;
        replaceRoster(rawUsers);
        rosterStatus = 'current';
        if (typeof recordOfflineRoster==='function') {
            recordOfflineRoster(account);
            overlayOfflineProfile();
            const journal=journalForDisplay();
            if(journal) for(const name of ['events','tempos']) if(Object.hasOwn(offlineServerScoring,name)) db[name]=offlineRows(journal.overlay(name,offlineServerScoring[name]));
            captureOfflineView(); updateOfflineStatus();
            if (maintenanceOnlineReady()) void flushOfflineJournal();
        }
        cacheDatabase();
    } catch (_) {
        if (!stillCurrent()) return false;
        rosterStatus = 'unavailable';
        updateOfflineStatus();
    } finally {
        controller.abort();
    }
    refreshCurrentView();
    return rosterStatus === 'current';
}

async function saveRosterChanges(options) {
    const fail = message => {
        if (!options.quiet) toast(message, 'error');
        return false;
    };
    const rejectLocalEdits = () => {
        replaceRoster(rosterState.raw);
        refreshCurrentView();
    };
    const uid = auth?.currentUser?.uid || '';
    const cpf = loggedUser ? cleanCPF(loggedUser.cpf) : '';
    if (!database || !maintenanceAllowsApp() || (typeof maintenanceOnlineReady==='function' && !maintenanceOnlineReady()) || DB_KEY.includes('archive') || !rosterReady() || (!uid && !cpf)) {
        rejectLocalEdits();
        return fail('AGUARDE O FIREBASE ATUALIZAR OS CADASTROS ANTES DE SALVAR.');
    }
    const root = DB_KEY;
    const ref = database.ref(root + '/users');
    const registration = options.registration;
    const plan = registration ? null : window.DHNDRoster.plan(rosterState, db.users, {...options, createKey:options.create ? ref.push().key : null});
    if (plan?.invalid) {
        rejectLocalEdits();
        return fail('O CADASTRO MUDOU OU NÃO ESTÁ DISPONÍVEL. ATUALIZE A TELA E TENTE NOVAMENTE.');
    }
    if (plan && !plan.changes.length && !plan.create && !plan.remove && !plan.restore) return true;
    const sameSession = () => DB_KEY === root && maintenanceAllowsApp() && (typeof maintenanceOnlineReady!=='function' || maintenanceOnlineReady()) && rosterConnected && navigator.onLine !== false &&
        (uid ? auth?.currentUser?.uid === uid : !auth?.currentUser && loggedUser && cleanCPF(loggedUser.cpf) === cpf);
    try {
        // Carrega o nó no SDK antes da transação, que pode começar sem dados locais.
        await awaitWithTimeout(ref.get(), 12000, 'roster/read-timeout', 'Cadastro ainda não sincronizado');
        if (!sameSession()) throw new Error('Sessão ou conexão mudou');
        let confirmedEvent;
        if (registration) {
            if (!manualRegistrationAccount(registration.eventId)) return fail('SEM PERMISSÃO PARA ESTA ETAPA.');
            const snapshot = await awaitWithTimeout(database.ref(root + '/events').get(), 12000,
                'registration/event-timeout', 'Etapa ainda não confirmada');
            confirmedEvent = manualRegistrationEvent(registration.eventId, snapshot.val());
            if (!sameSession() || !confirmedEvent) return fail('ETAPA INDISPONÍVEL PARA INSCRIÇÕES.');
            if (loggedUser.role === 'ORGANIZER' && !assignedToRegistrationEvent(loggedUser, registration.eventId)) {
                if (await window.dhndMaintenance.confirmAdminAccess() !== true || !sameSession()) {
                    return fail('SEM PERMISSÃO PARA ESTA ETAPA.');
                }
            }
        }
        const transaction = ref.transaction(current => {
            if (!sameSession()) return;
            if (registration) return applyManualRegistration(current, registration, confirmedEvent, cpf, uid);
            return window.DHNDRoster.apply(current, plan);
        }, undefined, false);
        const result = await awaitWithTimeout(transaction, 20000, 'roster/write-timeout', 'Gravação ainda sem confirmação');
        if (!result.committed) {
            if (DB_KEY === root) {
                rejectLocalEdits();
                void confirmRosterFromFirebase();
            }
            return fail('O CADASTRO MUDOU EM OUTRO DISPOSITIVO. CONFIRA A LISTA ATUALIZADA ANTES DE TENTAR NOVAMENTE.');
        }
        if (!sameSession()) return false;
        if (registration) {
            replaceRoster(result.snapshot.val());
            cacheDatabase();
            refreshCurrentView();
        }
        return true;
    } catch (error) {
        if (DB_KEY === root) {
            rejectLocalEdits();
            void confirmRosterFromFirebase();
        }
        return fail(error?.code === 'roster/write-timeout'
            ? 'A GRAVAÇÃO AINDA NÃO FOI CONFIRMADA. CONFIRA O CADASTRO ANTES DE TENTAR NOVAMENTE.'
            : 'NÃO FOI POSSÍVEL CONFIRMAR A GRAVAÇÃO DO CADASTRO. TENTE NOVAMENTE COM A CONEXÃO ATIVA.');
    }
}

function startDatabaseSync() {
    if (athleteCalendar || !database || !maintenanceAllowsApp()) return;
    if (activeDatabaseRef) activeDatabaseRef.off('value');
    stopRosterSync();
    const root = DB_KEY;
    const rootRef = database.ref(root);
    const connection = database.ref('.info/connected');
    activeDatabaseRef = rootRef;
    rosterConnectionRef = connection;
    rootRef.on('value', snapshot => {
        if (activeDatabaseRef !== rootRef || DB_KEY !== root || !maintenanceAllowsApp()) return;
        if (typeof offlineDraftMode==='function' && offlineDraftMode()) return;
        const data = snapshot.val() || {};
        if (typeof captureOfflineScoring==='function') captureOfflineScoring(data);
        const writes = persistScoringModule.pendingWrites;
        for (const moduleName of ['events', 'tempos']) {
            if (writes && writes.has(root + '/' + moduleName)) data[moduleName] = db[moduleName];
        }
        const rawUsers = data.users;
        data.users = db.users;
        db = data;
        if (rosterReady()) replaceRoster(rawUsers);
        checkDbIntegrity();
        if (typeof captureOfflineView==='function') {overlayOfflineProfile();captureOfflineView();updateOfflineStatus();}
        cacheDatabase();
        refreshCurrentView();
        atualizarBadgeNotificacoes();
        if (window.liveTimingWindow && !window.liveTimingWindow.closed && typeof gatherAndPushData === 'function') {
            gatherAndPushData(window.liveTimingWindow);
        }
    }, error => {
        if (activeDatabaseRef !== rootRef) return;
        activeDatabaseRef = null;
        stopRosterSync();
        rosterStatus = 'unavailable';
        refreshDataNotice();
        refreshRosterPanel();
        console.warn('[DB] Sincronização indisponível:', error.code || 'erro de leitura');
    });
    rosterConnectionListener = snapshot => {
        if (rosterConnectionRef !== connection || DB_KEY !== root) return;
        const connected = snapshot.val() === true;
        if (connected === rosterConnected) return;
        rosterConnected = connected;
        if (connected) void confirmRosterFromFirebase();
        else {
            ++rosterReadNumber;
            rosterStatus = 'offline';
            refreshRosterPanel();
        }
    };
    connection.on('value', rosterConnectionListener);
}

window.addEventListener('offline', () => {
    ++rosterReadNumber;
    rosterStatus = 'offline';
    refreshRosterPanel();
    if(typeof updateOfflineStatus==='function') updateOfflineStatus();
});
window.addEventListener('online', () => { if (rosterConnected) void confirmRosterFromFirebase(); });
window.setInterval(()=>{
    if (!maintenanceOnlineReady() || !rosterReady() || !loggedUser) return;
    try {if(currentOfflineJournal()?.list().some(entry=>entry.status==='pending')) void flushOfflineJournal();} catch (_) {}
},15000);
window.addEventListener('pagehide', () => setMasterPasswordVisible(false));
document.addEventListener('visibilitychange', () => {
    if (document.hidden) setMasterPasswordVisible(false);
    if (document.visibilityState === 'visible' && rosterConnected) void confirmRosterFromFirebase();
    if (document.visibilityState === 'visible') refreshAthleteCalendarIfNeeded();
});
if (database) startDatabaseSync();
if (auth) auth.onAuthStateChanged(account => {
    if (currentTab==='profile') clearProfileRecoveryKey();
    setMasterPasswordVisible(false);
    if (verifiedLoginIdentity?.serverAdmin && (account?.uid !== verifiedLoginIdentity.uid ||
        account.email?.toLowerCase() !== verifiedLoginIdentity.cpf + '@dhpe.com.br')) {
        revokeServerAdmin();
    }
    if (athleteCalendar) {
        if (!sameAthleteView(athleteCalendar)) {
            stopAthleteRead();
            db.events = [];
            db.tempos = [];
            athleteCalendar.events = athleteCalendar.tempos = 'waiting';
            athleteCalendar.cardReleased = null;
            updateOfflineStatus();
        }
        return;
    }
    if (!maintenanceAllowsApp()) return;
    if (!activeDatabaseRef) startDatabaseSync();
    else if (rosterConnected) void confirmRosterFromFirebase();
});

function sessionProfileForStorage(profile) {
    const safe = {...profile};
    for (const field of ['pass', 'password', 'senha', 'temporaryPassword', 'temporaryCode', 'recoveryKey', 'resetCode']) {
        delete safe[field];
    }
    return safe;
}

function updateSessionStorage() {
    try {
        const store = localStorage.getItem(SESS_KEY) ? localStorage : sessionStorage;
        store.setItem(SESS_KEY, JSON.stringify(sessionProfileForStorage(loggedUser)));
    } catch (_) {}
}

function refreshCurrentView() {
    if (!maintenanceAllowsApp()) return;
    window.DHNDDirectDesk?.refresh();
    let filter = 'ALL'; const filterEl = document.getElementById('filter-evt-ranking');
    if(filterEl) filter = filterEl.value; 
    
    let filterReg = 'ALL'; const filterRegEl = document.getElementById('filter-region-ranking');
    if(filterRegEl) filterReg = filterRegEl.value;
    
    recalcRanking(filter, filterReg);
    
    if(currentTab === 'tempos') renderContent('tempos'); 
    if(currentTab === 'ranking') renderContent('ranking'); 
    if(currentTab === 'calendar') renderContent('calendar');
    if(currentTab === 'race') window.renderModoCorrida();
    if(currentTab === 'profile') { updateCardLive(); loadProfileData(); }
    
    // ATUALIZA A TELA DO X1
    if(currentTab === 'x1') renderX1List('ALL');
    
    if(currentTab === 'adm' && document.getElementById('adm-panel-real').style.display === 'block') {
        if(currentAdmSection === 'results') renderAdmResults();
        if(currentAdmSection === 'financial') renderInscriptions(); if(currentAdmSection === 'users-edit') filterPilots('edit-user', true);
        if(currentAdmSection === 'events') renderAdmEvents(); if(currentAdmSection === 'cats') renderAdmCategories();
        if(currentAdmSection === 'organizer') renderOrgList();
        if(currentAdmSection === 'config-global') filterPilots('cfg-search', true); if(currentAdmSection === 'audit') renderAuditLog();

        // ATUALIZA O PAINEL DE APROVAÇÃO DO X1
        if(currentAdmSection === 'x1-admin') window.renderAdmX1List();
    }
}

// ==========================================================
// 5. AUDITORIA E NOTIFICAÇÕES
// ==========================================================
window.logAction = function(desc) {
    if (!db.auditLog) db.auditLog = [];
    let authorName = loggedUser ? loggedUser.nome : "SISTEMA"; let authorRole = loggedUser ? (isSuperAdmin(loggedUser) ? 'SUPER-ADM' : loggedUser.role) : "";
    db.auditLog.push({ id: Date.now() + Math.random().toString(36).substr(2, 5), date: new Date().toISOString(), author: `${authorName} (${authorRole})`, desc: desc });
    if(db.auditLog.length > 500) db.auditLog = db.auditLog.slice(db.auditLog.length - 500); saveDB('auditLog');
};

function ensureAuditUI() {
    const menu = document.getElementById('adm-menu');
    if(menu && !document.getElementById('btn-adm-audit')) {
        menu.insertAdjacentHTML('beforeend', `<div class="adm-dash-btn" id="btn-adm-audit" onclick="openAdmSection('audit')" style="border-color:#8b5cf6;"><i class="fas fa-clipboard-list" style="color:#8b5cf6"></i><span>AUDITORIA (LOG)</span></div>`);
    }
    
    // 👇 O TRATOR: Remove o HTML velho em cache para dar lugar ao novo botão 👇
    const oldPanel = document.getElementById('adm-sec-audit');
    if(oldPanel) oldPanel.remove();

    const panel = document.getElementById('adm-panel-real');
    if(panel) {
        panel.insertAdjacentHTML('beforeend', `<div id="adm-sec-audit" class="adm-section" style="display:none"><div style="background:white; border:1px solid #ddd; padding:10px; border-radius:8px;"><b style="color:var(--pe-blue); font-size:12px; display:flex; align-items:center; gap:5px;"><i class="fas fa-clipboard-list"></i> HISTÓRICO DO SISTEMA</b><p style="font-size:10px; color:#666; margin-top:5px; margin-bottom:10px;">Monitoramento de ações realizadas por Organizadores e Administradores.</p><button onclick="window.limparAuditoriaOrganizador()" style="background:#d50000; color:white; border:none; padding:8px 10px; border-radius:4px; font-size:11px; font-weight:bold; cursor:pointer; margin-bottom:10px; width:100%; box-shadow:0 2px 4px rgba(0,0,0,0.1);"><i class="fas fa-trash-alt"></i> APAGAR REGISTROS DA TELA</button><select id="adm-audit-filter" class="input-field" style="margin-bottom: 10px; font-size: 11px; padding: 8px; font-weight: bold; border-color: #8b5cf6; color: var(--pe-blue);" onchange="renderAuditLog()"><option value="ALL">TODOS OS ORGANIZADORES (GERAL)</option></select><div id="adm-audit-list" style="max-height:400px; overflow-y:auto; border:1px solid #eee; padding:5px; border-radius:5px; background:#f8fafc; font-size:11px;"></div></div><button class="btn" style="background:#333; margin-top:20px" onclick="backToAdmMenu()">VOLTAR</button></div>`);
    }
}

window.renderAuditLog = function() {
    const listDiv = document.getElementById('adm-audit-list'); const filterSelect = document.getElementById('adm-audit-filter'); if(!listDiv) return;
    if(!db.auditLog || db.auditLog.length === 0) listDiv.innerHTML = '<div style="text-align:center; padding:20px; color:#999;">Nenhum registro de auditoria encontrado.</div>';
    if(filterSelect) filterSelect.style.display = 'block'; let currentFilter = filterSelect ? filterSelect.value : 'ALL';
    if(filterSelect) {
        let logAuthors = db.auditLog ? db.auditLog.map(log => log.author).filter(Boolean) : [];
        let currentOrgs = db.users.filter(u => u.role === 'ORGANIZER' || u.role === 'ADMIN' || isSuperAdmin(u)).map(u => `${u.nome} (${isSuperAdmin(u) ? 'SUPER-ADM' : u.role})`);
        const uniqueAuthors = [...new Set([...logAuthors, ...currentOrgs])].sort();
        filterSelect.replaceChildren();
        const allAuthorsOption = document.createElement('option');
        allAuthorsOption.value = 'ALL';
        allAuthorsOption.textContent = 'TODOS OS ORGANIZADORES (GERAL)';
        filterSelect.appendChild(allAuthorsOption);
        uniqueAuthors.forEach(author => {
            const option = document.createElement('option');
            option.value = author;
            option.textContent = author;
            filterSelect.appendChild(option);
        });
        if (uniqueAuthors.includes(currentFilter) || currentFilter === 'ALL') filterSelect.value = currentFilter; else { currentFilter = 'ALL'; filterSelect.value = 'ALL'; }
    }
    let filteredLogs = db.auditLog || []; if (currentFilter !== 'ALL') filteredLogs = filteredLogs.filter(log => log.author === currentFilter);
    const sorted = [...filteredLogs].sort((a,b) => new Date(b.date) - new Date(a.date));
    if(sorted.length === 0) { listDiv.innerHTML = '<div style="text-align:center; padding:20px; color:#999;">Nenhum registro encontrado para este organizador.</div>'; return; }
    listDiv.replaceChildren();
    sorted.forEach(log => {
        const row = document.createElement('div');
        row.style.cssText = 'padding:10px; border-bottom:1px solid #e2e8f0; margin-bottom:5px; background:white; border-radius:6px; box-shadow:0 1px 3px rgba(0,0,0,0.05); position:relative;';
        const header = document.createElement('div');
        header.style.cssText = 'font-size:9px; color:#94a3b8; margin-bottom:4px; display:flex; justify-content:space-between; padding-right:25px;';
        const date = document.createElement('span');
        const parsedDate = new Date(log.date);
        date.textContent = Number.isNaN(parsedDate.getTime()) ? '' : parsedDate.toLocaleString('pt-BR');
        const author = document.createElement('b');
        author.style.color = 'var(--pe-blue)';
        author.textContent = String(log.author ?? '');
        header.append(date, author);
        const description = document.createElement('div');
        description.style.cssText = 'color:#334155; font-weight:bold; font-size:11px; line-height:1.3; padding-right:25px;';
        description.textContent = String(log.desc ?? '');
        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.setAttribute('aria-label', 'Excluir registro');
        removeButton.style.cssText = 'position:absolute; right:5px; top:50%; transform:translateY(-50%); background:transparent; border:none; color:var(--pe-red); cursor:pointer; font-size:14px; padding:10px;';
        removeButton.innerHTML = '<i class="fas fa-trash-alt"></i>';
        removeButton.addEventListener('click', () => window.confirmarDeletarLog(log.id));
        row.append(header, description, removeButton);
        listDiv.appendChild(row);
    });
};

window.confirmarDeletarLog = function(logId) { showConfirm("EXCLUIR REGISTRO?", "Deseja apagar este registro do histórico?", '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', function(res) { if(res) { const idx = db.auditLog.findIndex(l => String(l.id) === String(logId)); if(idx > -1) { db.auditLog.splice(idx, 1); saveDB('auditLog'); renderAuditLog(); toast("REGISTRO EXCLUÍDO"); } } }); };

window.enviarNotificacao = function(msg, targetRole, targetCpf, targetEvtId) {
    if (!db.notifications) db.notifications = [];
    db.notifications.push({ id: Date.now() + Math.random().toString(36).substr(2, 5), msg: msg, targetRole: targetRole, targetCpf: targetCpf, targetEvtId: targetEvtId, date: new Date().toISOString(), readBy: [], deletedBy: [] });
    if(db.notifications.length > 2000) db.notifications = db.notifications.slice(db.notifications.length - 2000); saveDB('notifications');
};

window.obterMinhasNotificacoes = function() {

    if (!db.notifications) {
        return [];
    }


    return db.notifications
        .filter(
            n => {

                // Ocultada para este usuário
                if (
                    n.deletedBy &&
                    n.deletedBy.includes(
                        loggedUser.cpf
                    )
                ) {

                    return false;
                }


                // Notificação individual
                if (
                    n.targetCpf &&
                    n.targetCpf ===
                        loggedUser.cpf
                ) {

                    return true;
                }


                // Somente administrador geral
                if (
                    n.targetRole ===
                        'ADMIN' &&
                    isSuperAdmin(
                        loggedUser
                    )
                ) {

                    return true;
                }


                // Somente organizador
                // responsável pelo evento
                if (
                    n.targetRole ===
                        'ORGANIZER' &&
                    loggedUser.role ===
                        'ORGANIZER' &&
                    n.targetEvtId
                ) {

                    return !!(
                        loggedUser.allowedEvts &&
                        loggedUser.allowedEvts.includes(
                            String(
                                n.targetEvtId
                            )
                        )
                    );
                }


                // ==================================================
                // EQUIPE DO EVENTO
                // UMA ÚNICA NOTIFICAÇÃO
                //
                // Visível para:
                // - Super Admin
                // - Organizador autorizado neste evento
                // ==================================================

                if (
                    n.targetRole ===
                    'EVENT_TEAM'
                ) {

                    if (
                        isSuperAdmin(
                            loggedUser
                        )
                    ) {

                        return true;
                    }


                    if (
                        loggedUser.role ===
                            'ORGANIZER' &&
                        n.targetEvtId &&
                        loggedUser.allowedEvts &&
                        loggedUser.allowedEvts.includes(
                            String(
                                n.targetEvtId
                            )
                        )
                    ) {

                        return true;
                    }
                }


                return false;
            }
        )
        .sort(
            (a, b) =>
                new Date(b.date) -
                new Date(a.date)
        );
};

window.confirmarDeletarNotificacao = function(notifId) { 
    if(!loggedUser) return;
    
    if (isSuperAdmin(loggedUser)) {
        // Remove modal antigo se houver para não duplicar
        let oldModal = document.getElementById('modal-notif-delete-choice');
        if (oldModal) oldModal.remove();

        const modalHtml = `
        <div class="modal-overlay" id="modal-notif-delete-choice" style="z-index: 300001; display: flex; padding: 20px;">
            <div class="modal-box" style="max-width: 300px; padding: 20px; text-align: center;">
                <i class="fas fa-trash-alt" style="font-size: 30px; color: var(--pe-red); margin-bottom: 10px;"></i>
                <h3 style="color: var(--pe-blue); margin-bottom: 10px; font-size: 16px;">APAGAR NOTIFICAÇÃO</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 15px;">Como deseja excluir esta notificação específica?</p>
                
                <div style="display: flex; flex-direction: column; gap: 8px;">
                    <button class="btn" style="background: #f87171; margin: 0; padding: 10px; font-size: 12px;" onclick="window.deletarNotificacao('${notifId}', 'MIM'); fecharModal('modal-notif-delete-choice');">
                        <i class="fas fa-user-slash"></i> APAGAR P/ MIM
                    </button>
                    <button class="btn" style="background: #d50000; margin: 0; padding: 10px; font-size: 12px;" onclick="window.deletarNotificacao('${notifId}', 'TODOS'); fecharModal('modal-notif-delete-choice');">
                        <i class="fas fa-globe"></i> APAGAR P/ TODOS
                    </button>
                    <button class="btn" style="background: #f1f5f9; color: #64748b; margin: 0; padding: 10px; font-size: 12px; border: 1px solid #cbd5e1;" onclick="fecharModal('modal-notif-delete-choice')">
                        CANCELAR
                    </button>
                </div>
            </div>
        </div>`;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    } else {
        // Para atletas e organizadores comuns, apenas confirma exclusão pessoal
        showConfirm("APAGAR NOTIFICAÇÃO?", "Deseja remover esta notificação da sua lista?", '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', function(res) { 
            if(res) window.deletarNotificacao(notifId, 'MIM'); 
        });
    }
};

window.deletarNotificacao = function(notifId, modo = 'MIM') { 
    if(!loggedUser) return; 
    const idx = db.notifications.findIndex(n => n.id === notifId);
    
    if(idx > -1) { 
        if (modo === 'TODOS' && isSuperAdmin(loggedUser)) {
            // Remove do banco de dados globalmente
            db.notifications.splice(idx, 1);
            toast("NOTIFICAÇÃO APAGADA PARA TODOS!");
        } else {
            // Oculta apenas para o usuário atual
            if(!db.notifications[idx].deletedBy) db.notifications[idx].deletedBy = []; 
            if(!db.notifications[idx].deletedBy.includes(loggedUser.cpf)) { 
                db.notifications[idx].deletedBy.push(loggedUser.cpf); 
            }
            toast("NOTIFICAÇÃO APAGADA PARA VOCÊ!");
        }
        saveDB('notifications'); 
        abrirNotificacoes(); 
        atualizarBadgeNotificacoes(); 
    } 
};

function injectNotificationUI() {
    let headerRight = document.querySelector('#main-app-header > div:nth-child(2)');
    if(!headerRight) headerRight = document.getElementById('main-app-header');

    if (headerRight && !document.getElementById('btn-notifications')) { 
        const notifBtn = document.createElement('div'); notifBtn.id = 'btn-notifications';
        notifBtn.style.cssText = 'position:relative; margin-right:15px; cursor:pointer; padding-top:2px;'; 
        notifBtn.innerHTML = '<i class="fas fa-bell" style="font-size:22px; color:var(--pe-blue)"></i><span id="notif-badge" style="display:none; position:absolute; top:-2px; right:-8px; background:var(--pe-red); color:white; border-radius:50%; font-size:10px; padding:2px 6px; font-weight:bold; border:1px solid white; box-shadow:0 2px 4px rgba(0,0,0,0.2);">0</span>';
        notifBtn.onclick = async function() {

    if ("Notification" in window) {

        if (Notification.permission === "denied") {

            toast(
                "AS NOTIFICAÇÕES ESTÃO BLOQUEADAS. LIBERE NAS CONFIGURAÇÕES DO APARELHO.",
                "error"
            );

            window.abrirNotificacoes();
            return;
        }

        // Sempre verifica e atualiza o token deste aparelho.
        await window.solicitarPermissaoPush();
    }

    window.abrirNotificacoes();
}; 
        headerRight.insertBefore(notifBtn, headerRight.firstChild); 
    }
    
    // O trator agora é inteligente: só destrói o modal se faltar o botão "P/ TODOS" (se for o velho)
    const oldModal = document.getElementById('modal-notifications');
    if(oldModal && !document.getElementById('btn-del-notif-all')) {
        oldModal.remove();
    }

    // Só cria de novo se não existir (impede o erro de apagar e fechar sozinho)
    if(!document.getElementById('modal-notifications')) {
        const modalHtml = `<div class="modal-overlay" id="modal-notifications" style="z-index:300000; padding:20px;"><div class="modal-box" style="text-align:left; max-height:85vh; display:flex; flex-direction:column; padding:15px; width:100%; max-width:400px; border-top: 5px solid var(--pe-blue); overflow:hidden; border-radius:12px;"><h3 style="color:var(--pe-blue); border-bottom:1px solid #eee; padding-bottom:10px; display:flex; justify-content:space-between; align-items:center; margin:0; flex-shrink:0; font-size:16px;">NOTIFICAÇÕES <i class="fas fa-times" style="cursor:pointer; color:#999; font-size:18px;" onclick="fecharModal('modal-notifications')"></i></h3><div style="display:flex; gap:5px; margin-top:10px; width:100%;"><button onclick="window.limparNotificacoesPremium('MIM')" style="background:#f87171; color:white; border:none; padding:8px; border-radius:4px; font-size:10px; font-weight:bold; cursor:pointer; flex:1; box-shadow:0 2px 4px rgba(0,0,0,0.1);"><i class="fas fa-user-slash"></i> APAGAR P/ MIM</button><button onclick="window.limparNotificacoesPremium('TODOS')" id="btn-del-notif-all" style="background:#d50000; color:white; border:none; padding:8px; border-radius:4px; font-size:10px; font-weight:bold; cursor:pointer; flex:1; box-shadow:0 2px 4px rgba(0,0,0,0.1); display:none;"><i class="fas fa-globe"></i> P/ TODOS</button></div><select id="notif-filter-evt" onchange="window.abrirNotificacoes()" class="input-field" style="margin-top:10px; padding:8px; font-size:11px; font-weight:bold;"><option value="ALL">TODOS OS EVENTOS (GERAL)</option></select><div id="notif-list-content" style="flex:1; overflow-y:auto; margin-top:10px; font-size:12px; padding-right:5px; -webkit-overflow-scrolling:touch;"></div></div></div>`;
        document.body.insertAdjacentHTML('beforeend', modalHtml); 
    }
}

window.atualizarBadgeNotificacoes = function() { 
    if(!loggedUser) return; 
    injectNotificationUI(); 
    let unreadCount = 0; 
    const minhasNotificacoes = window.obterMinhasNotificacoes();
    
    minhasNotificacoes.forEach(n => { 
        if(!n.readBy) n.readBy = []; 
        if(!n.readBy.includes(loggedUser.cpf)) unreadCount++; 
    }); 
    
    const badge = document.getElementById('notif-badge');
    if(badge) { 
        if(unreadCount > 0) { 
            badge.style.display = 'block'; 
            badge.innerText = unreadCount > 9 ? '9+' : unreadCount; 
        } else { 
            badge.style.display = 'none'; 
        } 
    }

    // NOVA LÓGICA: Atualiza o selo numérico no ícone do celular (PWA)
    if ('setAppBadge' in navigator) {
        if (unreadCount > 0) {
            navigator.setAppBadge(unreadCount).catch(err => console.log("Erro no badge:", err));
        } else {
            navigator.clearAppBadge().catch(err => console.log("Erro ao limpar badge:", err));
        }
    }
};

window.abrirNotificacoes = function() {
    // Garante que o painel exista no HTML antes de manipular
    injectNotificationUI();

    const listDiv = document.getElementById('notif-list-content');
    const filterEvt = document.getElementById('notif-filter-evt');
    
    if (filterEvt && filterEvt.options.length <= 1 && db.events) {
        let htmlOpts = '<option value="ALL">TODOS OS EVENTOS (GERAL)</option>';
        db.events.forEach(e => { htmlOpts += `<option value="${e.id}">${e.t}</option>`; });
        filterEvt.innerHTML = htmlOpts;
    }

    let minhasNotificacoes = window.obterMinhasNotificacoes();
    const selectedEvtId = filterEvt ? filterEvt.value : 'ALL';

    if (selectedEvtId !== 'ALL') {
        minhasNotificacoes = minhasNotificacoes.filter(n => String(n.targetEvtId) === String(selectedEvtId) || !n.targetEvtId);
    }

    if (minhasNotificacoes.length === 0) { 
        listDiv.innerHTML = '<div style="padding:20px; text-align:center; color:#999;">Nenhuma notificação encontrada para este filtro.</div>';
    } 
    else { 
        listDiv.innerHTML = minhasNotificacoes.map(n => { 
            const isRead = n.readBy && n.readBy.includes(loggedUser.cpf); 
            const bg = isRead ? 'transparent' : '#f0f9ff'; 
            const fw = isRead ? 'normal' : 'bold'; 
            const iconColor = isRead ? '#cbd5e1' : 'var(--pe-blue)'; 
            
            let evtNameTag = '';
            if (n.targetEvtId) {
                const evtObj = db.events.find(e => String(e.id) === String(n.targetEvtId));
                if (evtObj) evtNameTag = `<span style="font-size:9px; background:#e2e8f0; color:#475569; padding:2px 6px; border-radius:4px; display:inline-block; margin-top:4px;">${evtObj.t}</span>`;
            }

            return `<div style="padding:12px 10px; border-bottom:1px solid #eee; background:${bg}; font-weight:${fw}; display:flex; gap:10px; align-items:flex-start; position:relative; border-radius:6px; margin-bottom:5px;"><i class="fas fa-bell" style="color:${iconColor}; margin-top:2px; flex-shrink:0;"></i><div style="flex:1; padding-right:35px;"><div style="color:#333; line-height:1.3; font-size:12px;">${n.msg}</div>${evtNameTag}<div style="font-size:9px; color:#94a3b8; margin-top:6px;">${new Date(n.date).toLocaleString('pt-BR')}</div></div><button onclick="confirmarDeletarNotificacao('${n.id}')" style="position:absolute; right:10px; top:50%; transform:translateY(-50%); background:var(--pe-red); border:none; color:white; cursor:pointer; font-size:12px; padding:8px; border-radius:6px; box-shadow:0 2px 5px rgba(213,0,0,0.2);"><i class="fas fa-trash-alt"></i></button></div>`; 
        }).join(''); 
    }
    
    // 👇 O COMANDO CRUCIAL QUE HAVIA SUMIDO ESTÁ DE VOLTA AQUI 👇
    openModal('modal-notifications'); 
    
    const btnAll = document.getElementById('btn-del-notif-all');
    if(btnAll) btnAll.style.display = isSuperAdmin(loggedUser) ? 'block' : 'none'; 
    
    let hasChanges = false; 
    window.obterMinhasNotificacoes().forEach(n => { 
        if(!n.readBy) n.readBy = []; 
        if(!n.readBy.includes(loggedUser.cpf)) { n.readBy.push(loggedUser.cpf); hasChanges = true; } 
    }); 
    if(hasChanges) { saveDB('notifications'); atualizarBadgeNotificacoes(); }
};

// ==========================================================
// 6. EVENTOS DE INICIALIZAÇÃO DA PÁGINA (LOAD)
// ==========================================================
document.addEventListener("DOMContentLoaded", function() {
    maintenanceDomReady = true;
    ensureAdminExists(); ensureAuditUI(); 
    if(document.getElementById('lbl-cad-season')) document.getElementById('lbl-cad-season').innerText = SYSTEM_YEAR;
    
    const selSeason = document.getElementById('season-selector');
    if (selSeason) {
        const availableYear = Math.max(CLOCK_YEAR, 2027);
        let options = '';
        for (let year = availableYear; year >= 2026; year--) {
            options += `<option value="year:${year}">TEMPORADA ${year}</option>`;
        }
        options += '<option value="dhpe_2025_archive">HISTÓRICO 2025</option>';
        if (DB_KEY.includes('archive') && !options.includes(`value="${DB_KEY}"`)) {
            options += `<option value="${DB_KEY}">HISTÓRICO ${SYSTEM_YEAR}</option>`;
        }
        selSeason.innerHTML = options;
        const syncSeason = () => { selSeason.value = DB_KEY.includes('archive') ? DB_KEY : 'year:' + SYSTEM_YEAR; };
        syncSeason();
        window.addEventListener('pageshow', syncSeason);
    }
    if(DB_KEY.includes('archive')) { document.body.classList.add('archive-mode'); const badge = document.getElementById('archive-badge-display'); if(badge) badge.style.display = 'block'; }
    
   const uiElementsToSave = ['filter-region-tempos', 'filter-evt-tempos', 'filter-type-tempos', 'filter-cat-tempos', 'filter-region-ranking', 'filter-mode-ranking', 'filter-evt-ranking', 'filter-cat-ranking', 'adm-res-evt', 'adm-res-runtype', 'adm-res-filter-cat', 'adm-res-filter-type', 'adm-user-filter-cat', 'fin-evt-select', 'adm-edit-user-search', 'adm-cfg-search', 'adm-org-search'];
    uiElementsToSave.forEach(id => { const el = document.getElementById(id); if(el) { el.addEventListener('change', () => localStorage.setItem('ui_'+id, el.value)); if(el.tagName === 'INPUT') el.addEventListener('input', () => localStorage.setItem('ui_'+id, el.value)); } });
    uiElementsToSave.forEach(id => { const el = document.getElementById(id); const val = localStorage.getItem('ui_'+id); if(el && val !== null) el.value = val; });
    currentFilterStatus = localStorage.getItem('ui_fin-status') || 'ALL'; setupAutoSave();
    const eventYearField = document.getElementById('adm-evt-year');
    if (eventYearField && !eventYearField.value) eventYearField.value = String(SYSTEM_YEAR);
    
    if (maintenanceSavedSession) {
        try {
            const {user, remember} = maintenanceSavedSession;
            // Garante que a configuração base exista antes de montar a tela
            if(!db.config) db.config = { phone: '', rerunPass: '', allowAllIDs: false, categories: DEFAULT_CATS };
            if(db.users && !Array.isArray(db.users)) db.users = Object.values(db.users);
            if(db.users) db.users = db.users.filter(x => x !== null && x !== undefined);
            const uid = auth?.currentUser?.uid || user.uid;
            const fresh = uid && DB_KEY === loginProfileRoot()
                ? selectAuthenticatedProfile(db.users, cleanCPF(user.cpf), uid).user
                : null;
            maintenanceSavedSession = {user:fresh || user, remember};
            
            if(localStorage.getItem('draft_evt_t')) document.getElementById('adm-evt-t').value = localStorage.getItem('draft_evt_t'); 
            if(localStorage.getItem('draft_evt_d')) document.getElementById('adm-evt-d').value = localStorage.getItem('draft_evt_d'); 
            if(localStorage.getItem('draft_evt_c')) document.getElementById('adm-evt-c').value = localStorage.getItem('draft_evt_c');
        } catch(e) { 
            console.error("Erro ignorado. Mantendo o usuário logado:", e);
            // Se der erro menor, não derruba o usuário. Força a tela do App.
            if(loggedUser) trocarTela('app'); else mostrarLoginInicial();
        } 
    } else { 
        mostrarLoginInicial();
    }
    
    if (maintenanceSavedSession) window.dhndMaintenance.refreshIdentity();
    mainMaintenanceChanged(window.dhndMaintenance.state);
    const timeInput = document.getElementById('adm-res-val'); if(timeInput) timeInput.addEventListener('input', function() { window.mascaraTempo(this); });
    const qualifyCheck = document.getElementById('adm-evt-has-qualify'); if(qualifyCheck) qualifyCheck.addEventListener('change', toggleQualifyInputs);
    const inputEvtName = document.getElementById('adm-evt-t'); if(inputEvtName) inputEvtName.addEventListener('input', function() { localStorage.setItem('draft_evt_t', this.value); });
    const inputEvtDate = document.getElementById('adm-evt-d'); if(inputEvtDate) inputEvtDate.addEventListener('input', function() { localStorage.setItem('draft_evt_d', this.value); });
    const inputEvtCity = document.getElementById('adm-evt-c');
    if(inputEvtCity) inputEvtCity.addEventListener('input', function() { localStorage.setItem('draft_evt_c', this.value); });
    

    // ==========================================================
    // NOVO: AUTOCOMPLETE DE CIDADES VIA API OFICIAL DO IBGE (CUSTOMIZADO)
    // ==========================================================
    function configurarAutocompleteCidades(idInputCity, idSelectUf, datalistId) {
        const inputCity = document.getElementById(idInputCity);
        const selectUf = document.getElementById(idSelectUf);
        
        if (inputCity && selectUf) {
            // Remove o comportamento padrão do navegador
            inputCity.setAttribute('autocomplete', 'off');
            inputCity.removeAttribute('list');
            
            // Cria a caixa flutuante do dropdown se ela não existir
            let dropdownList = document.getElementById(idInputCity + '-dropdown');
            if (!dropdownList) {
                dropdownList = document.createElement('div');
                dropdownList.id = idInputCity + '-dropdown';
                
                // Estilo da caixa para ficar bonita tanto no PC quanto no celular
                dropdownList.style.cssText = 'position: absolute; width: 100%; max-height: 220px; overflow-y: auto; background: white; border: 1px solid #cbd5e1; border-radius: 6px; z-index: 10000; display: none; box-shadow: 0 4px 10px rgba(0,0,0,0.1); margin-top: 2px;';
                
                // Garante que a lista flutue exatamente abaixo do input
                if (window.getComputedStyle(inputCity.parentNode).position === 'static') {
                    inputCity.parentNode.style.position = 'relative';
                }
                inputCity.parentNode.appendChild(dropdownList);
            }

            let cidadesAtuais = [];

            const loadCities = (uf) => {
                cidadesAtuais = []; 
                dropdownList.style.display = 'none';
                if (!uf || uf === 'OUTRO') return;
                
                fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`)
                    .then(res => res.json())
                    .then(cidades => {
                        cidadesAtuais = cidades.map(c => c.nome.toUpperCase());
                    }).catch(e => console.log("Erro ao carregar IBGE:", e));
            };

            // Carrega inicialmente
            loadCities(selectUf.value);

            // Quando mudar o estado (UF)
            selectUf.addEventListener('change', function() {
                loadCities(this.value);
                if(idInputCity === 'cad-city') inputCity.value = ''; 
                dropdownList.style.display = 'none';
            });

            // Lógica principal: quando o atleta digitar no campo
            inputCity.addEventListener('input', function() {
                const termo = this.value.toUpperCase();
                dropdownList.innerHTML = ''; 
                
                if (!termo) {
                    dropdownList.style.display = 'none';
                    return;
                }

                // Filtra cidades que começam ou contêm o texto digitado
                const filtradas = cidadesAtuais.filter(cidade => cidade.includes(termo));

                if (filtradas.length > 0) {
                    dropdownList.style.display = 'block';
                    filtradas.forEach(cidade => {
                        const item = document.createElement('div');
                        item.style.cssText = 'padding: 12px 10px; cursor: pointer; border-bottom: 1px solid #f1f5f9; font-size: 13px; color: #334155; transition: background 0.2s;';
                        
                        // Destaca em negrito/azul a exata parte que o usuário digitou
                        const matchIndex = cidade.indexOf(termo);
                        const before = cidade.substring(0, matchIndex);
                        const match = cidade.substring(matchIndex, matchIndex + termo.length);
                        const after = cidade.substring(matchIndex + termo.length);
                        
                        item.appendChild(document.createTextNode(before));
                        const highlighted = document.createElement('strong');
                        highlighted.style.cssText = 'color:var(--pe-blue); font-weight:900;';
                        highlighted.textContent = match;
                        item.appendChild(highlighted);
                        item.appendChild(document.createTextNode(after));
                        
                        item.addEventListener('mouseenter', () => item.style.background = '#f8fafc');
                        item.addEventListener('mouseleave', () => item.style.background = 'white');
                        
                        // Ao clicar na sugestão da cidade
                        item.addEventListener('click', function() {
                            inputCity.value = cidade;
                            dropdownList.style.display = 'none';
                            // Dispara evento para o auto-save do formulário registrar a escolha
                            inputCity.dispatchEvent(new Event('input')); 
                        });
                        
                        dropdownList.appendChild(item);
                    });
                } else {
                    dropdownList.style.display = 'none';
                }
            });

            // Fecha a lista se clicar em qualquer outro lugar da tela
            document.addEventListener('click', function(e) {
                if (e.target !== inputCity && e.target !== dropdownList) {
                    dropdownList.style.display = 'none';
                }
            });
            
            // Mostra a lista novamente se voltar a clicar no campo
            inputCity.addEventListener('focus', function() {
                if (this.value && dropdownList.innerHTML !== '') {
                    dropdownList.style.display = 'block';
                }
            });
        }
    }

    configurarAutocompleteCidades('cad-city', 'cad-uf', 'lista-cidades-cad');
    configurarAutocompleteCidades('prof-edit-city', 'prof-edit-uf', 'lista-cidades-prof');
    configurarAutocompleteCidades('super-edit-city', 'super-edit-uf', 'lista-cidades-adm');
    // ==========================================================
});
function trocarTela(id) {
if (!maintenanceAllowsApp() && !(window.dhndMaintenance.state.loginRequested && ['login', 'password-setup'].includes(id))) return;
document.querySelectorAll('.screen').forEach(e => e.classList.remove('active')); const tela = document.getElementById('screen-' + id); if(tela) tela.classList.add('active'); const nav = document.getElementById('main-nav-bar');
const head = document.getElementById('main-app-header'); if(id === 'app') { if(nav) nav.style.display='flex'; if(head) head.style.display='flex'; } else { if(nav) nav.style.display='none'; if(head) head.style.display='none'; } }
function mostrarLoginInicial() {
    document.getElementById('lbl-season-year').innerText = SYSTEM_YEAR;
    trocarTela(temporaryPasswordSetup ? 'password-setup' : 'login');
}
window.togglePass = function(id) { const input = document.getElementById(id); const icon = input.nextElementSibling;
if (input.type === "password") { input.type = "text"; icon.classList.remove("fa-eye"); icon.classList.add("fa-eye-slash"); } else { input.type = "password"; icon.classList.remove("fa-eye-slash"); icon.classList.add("fa-eye"); } };

// ==========================================================
// 7. SISTEMA DE LOGIN, CADASTRO E CONTAS
// ==========================================================
let loginInProgress = false;
const cachedCodeToggle = document.getElementById('btn-login-code-mode');
if (cachedCodeToggle) cachedCodeToggle.hidden = true;

// Verifica as duas funções sem enviar CPF, código ou token. Durante uma
// atualização parcial, ninguém deve receber uma liberação que não possa usar.
async function activationReady(personal=false) {
    if (!navigator.onLine || !auth || DB_KEY !== loginProfileRoot() || !maintenanceOnlineReady()) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const ready = await Promise.all(['issue','redeem'].map(async name => {
            const url = 'https://us-central1-' + firebaseConfig.projectId + '.cloudfunctions.net/' + name + 'AthleteTemporaryLogin';
            const response = await fetch(url, {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({data:{action:'activation-ready'}}),
                cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:controller.signal
            });
            if (!response.ok) return false;
            const payload = await response.json();
            const status=payload?.result ?? payload?.data;
            return personal && status?.personal!==1 ? false : status?.activation;
        }));
        // O cliente mantém o formato anterior até a publicação das duas funções.
        if (ready.every(version => version === 'v2')) return 'v2';
        return ready.every(version => version === 'v1') ? 'v1' : false;
    } catch (_) { return false; }
    finally { clearTimeout(timer); }
}

window.abrirCadastro = async function(button) {
    if (button.disabled) return;
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = 'VERIFICANDO CADASTRO…';
    try {
        const available = await activationReady(true);
        if (!button.closest('.screen.active') || document.hidden) return;
        if (!available) return toast('CADASTRO TEMPORARIAMENTE INDISPONÍVEL. TENTE MAIS TARDE OU FALE COM O SUPORTE.', 'error');
        clearSignupSecrets();
        trocarTela('cadastro');
    } finally {
        button.disabled = false;
        button.textContent = previous;
    }
};

async function requestTemporaryPasswordReset(cpf, code, activation = {}) {
    const url = 'https://us-central1-' + firebaseConfig.projectId + '.cloudfunctions.net/redeemAthleteTemporaryLogin';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify({data:{cpf, code, ...activation}}),
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
            signal: controller.signal
        });
        const payload = await response.json();
        if (payload?.error?.status) {
            const status = String(payload.error.status).toLowerCase().replaceAll('_', '-');
            throw Object.assign(new Error('Validação do código recusada.'), {code:'functions/' + status});
        }
        const data = payload?.result ?? payload?.data;
        if (!response.ok || typeof data?.resetCode !== 'string' || !data.resetCode || typeof data.uid !== 'string' || !data.uid) {
            throw new Error('Resposta de acesso temporário inválida.');
        }
        if ((activation.kind || data.receipt != null) && !/^[A-Za-z0-9_-]{22}$/.test(data.receipt || '')) throw new Error('Liberação incompleta');
        return data;
    } finally {
        clearTimeout(timer);
    }
}

let temporaryPasswordSetup = null;
let temporaryPasswordSaving = false;

function openTemporaryPasswordSetup(recovery) {
    temporaryPasswordSetup = recovery;
    document.getElementById('setup-cpf-ending').textContent = 'CPF do atleta, final ' + recovery.cpf.slice(-4) + '. ';
    document.getElementById('login-pass').value = '';
    trocarTela('password-setup');
    document.getElementById('setup-new-pass').focus();
}

function clearTemporaryPasswordSetup() {
    temporaryPasswordSetup = null;
    document.getElementById('setup-new-pass').value = '';
    document.getElementById('setup-confirm-pass').value = '';
}

window.cancelarNovaSenhaTemporaria = function() {
    if (temporaryPasswordSaving) return;
    clearTemporaryPasswordSetup();
    mostrarLoginInicial();
};

window.salvarNovaSenhaTemporaria = async function() {
    if (!temporaryPasswordSetup || temporaryPasswordSaving) return false;
    const {cpf, remember, resetCode, uid, receipt} = temporaryPasswordSetup;
    const password = document.getElementById('setup-new-pass').value;
    const confirmation = document.getElementById('setup-confirm-pass').value;
    if (password.length < 6) {
        toast('ESCOLHA UMA SENHA COM NO MÍNIMO 6 CARACTERES.', 'error');
        return false;
    }
    if (password !== confirmation) {
        toast('AS SENHAS NÃO COINCIDEM. CONFIRA OS DOIS CAMPOS.', 'error');
        return false;
    }
    const button = document.getElementById('btn-save-password-setup');
    temporaryPasswordSaving = true;
    button.disabled = true;
    button.textContent = 'SALVANDO...';
    try {
        await auth.confirmPasswordReset(resetCode, password);
        clearTemporaryPasswordSetup();
        try {
            const credential = await auth.signInWithEmailAndPassword(cpf + '@dhpe.com.br', password);
            if (credential.user?.uid !== uid) {
                if (credential.user?.uid && auth.currentUser?.uid === credential.user.uid) await auth.signOut();
            } else if (receipt) {
                return await finishActivation(credential.user, cpf, remember, receipt);
            } else if (await finishLogin(cpf, remember)) {
                toast('NOVA SENHA SALVA COM SUCESSO!');
                return true;
            }
        } catch (_) {
            // A troca já foi confirmada. O atleta pode entrar com a nova senha.
        }
        mostrarLoginInicial();
        toast('SENHA SALVA. ENTRE COM A NOVA SENHA PARA ACESSAR O APP.');
        return false;
    } catch (error) {
        switch (error?.code) {
            case 'auth/invalid-action-code':
            case 'auth/expired-action-code':
            case 'auth/user-disabled':
            case 'auth/user-not-found':
                clearTemporaryPasswordSetup();
                mostrarLoginInicial();
                toast('O ACESSO EXPIROU. TENTE NOVAMENTE EM ESQUECI MINHA SENHA.', 'error');
                break;
            case 'auth/weak-password':
            case 'auth/password-does-not-meet-requirements':
                toast('A SENHA NÃO ATENDE AOS REQUISITOS. ESCOLHA OUTRA SENHA.', 'error');
                break;
            default:
                toast('NÃO FOI POSSÍVEL CONFIRMAR A TROCA. VERIFIQUE A INTERNET E TENTE NOVAMENTE.', 'error');
        }
        return false;
    } finally {
        temporaryPasswordSaving = false;
        button.disabled = false;
        button.textContent = 'SALVAR NOVA SENHA';
    }
};


window.fazerLogin = async function() {
    if (loginInProgress) return false;

    const cpf = cleanCPF(document.getElementById('login-cpf').value);
    const password = document.getElementById('login-pass').value;
    const code = password.trim();
    const remember = document.getElementById('login-remember').checked;
    if (!/^\d{11}$/.test(cpf)) {
        toast('INFORME UM CPF COM 11 DÍGITOS.', 'error');
        return false;
    }
    if (!password) {
        toast('INFORME SUA SENHA.', 'error');
        return false;
    }

    function credentialError(error) {
        const code = error?.code;
        return ['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/wrong-password', 'auth/user-not-found'].includes(code)
            || (code === 'auth/internal-error' && /\bINVALID_LOGIN_CREDENTIALS\b/.test(String(error.message || '')));
    }
    function reportAuthError(error) {
        let message;
        switch (error?.code) {
            case 'auth/network-request-failed':
            case 'auth/timeout':
                message = 'NÃO FOI POSSÍVEL CONECTAR. VERIFIQUE A INTERNET E TENTE NOVAMENTE.';
                break;
            case 'auth/too-many-requests':
                message = 'MUITAS TENTATIVAS. AGUARDE ALGUNS MINUTOS ANTES DE TENTAR NOVAMENTE.';
                break;
            case 'auth/user-disabled':
                message = 'O ACESSO DESTA CONTA ESTÁ DESATIVADO. FALE COM O SUPORTE.';
                break;
            case 'auth/unauthorized-domain':
            case 'auth/operation-not-allowed':
            case 'auth/app-not-authorized':
            case 'auth/invalid-api-key':
            case 'auth/configuration-not-found':
                message = 'O SERVIÇO DE LOGIN ESTÁ INDISPONÍVEL. FALE COM O SUPORTE.';
                break;
            default:
                message = credentialError(error) || error?.code === 'auth/email-already-in-use'
                    ? 'CPF OU SENHA INCORRETOS. CONFIRA OS DADOS OU FALE COM O SUPORTE.'
                    : 'NÃO FOI POSSÍVEL ENTRAR AGORA. TENTE NOVAMENTE.';
        }
        toast(message, 'error');
        return false;
    }

    const button = document.getElementById('btn-acessar');
    const previousDisabled = button?.disabled;
    loginInProgress = true;
    if (button) button.disabled = true;
    try {
        if (!auth) return reportAuthError({code:'auth/configuration-not-found'});
        toast('AUTENTICANDO...', 'info');
        const email = cpf + '@dhpe.com.br';
        if (/^ATIVAR-[A-Za-z0-9_-]{22}$/.test(code)) {
            try {
                const data = await requestTemporaryPasswordReset(cpf, code, {kind:'legacy'});
                openTemporaryPasswordSetup({cpf, remember, resetCode:data.resetCode, uid:data.uid, receipt:data.receipt});
                return true;
            } catch (_) {
                toast('CONFIRA SEU CPF E O CÓDIGO. PARA UMA CONTA NOVA, USE CRIAR NOVA CONTA.', 'error');
                return false;
            }
        }
        const authPassword = password.padEnd(6, '0');
        try {
            await auth.signInWithEmailAndPassword(email, authPassword);
        } catch (error) {
            if (!credentialError(error) || !/^(?:\d{6}|DHND-[A-Za-z0-9_-]{22})$/.test(code)) return reportAuthError(error);
            try {
                const data = await requestTemporaryPasswordReset(cpf, code, {action:'login-code'});
                openTemporaryPasswordSetup({cpf, remember, resetCode:data.resetCode, uid:data.uid, receipt:data.receipt});
                return true;
            } catch (recoveryError) {
                if (recoveryError?.code === 'functions/permission-denied') {
                    toast('CPF, SENHA OU CÓDIGO INVÁLIDOS. O CÓDIGO TEMPORÁRIO É VÁLIDO POR 5 MINUTOS E SÓ PODE SER USADO UMA VEZ.', 'error');
                    return false;
                }
                toast(recoveryError?.code === 'functions/resource-exhausted'
                    ? 'AGUARDE 45 SEGUNDOS ANTES DE TENTAR NOVAMENTE.'
                    : 'NÃO FOI POSSÍVEL VALIDAR O CÓDIGO TEMPORÁRIO. VERIFIQUE A CONEXÃO E TENTE NOVAMENTE.', 'error');
                return false;
            }
        }
        const opened = await finishLogin(cpf, remember);
        // Se uma ficha antiga ainda não vinculada tinha a mesma senha numérica,
        // a autenticação pode ter sido aceita sem abrir o perfil. Só o recibo
        // do servidor autoriza continuar a ativação nesse caso.
        if (!opened && /^\d{6}$/.test(code) && auth.currentUser?.email?.toLowerCase() === email && !loggedUser) {
            const uid = auth.currentUser.uid;
            try {
                const data = await requestTemporaryPasswordReset(cpf, code, {kind:'legacy'});
                if (data.uid === uid && auth.currentUser?.uid === uid && !loggedUser) {
                    openTemporaryPasswordSetup({cpf,remember,resetCode:data.resetCode,uid,receipt:data.receipt});
                    return true;
                }
            } catch (_) { /* Manter a mensagem da verificação do perfil. */ }
        }
        return opened;
    } catch (_) {
        toast('LOGIN VALIDADO, MAS NÃO FOI POSSÍVEL ABRIR O APP. TENTE NOVAMENTE.', 'error');
        return false;
    } finally {
        loginInProgress = false;
        if (button) button.disabled = previousDisabled;
    }
};

// Um cadastro administrativo anterior ao vínculo requer confirmação privada do Firebase nesta sessão.
function selectAuthenticatedProfile(users, cpf, uid, legacyAdminVerified =
    verifiedLoginIdentity?.legacyAdmin === true && verifiedLoginIdentity.uid === uid && verifiedLoginIdentity.cpf === cpf) {
    const candidates = Object.values(users || {}).filter(entry => entry && cleanCPF(entry.cpf) === cpf);
    const matches = uid ? candidates.filter(entry => entry.uid === uid) : [];
    if (matches.length === 1) return {user:matches[0], code:''};
    if (matches.length > 1) return {user:null, code:'profile/duplicate'};
    if (candidates.length === 1 && !candidates[0].uid) {
        if (uid && candidates[0].role === 'ADMIN') {
            return legacyAdminVerified ? {user:candidates[0], code:''} : {user:null, code:'profile/admin-pending'};
        }
        return {user:null, code:'profile/pending'};
    }
    return {user:null, code:candidates.length ? 'profile/conflict' : 'profile/missing'};
}

function loginProfileRoot() {
    return 'dhpe_v25_final_stable_fix';
}

let registrationAccountSaving = false;

function matchesRegistrationSession(account, cpf) {
    const email = cpf + '@dhpe.com.br';
    const current = auth?.currentUser;
    return !!account?.uid && current?.uid === account.uid &&
        String(account.email || '').toLowerCase() === email &&
        String(current.email || '').toLowerCase() === email;
}

async function accountAction(account, data) {
    const live = () => !!account?.uid && auth?.currentUser?.uid === account.uid;
    const lost = () => Object.assign(new Error('Sessão não confirmada'), {code:'functions/unauthenticated'});
    if (!live() || !navigator.onLine) throw lost();
    const token = await awaitWithTimeout(account.getIdToken(true), 10000, 'functions/unauthenticated', 'Sessão não confirmada');
    if (!live() || typeof token !== 'string' || !token) throw lost();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        const response = await fetch('https://us-central1-' + firebaseConfig.projectId + '.cloudfunctions.net/issueAthleteTemporaryLogin', {
            method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token},
            body:JSON.stringify({data}), cache:'no-store', credentials:'omit', redirect:'error',
            referrerPolicy:'no-referrer', signal:controller.signal
        });
        const payload = await response.json();
        if (!live()) throw lost();
        if (!response.ok || payload?.error) {
            const code = String(payload?.error?.status || 'unavailable').toLowerCase().replaceAll('_', '-');
            throw Object.assign(new Error('Operação recusada'), {code:'functions/'+code, reason:payload?.error?.details?.reason});
        }
        return payload?.result ?? payload?.data;
    } finally {
        clearTimeout(timer);
    }
}

function clearSignupSecrets() {
    for (const id of ['cad-personal','cad-repeat','cad-pass','cad-pass-confirm']) document.getElementById(id).value = '';
}

window.voltarCadastro = function() {
    if (registrationAccountSaving) return;
    clearSignupSecrets();
    mostrarLoginInicial();
};

async function finishActivation(account, cpf, remember, receipt, profile) {
    const valid = () => matchesRegistrationSession(account,cpf) && DB_KEY === loginProfileRoot();
    if (!valid()) return false;
    try {
        const result = await accountAction(account,{action:'activation-finish',cpf,receipt,profile});
        if (!valid() || result?.completed !== true) throw new Error('Cadastro pendente');
    } catch (_) {
        if (valid()) {
            mostrarLoginInicial();
            toast('SENHA DEFINIDA. ENTRE NOVAMENTE. SE O VÍNCULO NÃO FOI CONFIRMADO, PEÇA OUTRA LIBERAÇÃO AO SUPER ADM.', 'error');
        }
        return false;
    }
    let key = '';
    try {
        const result = await accountAction(account,{action:'recovery-key',cpf});
        if (/^CHAVE-[A-Za-z0-9_-]{22}$/.test(result?.code || '')) key=result.code;
    } catch (_) {
        // O cadastro foi concluído. A geração pode ser repetida no Perfil.
    }
    if (!valid()) return false;
    await window.showRegistrationKey(key, account.uid);
    key = '';
    if (!valid()) return false;
    const loggedIn = await finishLogin(cpf,remember);
    if (!loggedIn && valid()) {
        mostrarLoginInicial();
        toast('CADASTRO CONFIRMADO. ENTRE COM SUA NOVA SENHA.');
    }
    return loggedIn;
}

async function finishLogin(cpfClean, remember, isRestoring = false) {
    const account = auth && auth.currentUser;
    const email = cpfClean + '@dhpe.com.br';
    const uid = account && account.uid;
    const sameSession = () => !!(uid && auth.currentUser && auth.currentUser.uid === uid &&
        String(auth.currentUser.email || '').toLowerCase() === email);
    if (!sameSession()) {
        toast('NÃO FOI POSSÍVEL VALIDAR SUA SESSÃO. ENTRE NOVAMENTE.', 'error');
        return false;
    }
    const root = loginProfileRoot();
    let result = {user:null, code:'profile/missing'};
    let legacyAdmin = false, serverAdmin = false;
    // A local roster can be edited in the browser; every new login must confirm
    // the UID binding against the server before granting a profile.
    if (!result.user) {
        if (!isRestoring) toast('LOGIN VALIDADO. CARREGANDO CADASTRO...', 'info');
        try {
            const token = await awaitWithTimeout(account.getIdToken(), 8000, 'profile/timeout', 'Tempo de autenticação esgotado');
            if (!sameSession()) return false;
            const url = firebaseConfig.databaseURL + '/' + root + '/users.json?auth=' + encodeURIComponent(token);
            let onlyOwnProfile = false, seasonAccess = false;
            const users = await awaitWithTimeout(fetch(url, {cache:'no-store', referrerPolicy:'no-referrer'}).then(async response => {
                if (response.status === 401 || response.status === 403) {
                    // Uma conta de atleta pode consultar apenas a própria ficha.
                    onlyOwnProfile = true;
                    try {
                        const {profile, seasonAccess:api} = await accountAction(account,{action:'own-profile',cpf:cpfClean});
                        seasonAccess = api === 1;
                        if (sameSession() && profile?.role === 'USER' && profile.uid === uid && cleanCPF(profile.cpf) === cpfClean) return [profile];
                    } catch (_) {}
                    throw Object.assign(new Error('Ficha não confirmada'), {code:'profile/denied'});
                }
                if (!response.ok) {
                    const code = response.status === 401 || response.status === 403 ? 'profile/denied' : 'profile/unavailable';
                    throw Object.assign(new Error('Cadastro indisponível'), {code});
                }
                return response.json();
            }), 16000, 'profile/timeout', 'Tempo de leitura esgotado');
            if (!sameSession()) return false;
            result = selectAuthenticatedProfile(users, cpfClean, uid, false);
            if (result.user?.role === 'ORGANIZER' && result.user.uid === uid &&
                confirmedOfflineProfile(users, cpfClean, uid)) {
                try {
                    serverAdmin = await window.dhndMaintenance.confirmAdminAccess() === true;
                } catch (_) {
                    // Sem confirmação, continuam valendo somente as etapas do organizador.
                    serverAdmin = false;
                }
                if (!sameSession()) return false;
            }
            if (result.code === 'profile/admin-pending') {
                // A leitura das configurações privadas já exige autorização administrativa no Firebase.
                try {
                    await window.dhndMaintenance.getPolicy();
                    if (!sameSession()) return false;
                    result = selectAuthenticatedProfile(users, cpfClean, uid, true);
                    legacyAdmin = Boolean(result.user);
                } catch (_) {
                    result = {user:null, code:'profile/pending'};
                }
            }
            if (onlyOwnProfile && result.user) {
                // Não reutilizar dados administrativos em uma sessão com acesso só à própria ficha.
                db = {users:[result.user], events:[], tempos:[], ranking:[], notifications:[], auditLog:[], x1_duels:[],
                    config:{phone:'',allowAllIDs:false,categories:window.DHNDCategories.withEnduro(DEFAULT_CATS)}};
                rosterState = window.DHNDRoster.capture(db.users);
                openAthleteCalendar(uid, cpfClean, seasonAccess);
            } else if (result.user && DB_KEY===root && typeof recordOfflineRoster==='function' && typeof replaceRoster==='function') {
                stopAthleteRead();
                athleteCalendar = null;
                // This read was authenticated, uncached, and tied to the same Firebase account.
                // Reuse the confirmed roster to prepare offline admission immediately.
                replaceRoster(users);
                recordOfflineRoster(account);
            }
        } catch (error) {
            if (!sameSession()) return false;
            const messages = {
                'profile/timeout':'O CADASTRO DEMOROU A CARREGAR. TENTE NOVAMENTE. [CAD-TEMPO]',
                'profile/denied':'CADASTRO NÃO CONFIRMADO. SOLICITE A VERIFICAÇÃO AO SUPER ADM. [CAD-ACESSO]'
            };
            toast(messages[error.code] || 'LOGIN VALIDADO, MAS O CADASTRO NÃO CARREGOU. CONFIRA A CONEXÃO E TENTE NOVAMENTE. [CAD-REDE]', 'error');
            return false;
        }
    }
    if (!result.user) {
        if (!sameSession()) return false;
        toast(result.code === 'profile/missing'
            ? 'LOGIN VALIDADO, MAS O CADASTRO NÃO FOI ENCONTRADO. FALE COM O SUPORTE. [CAD-AUSENTE]'
            : result.code === 'profile/pending'
            ? 'CONFIRME SUA IDENTIDADE COM O SUPER ADM E USE O CÓDIGO DE LIBERAÇÃO NO CAMPO SENHA.'
            : 'LOGIN VALIDADO, MAS HÁ UMA DIVERGÊNCIA NO CADASTRO. FALE COM O SUPORTE. [CAD-VINCULO]', 'error');
        return false;
    }
    if (!sameSession()) return false;
    verifiedLoginIdentity = {cpf:cpfClean, uid, legacyAdmin, serverAdmin};
    executeLogin(result.user, remember, isRestoring);
    return true;
}
function executeLogin(user, remember, isRestoring = false) { loggedUser = user;
if (window.dhndMaintenance) window.dhndMaintenance.refreshIdentity();
try {
    const preferred = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    other.removeItem(SESS_KEY);
    preferred.setItem(SESS_KEY, JSON.stringify(sessionProfileForStorage(user)));
} catch (_) {
    // O login continua válido nesta aba mesmo se o navegador não puder salvar a sessão.
}
if (!isRestoring) toast("BEM-VINDO DE VOLTA!");
initApp(isRestoring);
}
window.fazerLogout = async function() {
    clearProfileRecoveryKey();
    try {
        if (auth) await auth.signOut();
    } catch (_) {
        toast('NÃO FOI POSSÍVEL ENCERRAR A SESSÃO. TENTE NOVAMENTE.', 'error');
        return;
    }
    let loginAfterReload = false;
    try {
        sessionStorage.removeItem(SESS_KEY);
        sessionStorage.setItem('dhnd_login_after_logout', '1');
        loginAfterReload = true;
    } catch (_) {}
    try {
        for (const key of [SESS_KEY, LAST_TAB_KEY, LAST_ADM_KEY]) localStorage.removeItem(key);
    } catch (_) {}
    stopAthleteRead();
    athleteCalendar = null;
    resetOfflineWait();
    loggedUser = null;
    verifiedLoginIdentity = null;
    maintenanceSavedSession = null;
    maintenanceRestoringUser = null;
    window.dhndMaintenance?.beginLogin(false);
    if (loginAfterReload) {
        window.location.reload();
        return;
    }
    for (const id of ['login-cpf', 'login-pass']) {
        const input = document.getElementById(id);
        if (input) input.value = '';
    }
    mostrarLoginInicial();
};
function readPersonalKey(prefix,pass,cpf) {
    const key=document.getElementById(prefix+'-personal').value.trim().normalize('NFC');
    const repeat=document.getElementById(prefix+'-repeat').value.trim().normalize('NFC');
    if (key!==repeat) return toast('AS CHAVES NÃO COINCIDEM.', 'error'), null;
    if (key.length<10 || key.length>80 || key===pass.trim().normalize('NFC') || key.replace(/\D/g,'')===cpf ||
        /^(.)\1+$/u.test(key) || /^(1234567890|0123456789|0987654321|9876543210|abcdefghij|12345678910)$/i.test(key))
        return toast('USE DE 10 A 80 CARACTERES. EVITE A SENHA, O CPF E SEQUÊNCIAS SIMPLES.', 'error'), null;
    return key;
}
window.cadastrar = async function() {
    if (registrationAccountSaving) return;
    if (!maintenanceAllowsApp()) return toast('CADASTROS PAUSADOS DURANTE A MANUTENÇÃO.', 'error');

    const nome = document.getElementById('cad-nome').value.toUpperCase();
    const cpf = document.getElementById('cad-cpf').value;
    const cpfClean = cleanCPF(cpf);
    const tel = document.getElementById('cad-tel').value;
    const city = document.getElementById('cad-city').value.toUpperCase();
    const uf = document.getElementById('cad-uf').value;
    const gender = document.getElementById('cad-gender').value;
    const pass = document.getElementById('cad-pass').value;
    const confirmInput = document.getElementById('cad-pass-confirm');
    const cat = document.getElementById('cad-cat-final').value;
    const nasc = document.getElementById('cad-nasc').value;
    const cbc = document.getElementById('cad-cbc')?.value || '';
    if (!confirmInput) return toast('ATUALIZE O APP PARA CONFIRMAR SUA SENHA NO CADASTRO.', 'error');
    if (!nome || !cpf || !tel || !city || !gender || !pass || !cat || !nasc) return toast('PREENCHA TUDO', 'error');
    if (!validarCPF(cpfClean)) return toast('CPF INVÁLIDO! VERIFIQUE.', 'error');
    if (pass.length < 6) return toast('A SENHA DEVE TER NO MÍNIMO 6 CARACTERES', 'error');
    if (pass !== confirmInput.value) return toast('AS SENHAS NÃO COINCIDEM. CONFIRA OS DOIS CAMPOS.', 'error');
    if (!auth || DB_KEY !== loginProfileRoot() || !maintenanceOnlineReady()) {
        return toast('ENTRE ONLINE NA TEMPORADA ATUAL PARA CONCLUIR O CADASTRO.', 'error');
    }
    const personalKey=readPersonalKey('cad',pass,cpfClean);
    if (!personalKey) return;
    const profile = {nome, tel, city, uf, gender, cat, nasc, cbc};
    const button = document.getElementById('btn-confirmar-cadastro');
    registrationAccountSaving = true;
    button.disabled = true;
    let created=false;
    try {
        const email=cpfClean+'@dhpe.com.br';
        let user;
        try {
            ({user}=await auth.createUserWithEmailAndPassword(email,pass));
        } catch (error) {
            if (error.code!=='auth/email-already-in-use') throw error;
            ({user}=await auth.signInWithEmailAndPassword(email,pass));
        }
        if (!matchesRegistrationSession(user,cpfClean)) throw new Error('Sessão divergente');
        const result=await accountAction(user,{action:'signup-personal',cpf:cpfClean,profile,personalKey});
        if (result?.completed!==true) throw new Error('Cadastro pendente');
        created=true;
        clearSignupSecrets();
        const remember = document.getElementById('login-remember')?.checked ?? false;
        for (const id of ['cad-nome','cad-cpf','cad-tel','cad-city','cad-cbc','cad-nasc','cad-cat-age','cad-cat-final']) {
            document.getElementById(id).value = '';
        }
        if (!await finishLogin(cpfClean,remember)) mostrarLoginInicial();
        if (!result.keySaved) toast('CADASTRO CONCLUÍDO. SALVE SUA CHAVE NO PERFIL.', 'error');
        else toast('CADASTRO CONCLUÍDO. GUARDE SUA CHAVE DE SEGURANÇA.');
    } catch (error) {
        if (created) return mostrarLoginInicial();
        if (matchesRegistrationSession(auth.currentUser,cpfClean)) await auth.signOut().catch(()=>{});
        if (['auth/weak-password','auth/password-does-not-meet-requirements'].includes(error?.code)) {
            return toast('ESCOLHA UMA SENHA MAIS FORTE E CONFIRME DE NOVO.', 'error');
        }
        if (error?.code === 'functions/resource-exhausted') return toast('AGUARDE 45 SEGUNDOS ANTES DE TENTAR NOVAMENTE.', 'error');
        if (error?.code === 'functions/invalid-argument') return toast('CONFIRA NOME, WHATSAPP, CIDADE, DATA E CATEGORIA.', 'error');
        if (['functions/permission-denied','auth/wrong-password','auth/invalid-credential','auth/invalid-login-credentials'].includes(error?.code)) {
            return toast('CPF INDISPONÍVEL. SE JÁ TEM CONTA, ENTRE OU USE ESQUECI MINHA SENHA.', 'error');
        }
        toast('NÃO FOI POSSÍVEL CONFIRMAR O CADASTRO. CONFIRA A INTERNET E TENTE NOVAMENTE.', 'error');
    } finally {
        registrationAccountSaving = false;
        button.disabled = false;
    }
};

window.abrirModalRecovery = function() {
    document.getElementById('rec-support').href = document.getElementById('btn-support-login').href;
    document.getElementById('rec-cpf').value = document.getElementById('login-cpf').value;
    document.getElementById('rec-recovery-key').value = '';
    openModal('modal-recovery');
};

window.fecharRecuperacao = function() {
    if (document.getElementById('btn-recover-key').disabled) return;
    document.getElementById('rec-recovery-key').value = '';
    fecharModal('modal-recovery');
};

window.recuperarComChave = async function() {
    const cpf = cleanCPF(document.getElementById('rec-cpf').value);
    const input = document.getElementById('rec-recovery-key');
    const code = input.value.trim();
    const button = document.getElementById('btn-recover-key');
    if (loginInProgress || button.disabled) return;
    if (!/^\d{11}$/.test(cpf) || code.length<10 || code.length>80) {
        return toast('CONFIRA O CPF E A CHAVE DE SEGURANÇA.', 'error');
    }
    button.disabled = true;
    try {
        const data = await requestTemporaryPasswordReset(cpf, code, {action:'personal-reset'});
        input.value = '';
        fecharModal('modal-recovery');
        openTemporaryPasswordSetup({cpf, remember:document.getElementById('login-remember').checked, resetCode:data.resetCode, uid:data.uid});
    } catch (error) {
        if (error?.code==='functions/resource-exhausted') return toast('AGUARDE ALGUNS SEGUNDOS. APÓS 5 ERROS, AGUARDE 15 MINUTOS.', 'error');
        toast(error?.code === 'functions/permission-denied'
            ? 'CHAVE INVÁLIDA OU JÁ USADA. CONFIRA OS DADOS OU FALE COM O SUPORTE.'
            : 'NÃO FOI POSSÍVEL VALIDAR A CHAVE. VERIFIQUE A CONEXÃO.', 'error');
    } finally {
        button.disabled = false;
    }
};
function initApp(isRestoring = false) {
    if (!maintenanceAllowsApp()) { window.dhndMaintenance.refreshIdentity(); return; }
    maintenanceAppOpened = true;
    if (athleteCalendar && !athleteCalendar.started) void readAthleteCalendar();
    if(typeof recordOfflineRoster==='function' && auth?.currentUser?.uid===offlineAuthorityUid) recordOfflineRoster(auth.currentUser);
    window.dhndMaintenance?.confirmOpenSession?.();
    if(typeof verifiedOfflineIdentity==='function' && !verifiedOfflineIdentity() && rosterConnected && navigator.onLine!==false) void confirmRosterFromFirebase();
    if(typeof updateOfflineStatus==='function') updateOfflineStatus();
    trocarTela('app');
    const btnAdm = document.getElementById('btn-adm');

const usuarioTemAcessoAdm = isSuperAdmin(loggedUser) || loggedUser?.role === 'ORGANIZER';

if (btnAdm) {
    btnAdm.style.display =
        usuarioTemAcessoAdm ? 'flex' : 'none';
} 
    let savedTab = 'calendar';
    try { savedTab = localStorage.getItem(LAST_TAB_KEY) || savedTab; } catch (_) {}
    if(savedTab === 'adm' && (!loggedUser || (!isSuperAdmin(loggedUser) && loggedUser.role !== 'ORGANIZER' && loggedUser.role !== 'ADMIN'))) { savedTab = 'calendar';
    }
    document.getElementById('lbl-season-year').innerText = SYSTEM_YEAR; recalcRanking(); nav(savedTab); 
    if (isRestoring && savedTab === 'adm') { setTimeout(() => { document.getElementById('adm-login-box').style.display = 'none'; document.getElementById('adm-panel-real').style.display = 'block'; applyAdminPermissions(); let lastAdm = localStorage.getItem(LAST_ADM_KEY) || 'menu'; openAdmSection(lastAdm); }, 100);
    }
        updateSupportLink();
    atualizarBadgeNotificacoes();


    // ==========================================================
    // FORÇA AVISO DE ATIVAÇÃO DE NOTIFICAÇÕES EM TODO LOGIN
    // ==========================================================
    if ("Notification" in window) {

        // 1. JÁ PERMITIU: apenas registra/atualiza o token deste aparelho.
        if (Notification.permission === "granted") {
            window.solicitarPermissaoPush();
        }

        // 2. AINDA NÃO RESPONDEU: mostra o aviso em todo login até ativar.
        else if (!isRestoring && Notification.permission === "default") {

            setTimeout(() => {

                showConfirm(
                    "🔔 ATIVE AS NOTIFICAÇÕES DO DH-ND",
                    `
                        <b>Não perca informações importantes da prova!</b>
                        <br><br>
                        Ative as notificações para receber no celular:
                        <br><br>
                        🏁 Ordem de largada<br>
                        ⏱️ Resultados e tempos<br>
                        ✅ Confirmação de pagamento<br>
                        📢 Alterações da etapa<br>
                        🚨 Comunicados importantes
                        <br><br>
                        <b>Toque em OK e depois em PERMITIR.</b>
                    `,
                    '<i class="fas fa-bell" style="color:#0038a8; font-size:35px;"></i>',

                    async function(res) {

                        if (!res) return;

                        const ok = await window.solicitarPermissaoPush();

                        if (ok) {
                            toast(
                                "NOTIFICAÇÕES ATIVADAS COM SUCESSO!",
                                "success"
                            );
                        }

                        else if (Notification.permission === "denied") {
                            showConfirm(
                                "🔕 NOTIFICAÇÕES BLOQUEADAS",
                                `
                                    O seu celular bloqueou as notificações do DH-ND.
                                    <br><br>
                                    Para receber <b>ordem de largada, resultados e avisos da prova</b>,
                                    libere a permissão nas configurações do navegador ou do aparelho.
                                    <br><br>
                                    Depois volte ao DH-ND e toque novamente no sino.
                                `,
                                '<i class="fas fa-bell-slash" style="color:#d50000; font-size:35px;"></i>',
                                function() {}
                            );
                        }
                    }
                );

            }, 800);
        }

        // 3. JÁ BLOQUEOU: continua lembrando em todo login.
        else if (!isRestoring && Notification.permission === "denied") {

            setTimeout(() => {

                showConfirm(
                    "🔕 ATIVE AS NOTIFICAÇÕES",
                    `
                        As notificações do DH-ND estão <b>BLOQUEADAS neste aparelho.</b>
                        <br><br>
                        Você pode deixar de receber:
                        <br><br>
                        🏁 Ordem de largada<br>
                        ⏱️ Resultado da prova<br>
                        ✅ Confirmação da inscrição<br>
                        📢 Comunicados da organização
                        <br><br>
                        <b>Libere as notificações nas configurações do navegador/aparelho.</b>
                        <br><br>
                        Depois volte ao DH-ND e toque no sino.
                    `,
                    '<i class="fas fa-bell-slash" style="color:#d50000; font-size:35px;"></i>',
                    function() {
                        toast(
                            "LIBERE AS NOTIFICAÇÕES NAS CONFIGURAÇÕES DO CELULAR.",
                            "error"
                        );
                    }
                );

            }, 800);
        }
    }
}


function nav(t) { if (!maintenanceAllowsApp()) return; if (t !== 'profile') clearProfileRecoveryKey(); currentTab = t;
if (t !== 'adm') setMasterPasswordVisible(false);
if (['calendar','tempos','ranking','profile'].includes(t)) refreshAthleteCalendarIfNeeded();
try { localStorage.setItem(LAST_TAB_KEY, t); } catch (_) {} document.querySelectorAll('.bar-item').forEach(b => b.classList.remove('active')); if(document.getElementById('btn-'+t)) document.getElementById('btn-'+t).classList.add('active');
document.querySelectorAll('.c-sec').forEach(e => { e.style.display='none'; e.classList.remove('active'); }); const activeSec = document.getElementById('cont-'+t); if(activeSec) { activeSec.style.display='block'; activeSec.classList.add('active');
} if(t === 'tempos' || t === 'ranking') populatePublicFilters(t); if(t === 'profile') { updateCardLive(); loadProfileData(); loadMyRecoveryKey(); } if(t === 'adm') tryOpenAdmin(true);
else renderContent(t); }

window.abrirDHClub = function() {
    if (offlineDraftMode()) return toast('ABRA O DH-CLUB QUANDO A CONEXÃO VOLTAR.', 'error');
    window.location.href = 'dhclub.html';
};

// ==========================================================
// 8. TELA DE PERFIL DO USUÁRIO
// ==========================================================
function loadProfileData() { if(!loggedUser) return; document.getElementById('prof-edit-name').value = loggedUser.nome;
document.getElementById('prof-edit-city').value = loggedUser.city; document.getElementById('prof-edit-cat').value = loggedUser.cat; document.getElementById('prof-edit-team').value = loggedUser.team || ""; document.getElementById('prof-edit-tel').value = loggedUser.tel || ""; document.getElementById('prof-edit-uf').value = loggedUser.uf ||
"PE"; if(document.getElementById('prof-edit-cbc')) document.getElementById('prof-edit-cbc').value = loggedUser.cbc || ""; }

window.salvarFullProfile = async function() {
    if (!loggedUser) return;
    const cpf = loggedUser.cpf;
    const profile = db.users.find(user => user.cpf === cpf);
    if (!profile) return toast('ATLETA NÃO ENCONTRADO.', 'error');
    const fields = {
        team:document.getElementById('prof-edit-team').value.toUpperCase(),
        tel:document.getElementById('prof-edit-tel').value,
        uf:document.getElementById('prof-edit-uf').value,
        cbc:document.getElementById('prof-edit-cbc')?.value || ''
    };
    if (typeof offlineDraftMode==='function' && (offlineDraftMode() || (typeof offlineHasQueuedScoring==='function' && offlineHasQueuedScoring('users')))) {
        if (String(profile.cbc || '')!==String(fields.cbc || '')) return toast('A LICENÇA PRECISA DE CONEXÃO PARA SER ALTERADA.', 'error');
        const {cbc,...localFields}=fields;
        if(!queueOwnOfflineProfile(localFields)) return;
        updateCardLive();
        return toast('DADOS GUARDADOS NO APARELHO. SERÃO CONFIRMADOS QUANDO A INTERNET VOLTAR.');
    }
    Object.assign(profile, fields);
    if (!await saveDB('users')) return;
    if (loggedUser?.cpf === cpf) {
        loggedUser = db.users.find(user => user.cpf === cpf) || loggedUser;
        updateSessionStorage();
        updateCardLive();
    }
    toast('DADOS SALVOS!');
};

function getAuthenticatedProfileAccount(profile) {
    const account = auth?.currentUser;
    const cpf = cleanCPF(profile?.cpf);
    const uid = profile?.uid || (verifiedLoginIdentity?.cpf === cpf && verifiedLoginIdentity.uid);
    if (!uid || account?.uid !== uid || account.email?.toLowerCase() !== cpf + '@dhpe.com.br') return null;
    return account;
}

var recoveryGeneration=0, recoveryTimeout;
function keyElement(id) { return document.getElementById('prof-'+id); }
function keyMode(mode,message) {
    keyElement('key-editor').hidden=mode!=='edit';
    keyElement('key-unlock').hidden=mode!=='unlock';
    keyElement('key-retry').hidden=mode!=='retry';
    keyElement('recovery-key-help').textContent=message;
}
function clearProfileRecoveryKey() {
    recoveryGeneration=(recoveryGeneration||0)+1;
    clearTimeout(recoveryTimeout);
    keyElement('personal').value='';
    keyElement('recovery-password').value='';
    keyElement('unlock').disabled=false;
    keyElement('personal').disabled=false;
    document.getElementById('btn-create-recovery-key').disabled=false;
    keyMode('retry','');
}
function keySession(account,n) {
    return n===recoveryGeneration && !document.hidden && currentTab==='profile' &&
        loggedUser && getAuthenticatedProfileAccount(loggedUser)===account;
}
function showKeyEditor(key,message) {
    keyElement('personal').value=key;
    keyMode('edit',message);
    clearTimeout(recoveryTimeout);
    recoveryTimeout=setTimeout(clearProfileRecoveryKey,120000);
}
window.addEventListener('pagehide',clearProfileRecoveryKey);
document.addEventListener('visibilitychange',()=>{ if(document.hidden) clearProfileRecoveryKey(); });
async function loadMyRecoveryKey(unlock=false) {
    const password=unlock ? keyElement('recovery-password').value : '';
    clearProfileRecoveryKey();
    const n=recoveryGeneration;
    const account=loggedUser && getAuthenticatedProfileAccount(loggedUser);
    if (!account || isSuperAdmin(loggedUser) || ['ADMIN','ORGANIZER'].includes(loggedUser.role))
        return keyMode('none','Disponível para atletas autenticados.');
    if (!keySession(account,n)) return;
    if (!maintenanceOnlineReady()) return keyMode('retry','Conecte-se à internet para consultar a chave.');
    keyMode('wait','Consultando sua chave…');
    try {
        if (unlock) {
            if (!password) return keyMode('unlock','Informe a senha atual.');
            await account.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(account.email,password));
            if (!keySession(account,n)) return;
        }
        const data=await accountAction(account,{action:'profile-key',cpf:cleanCPF(loggedUser.cpf)});
        if (!keySession(account,n)) return;
        if (data?.state==='ready' && typeof data.key==='string')
            return showKeyEditor(data.key,'Para trocar, edite a chave e toque em Salvar chave.');
        if (data?.state==='legacy')
            return showKeyEditor('','Sua chave continua válida. Para exibi-la, salve a mesma chave ou escolha outra.');
        if (data?.state==='empty') return showKeyEditor('','Escolha uma chave para usar em Esqueci minha senha.');
        throw new Error();
    } catch(error) {
        if (!keySession(account,n)) return;
        if (error.code==='functions/permission-denied' || error.code?.startsWith('auth/'))
            return keyMode('unlock',unlock?'Não foi possível confirmar. Confira sua senha.':'Confirme sua senha para ver ou trocar a chave.');
        keyMode('retry','Não foi possível consultar sua chave. Tente novamente.');
    }
}
window.gerarMinhaChaveRecuperacao = async function() {
    const account=loggedUser && getAuthenticatedProfileAccount(loggedUser);
    const n=recoveryGeneration;
    const button=document.getElementById('btn-create-recovery-key');
    const field=keyElement('personal');
    if (!account || !keySession(account,n) || button.disabled || keyElement('key-editor').hidden) return;
    const personalKey=field.value.trim().normalize('NFC');
    if (personalKey.length<10 || personalKey.length>80) return keyMode('edit','Use de 10 a 80 caracteres.');
    button.disabled=field.disabled=true;
    const cpf=cleanCPF(loggedUser.cpf);
    keyMode('edit','Salvando…');
    try {
        const saved=await accountAction(account,{action:'recovery-key',cpf,personalKey});
        if (!keySession(account,n)) return;
        if (!saved?.saved) throw new Error();
        const verified=await accountAction(account,{action:'profile-key',cpf});
        if (!keySession(account,n)) return;
        if (verified?.key!==personalKey) throw new Error();
        showKeyEditor(verified.key,'Chave salva. Use-a com seu CPF em Esqueci minha senha.');
    } catch(error) {
        if (!keySession(account,n)) return;
        if (error.code==='functions/invalid-argument') return keyMode('edit','Evite CPF, repetições e sequências simples.');
        clearProfileRecoveryKey();
        if (error.code==='functions/permission-denied') return keyMode('unlock','Sessão expirada. Confirme a senha e confira sua chave.');
        keyMode('retry','Não foi possível confirmar. Consulte a chave antes de tentar novamente.');
    } finally {
        if (keySession(account,n)) button.disabled=field.disabled=false;
    }
};

let profilePasswordSaving = false;
window.mudarSenhaPerfil = async function() {
    if (profilePasswordSaving) return;

    const profile = loggedUser;
    const account = getAuthenticatedProfileAccount(profile);
    if (!account) return toast('ENTRE NOVAMENTE NA SUA CONTA PARA ALTERAR A SENHA.', 'error');

    const currentPass = document.getElementById('prof-current-pass');
    const currentPassRow = document.getElementById('prof-current-pass-row');
    const newPass = document.getElementById('prof-new-pass');
    const button = document.getElementById('btn-update-profile-password');
    const password = newPass.value;
    if (password.length < 6) return toast('A NOVA SENHA DEVE TER NO MÍNIMO 6 CARACTERES.', 'error');
    if (!currentPassRow.hidden && !currentPass.value) {
        currentPass.focus();
        return toast('DIGITE A SENHA ATUAL PARA CONFIRMAR.', 'error');
    }

    profilePasswordSaving = true;
    button.disabled = true;
    try {
        if (!currentPassRow.hidden) {
            const credential = firebase.auth.EmailAuthProvider.credential(account.email, currentPass.value.padEnd(6, '0'));
            await account.reauthenticateWithCredential(credential);
            if (getAuthenticatedProfileAccount(loggedUser) !== account) {
                return toast('SUA SESSÃO MUDOU. ENTRE NOVAMENTE PARA ALTERAR A SENHA.', 'error');
            }
        }
        await account.updatePassword(password);
        currentPass.value = '';
        currentPassRow.hidden = true;
        newPass.value = '';
        toast('SENHA ATUALIZADA COM SUCESSO!');
    } catch (error) {
        switch (error?.code) {
            case 'auth/requires-recent-login':
                currentPassRow.hidden = false;
                currentPass.focus();
                toast('CONFIRME A SENHA ATUAL. SE ENTROU COM UM CÓDIGO TEMPORÁRIO QUE JÁ EXPIROU, PEÇA UM NOVO.', 'error');
                break;
            case 'auth/wrong-password':
            case 'auth/invalid-credential':
            case 'auth/invalid-login-credentials':
                toast('SENHA ATUAL INCORRETA. CONFIRA OU FALE COM O SUPORTE.', 'error');
                break;
            case 'auth/weak-password':
            case 'auth/password-does-not-meet-requirements':
                toast('A SENHA NÃO ATENDE AOS REQUISITOS. ESCOLHA OUTRA SENHA.', 'error');
                break;
            case 'auth/network-request-failed':
            case 'auth/timeout':
                toast('NÃO FOI POSSÍVEL CONFIRMAR A TROCA. VERIFIQUE A INTERNET.', 'error');
                break;
            default:
                toast('NÃO FOI POSSÍVEL ALTERAR A SENHA. ENTRE NOVAMENTE OU FALE COM O SUPORTE.', 'error');
        }
    } finally {
        button.disabled = false;
        profilePasswordSaving = false;
    }
};

window.uploadSelfie = function(input) {
    if (!loggedUser || !input.files?.[0]) return;
    const cpf = loggedUser.cpf;
    toast('PROCESSANDO FOTO... AGUARDE');
    compressImage(input.files[0], 400, async base64 => {
        if (!base64) return toast('ERRO AO PROCESSAR FOTO', 'error');
        try {
            const url = await uploadImageToStorage(base64, 'selfies/piloto_' + cleanCPF(cpf) + '_' + Date.now() + '.jpg');
            if (!url) return toast('ERRO AO SALVAR FOTO NA NUVEM', 'error');
            if (loggedUser?.cpf !== cpf) return toast('SUA SESSÃO MUDOU. ENTRE NOVAMENTE.', 'error');
            const profile = db.users.find(user => user.cpf === cpf);
            if (!profile) return toast('ATLETA NÃO ENCONTRADO.', 'error');
            profile.selfie = url;
            if (!await saveDB('users')) return;
            if (loggedUser?.cpf === cpf) {
                loggedUser = db.users.find(user => user.cpf === cpf) || loggedUser;
                updateSessionStorage();
                updateCardLive();
            }
            toast('FOTO ATUALIZADA COM SUCESSO!');
            input.value = '';
        } catch (_) {
            toast('FALHA DE CONEXÃO AO ENVIAR FOTO', 'error');
        }
    });
};

function updateCardLive() { if(!loggedUser) return; const setText = (id, val) => { const el = document.getElementById(id);
if(el) el.innerText = val; }; setText('card-name', loggedUser.nome); setText('card-cat', window.DHNDCategories.categoryLabel(loggedUser.cat)); setText('card-city', `${loggedUser.city} - ${loggedUser.uf || 'PE'}`); setText('card-cpf', loggedUser.cpf);
setText('card-team', loggedUser.team || "INDEPENDENTE"); setText('card-cbc', loggedUser.cbc || "NÃO INFORMADA"); const img = document.getElementById('card-img-display'); if(img) { img.crossOrigin = "anonymous";
let picUrl = loggedUser.selfie || "https://via.placeholder.com/80"; img.src = picUrl; } const yearEl = document.getElementById('card-year-display'); if(yearEl) yearEl.innerText = SYSTEM_YEAR;
const isUserReleased = window.isCarteirinhaLiberada(loggedUser); const layer = document.getElementById('id-locked-layer'); const btn = document.getElementById('btn-dl-card');
const pendingCard = athleteCalendar && !isUserReleased && athleteCalendar.cardReleased === null;
if (layer) {
    layer.querySelector('h3').textContent = pendingCard ? 'EM CONSULTA' : 'EM ANÁLISE';
    layer.querySelector('p').textContent = pendingCard ? 'Liberação ainda não confirmada.' : 'Aguardando liberação da organização.';
}
if(isUserReleased) { if(layer) layer.style.display = 'none'; if(btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save"></i> SALVAR CARTEIRINHA';
btn.style.background = 'var(--pe-blue)'; } } else { if(layer) layer.style.display = 'flex'; if(btn) { btn.disabled = true;
btn.innerHTML = pendingCard ? 'AGUARDANDO CONFIRMAÇÃO' : '<i class="fas fa-lock"></i> BLOQUEADO'; btn.style.background = '#999'; } } }

// ==========================================================
// 9. EVENTOS, INSCRIÇÕES E LISTAS DE CONTEÚDO (HOME)
// ==========================================================
function registrationCategoryName(value) {
    return window.normalizeCatName(value).replace(/\s*\((?:EXTRA|OFICIAL)\)\s*$/i, '').trim();
}

function hasAuthenticatedRegistrationSession() {
    if (!loggedUser || !auth || !auth.currentUser) return false;
    const current = auth.currentUser;
    return String(current.email || '').toLowerCase() === cleanCPF(loggedUser.cpf) + '@dhpe.com.br' &&
        (!loggedUser.uid || loggedUser.uid === current.uid);
}

const nonOfficialFeeFields = [
    ['ESTREANTE', 'adm-evt-v-iniciante'],
    ['RÍGIDA', 'adm-evt-v-rigida-non'],
    ['FEMININO', 'adm-evt-v-feminino'],
    ['MASTER C', 'adm-evt-v-masterc'],
    ['MASTER B', 'adm-evt-v-masterb'],
    ['MASTER A', 'adm-evt-v-mastera'],
    ['JUNIOR', 'adm-evt-v-junior'],
    ['SUB-30', 'adm-evt-v-sub30'],
    ['ELITE', 'adm-evt-v-elite'],
    ['ENDURO', 'adm-evt-v-enduro-non'],
];
function nonOfficialRegistrationCategories(evt) {
    if (!evt || evt.type !== 'NON_OFFICIAL') return [];
    const categories = new Map();
    const generalPrice = evt.val != null && String(evt.val).trim() !== '' ? String(evt.val) : '0,00';
    for (const category of window.DHNDCategories.withEnduro(db.config?.categories)) {
        if (!category || category.active !== true || !String(category.name || '').trim()) continue;
        const name = registrationCategoryName(category.name);
        categories.set(name, {name, price: generalPrice});
    }
    for (const rawName of Object.keys(evt.extraVals || {})) {
        if (!String(rawName).trim()) continue;
        const name = registrationCategoryName(rawName);
        const price = configuredExtraPrice(evt, name) || generalPrice;
        categories.set(name, {name, price});
    }
    return [...categories.values()].sort((left, right) => window.DHNDCategories.compareStartOrder(left.name, right.name));
}

function configuredExtraPrice(evt, name) {
    const category = registrationCategoryName(name);
    const fees = evt.extraVals || {};
    const value = fees[category] ?? Object.entries(fees)
        .find(([saved]) => registrationCategoryName(saved) === category)?.[1];
    return String(value ?? '').trim();
}

function officialExtraRegistrationCategories(evt) {
    const allowed = new Set(['ESTREANTE', 'RÍGIDA', 'ENDURO', 'OPEN', 'E-BIKE', 'PCD']);
    const generalPrice = String(evt.val ?? '').trim() || '0,00';
    const names = new Set(window.DHNDCategories.withEnduro(db.config?.categories)
        .filter(category => category.active)
        .map(category => registrationCategoryName(category.name))
        .filter(name => allowed.has(name)));
    return [...names].sort(window.DHNDCategories.compareStartOrder)
        .map(name => ({name, price:configuredExtraPrice(evt, name) || generalPrice}));
}

function escapeRegistrationOption(value) {
    return String(value).replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
}

window.iniciarInscricao = function(evtId, mode = 'MAIN') {
    if(!loggedUser) return toast("FAÇA LOGIN PARA INSCREVER-SE", "error");
    const evt = db.events.find(e => e.id == evtId); if(!evt) return toast("EVENTO NÃO ENCONTRADO", "error"); if(!loggedUser.inscricoes) loggedUser.inscricoes = [];
    if (evt.type === 'NON_OFFICIAL' && !hasAuthenticatedRegistrationSession()) {
        return toast('FAÇA LOGIN NOVAMENTE PARA INSCREVER-SE', 'error');
    }
        // Bloqueia novas inscrições após a data/hora programada.
    if (inscricoesEstaoEncerradas(evt)) {

        return toast(
            "INSCRIÇÕES ENCERRADAS PARA ESTE EVENTO",
            "error"
        );
    }
    const minhasInscricoes = loggedUser.inscricoes.filter(i => String(i.id) === String(evtId));
    if (evt.type === 'NON_OFFICIAL' && mode !== 'EXTRA') {
        const existing = mode === 'MAIN' ? minhasInscricoes.find(item => !item.extraCat) :
            minhasInscricoes.find(item => registrationCategoryName(item.extraCat || loggedUser.cat) === registrationCategoryName(mode));
        if (existing) {
            currentInscricaoPendente = null;
            abrirModalPagamento(evt, existing);
            return;
        }
        if (mode === 'MAIN') mode = 'EXTRA';
        else if (!nonOfficialRegistrationCategories(evt).some(category => category.name === registrationCategoryName(mode))) {
            return toast('CATEGORIA NÃO DISPONÍVEL NESTE EVENTO', 'error');
        }
    }
    if (minhasInscricoes.length >= 3) return toast("MÁXIMO DE 3 INSCRIÇÕES ATINGIDO!", "error");
    
    if(mode === 'EXTRA') { 
        tempEvtIdExtra = evtId; 
        const selectExtra = document.getElementById('extra-sub-cat');
        let catsOptionsHtml = '<option value="">SELECIONE...</option>';
        
        // Mapeia as categorias já inscritas para OMITIR na lista de opções
        const categoriasJaInscritas = minhasInscricoes.map(i => {
            let nomeCat = i.extraCat ? i.extraCat : loggedUser.cat;
            return registrationCategoryName(nomeCat);
        });
        
        const categories = evt.type === 'NON_OFFICIAL' ? nonOfficialRegistrationCategories(evt) : officialExtraRegistrationCategories(evt);
        categories.forEach(category => {
            if (!categoriasJaInscritas.includes(category.name)) {
                catsOptionsHtml += `<option value="${escapeRegistrationOption(category.name)}">${escapeRegistrationOption(category.name)} - R$ ${escapeRegistrationOption(category.price)}</option>`;
            }
        });
        selectExtra.innerHTML = catsOptionsHtml;
        const categoryHelp = document.getElementById('extra-sub-help');
        const categoryLabel = document.getElementById('extra-sub-label');
        if (categoryHelp) categoryHelp.textContent = evt.type === 'NON_OFFICIAL'
            ? 'Escolha qualquer categoria disponível neste evento. A carteirinha bloqueada e a categoria do perfil não impedem esta inscrição.'
            : 'Escolha uma categoria permitida para sua inscrição (Não Oficial):';
        if (categoryLabel) categoryLabel.textContent = evt.type === 'NON_OFFICIAL' ? 'CATEGORIA DO EVENTO' : 'CATEGORIA EXTRA';
        const listDiv = document.getElementById('extra-existing-list'); 
        const container = document.getElementById('extra-existing-subs'); 
        
        if (minhasInscricoes.length > 0) { 
            container.style.display = 'block';
            listDiv.innerHTML = minhasInscricoes.map(s => { 
                // Padroniza a cor forçando a classe 'badge-cat' (Azul padrão)
                const cClass = "badge-cat"; 
                // Remove o texto "(EXTRA)" ou "(OFICIAL)" da visualização
                let display = window.DHNDCategories.categoryLabel(s.extraCat || loggedUser.cat);
                display = display.replace(" (EXTRA)", "").replace(" (OFICIAL)", ""); 
                
                const statusHtml = s.status === 'PENDENTE' ? `<button class="btn-mini-adm btn-jump" style="background:orange; color:white; font-weight:bold; box-shadow:0 2px 4px rgba(0,0,0,0.2); margin-left:10px; cursor:pointer;" onclick="fecharModal('modal-extra-sub'); iniciarInscricao(${evtId}, '${s.extraCat ? s.extraCat : 'MAIN'}')"><i class="fas fa-qrcode"></i> PAGAR INSCRIÇÃO</button>` : `<i class="fas fa-check-circle" style="color:green; margin-left:10px;"></i>`; 
                
                return `<div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #ddd; padding-bottom:5px;"><span class="${cClass}">${display}</span> ${statusHtml}</div>`; 
            }).join('');
        } else { 
            container.style.display = 'none'; 
        } 
        openModal('modal-extra-sub'); 
        return;
    }
    
    if (mode === 'MAIN' && evt.type !== 'NON_OFFICIAL') { 
        const freshUser = db.users.find(u => u.cpf === loggedUser.cpf);
        const liberacaoGlobal =
    window.isCarteirinhaGlobalLiberada();

const liberacaoUsuario =
    freshUser &&
    window.isCarteirinhaLiberada(freshUser);
        const jaInscritoOficial = loggedUser.inscricoes.some(i => String(i.id) === String(evtId) && !i.extraCat); 
        if (!liberacaoGlobal && !liberacaoUsuario && !jaInscritoOficial) { 
            tempEvtIdExtra = evtId;
            openModal('modal-lock-alert'); 
            return; 
        } 
    }
    
    let inscExistente = mode === 'MAIN' ? minhasInscricoes.find(i => !i.extraCat) : minhasInscricoes.find(i => window.normalizeCatName(i.extraCat) === window.normalizeCatName(mode)); 
    if (inscExistente) { abrirModalPagamento(evt, inscExistente); return; }
    if (mode !== 'MAIN' && evt.type !== 'NON_OFFICIAL'
        && !officialExtraRegistrationCategories(evt).some(category => category.name === registrationCategoryName(mode))) {
        return toast('CATEGORIA NÃO DISPONÍVEL NESTE EVENTO', 'error');
    }
    currentInscricaoPendente = { id: evtId, status: 'PENDENTE', date: new Date().toISOString(), extraCat: mode === 'MAIN' ? null : (evt.type === 'NON_OFFICIAL' ? window.normalizeCatName(mode) : mode) }; 
    abrirModalPagamento(evt, currentInscricaoPendente);
};


window.redirectFromLockToExtra = function() {
    const evtId = tempEvtIdExtra;

    fecharModal('modal-lock-alert');

    if (!evtId) {
        return toast(
            "EVENTO NÃO ENCONTRADO",
            "error"
        );
    }

    window.iniciarInscricao(
        evtId,
        'EXTRA'
    );
};


window.confirmarInscricaoExtra = function() {
    if (!loggedUser) return toast('FAÇA LOGIN PARA INSCREVER-SE', 'error');
    const evt = db.events.find(event => String(event.id) === String(tempEvtIdExtra));
    if (!evt) return toast('EVENTO NÃO ENCONTRADO', 'error');
    if (evt.type === 'NON_OFFICIAL' && !hasAuthenticatedRegistrationSession()) {
        return toast('FAÇA LOGIN NOVAMENTE PARA INSCREVER-SE', 'error');
    }
    if (inscricoesEstaoEncerradas(evt)) return toast('INSCRIÇÕES ENCERRADAS PARA ESTE EVENTO', 'error');
    const catEscolhida = document.getElementById('extra-sub-cat').value;
    if (!catEscolhida) return toast('SELECIONE A CATEGORIA!', 'error');
    const name = registrationCategoryName(catEscolhida);
    const categories = evt.type === 'NON_OFFICIAL' ? nonOfficialRegistrationCategories(evt) : officialExtraRegistrationCategories(evt);
    if (!categories.some(category => category.name === name)) {
        return toast('CATEGORIA NÃO DISPONÍVEL NESTE EVENTO', 'error');
    }
    const subscriptions = (loggedUser.inscricoes || []).filter(item => String(item.id) === String(tempEvtIdExtra));
    if (subscriptions.some(item => registrationCategoryName(item.extraCat || loggedUser.cat) === name)) {
        return toast('VOCÊ JÁ ESTÁ NESSA CATEGORIA!', 'error');
    }
    if (subscriptions.length >= 3) return toast('MÁXIMO DE 3 INSCRIÇÕES ATINGIDO!', 'error');
    currentInscricaoPendente = { id: tempEvtIdExtra, status: 'PENDENTE', date: new Date().toISOString(), extraCat: window.normalizeCatName(catEscolhida) };
    fecharModal('modal-extra-sub');
    abrirModalPagamento(evt, currentInscricaoPendente);
};
window.abrirModalPagamento = function(evt, inscPendente) { 
    currentPayId = {id: parseInt(evt.id), name: evt.t}; 
    let finalPrice = String(evt.val ?? '').trim() || '0,00';
    
    if (evt.type === 'NON_OFFICIAL') {
        const catNormalized = inscPendente && inscPendente.extraCat ?
        window.normalizeCatName(inscPendente.extraCat) : window.normalizeCatName(loggedUser.cat);
        const chosenCategory = nonOfficialRegistrationCategories(evt).find(category => category.name === registrationCategoryName(catNormalized));
        if (chosenCategory) finalPrice = chosenCategory.price;
    } else if (inscPendente?.extraCat) {
        finalPrice = configuredExtraPrice(evt, inscPendente.extraCat) || finalPrice;
    }

    const valorEl = document.getElementById('pix-valor-display');
    const pixEl = document.getElementById('pix-copy'); 
    if(valorEl) valorEl.innerText = "R$ " + finalPrice; 
    if(pixEl) pixEl.innerText = evt.pix || "Chave não cadastrada"; 
    openModal('modal-pix');
};

let rosterRegistrationInProgress = false;

async function commitRosterRegistration(sendReceipt) {
    if (rosterRegistrationInProgress) return false;
    if (!currentPayId || !loggedUser) return toast('ENTRE NOVAMENTE PARA CONSULTAR A INSCRIÇÃO.', 'error');
    const payment = currentPayId;
    const candidate = currentInscricaoPendente;
    const viewer = loggedUser;
    const buttons = ['btn-confirmar-insc', 'btn-ja-paguei'].map(id => document.getElementById(id)).filter(Boolean);
    let popup = null;
    let receiptOpened = false;
    rosterRegistrationInProgress = true;
    buttons.forEach(button => { button.disabled = true; });
    try {
        if (sendReceipt && candidate && typeof window.open === 'function') {
            popup = window.open('about:blank', '_blank');
            if (popup) popup.opener = null;
        }
        if (candidate) {
            const profile = db.users.find(user => cleanCPF(user.cpf) === cleanCPF(viewer.cpf) && (!viewer.uid || user.uid === viewer.uid));
            if (!profile) return toast('ATLETA NÃO ENCONTRADO. ENTRE NOVAMENTE.', 'error');
            const category = registrationCategoryName(candidate.extraCat || profile.cat);
            const entries = profile.inscricoes || [];
            const existing = entries.some(item => String(item.id) === String(candidate.id) && registrationCategoryName(item.extraCat || profile.cat) === category);
            if (!existing) {
                profile.inscricoes = [...entries, candidate];
                if (!await saveDB('users')) return false;
                const categoryLabel = window.DHNDCategories.categoryLabel(candidate.extraCat || profile.cat);
                window.enviarNotificacao('Nova Inscrição Pendente: ' + profile.nome + ' - Etapa: ' + payment.name + ' (' + categoryLabel + ')', 'EVENT_TEAM', null, payment.id);
                window.dispararPushParaEquipe(payment.id, sendReceipt ? 'Comprovante Enviado! 🧾' : 'Nova Inscrição! 🚴‍♂️',
                    profile.nome + (sendReceipt ? ' enviou comprovante para ' : ' se inscreveu em ') + payment.name + ' (' + categoryLabel + ').');
            }
            if (cleanCPF(loggedUser?.cpf) === cleanCPF(viewer.cpf) && (!viewer.uid || loggedUser.uid === viewer.uid)) {
                loggedUser = db.users.find(user => cleanCPF(user.cpf) === cleanCPF(viewer.cpf) && (!viewer.uid || user.uid === viewer.uid)) || loggedUser;
                updateSessionStorage();
            }
            renderContent('calendar');
        }
        if (currentPayId !== payment || currentInscricaoPendente !== candidate || !loggedUser || cleanCPF(loggedUser.cpf) !== cleanCPF(viewer.cpf) || (viewer.uid && loggedUser.uid !== viewer.uid)) {
            return true;
        }
        currentInscricaoPendente = null;
        if (sendReceipt) {
            const event = db.events.find(item => String(item.id) === String(payment.id));
            const phone = event?.wpp || db.config.phone;
            const text = 'Olá!\nRealizei o pagamento da inscrição.\n\n*Atleta:* ' + viewer.nome + '\n*Evento:* ' + payment.name + '\n\nSegue o comprovante:';
            if (popup && phone) {
                popup.location.replace('https://wa.me/55' + cleanCPF(phone) + '?text=' + encodeURIComponent(text));
                receiptOpened = true;
            } else if (phone) {
                openWhatsApp(phone, text);
            }
        } else {
            toast(candidate ? 'INSCRIÇÃO REGISTRADA COMO PENDENTE!' : 'Sua inscrição já foi registrada.', 'info');
        }
        fecharModal('modal-pix');
        return true;
    } finally {
        if (popup && !receiptOpened) popup.close();
        rosterRegistrationInProgress = false;
        buttons.forEach(button => { button.disabled = false; });
    }
}

window.confirmarInscricaoPendente = function() {
    return commitRosterRegistration(false);
};
window.enviarComprovanteWhatsApp = function() {
    return commitRosterRegistration(true);
};
window.verDetalhesEvento = function(id) { 
    const e = db.events.find(x => String(x.id) === String(id)); if(!e) return;
    document.getElementById('det-evt-title').innerText = e.t; document.getElementById('det-evt-info').innerText = `${e.d} | ${e.city}`; document.getElementById('det-evt-img').src = e.img || ""; const ptsDiv = document.getElementById('det-evt-points');
    if(ptsDiv) { let html = ""; if(!window.DHNDScoring.isScoringEvent(e)) { html = '<div style="grid-column:span 5; padding:10px; color:#64748b; font-size:12px;">Este evento não soma pontos no ranking.</div>'; } else { if(e.points) { html += `<div style="grid-column:span 5; font-size:10px; font-weight:bold; margin-bottom:5px; color:#15803d; border-bottom:1px solid #ddd;">PONTUAÇÃO CORRIDA</div>`;
    html += e.points.map((p, i) => `<div style="background:#f0fdf4; padding:5px; text-align:center; font-size:10px; border-radius:4px; border:1px solid #bbf7d0;"><b>${i+1}º</b><br>${p}</div>`).join('');
    } if(e.hasQualify && e.qPoints) { html += `<div style="grid-column:span 5; font-size:10px; font-weight:bold; margin-top:10px; margin-bottom:5px; color:#d65a00; border-bottom:1px solid #ddd;">PONTUAÇÃO QUALIFY</div>`;
    html += e.qPoints.map((p, i) => `<div style="background:#fff7ed; padding:5px; text-align:center; font-size:10px; border-radius:4px; border:1px solid #fed7aa;"><b>${i+1}º</b><br>${p}</div>`).join(''); } } ptsDiv.innerHTML = html;
    } const galDiv = document.getElementById('det-evt-gallery-area'); const galScroll = document.getElementById('det-evt-gallery-scroll'); if(galDiv && galScroll) { if(e.gallery && e.gallery.length > 0) { galDiv.style.display = 'block';
    currentGalleryList = e.gallery; galScroll.innerHTML = e.gallery.map((img, idx) => `<img src="${img}" class="gallery-scroll-item" onclick="openGalleryViewer(${idx})">`).join(''); } else { galDiv.style.display = 'none';
    } } openModal('modal-event-details'); 
};

window.verGaleriaEvento = function(id) { const e = db.events.find(x => String(x.id) === String(id)); if(!e) return;
let fotos = []; if(e.img) fotos.push(e.img); if(e.gallery && e.gallery.length > 0) fotos = fotos.concat(e.gallery);
if(fotos.length === 0) return toast("Nenhuma foto disponível para este evento.", "error"); currentGalleryList = fotos; openGalleryViewer(0); };
window.openGalleryViewer = function(index) { currentGalleryIndex = index; const img = document.getElementById('gallery-main-img'); const counter = document.getElementById('gallery-counter'); if(img) img.src = currentGalleryList[index];
if(counter) counter.innerText = `${index + 1} / ${currentGalleryList.length}`; openModal('modal-gallery-view'); };
window.navGallery = function(direction) { let newIndex = currentGalleryIndex + direction;
if(newIndex < 0) newIndex = currentGalleryList.length - 1; if(newIndex >= currentGalleryList.length) newIndex = 0; openGalleryViewer(newIndex); };
window.abrirTicket = function(evtId) { const e = db.events.find(x => String(x.id) === String(evtId)); if(!e || !loggedUser) return; document.getElementById('share-event-name').innerText = e.t;
document.getElementById('share-event-details').innerText = `${e.d} | ${e.city}`; document.getElementById('share-piloto-name').innerText = loggedUser.nome; document.getElementById('share-piloto-details').innerText = `${window.DHNDCategories.categoryLabel(loggedUser.cat)} • ${loggedUser.city}`; document.getElementById('ticket-year-display').innerText = getEventYear(e); openModal('modal-share'); };
window.verOrdemLargada = function() {
    if (!loggedUser) return toast("Faça login", "error");

    const listDiv = document.getElementById('ordem-largada-list');
    if (!listDiv) return;

    listDiv.innerHTML = '';

    const cpfLogado = cleanCPF(loggedUser.cpf);
    const agora = new Date();

    // ======================================================
    // SOMENTE PAGO/CONFIRMADO OU ISENTO PODE VISUALIZAR
    // ======================================================
    const inscricoesValidas = (loggedUser.inscricoes || []).filter(insc => {

        if (!insc) return false;

        if (
            insc.status !== 'CONFIRMADO' &&
            insc.status !== 'ISENTO'
        ) {
            return false;
        }

        const evt = db.events.find(
            e => String(e.id) === String(insc.id)
        );

        if (!evt || evt.status === 'CANCELLED') {
            return false;
        }

        const fimEvento = getEventoEndDate(evt);

        if (
            fimEvento &&
            agora > fimEvento
        ) {
            return false;
        }

        return true;
    });


    // ======================================================
    // USUÁRIO PENDENTE / SEM INSCRIÇÃO VÁLIDA
    // ======================================================
    if (inscricoesValidas.length === 0) {

        listDiv.innerHTML = `
            <div
                style="
                    padding:18px;
                    text-align:center;
                    background:#fff7ed;
                    border:1px solid #fdba74;
                    border-radius:10px;
                    color:#9a3412;
                "
            >
                <i
                    class="fas fa-lock"
                    style="font-size:24px; margin-bottom:8px;">
                </i>

                <br>

                <b>ORDEM DE LARGADA BLOQUEADA</b>

                <br>

                <span
                    style="
                        font-size:11px;
                        display:block;
                        margin-top:6px;
                        line-height:1.4;
                    "
                >
                    A visualização é exclusiva para atletas com inscrição
                    <b>PAGA/CONFIRMADA</b> ou <b>ISENTA</b> nesta etapa.
                </span>
            </div>
        `;

        openModal('modal-ordem-largada');

        return;
    }


    const eventosIds = [
        ...new Set(
            inscricoesValidas.map(
                i => String(i.id)
            )
        )
    ];


    let encontrouEventoPublicado = false;


    eventosIds.forEach(evtId => {

        const evt = db.events.find(
            e => String(e.id) === String(evtId)
        );

        if (!evt) return;


        // ==================================================
        // LIBERAÇÃO SOMENTE MANUAL
        // A DATA/HORA É APENAS PREVISÃO
        // ==================================================
        const isReleased =
            evt.startListPublished === true;


        if (!isReleased) {

            let previsaoTexto =
                'Aguarde a liberação da organização.';


            if (evt.startListDate) {

                const dataPrevista =
                    new Date(evt.startListDate);

                if (
                    !Number.isNaN(
                        dataPrevista.getTime()
                    )
                ) {

                    previsaoTexto =
                        'Previsão: ' +
                        dataPrevista.toLocaleString(
                            'pt-BR'
                        );
                }
            }


            listDiv.innerHTML += `
                <div
                    style="
                        background:#fff8e1;
                        border:1px solid #ffe082;
                        padding:12px;
                        border-radius:10px;
                        margin-bottom:12px;
                    "
                >
                    <b
                        style="
                            color:var(--pe-blue);
                            font-size:13px;
                        "
                    >
                        🏁 ${evt.t}
                    </b>

                    <div
                        style="
                            color:#d65a00;
                            font-size:11px;
                            font-weight:bold;
                            margin-top:8px;
                            line-height:1.4;
                        "
                    >
                        <i class="fas fa-clock"></i>
                        ORDEM AINDA NÃO PUBLICADA

                        <br>

                        <span
                            style="
                                font-weight:600;
                                color:#7c2d12;
                            "
                        >
                            ${previsaoTexto}
                        </span>
                    </div>
                </div>
            `;

            return;
        }


        encontrouEventoPublicado = true;


        // ==================================================
        // TODOS OS ATLETAS CONFIRMADOS/ISENTOS DA ETAPA
        // ==================================================
        const competidores = [];
        const qualifyFor = window.DHNDCategories.qualifyResults(evt.id, db.tempos, window.normalizeCatName);


        db.users.forEach(u => {

            (u.inscricoes || []).forEach(insc => {

                if (
                    String(insc.id) !==
                    String(evt.id)
                ) {
                    return;
                }


                if (
                    insc.status !== 'CONFIRMADO' &&
                    insc.status !== 'ISENTO'
                ) {
                    return;
                }


                const cat =
                    window.normalizeCatName(
                        insc.extraCat || u.cat
                    );


                competidores.push({

                    cpf:
                        u.cpf,

                    name:
                        u.nome || '',

                    city:
                        u.city || '',

                    uf:
                        u.uf || 'PE',

                    cat:
                        cat,

                    placa: getPlacaAtletaEvento(u, evt.id, insc),

                    qualify: qualifyFor(u.cpf, cat)

                });

            });

        });


        if (competidores.length === 0) {

            listDiv.innerHTML += `
                <div
                    style="
                        padding:15px;
                        color:#666;
                        text-align:center;
                    "
                >
                    Nenhum atleta confirmado/isento nesta etapa.
                </div>
            `;

            return;
        }


        // ==================================================
        // CATEGORIAS PRESENTES NA ETAPA
        // ==================================================
        const categoriasPresentes = [
            ...new Set(
                competidores.map(
                    c => c.cat
                )
            )
        ];


        categoriasPresentes.sort(comparePublicCategories);


        // ==================================================
        // CATEGORIA(S) DO ATLETA LOGADO
        // ==================================================
        const minhasCats =
            inscricoesValidas

                .filter(
                    i =>
                        String(i.id) ===
                        String(evt.id)
                )

                .map(
                    i =>
                        window.normalizeCatName(
                            i.extraCat ||
                            loggedUser.cat
                        )
                );


        // ==================================================
        // MONTA LISTA POR CATEGORIA
        // ==================================================
        const listasPorCat = {};


        categoriasPresentes.forEach(cat => {

            const lista =
                competidores.filter(
                    c => c.cat === cat
                );


            lista.sort((a, b) => window.DHNDCategories.compareQualifyStart(a.qualify, b.qualify) || a.name.localeCompare(b.name, 'pt-BR'));


            listasPorCat[cat] =
                lista;

        });


        // ==================================================
        // SUA LARGADA
        // ==================================================
        let minhaLargadaHtml = '';


        [
            ...new Set(minhasCats)
        ].forEach(cat => {

            const lista =
                listasPorCat[cat] || [];


            const pos =
                lista.findIndex(
                    c =>
                        cleanCPF(c.cpf) ===
                        cpfLogado
                );


            const meuRegistro =
                pos > -1
                    ? lista[pos]
                    : null;


            if (!meuRegistro) {
                return;
            }


            minhaLargadaHtml += `
                <div
                    style="
                        background:white;
                        border:1px solid #bfdbfe;
                        border-left:5px solid var(--pe-blue);
                        border-radius:8px;
                        padding:9px;
                        margin-top:7px;
                    "
                >
                    <div
                        style="
                            display:grid;
                            grid-template-columns:1fr auto;
                            gap:8px;
                            align-items:center;
                        "
                    >
                        <div>

                            <div
                                style="
                                    font-size:9px;
                                    color:#64748b;
                                    font-weight:800;
                                "
                            >
                                CATEGORIA
                            </div>

                            <div
                                style="
                                    font-size:13px;
                                    color:var(--pe-blue);
                                    font-weight:900;
                                "
                            >
                                ${cat}
                            </div>

                            <div
                                style="
                                    font-size:10px;
                                    color:#475569;
                                    margin-top:3px;
                                "
                            >
                                PLACA:
                                <b>
                                    ${meuRegistro.placa || '—'}
                                </b>
                            </div>

                        </div>


                        <div
                            style="
                                text-align:center;
                                background:#fffbeb;
                                border:1px solid #fde68a;
                                border-radius:8px;
                                padding:7px 10px;
                                min-width:72px;
                            "
                        >

                            <div
                                style="
                                    font-size:9px;
                                    color:#92400e;
                                    font-weight:800;
                                "
                            >
                                POSIÇÃO
                            </div>

                            <div
                                style="
                                    font-size:20px;
                                    color:#b45309;
                                    font-weight:900;
                                "
                            >
                                ${pos + 1}º
                            </div>

                        </div>

                    </div>
                </div>
            `;

        });


        // ==================================================
        // CABEÇALHO DO EVENTO
        // ==================================================
        let html = `

            <div
                style="
                    background:linear-gradient(
                        135deg,
                        #0038a8,
                        #0f172a
                    );
                    color:white;
                    border-radius:12px;
                    padding:12px;
                    margin-bottom:10px;
                    box-shadow:0 4px 12px rgba(0,0,0,.15);
                "
            >

                <div
                    style="
                        font-size:15px;
                        font-weight:900;
                    "
                >
                    🏁 ${evt.t}
                </div>

                <div
                    style="
                        font-size:9px;
                        opacity:.8;
                        margin-top:2px;
                    "
                >
                    ORDEM DE LARGADA PUBLICADA
                </div>

            </div>


            <div
                style="
                    background:#eff6ff;
                    border:1px solid #bfdbfe;
                    border-radius:10px;
                    padding:10px;
                    margin-bottom:10px;
                "
            >

                <div
                    style="
                        font-size:11px;
                        color:#1e3a8a;
                        font-weight:900;
                    "
                >
                    <i class="fas fa-user"></i>
                    SUA LARGADA
                </div>

                ${
                    minhaLargadaHtml ||
                    `
                    <div
                        style="
                            font-size:10px;
                            color:#64748b;
                            margin-top:6px;
                        "
                    >
                        Seu registro não foi localizado na lista publicada.
                    </div>
                    `
                }

            </div>


            <div
                style="
                    background:#f8fafc;
                    border:1px solid #e2e8f0;
                    border-radius:10px;
                    padding:10px;
                    margin-bottom:12px;
                "
            >

                <div
                    style="
                        font-size:11px;
                        color:#334155;
                        font-weight:900;
                        margin-bottom:7px;
                    "
                >
                    <i class="fas fa-list-ol"></i>
                    ORDEM DAS CATEGORIAS
                </div>
        `;


        // ==================================================
        // LISTA DA ORDEM DAS CATEGORIAS
        // ==================================================
        categoriasPresentes.forEach(
            (cat, idx) => {

                const minha =
                    minhasCats.includes(cat);


                html += `
                    <div
                        style="
                            display:flex;
                            align-items:center;
                            gap:8px;
                            padding:5px 7px;
                            margin-bottom:3px;
                            border-radius:6px;

                            ${
                                minha
                                    ? 'background:#fff7cc; border:1px solid #fde68a;'
                                    : 'background:white; border:1px solid #eef2f7;'
                            }
                        "
                    >

                        <b
                            style="
                                width:22px;
                                color:${
                                    minha
                                        ? '#b45309'
                                        : '#64748b'
                                };
                            "
                        >
                            ${idx + 1}.
                        </b>


                        <span
                            style="
                                font-size:11px;
                                font-weight:${
                                    minha
                                        ? '900'
                                        : '700'
                                };
                                color:${
                                    minha
                                        ? '#1e3a8a'
                                        : '#334155'
                                };
                            "
                        >
                            ${cat}
                        </span>


                        ${
                            minha
                                ? `
                                <span
                                    style="
                                        margin-left:auto;
                                        background:var(--pe-yellow);
                                        color:#111;
                                        font-size:8px;
                                        padding:2px 5px;
                                        border-radius:4px;
                                        font-weight:900;
                                    "
                                >
                                    SUA CATEGORIA
                                </span>
                                `
                                : ''
                        }

                    </div>
                `;

            }
        );


        html += `</div>`;


        // ==================================================
        // LISTA COMPLETA DE ATLETAS POR CATEGORIA
        // ==================================================
        categoriasPresentes.forEach(cat => {

            const lista =
                listasPorCat[cat] || [];


            const minhaCat =
                minhasCats.includes(cat);


            html += `
                <div
                    style="
                        background:white;
                        border:${
                            minhaCat
                                ? '2px solid #facc15'
                                : '1px solid #dbe2ea'
                        };
                        border-radius:10px;
                        overflow:hidden;
                        margin-bottom:12px;
                    "
                >

                    <div
                        style="
                            background:${
                                minhaCat
                                    ? '#1e3a8a'
                                    : '#334155'
                            };
                            color:white;
                            padding:9px 10px;
                            font-size:11px;
                            font-weight:900;
                            display:flex;
                            justify-content:space-between;
                            gap:10px;
                        "
                    >

                        <span>
                            ${cat}
                        </span>

                        <span
                            style="
                                font-size:9px;
                                color:#fde68a;
                            "
                        >
                            ${lista.length}
                            ATLETA${
                                lista.length === 1
                                    ? ''
                                    : 'S'
                            }
                        </span>

                    </div>
            `;


            lista.forEach(
                (c, index) => {

                    const isMe =
                        cleanCPF(c.cpf) ===
                        cpfLogado;


                    html += `
                        <div
                            style="
                                display:grid;
                                grid-template-columns:
                                    34px
                                    48px
                                    1fr;
                                align-items:center;
                                gap:6px;
                                padding:8px 7px;
                                border-bottom:1px solid #eef2f7;

                                ${
                                    isMe
                                        ? 'background:#fffbeb; border-left:4px solid var(--pe-yellow);'
                                        : (
                                            index % 2 === 0
                                                ? 'background:#f8fafc;'
                                                : 'background:white;'
                                        )
                                }
                            "
                        >

                            <div
                                style="
                                    font-size:13px;
                                    font-weight:900;
                                    color:${
                                        isMe
                                            ? '#b45309'
                                            : '#64748b'
                                    };
                                    text-align:center;
                                "
                            >
                                ${index + 1}º
                            </div>


                            <div
                                style="
                                    font-size:12px;
                                    font-weight:900;
                                    color:#d50000;
                                    text-align:center;
                                "
                            >
                                ${c.placa || '—'}
                            </div>


                            <div>

                                <div
                                    style="
                                        font-size:11px;
                                        font-weight:900;
                                        color:${
                                            isMe
                                                ? 'var(--pe-blue)'
                                                : '#334155'
                                        };
                                        line-height:1.2;
                                    "
                                >

                                    ${c.name}

                                    ${
                                        isMe
                                            ? `
                                            <span
                                                style="
                                                    background:var(--pe-yellow);
                                                    color:#111;
                                                    font-size:8px;
                                                    padding:2px 5px;
                                                    border-radius:4px;
                                                    margin-left:4px;
                                                "
                                            >
                                                VOCÊ
                                            </span>
                                            `
                                            : ''
                                    }

                                </div>


                                <div
                                    style="
                                        font-size:8.5px;
                                        color:#94a3b8;
                                        margin-top:2px;
                                    "
                                >

                                    ${c.city}-${c.uf}

                                    ${
                                        c.qualify
                                            ? ' • QUALIFY: ' + c.qualify
                                            : ''
                                    }

                                </div>

                            </div>

                        </div>
                    `;

                }
            );


            html += `</div>`;

        });


        listDiv.innerHTML +=
            html;

    });


    if (
        !encontrouEventoPublicado &&
        listDiv.innerHTML.trim() === ''
    ) {

        listDiv.innerHTML = `
            <div
                style="
                    padding:15px;
                    color:#666;
                    text-align:center;
                "
            >
                Nenhuma ordem de largada disponível no momento.
            </div>
        `;

    }


    openModal(
        'modal-ordem-largada'
    );
};

// ==========================================================
// MODO CORRIDA - VISÃO DO ATLETA
// ==========================================================
window.obterEventoModoCorrida = function() {
    if (!loggedUser || !db.events) return null;

    const agora = new Date();
    const candidatos = [];

    (loggedUser.inscricoes || []).forEach(insc => {
        if (!insc) return;
        if (insc.status !== 'CONFIRMADO' && insc.status !== 'ISENTO') return;

        const evt = db.events.find(e => String(e.id) === String(insc.id));
        if (!evt || !window.DHNDSeasons.inYear(evt, SYSTEM_YEAR, DB_KEY) || evt.status === 'CANCELLED') return;
        if (evt.startListPublished !== true) return;

        const fimEvento = getEventoEndDate(evt);
        if (fimEvento && agora > fimEvento) return;

        candidatos.push(evt);
    });

    const unicos = candidatos.filter((evt, idx, arr) =>
        arr.findIndex(x => String(x.id) === String(evt.id)) === idx
    );

    unicos.sort((a, b) => {
        const fimA = getEventoEndDate(a);
        const fimB = getEventoEndDate(b);
        const ta = fimA ? fimA.getTime() : Number.MAX_SAFE_INTEGER;
        const tb = fimB ? fimB.getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
    });

    return unicos[0] || null;
};

window.renderModoCorridaEntrada = function() {
    const box = document.getElementById('race-mode-entry');
    if (!box) return;

    const evt = window.obterEventoModoCorrida();

    if (!evt) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    box.style.display = 'block';
    box.innerHTML = `
        <button
            onclick="nav('race')"
            style="
                width:100%;
                border:none;
                border-radius:12px;
                padding:13px 14px;
                background:linear-gradient(135deg,#0f172a,#1e3a8a);
                color:white;
                box-shadow:0 5px 14px rgba(15,23,42,.22);
                cursor:pointer;
                text-align:left;
            "
        >
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div>
                    <div style="font-size:10px; color:#fde047; font-weight:900;">🏁 MODO CORRIDA DISPONÍVEL</div>
                    <div style="font-size:13px; font-weight:900; margin-top:3px;">${evt.t}</div>
                    <div style="font-size:9px; opacity:.8; margin-top:2px;">Acompanhe sua fila, largada e resultado em tempo real</div>
                </div>
                <i class="fas fa-chevron-right" style="font-size:18px; color:#fde047;"></i>
            </div>
        </button>
    `;
};

window.getModoCorridaRunType = function(evt) {
    const estado = db.live_state && db.live_state[String(evt.id)]
        ? db.live_state[String(evt.id)]
        : (db.live_state && db.live_state[evt.id] ? db.live_state[evt.id] : null);

    if (estado && ['qualify', 'oficial', 'segunda'].includes(estado.runType)) {
        return estado.runType;
    }

    return evt.hasQualify ? 'qualify' : 'oficial';
};

window.renderModoCorrida = function() {
    const area = document.getElementById('race-mode-content');
    if (!area) return;

    if (!loggedUser) {
        area.innerHTML = '<div style="padding:20px; text-align:center; color:#64748b;">Faça login para acessar o Modo Corrida.</div>';
        return;
    }

    const evt = window.obterEventoModoCorrida();

    if (!evt) {
        area.innerHTML = `
            <div style="background:white; border-radius:12px; padding:20px; text-align:center; border:1px solid #e2e8f0;">
                <i class="fas fa-flag-checkered" style="font-size:34px; color:#94a3b8;"></i>
                <div style="font-size:14px; font-weight:900; color:#334155; margin-top:10px;">MODO CORRIDA INDISPONÍVEL</div>
                <div style="font-size:11px; color:#64748b; margin-top:6px; line-height:1.5;">
                    Ele aparece quando você está CONFIRMADO/ISENTO e a organização publica a ordem de largada.
                </div>
            </div>
        `;
        return;
    }

    const runTypeUi = window.getModoCorridaRunType(evt);
    const runTypeDb = runTypeUi === 'oficial' ? '1st' : (runTypeUi === 'segunda' ? '2nd' : 'qualify');
    const runLabel = runTypeUi === 'qualify' ? 'QUALIFY' : (runTypeUi === 'segunda' ? '2ª DESCIDA' : 'DESCIDA OFICIAL');
    const cpfLogado = cleanCPF(loggedUser.cpf);
    const qualifyFor = window.DHNDCategories.qualifyResults(evt.id, db.tempos, window.normalizeCatName);

    const minhasInscricoes = (loggedUser.inscricoes || []).filter(i =>
        String(i.id) === String(evt.id) &&
        (i.status === 'CONFIRMADO' || i.status === 'ISENTO')
    );

    const slotsRaw = db.live_slots && (db.live_slots[String(evt.id)] || db.live_slots[evt.id]);
    let slots = [];
    if (Array.isArray(slotsRaw)) slots = slotsRaw.filter(Boolean);
    else if (slotsRaw && typeof slotsRaw === 'object') slots = Object.values(slotsRaw).filter(Boolean);

    const localizarAtletaPorRiderId = (riderId) => {
        if (!riderId) return null;
        const partes = String(riderId).split('||');
        const cpf = cleanCPF(partes[0] || '');
        const cat = partes.slice(1).join('||');
        const u = (db.users || []).find(x => x && cleanCPF(x.cpf) === cpf);
        return {
            nome: u ? u.nome : 'ATLETA',
            cat: cat || ''
        };
    };

    const slotRodando = slots.find(s => s && s.isRunning === true);
    const slotAguardando = slots.find(s => s && s.isRunning !== true);
    const atletaRodando = slotRodando ? localizarAtletaPorRiderId(slotRodando.riderId) : null;
    const atletaAguardando = slotAguardando ? localizarAtletaPorRiderId(slotAguardando.riderId) : null;

    let html = `
        <div style="background:linear-gradient(135deg,#0f172a,#1e3a8a); color:white; border-radius:14px; padding:14px; box-shadow:0 6px 16px rgba(15,23,42,.25); margin-bottom:12px;">
            <div style="font-size:10px; color:#fde047; font-weight:900;">🏁 MODO CORRIDA</div>
            <div style="font-size:17px; font-weight:900; margin-top:3px;">${evt.t}</div>
            <div style="font-size:10px; opacity:.85; margin-top:3px;">${evt.d || ''} ${evt.m || ''} • ${evt.city || ''}</div>
            <div style="margin-top:10px; display:inline-block; background:#fde047; color:#111827; font-size:10px; font-weight:900; padding:5px 8px; border-radius:999px;">${runLabel}</div>
        </div>
    `;

    html += `
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:12px;">
            <div style="background:white; border:1px solid #e2e8f0; border-radius:10px; padding:10px;">
                <div style="font-size:9px; color:#64748b; font-weight:900;">NA PISTA</div>
                <div style="font-size:11px; color:#0f172a; font-weight:900; margin-top:4px;">${atletaRodando ? atletaRodando.nome : 'AGUARDANDO'}</div>
                <div style="font-size:9px; color:#64748b; margin-top:2px;">${atletaRodando ? atletaRodando.cat : ''}</div>
            </div>
            <div style="background:white; border:1px solid #e2e8f0; border-radius:10px; padding:10px;">
                <div style="font-size:9px; color:#64748b; font-weight:900;">NA LARGADA</div>
                <div style="font-size:11px; color:#0f172a; font-weight:900; margin-top:4px;">${atletaAguardando ? atletaAguardando.nome : 'AGUARDANDO'}</div>
                <div style="font-size:9px; color:#64748b; margin-top:2px;">${atletaAguardando ? atletaAguardando.cat : ''}</div>
            </div>
        </div>
    `;

    minhasInscricoes.forEach(insc => {
        const cat = window.normalizeCatName(insc.extraCat || loggedUser.cat);
        const riderIdMeu = `${loggedUser.cpf}||${cat}`;

        const competidores = [];

        (db.users || []).forEach(u => {
            (u.inscricoes || []).forEach(i => {
                if (String(i.id) !== String(evt.id)) return;
                if (i.status !== 'CONFIRMADO' && i.status !== 'ISENTO') return;

                const catU = window.normalizeCatName(i.extraCat || u.cat);
                if (catU !== cat) return;

                const acharTempo = (tipo) => (db.tempos || []).find(t =>
                    t &&
                    String(t.evtId) === String(evt.id) &&
                    cleanCPF(t.cpf) === cleanCPF(u.cpf) &&
                    t.runType === tipo &&
                    window.normalizeCatName(t.cat) === catU
                );

                competidores.push({
                    cpf: u.cpf,
                    nome: u.nome || '',
                    placa: getPlacaAtletaEvento(u, evt.id, i),
                    cat: catU,
                    qualifyObj: acharTempo('qualify'),
                    oficialObj: acharTempo('1st'),
                    segundaObj: acharTempo('2nd')
                });
            });
        });

        if (runTypeUi === 'segunda') {
            for (let i = competidores.length - 1; i >= 0; i--) {
                if (!competidores[i].oficialObj) competidores.splice(i, 1);
            }
        }

        competidores.sort((a, b) => {
            const nameOrder = a.nome.localeCompare(b.nome, 'pt-BR');
            if (runTypeUi === 'oficial') {
                return window.DHNDCategories.compareQualifyStart(qualifyFor(a.cpf, a.cat), qualifyFor(b.cpf, b.cat)) || nameOrder;
            }
            if (runTypeUi === 'segunda') {
                const tempoA = tempoParaMilissegundos(a.oficialObj?.val);
                const tempoB = tempoParaMilissegundos(b.oficialObj?.val);
                if (tempoA !== tempoB) return tempoB - tempoA;
            }
            return nameOrder;
        });

        const campoAtual = runTypeUi === 'qualify' ? 'qualifyObj' : (runTypeUi === 'segunda' ? 'segundaObj' : 'oficialObj');
        const filaRestante = competidores.filter(c => !c[campoAtual]);
        const minhaPosFila = filaRestante.findIndex(c => cleanCPF(c.cpf) === cpfLogado);
        const meuRegistro = competidores.find(c => cleanCPF(c.cpf) === cpfLogado);
        const meuResultado = meuRegistro ? meuRegistro[campoAtual] : null;
        const meuSlot = slots.find(s => s && String(s.riderId) === riderIdMeu);

        let statusTitulo = '';
        let statusSub = '';
        let statusBg = '#eff6ff';
        let statusBorder = '#bfdbfe';
        let statusColor = '#1e3a8a';

        if (meuResultado) {
            if (meuResultado.val === 'DNF') {
                statusTitulo = 'RESULTADO: DNF';
                statusSub = 'Sua descida foi registrada como DNF.';
                statusBg = '#fef2f2'; statusBorder = '#fecaca'; statusColor = '#b91c1c';
            } else {
                const validos = competidores
                    .map(c => c[campoAtual])
                    .filter(x => x && x.val && x.val !== 'DNF' && x.val !== '--:--.---')
                    .sort((a, b) => tempoParaMilissegundos(a.val) - tempoParaMilissegundos(b.val));
                const posResultado = validos.findIndex(x => cleanCPF(x.cpf || '') === cpfLogado);
                statusTitulo = `⏱️ ${meuResultado.val}`;
                statusSub = posResultado > -1 ? `Posição atual: ${posResultado + 1}º na categoria` : 'Resultado registrado.';
                statusBg = '#f0fdf4'; statusBorder = '#bbf7d0'; statusColor = '#166534';
            }
        } else if (meuSlot && meuSlot.isRunning === true) {
            statusTitulo = '🚀 VOCÊ ESTÁ NA PISTA';
            statusSub = 'Boa descida! Seu cronômetro está rodando.';
            statusBg = '#fff7ed'; statusBorder = '#fdba74'; statusColor = '#c2410c';
        } else if (meuSlot) {
            statusTitulo = '🏁 VOCÊ ESTÁ NA LARGADA';
            statusSub = 'Prepare-se. Você já foi chamado para o cronômetro.';
            statusBg = '#fefce8'; statusBorder = '#fde047'; statusColor = '#854d0e';
        } else if (minhaPosFila === 0) {
            statusTitulo = '🚨 VOCÊ É O PRÓXIMO';
            statusSub = 'Dirija-se à área de largada.';
            statusBg = '#fef2f2'; statusBorder = '#fca5a5'; statusColor = '#b91c1c';
        } else if (minhaPosFila === 1) {
            statusTitulo = '⚠️ FALTA 1 ATLETA';
            statusSub = 'Fique pronto para se dirigir à largada.';
            statusBg = '#fff7ed'; statusBorder = '#fdba74'; statusColor = '#c2410c';
        } else if (minhaPosFila > 1) {
            statusTitulo = `FALTAM ${minhaPosFila} ATLETAS`;
            statusSub = `Sua posição atual na fila é ${minhaPosFila + 1}º.`;
        } else {
            statusTitulo = 'AGUARDANDO FILA';
            statusSub = 'Sua posição será atualizada automaticamente.';
        }

        const placa = meuRegistro ? meuRegistro.placa : getPlacaAtletaEvento(loggedUser, evt.id);

        html += `
            <div style="background:white; border:1px solid #dbe2ea; border-radius:12px; padding:11px; margin-bottom:12px; box-shadow:0 2px 6px rgba(15,23,42,.05);">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
                    <div>
                        <div style="font-size:9px; color:#64748b; font-weight:900;">SUA CATEGORIA</div>
                        <div style="font-size:14px; color:#1e3a8a; font-weight:900; margin-top:2px;">${cat}</div>
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:9px; color:#64748b; font-weight:900;">PLACA</div>
                        <div style="font-size:18px; color:#d50000; font-weight:900;">${placa || '—'}</div>
                    </div>
                </div>

                <div style="background:${statusBg}; border:1px solid ${statusBorder}; border-radius:10px; padding:12px; margin-top:10px; text-align:center;">
                    <div style="font-size:15px; color:${statusColor}; font-weight:900;">${statusTitulo}</div>
                    <div style="font-size:10px; color:#475569; margin-top:4px; line-height:1.4;">${statusSub}</div>
                </div>

                <div style="display:flex; gap:6px; margin-top:9px;">
                    <button class="btn" style="background:#1e3a8a; flex:1; margin:0; padding:9px; font-size:10px;" onclick="verOrdemLargada()">
                        <i class="fas fa-list-ol"></i> ORDEM COMPLETA
                    </button>
                    <button class="btn" style="background:#0f766e; flex:1; margin:0; padding:9px; font-size:10px;" onclick="nav('tempos')">
                        <i class="fas fa-stopwatch"></i> RESULTADOS
                    </button>
                </div>
            </div>
        `;
    });

    html += `
        <div style="text-align:center; color:#94a3b8; font-size:9px; padding:4px 0 10px 0;">
            <i class="fas fa-sync-alt"></i> Atualização automática enquanto os dados da prova são sincronizados.
        </div>
    `;

    area.innerHTML = html;
};

window.renderPilotHistoryModal = function(cpf, name) {
    const histDiv = document.getElementById('my-history-list');
    if (!histDiv) return;

    const athlete = publicAthleteKey(cpf);
    const user = athlete ? db.users.find(profile => publicAthleteKey(profile.cpf) === athlete) : null;
    const events = new Map(getSeasonEvents().filter(event => event.id != null).map(event => [String(event.id), event]));
    const entries = Object.values(user?.inscricoes || {}).filter(entry => entry?.id != null && events.has(String(entry.id)));
    const times = athlete ? db.tempos.filter(time => time?.evtId != null &&
        publicAthleteKey(time.cpf) === athlete && events.has(String(time.evtId))) : [];
    const titleEl = document.querySelector('#modal-history h3');
    if (titleEl) titleEl.innerText = `HISTÓRICO ${SYSTEM_YEAR} · ${name || user?.nome || 'ATLETA'}`;

    let html = '';
    if (entries.length) {
        html += '<div style="background:#f0f9ff; padding:8px; border-radius:5px; margin-bottom:10px;"><b style="color:#0038a8; font-size:12px;">INSCRIÇÕES</b>';
        for (const entry of entries) {
            const event = events.get(String(entry.id));
            const eventName = escapeRegistrationOption(event.t || 'Evento ' + entry.id);
            const category = entry.extraCat ? `(${escapeRegistrationOption(window.DHNDCategories.categoryLabel(entry.extraCat))})` :
                '<span style="color:#0038a8; font-weight:bold; font-size:10px; background:#e0e7ff; padding:2px 4px; border-radius:4px;">(CATEGORIA OFICIAL)</span>';
            html += `<div style="font-size:11px; margin-top:5px; border-bottom:1px solid #dee;">${eventName} ${category} <span style="float:right">${escapeRegistrationOption(entry.status || "")}</span></div>`;
        }
        html += '</div>';
    }
    if (times.length) {
        html += '<div style="background:#f0fdf4; padding:8px; border-radius:5px;"><b style="color:#15803d; font-size:12px;">TEMPOS</b>';
        for (const time of times) {
            const event = events.get(String(time.evtId));
            const eventName = escapeRegistrationOption(event.t || 'Evento ' + time.evtId);
            const city = escapeRegistrationOption(event.city || 'Cidade não informada');
            let typeBadge = '<span style="background:#dcfce7; color:#166534; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:9px;">OFICIAL</span>';
            if (time.runType === 'qualify') {
                typeBadge = '<span style="background:#E6E6FA; color:#4B0082; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:9px;">QUALIFY</span>';
            } else if (time.runType === '2nd') {
                typeBadge = '<span style="background:#fff3e0; color:#d65a00; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:9px;">2ª DESCIDA</span>';
            }
            const clockHtml = time.startClock ? `<div style="font-size:9px; color:#059669; font-weight:bold; margin-top:2px;"><i class="fas fa-flag-checkered"></i> Largada: ${escapeRegistrationOption(time.startClock)}</div>` : '';
            html += `<div style="font-size:11px; margin-top:5px; border-bottom:1px solid #dee; display:flex; justify-content:space-between; align-items:center;"><div><span>${eventName}</span><br><div style="font-size:9px; color:#666; margin-top:2px;"><i class="fas fa-map-marker-alt"></i> ${city}</div><div style="display:flex; gap:5px; align-items:center; margin-top:2px;">${typeBadge}<span style="font-size:10px; color:#333; font-weight:bold;">${escapeRegistrationOption(window.DHNDCategories.categoryLabel(time.cat))}</span></div>${clockHtml}</div><b style="font-family:monospace">${escapeRegistrationOption(time.val || "")}</b></div>`;
        }
        html += '</div>';
    }
    histDiv.innerHTML = html || `<div style="text-align:center; color:#999; padding:20px">Nenhum registro na temporada ${SYSTEM_YEAR}.</div>`;
    openModal('modal-history');
};

// ==========================================================
// FUNÇÃO PARA PREENCHER OS FILTROS PÚBLICOS (TEMPOS E RANKING)
// ==========================================================
window.populatePublicFilters = function(tab) {
    if (!db) return;
    const athletes = new Map(Object.values(db.users || {}).filter(profile => profile?.cpf)
        .map(profile => [publicAthleteKey(profile.cpf), profile]));
    populatePublicRegionFilter(tab, athletes);
    
    // 1. FILTRO DE ETAPAS
    const selEvt = document.getElementById('filter-evt-' + tab);
    let currentEvtId = 'ALL';
    if (selEvt) {
        // Mágica da Memória: Se a página acabou de carregar, lê do Cache. Senão, lê o que o utilizador clicou.
        if (selEvt.getAttribute('data-loaded') !== 'true') {
            currentEvtId = localStorage.getItem('ui_filter-evt-' + tab) || 'ALL';
            selEvt.setAttribute('data-loaded', 'true');
        } else {
            currentEvtId = selEvt.value;
        }
        
        let evtHtml = tab === 'ranking' ? '<option value="ALL">GERAL (SOMA)</option>' : '<option value="ALL">TODAS AS ETAPAS</option><option value="YEAR_BEST">MELHORES DO ANO (SOMA OFICIAL)</option>';
        if (getSeasonEvents().length > 0) {
            getSeasonEvents().forEach(e => {
                if (e.status !== 'CANCELLED' && (tab !== 'ranking' || window.DHNDScoring.isScoringEvent(e))) evtHtml += `<option value="${e.id}">${e.t}</option>`;
            });
        }
        selEvt.innerHTML = evtHtml;
        
        if (currentEvtId && selEvt.querySelector(`option[value="${currentEvtId}"]`)) {
            selEvt.value = currentEvtId;
        } else {
            selEvt.value = 'ALL';
            currentEvtId = 'ALL';
        }
    }

    if (tab === 'tempos') {
        const runFilter = document.getElementById('filter-type-tempos');
        if (runFilter) runFilter.disabled = currentEvtId === 'YEAR_BEST';
    }

    // 2. FILTRO DE CATEGORIAS
    const selCat = document.getElementById('filter-cat-' + tab);
    if (selCat) {
        let currentCat = 'ALL';
        if (selCat.getAttribute('data-loaded') !== 'true') {
            currentCat = localStorage.getItem('ui_filter-cat-' + tab) || 'ALL';
            selCat.setAttribute('data-loaded', 'true');
        } else {
            currentCat = selCat.value;
        }
        
        let catHtml = '<option value="ALL">GERAL / MELHOR TEMPO DA PISTA</option>';
        catHtml += '<option value="ALL_SEP">TODAS (SEPARADAS POR CAT)</option>';
        
        const active = window.DHNDCategories.categoryLabel(currentCat);
        selCat.innerHTML = catHtml;
        for (const name of categoryFilterNames(currentEvtId)) selCat.add(new Option(name, name));
        selCat.value = Array.from(selCat.options).some(option => option.value === active) ? active : 'ALL';
    }
    return athletes;
};

function categoryForDisplay(record, nonOfficial = false) {
    const cat = nonOfficial ? registrationCategoryName(record.cat) : window.DHNDCategories.categoryLabel(record.cat);
    return cat === record.cat ? record : {...record, cat};
}

function categoryFilterNames(eventId) {
    const event = db.events.find(e => String(e.id) === String(eventId));
    const active = (db.config?.categories || []).filter(c => c.active).map(c => c.name);
    const local = event?.type === 'NON_OFFICIAL' && event.extraVals;
    let names = active;
    if (local) {
        names = Object.keys(local).filter(key => String(local[key] ?? '').trim() !== '');
        if (active.some(name => registrationCategoryName(name) === 'ENDURO')) names.push('ENDURO');
        if (!names.length) names = active;
    }
    const label = local ? registrationCategoryName : window.DHNDCategories.categoryLabel;
    return [...new Set(names.map(label))].sort(comparePublicCategories);
}

function comparePublicCategories(left, right) {
    return window.DHNDCategories.compareStartOrder(left, right);
}

const BRAZILIAN_STATES = {
    AC:'ACRE', AL:'ALAGOAS', AP:'AMAPÁ', AM:'AMAZONAS', BA:'BAHIA', CE:'CEARÁ', DF:'DISTRITO FEDERAL',
    ES:'ESPÍRITO SANTO', GO:'GOIÁS', MA:'MARANHÃO', MT:'MATO GROSSO', MS:'MATO GROSSO DO SUL',
    MG:'MINAS GERAIS', PA:'PARÁ', PB:'PARAÍBA', PR:'PARANÁ', PE:'PERNAMBUCO', PI:'PIAUÍ',
    RJ:'RIO DE JANEIRO', RN:'RIO GRANDE DO NORTE', RS:'RIO GRANDE DO SUL', RO:'RONDÔNIA', RR:'RORAIMA',
    SC:'SANTA CATARINA', SP:'SÃO PAULO', SE:'SERGIPE', TO:'TOCANTINS'
};

function publicAthleteKey(cpf) {
    return String(cpf ?? '').replace(/[.\s-]/g, '');
}

function athleteStateFromCity(city) {
    const suffix = String(city ?? '').trim().toUpperCase().match(/(?:[-/,(]\s*|\s+)([A-Z]{2})\)?$/)?.[1];
    return BRAZILIAN_STATES[suffix] ? suffix : '';
}

function publicAthleteState(profile) {
    const uf = String(profile?.uf ?? '').trim().toUpperCase();
    return BRAZILIAN_STATES[uf] ? uf : athleteStateFromCity(profile?.city);
}

function publicFilterState(region) {
    if (region === 'PE') return 'PE';
    const uf = String(region).startsWith('UF:') ? region.slice(3) : '';
    return BRAZILIAN_STATES[uf] ? uf : '';
}

function populatePublicRegionFilter(tab, athletes) {
    const select = document.getElementById('filter-region-' + tab);
    const group = document.getElementById('filter-states-' + tab);
    if (!select || !group) return;

    const preferred = select.dataset.preferredRegion || localStorage.getItem('ui_filter-region-' + tab) || select.value;
    const states = new Set([...athletes.values()].map(publicAthleteState).filter(Boolean));
    const options = [...states].sort((a, b) => BRAZILIAN_STATES[a].localeCompare(BRAZILIAN_STATES[b], 'pt-BR'))
        .map(uf => `<option value="UF:${uf}">${BRAZILIAN_STATES[uf]} (${uf})</option>`).join('');
    if (group.innerHTML !== options) group.innerHTML = options;
    group.hidden = states.size === 0;
    const preferredState = publicFilterState(preferred);
    select.value = states.has(preferredState) ? 'UF:' + preferredState : 'NORDESTE';
}

function restrictPublicAthletes(rows, region, athletes) {
    const uf = publicFilterState(region);
    if (!uf) return rows;
    return rows.filter(row => {
        const profile = athletes.get(publicAthleteKey(row.cpf));
        return (publicAthleteState(profile) || athleteStateFromCity(row.city)) === uf;
    });
}

function publicRegionCaption(tab, region) {
    const uf = publicFilterState(region);
    const prefix = tab === 'ranking' ? 'RANKING' : 'RESULTADO';
    if (uf) return `${prefix} NORDESTE · ${BRAZILIAN_STATES[uf]} (${uf})`;
    return prefix + (tab === 'ranking' ? ' NORDESTE' : ' NORDESTE (OPEN)');
}

function renderContent(t) { 
    if (t === 'race') {

    window.renderModoCorrida();

    return;
}
    // CHAMA A TELA DO X1 COM SEGURANÇA
    if(t === 'x1') {
        window.renderX1List('ALL');
        return;
    }
    
    if(t === 'calendar') { 
        document.getElementById('lbl-cal-year').innerText = SYSTEM_YEAR;
        const upcoming = document.getElementById('next-season-link');
        if (upcoming) upcoming.style.display = SYSTEM_YEAR < 2027 && !DB_KEY.includes('archive') ? 'block' : 'none';
        window.renderModoCorridaEntrada();
        const hD = document.getElementById('calendar-highlight'); const oD = document.getElementById('calendar-others'); const pD = document.getElementById('calendar-past-bar');
        const seasonEvents = getSeasonEvents();
        if(!seasonEvents.length) { hD.innerHTML = '<div style="padding:20px;text-align:center">' + calendarEmptyMessage() + '</div>'; oD.innerHTML = ''; pD.style.display = 'none'; return; }
        
        const activeEvents = seasonEvents.filter(e => e.status === 'OPEN');
        const inactiveEvents = seasonEvents.filter(e => e.status === 'CLOSED' || e.status === 'CANCELLED' || e.status === 'POSTPONED');
        const monthMap = { "JAN":1, "FEV":2, "MAR":3, "ABR":4, "MAI":5, "JUN":6, "JUL":7, "AGO":8, "SET":9, "OUT":10, "NOV":11, "DEZ":12 };
        activeEvents.sort((a,b) => { const mA = monthMap[a.m] || 99; const mB = monthMap[b.m] || 99; if (mA !== mB) return mA - mB; const dayA = parseInt((a.d || "0").split('/')[0], 10) || 0; const dayB = parseInt((b.d || "0").split('/')[0], 10) || 0; return dayA - dayB; });
        if(inactiveEvents.length > 0) { 
            pD.style.display = 'flex';
            pD.innerHTML = inactiveEvents.map(e => { 
                if(e.status === 'CLOSED') {
                    return `<div class="past-event-chip" style="background:var(--pe-green); color:white; border:none; cursor:pointer; min-width:160px; box-shadow:0 4px 6px rgba(0,0,0,0.2); transition:transform 0.2s;" onclick="verGaleriaEvento(${e.id})" onmousedown="this.style.transform='scale(0.95)'" onmouseup="this.style.transform='scale(1)'"><b style="color:var(--pe-yellow); font-size:11px; display:block; margin-bottom:2px;"><i class="fas fa-check-circle"></i> CONCLUÍDO</b><span style="font-weight:900; font-size:12px; display:block; white-space:normal; line-height:1.1;">${e.t}</span><span style="font-size:9px; opacity:0.9;">${e.d} ${e.m}</span>${getBadgeHtml(e, true)}<div style="font-size:9px; background:rgba(0,0,0,0.2); padding:4px; border-radius:4px; margin-top:5px; font-weight:bold;"><i class="fas fa-images"></i> VER ÁLBUM</div></div>`;
                } else {
                    let stTxt = e.status === 'CANCELLED' ? 'CANCELADO' : 'ADIADO'; let stColor = e.status === 'CANCELLED' ? 'red' : '#d65a00'; 
                    return `<div class="past-event-chip chip-closed"><b style="color:${stColor}">${stTxt}</b><br>${e.t}${getBadgeHtml(e, true)}</div>`;
                }
            }).join('');
        } else { pD.style.display = 'none'; }
        
       const renderEvtCard = (e, isHighlight) => {
            let qualifyInfo = '';
            if (e.hasQualify && e.qDate) { const qDateDisplay = e.qDate.split('-').reverse().join('/'); qualifyInfo = `<div style="margin-top:5px; font-size:10px; color:#d65a00; font-weight:bold; background:#fff3e0; padding:4px; border-radius:4px; border:1px solid #ffe0b2;"><i class="fas fa-stopwatch"></i> QUALIFY: ${qDateDisplay} às ${e.qTime || '??:??'}</div>`; }
            const limitDate = formatarPrazoInscricao(e);

const inscricoesEncerradas =
    inscricoesEstaoEncerradas(e);

const subs =
    (loggedUser && loggedUser.inscricoes)
        ? loggedUser.inscricoes.filter(
            i => String(i.id) === String(e.id)
        )
        : [];
           
            const count = subs.length; const btnBaseStyle = "margin:0; width:100%; padding:10px 4px; font-weight:900; font-size:11px; white-space:normal; line-height:1.2; display:flex; align-items:center; justify-content:center; text-align:center;";
            let extraBtnHtml = (e.type !== 'NON_OFFICIAL' && count < 3) ? `<button class="btn" style="${btnBaseStyle} background:var(--pe-yellow); color:black; border:1px solid #e6c200" onclick="window.iniciarInscricao(${e.id}, 'EXTRA')">INSCRIÇÕES NÃO OFICIAIS (+)</button>` : '';
            let viewBtnHtml = `<button class="btn" style="${btnBaseStyle} background:#1e293b;" onclick="window.verDetalhesEvento(${e.id})">VER DETALHES</button>`; 
            let mainBtnHtml = '';
            if (e.type === 'NON_OFFICIAL') {
                if(count < 3) mainBtnHtml = `<button class="btn" style="${btnBaseStyle} background:var(--pe-blue);" onclick="window.iniciarInscricao(${e.id}, 'EXTRA')">INSCRIÇÃO NO EVENTO</button>`;
                extraBtnHtml = '';
            } else {
    const oficialInsc = subs.find(i => !i.extraCat);

    if (!oficialInsc) {
        mainBtnHtml = `<button class="btn" style="${btnBaseStyle} background:var(--pe-blue);" onclick="window.iniciarInscricao(${e.id}, 'MAIN')">INSCRIÇÃO OFICIAL</button>`;
    } else {
        if (oficialInsc.status === 'PENDENTE') {
            mainBtnHtml = `<button class="btn" style="${btnBaseStyle} background:orange;" onclick="window.iniciarInscricao(${e.id}, 'MAIN')">PENDENTE / PAGAR</button>`;
        } else if (
            oficialInsc.status === 'CONFIRMADO' ||
            oficialInsc.status === 'ISENTO'
        ) {
            mainBtnHtml = `<button class="btn" style="${btnBaseStyle} background:green;" onclick="window.abrirTicket(${e.id})">COMPROVANTE DE INSCRIÇÃO</button>`;
        }
    }
}

           // ==========================================================
// BLOQUEIA NOVAS INSCRIÇÕES APÓS A DATA/HORA LIMITE
// ==========================================================
if (inscricoesEncerradas) {

    // Procura se o atleta já possui inscrição oficial.
    const inscricaoOficialExistente =
        subs.find(i => !i.extraCat);

    // Se já estiver CONFIRMADO ou ISENTO,
    // continua permitindo visualizar o comprovante.
    if (
        inscricaoOficialExistente &&
        (
            inscricaoOficialExistente.status === "CONFIRMADO" ||
            inscricaoOficialExistente.status === "ISENTO"
        )
    ) {

        mainBtnHtml = `
            <button
                class="btn"
                style="${btnBaseStyle} background:green;"
                onclick="window.abrirTicket(${e.id})"
            >
                COMPROVANTE DE INSCRIÇÃO
            </button>
        `;

    } else {

        // Para quem não está confirmado,
        // não permite mais iniciar/pagar inscrição.
        mainBtnHtml = `
            <button
                class="btn"
                disabled
                style="
                    ${btnBaseStyle}
                    background:#64748b;
                    color:white;
                    cursor:not-allowed;
                    opacity:0.9;
                "
            >
                <i class="fas fa-lock"></i>
                &nbsp; INSCRIÇÕES ENCERRADAS
            </button>
        `;
    }

    // Remove completamente o botão de categoria extra.
    extraBtnHtml = "";
}

const imgHtml = '<div class="evt-img-placeholder" data-cover>SEM FOTO</div>';
            let html = `${getBadgeHtml(e)}${imgHtml}<div class="event-body">`;
            let wppBtn = e.wpp ? `<button onclick="openWhatsApp('${e.wpp}', 'Dúvida ${e.t}')" style="border:none; background:none; color:#25D366; font-size:18px; cursor:pointer;"><i class="fab fa-whatsapp"></i></button>` : '';
            const mapsLink = getEventMapsLink(e);
            const eventLinks = mapsLink || wppBtn ? `<div style="display:flex; align-items:center; gap:12px; flex-shrink:0; margin-left:8px;">${mapsLink}${wppBtn}</div>` : '';
            if(isHighlight) { html += `<div style="display:flex; justify-content:space-between; align-items:center"><div style="font-size:14px; font-weight:900; color:var(--pe-blue)">${e.t}</div>${eventLinks}</div>`; } else { html += `<div style="display:flex; justify-content:space-between; align-items:flex-start"><b style="line-height:1.2;">${e.t}</b>${eventLinks}</div>`; }
            
            let priceHtml = `R$ ${e.val || "0,00"}`;
            
            if (e.type === 'NON_OFFICIAL' && e.extraVals) {
                let validPrices = [];
                let hasEstreante = null;
                let firstValidCat = null;
                
                Object.keys(e.extraVals).sort(comparePublicCategories).forEach(cat => {
                    let v = String(e.extraVals[cat] ?? '').trim();
                    if (v && v.trim() !== '') {
                        validPrices.push(v);
                        if (!firstValidCat) firstValidCat = cat;
                        if (registrationCategoryName(cat) === 'ESTREANTE') hasEstreante = v;
                    }
                });
                if (validPrices.length > 0) {
                    let allSame = validPrices.every(v => v === validPrices[0]);
                    if (allSame) {
                        priceHtml = `R$ ${validPrices[0]}`;
                    } else {
                        if (hasEstreante) {
                            priceHtml = `Ex: Estreante R$ ${hasEstreante}`;
                        } else {
                            let displayCat = firstValidCat.charAt(0).toUpperCase() + firstValidCat.slice(1).toLowerCase();
                            priceHtml = `Ex: ${displayCat} R$ ${validPrices[0]}`;
                        }
                    }
                }
            }
            
            html += `<span style="font-size:12px; color:#666">${e.d} ${e.m} / ${getEventYear(e)} | ${e.city}</span>${qualifyInfo}<div style="display:flex; justify-content:space-between; align-items:center; margin-top:5px;"><div class="event-price">${priceHtml}</div><div style="font-size:9px; color:#d50000; font-weight:bold;">INSCRIÇÕES ENCERRAM: ${limitDate}</div></div><div style="display:flex; flex-direction:column; gap:5px; margin-top:10px; width:100%;">${mainBtnHtml}${extraBtnHtml}${viewBtnHtml}</div></div>`;
            return html;
        };
        const h = activeEvents.length > 0 ? activeEvents[0] : null;
        if (h) { hD.innerHTML = `<div class="highlight-event">${renderEvtCard(h, true)}</div>`;
        oD.innerHTML = activeEvents.filter(e => e.id !== h.id).map(e => `<div class="event-card">${renderEvtCard(e, false)}</div>`).join('');
        } else { hD.innerHTML = '<div style="text-align:center; padding:20px; color:#666">Sem eventos abertos.</div>'; oD.innerHTML = ''; }
        const slots=[...hD.querySelectorAll('[data-cover]'),...oD.querySelectorAll('[data-cover]')];
        slots.forEach((slot,index)=>loadEventCover(slot,activeEvents[index]));
    } else if (t === 'tempos') {
         const listDiv = document.getElementById('list-'+t);
         if(listDiv) {
             const athletes = populatePublicFilters(t);
             const fEvt = document.getElementById('filter-evt-'+t).value;
             const fCat = document.getElementById('filter-cat-'+t).value; const fType = document.getElementById('filter-type-tempos').value; const fRegion = document.getElementById('filter-region-tempos').value;
             const stages = new Map(getSeasonEvents().filter(event => event.status !== 'CANCELLED')
                 .map((event, index) => [String(event.id), {event, index}]));
             let allTimes = getSeasonTimes();
             if (fEvt === 'ALL') allTimes = allTimes.filter(time => stages.has(String(time.evtId)));
             else if (fEvt && fEvt !== 'YEAR_BEST') allTimes = allTimes.filter(time => String(time.evtId) === fEvt);
             if (fCat && fCat !== 'ALL' && fCat !== 'ALL_SEP') allTimes = allTimes.filter(i => window.normalizeCatName(i.cat) === window.normalizeCatName(fCat));
             allTimes = restrictPublicAthletes(allTimes, fRegion, athletes);
             const nonOfficialIds = new Set(getSeasonEvents().filter(e => e.type === 'NON_OFFICIAL').map(e => String(e.id)));
             allTimes = allTimes.map(t => categoryForDisplay(t, nonOfficialIds.has(String(t.evtId))));
            
             // ==========================================================
// MELHORES DO ANO
// Soma o MENOR tempo OFICIAL de cada etapa oficial
// para cada atleta.
// ==========================================================
if (fEvt === 'YEAR_BEST') {

    const eventosOficiais = getSeasonEvents().filter(e =>
        e &&
        e.type !== 'NON_OFFICIAL' &&
        e.status !== 'CANCELLED' &&
        e.status !== 'POSTPONED'
    );

    const eventoOficialPorId = {};

    eventosOficiais.forEach(e => {
        eventoOficialPorId[String(e.id)] = e;
    });

    // A soma anual usa somente tempos oficiais.
    const temposOficiais = allTimes.filter(t => {

        if (!t) return false;

        const ehOficial =
            t.runType === '1st' ||
            !t.runType ||
            t.runType === 'oficial';

        if (!ehOficial) return false;

        if (!eventoOficialPorId[String(t.evtId)]) return false;

        const ms = tempoParaMilissegundos(t.val);

        return ms !== Infinity;
    });


    // Converte a soma em MM:SS.mmm
    const formatarTempoSomado = (totalMs) => {

        if (!Number.isFinite(totalMs)) {
            return '--:--.---';
        }

        const min = Math.floor(totalMs / 60000);
        const sec = Math.floor((totalMs % 60000) / 1000);
        const ms = totalMs % 1000;

        return `${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}.${String(ms).padStart(3,'0')}`;
    };


    // Considera apenas etapas que já possuem resultado oficial.
    // Etapas futuras ainda sem tempos não prejudicam os atletas.
    const eventosComResultado = eventosOficiais.filter(evt =>
        temposOficiais.some(
            t => String(t.evtId) === String(evt.id)
        )
    );


    // Descobre quais etapas tiveram resultado em cada categoria.
    const eventosPorCategoria = {};

    temposOficiais.forEach(t => {

        const catNorm = window.normalizeCatName(t.cat);

        if (!eventosPorCategoria[catNorm]) {
            eventosPorCategoria[catNorm] = new Set();
        }

        eventosPorCategoria[catNorm].add(
            String(t.evtId)
        );
    });


    // Junta todos os tempos do mesmo atleta.
    const atletasMap = {};

    temposOficiais.forEach(t => {

        const catNorm = window.normalizeCatName(t.cat);

        const atletaKey =
            (fCat === 'ALL_SEP')
                ? `${t.cpf}__${catNorm}`
                : String(t.cpf);


        if (!atletasMap[atletaKey]) {

            atletasMap[atletaKey] = {

                cpf: t.cpf,
                name: t.name,
                city: t.city,
                cat: catNorm,
                num: t.num || '',
                etapas: {}

            };
        }


        const atleta = atletasMap[atletaKey];

        if (t.num) {
            atleta.num = t.num;
        }


        const evtId = String(t.evtId);

        const ms = tempoParaMilissegundos(t.val);

        const atual = atleta.etapas[evtId];


        // Se existir mais de um tempo oficial na mesma etapa,
        // fica somente o menor.
        if (!atual || ms < atual.ms) {

            const evtObj = eventoOficialPorId[evtId];

            atleta.etapas[evtId] = {

                evtId: evtId,

                evtName:
                    evtObj
                        ? evtObj.t
                        : 'ETAPA',

                val: t.val,
                generatedMilliseconds: t.generatedMilliseconds === true,

                ms: ms,

                penaltyStr:
                    t.penaltyStr || ''

            };
        }

    });


    // Calcula a soma dos tempos de cada atleta.
    let melhoresAno = Object.values(atletasMap).map(atleta => {

        const etapasDoAtleta =
            Object.values(atleta.etapas);

        const totalMs =
            etapasDoAtleta.reduce(
                (acc, etapa) => acc + etapa.ms,
                0
            );


        let qtdObrigatoria;


        if (fCat === 'ALL_SEP') {

            const setCat =
                eventosPorCategoria[atleta.cat];

            qtdObrigatoria =
                setCat
                    ? setCat.size
                    : 0;

        } else {

            qtdObrigatoria =
                eventosComResultado.length;

        }


        const qtdConcluida =
            etapasDoAtleta.length;


        return {

            ...atleta,

            totalMs: totalMs,

            totalFmt:
                formatarTempoSomado(totalMs),

            qtdConcluida:
                qtdConcluida,

            qtdObrigatoria:
                qtdObrigatoria,

            completo:
                qtdObrigatoria > 0 &&
                qtdConcluida === qtdObrigatoria

        };

    });


    // Ordenação do resultado.
    melhoresAno.sort((a, b) => {


        if (fCat === 'ALL_SEP' && a.cat !== b.cat) return comparePublicCategories(a.cat, b.cat);


        // Quem completou todas as etapas fica acima.
        if (a.completo !== b.completo) {

            return a.completo
                ? -1
                : 1;

        }


        // Entre incompletos, quem participou de mais etapas
        // fica acima.
        if (
            !a.completo &&
            a.qtdConcluida !== b.qtdConcluida
        ) {

            return (
                b.qtdConcluida -
                a.qtdConcluida
            );

        }


        // Menor soma = melhor colocação.
        return a.totalMs - b.totalMs;

    });


    const tituloCategoriaAno =
        fCat === 'ALL'
            ? 'MELHORES DO ANO'
            : (
                fCat === 'ALL_SEP'
                    ? 'MELHORES DO ANO POR CATEGORIA'
                    : fCat
            );


    const tituloRegiaoAno = publicRegionCaption(t, fRegion);


    const headerAno = `
        <div
            class="print-header"
            style="
                background:linear-gradient(
                    135deg,
                    var(--pe-blue),
                    #1e3a8a
                );
                color:white;
                padding:15px;
                border-radius:8px;
                margin-bottom:15px;
                box-shadow:0 4px 6px rgba(0,0,0,0.1);
                text-align:center;
            "
        >

            <h2
                style="
                    margin:0;
                    font-size:18px;
                    font-weight:900;
                    text-transform:uppercase;
                "
            >
                MELHORES DO ANO
            </h2>

            <div
                style="
                    font-size:11px;
                    margin-top:5px;
                    opacity:.9;
                    font-weight:bold;
                "
            >
                <i class="fas fa-map-marker-alt"></i>
                ${tituloRegiaoAno}

                &nbsp;|&nbsp;

                <i class="fas fa-bicycle"></i>
                ${tituloCategoriaAno}
            </div>

            <div
                style="
                    font-size:11px;
                    margin-top:5px;
                    opacity:.9;
                    font-weight:bold;
                "
            >
                <i class="fas fa-stopwatch"></i>
                SOMA DOS MENORES TEMPOS OFICIAIS DE CADA ETAPA
            </div>

            <div
                style="
                    font-size:12px;
                    margin-top:5px;
                    color:#ffe500;
                    font-weight:bold;
                "
            >
                TODAS AS ETAPAS OFICIAIS
            </div>

        </div>
    `;


    if (melhoresAno.length === 0) {

        listDiv.innerHTML =
            headerAno +
            `
            <div
                style="
                    padding:20px;
                    text-align:center;
                    color:#999;
                    font-size:11px;
                "
            >
                Ainda não há tempos oficiais válidos
                para montar o resultado anual.
            </div>
            `;

        return;
    }


    // Guarda o menor total para calcular diferença
    // em relação ao líder.
    const liderPorGrupo = {};


    melhoresAno.forEach(r => {

        if (!r.completo) return;


        const grupo =
            fCat === 'ALL_SEP'
                ? r.cat
                : 'GERAL';


        if (
            liderPorGrupo[grupo] === undefined ||
            r.totalMs < liderPorGrupo[grupo]
        ) {

            liderPorGrupo[grupo] =
                r.totalMs;

        }

    });


    const posPorGrupo = {};


    const listAnoHtml =
        melhoresAno.map((r, i) => {


            const grupo =
                fCat === 'ALL_SEP'
                    ? r.cat
                    : 'GERAL';


            if (
                posPorGrupo[grupo] === undefined
            ) {

                posPorGrupo[grupo] = 0;

            }


            let catHeader = '';


            if (
                fCat === 'ALL_SEP' &&
                (
                    i === 0 ||
                    melhoresAno[i - 1].cat !== r.cat
                )
            ) {

                const closeTag =
                    i > 0
                        ? '</div></div>'
                        : '';


                catHeader =
                    `${closeTag}
                    <div
                        class="cat-print-page"
                        style="
                            margin-bottom:30px;
                            border:2px solid var(--pe-blue);
                            border-radius:8px;
                            background:#fff;
                            overflow:hidden;
                            page-break-inside:avoid;
                            break-inside:avoid;
                        "
                    >

                        <div
                            class="cat-title-box"
                            style="
                                background:var(--pe-blue);
                                color:white;
                                padding:10px;
                                font-size:16px;
                                font-weight:900;
                                text-align:center;
                                text-transform:uppercase;
                                letter-spacing:1px;
                            "
                        >
                            🏆 ${r.cat}
                        </div>

                        <div
                            style="
                                padding:10px;
                                display:flex;
                                flex-direction:column;
                                gap:8px;
                            "
                        >
                    `;

            }


            posPorGrupo[grupo]++;

         let posDisplay =
            posPorGrupo[grupo] + 'º';


            let pNameFull =
                getPilotName(
                    r.cpf,
                    r.name
                );


            let _pts =
                pNameFull.split(' ');


            let _lim =
                [
                    'DE',
                    'DA',
                    'DO',
                    'DOS',
                    'DAS'
                ].includes(_pts[1])
                    ? 3
                    : 2;


            const pName =
                _pts
                    .slice(0, _lim)
                    .join(' ');


            const pCityUF =
                getPilotCityUF(
                    r.cpf,
                    r.city
                );


            const cClass =
                getCatClass(r.cat);


            const userObj =
                db.users.find(
                    u => u.cpf === r.cpf
                );


            const placaStr =
                r.num ||
                (
                    userObj
                        ? (
                            userObj.numero ||
                            userObj.numPlaca ||
                            userObj.placa ||
                            ''
                        )
                        : ''
                );


            const placaHtml =
                placaStr
                    ? `
                        <span
                            style="
                                background:#1e293b;
                                color:white;
                                font-size:11px;
                                font-weight:900;
                                padding:2px 6px;
                                border-radius:4px;
                                margin-left:5px;
                            "
                        >
                            #${placaStr}
                        </span>
                      `
                    : '';


            const etapasHtml =
                eventosComResultado

                    .filter(
                        evt =>
                            r.etapas[String(evt.id)]
                    )

                    .map(evt => {

                        const et =
                            r.etapas[String(evt.id)];


                        const penHtml =
                            et.penaltyStr
                                ? `
                                    <span
                                        style="
                                            color:#dc2626;
                                            font-size:8px;
                                            font-weight:900;
                                        "
                                    >
                                        (${et.penaltyStr})
                                    </span>
                                  `
                                : '';


                        return `
                            <div
                                style="
                                    display:flex;
                                    justify-content:space-between;
                                    gap:8px;
                                    padding:4px 0;
                                    border-bottom:1px dashed #e2e8f0;
                                    font-size:9px;
                                "
                            >

                                <span
                                    style="
                                        color:#475569;
                                        font-weight:800;
                                        text-transform:uppercase;
                                    "
                                >
                                    ${evt.t}
                                </span>

                                <span
                                    style="
                                        font-family:monospace;
                                        color:#0f172a;
                                        font-weight:900;
                                    "
                                >
                                    ${et.val}${et.generatedMilliseconds ? ' <small>milésimos gerados</small>' : ''}
                                    ${penHtml}
                                </span>

                            </div>
                        `;

                    })
                    .join('');


            const liderMs =
                liderPorGrupo[grupo];


            const gapLider =
                (
                    r.completo &&
                    liderMs !== undefined &&
                    r.totalMs > liderMs
                )
                    ? formatarDiferenca(
                        r.totalMs -
                        liderMs
                    )
                    : '';


            let gapHtml = '';


            if (gapLider) {

                gapHtml = `
                    <div
                        style="
                            font-size:10px;
                            color:#e11d48;
                            font-weight:900;
                            margin-top:3px;
                        "
                    >
                        ${gapLider} PARA O LÍDER
                    </div>
                `;

            }


            const statusHtml =
                r.completo

                    ? `
                        <span
                            style="
                                background:#dcfce7;
                                color:#166534;
                                border:1px solid #86efac;
                                padding:3px 7px;
                                border-radius:999px;
                                font-size:9px;
                                font-weight:900;
                            "
                        >
                            ${r.qtdConcluida}/${r.qtdObrigatoria}
                            ETAPAS
                        </span>
                      `

                    : `
                        <span
                            style="
                                background:#fff7ed;
                                color:#c2410c;
                                border:1px solid #fdba74;
                                padding:3px 7px;
                                border-radius:999px;
                                font-size:9px;
                                font-weight:900;
                            "
                        >
                            ${r.qtdConcluida}/${r.qtdObrigatoria}
                           ETAPAS
                        </span>
                      `;


            return `
                ${catHeader}

                <div
                    class="rank-row"
                    style="
                        flex-direction:column;
                        padding:0;
                        margin-bottom:${fCat === 'ALL_SEP' ? '0' : '7px'};
                        background:${i % 2 === 0 ? '#fff' : '#f8fafc'};
                        border:1px solid #e2e8f0;
                        border-radius:7px;
                        overflow:hidden;
                    "
                >

                    <div
                        style="
                            padding:9px 10px;
                            width:100%;
                        "
                    >

                        <div
                            style="
                                display:flex;
                                justify-content:space-between;
                                align-items:flex-start;
                                gap:8px;
                            "
                        >

                            <div style="min-width:0;">

                                <div
                                    style="
                                        font-weight:bold;
                                        font-size:13px;
                                        color:#333;
                                        display:flex;
                                        align-items:center;
                                        flex-wrap:wrap;
                                    "
                                >
                                    ${posDisplay}
                                    ${pName}

                                    <span
                                        class="badge-city"
                                        style="margin-left:5px"
                                    >
                                        ${pCityUF}
                                    </span>

                                </div>

                                <span class="${cClass}">
                                    ${r.cat}
                                </span>

                            </div>

                            ${statusHtml}

                        </div>


                        <div style="margin-top:7px;">
                            ${etapasHtml}
                        </div>

                    </div>


                    <div
                        style="
                            width:100%;
                            background:#d4edda;
                            border-top:1px dashed #a7d8b0;
                            padding:9px;
                            text-align:center;
                        "
                    >

                        <div
                            style="
                                font-size:9px;
                                color:#15803d;
                                font-weight:900;
                            "
                        >
                            SOMA DOS TEMPOS OFICIAIS
                        </div>


                        <div
                            style="
                                font-family:monospace;
                                font-size:18px;
                                font-weight:900;
                                color:#111827;
                            "
                        >
                            ${r.totalFmt}
                        </div>


                        ${gapHtml}

                    </div>

                </div>
            `;

        }).join('');


    let finalAnoHtml =
        headerAno +
        listAnoHtml;


    if (
        fCat === 'ALL_SEP' &&
        melhoresAno.length > 0
    ) {

        finalAnoHtml +=
            '</div></div>';

    }


    listDiv.innerHTML =
        finalAnoHtml;


    return;
}
             const grouped = {};
             allTimes.forEach(t => { 
                 const key = t.cpf + '_' + t.cat + '_' + t.evtId; 
                 if(!grouped[key]) { 
                     const evtObj = stages.get(String(t.evtId))?.event; 
                     grouped[key] = { cpf: t.cpf, name: t.name, city: t.city, cat: t.cat, evtId: t.evtId, evtName: evtObj ? evtObj.t : "ETAPA", q: '--:--.---', o: '--:--.---', s: '--:--.---', num: "" }; 
                 } 
                 if(t.num) grouped[key].num = t.num; // Pega a placa
                 const column = t.runType === 'qualify' ? 'q' : (t.runType === '2nd' ? 's' : 'o');
                 grouped[key][column] = t.val;
                 grouped[key][column + 'Generated'] = t.generatedMilliseconds === true; 
             });
             let sortedList = Object.values(grouped);
             
             const noTime = '--:--.---';
             const timeFor = item => fType === 'qualify' ? item.q : (fType === '1st' ? item.o : (fType === '2nd' ? item.s :
                 (item.o !== noTime ? item.o : (item.q !== noTime ? item.q : item.s))));
             const scopeFor = item => JSON.stringify([String(item.evtId), fCat === 'ALL_SEP' ? item.cat : 'GERAL']);
             if (fType !== 'ALL') sortedList = sortedList.filter(item => timeFor(item) !== noTime);
             sortedList.sort((a, b) => {
                 const stageOrder = (stages.get(String(a.evtId))?.index ?? 0) - (stages.get(String(b.evtId))?.index ?? 0);
                 if (stageOrder) return stageOrder;
                 if (fCat === 'ALL_SEP' && a.cat !== b.cat) return comparePublicCategories(a.cat, b.cat);
                 return timeFor(a).localeCompare(timeFor(b));
             });

             const temposLideres = new Map();
             const positions = new Map();
             sortedList.forEach(item => {
                 const scope = scopeFor(item);
                 const ms = tempoParaMilissegundos(timeFor(item));
                 temposLideres.set(scope, Math.min(ms, temposLideres.get(scope) ?? Infinity));
             });
             const evtObjH = db.events.find(e => String(e.id) === String(fEvt)); const evtNameHeader = fEvt === 'ALL' ? 'TODAS AS ETAPAS' : (evtObjH ? evtObjH.t : 'ETAPA'); const catNameHeader = fCat === 'ALL' ? 'MELHORES DA PISTA' : (fCat === 'ALL_SEP' ? 'GERAL SEPARADA (POR CATEGORIA)' : fCat);
             const regionNameHeader = publicRegionCaption(t, fRegion); const typeNameHeader = fType === 'ALL' ? 'GERAL (TODAS AS DESCIDAS)' : (fType === 'qualify' ? 'QUALIFY' : (fType === '1st' ? '1ª DESCIDA (OFICIAL)' : '2ª DESCIDA'));
             const headerTag = `<div class="print-header" style="background: linear-gradient(135deg, var(--pe-blue), #1e3a8a); color: white; padding: 15px; border-radius: 8px; margin-bottom: 15px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); text-align: center;"><h2 style="margin: 0; font-size: 18px; font-weight: 900; text-transform: uppercase;">${fEvt === 'ALL' ? 'RESULTADOS POR ETAPA' : 'RESULTADOS OFICIAIS'}</h2><div style="font-size: 11px; margin-top: 5px; opacity: 0.9; font-weight: bold;"><i class="fas fa-map-marker-alt"></i> ${regionNameHeader} &nbsp;|&nbsp; <i class="fas fa-bicycle"></i> ${catNameHeader}</div><div style="font-size: 11px; margin-top: 5px; opacity: 0.9; font-weight: bold;"><i class="fas fa-stopwatch"></i> ${typeNameHeader}</div><div style="font-size: 12px; margin-top: 5px; color: #ffe500; font-weight: bold;">${evtNameHeader}</div></div>`;
             if(sortedList.length === 0) listDiv.innerHTML = headerTag + '<div style="padding:20px; text-align:center; color:#999; font-size:11px">Nenhum resultado para os filtros selecionados.</div>';
             else {
                 const has2nd = sortedList.some(item => item.s && item.s !== '--:--.---');
                 const listHtml = sortedList.map((r, i) => {
                     let pNameFull = getPilotName(r.cpf, r.name); let _pts = pNameFull.split(' '); let _lim = ['DE','DA','DO','DOS','DAS'].includes(_pts[1]) ? 3 : 2; const pName = _pts.slice(0, _lim).join(' '); const pCityUF = getPilotCityUF(r.cpf, r.city); const cClass = getCatClass(r.cat); let columnsHtml = '';
                     const evtTag = `<div style="font-size:9px; color:var(--pe-blue); font-weight:900; margin-bottom:2px; text-transform:uppercase;"><i class="fas fa-flag-checkered"></i> ETAPA: ${r.evtName}</div>`;
                     
                     // LÓGICA DA PLACA
                     let userObj = db.users.find(u => u.cpf === r.cpf);
                     let placaStr = userObj ? getPlacaAtletaEvento(userObj, r.evtId) : (r.num || "");
                     let placaHtml = placaStr ? `<span style="background:#1e293b; color:white; font-size:11px; font-weight:900; padding:2px 6px; border-radius:4px; margin-left:5px; -webkit-print-color-adjust: exact; print-color-adjust: exact;">#${placaStr}</span>` : "";

                     const scope = scopeFor(r);
                     const position = (positions.get(scope) || 0) + 1;
                     positions.set(scope, position);
                     const posDisplay = position + 'º';
                     let catHeader = '';
                     if (fCat === 'ALL_SEP') {
                         if (i === 0 || scopeFor(sortedList[i - 1]) !== scope) {
                             let closeTag = i > 0 ? '</div></div>' : '';
                             catHeader = `${closeTag}<div class="cat-print-page" style="margin-bottom: 30px; border: 2px solid var(--pe-blue); border-radius: 8px; background: #fff; overflow: hidden; page-break-inside: avoid; break-inside: avoid;"><div class="cat-title-box" style="background: var(--pe-blue); color: white; padding: 10px; font-size: 16px; font-weight: 900; text-align: center; text-transform: uppercase; letter-spacing: 1px; -webkit-print-color-adjust: exact; print-color-adjust: exact;">🏆 ${fEvt === 'ALL' ? r.evtName + ' · ' : ''}${r.cat}</div><div style="padding: 10px; display: flex; flex-direction: column; gap: 8px;">`;
                         }
                     }

                     const msAtleta = tempoParaMilissegundos(timeFor(r));
                     const lead = temposLideres.get(scope);
                     const gapStr = msAtleta !== Infinity && msAtleta > lead ? formatarDiferenca(msAtleta - lead) : '';

                     let gapPrevStr = '';
                     if (i > 0 && msAtleta !== Infinity) {
                         let prevR = sortedList[i-1];
                         if (scopeFor(prevR) === scope) {
                             const msPrev = tempoParaMilissegundos(timeFor(prevR));
                             if (msPrev !== Infinity && msAtleta > msPrev) {
                                 gapPrevStr = formatarDiferenca(msAtleta - msPrev);
                             }
                         }
                     }

                     let gapHtml = '';
                     if (gapStr || gapPrevStr) {
                         gapHtml = `<div style="margin-top:3px; display:flex; flex-direction:column; gap:1px;">`;
                         if (gapStr) gapHtml += `<div style="font-size:10px; color:#e11d48; font-weight:bold; text-align:center;" title="Diferença para o Líder">${gapStr}</div>`;
                         if (gapPrevStr) gapHtml += `<div style="font-size:9px; color:#9333ea; font-weight:bold; text-align:center;" title="Diferença para o Piloto Anterior"><i class="fas fa-caret-up"></i> ${gapPrevStr}</div>`;
                         gapHtml += `</div>`;
                     }

                     const getTpl = (val, pen, generated) => { let vHTML = val === 'DNF' ? '<span style="color:red">DNF</span>' : val; let pHTML = pen ? `<span style="color:red; font-size:8px; display:block;">(${pen})</span>` : ''; return `${vHTML}${pHTML}${generated ? '<small style="font-size:8px; display:block">milésimos gerados</small>' : ''}`; };
                     if(fType === 'ALL') { 
                         let gridCols = has2nd ? '1fr 1fr 1fr' : '1fr 1fr';
                         let secondRunHtml = has2nd ? `<div style="padding:5px; text-align:center; background:#ffe5b4;"><div style="font-size:8px; color:#d65a00; font-weight:bold">2ª DESCIDA</div><div style="font-family:monospace; font-size:11px; color:#333">${getTpl(r.s, r.sPen, r.sGenerated)}</div></div>` : '';
                         columnsHtml = `<div style="display:grid; grid-template-columns: ${gridCols}; width:100%; border-top:1px dashed #eee;"><div style="padding:5px; text-align:center; border-right:1px solid #eee; background:#E6E6FA;"><div style="font-size:8px; color:#4B0082; font-weight:bold">QUALIFY</div><div style="font-family:monospace; font-size:11px; color:#333">${getTpl(r.q, r.qPen, r.qGenerated)}</div></div><div style="padding:5px; text-align:center; ${has2nd ? 'border-right:1px solid #eee;' : ''} background:#d4edda;"><div style="font-size:8px; color:#15803d; font-weight:bold">OFICIAL</div><div style="font-family:monospace; font-size:12px; font-weight:bold; color:#000">${getTpl(r.o, r.oPen, r.oGenerated)}</div>${gapHtml}</div>${secondRunHtml}</div>`;
                     } else { 
                         let label = fType === 'qualify' ? 'QUALIFY' : (fType === '1st' ? 'OFICIAL' : '2ª DESCIDA'); let val = fType === 'qualify' ? r.q : (fType === '1st' ? r.o : r.s); let pen = fType === 'qualify' ? r.qPen : (fType === '1st' ? r.oPen : r.sPen); let bg = fType === 'qualify' ? '#E6E6FA' : (fType === '1st' ? '#d4edda' : '#ffe5b4'); let color = fType === 'qualify' ? '#4B0082' : (fType === '1st' ? '#15803d' : '#d65a00'); 
                         columnsHtml = `<div style="width:100%; border-top:1px dashed #eee; padding:10px; background:${bg}; text-align:center;"><div style="font-size:10px; color:${color}; font-weight:bold; margin-bottom:2px;">TEMPO ${label}</div><div style="font-family:monospace; font-size:16px; font-weight:bold; color:#333">${getTpl(val, pen, fType === 'qualify' ? r.qGenerated : (fType === '1st' ? r.oGenerated : r.sGenerated))}</div>${gapHtml}</div>`; 
                     }
                     
                     let rowHtml = `<div class="rank-row" style="flex-direction:column; padding:0; margin-bottom:${fCat==='ALL_SEP'?'0':'5px'}; background:${i%2==0 ? '#fff' : '#f9f9f9'}; border-bottom:1px solid #ddd; border-radius: 6px; overflow: hidden; border: 1px solid #e2e8f0;"><div style="padding:8px 10px; display:flex; justify-content:space-between; width:100%; align-items:center;"><div>${evtTag}<div style="font-weight:bold; font-size:13px; color:#333; display:flex; align-items:center; flex-wrap:wrap;">${posDisplay} ${pName} ${placaHtml} <span class="badge-city" style="margin-left:5px">${pCityUF}</span></div><span class="${cClass}">${r.cat}</span></div></div>${columnsHtml}</div>`;

                     return catHeader + rowHtml;
                 }).join('');
                 
                 let finalHtml = headerTag + listHtml;
                 if (fCat === 'ALL_SEP' && sortedList.length > 0) finalHtml += '</div></div>';
                 listDiv.innerHTML = finalHtml;
             }
         }

    } else if (t === 'ranking') {
         const athletes = populatePublicFilters(t);
         const fEvt = document.getElementById('filter-evt-ranking').value;
         const fCat = document.getElementById('filter-cat-'+t).value; 
         const fRegion = document.getElementById('filter-region-ranking').value;
         
         // Captura a escolha: Ranking de Atletas ou Cidades
         const fModeRank = document.getElementById('filter-mode-ranking') ? document.getElementById('filter-mode-ranking').value : 'ATHLETES';

         recalcRanking(fEvt, fRegion); 
         const list = db.ranking || []; 
         const div = document.getElementById('list-'+t);
         if(div) {
             let filteredList = list.map(record => categoryForDisplay(record));
             if (fCat && fCat !== 'ALL' && fCat !== 'ALL_SEP') filteredList = filteredList.filter(i => window.normalizeCatName(i.cat) === window.normalizeCatName(fCat));
             filteredList = restrictPublicAthletes(filteredList, fRegion, athletes);
             
             // ==========================================================
             // LÓGICA DO RANKING POR CIDADES (INTELIGENTE: IGNORA ACENTOS)
             // ==========================================================
             if (fModeRank === 'CITIES') {
                 let cityMap = {};
                 
                 filteredList.forEach(r => {
                     if(r.totalPts <= 0) return; 
                     
                     // Pega a cidade original e remove espaços extras ao redor do hífen
                     let rawCityUF = getPilotCityUF(r.cpf, r.city); 
                     let displayCityUF = rawCityUF.trim().replace(/\s*-\s*/g, '-').toUpperCase();
                     
                     // Cria uma "chave limpa" removendo todos os acentos para o agrupamento
                     let cityKey = displayCityUF.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                     
                     if(!cityMap[cityKey]) {
                         cityMap[cityKey] = { city: displayCityUF, totalPts: 0, athletesList: [] };
                     } else {
                         // Atualiza o nome de exibição para a versão com acento
                         if (displayCityUF !== cityKey && cityMap[cityKey].city === cityKey) {
                             cityMap[cityKey].city = displayCityUF;
                         }
                     }
                     
                     cityMap[cityKey].totalPts += r.totalPts;
                     
                     let pName = getPilotName(r.cpf, r.name);
                     cityMap[cityKey].athletesList.push({ name: pName, pts: r.totalPts });
                 });
                 
                 let cityList = Object.values(cityMap);
                 cityList.sort((a,b) => b.totalPts - a.totalPts); 

                 const evtObjH = db.events.find(e => String(e.id) === String(fEvt)); 
                 const evtNameHeader = fEvt === 'ALL' ? 'GERAL DA TEMPORADA (SOMA DAS ETAPAS)' : (evtObjH ? evtObjH.t : 'ETAPA'); 
                 const regionNameHeader = publicRegionCaption(t, fRegion);
                 const catNameHeader = fCat === 'ALL' ? 'SOMA DE TODAS AS CATEGORIAS' : fCat;

                 const headerTag = `<div class="print-header" style="background: linear-gradient(135deg, #d50000, #990000); color: white; padding: 15px; border-radius: 8px; margin-bottom: 15px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); text-align: center;"><h2 style="margin: 0; font-size: 18px; font-weight: 900; text-transform: uppercase;">RANKING POR CIDADES</h2><div style="font-size: 11px; margin-top: 5px; opacity: 0.9; font-weight: bold;"><i class="fas fa-map-marker-alt"></i> ${regionNameHeader} &nbsp;|&nbsp; <i class="fas fa-bicycle"></i> ${catNameHeader}</div><div style="font-size: 12px; margin-top: 5px; color: #ffe500; font-weight: bold;">${evtNameHeader}</div></div>`;

                 if(cityList.length === 0) {
                     div.innerHTML = headerTag + '<div style="padding:20px; text-align:center; color:#999; font-size:11px">Nenhum ponto registrado para cidades com os filtros atuais.</div>';
                 } else {
                     const listHtml = cityList.map((c, i) => {
                         let posDisplay = (i + 1) + 'º';
                         let medal = ''; let bgCard = '#fff'; let borderCard = '#e2e8f0'; let posBg = '#333'; let posColor = '#fff';
                         
                         if(i === 0) { medal = '🥇 '; bgCard = '#fffbeb'; borderCard = '#fde047'; posBg = 'var(--pe-yellow)'; posColor = '#000'; }
                         else if (i === 1) { medal = '🥈 '; bgCard = '#f8fafc'; posBg = '#94a3b8'; }
                         else if (i === 2) { medal = '🥉 '; bgCard = '#fff7ed'; posBg = '#d65a00'; }

                         c.athletesList.sort((a, b) => b.pts - a.pts);
                         
                         let athletesHtml = c.athletesList.map((ath, idx) => {
                             return `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid #e2e8f0; font-size:11px; color:#334155; align-items:center;">
                                 <div><b style="color:#94a3b8; margin-right:5px; font-size:10px;">${idx+1}º</b> <b style="text-transform:uppercase;">${ath.name}</b></div>
                                 <div style="font-weight:900; color:var(--pe-blue); background:#e0e7ff; padding:2px 6px; border-radius:4px;">${ath.pts} pts</div>
                             </div>`;
                         }).join('');

                         let listId = `city-ath-list-${i}`;

                         return `<div class="rank-row" style="flex-direction:column; align-items:flex-start; gap:0; padding:0; margin-bottom:10px; border:2px solid ${borderCard}; border-radius:8px; overflow:hidden; background:white; box-shadow:0 2px 4px rgba(0,0,0,0.05);">
                            <div style="display:flex; justify-content:space-between; width:100%; align-items:center; padding:15px; background:${bgCard}; cursor:pointer;" onclick="document.getElementById('${listId}').style.display = document.getElementById('${listId}').style.display === 'none' ? 'block' : 'none'">
                                <div style="display:flex; align-items:center; gap:12px;">
                                    <div class="rank-pos" style="background:${posBg}; color:${posColor}; width:32px; height:32px; display:flex; align-items:center; justify-content:center; border-radius:50%; font-size:14px; font-weight:900;">${posDisplay}</div>
                                    <div>
                                        <div style="font-weight:900; font-size:15px; color:#0f172a; text-transform:uppercase;">${medal}${c.city}</div>
                                        <div style="font-size:10px; color:#64748b; font-weight:bold; margin-top:4px;"><i class="fas fa-users"></i> ${c.athletesList.length} Atleta(s) <i class="fas fa-chevron-down" style="margin-left:5px; opacity:0.6;"></i></div>
                                    </div>
                                </div>
                                <div style="text-align:right">
                                    <div style="font-size:24px; font-weight:900; color:var(--pe-blue); line-height:1">${c.totalPts}</div>
                                    <div style="font-size:9px; color:#666; font-weight:bold; margin-top:2px;">PONTOS</div>
                                </div>
                            </div>
                            <div id="${listId}" style="display:none; padding:10px 15px; background:#f8fafc; border-top:1px dashed ${borderCard}; width:100%;">
                                <b style="font-size:10px; color:#64748b; display:block; margin-bottom:5px;">ATLETAS PONTUADORES:</b>
                                ${athletesHtml}
                            </div>
                         </div>`;
                     }).join('');
                     div.innerHTML = headerTag + listHtml;
                 }
                 return; 
             }
             
             // ==========================================================
             // LÓGICA ORIGINAL DO RANKING POR ATLETAS E PÓDIO MATEMÁTICO
             // ==========================================================
             filteredList.sort((a,b) => {
                 if (fCat === 'ALL_SEP' && a.cat !== b.cat) return comparePublicCategories(a.cat, b.cat);
                 // Em seguida, ordena por pontos (do maior para o menor) dentro da categoria
                 return b.totalPts - a.totalPts;
             });
             
             // --- INTELIGÊNCIA ARTIFICIAL: PÓDIO MATEMÁTICO ---
             let maxRemainingPts = 0;
             if (fEvt === 'ALL') {
                 // Soma todos os pontos das etapas que ainda não acabaram
                 getSeasonEvents().forEach(e => {
                     if (window.DHNDScoring.isScoringEvent(e) && (e.status === 'OPEN' || e.status === 'POSTPONED')) {
                         let p1 = (e.points && e.points.length > 0) ? parseInt(e.points[0], 10) || 0 : 0;
                         let q1 = (e.hasQualify && e.qPoints && e.qPoints.length > 0) ? parseInt(e.qPoints[0], 10) || 0 : 0;
                         maxRemainingPts += (p1 + q1);
                     }
                 });
                 
                 // Agrupa os atletas por categoria para analisarmos as posições reais
                 let catGroups = {};
                 filteredList.forEach(r => { if (!catGroups[r.cat]) catGroups[r.cat] = []; catGroups[r.cat].push(r); });
                 
                 // Atribui os selos de conquista
                 filteredList.forEach(r => {
                     r.podiumTag = '';
                     let group = catGroups[r.cat];
                     let myIndex = group.indexOf(r);
                     
                     // Pontos exatos dos adversários perseguidores
                     let pts2 = group.length > 1 ? group[1].totalPts : 0;
                     let pts3 = group.length > 2 ? group[2].totalPts : 0;
                     let pts4 = group.length > 3 ? group[3].totalPts : 0;
                     
                     if (maxRemainingPts === 0 && r.totalPts > 0) {
                         // Campeonato Encerrado - Define o Pódio Final
                         if (myIndex === 0) r.podiumTag = '<span style="background:#ffd700; color:#000; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block;"><i class="fas fa-trophy"></i> CAMPEÃO</span>';
                         else if (myIndex === 1) r.podiumTag = '<span style="background:#c0c0c0; color:#000; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block;"><i class="fas fa-medal"></i> VICE-CAMPEÃO</span>';
                         else if (myIndex === 2) r.podiumTag = '<span style="background:#cd7f32; color:#fff; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block;"><i class="fas fa-medal"></i> 3º LUGAR</span>';
                     } else if (maxRemainingPts > 0 && r.totalPts > 0) {
                         // Campeonato em andamento - Previsão Matemática
                         if (myIndex === 0 && r.totalPts > pts2 + maxRemainingPts) r.podiumTag = '<span style="background:#ffd700; color:#000; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block; box-shadow:0 0 5px rgba(255,215,0,0.5);"><i class="fas fa-crown"></i> CAMPEÃO ANTECIPADO</span>';
                         else if (myIndex <= 1 && r.totalPts > pts3 + maxRemainingPts) r.podiumTag = '<span style="background:#e2e8f0; color:#475569; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block; border:1px solid #cbd5e1;"><i class="fas fa-lock"></i> TOP 2 GARANTIDO</span>';
                         else if (myIndex <= 2 && r.totalPts > pts4 + maxRemainingPts) r.podiumTag = '<span style="background:#ffedd5; color:#c2410c; padding:3px 6px; border-radius:4px; font-size:9px; font-weight:900; display:inline-block; border:1px solid #fdba74;"><i class="fas fa-lock"></i> PÓDIO GARANTIDO</span>';
                     }
                 });
             }
             // ----------------------------------------------------------

             const evtObjH = db.events.find(e => String(e.id) === String(fEvt)); const evtNameHeader = fEvt === 'ALL' ? 'GERAL DA TEMPORADA (SOMA DAS ETAPAS)' : (evtObjH ? evtObjH.t : 'ETAPA'); const catNameHeader = fCat === 'ALL' ? 'MELHORES DA PISTA' : (fCat === 'ALL_SEP' ? 'GERAL SEPARADA (POR CATEGORIA)' : fCat);
             const regionNameHeader = publicRegionCaption(t, fRegion);
             const headerTag = `<div class="print-header" style="background: linear-gradient(135deg, #d50000, #990000); color: white; padding: 15px; border-radius: 8px; margin-bottom: 15px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); text-align: center;"><h2 style="margin: 0; font-size: 18px; font-weight: 900; text-transform: uppercase;">RANKING</h2><div style="font-size: 11px; margin-top: 5px; opacity: 0.9; font-weight: bold;"><i class="fas fa-map-marker-alt"></i> ${regionNameHeader} &nbsp;|&nbsp; <i class="fas fa-bicycle"></i> ${catNameHeader}</div><div style="font-size: 12px; margin-top: 5px; color: #ffe500; font-weight: bold;">${evtNameHeader}</div></div>`;
             
             if(filteredList.length === 0) div.innerHTML = headerTag + '<div style="padding:20px; text-align:center; color:#999; font-size:11px">Nenhum ponto registrado.</div>';
             else {
                 const listHtml = filteredList.map((r, i) => {
                    let pNameFull = getPilotName(r.cpf, r.name); let _pts = pNameFull.split(' '); let _lim = ['DE','DA','DO','DOS','DAS'].includes(_pts[1]) ? 3 : 2; const pName = _pts.slice(0, _lim).join(' '); const pCityUF = getPilotCityUF(r.cpf, r.city); const cClass = getCatClass(r.cat);
                    let evtsHtml = '';
                    if (fEvt === 'ALL' && r.evts && r.evts.length > 0) { evtsHtml = `<div style="margin-top:5px; display:flex; gap:4px; flex-wrap:wrap;">` + r.evts.map(en => `<span style="background:#eef2ff; color:#3730a3; font-size:8px; padding:2px 4px; border-radius:4px; font-weight:bold; border:1px solid #c7d2fe;">${en}</span>`).join('') + `</div>`; }

                     let catHeader = '';
                     let posDisplay = (i + 1) + 'º';
                     
                     if (fCat === 'ALL_SEP') {
                         if (i === 0 || filteredList[i-1].cat !== r.cat) {
                             let closeTag = i > 0 ? '</div></div>' : '';
                             catHeader = `${closeTag}<div class="cat-print-page" style="margin-bottom: 30px; border: 2px solid #d50000; border-radius: 8px; background: #fff; overflow: hidden; page-break-inside: avoid; break-inside: avoid;"><div class="cat-title-box" style="background: #d50000; color: white; padding: 10px; font-size: 16px; font-weight: 900; text-align: center; text-transform: uppercase; letter-spacing: 1px; -webkit-print-color-adjust: exact; print-color-adjust: exact;">🏆 ${r.cat}</div><div style="padding: 10px; display: flex; flex-direction: column; gap: 8px;">`;
                         }
                         let catIndex = 0;
                         for (let j = 0; j < i; j++) { if (filteredList[j].cat === r.cat) catIndex++; }
                         posDisplay = (catIndex + 1) + 'º';
                     }

                    let rowHtml = `<div class="rank-row" style="flex-direction:column; align-items:flex-start; gap:0; padding:0; margin-bottom:${fCat==='ALL_SEP'?'0':'10px'}; border:1px solid #e2e8f0; border-radius:6px; overflow:hidden; background:white;">
                        <div style="display:flex; justify-content:space-between; width:100%; align-items:center; padding:10px; background:#f8fafc; border-bottom:1px solid #e2e8f0;">
                            <div style="display:flex; align-items:flex-start; gap:10px;">
                                <div class="rank-pos" style="background:#333; color:#fff; width:28px; height:28px; display:flex; align-items:center; justify-content:center; border-radius:50%; font-size:12px; margin-top:2px;">${posDisplay}</div>
                                <div>
                                    <div style="font-weight:bold; font-size:14px; color:#0f172a; display:flex; align-items:center; flex-wrap:wrap;">${pName} <span class="badge-city" style="margin-left:5px">${pCityUF}</span></div>
                                    <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center; margin-top:4px;">
                                        <span class="${cClass}" style="margin:0;">${r.cat}</span>
                                        ${r.podiumTag || ''}
                                    </div>
                                    ${evtsHtml}
                                </div>
                            </div>
                            <div style="text-align:right">
                                <div style="font-size:20px; font-weight:900; color:var(--pe-blue); line-height:1">${r.totalPts}</div>
                                <div style="font-size:9px; color:#666; font-weight:bold; margin-top:2px; display:flex; gap:5px; justify-content:flex-end;"><span>Q: <span style="color:#d65a00">${r.qPts || 0}</span></span><span>| O: <span style="color:#15803d">${r.oPts || 0}</span></span></div>
                            </div>
                        </div>
                    </div>`;
                    
                    return catHeader + rowHtml;
                 }).join('');
                 
                 let finalHtml = headerTag + listHtml;
                 if (fCat === 'ALL_SEP' && filteredList.length > 0) finalHtml += '</div></div>';
                 div.innerHTML = finalHtml;
             }
         }
    }
}

// ==========================================================
// 10. PAINEL DE ADMINISTRAÇÃO E PERMISSÕES
// ==========================================================
function tryOpenAdmin(force = false) { 
    if(loggedUser && (isSuperAdmin(loggedUser) || loggedUser.role === 'ORGANIZER' || loggedUser.role === 'ADMIN')) { 
        const today = new Date().toISOString().slice(0,10);
        if (localStorage.getItem('dhpe_auto_backup_date') !== today && !force) { localStorage.setItem('dhpe_auto_backup_date', today);
        toast("GERANDO BACKUP AUTOMÁTICO DIÁRIO..."); downloadBackup(); }
        if(force) { 
            document.getElementById('adm-login-box').style.display = 'none';
            document.getElementById('adm-panel-real').style.display = 'block'; 
            applyAdminPermissions();
            openAdmSection(localStorage.getItem(LAST_ADM_KEY) || 'menu'); 
        } else { nav('adm'); } 
    } else { 
        if(force) { document.getElementById('adm-login-box').style.display = 'block';
        document.getElementById('adm-panel-real').style.display = 'none'; } 
        else toast("ACESSO NEGADO", "error");
    } 
}

function setMasterPasswordVisible(visible) {
    const input = document.getElementById('adm-cfg-rerun-pass');
    const button = document.getElementById('adm-master-eye');
    if (!input || !button) return;
    const show = visible && currentTab === 'adm' && currentAdmSection === 'config-global' &&
        !document.hidden && maintenanceAllowsApp() && isSuperAdmin(loggedUser) &&
        getAuthenticatedProfileAccount(loggedUser);
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-label', show ? 'Ocultar Senha Master' : 'Mostrar Senha Master');
}

document.getElementById('adm-master-eye')?.addEventListener('click', () => {
    setMasterPasswordVisible(document.getElementById('adm-cfg-rerun-pass').type === 'password');
});

window.openAdmSection = function(sec) {
    setMasterPasswordVisible(false);
    if (typeof offlineDraftMode==='function' && offlineDraftMode() && !['menu','events','results'].includes(sec)) {
        toast('ESTA SEÇÃO PRECISA DE INTERNET. EVENTOS E CRONOMETRAGEM CONTINUAM DISPONÍVEIS.', 'error');
        sec='menu';
    }
    currentAdmSection = sec; localStorage.setItem(LAST_ADM_KEY, sec);
   if(!isSuperAdmin(loggedUser) && ['cats', 'events', 'users-edit', 'organizer', 'config-global', 'audit', 'x1-admin'].includes(sec)) { toast("ACESSO RESTRITO AO ADMINISTRADOR GERAL", "error"); sec = 'menu'; }
    document.querySelectorAll('.adm-section').forEach(el => el.style.display = 'none'); document.getElementById('adm-menu').style.display = 'none';
    if(sec === 'menu') { document.getElementById('adm-menu').style.display = 'grid'; return; } 
    const secEl = document.getElementById('adm-sec-' + sec); if(secEl) secEl.style.display = 'block';
    
    if(sec === 'cats') renderAdmCategories();
    if(sec === 'users-edit') { 
        const catSel = document.getElementById('adm-user-filter-cat');
        const activeCats = categoryFilterNames('ALL');
        let catHtml = '<option value="ALL">TODAS CATEGORIAS</option>';
        activeCats.forEach(c => { catHtml += `<option value="${c}">${c}</option>`; }); catSel.innerHTML = catHtml; 
        const savedCat = window.DHNDCategories.categoryLabel(localStorage.getItem('ui_adm-user-filter-cat'));
        if(savedCat && catSel.querySelector(`option[value="${savedCat}"]`)) catSel.value = savedCat;
        document.getElementById('adm-edit-user-search').value = localStorage.getItem('ui_adm-edit-user-search') || ''; filterPilots('edit-user', true);
    } 
    if(sec === 'results') { 
        const sel = document.getElementById('adm-res-evt');
        let html = '<option value="">SELECIONE EVENTO...</option>'; 
        getSeasonEvents().forEach(e => { if(!isSuperAdmin(loggedUser) && (!loggedUser.allowedEvts || !loggedUser.allowedEvts.includes(String(e.id)))) return; html += `<option value="${e.id}">${e.t}</option>`; });
        sel.innerHTML = html; const savedEvt = localStorage.getItem('ui_adm-res-evt'); if(savedEvt && sel.querySelector(`option[value="${savedEvt}"]`)) sel.value = savedEvt;
        // A construção do dropdown de categorias agora acontece inteiramente no renderAdmResults!
        renderAdmResults();
    }
    if(sec === 'events') { 
        renderAdmEvents();
        const copySel = document.getElementById('adm-evt-copy-source');
        if(copySel) { let htmlCopy = '<option value="">SELECIONE EVENTO PARA COPIAR...</option>';
        db.events.forEach(e => { htmlCopy += `<option value="${e.id}">${e.t} (${e.d})</option>`; }); copySel.innerHTML = htmlCopy; }
        if(!document.getElementById('adm-evt-id-edit').value) { renderPointsInputs(BLANK_POINTS, 'evt-points-grid', 'pt-'); renderPointsInputs(BLANK_POINTS, 'evt-q-points-grid', 'q-pt-'); } toggleQualifyInputs(); toggleEventType();
    }
    if(sec === 'financial') { 
        if(!document.getElementById('inputBuscaAtleta')) {
            const finHeader = document.getElementById('fin-evt-select');
            if(finHeader) finHeader.insertAdjacentHTML('afterend', `<input type="text" id="inputBuscaAtleta" placeholder="🔍 Buscar por Nome, CPF ou Cidade..." onkeyup="filtrarAtletasStatus()" style="width: 100%; padding: 12px; margin: 10px 0; border: 1px solid #ccc; border-radius: 6px; box-sizing: border-box; font-size: 14px;">`);
        }
        const sel = document.getElementById('fin-evt-select'); let html = isSuperAdmin(loggedUser) ?
        '<option value="ALL">GERAL (TODOS EVENTOS)</option>' : '<option value="">SELECIONE SEU EVENTO...</option>';
        getSeasonEvents().forEach(e => { if(!isSuperAdmin(loggedUser) && (!loggedUser.allowedEvts || !loggedUser.allowedEvts.includes(String(e.id)))) return; html += `<option value="${e.id}">${e.t}</option>`; });
        sel.innerHTML = html; const savedFin = localStorage.getItem('ui_fin-evt-select'); if(savedFin && sel.querySelector(`option[value="${savedFin}"]`)) sel.value = savedFin;
        renderInscriptions();
    }
    if(sec === 'organizer') { renderOrgList(); const evtsHtml = db.events.map(e => `<label style="display:block; text-align:left; font-size:12px; margin-bottom:5px;"><input type="checkbox" class="org-evt-cb" value="${e.id}"> ${e.t}</label>`).join('');
    document.getElementById('org-events-list').innerHTML = evtsHtml; }
    if(sec === 'config-global') {
        window.DHNDMaintenanceAdmin.mount({controller:window.dhndMaintenance, container:'adm-maintenance-panel', users:()=>db.users || []}); 
        document.getElementById('adm-cfg-phone').value = db.config.phone || ''; 
        document.getElementById('adm-cfg-rerun-pass').value = db.config.rerunPass || '';
        document
    .getElementById('adm-cfg-allow-ids')
    .checked =
        window.isCarteirinhaGlobalLiberada(); 
        if(document.getElementById('adm-cfg-pix-key')) document.getElementById('adm-cfg-pix-key').value = db.config.pixKeyX1 || '';
        if(document.getElementById('adm-cfg-pix-name')) document.getElementById('adm-cfg-pix-name').value = db.config.pixNameX1 || '';
        document.getElementById('adm-cfg-search').value = ''; 
        document.getElementById('adm-cfg-list').style.display = 'none';
    }
    if(sec === 'audit') { renderAuditLog(); }

    // ABRE A TELA DO ADM DO X1 E PUXA OS DADOS DO PIX
    if(sec === 'x1-admin') {
        if(document.getElementById('adm-x1-pix-key')) document.getElementById('adm-x1-pix-key').value = db.config.pixKeyX1 || '';
        if(document.getElementById('adm-x1-pix-name')) document.getElementById('adm-x1-pix-name').value = db.config.pixNameX1 || '';
        window.renderAdmX1List();
    }
};

window.salvarPixX1 = function() {
    if(!isSuperAdmin(loggedUser)) return toast("APENAS ADMIN", "error");
    db.config.pixKeyX1 = document.getElementById('adm-x1-pix-key').value;
    db.config.pixNameX1 = document.getElementById('adm-x1-pix-name').value;
    saveDB('config');
    toast("PIX DO X1 SALVO COM SUCESSO!", "success");
};

window.checkAdmPass = async function() {
    const profile = loggedUser;
    const account = getAuthenticatedProfileAccount(profile);
    if (!account || !(isSuperAdmin(profile) || profile.role === 'ADMIN' || profile.role === 'ORGANIZER')) {
        return toast('SENHA INCORRETA OU ACESSO NEGADO', 'error');
    }
    const input = document.getElementById('adm-pass-check');
    if (!input.value) return toast('INFORME SUA SENHA.', 'error');
    try {
        const credential = firebase.auth.EmailAuthProvider.credential(account.email, input.value.padEnd(6, '0'));
        await account.reauthenticateWithCredential(credential);
        if (loggedUser !== profile || getAuthenticatedProfileAccount(profile) !== account) return;
        input.value = '';
        document.getElementById('adm-login-box').style.display = 'none';
        document.getElementById('adm-panel-real').style.display = 'block';
        applyAdminPermissions();
        backToAdmMenu();
    } catch (_) {
        toast('NÃO FOI POSSÍVEL CONFIRMAR A SENHA DO PAINEL. CONFIRA A SENHA E A CONEXÃO.', 'error');
    }
};
window.backToAdmMenu = function() { openAdmSection('menu'); };

function filterPilots(ctx, force) { 
    let inputId = 'adm-edit-user-search'; if(ctx === 'res') inputId = 'adm-res-search';
    if(ctx === 'cfg-search') inputId = 'adm-cfg-search'; if(ctx === 'org') inputId = 'adm-org-search';
    const inputEl = document.getElementById(inputId);
    const term = inputEl ? inputEl.value.toUpperCase() : ""; 
    let listDivId = 'adm-edit-user-list'; if(ctx === 'res') listDivId = 'adm-res-list';
    if(ctx === 'cfg-search') listDivId = 'adm-cfg-list'; if(ctx === 'org') listDivId = 'adm-org-list-search';
    const listDiv = document.getElementById(listDivId);
    if (ctx === 'edit-user' && !rosterReady()) {
        const status = rosterStatus === 'offline' || navigator.onLine === false
            ? 'Sem conexão com o Firebase'
            : rosterStatus === 'unavailable' ? 'Não foi possível atualizar os cadastros' : 'Atualizando cadastros…';
        document.getElementById('adm-stat-total').textContent = status;
        document.getElementById('adm-stat-filter').textContent = '';
        if (listDiv) { listDiv.style.display = 'none'; listDiv.replaceChildren(); }
        return;
    }
    if(term.length < 2 && !force) { if(listDiv) listDiv.style.display = 'none'; return; } 
    let found = db.users.filter(u => (u.nome && u.nome.includes(term)) || (u.cpf && u.cpf.includes(term)) || (u.city && u.city.toUpperCase().includes(term)));
    
    if(listDiv) { 
        listDiv.style.display = 'block';
        
        if(ctx === 'edit-user') { 
            const filterCat = document.getElementById('adm-user-filter-cat').value;
            if(filterCat !== 'ALL') found = found.filter(u => window.DHNDCategories.categoryLabel(u.cat) === filterCat);
            document.getElementById('adm-stat-total').innerText =
                (DB_KEY.includes('archive') ? 'Total do histórico: ' : 'Total Geral: ') + rosterState.records.size;
            document.getElementById('adm-stat-filter').innerText = "Lista Atual: " + found.length;
            
            listDiv.innerHTML = found.map(u => { 
                const pName = getPilotName(u.cpf, u.nome); const pCityUF = getPilotCityUF(u.cpf, u.city); const cClass = getCatClass(u.cat);
               const statusTag =
    window.isCarteirinhaLiberada(u) ? '<span style="background:#dcfce7; color:#15803d; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; margin-right:4px; border:1px solid #86efac;"><i class="fas fa-check-circle"></i> LIBERADO</span>' : '<span style="background:#fee2e2; color:#b91c1c; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; margin-right:4px; border:1px solid #fca5a5;"><i class="fas fa-lock"></i> BLOQUEADO</span>';
                const wppBtnIcon = u.tel ? `<button class="btn-mini-adm" style="background:#25D366; width:45px; margin:0;" onclick="openWhatsApp('${u.tel}', 'Olá ${u.nome}')"><i class="fab fa-whatsapp" style="font-size:14px;"></i></button>` : '';
                
                let filiadoHtml = '';
                if (u.uf && u.uf !== 'PE') {
                    const isFiliado = u.filiadoPE === true; const filBg = isFiliado ? '#009b3a' : '#f1f5f9'; const filColor = isFiliado ? '#fff' : '#64748b'; const filIcon = isFiliado ? 'fa-check' : 'fa-id-card'; const filText = isFiliado ? 'FILIADO EM PE' : 'TORNAR FILIADO (PE)';
                    filiadoHtml = `<div style="margin-top: 8px;"><button class="btn-mini-adm" style="background:${filBg}; color:${filColor}; width: 100%; border: 1px solid #cbd5e1; padding: 6px; font-weight: bold; margin:0;" onclick="toggleFiliacaoPE('${u.cpf}')"><i class="fas ${filIcon}"></i> ${filText}</button></div>`;
                }
                
                return `<div class="adm-card" style="display:flex; flex-direction:column; gap:8px; border: 2px solid #cbd5e1; padding: 12px; border-radius: 8px; margin-bottom: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); background: #ffffff;">
                    <div style="display:flex; justify-content:space-between; align-items:start;">
                        <div>
                            <div style="font-weight:900; font-size:14px; color:var(--pe-blue); text-transform:uppercase;">${pName} <span class="badge-city" style="vertical-align:middle;">${pCityUF}</span></div>
                            <div style="margin-top:6px; display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                                ${statusTag}
                                <span class="${cClass}" style="margin:0;">${window.DHNDCategories.categoryLabel(u.cat)}</span>
                            </div>
                        </div>
                        <div style="text-align:right;">
                            <b style="font-family:monospace; font-size:14px; background:#f1f5f9; padding:4px 6px; border-radius:6px; border:1px solid #e2e8f0; color:#1e293b;">${u.cpf}</b>
                        </div>
                    </div>
                    ${filiadoHtml}
                    <div style="display:flex; gap:5px; border-top:1px dashed #e2e8f0; padding-top:10px; margin-top:4px;">
                        ${wppBtnIcon}
                        <button class="btn-mini-adm" style="background:var(--pe-blue); color:white; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="openEditUserModal('${u.cpf}')"><i class="fas fa-pen"></i> EDITAR</button>
                        <button class="btn-mini-adm" style="background:#64748b; color:white; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="renderPilotHistoryModal('${u.cpf}', '${u.nome}')"><i class="fas fa-history"></i> LOG</button>
                        <button class="btn-mini-adm" style="background:var(--pe-red); color:white; width:45px; padding:8px 0; margin:0;" onclick="delUser('${u.cpf}')"><i class="fas fa-trash"></i></button>
                    </div>
                </div>`;
            }).join('');
            
        } else if(ctx === 'cfg-search') {
            if(found.length === 0) { listDiv.innerHTML = '<div style="padding:10px; text-align:center">Nenhum atleta encontrado.</div>'; return; }
            
            listDiv.innerHTML = found.map(u => { 
                const isOn =
    window.isCarteirinhaLiberada(u); 
                const pName = getPilotName(u.cpf, u.nome); const pCityUF = getPilotCityUF(u.cpf, u.city); const cClass = getCatClass(u.cat); 
                const statusTag = isOn ? '<span style="background:#dcfce7; color:#15803d; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; margin-right:4px; border:1px solid #86efac;"><i class="fas fa-check-circle"></i> LIBERADO</span>' : '<span style="background:#fee2e2; color:#b91c1c; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; margin-right:4px; border:1px solid #fca5a5;"><i class="fas fa-lock"></i> BLOQUEADO</span>';
                
                return `<div class="adm-card" style="display:flex; flex-direction:column; gap:8px; border: 2px solid #cbd5e1; padding: 12px; border-radius: 8px; margin-bottom: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); background: #ffffff;">
                    <div style="display:flex; justify-content:space-between; align-items:start;">
                        <div>
                            <div style="font-weight:900; font-size:14px; color:var(--pe-blue); text-transform:uppercase;">${pName} <span class="badge-city" style="vertical-align:middle;">${pCityUF}</span></div>
                            <div style="margin-top:6px; display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                                ${statusTag}
                                <span class="${cClass}" style="margin:0;">${window.DHNDCategories.categoryLabel(u.cat)}</span>
                            </div>
                        </div>
                        <div style="text-align:right;">
                            <b style="font-family:monospace; font-size:14px; background:#f1f5f9; padding:4px 6px; border-radius:6px; border:1px solid #e2e8f0; color:#1e293b;">${u.cpf}</b>
                        </div>
                    </div>
                    <div style="display:flex; gap:5px; border-top:1px dashed #e2e8f0; padding-top:10px; margin-top:4px;">
                        <button class="btn-mini-adm" style="flex:1; border-radius:6px; font-weight:bold; padding:8px 0; margin:0; background:${isOn ? 'var(--pe-green)' : '#f1f5f9'}; color:${isOn ? 'white' : '#64748b'}; border:1px solid ${isOn ? 'var(--pe-green)' : '#cbd5e1'};" onclick="toggleUserId('${u.cpf}', true)"><i class="fas fa-check"></i> LIBERAR</button>
                        <button class="btn-mini-adm" style="flex:1; border-radius:6px; font-weight:bold; padding:8px 0; margin:0; background:${!isOn ? 'var(--pe-red)' : '#f1f5f9'}; color:${!isOn ? 'white' : '#64748b'}; border:1px solid ${!isOn ? 'var(--pe-red)' : '#cbd5e1'};" onclick="toggleUserId('${u.cpf}', false)"><i class="fas fa-ban"></i> BLOQUEAR</button>
                    </div>
                </div>`; 
            }).join('');
            
        } else if (ctx === 'res') {
            const evtId = document.getElementById('adm-res-evt').value;
            if(evtId) { let entries = [];
            found.forEach(u => { if(u.inscricoes) { u.inscricoes.forEach(i => { if (
    String(i.id) === String(evtId) &&
    (
        i.status === 'CONFIRMADO' ||
        i.status === 'ISENTO'
    )
) { entries.push({cpf: u.cpf, name: u.nome, city: u.city, cat: window.normalizeCatName(i.extraCat || u.cat)}); } }); } });
            if(entries.length === 0) listDiv.innerHTML = '<div style="padding:10px; color:red">Nenhum piloto CONFIRMADO/ISENTO nesta etapa.</div>';
            else listDiv.innerHTML = entries.map(e => `<div class="smart-item" onclick="selectResPilot('${e.cpf}', '${e.name}', '${e.city}', '${e.cat}')"><b>${getPilotName(e.cpf, e.name)}</b> <span class="badge-city">${getPilotCityUF(e.cpf, e.city)}</span> <span style="font-size:10px; color:#666">(${e.cat})</span></div>`).join('');
            } else listDiv.innerHTML = 'Selecione o evento.';
            
        } else if (ctx === 'org') {
            if(found.length === 0) { listDiv.innerHTML = '<div style="padding:10px; text-align:center">Nenhum atleta encontrado.</div>'; return; }
            listDiv.innerHTML = found.map(u => `<div class="smart-item" style="padding:10px; border-bottom:1px solid #eee; cursor:pointer;" onclick="selectOrgPilot('${u.cpf}', '${u.nome}')"><b>${getPilotName(u.cpf, u.nome)}</b> <span class="badge-city">${getPilotCityUF(u.cpf, u.city)}</span><br><span style="font-size:9px; color:#666">CPF: ${u.cpf}</span></div>`).join('');
        }
    } 
}

// ==========================================
// FUNÇÃO PARA MUDAR A TEMPORADA
// ==========================================
window.changeSeason = function(newSeasonKey) {
    if(typeof offlineDraftMode==='function' && offlineDraftMode()) {
        const select=document.getElementById('season-selector');
        if(select) select.value=DB_KEY.includes('archive') ? DB_KEY : 'year:' + SYSTEM_YEAR;
        return toast('MANTENHA A TEMPORADA ABERTA ATÉ A INTERNET VOLTAR.', 'error');
    }
    const selected = /^year:(\d{4})$/.exec(String(newSeasonKey));
    if (selected) {
        const year = Number(selected[1]);
        if (year < 2026 || year > Math.max(CLOCK_YEAR, 2027)) return;
        const liveRoot = DB_KEY.includes('archive')
            ? (localStorage.getItem('dhpe_live_data_root') || 'dhpe_v25_final_stable_fix') : DB_KEY;
        localStorage.setItem('dhpe_active_season', liveRoot);
        localStorage.setItem('dhpe_live_data_root', liveRoot);
        localStorage.setItem('dhpe_selected_year', String(year));
        localStorage.setItem('autosave_adm-evt-year', String(year));
    } else if (/^dhpe_\d{4}_archive$/.test(String(newSeasonKey))) {
        if (!DB_KEY.includes('archive')) localStorage.setItem('dhpe_live_data_root', DB_KEY);
        localStorage.setItem('dhpe_active_season', newSeasonKey);
    } else return;
    toast('CARREGANDO TEMPORADA...');
    setTimeout(() => { window.location.reload(); }, 200);
};

// ==========================================
// FUNÇÕES DE EDIÇÃO DE ATLETAS (SUPER ADMIN)
// ==========================================
window.delUser = function(cpf) {
    if (!isSuperAdmin(loggedUser)) return toast('Apenas o Super Admin pode excluir usuários', 'error');
    showConfirm('EXCLUIR ATLETA?', 'Deseja excluir este atleta permanentemente do banco de dados?', '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', async confirmed => {
        if (!confirmed || !isSuperAdmin(loggedUser)) return;
        const profile = db.users.find(user => user.cpf === cpf);
        if (!profile) return toast('ATLETA NÃO ENCONTRADO.', 'error');
        if (!await saveDB('users', {remove:profile})) return;
        filterPilots('edit-user', true);
        window.logAction('Excluiu do sistema o atleta CPF: ' + cpf);
        toast('ATLETA EXCLUÍDO');
    });
};

window.openEditUserModal = function(cpf){ 
    if(!isSuperAdmin(loggedUser)) return toast("Apenas o Super Admin pode editar usuários", "error");
    const u = db.users.find(x => x.cpf === cpf);
    if(u){ 
        document.getElementById('super-edit-old-cpf').value = u.cpf;
        document.getElementById('super-edit-name').value = u.nome; document.getElementById('super-edit-cpf').value = u.cpf; document.getElementById('super-edit-city').value = u.city; document.getElementById('super-edit-uf').value = u.uf || "PE"; document.getElementById('super-edit-tel').value = u.tel;
        document.getElementById('super-edit-nasc').value = u.nasc || ""; if(document.getElementById('super-edit-cbc')) document.getElementById('super-edit-cbc').value = u.cbc || "";
        const catSelect = document.getElementById('super-edit-cat'); const allCats = db.config.categories.filter(c => c.active).sort((a, b) => comparePublicCategories(a.name, b.name)); catSelect.innerHTML = allCats.map(c => `<option value="${c.name}">${window.DHNDCategories.categoryLabel(c.name)}</option>`).join('');
        document.getElementById('super-edit-temp-pass-display').textContent = '';
        document.getElementById('btn-issue-athlete-temp-login').textContent = u.uid ? 'GERAR CÓDIGO TEMPORÁRIO (5 MIN)' : 'LIBERAR ACESSO (5 MIN)';
        catSelect.value = u.cat; openModal('modal-super-edit'); 
    } 
};

window.saveSuperEdit = async function() { 
    if(!isSuperAdmin(loggedUser)) return;
    const oldCpf = document.getElementById('super-edit-old-cpf').value;
    const idx = db.users.findIndex(x => x.cpf === oldCpf);
    if(idx > -1) { 
        const oldU = db.users[idx];
        const newName = document.getElementById('super-edit-name').value.toUpperCase(); const newCpf = document.getElementById('super-edit-cpf').value; const newCity = document.getElementById('super-edit-city').value.toUpperCase(); const newUf = document.getElementById('super-edit-uf').value; const newCat = document.getElementById('super-edit-cat').value.toUpperCase();
        const newTel = document.getElementById('super-edit-tel').value; const newNasc = document.getElementById('super-edit-nasc').value; const newCbc = document.getElementById('super-edit-cbc') ? document.getElementById('super-edit-cbc').value : "";
        let changes = []; if (oldU.cat !== newCat) changes.push(`Categoria: ${oldU.cat} ➔ ${newCat}`);
        if (oldU.nome !== newName) changes.push(`Nome: ${oldU.nome} ➔ ${newName}`); if (oldU.city !== newCity) changes.push(`Cidade: ${oldU.city} ➔ ${newCity}`);
        if (oldU.uf !== newUf) changes.push(`UF: ${oldU.uf} ➔ ${newUf}`); if (oldU.cbc !== newCbc) changes.push(`CBC: ${oldU.cbc || '(Vazio)'} ➔ ${newCbc || '(Vazio)'}`);
        db.users[idx].nome = newName; db.users[idx].cpf = newCpf; db.users[idx].city = newCity; db.users[idx].uf = newUf;
        db.users[idx].cat = newCat; db.users[idx].tel = newTel; db.users[idx].nasc = newNasc; db.users[idx].cbc = newCbc;
        if (!await saveDB('users')) return; 
        if(changes.length > 0) { window.logAction(`Editou o atleta ${oldU.nome}. Alterações: ${changes.join(' | ')}`); } else { window.logAction(`Acessou a edição do atleta ${oldU.nome} sem realizar mudanças.`); }
        toast("ALTERADO!"); fecharModal('modal-super-edit'); filterPilots('edit-user', true);
    } 
};

function prepareAccessCode(fromEditor) {
    const account = getAuthenticatedProfileAccount(loggedUser);
    if (!account || !isSuperAdmin(loggedUser) || DB_KEY !== loginProfileRoot()) {
        return toast('ENTRE COMO SUPER ADM NA TEMPORADA ATUAL.', 'error');
    }
    const field = id => document.getElementById(id);
    const input = field(fromEditor ? 'super-edit-old-cpf' : 'adm-incomplete-cpf');
    const button = field(fromEditor ? 'btn-issue-athlete-temp-login' : 'btn-issue-incomplete-code');
    const display = field(fromEditor ? 'super-edit-temp-pass-display' : 'adm-incomplete-code');
    const help = field(fromEditor ? 'super-edit-temp-help' : 'adm-incomplete-help');
    const cpf = cleanCPF(input.value);
    const same = () => cleanCPF(input.value) === cpf && isSuperAdmin(loggedUser) &&
        getAuthenticatedProfileAccount(loggedUser) === account && DB_KEY === loginProfileRoot() &&
        (!fromEditor || cleanCPF(field('super-edit-cpf').value) === cpf);
    if (button.disabled) return;
    display.textContent = '';
    if (!/^\d{11}$/.test(cpf) || !same()) return toast('CONFIRA O CPF ORIGINAL DO ATLETA.', 'error');
    const found = db.users.filter(p => cleanCPF(p.cpf) === cpf);
    const athlete = found[0];
    if (found.length > 1 || (fromEditor && !athlete)) return toast('CONFIRA SE HÁ CADASTROS AUSENTES OU DUPLICADOS.', 'error');
    if (athlete && (athlete.uid === account.uid || isSuperAdmin(athlete) || athlete.role === 'ORGANIZER' || athlete.disabled || athlete.active === false)) {
        return toast('CÓDIGO EXCLUSIVO PARA CONTAS ATIVAS DE ATLETAS.', 'error');
    }
    const kind = !athlete ? 'new' : !athlete.uid ? 'legacy' : 'linked';
    const messages = {
        'recent-admin':'ENTRE NOVAMENTE COMO SUPER ADM E LIBERE O ACESSO EM ATÉ 5 MINUTOS.',
        'protected':'CONTA PROTEGIDA OU DESATIVADA. CONFIRA O CADASTRO COM O SUPORTE.',
        'no-account':'A CONTA VINCULADA NÃO FOI ENCONTRADA. SOLICITE A CONFERÊNCIA DO VÍNCULO.',
        'unlinked':'ATUALIZE A LISTA E ABRA A FICHA NOVAMENTE PARA LIBERAR O ACESSO.',
        'check-registration':'CONFIRA SE HÁ DUPLICIDADE OU DIVERGÊNCIA ENTRE A CONTA E O CADASTRO.'
    };
    const send = async () => {
        if (!same() || button.disabled || !maintenanceOnlineReady()) return;
        button.disabled = true;
        try {
            let available = 'v2';
            if (kind !== 'linked') {
                available = await activationReady();
                if (!same() || document.hidden) return;
                if (!available) {
                    help.textContent = 'LIBERAÇÃO TEMPORARIAMENTE INDISPONÍVEL. CONFIRA A CONEXÃO E A ATUALIZAÇÃO DAS DUAS FUNÇÕES NO FIREBASE.';
                    return toast(help.textContent, 'error');
                }
            }
            const operation = kind === 'linked' ? {cpf,format:'pin'} : {cpf,action:'approve-activation',kind,verified:true};
            const data = await accountAction(account,operation);
            if (!same() || document.hidden) return;
            const pattern = available==='v2' ? /^\d{6}$/ : /^ATIVAR-[A-Za-z0-9_-]{22}$/;
            if (typeof data?.code !== 'string' || !pattern.test(data.code)) throw new Error('Resposta inválida');
            display.style.fontSize = available === 'v2' ? '26px' : '14px';
            display.style.letterSpacing = available === 'v2' ? '0.14em' : 'normal';
            const where = kind === 'new' ? 'Criar nova conta → Código de liberação' : 'Acessar conta → Senha';
            help.textContent = 'CPF final ' + cpf.slice(-4) + ' · ' + where + '. Um uso em até 5 minutos.';
            display.textContent = data.code;
            toast('CÓDIGO GERADO. ENTREGUE SOMENTE AO ATLETA IDENTIFICADO.');
        } catch (error) {
            if (!same()) return;
            help.textContent = messages[error?.reason] || (error?.code === 'functions/permission-denied'
                ? 'ENTRE NOVAMENTE NA CONTA DO SUPER ADM.'
                : 'NÃO FOI POSSÍVEL CONFIRMAR. VERIFIQUE A CONEXÃO E O SERVIÇO DE RECUPERAÇÃO.');
            toast(help.textContent, 'error');
        } finally {
            button.disabled = false;
        }
    };
    if (kind === 'linked') return send();
    const purpose = kind === 'new' ? 'criar a conta' : 'ativar o acesso ao cadastro antigo';
    showConfirm('CONFIRMAR IDENTIDADE',
        'Você conferiu a identidade do atleta de CPF final <b>' + cpf.slice(-4) + '</b> pessoalmente ou por um contato já validado? ' +
        'O código permite ' + purpose + ' e definir uma senha. Entregue somente ao titular.',
        '<i class="fas fa-user-shield"></i>', confirmed => { if (confirmed) void send(); });
}

window.gerarCodigoCadastroIncompleto = function() { return prepareAccessCode(false); };
window.gerarSenhaTemporaria = function() { return prepareAccessCode(true); };

window.toggleFiliacaoPE = function(cpf) {
    if(!isSuperAdmin(loggedUser)) return toast("APENAS O SUPER ADMIN PODE ALTERAR", "error");
    const idx = db.users.findIndex(u => u.cpf === cpf);
    if(idx > -1) {
        const u = db.users[idx];
        const isFiliadoAtualmente = u.filiadoPE === true; const novoStatus = !isFiliadoAtualmente;
        const titulo = novoStatus ? "CONFIRMAR FILIAÇÃO PE?" : "REMOVER FILIAÇÃO PE?";
        const msg = novoStatus ? `Deseja registrar que <b>${u.nome}</b> é federado em Pernambuco, mesmo sendo do estado de ${u.uf}? Ele passará a pontuar no Ranking Oficial.` : `Deseja remover a filiação pernambucana de <b>${u.nome}</b>?`;
        const icone = `<i class="fas fa-id-card" style="color:var(--pe-blue)"></i>`;
        showConfirm(titulo, msg, icone, async confirmed => {
            if (!confirmed || !isSuperAdmin(loggedUser)) return;
            const profile = db.users.find(user => user.cpf === cpf);
            if (!profile) return toast('ATLETA NÃO ENCONTRADO.', 'error');
            profile.filiadoPE = novoStatus;
            if (!await saveDB('users')) return;
            if (novoStatus) dispararPushAtleta(cpf, 'Filiação Ativa! 🪪', 'Seu status de Filiado em PE foi aprovado. Acelera!');
            filterPilots('edit-user', true);
            toast('STATUS DE FILIAÇÃO ATUALIZADO!', 'success');
        });
    }
};

window.toggleUserId = async function(cpf, isReleased) {

    if(!isSuperAdmin(loggedUser)) {
        return toast(
            "APENAS O SUPER ADMIN PODE ALTERAR",
            "error"
        );
    }


    const idx =
        db.users.findIndex(
            u => cleanCPF(u.cpf) === cleanCPF(cpf)
        );


    if(idx === -1) {

        return toast(
            "ERRO: Atleta não encontrado.",
            "error"
        );
    }


    // ======================================================
    // NOVA LIBERAÇÃO POR ANO
    // ======================================================

    if(isReleased) {

        // A carteira fica válida SOMENTE nesta temporada.
        db.users[idx].cardReleasedYear =
            SYSTEM_YEAR;

        // Mantém compatibilidade com o sistema antigo.
        db.users[idx].idReleased = true;

    } else {

        // Remove a autorização para o ano atual.
        db.users[idx].cardReleasedYear =
            null;

        db.users[idx].idReleased = false;
    }


    if (!await saveDB('users')) return;

    window.logAction(
        `Alterou a carteirinha ${SYSTEM_YEAR} do atleta CPF: ${cpf} para ${
            isReleased
                ? 'LIBERADA'
                : 'BLOQUEADA'
        }`
    );


    if (
        isReleased &&
        typeof window.dispararPushAtleta === 'function'
    ) {

        window.dispararPushAtleta(
            cpf,
            `Carteirinha ${SYSTEM_YEAR} Liberada! 🪪`,
            `Sua carteirinha digital ${SYSTEM_YEAR} foi liberada pela organização.`
        );
    }


    filterPilots(
        'cfg-search',
        true
    );


    toast(
        isReleased
            ? `CARTEIRINHA ${SYSTEM_YEAR} LIBERADA!`
            : `CARTEIRINHA ${SYSTEM_YEAR} BLOQUEADA!`,
        isReleased
            ? "success"
            : "info"
    );
};

// ==========================================
// FUNÇÕES DE CATEGORIAS E CONFIG GERAIS
// ==========================================
window.reCalcCat = function() { 
    const gender = document.getElementById('cad-gender').value; const birthDate = document.getElementById('cad-nasc').value;
    const catInput = document.getElementById('cad-cat-age'); const overrideSel = document.getElementById('cad-cat-override'); const finalInput = document.getElementById('cad-cat-final');
    if(!gender) return;
    let allowedManual = [];
    if (gender === 'F') { allowedManual = ["FEMININO ELITE", "FEMININO MASTER"]; } else { allowedManual = ["ELITE", "OPEN", "RÍGIDA", "ESTREANTE", "E-BIKE", "PCD"]; }
    const visibleCats = db.config.categories.filter(c => { const cleanName = window.DHNDCategories.categoryLabel(c.name); return c.active === true && allowedManual.includes(cleanName); }).sort((a, b) => comparePublicCategories(a.name, b.name));
    const currentSel = overrideSel.value; overrideSel.innerHTML = '<option value="">(SEGUIR CÁLCULO DE IDADE)</option>' + visibleCats.map(c => `<option value="${c.name}">${window.DHNDCategories.categoryLabel(c.name)}</option>`).join('');
    if (visibleCats.some(c => c.name === currentSel)) { overrideSel.value = currentSel; } else { overrideSel.value = ""; }
    if(!birthDate) return;
    const birthYear = parseInt(birthDate.split('-')[0]); const age = SYSTEM_YEAR - birthYear; let cat = "AMADOR";
    if(gender === 'F') { if(age >= 30) cat = "FEMININO MASTER"; else cat = "FEMININO ELITE"; } else { if(age >= 12 && age <= 14) cat = "INFANTO-JUVENIL";
    else if(age >= 15 && age <= 16) cat = "JUVENIL";
    else if(age >= 17 && age <= 18) cat = "JUNIOR";
    else if(age >= 19 && age <= 29) cat = "SUB-30";
    else if(age >= 30 && age <= 34) cat = "MASTER A1";
    else if(age >= 35 && age <= 39) cat = "MASTER A2";
    else if(age >= 40 && age <= 44) cat = "MASTER B1";
    else if(age >= 45 && age <= 49) cat = "MASTER C1";
    else if(age >= 55 && age <= 59) cat = "MASTER C2"; else if(age >= 60) cat = "MASTER D";
    else cat = "ELITE"; } 
    const isCalculatedActive = db.config.categories.some(c => c.name.trim().toUpperCase() === cat && c.active);
    if(!isCalculatedActive) { cat = gender === 'F' ? "FEMININO ELITE" : "ELITE";
    const isFallbackActive = db.config.categories.some(c => c.name.trim().toUpperCase() === cat && c.active); if (!isFallbackActive) cat = "GERAL"; }
    catInput.value = `${cat} (${age} ANOS)`; finalInput.value = overrideSel.value || cat; 
};

window.applyCatOverride = function() { window.reCalcCat(); };

window.toggleCategory = function(catName) { 
    if(!isSuperAdmin(loggedUser)) return toast("APENAS ADMIN", "error"); 
    const idx = db.config.categories.findIndex(c => c.name === catName);
    if(idx > -1) { 
        const isActive = db.config.categories[idx].active;
        const acaoStr = isActive ? 'DESATIVAR' : 'ATIVAR';
        const titulo = `${acaoStr} CATEGORIA?`;
        const msg = `Tem certeza que deseja <b>${acaoStr}</b> a categoria <b>${catName}</b>?`;
        const icone = isActive ? '<i class="fas fa-times-circle" style="color:var(--pe-red)"></i>' : '<i class="fas fa-check-circle" style="color:var(--pe-green)"></i>';
        showConfirm(titulo, msg, icone, function(res) {
            if(res) {
                db.config.categories[idx].active = !db.config.categories[idx].active; 
                saveDB('config'); 
                window.logAction(`Alterou o status da categoria ${catName} para ${db.config.categories[idx].active ? 'ATIVO' : 'INATIVO'}`);
                renderAdmCategories(); 
                toast(`CATEGORIA ${db.config.categories[idx].active ? 'ATIVADA' : 'DESATIVADA'}!`, "success");
            }
        });
    } 
};

window.renderAdmCategories = function() {
    const list = document.getElementById('adm-cats-list');
    if (!list) return;
    
    if (!db.config.categories || db.config.categories.length === 0) {
        list.innerHTML = '<div style="padding:10px; color:#666; text-align:center;">Nenhuma categoria encontrada.</div>';
        return;
    }
    
    const sortedCats = [...db.config.categories].sort((a, b) => comparePublicCategories(a.name, b.name));
    
    list.innerHTML = sortedCats.map(c => {
        const isActive = c.active;
        const bg = isActive ? 'var(--pe-green)' : '#94a3b8';
        const icon = isActive ? 'fa-check' : 'fa-times';
        
        // 1. FILTRAR E CONTAR OS ATLETAS DESTA CATEGORIA NO BANCO DE DADOS
        const atletasCat = db.users.filter(u => u.cat === c.name).sort((a, b) => a.nome.localeCompare(b.nome));
        const qtdAtletas = atletasCat.length;
        
        // ID único para o painel expansível da categoria (remove espaços para não quebrar o HTML)
        const listId = `cat-ath-list-${c.name.replace(/[^a-zA-Z0-9]/g, '_')}`;
        
        // 2. MONTAR A LISTA DE ATLETAS (NOME E CIDADE/ESTADO)
        let atletasHtml = '';
        if (qtdAtletas === 0) {
            atletasHtml = '<div style="padding:10px; text-align:center; color:#94a3b8; font-size:10px; font-style:italic;">Nenhum atleta cadastrado nesta categoria.</div>';
        } else {
            atletasHtml = atletasCat.map((ath, idx) => {
                return `<div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid #e2e8f0; font-size:11px; color:#334155; align-items:center;">
                    <div><b style="color:#94a3b8; margin-right:5px; font-size:10px;">${idx+1}º</b> <b style="text-transform:uppercase;">${ath.nome}</b></div>
                    <div style="font-weight:900; color:var(--pe-blue); background:#e0e7ff; padding:2px 6px; border-radius:4px; font-size:9px;">${ath.city}-${ath.uf || 'PE'}</div>
                </div>`;
            }).join('');
        }
        
        // 3. RETORNAR O CARD EXPANSÍVEL (ACORDEÃO)
        return `
        <div style="border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; margin-bottom: 5px; background: white;">
            
            <!-- HEADER DO CARD (CLICÁVEL PARA EXPANDIR) -->
            <div style="display:flex; justify-content:space-between; align-items:center; background:#f8fafc; padding:10px; cursor:pointer;" onclick="document.getElementById('${listId}').style.display = document.getElementById('${listId}').style.display === 'none' ? 'block' : 'none'">
                <div style="display:flex; align-items:center; gap: 8px;">
                    <b style="font-size:12px; color:#334155;">${window.DHNDCategories.categoryLabel(c.name)}</b>
                    <span style="background:var(--pe-blue); color:white; font-size:9px; padding:2px 6px; border-radius:10px; font-weight:bold;">${qtdAtletas} <i class="fas fa-users"></i></span>
                </div>
                <div>
                    <!-- O event.stopPropagation() IMPEDE QUE O CLIQUE NO BOTÃO ABRA/FECHE A LISTA -->
                    <button class="btn-mini-adm" style="background:${bg}; margin:0; width:80px; text-align:center;" onclick="event.stopPropagation(); toggleCategory('${c.name}')">
                        <i class="fas ${icon}"></i> ${isActive ? 'ATIVA' : 'INATIVA'}
                    </button>
                </div>
            </div>
            
            <!-- LISTA OCULTA DE ATLETAS -->
            <div id="${listId}" style="display:none; padding:10px 15px; background:#fff; border-top:1px dashed #cbd5e1; width:100%; max-height:250px; overflow-y:auto;">
                <b style="font-size:10px; color:#64748b; display:block; margin-bottom:5px;">LISTA DE ATLETAS:</b>
                ${atletasHtml}
            </div>
            
        </div>`;
    }).join('');
};

window.saveGlobalConfig = function(){
    setMasterPasswordVisible(false);
    if(!isSuperAdmin(loggedUser)) return toast("APENAS ADMIN", "error"); 
    db.config.phone = document.getElementById('adm-cfg-phone').value; 
    db.config.rerunPass = document.getElementById('adm-cfg-rerun-pass').value;
    const liberarGeral =
    document
        .getElementById('adm-cfg-allow-ids')
        .checked;


// Nova regra anual
db.config.allowAllIDsYear =
    liberarGeral
        ? SYSTEM_YEAR
        : null;


// Compatibilidade com 2026
db.config.allowAllIDs =
    liberarGeral;
    db.config.pixKeyX1 = document.getElementById('adm-cfg-pix-key').value;
    db.config.pixNameX1 = document.getElementById('adm-cfg-pix-name').value;
    saveDB('config'); 
    window.logAction(`Alterou Configurações Gerais do Sistema`); 
    toast("CONFIGURAÇÕES SALVAS"); 
    updateCardLive(); 
};

// ==========================================================
// 11. GERENCIAMENTO DE EVENTOS (CRIAR/EDITAR/EXCLUIR)
// ==========================================================
function renderPointsInputs(pts, containerId = 'evt-points-grid', prefix = 'pt-', restoreDraft = true) {
    const grid = document.getElementById(containerId);
    if(!grid) return;
    const values = Array.from({length:20}, (_, i) => pts && pts[i] !== undefined ? pts[i] : '');
    grid.innerHTML = values.map((point, i) => {
        const saved = restoreDraft ? localStorage.getItem('autosave_' + prefix + i) : null;
        const val = saved !== null ? saved : point;
        return '<input type="number" min="0" step="1" id="' + prefix + i + '" value="' + val + '" class="input-field" style="text-align:center" placeholder="' + (i+1) + 'º" oninput="localStorage.setItem(\'autosave_' + prefix + i + '\', this.value)">';
    }).join('');
}
window.copiarPontosDe = function() {
    const select = document.getElementById('adm-evt-copy-source');

    if (!select || !select.value) {
        return toast(
            "SELECIONE O EVENTO DE ONDE DESEJA COPIAR A PONTUAÇÃO",
            "error"
        );
    }

    const eventoOrigem = db.events.find(
        e => String(e.id) === String(select.value)
    );

    if (!eventoOrigem) {
        return toast("EVENTO DE ORIGEM NÃO ENCONTRADO", "error");
    }

    const pontosOficiais = Array.from(
        { length: 20 },
        (_, i) => {
            if (
                eventoOrigem.points &&
                eventoOrigem.points[i] !== undefined
            ) {
                return eventoOrigem.points[i];
            }

            return "";
        }
    );

    const pontosQualify = Array.from(
        { length: 20 },
        (_, i) => {
            if (
                eventoOrigem.qPoints &&
                eventoOrigem.qPoints[i] !== undefined
            ) {
                return eventoOrigem.qPoints[i];
            }

            return "";
        }
    );

    // Atualiza os campos visuais
    renderPointsInputs(
        pontosOficiais,
        'evt-points-grid',
        'pt-',
        false
    );

    renderPointsInputs(
        pontosQualify,
        'evt-q-points-grid',
        'q-pt-',
        false
    );

    // Atualiza o autosave
    for (let i = 0; i < 20; i++) {
        localStorage.setItem(
            'autosave_pt-' + i,
            pontosOficiais[i] !== "" ? pontosOficiais[i] : ""
        );

        localStorage.setItem(
            'autosave_q-pt-' + i,
            pontosQualify[i] !== "" ? pontosQualify[i] : ""
        );
    }

    toast(
        "PONTUAÇÃO COPIADA DE " + eventoOrigem.t,
        "success"
    );
};


function renderAdmEvents() {
    const list = document.getElementById('adm-list-events');
    if (!list) return;
    const events = getSeasonEvents();
    if (!events.length) {
        list.innerHTML = '<div style="color:#666; padding:10px">Nenhum evento cadastrado para a temporada ' + SYSTEM_YEAR + '.</div>';
        return;
    }
    list.innerHTML = events.map(e => {
        const labels = window.DHNDScoring.eventSeals(e).map(code => window.DHNDScoring.eventSealLabels[code]);
        if (e.type === 'NON_OFFICIAL') labels.unshift('NÃO OFICIAL');
        return `<div class="adm-card" style="display:flex; justify-content:space-between; align-items:center;"><div><b>${e.t}</b> (${labels.join(' • ')})<br><span style="font-size:10px; color:#666">${e.d} ${e.m || ''} / ${getEventYear(e)} | ${e.city} | ${e.status}</span></div><div style="display:flex; gap:5px;"><button class="btn-mini-adm" style="background:#3b82f6" onclick="editEvent(${e.id})"><i class="fas fa-pen"></i></button><button class="btn-mini-adm" style="background:#ef4444" onclick="delEvent(${e.id})"><i class="fas fa-trash"></i></button></div></div>`;
    }).join('');
}

window.toggleQualifyInputs = function() {
    const check = document.getElementById('adm-evt-has-qualify');
    const inputs = document.getElementById('adm-qualify-inputs');
    if(check && inputs) {
        if(check.checked) {
            inputs.style.opacity = '1';
            inputs.style.pointerEvents = 'auto';
        } else {
            inputs.style.opacity = '0.5';
            inputs.style.pointerEvents = 'none';
            document.getElementById('adm-evt-q-date').value = '';
            document.getElementById('adm-evt-q-time').value = '';
        }
    }
};
function clearEventForm() { 
    document.querySelectorAll('#adm-sec-events input').forEach(i => { if(i.type !== 'checkbox') { i.value = ''; localStorage.removeItem('autosave_' + i.id); } else { i.checked = false; localStorage.removeItem('autosave_' + i.id); } });
    for (const field of eventSealFields()) {
        field.value = '';
        localStorage.removeItem('autosave_' + field.id);
    }
    const yearField = document.getElementById('adm-evt-year');
    if (yearField) yearField.value = String(SYSTEM_YEAR);
    const scoringChoice = document.getElementById('adm-evt-points-enabled');
    if (scoringChoice) scoringChoice.value = 'false';
    localStorage.removeItem('autosave_adm-evt-points-enabled');
    const galArea = document.getElementById('adm-gallery-preview-area');
    if(galArea) galArea.innerHTML = ''; 
    const btnSave = document.getElementById('btn-save-event');
    if(btnSave) btnSave.innerText = "SALVAR EVENTO";
    for(let i=0; i<20; i++) { localStorage.removeItem('autosave_pt-'+i); localStorage.removeItem('autosave_q-pt-'+i); } 
    renderPointsInputs(BLANK_POINTS, 'evt-points-grid', 'pt-'); renderPointsInputs(BLANK_POINTS, 'evt-q-points-grid', 'q-pt-');
    if (typeof window.toggleQualifyInputs === 'function') window.toggleQualifyInputs(); 
    if (typeof toggleEventType === 'function') toggleEventType();
}

window.abrirModalPoster = function(imgSrc) { document.getElementById('img-poster-view').src = imgSrc; openModal('modal-poster'); };
function renderAdmGalleryPreviews(evt) { const area = document.getElementById('adm-gallery-preview-area'); if(!area) return; area.innerHTML = '';
if(!evt.gallery || evt.gallery.length === 0) { area.innerHTML = '<span style="font-size:10px; color:#999; grid-column:span 4; text-align:center">Sem fotos adicionais.</span>'; return; } evt.gallery.forEach((img, idx) => { area.innerHTML += `<div class="adm-gallery-edit-item"><img src="${img}" onclick="abrirModalPoster('${img}')"><button class="adm-gallery-del-btn" onclick="deleteGalleryImage(${evt.id}, ${idx})"><i class="fas fa-trash"></i></button></div>`; });
}
window.deleteGalleryImage = function(evtId, imgIndex) { if(!isSuperAdmin(loggedUser)) return; showConfirm("EXCLUIR FOTO?", "Tem certeza que deseja excluir esta foto da galeria?", '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', function(res) { if(res) { const evtIndex = db.events.findIndex(e => e.id == evtId); if(evtIndex > -1) { db.events[evtIndex].gallery.splice(imgIndex, 1); saveDB('events'); renderAdmGalleryPreviews(db.events[evtIndex]); } } }); }

// O arquivo selecionado permanece no formulário em caso de falha. Reaproveite apenas
// o envio concluído desse mesmo arquivo, na mesma conta, etapa e posição.
const eventPhotoUploads = new WeakMap();
async function uploadEventPhotos(event, cover, gallery) {
    if (!cover && !gallery.length) return;
    const account = getAuthenticatedProfileAccount(loggedUser);
    const checkSession = () => {
        if (!account || !isSuperAdmin(loggedUser) || getAuthenticatedProfileAccount(loggedUser) !== account) {
            throw Object.assign(new Error('Sessão administrativa inválida'), {code:'storage/unauthenticated'});
        }
    };
    checkSession();
    if (!/^[0-9]{1,20}$/.test(String(event.id))) throw new Error('Identificador de etapa inválido');
    await awaitWithTimeout(account.getIdToken(true), 15000, 'storage/timeout', 'Sessão sem confirmação');
    const send = async (file, kind) => {
        checkSession();
        const previous = eventPhotoUploads.get(file);
        const key = [account.uid, event.id, kind].join('/');
        if (previous?.key === key) return previous.url;
        const data = await awaitWithTimeout(new Promise(resolve => compressImage(file, 800, resolve)),
            15000, 'media/timeout', 'A preparação da foto demorou a responder');
        const prefix = 'data:image/jpeg;base64,';
        if (!data?.startsWith(prefix) || data.length <= prefix.length) {
            throw Object.assign(new Error('Formato de foto inválido'), {code:'media/invalid'});
        }
        const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
        if ((data.length - prefix.length) * 3 / 4 - padding > 5 * 1024 * 1024) {
            throw Object.assign(new Error('Foto maior que 5 MB'), {code:'media/too-large'});
        }
        checkSession();
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        const url = await uploadImageToStorage(data, `eventos/${event.id}/${kind}_${id}.jpg`);
        if (!url) throw Object.assign(new Error('Link da foto indisponível'), {code:'storage/missing-url'});
        eventPhotoUploads.set(file, {key, url});
        return url;
    };
    // Uma imagem por vez evita decodificar toda a galeria na memória do celular.
    if (cover) event.img = await send(cover, 'capa');
    for (const file of gallery) event.gallery.push(await send(file, 'galeria'));
    checkSession();
}

window.addEvent = function() {
    if(!isSuperAdmin(loggedUser)) return toast("Apenas Super Admin pode criar/editar eventos", "error");
    const btn = document.getElementById('btn-save-event'); if(btn.disabled) return;
    const draftId = document.getElementById('adm-evt-id-edit').value;
    const isEdit = !!draftId && db.events.some(event => String(event.id) === String(draftId));
    const originalText = isEdit ? "ATUALIZAR EVENTO" : "SALVAR EVENTO";
    btn.innerText = isEdit ? "ATUALIZANDO..." : "SALVANDO...";
    const getVal = (id) => document.getElementById(id) ? document.getElementById(id).value : "";
    const t = getVal('adm-evt-t').toUpperCase(); 
    const d = getVal('adm-evt-d'); 
    if(!t || !d) { btn.innerText = originalText;
    return toast("NOME E DATA OBRIGATÓRIOS", "error"); } 
    
    const year = Number(getVal('adm-evt-year') || SYSTEM_YEAR);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        btn.innerText = originalText;
        return toast('INFORME O ANO DA ETAPA COM QUATRO DÍGITOS.', 'error');
    }
    let mapsUrl;
    try { mapsUrl = normalizeEventMapsUrl(getVal('adm-evt-maps')); }
    catch (error) { btn.innerText = originalText; return toast(error.message, 'error'); }
    const evtType = getVal('adm-evt-type') || 'PE';
    const seals = window.DHNDScoring.eventSeals({
        type: evtType,
        seals: eventSealFields().filter(field => !field.disabled).map(field => field.value)
    });
    let extraVals = {};
    let newPoints = [], newQPoints = [];
    let hasQualify = false;
    let geralVal = "";
    if (evtType === 'NON_OFFICIAL') {
        extraVals = Object.fromEntries(nonOfficialFeeFields.map(([name, id]) => [name, getVal(id)]));
        for (const slot of [1, 2]) {
            const name = getVal('adm-evt-n-extra' + slot).trim().toUpperCase();
            if (!name) continue;
            const base = registrationCategoryName(name);
            const key = Object.hasOwn(extraVals, base) ? base : name;
            if (!extraVals[key]) extraVals[key] = getVal('adm-evt-v-extra' + slot);
        }
        Object.keys(extraVals).forEach(k => { if(!extraVals[k]) delete extraVals[k]; });
    } else {
        geralVal = getVal('adm-evt-v');
        extraVals = {
            'ESTREANTE (EXTRA)': getVal('adm-evt-v-estreante'),
            'RÍGIDA (EXTRA)': getVal('adm-evt-v-rigida'),
            'ENDURO': getVal('adm-evt-v-enduro'),
            'OPEN (EXTRA)': getVal('adm-evt-v-open'),
            'E-BIKE (EXTRA)': getVal('adm-evt-v-ebike'),
            'PCD (EXTRA)': getVal('adm-evt-v-pcd')
        };
    }
    const pointsEnabled = evtType !== 'NON_OFFICIAL' || getVal('adm-evt-points-enabled') === 'true';
    hasQualify = document.getElementById('adm-evt-has-qualify').checked;
    for(let i=0; i<20; i++) {
        const race = getVal('pt-' + i), qualify = getVal('q-pt-' + i);
        newPoints.push(race !== '' ? Number(race) : '');
        newQPoints.push(qualify !== '' ? Number(qualify) : '');
    }
    if ([...newPoints, ...newQPoints].some(point => point !== '' && (!Number.isInteger(point) || point < 0))) {
        btn.innerText = originalText;
        return toast('USE PONTOS INTEIROS, COM ZERO OU MAIS.', 'error');
    }
    if (evtType === 'NON_OFFICIAL' && pointsEnabled && !window.DHNDScoring.hasConfiguredPoints({points:newPoints, qPoints:newQPoints, hasQualify})) {
        btn.innerText = originalText;
        return toast('COPIE UMA TABELA OU INFORME A PONTUAÇÃO DESTE EVENTO.', 'error');
    }

    const evtObj = { 
        id: getVal('adm-evt-id-edit') ? parseInt(getVal('adm-evt-id-edit'), 10) : Date.now(), 
        t: t, d: d, m: getVal('adm-evt-month'), year: year, type: evtType, city: getVal('adm-evt-c').toUpperCase(), 
        seals,
        val: geralVal, pix: getVal('adm-evt-pix'), status: getVal('adm-evt-status') || 'OPEN', 
        points: newPoints, qPoints: newQPoints, pointsEnabled: pointsEnabled, closeDate: getVal('adm-evt-close-date'), 
        startListDate: getVal('adm-evt-startlist-date'), open: true, img: null, gallery: [], 
        wpp: document.getElementById('adm-evt-wpp').value, mapsUrl: mapsUrl,
        hasQualify: hasQualify, qDate: hasQualify ? document.getElementById('adm-evt-q-date').value : null, 
        qTime: hasQualify ? document.getElementById('adm-evt-q-time').value : null, 
        extraVals: extraVals 
    };
    if (!getEventoEndDate(evtObj)) {
        btn.innerText = originalText;
        return toast('CONFIRA O ANO, O MÊS E OS DIAS DA ETAPA.', 'error');
    }
   if (getVal('adm-evt-id-edit')) {

    const oldIdx =
        db.events.findIndex(
            e => e.id == evtObj.id
        );

    if (oldIdx > -1) {

        if (db.events[oldIdx].img) {
            evtObj.img =
                db.events[oldIdx].img;
        }

        if (db.events[oldIdx].gallery) {
            evtObj.gallery =
                db.events[oldIdx].gallery.slice();
        }

        // Mantém a publicação da ordem ao editar o evento
        if (
            typeof db.events[oldIdx].startListPublished === 'boolean'
        ) {
            evtObj.startListPublished =
                db.events[oldIdx].startListPublished;
        }

        if (
            db.events[oldIdx].startListPublishedAt
        ) {
            evtObj.startListPublishedAt =
                db.events[oldIdx].startListPublishedAt;
        }
    }

} else {

    // Evento novo começa com a ordem bloqueada
    evtObj.startListPublished = false;
    evtObj.startListPublishedAt = null;
} 
    
    if (typeof offlineDraftMode==='function' && offlineDraftMode()) {
        const cover=document.getElementById('adm-evt-img')?.files?.length;
        const gallery=document.getElementById('adm-evt-gallery')?.files?.length;
        if(cover || gallery) {btn.innerText=originalText;return toast('AS FOTOS PRECISAM DE INTERNET. OS CAMPOS FORAM MANTIDOS.', 'error');}
        const nextEvents=db.events.slice(), idx=nextEvents.findIndex(e=>String(e.id)===String(evtObj.id));
        if(idx>=0) nextEvents[idx]={...nextEvents[idx],...evtObj}; else nextEvents.push(evtObj);
        if(!queueScoringDraft('events',nextEvents)){btn.innerText=originalText;return;}
        toast('EVENTO GUARDADO NESTE APARELHO. AGUARDANDO SINCRONIZAÇÃO.');
        btn.disabled=false;btn.innerText='SALVAR EVENTO';renderAdmEvents();clearEventForm();renderContent('calendar');return;
    }
    if (!database || !auth || !auth.currentUser || !navigator.onLine) {
        btn.innerText = originalText;
        return toast('ENTRE ONLINE PARA SALVAR. OS CAMPOS E A FOTO SELECIONADA FORAM MANTIDOS.', 'error');
    }
    if (persistScoringModule.pendingWrites && persistScoringModule.pendingWrites.has(DB_KEY + '/events')) {
        btn.innerText = originalText;
        return toast('A GRAVAÇÃO ANTERIOR AINDA AGUARDA CONFIRMAÇÃO. NENHUMA NOVA CÓPIA DO EVENTO FOI ENVIADA.', 'error');
    }
    // Reuse this ID after an uncertain acknowledgement instead of creating another event.
    document.getElementById('adm-evt-id-edit').value = String(evtObj.id);
    try { localStorage.setItem('autosave_adm-evt-id-edit', String(evtObj.id)); } catch (_) {}
    if (evtObj.startListPublished === undefined) {
        evtObj.startListPublished = false;
        evtObj.startListPublishedAt = null;
    }
    btn.disabled = true;
    const fileInput = document.getElementById('adm-evt-img');
    const galleryInput = document.getElementById('adm-evt-gallery'); 
    const cover = fileInput && fileInput.files && fileInput.files[0];
    const gallery = galleryInput && galleryInput.files ? Array.from(galleryInput.files) : [];
    let etapa = cover || gallery.length ? 'midia' : 'conexao';
    btn.innerText = etapa === 'midia' ? 'ENVIANDO FOTOS...' : 'CONECTANDO...';
    return uploadEventPhotos(evtObj, cover, gallery).then(async () => {
        etapa = 'gravacao';
        btn.innerText = 'AGUARDANDO CONFIRMAÇÃO...';
        const nextEvents = db.events.slice();
        const idx = nextEvents.findIndex(e => e.id == evtObj.id);
        if (idx > -1) nextEvents[idx] = evtObj;
        else nextEvents.push(evtObj);
        const persisted = await persistScoringModule('events', nextEvents);
        db.events = nextEvents;
        if(!persisted?.queued) {try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (_) {}}
        if (!persisted?.queued && !isEdit && evtObj.status === 'OPEN') {
            dispararPushGeral('Nova Etapa no Ar! 🏁🏆', 'As inscrições para a etapa "' + evtObj.t + '" estão abertas. Garanta sua vaga!');
        }
        toast(persisted?.queued ? 'EVENTO GUARDADO NO APARELHO. AGUARDANDO CONFIRMAÇÃO.' : isEdit ? 'EVENTO ATUALIZADO!' : 'EVENTO SALVO!');
        btn.disabled = false;
        btn.innerText = 'SALVAR EVENTO';
        renderAdmEvents(); clearEventForm(); renderContent('calendar');
    }).catch(error => {
        console.warn('[EVENT] Falha ao gravar:', error.code || 'erro');
        const denied = /permission[\s_-]*denied|unauthorized|unauthenticated/i.test(String(error.code || '') + ' ' + String(error.message || ''));
        let message;
        if (etapa === 'midia') {
            if (error.code === 'media/invalid') message = 'FOTO INVÁLIDA. ESCOLHA UMA IMAGEM JPG, PNG OU WEBP. OS CAMPOS FORAM MANTIDOS.';
            else if (error.code === 'media/too-large') message = 'A FOTO PREPARADA PASSOU DE 5 MB. ESCOLHA UMA IMAGEM MENOR.';
            else message = error.code === 'storage/timeout'
                ? 'NÃO FOI POSSÍVEL CONFIRMAR O ENVIO DA FOTO A TEMPO. OS CAMPOS E A FOTO SELECIONADA FORAM MANTIDOS.'
                : denied
                    ? 'O SERVIDOR NÃO AUTORIZOU O ENVIO DA FOTO. OS CAMPOS E A FOTO SELECIONADA FORAM MANTIDOS.'
                    : 'NÃO FOI POSSÍVEL PREPARAR OU ENVIAR A FOTO. OS CAMPOS E A FOTO SELECIONADA FORAM MANTIDOS.';
        } else if (error.code === 'save/timeout' || error.code === 'save/pending') {
            message = 'A GRAVAÇÃO AINDA NÃO FOI CONFIRMADA E PODE CONCLUIR DEPOIS. CONFIRA A LISTA; A NOVA TENTATIVA USARÁ O MESMO EVENTO.';
        } else if (error.code === 'save/connection-timeout' || error.code === 'save/not-connected') {
            message = 'SEM CONEXÃO CONFIRMADA COM O FIREBASE. NENHUM NOVO ENVIO FOI INICIADO; OS CAMPOS FORAM MANTIDOS.';
        } else {
            message = denied ? 'A GRAVAÇÃO DE EVENTOS ESTÁ BLOQUEADA NO SERVIDOR.' : 'NÃO FOI POSSÍVEL SALVAR O EVENTO. OS CAMPOS FORAM MANTIDOS.';
        }
        toast(message, 'error');
        btn.disabled = false;
        btn.innerText = originalText;
    });

};
window.editEvent = function(id) { 
    const e = db.events.find(ev => ev.id == id);
    if(e) { 
        const setAndSave = (elId, val) => { const el = document.getElementById(elId);
        if(el) { el.value = val; localStorage.setItem('autosave_' + elId, val); } };
        setAndSave('adm-evt-year', getEventYear(e));
        setAndSave('adm-evt-id-edit', e.id); setAndSave('adm-evt-t', e.t); setAndSave('adm-evt-d', e.d); setAndSave('adm-evt-c', e.city);
        setAndSave('adm-evt-v', e.val || ''); setAndSave('adm-evt-pix', e.pix || ''); setAndSave('adm-evt-status', e.status || 'OPEN'); setAndSave('adm-evt-close-date', e.closeDate || ''); setAndSave('adm-evt-startlist-date', e.startListDate || '');
        setAndSave('adm-evt-wpp', e.wpp || ''); 
        setAndSave('adm-evt-maps', e.mapsUrl || '');
        if (e.m) setAndSave('adm-evt-month', e.m);
        const type = e.type || 'PE';
        setAndSave('adm-evt-type', type);
        const additionalSeals = window.DHNDScoring.eventSeals(e).filter(seal => seal !== type);
        eventSealFields().forEach((field, index) => setAndSave(field.id, additionalSeals[index] || ''));
        const enduroFee = configuredExtraPrice(e, 'ENDURO');
        if (type !== 'NON_OFFICIAL') setAndSave('adm-evt-v-enduro-non', '');
        setAndSave('adm-evt-v-enduro', type !== 'NON_OFFICIAL' ? enduroFee : '');
        if (e.type === 'NON_OFFICIAL') {
            for (const [name, field] of nonOfficialFeeFields) setAndSave(field, configuredExtraPrice(e, name));
            const defaultKeys = new Set(nonOfficialFeeFields.map(([name]) => name));
            const customKeys = Object.keys(e.extraVals || {})
                .filter(k => !defaultKeys.has(registrationCategoryName(k))).sort(comparePublicCategories);
            if (customKeys.length > 0) { setAndSave('adm-evt-n-extra1', customKeys[0]); setAndSave('adm-evt-v-extra1', e.extraVals[customKeys[0]]); }
            else { setAndSave('adm-evt-n-extra1', ''); setAndSave('adm-evt-v-extra1', ''); }
            if (customKeys.length > 1) { setAndSave('adm-evt-n-extra2', customKeys[1]); setAndSave('adm-evt-v-extra2', e.extraVals[customKeys[1]]); }
            else { setAndSave('adm-evt-n-extra2', ''); setAndSave('adm-evt-v-extra2', ''); }
        } else {
            if(e.extraVals) { setAndSave('adm-evt-v-estreante', e.extraVals['ESTREANTE (EXTRA)'] || '');
            setAndSave('adm-evt-v-open', e.extraVals['OPEN (EXTRA)'] || ''); setAndSave('adm-evt-v-rigida', e.extraVals['RÍGIDA (EXTRA)'] || ''); setAndSave('adm-evt-v-ebike', e.extraVals['E-BIKE (EXTRA)'] || ''); setAndSave('adm-evt-v-pcd', e.extraVals['PCD (EXTRA)'] || '');
            } else { setAndSave('adm-evt-v-estreante', ''); setAndSave('adm-evt-v-open', ''); setAndSave('adm-evt-v-rigida', ''); setAndSave('adm-evt-v-ebike', ''); setAndSave('adm-evt-v-pcd', ''); }
        }
        setAndSave('adm-evt-points-enabled', String(window.DHNDScoring.isScoringEvent(e)));
        const checkQ = document.getElementById('adm-evt-has-qualify');
        checkQ.checked = !!e.hasQualify;
        localStorage.setItem('autosave_adm-evt-has-qualify', checkQ.checked);
        setAndSave('adm-evt-q-date', e.qDate || '');
        setAndSave('adm-evt-q-time', e.qTime || '');
        for(let i=0; i<20; i++) {
            localStorage.setItem('autosave_pt-'+i, e.points && e.points[i] !== undefined ? e.points[i] : '');
            localStorage.setItem('autosave_q-pt-'+i, e.qPoints && e.qPoints[i] !== undefined ? e.qPoints[i] : '');
        }
        renderPointsInputs(e.points || BLANK_POINTS, 'evt-points-grid', 'pt-', false);
        renderPointsInputs(e.qPoints || BLANK_POINTS, 'evt-q-points-grid', 'q-pt-', false);
        toggleQualifyInputs();

        toggleEventType();
        renderAdmGalleryPreviews(e); 
        document.getElementById('btn-save-event').innerText = "ATUALIZAR EVENTO"; 
    } 
};

window.delEvent = function(id) {
    if(!isSuperAdmin(loggedUser)) return toast('Sem permissão', 'error');
    showConfirm('EXCLUIR EVENTO?', 'Tem certeza que deseja excluir este evento e todos os seus dados?', '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', async function(res) {
        if(!res) return;
        const nextEvents = db.events.filter(event => String(event.id) !== String(id));
        try {
            await persistScoringModule('events', nextEvents);
            db.events = nextEvents;
            window.logAction('Excluiu o evento ID: ' + id);
            renderAdmEvents(); renderContent('calendar');
            toast('EVENTO EXCLUÍDO');
        } catch (error) {
            const uncertain = error.code === 'save/timeout' || error.code === 'save/pending';
            toast(uncertain ? 'A EXCLUSÃO AINDA NÃO FOI CONFIRMADA E PODE CONCLUIR DEPOIS. CONFIRA A LISTA ANTES DE TENTAR NOVAMENTE.' : 'NÃO FOI POSSÍVEL EXCLUIR O EVENTO NO SERVIDOR.', 'error');
        }
    });
};

// ==========================================================
// 12. ORGANIZAÇÃO, MEMBROS DA EQUIPE E EXPORTAÇÕES
// ==========================================================
window.demoteOrg = function(cpf) {
    if (!isSuperAdmin(loggedUser)) return toast('APENAS SUPER ADM PODE REMOVER.', 'error');
    const organizerForCpf = () => {
        const matches = db.users.filter(user => cleanCPF(user.cpf) === cleanCPF(cpf));
        return matches.length === 1 ? matches[0] : null;
    };
    const organizer = organizerForCpf();
    if (!organizer) return toast('ATLETA NÃO ENCONTRADO.', 'error');
    if (isSuperAdmin(organizer)) return toast('O ADMINISTRADOR GERAL NÃO PODE SER REMOVIDO DA EQUIPE.', 'error');
    if (organizer.role !== 'ORGANIZER') return toast('ESTA AÇÃO É EXCLUSIVA PARA ORGANIZADORES.', 'error');
    const name = escapeRegistrationOption(organizer.nome || 'este organizador');
    showConfirm('REMOVER DA EQUIPE?', `Tem certeza que deseja remover <b>${name}</b> do painel de organização? Ele(a) perderá os acessos administrativos.`, '<i class="fas fa-user-times" style="color:var(--pe-red)"></i>', async confirmed => {
        if (!confirmed || !isSuperAdmin(loggedUser)) return;
        const profile = organizerForCpf();
        if (!profile || profile.role !== 'ORGANIZER' || isSuperAdmin(profile)) return toast('O ACESSO DO ORGANIZADOR MUDOU. CONFIRA A LISTA.', 'error');
        profile.role = 'USER';
        if (!await saveDB('users')) return;
        window.logAction('Removeu o acesso de organizador de ' + name);
        renderOrgList();
        toast('REMOVIDO DA ORGANIZAÇÃO');
    });
};

window.renderOrgList = function() { 
    const list = document.getElementById('adm-list-orgs'); const perms = document.getElementById('org-perms-area'); if(!list) return;
    list.style.display='block'; perms.style.display='none'; document.getElementById('icon-org-toggle').classList.remove('fa-chevron-up'); document.getElementById('icon-org-toggle').classList.add('fa-chevron-down');
    const orgs = db.users.filter(u => u.role === 'ORGANIZER' || u.role === 'ADMIN');
    
    list.innerHTML = orgs.map(o => { 
        const pName = getPilotName(o.cpf, o.nome); const pCityUF = getPilotCityUF(o.cpf, o.city); 
        let evtsHtml = ''; 
        if (isSuperAdmin(o) || o.role === 'ADMIN') { evtsHtml = `<span style="background:var(--pe-blue); color:white; padding:3px 6px; border-radius:4px; font-weight:bold; display:inline-block; font-size:10px;">TODOS OS EVENTOS</span>`; } 
        else if (o.allowedEvts && o.allowedEvts.length > 0) { const eventNames = o.allowedEvts.map(evtId => { const evt = db.events.find(e => String(e.id) === String(evtId)); return evt ? evt.t : 'Evento Removido'; }); evtsHtml = eventNames.map(name => `<span style="background:#e0f2fe; color:#0369a1; border:1px solid #bae6fd; padding:3px 6px; border-radius:4px; margin-right:4px; font-weight:bold; display:inline-block; font-size: 10px;">${name}</span>`).join(''); } 
        else { evtsHtml = `<span style="background:#fee2e2; color:#b91c1c; padding:3px 6px; border-radius:4px; font-weight:bold; display:inline-block; font-size: 10px; border:1px solid #fca5a5;">NENHUM EVENTO</span>`; } 
        
        let roleBadge = o.role === 'ADMIN' ? `<span style="background:#1e293b; color:white; padding:3px 6px; border-radius:4px; font-size:10px; font-weight:bold;"><i class="fas fa-user-shield"></i> ADMIN</span>` : `<span style="background:#f1f5f9; color:#475569; padding:3px 6px; border-radius:4px; font-size:10px; font-weight:bold; border:1px solid #cbd5e1;"><i class="fas fa-user-tie"></i> ORGANIZADOR</span>`;
        
        return `<div class="adm-card" style="display:flex; flex-direction:column; gap:8px; border: 2px solid #cbd5e1; padding: 12px; border-radius: 8px; margin-bottom: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); background: #ffffff;">
            <div style="display:flex; justify-content:space-between; align-items:start;">
                <div style="flex:1;">
                    <div style="font-weight:900; font-size:14px; color:var(--pe-blue); text-transform:uppercase;">${pName} <span class="badge-city" style="vertical-align:middle;">${pCityUF}</span></div>
                    <div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:4px; align-items:center;">
                        ${roleBadge}
                        ${evtsHtml}
                    </div>
                </div>
                <div style="text-align:right;">
                    <b style="font-family:monospace; font-size:14px; background:#f1f5f9; padding:4px 6px; border-radius:6px; border:1px solid #e2e8f0; color:#1e293b;">${o.cpf}</b>
                </div>
            </div>
            <div style="display:flex; gap:5px; border-top:1px dashed #e2e8f0; padding-top:10px; margin-top:4px;">
                <button class="btn-mini-adm" style="background:#d50000; color:white; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="demoteOrg('${o.cpf}')"><i class="fas fa-user-times"></i> REMOVER DA EQUIPE</button>
            </div>
        </div>`; 
    }).join('');
};

window.toggleOrgList = function() { const list = document.getElementById('adm-list-orgs'); const icon = document.getElementById('icon-org-toggle'); if(list.style.display === 'none') { list.style.display='block'; icon.classList.remove('fa-chevron-down'); icon.classList.add('fa-chevron-up'); } else { list.style.display='none'; icon.classList.remove('fa-chevron-up'); icon.classList.add('fa-chevron-down'); } };
window.promoteToOrganizer = async function() { if(!isSuperAdmin(loggedUser)) return toast("Apenas Super Admin pode promover", "error"); const cpf = document.getElementById('adm-org-selected-cpf').value; const idx = db.users.findIndex(u => u.cpf === cpf); if(idx > -1) { const checkboxes = document.querySelectorAll('.org-evt-cb:checked'); const allowed = Array.from(checkboxes).map(c => c.value); db.users[idx].role = 'ORGANIZER';
db.users[idx].allowedEvts = allowed; if (!await saveDB('users')) return; window.logAction(`Promoveu a Organizador o atleta CPF: ${cpf}`); toast("PROMOVIDO E PERMISSÕES SALVAS!"); renderOrgList(); document.getElementById('adm-org-search').value=''; document.getElementById('org-perms-area').style.display='none'; } };
window.selectOrgPilot = function(cpf, name) { document.getElementById('adm-org-selected-cpf').value = cpf; document.getElementById('adm-org-search').value = name; document.getElementById('adm-org-list-search').style.display = 'none'; document.getElementById('org-perms-area').style.display = 'block'; };
window.compartilListaInscritos = function() {
    const evtId = document.getElementById('fin-evt-select').value;
    if (!evtId || evtId === 'ALL') return toast("SELECIONE UM EVENTO ESPECÍFICO NA LISTA PRIMEIRO!", "error");
    const evt = db.events.find(e => String(e.id) === String(evtId)); if (!evt) return;
    let inscritos = []; let contagemPorCategoria = {};
    let totalInscritos = 0; let totalArrecadado = 0;
    db.users.forEach(u => {
        if (u.inscricoes) {
            u.inscricoes.forEach(i => {
                if (String(i.id) === String(evtId)) {
                    let cat = window.normalizeCatName(i.extraCat || u.cat);
                    let valStr = evt.val || "0"; 
                    if (evt.type === 'NON_OFFICIAL') {
                         let cleanCat = cat.replace(" (EXTRA)", "");
                         valStr = configuredExtraPrice(evt, cat) || valStr;
                         cat = cleanCat; 
                    } else {
                         if (i.extraCat && evt.extraVals && evt.extraVals[cat] && evt.extraVals[cat].trim() !== "") valStr = evt.extraVals[cat];
                    }
                    let val = parseFloat(valStr.replace(',', '.')) || 0;
                    if (i.status === 'CONFIRMADO') { totalArrecadado += val; }
                    inscritos.push({ nome: u.nome, city: u.city, uf: u.uf || 'PE', cat: cat, status: i.status, placa: getPlacaAtletaEvento(u, i.id, i) });
                    if (!contagemPorCategoria[cat]) contagemPorCategoria[cat] = 0; contagemPorCategoria[cat]++; totalInscritos++;
                }
            });
        }
    });
    if (totalInscritos === 0) return toast("NENHUM ATLETA INSCRITO NESTE EVENTO", "error");
    let printWin = window.open('', '_blank');
    let html = `<html><head><title>Lista de Inscritos - ${evt.t}</title><style>body { font-family: Arial, sans-serif; margin: 0; padding: 20px; color: #333; } h1 { text-align: center; color: #0038a8; margin-bottom: 5px; text-transform: uppercase; font-size: 22px; } h2 { text-align: center; color: #666; margin-top: 0; margin-bottom: 20px; font-size: 14px; text-transform: uppercase; } .resumo-box { border: 2px solid #0038a8; padding: 15px; border-radius: 8px; margin-bottom: 20px; background: #f8fafc; } .resumo-title { font-weight: bold; color: #0038a8; font-size: 16px; margin-bottom: 10px; border-bottom: 1px solid #ccc; padding-bottom: 5px; } table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 20px; } th, td { border: 1px solid #ddd; padding: 8px 10px; text-align: left; font-size: 12px; text-transform: uppercase; } th { background-color: #f0f0f0; color: #333; font-weight: bold; } .status-CONFIRMADO { color: #15803d; font-weight: bold; } .status-ISENTO { color: #0284c7; font-weight: bold; } .status-PENDENTE { color: #d65a00; font-weight: bold; } .pos { width: 30px; text-align: center; font-weight: bold; color: #666; } .cat-title { background: #0038a8; color: white; padding: 8px; font-weight: bold; font-size: 14px; border-radius: 4px 4px 0 0; margin-bottom: 0; margin-top: 20px; } .footer { text-align: center; margin-top: 30px; font-size: 10px; color: #999; } @media print { @page { margin: 1cm; size: A4 portrait; } button { display: none !important; } body { padding: 0; } .cat-title { background-color: #0038a8 !important; color: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .resumo-box { background-color: #f8fafc !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; } }</style></head><body><div style="text-align:center; margin-bottom: 20px; display: flex; justify-content: center; gap: 15px;"><button onclick="window.print()" style="padding:12px 24px; font-size:14px; font-weight:bold; background:#009b3a; color:white; border:none; border-radius:6px; cursor:pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">🖨️ SALVAR COMO PDF / IMPRIMIR</button><button onclick="window.close()" style="padding:12px 24px; font-size:14px; font-weight:bold; background:#d50000; color:white; border:none; border-radius:6px; cursor:pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">❌ FECHAR</button></div><h1>${evt.t}</h1><h2>RELAÇÃO OFICIAL DE INSCRITOS</h2><div class="resumo-box"><div class="resumo-title">RESUMO DO EVENTO</div><p style="margin: 5px 0;"><b>TOTAL GERAL DE INSCRITOS:</b> ${totalInscritos} atleta(s)</p><p style="margin: 5px 0;"><b>VALOR ARRECADADO (APENAS PAGOS):</b> R$ ${totalArrecadado.toFixed(2).replace('.', ',')}</p><div style="margin-top: 15px; border-top: 1px dashed #ccc; padding-top: 10px;"><b style="font-size: 12px; color: #666; display: block; margin-bottom: 8px;">INSCRITOS POR CATEGORIA:</b><div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px;">`;
    let catKeys = Object.keys(contagemPorCategoria).sort(comparePublicCategories);
    catKeys.forEach(cat => { html += `<div style="font-size: 11px; background: white; padding: 5px 8px; border: 1px solid #ddd; border-radius: 4px;"><b>${cat}:</b> ${contagemPorCategoria[cat]}</div>`; });
    html += `</div></div></div>`; 
    catKeys.forEach(cat => {
        let atletasCat = inscritos.filter(a => a.cat === cat).sort((a,b) => a.nome.localeCompare(b.nome));
        html += `<div class="cat-title">${cat} <span style="float: right; font-size: 11px; margin-top: 2px;">(${atletasCat.length} atletas)</span></div><table><thead><tr><th class="pos">#</th><th style="width:65px">PLACA</th><th>NOME DO ATLETA</th><th>CIDADE/UF</th><th style="width: 100px;">STATUS</th></tr></thead><tbody>`;
        atletasCat.forEach((a, idx) => { html += `<tr><td class="pos">${idx + 1}</td><td style="font-weight:900;">${a.placa || "—"}</td><td style="font-weight:bold;">${a.nome}</td><td>${a.city}-${a.uf}</td><td class="status-${a.status}">${a.status}</td></tr>`; });
        html += `</tbody></table>`;
    });
    html += `<div class="footer">Documento gerado oficialmente pelo Sistema FPC/PE em ${new Date().toLocaleString('pt-BR')}</div></body></html>`;
    printWin.document.write(html); printWin.document.close(); setTimeout(() => { printWin.focus(); }, 250);
};

window.abrirModalExportCBC = function() {
    const sel = document.getElementById('export-cbc-evt'); let html = '<option value="">SELECIONE O EVENTO...</option>';
    getSeasonEvents().forEach(e => { html += `<option value="${e.id}">${e.t}</option>`; }); sel.innerHTML = html; openModal('modal-export-cbc');
};
window.gerarExcelCBC = function() {
    const evtId = document.getElementById('export-cbc-evt').value;
    if(!evtId) return toast("Selecione um evento!", "error");
    const evt = db.events.find(e => String(e.id) === String(evtId));
    if(!evt) return toast("Evento não encontrado", "error");

    const btnClicado = document.activeElement;
    const textoOriginal = btnClicado ? btnClicado.innerHTML : ""; 
    if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.disabled = true;
    btnClicado.innerHTML = '<i class="fas fa-spinner fa-spin"></i> GERANDO...'; } 
    toast("PROCESSANDO PLANILHA...", "info");
    setTimeout(async () => {
        try {
            if (typeof XLSX === 'undefined') await loadAppFeature('XLSX');
            let temposEvt = db.tempos.filter(t => String(t.evtId) === String(evtId));
            let pilotResults = {};
            temposEvt.forEach(t => {
                let key = t.cpf + '_' + t.cat;
                if(!pilotResults[key]) {
                    let u = db.users.find(x => x.cpf === t.cpf) || {};
                    pilotResults[key] = { cpf: t.cpf, nome: t.name, cbc: u.cbc || "", equipe: u.team || "", cidade: t.city, estado: u.uf || "PE", cat: t.cat, qualify: "", final: "", num: getPlacaAtletaEvento(u, evtId) };
                }
                if(t.runType === 'qualify') pilotResults[key].qualify = t.val;
                if(t.runType === '1st' || !t.runType) pilotResults[key].final = t.val;
            });

            let listArray = Object.values(pilotResults);
            let cats = [...new Set(listArray.map(item => item.cat))].sort(comparePublicCategories);

            let ws_data = []; let merges = []; let rowIndex = 0;

            cats.forEach(cat => {
                let catRow = [ {v: cat, t: 's', s: { font: { bold: true, sz: 12 }, fill: { fgColor: { rgb: "FFFFFF00" } }, alignment: { horizontal: "center", vertical: "center" } } }, "", "", "", "", "", "", "" ];
                ws_data.push(catRow); merges.push({ s: { r: rowIndex, c: 0 }, e: { r: rowIndex, c: 2 } }); rowIndex++;
                let thStyle = { font: { bold: true }, alignment: { horizontal: "center", vertical: "center" }, border: { top: {style:"thin"}, bottom: {style:"thin"}, left: {style:"thin"}, right: {style:"thin"} } };
                let headerRow = [ {v: "Nº", t: 's', s: thStyle}, {v: "NOME", t: 's', s: thStyle}, {v: "LIC CBC", t: 's', s: thStyle}, {v: "EQUIPE/CLUBE/PATROCINADOR", t: 's', s: thStyle}, {v: "CIDADE", t: 's', s: thStyle}, {v: "ESTADO", t: 's', s: thStyle}, {v: "QUALIFY", t: 's', s: thStyle}, {v: "FINAL", t: 's', s: thStyle} ];
                ws_data.push(headerRow); rowIndex++;
                
                let pilotosDaCat = listArray.filter(p => p.cat === cat);
                pilotosDaCat.sort((a,b) => { let tA = a.final !== "" ? a.final : "99:99.999"; let tB = b.final !== "" ? b.final : "99:99.999"; return tA.localeCompare(tB); });
                let borderStyle = { top: {style:"thin"}, bottom: {style:"thin"}, left: {style:"thin"}, right: {style:"thin"} };
                pilotosDaCat.forEach((p, index) => {
                    ws_data.push([ {v: String(p.num || ''), t: 's', s: { border: borderStyle, alignment: { horizontal: "center" } }}, {v: p.nome, t: 's', s: { border: borderStyle }}, {v: p.cbc, t: 's', s: { border: borderStyle, alignment: { horizontal: "center" } }}, {v: p.equipe, t: 's', s: { border: borderStyle }}, {v: p.cidade, t: 's', s: { border: borderStyle }}, {v: p.estado, t: 's', s: { border: borderStyle, alignment: { horizontal: "center" } }}, {v: p.qualify === "--:--.---" ? "" : p.qualify, t: 's', s: { border: borderStyle, alignment: { horizontal: "center" } }}, {v: p.final === "--:--.---" ? "" : p.final, t: 's', s: { border: borderStyle, alignment: { horizontal: "center", font: {bold: true} } }} ]);
                    rowIndex++;
                });
                ws_data.push(["", "", "", "", "", "", "", ""]); rowIndex++;
            });

            let ws = XLSX.utils.aoa_to_sheet(ws_data);
            ws['!merges'] = merges;
            ws['!cols'] = [ {wch: 5}, {wch: 40}, {wch: 15}, {wch: 35}, {wch: 25}, {wch: 8}, {wch: 12}, {wch: 12} ];
            let wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Resultados");

            let safeTitle = evt.t.replace(/[^a-z0-9]/gi, '_').toLowerCase();
            let fileName = `Resultados_CBC_${safeTitle}.xlsx`;
            XLSX.writeFile(wb, fileName);
            toast("EXCEL GERADO COM SUCESSO!", "success"); fecharModal('modal-export-cbc');
        } catch (err) { console.error(err); toast("ERRO AO GERAR EXCEL", "error");
        }
        if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.innerHTML = textoOriginal; btnClicado.disabled = false;
        } 
    }, 500);
};


// ==========================================================
// FUNÇÕES DE INTEGRAÇÃO EXCEL (GERAR LARGADA E IMPORTAR)
// ==========================================================
window.gerarExcelLargada = function() {
    const evtId = document.getElementById('adm-res-evt').value; 
    if(!evtId) return toast("Selecione um evento primeiro!", "error");
    
    const evt = db.events.find(e => String(e.id) === String(evtId));
    if(!evt) return toast("Evento não encontrado", "error");

    const btnClicado = document.activeElement;
    const textoOriginal = btnClicado ? btnClicado.innerHTML : ""; 
    if(btnClicado && btnClicado.tagName === 'BUTTON') { 
        btnClicado.disabled = true;
        btnClicado.innerHTML = '<i class="fas fa-spinner fa-spin"></i> GERANDO...'; 
    } 

    toast("GERANDO PLANILHA DE LARGADA...", "info");
    
    setTimeout(() => {
        try {
            let inscritos = [];
            const qualifyFor = window.DHNDCategories.qualifyResults(evtId, db.tempos, window.normalizeCatName);
            db.users.forEach(u => {
                if (u.inscricoes) {
                    u.inscricoes.forEach(i => {
                        if (String(i.id) === String(evtId) && (i.status === 'CONFIRMADO' || i.status === 'ISENTO')) {
                            let cat = window.normalizeCatName(i.extraCat || u.cat);
                            
                            const qTime = qualifyFor(u.cpf, cat);
                            
                            inscritos.push({
                                ordem: 0,
                                placa: getPlacaAtletaEvento(u, evtId, i),
                                cat: cat,
                                nome: u.nome,
                                cidade: u.city + '-' + (u.uf || 'PE'),
                                qualify: qTime,
                                cpf: u.cpf
                            });
                        }
                    });
                }
            });

            if(inscritos.length === 0) {
                if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.innerHTML = textoOriginal; btnClicado.disabled = false; } 
                return toast("Nenhum atleta pago ou isento nesta etapa.", "error");
            }

            inscritos.sort((a, b) => {
                if (a.cat !== b.cat) return comparePublicCategories(a.cat, b.cat);
                return window.DHNDCategories.compareQualifyStart(a.qualify, b.qualify) || a.nome.localeCompare(b.nome, 'pt-BR');
            });

            let ws_data = [
                ["Ordem", "Placa", "Categoria", "Nome do Atleta", "Cidade/UF", "Tempo Qualify", "Tempo Oficial (Preencher)", "Status", "Penalidade (+s)", "ID_SISTEMA"]
            ];

            let thStyle = { font: { bold: true, color: {rgb: "FFFFFF"} }, fill: { fgColor: {rgb: "0038A8"} }, alignment: { horizontal: "center", vertical: "center" } };
            let inputStyle = { fill: { fgColor: {rgb: "FFF2CC"} } };
            let centerStyle = { alignment: { horizontal: "center", vertical: "center" } };

            let headerRow = ws_data[0].map(h => ({ v: h, t: 's', s: thStyle }));
            let final_data = [headerRow];

            inscritos.forEach((p, index) => {
                p.ordem = index + 1;
                final_data.push([
                    {v: p.ordem, t: 'n', s: centerStyle},
                    {v: p.placa, t: 's', s: centerStyle},
                    {v: p.cat, t: 's'},
                    {v: p.nome, t: 's'},
                    {v: p.cidade, t: 's'},
                    {v: p.qualify, t: 's', s: centerStyle},
                    {v: "", t: 's', s: inputStyle},
                    {v: "OK", t: 's', s: inputStyle},
                    {v: "", t: 's', s: inputStyle},
                    {v: p.cpf, t: 's'} 
                ]);
            });

            let ws = XLSX.utils.aoa_to_sheet(final_data);
            ws['!cols'] = [ {wch: 8}, {wch: 10}, {wch: 25}, {wch: 40}, {wch: 25}, {wch: 15}, {wch: 28}, {wch: 15}, {wch: 15}, {wch: 15} ];
            let wb = XLSX.utils.book_new(); 
            XLSX.utils.book_append_sheet(wb, ws, "Ordem de Largada");

            let safeTitle = evt.t.replace(/[^a-z0-9]/gi, '_').toLowerCase();
            XLSX.writeFile(wb, `Ordem_Largada_Tempos_${safeTitle}.xlsx`);
            toast("PLANILHA GERADA COM SUCESSO!", "success");
            
        } catch (err) { console.error(err); toast("ERRO AO GERAR EXCEL", "error"); }

        if(btnClicado && btnClicado.tagName === 'BUTTON') { btnClicado.innerHTML = textoOriginal; btnClicado.disabled = false; } 
    }, 500);
};

window.importarExcelTempos = function(event) {
    const file = event.target.files[0];
    if (!file) return;

    const evtId = document.getElementById('adm-res-evt').value;
    const runTypeManual = document.getElementById('adm-res-runtype').value; 
    
    if (!evtId) {
        event.target.value = ""; 
        return toast("Selecione um evento primeiro!", "error");
    }

    toast("LENDO PLANILHA E CALCULANDO...", "info");
    const reader = new FileReader();
    
    reader.onload = async function(e) {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, {type: 'array'});
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const json = XLSX.utils.sheet_to_json(worksheet, {defval: ""});

            let contagemSalvos = 0;

            const parseTempoPlanilha = (val) => {
                if (typeof val === 'number') {
                    let totalMs = Math.round(val * 24 * 60 * 60 * 1000);
                    let min = Math.floor(totalMs / 60000).toString().padStart(2, '0');
                    let sec = Math.floor((totalMs % 60000) / 1000).toString().padStart(2, '0');
                    let ms = (totalMs % 1000).toString().padStart(3, '0');
                    return `${min}:${sec}.${ms}`;
                }
                return String(val).trim();
            };

            json.forEach(row => {
                const cpfAtleta = row["ID_SISTEMA"] || row["CPF"];
                const nomeStr = row["Nome do Atleta"];
                const catStr = row["Categoria"];
                const placaStr = row["Placa"] || "";
                let tempoStr = row["Tempo Oficial (Preencher)"];
                const statusStr = (row["Status"] || "OK").toString().trim().toUpperCase();
                const penStr = row["Penalidade (+s)"];

                if (cpfAtleta && (tempoStr !== "" || statusStr === 'DNF' || statusStr === 'DSQ' || statusStr === 'DNS')) {
                    
                    let tempoFinalizado = parseTempoPlanilha(tempoStr);
                    let statusDb = 'OK';
                    let stringPenalidade = "";
                    
                    if (statusStr === 'DNF' || statusStr === 'DSQ' || statusStr === 'DNS') {
                        tempoFinalizado = 'DNF';
                        statusDb = 'DNF';
                    } else if (tempoFinalizado) {
                        let segundosPenalidade = parseInt(penStr, 10);
                        if (!isNaN(segundosPenalidade) && segundosPenalidade > 0) {
                            let msAtual = tempoParaMilissegundos(tempoFinalizado);
                            if (msAtual !== Infinity) {
                                msAtual += (segundosPenalidade * 1000);
                                let novoMin = Math.floor(msAtual / 60000); 
                                let novoSec = Math.floor((msAtual % 60000) / 1000); 
                                let novoMs = msAtual % 1000; 
                                tempoFinalizado = `${novoMin.toString().padStart(2,'0')}:${novoSec.toString().padStart(2,'0')}.${novoMs.toString().padStart(3,'0')}`;
                                stringPenalidade = `+${segundosPenalidade}s`;
                            }
                        }
                    }

                    if (tempoFinalizado && tempoFinalizado !== "") {
                        let runTypeDb = runTypeManual === 'oficial' ? '1st' : (runTypeManual === 'segunda' ? '2nd' : 'qualify');
                        if(runTypeManual === '1st' || runTypeManual === 'qualify' || runTypeManual === '2nd') runTypeDb = runTypeManual;
                        
                        let idxExistente = db.tempos.findIndex(t => t && String(t.evtId) === String(evtId) && t.cpf === cpfAtleta && t.runType === runTypeDb && window.normalizeCatName(t.cat) === window.normalizeCatName(catStr));
                        
                        const uObj = db.users.find(x => x.cpf === cpfAtleta);
                        const cidadeLimpa = uObj ? uObj.city : "";

                        const objTempo = { 
                            evtId: evtId, 
                            cpf: cpfAtleta, 
                            name: nomeStr.toUpperCase(), 
                            city: cidadeLimpa, 
                            cat: window.normalizeCatName(catStr), 
                            val: tempoFinalizado, 
                            status: statusDb, 
                            runType: runTypeDb, 
                            num: placaStr.toString(),
                            penaltyStr: stringPenalidade
                        };

                        if (idxExistente > -1) {
                            db.tempos[idxExistente] = objTempo;
                        } else {
                            db.tempos.push(objTempo);
                        }
                        
                        if(placaStr && uObj) {
                            uObj.numero = placaStr.toString();
                            (uObj.inscricoes || []).filter(i => String(i.id) === String(evtId)).forEach(i => { i.placa = placaStr.toString(); });
                        }
                        contagemSalvos++;
                    }
                }
            });

            if(contagemSalvos > 0) {
                if (!await saveDB(['tempos', 'users'])) return; 
                toast(`✅ ${contagemSalvos} RESULTADOS SALVOS NO BANCO!`);
                renderAdmResults();
                recalcRanking();
                if (document.getElementById('list-tempos')) renderContent('tempos');
            } else {
                toast("Nenhum tempo digitado encontrado na planilha.", "error");
            }
        } catch(err) { console.error(err); toast("ERRO AO LER O ARQUIVO", "error"); }
        event.target.value = ""; 
    };
    reader.readAsArrayBuffer(file);
};

// ==========================================================
// FUNÇÕES DE INTEGRAÇÃO EXCEL (GERAR LARGADA E IMPORTAR)
// ==========================================================
window.gerarExcelLargada = function(selection = null) {
    const evtId = selection?.eventId ?? document.getElementById('adm-res-evt').value;

    if (!evtId) {
        return toast("Selecione um evento primeiro!", "error");
    }

    const evt = db.events.find(
        e => String(e.id) === String(evtId)
    );

    if (!evt) {
        return toast("Evento não encontrado", "error");
    }

    // =====================================================
    // TIPO DE VOLTA SELECIONADO NO PAINEL
    // =====================================================
    const runTypeSelecionado = selection?.runType ?? (document.getElementById('adm-res-runtype')?.value || '1st');

    let runTypeDb = '1st';
    let runLabel = 'OFICIAL';

    if (runTypeSelecionado === 'qualify') {
        runTypeDb = 'qualify';
        runLabel = 'QUALIFY';
    } else if (runTypeSelecionado === '2nd') {
        runTypeDb = '2nd';
        runLabel = '2ª DESCIDA';
    }

    const btnClicado = document.activeElement;
    const textoOriginal =
        btnClicado ? btnClicado.innerHTML : "";

    if (
        btnClicado &&
        btnClicado.tagName === 'BUTTON'
    ) {
        btnClicado.disabled = true;
        btnClicado.innerHTML =
            '<i class="fas fa-spinner fa-spin"></i> GERANDO...';
    }

    toast(
        `GERANDO LISTA DE LARGADA - ${runLabel}...`,
        "info"
    );


    // =====================================================
    // PRIMEIRO NOME + ÚLTIMO SOBRENOME
    // =====================================================
    const nomeCurto = function(nome) {

    const partes = String(nome || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);

    if (partes.length === 0) {
        return '';
    }

    if (partes.length === 1) {
        return partes[0];
    }

    const conectores = [
        'DA',
        'DE',
        'DO',
        'DAS',
        'DOS'
    ];

    let nomesValidos = 1;
    let ultimoIndice = 0;

    for (let i = 1; i < partes.length; i++) {

        ultimoIndice = i;

        const palavra =
            partes[i].toUpperCase();

        if (!conectores.includes(palavra)) {

            nomesValidos++;

            if (nomesValidos === 2) {
                break;
            }
        }
    }

    return partes
        .slice(0, ultimoIndice + 1)
        .join(' ');
};


    // =====================================================
    // CALCULA A HORA DE CHEGADA
    // HORA LARGADA + TEMPO DA DESCIDA
    // =====================================================
    const calcularHoraChegada = function(
        horaLargada,
        tempoFinal
    ) {

        if (
            !horaLargada ||
            !tempoFinal ||
            tempoFinal === 'DNF' ||
            tempoFinal === '--:--.---'
        ) {
            return '';
        }

        const partesHora =
            String(horaLargada).split(':');

        if (partesHora.length < 3) {
            return '';
        }

        const h =
            parseInt(partesHora[0], 10);

        const m =
            parseInt(partesHora[1], 10);

        const s =
            parseInt(partesHora[2], 10);


        if (
            isNaN(h) ||
            isNaN(m) ||
            isNaN(s)
        ) {
            return '';
        }


        const tempoMs =
            tempoParaMilissegundos(tempoFinal);


        if (
            tempoMs === Infinity ||
            !Number.isFinite(tempoMs)
        ) {
            return '';
        }


        let total =
            (
                h * 3600000 +
                m * 60000 +
                s * 1000 +
                tempoMs
            ) % 86400000;


        const hh =
            Math.floor(total / 3600000);

        total %= 3600000;


        const mm =
            Math.floor(total / 60000);

        total %= 60000;


        const ss =
            Math.floor(total / 1000);

        const ms =
            total % 1000;


        return (
            String(hh).padStart(2, '0') +
            ':' +
            String(mm).padStart(2, '0') +
            ':' +
            String(ss).padStart(2, '0') +
            '.' +
            String(ms).padStart(3, '0')
        );
    };


    setTimeout(async () => {

        try {
            if (typeof XLSX === 'undefined') await loadAppFeature('XLSX');

            let inscritos = [];


            // =================================================
            // PEGA TODOS:
            // CONFIRMADO = OK
            // ISENTO     = OK
            // PENDENTE   = PENDENTE
            // =================================================
            db.users.forEach(u => {

                if (!u || !u.inscricoes) {
                    return;
                }


                u.inscricoes.forEach(i => {

                    if (
                        String(i.id) !== String(evtId)
                    ) {
                        return;
                    }


                    if (
                        i.status !== 'CONFIRMADO' &&
                        i.status !== 'ISENTO' &&
                        i.status !== 'PENDENTE'
                    ) {
                        return;
                    }


                    const cat =
                        window.normalizeCatName(
                            i.extraCat || u.cat
                        );


                    // -----------------------------------------
                    // BUSCA O RESULTADO DA VOLTA ESCOLHIDA
                    // -----------------------------------------
                    let resultado = null;

                    if (db.tempos) {

                        resultado = db.tempos.find(t =>

                            t &&

                            String(t.evtId) ===
                                String(evtId) &&

                            t.cpf === u.cpf &&

                            t.runType === runTypeDb &&

                            window.normalizeCatName(t.cat) ===
                                cat
                        );
                    }


                    let resultadoFinal = '';
                    let horaLargada = '';
                    let horaChegada = '';


                    if (resultado) {

                        resultadoFinal =
                            resultado.val || '';

                        horaLargada =
                            resultado.startClock || '';

                        horaChegada =
                            resultado.finishClock || '';


                        // Se não existir hora de chegada gravada,
                        // calcula automaticamente.
                        if (
                            !horaChegada &&
                            horaLargada &&
                            resultadoFinal
                        ) {

                            horaChegada =
                                calcularHoraChegada(
                                    horaLargada,
                                    resultadoFinal
                                );
                        }
                    }


                    // CONFIRMADO E ISENTO = OK
                    // PENDENTE = PENDENTE
                    const situacao =
                        (
                            i.status === 'CONFIRMADO' ||
                            i.status === 'ISENTO'
                        )
                            ? 'OK'
                            : 'PENDENTE';


                    inscritos.push({

                        ordem: 0,

                        placa: getPlacaAtletaEvento(u, evtId, i),

                        cat: cat,

                        nome:
                            nomeCurto(u.nome),

                        cidade:
                            (u.city || '') +
                            '-' +
                            (u.uf || 'PE'),

                        situacao:
                            situacao,

                        horaLargada:
                            horaLargada,

                        horaChegada:
                            horaChegada,

                        resultadoFinal:
                            resultadoFinal,

                        penalidade:
                            resultado
                                ? (
                                    resultado.penaltyStr ||
                                    ''
                                )
                                : '',

                        cpf:
                            u.cpf
                    });


                });

            });


            if (inscritos.length === 0) {

                if (
                    btnClicado &&
                    btnClicado.tagName === 'BUTTON'
                ) {
                    btnClicado.innerHTML =
                        textoOriginal;

                    btnClicado.disabled =
                        false;
                }

                return toast(
                    "Nenhum atleta inscrito nesta etapa.",
                    "error"
                );
            }


            const qualifyFor = window.DHNDCategories.qualifyResults(evtId, db.tempos, window.normalizeCatName);
            inscritos.sort((a, b) => {
                if (a.cat !== b.cat) return comparePublicCategories(a.cat, b.cat);
                if (runTypeDb === '1st') {
                    const seededOrder = window.DHNDCategories.compareQualifyStart(qualifyFor(a.cpf, a.cat), qualifyFor(b.cpf, b.cat));
                    if (seededOrder) return seededOrder;
                }
                return a.nome.localeCompare(b.nome, 'pt-BR');
            });


            // =================================================
            // CABEÇALHO DA PLANILHA
            // =================================================
            const ws_data = [[

                "Ordem",
                "Placa",
                "Categoria",
                "Atleta",
                "Cidade/UF",
                "Situação",
                "Tipo de Volta",
                "Hora de Largada",
                "Hora de Chegada",
                "Resultado Final",
                "Penalidade (+s)",
                "ID_SISTEMA"

            ]];


            const thStyle = {

                font: {
                    bold: true,
                    color: {
                        rgb: "FFFFFF"
                    }
                },

                fill: {
                    fgColor: {
                        rgb: "0038A8"
                    }
                },

                alignment: {
                    horizontal: "center",
                    vertical: "center"
                }
            };


            const inputCenterStyle = {

                fill: {
                    fgColor: {
                        rgb: "FFF2CC"
                    }
                },

                alignment: {
                    horizontal: "center",
                    vertical: "center"
                }
            };


            const centerStyle = {

                alignment: {
                    horizontal: "center",
                    vertical: "center"
                }
            };


            const separatorStyle = {

                fill: {
                    fgColor: {
                        rgb: "E2E8F0"
                    }
                }
            };


            const headerRow =
                ws_data[0].map(h => ({

                    v: h,
                    t: 's',
                    s: thStyle

                }));


            const final_data = [
                headerRow
            ];


            let currentCat = null;
            let catCount = 0;


            inscritos.forEach(p => {


                // Linha separadora entre categorias.
                if (
                    currentCat !== null &&
                    currentCat !== p.cat
                ) {

                    final_data.push([

                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle},
                        {v:"",t:'s',s:separatorStyle}

                    ]);

                    catCount = 0;
                }


                currentCat =
                    p.cat;

                catCount++;

                p.ordem =
                    catCount;


                // PENDENTE fica destacado.
                const statusStyle =
                    p.situacao === 'OK'
                        ? centerStyle
                        : inputCenterStyle;


                final_data.push([

                    {
                        v: p.ordem,
                        t: 'n',
                        s: centerStyle
                    },

                    {
                        v: p.placa,
                        t: 's',
                        s: inputCenterStyle
                    },

                    {
                        v: p.cat,
                        t: 's'
                    },

                    {
                        v: p.nome,
                        t: 's'
                    },

                    {
                        v: p.cidade,
                        t: 's'
                    },

                    {
                        v: p.situacao,
                        t: 's',
                        s: statusStyle
                    },

                    {
                        v: runLabel,
                        t: 's',
                        s: centerStyle
                    },

                    {
                        v: p.horaLargada,
                        t: 's',
                        s: centerStyle
                    },

                    {
                        v: p.horaChegada,
                        t: 's',
                        s: centerStyle
                    },

                    {
                        v: p.resultadoFinal,
                        t: 's',
                        s: inputCenterStyle
                    },

                    {
                        v: p.penalidade,
                        t: 's',
                        s: inputCenterStyle
                    },

                    {
                        v: p.cpf,
                        t: 's'
                    }

                ]);

            });


            // =================================================
            // GERA EXCEL
            // =================================================
            const ws =
                XLSX.utils.aoa_to_sheet(
                    final_data
                );


            ws['!cols'] = [

                {wch:8},
                {wch:10},
                {wch:23},
                {wch:30},
                {wch:24},
                {wch:14},
                {wch:16},
                {wch:18},
                {wch:18},
                {wch:18},
                {wch:16},
                {wch:16}

            ];


            const wb =
                XLSX.utils.book_new();


            XLSX.utils.book_append_sheet(
                wb,
                ws,
                `Largada ${runLabel}`
            );


            const configSheet = XLSX.utils.aoa_to_sheet([
                ['A', 'B'],
                [],
                ['CONFIGURAÇÃO', 'VALOR'],
                ['EVENT_ID', String(evt.id)],
                ['TIPO_VOLTA', runLabel],
                ['SINCRONIZACAO', 'ATIVA']
            ]);
            configSheet['!cols'] = [{wch:24}, {wch:24}];
            XLSX.utils.book_append_sheet(wb, configSheet, 'CONFIG');


            const safeTitle =
                evt.t
                    .replace(
                        /[^a-z0-9]/gi,
                        '_'
                    )
                    .toLowerCase();


            const safeRun =
                runLabel
                    .replace(
                        /[^a-z0-9]/gi,
                        '_'
                    )
                    .toLowerCase();


            XLSX.writeFile(
                wb,
                `Largada_${safeRun}_${safeTitle}.xlsx`
            );


            toast(
                `LISTA ${runLabel} GERADA COM SUCESSO!`,
                "success"
            );


        } catch (err) {

            console.error(err);

            toast(
                "ERRO AO GERAR LISTA DE LARGADA",
                "error"
            );

        }


        if (
            btnClicado &&
            btnClicado.tagName === 'BUTTON'
        ) {

            btnClicado.innerHTML =
                textoOriginal;

            btnClicado.disabled =
                false;
        }


    }, 500);
};

window.importarExcelTempos = function(event) {
    const file = event.target.files[0];
    if (!file) return;

    const evtId = document.getElementById('adm-res-evt').value;
    const runTypeManual = document.getElementById('adm-res-runtype').value; 
    
    if (!evtId) {
        event.target.value = ""; 
        return toast("Selecione um evento primeiro!", "error");
    }

    toast("LENDO PLANILHA E CALCULANDO...", "info");
    const reader = new FileReader();
    
    reader.onload = async function(e) {
        try {
            if (typeof XLSX === 'undefined') await loadAppFeature('XLSX');
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, {type: 'array'});
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const json = XLSX.utils.sheet_to_json(worksheet, {defval: ""});

            let contagemSalvos = 0;

            const parseTempoPlanilha = (val) => {
                if (typeof val === 'number') {
                    let totalMs = Math.round(val * 24 * 60 * 60 * 1000);
                    let min = Math.floor(totalMs / 60000).toString().padStart(2, '0');
                    let sec = Math.floor((totalMs % 60000) / 1000).toString().padStart(2, '0');
                    let ms = (totalMs % 1000).toString().padStart(3, '0');
                    return `${min}:${sec}.${ms}`;
                }
                return String(val).trim();
            };

            json.forEach(row => {
                const cpfAtleta = row["ID_SISTEMA"] || row["CPF"];
                const nomeStr = row["Nome do Atleta"];
                const catStr = row["Categoria"];
                const placaStr = row["Placa"] || "";
                let tempoStr = row["Tempo Oficial (Preencher)"] || "";
                const statusStr = (row["Status"] || "OK").toString().trim().toUpperCase();
                const penStr = row["Penalidade (+s)"] || "";

                if (cpfAtleta) {
                    const uObj = db.users.find(x => x.cpf === cpfAtleta);
                    let atualizouAlgo = false;

                    // 1. Atualiza a Placa do Atleta, se foi digitada no Excel
                    if (placaStr !== "" && uObj && (
                        uObj.numero !== placaStr.toString() ||
                        getPlacaAtletaEvento(uObj, evtId) !== placaStr.toString()
                    )) {
                        uObj.numero = placaStr.toString();
                        (uObj.inscricoes || []).filter(i => String(i.id) === String(evtId)).forEach(i => { i.placa = placaStr.toString(); });
                        atualizouAlgo = true;
                    }

                    // 2. Atualiza o Tempo, apenas se a célula de tempo tiver algo, ou se for DNF/DSQ/DNS
                    if (tempoStr !== "" || statusStr === 'DNF' || statusStr === 'DSQ' || statusStr === 'DNS') {
                        let tempoFinalizado = parseTempoPlanilha(tempoStr);
                        let statusDb = 'OK';
                        let stringPenalidade = "";
                        
                        if (statusStr === 'DNF' || statusStr === 'DSQ' || statusStr === 'DNS') {
                            tempoFinalizado = 'DNF';
                            statusDb = 'DNF';
                        } else if (tempoFinalizado) {
                            let segundosPenalidade = parseInt(penStr, 10);
                            if (!isNaN(segundosPenalidade) && segundosPenalidade > 0) {
                                let msAtual = tempoParaMilissegundos(tempoFinalizado);
                                if (msAtual !== Infinity) {
                                    msAtual += (segundosPenalidade * 1000);
                                    let novoMin = Math.floor(msAtual / 60000); 
                                    let novoSec = Math.floor((msAtual % 60000) / 1000); 
                                    let novoMs = msAtual % 1000; 
                                    tempoFinalizado = `${novoMin.toString().padStart(2,'0')}:${novoSec.toString().padStart(2,'0')}.${novoMs.toString().padStart(3,'0')}`;
                                    stringPenalidade = `+${segundosPenalidade}s`;
                                }
                            }
                        }

                        if (tempoFinalizado && tempoFinalizado !== "") {
                            let runTypeDb = runTypeManual === 'oficial' ? '1st' : (runTypeManual === 'segunda' ? '2nd' : 'qualify');
                            if(runTypeManual === '1st' || runTypeManual === 'qualify' || runTypeManual === '2nd') runTypeDb = runTypeManual;
                            
                            let idxExistente = db.tempos.findIndex(t => t && String(t.evtId) === String(evtId) && t.cpf === cpfAtleta && t.runType === runTypeDb && window.normalizeCatName(t.cat) === window.normalizeCatName(catStr));
                            const cidadeLimpa = uObj ? uObj.city : "";

                            const objTempo = { 
                                evtId: evtId, 
                                cpf: cpfAtleta, 
                                name: nomeStr.toUpperCase(), 
                                city: cidadeLimpa, 
                                cat: window.normalizeCatName(catStr), 
                                val: tempoFinalizado, 
                                status: statusDb, 
                                runType: runTypeDb, 
                                num: placaStr.toString(),
                                penaltyStr: stringPenalidade
                            };

                            if (idxExistente > -1) {
                                db.tempos[idxExistente] = objTempo;
                            } else {
                                db.tempos.push(objTempo);
                            }
                            atualizouAlgo = true;
                        }
                    }

                    if (atualizouAlgo) contagemSalvos++;
                }
            });

            if(contagemSalvos > 0) {
                if (!await saveDB(['tempos', 'users'])) return; 
                toast(`✅ REGISTROS LIDOS E ATUALIZADOS!`);
                renderAdmResults();
                recalcRanking();
                if (document.getElementById('list-tempos')) renderContent('tempos');
            } else {
                toast("Nenhum dado modificado na planilha.", "error");
            }
        } catch(err) { console.error(err); toast("ERRO AO LER O ARQUIVO", "error"); }
        event.target.value = ""; 
    };
    reader.readAsArrayBuffer(file);
};

// ==========================================================
// 13. RESULTADOS (LANÇAR, EDITAR, PENALIZAR E RANKING)
// ==========================================================
window.addResult = function() { 
    const evtId = document.getElementById('adm-res-evt').value;
    if(!canManageEvent(evtId)) return toast("VOCÊ NÃO TEM PERMISSÃO NESTE EVENTO", "error"); 
    const cpf = document.getElementById('adm-res-id').value; 
    const name = document.getElementById('adm-res-name-display').value;
    const city = document.getElementById('adm-res-city-edit').value.toUpperCase(); 
    const cat = window.normalizeCatName(document.getElementById('adm-res-cat-edit').value); 
    const val = document.getElementById('adm-res-val').value; 
    const runTypeManual = document.getElementById('adm-res-runtype').value; 
    const editIdxInput = document.getElementById('adm-res-idx-edit').value;
    
    // NOVO: Puxa o valor da placa digitado no input
    const numPlaca = document.getElementById('adm-res-num').value || "";

    if(!evtId || !name || !val || !cpf) return toast("PREENCHA TUDO", "error"); 
    if(val.length < 4) return toast("FORMATO DE TEMPO INVÁLIDO", "error");
    
    // NOVO: Inclui a placa (num) no objeto salvo no banco
    const newTime = { evtId: evtId, cpf: cpf, name: name.toUpperCase(), city: city, cat: cat, val: val, status: 'OK', runType: runTypeManual, num: numPlaca };
    const existingIndex = editIdxInput !== "" ? parseInt(editIdxInput, 10) : db.tempos.findIndex(t => t && String(t.evtId) === String(evtId) && t.cpf === cpf && t.runType === runTypeManual && window.normalizeCatName(t.cat) === cat );
    const performSave = async (idx) => { 
        if (typeof offlineDraftMode==='function' && (offlineDraftMode() || (typeof offlineHasQueuedScoring==='function' && offlineHasQueuedScoring('tempos')))) {
            const next=db.tempos.slice();if(idx>-1) next[idx]=newTime;else next.push(newTime);
            if(!queueScoringDraft('tempos',next)) return;
            toast('TEMPO GUARDADO NESTE APARELHO. AGUARDANDO SINCRONIZAÇÃO.');
            clearResultFormUI();renderAdmResults();recalcRanking();if(document.getElementById('list-tempos')) renderContent('tempos');return;
        }
        if(idx > -1) { db.tempos[idx] = newTime;
        } else { db.tempos.push(newTime); } 
        
        let changedProfile = false;
        // A placa também é gravada no cadastro do atleta.
        if(numPlaca) {
            let uIdx = db.users.findIndex(u => u.cpf === cpf);
            if(uIdx > -1) {
                db.users[uIdx].numero = numPlaca;
                (db.users[uIdx].inscricoes || []).filter(i => String(i.id) === String(evtId)).forEach(i => { i.placa = numPlaca; });
                changedProfile = true;
            }
        }

        if (changedProfile) {
            if (!await saveDB(['tempos', 'users'])) return;
        } else {
            saveDB('tempos');
        }
        dispararPushAtleta(cpf, "Tempo Registrado! ⏱️", `Seu tempo de ${val} acabou de entrar no sistema. Confira sua posição!`); 
        toast("✅ TEMPO ATUALIZADO NO SISTEMA!"); 
        clearResultFormUI(); renderAdmResults(); recalcRanking(); 
        if (document.getElementById('list-tempos')) renderContent('tempos');
    }; 
    
    if (existingIndex > -1 && editIdxInput === "") { 
        showConfirm("SUBSTITUIR TEMPO?", "ATENÇÃO: Este atleta já possui um tempo lançado nesta descida. Deseja SUBSTITUIR pelo novo tempo?", '<i class="fas fa-history" style="color:var(--pe-blue)"></i>', function(res) { 
            if(res) { 
                if(!isSuperAdmin(loggedUser)) { 
                    showPrompt("AUTORIZAÇÃO NECESSÁRIA", "Digite a Senha Master para substituir este tempo:", function(pwd) { if(matchesTimingMasterPassword(pwd)) performSave(existingIndex); else toast("SENHA INCORRETA", "error"); });
                } else { performSave(existingIndex); } 
            } 
        });
    } else { performSave(existingIndex); } 
};

window.addResultDNF = function() { 
    const evtId = document.getElementById('adm-res-evt').value;
    if(!canManageEvent(evtId)) return toast("VOCÊ NÃO TEM PERMISSÃO NESTE EVENTO", "error"); 
    const cpf = document.getElementById('adm-res-id').value; 
    const name = document.getElementById('adm-res-name-display').value;
    const city = document.getElementById('adm-res-city-edit').value.toUpperCase(); 
    const cat = window.normalizeCatName(document.getElementById('adm-res-cat-edit').value); 
    const runTypeManual = document.getElementById('adm-res-runtype').value; 
    const editIdxInput = document.getElementById('adm-res-idx-edit').value;
    
    if(!evtId || !name || !cpf) return toast("SELECIONE O ATLETA PRIMEIRO", "error"); 
    
    showConfirm("LANÇAR DNF?", `Deseja registrar DNF (Não Concluiu) para <b>${name}</b> nesta descida?`, '<i class="fas fa-ban" style="color:var(--pe-red)"></i>', function(res) { 
        if(res) {
            const newTime = { evtId: evtId, cpf: cpf, name: name.toUpperCase(), city: city, cat: cat, val: 'DNF', status: 'DNF', runType: runTypeManual };
            const existingIndex = editIdxInput !== "" ? parseInt(editIdxInput, 10) : db.tempos.findIndex(t => t && String(t.evtId) === String(evtId) && t.cpf === cpf && t.runType === runTypeManual && window.normalizeCatName(t.cat) === cat );
            
            const performSave = (idx) => { 
                if (typeof offlineDraftMode==='function' && (offlineDraftMode() || (typeof offlineHasQueuedScoring==='function' && offlineHasQueuedScoring('tempos')))) {
                    const next=db.tempos.slice();if(idx>-1) next[idx]=newTime;else next.push(newTime);
                    if(!queueScoringDraft('tempos',next)) return;
                    toast('DNF GUARDADO NO APARELHO. AGUARDANDO SINCRONIZAÇÃO.');
                    clearResultFormUI();renderAdmResults();recalcRanking();if(document.getElementById('list-tempos')) renderContent('tempos');return;
                }
                if(idx > -1) { db.tempos[idx] = newTime; } 
                else { db.tempos.push(newTime); } 
                saveDB('tempos');
                toast("✅ DNF REGISTRADO!"); 
                clearResultFormUI(); renderAdmResults(); recalcRanking(); 
                if (document.getElementById('list-tempos')) renderContent('tempos');
            };
            
            if (existingIndex > -1 && editIdxInput === "") { 
                if(!isSuperAdmin(loggedUser)) { 
                    showPrompt("AUTORIZAÇÃO NECESSÁRIA", "Atleta já tem tempo. Digite a Senha Master para substituir por DNF:", function(pwd) { if(matchesTimingMasterPassword(pwd)) performSave(existingIndex); else toast("SENHA INCORRETA", "error"); });
                } else { performSave(existingIndex); } 
            } else { performSave(existingIndex); } 
        }
    });
};

window.clearResultFormUI = function() {
    const camposParaLimpar = ['adm-res-search', 'adm-res-name-display', 'adm-res-city-edit', 'adm-res-cat-edit', 'adm-res-num', 'adm-res-val', 'adm-res-id', 'adm-res-idx-edit'];
    camposParaLimpar.forEach(id => { const el = document.getElementById(id); if(el) { el.value = ''; localStorage.removeItem('autosave_' + id); } });
    const searchList = document.getElementById('adm-res-list'); if (searchList) searchList.style.display = 'none';
    document.getElementById('btn-save-res').innerText = "LANÇAR / SALVAR"; const btnCancel = document.getElementById('btn-cancel-res');
    if (btnCancel) btnCancel.style.display = 'none'; 
};
window.clearResultForm = window.clearResultFormUI;

window.selectResPilot = function(cpf, name, city, cat) { const setAndSave = (elId, val) => { const el = document.getElementById(elId);
if(el) { el.value = val; localStorage.setItem('autosave_' + elId, val); } }; setAndSave('adm-res-id', cpf); setAndSave('adm-res-name-display', name); setAndSave('adm-res-city-edit', city); setAndSave('adm-res-cat-edit', cat);
setAndSave('adm-res-search', ''); document.getElementById('adm-res-list').style.display = 'none'; };

window.editRes = function(index) { 
    const execEdit = () => { const t = db.tempos[index];
    if(!t) return; const setAndSave = (elId, val) => { const el = document.getElementById(elId); if(el) { el.value = val;
    localStorage.setItem('autosave_' + elId, val); } }; setAndSave('adm-res-evt', t.evtId); setAndSave('adm-res-id', t.cpf || ""); setAndSave('adm-res-name-display', t.name); setAndSave('adm-res-city-edit', t.city); setAndSave('adm-res-cat-edit', window.DHNDCategories.categoryLabel(t.cat)); setAndSave('adm-res-val', t.val);
    
    // NOVO: Puxa a placa de volta para a edição
    setAndSave('adm-res-num', t.num || "");

    setAndSave('adm-res-idx-edit', index); document.getElementById('btn-save-res').innerText = "SALVAR ALTERAÇÃO"; document.getElementById('btn-cancel-res').style.display = 'block'; };
    if(!isSuperAdmin(loggedUser)) { showPrompt("AUTORIZAÇÃO NECESSÁRIA", "Digite a Senha Master para editar este tempo:", function(pwd) { if(matchesTimingMasterPassword(pwd)) execEdit(); else toast("SENHA INCORRETA", "error"); });
    } else { execEdit(); }
};

window.cancelEditRes = function() { ['adm-res-idx-edit', 'adm-res-name-display', 'adm-res-val', 'adm-res-id', 'adm-res-num'].forEach(id => { const el = document.getElementById(id); if(el) { el.value = ''; localStorage.removeItem('autosave_' + id); } });
document.getElementById('btn-save-res').innerText = "LANÇAR / SALVAR"; document.getElementById('btn-cancel-res').style.display = 'none'; };

window.renderAdmResults = function() { 
    const evtId = document.getElementById('adm-res-evt').value;
    const listDiv = document.getElementById('adm-list-results'); 
    if (
    typeof window.atualizarBotaoPublicacaoOrdem ===
    'function'
) {
    window.atualizarBotaoPublicacaoOrdem();
}

    // --- ATUALIZA O DROPDOWN DE CATEGORIAS DINAMICAMENTE ---
    const catFilter = document.getElementById('adm-res-filter-cat');
    if (catFilter) {
        const currentSelCat = catFilter.value;
        let catHtml = '<option value="ALL">TODAS CATEGORIAS</option>';
        catFilter.innerHTML = catHtml;
        for (const name of categoryFilterNames(evtId)) catFilter.add(new Option(name, name));
        const active = window.DHNDCategories.categoryLabel(currentSelCat);
        if (Array.from(catFilter.options).some(option => option.value === active)) catFilter.value = active;
    }
    // --------------------------------------------------------

    const fCat = catFilter ? catFilter.value : 'ALL'; 
    const fType = document.getElementById('adm-res-filter-type') ? document.getElementById('adm-res-filter-type').value : 'ALL';
    const searchTerm = document.getElementById('adm-res-list-search') ? document.getElementById('adm-res-list-search').value.toUpperCase() : '';
    
    if(!evtId) { listDiv.innerHTML = "Selecione um evento."; return; } 
    let results = db.tempos.filter(t => String(t.evtId) === String(evtId));
    if(fCat !== 'ALL') results = results.filter(t => window.normalizeCatName(t.cat) === window.normalizeCatName(fCat)); 
    if(fType !== 'ALL') results = results.filter(t => t.runType === fType);
    
    // Filtro do campo de busca (Nome, CPF ou Cidade)
    if(searchTerm) {
        results = results.filter(t => {
            const u = db.users.find(user => user.cpf === t.cpf);
            const cityUF = u ? getPilotCityUF(u.cpf, u.city) : t.city;
            return (t.name && t.name.includes(searchTerm)) || 
                   (t.cpf && t.cpf.includes(searchTerm)) || 
                   (cityUF && cityUF.includes(searchTerm));
        });
    }
    
    results.sort((a,b) => a.val.localeCompare(b.val));
    
    if(results.length === 0) { listDiv.innerHTML = '<div style="padding:15px; text-align:center; color:#999">Nenhum tempo encontrado.</div>'; return; } 
    listDiv.innerHTML = results.map((t, i) => { 
        const realIndex = db.tempos.findIndex(x => x === t); const pName = getPilotName(t.cpf, t.name); const pCityUF = getPilotCityUF(t.cpf, t.city); const cClass = getCatClass(t.cat); let tags = ""; 
        if(t.runType === 'qualify') tags = '<span style="background:#E6E6FA; color:#4B0082; font-size:10px; padding:3px 6px; border-radius:4px; margin-right:3px; font-weight:bold;">QUALIFY</span>'; else if(t.runType === '1st' || !t.runType) tags = '<span style="background:#d4edda; color:#155724; font-size:10px; padding:3px 6px; border-radius:4px; margin-right:3px; font-weight:bold;">OFICIAL</span>'; else if(t.runType === '2nd') tags = '<span style="background:#ffe5b4; color:#d65a00; font-size:10px; padding:3px 6px; border-radius:4px; margin-right:3px; font-weight:bold;">2ª DESCIDA</span>'; 

        let penTag = t.penaltyStr ? ` <span style="color:var(--pe-red); font-size:10px; font-weight:bold; display:block;">(${t.penaltyStr})</span>` : '';
        let valStyle = t.val === 'DNF' ? 'color:var(--pe-red); font-weight:900; font-size:11px;' : '';
        let valDisplay = t.val === 'DNF' ? 'NÃO FINALIZOU' : t.val;
        return `<div class="adm-card" style="display:flex; flex-direction:column; gap:8px; border: 2px solid #cbd5e1; padding: 12px; border-radius: 8px; margin-bottom: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); background: #ffffff;"><div style="display:flex; justify-content:space-between; align-items:start;"><div><div style="font-weight:bold; font-size:13px; color:var(--pe-blue);">${pName} <span class="badge-city">${pCityUF}</span></div><div style="margin-top:4px;">${tags} <span class="${cClass}">${window.DHNDCategories.categoryLabel(t.cat)}</span></div></div><div style="text-align:right;"><b style="font-family:monospace; font-size:15px; background:#f1f5f9; padding:4px 6px; border-radius:6px; border:1px solid #e2e8f0; ${valStyle}">${valDisplay}</b>${penTag}</div></div><div style="display:flex; gap:5px; border-top:1px dashed #e2e8f0; padding-top:10px;"><button class="btn-mini-adm" style="background:#d65a00; color:white; flex:1; font-weight:bold;" onclick="aplicarPenalidade('${realIndex}')"><i class="fas fa-stopwatch"></i> PENALIZAR</button><button class="btn-mini-adm" style="background:var(--pe-blue); flex:1;" onclick="editRes('${realIndex}')"><i class="fas fa-pen"></i> EDITAR</button><button class="btn-mini-adm" style="background:var(--pe-red); width:40px;" onclick="deleteRes('${realIndex}')"><i class="fas fa-trash"></i></button></div></div>`;
    }).join(''); 
};
window.deleteRes = function(index) {

    const execDelete = () => {

        showConfirm(
            "EXCLUIR TEMPO?",
            "Deseja realmente excluir este tempo do sistema?",
            '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>',

            function(res) {

                if (!res) {
                    return;
                }


                database
                    .ref(
                        DB_KEY + '/tempos'
                    )
                    .once('value')
                    .then(snap => {

                        let temposRemotos =
                            snap.val() || [];


                        if (
                            !Array.isArray(
                                temposRemotos
                            )
                        ) {

                            temposRemotos =
                                Object.values(
                                    temposRemotos
                                );
                        }


                        const tInfo =
                            temposRemotos[
                                index
                            ];


                        if (!tInfo) {

                            toast(
                                "TEMPO NÃO ENCONTRADO",
                                "error"
                            );

                            return;
                        }


                        // ------------------------------------------
                        // GUARDA OS DADOS ANTES DE APAGAR
                        // ------------------------------------------
                        const syncPlanilha = {

                            acao:
                                "EXCLUIR",

                            eventId:
                                String(
                                    tInfo.evtId || ""
                                ),

                            cpf:
                                String(
                                    tInfo.cpf || ""
                                ),

                            categoria:
                                String(
                                    tInfo.cat || ""
                                ),

                            runType:
                                String(
                                    tInfo.runType ||
                                    "1st"
                                ),

                            resultadoAnterior:
                                String(
                                    tInfo.val || ""
                                ),

                            source:
                                "DHPE_APP",

                            status:
                                "pending",

                            createdAt:
                                Date.now()
                        };


                        window.logAction(
                            `Excluiu tempo do CPF ${tInfo.cpf} na Etapa ID: ${tInfo.evtId}`
                        );


                        // ------------------------------------------
                        // REMOVE DO DH-ND
                        // ------------------------------------------
                        temposRemotos.splice(
                            index,
                            1
                        );


                        return database
                            .ref(
                                DB_KEY +
                                '/tempos'
                            )
                            .set(
                                temposRemotos
                            )
                            .then(() => {

                                // ----------------------------------
                                // ENVIA PEDIDO PARA ATUALIZAR SHEETS
                                // ----------------------------------
                                return database
                              .ref(
                               DB_KEY +
                            '/sheets_sync_queue'
                            )
                               .push(
                                syncPlanilha
                            );

                            })
                              .then(() => {

                                toast(
                                    "TEMPO EXCLUÍDO E SINCRONIZAÇÃO ENVIADA!",
                                    "success"
                                );


                                renderAdmResults();
                                recalcRanking();
                                refreshCurrentView();

                            })
                            .catch(error => {

                                console.error(
                                    "Erro ao excluir/sincronizar:",
                                    error
                                );


                                toast(
                                    "TEMPO EXCLUÍDO, MAS HOUVE ERRO NA SINCRONIZAÇÃO",
                                    "error"
                                );

                            });

                    })
                    .catch(error => {

                        console.error(
                            "Erro ao acessar tempos:",
                            error
                        );


                        toast(
                            "ERRO AO EXCLUIR TEMPO",
                            "error"
                        );

                    });
            }
        );
    };


    if (
        !isSuperAdmin(
            loggedUser
        )
    ) {

        showPrompt(
            "AUTORIZAÇÃO NECESSÁRIA",
            "Digite a Senha Master para excluir este tempo:",

            function(pwd) {

                if (
                    matchesTimingMasterPassword(pwd)
                ) {

                    execDelete();

                } else {

                    toast(
                        "SENHA INCORRETA",
                        "error"
                    );
                }
            }
        );

    } else {

        execDelete();
    }
};

window.aplicarPenalidade = function(index) {
    if(!isSuperAdmin(loggedUser)) return toast("APENAS ADMIN PODE PENALIZAR", "error");
    const tInfo = db.tempos[index]; if(!tInfo || tInfo.val === 'DNF' || tInfo.val === '--:--.---') return toast("TEMPO INVÁLIDO PARA PENALIDADE", "error");
    showPrompt("APLICAR PENALIDADE", `Quantos segundos de penalidade para ${tInfo.name}? (Apenas números)`, function(segundosInput) {
        let sec = parseInt(segundosInput, 10); if(isNaN(sec) || sec <= 0) return toast("VALOR INVÁLIDO", "error");
        let ms = tempoParaMilissegundos(tInfo.val); if(ms === Infinity) return toast("ERRO NO TEMPO", "error");
        ms += sec * 1000; let newMin = Math.floor(ms / 60000); let newSec = Math.floor((ms % 60000) / 1000); let newMs = ms % 1000; let newVal = `${newMin.toString().padStart(2,'0')}:${newSec.toString().padStart(2,'0')}.${newMs.toString().padStart(3,'0')}`;
        const penaltyStr = tInfo.penaltyStr ? `${tInfo.penaltyStr}, +${sec}s` : `+${sec}s`;
        if (typeof offlineDraftMode==='function' && (offlineDraftMode() || (typeof offlineHasQueuedScoring==='function' && offlineHasQueuedScoring('tempos')))) {
            const next=db.tempos.slice();next[index]={...tInfo,val:newVal,penaltyStr};
            if(!queueScoringDraft('tempos',next)) return;
            toast('PENALIDADE GUARDADA NO APARELHO. AGUARDANDO CONFIRMAÇÃO.');renderAdmResults();recalcRanking();refreshCurrentView();return;
        }
        db.tempos[index].val = newVal; db.tempos[index].penaltyStr = penaltyStr;
        saveDB('tempos'); window.logAction(`Aplicou penalidade de +${sec}s para ${tInfo.name} (Cat: ${tInfo.cat})`); toast(`PENALIDADE DE +${sec}s APLICADA!`, "success"); renderAdmResults(); recalcRanking(); refreshCurrentView();
    });
};

function recalcRanking(filterEvtId = 'ALL', filterRegion = 'ALL') { 
    let pointsMap = {}; 
    if(!db.events || !db.tempos) { db.ranking = []; return; } 
    
    getSeasonEvents().forEach(evt => { 
        if(filterEvtId !== 'ALL' && String(evt.id) !== String(filterEvtId)) return; 
        if(evt.status === 'CANCELLED' || !window.DHNDScoring.isScoringEvent(evt)) return; 
        
        let evtTimes = db.tempos.filter(t => String(t.evtId) === String(evt.id)); 
        
        // CORREÇÃO AQUI: Filtra os tempos por região ANTES de distribuir os pontos
        if (filterRegion === 'PE') {
            evtTimes = evtTimes.filter(t => {
                const u = db.users.find(user => user.cpf === t.cpf);
                return u && (u.uf === 'PE' || !u.uf || u.filiadoPE === true);
            });
        }

        let timesByCat = {}; let qTimesByCat = {}; 
        evtTimes.forEach(record => {
            const t = categoryForDisplay(record, evt.type === 'NON_OFFICIAL');
            if(!timesByCat[t.cat]) timesByCat[t.cat] = []; 
            if(!qTimesByCat[t.cat]) qTimesByCat[t.cat] = []; 
            if(t.runType === '1st' || !t.runType) timesByCat[t.cat].push(t); 
            if(t.runType === 'qualify') qTimesByCat[t.cat].push(t); 
        }); 
        
        const sortLogic = (a, b) => { 
            if(a.val === 'DNF' && b.val !== 'DNF') return 1; 
            if(b.val === 'DNF' && a.val !== 'DNF') return -1; 
            return a.val.localeCompare(b.val); 
        }; 
        
        Object.keys(timesByCat).forEach(cat => { 
            timesByCat[cat].sort(sortLogic); 
            const uniquePilots = {}; 
            timesByCat[cat].forEach(t => { 
                if(!uniquePilots[t.cpf] || (t.val !== 'DNF' && uniquePilots[t.cpf].val === 'DNF') || (t.val !== 'DNF' && t.val < uniquePilots[t.cpf].val)) 
                    uniquePilots[t.cpf] = t; 
            }); 
            const sortedUnique = Object.values(uniquePilots).sort(sortLogic); 
            sortedUnique.forEach((t, index) => { 
                let pts = 0; 
                // Como os de fora de PE foram retirados lá em cima, o "index = 0" sempre será o 1º de PE
                if(t.val !== 'DNF' && evt.points && index < evt.points.length && evt.points[index] !== "") 
                    pts = parseInt(evt.points[index], 10); 
                addPointsToMap(pointsMap, t, pts, false, evt.t); 
            });
        }); 
        
        Object.keys(qTimesByCat).forEach(cat => { 
            qTimesByCat[cat].sort(sortLogic); 
            const uniquePilots = {}; 
            qTimesByCat[cat].forEach(t => { 
                if(!uniquePilots[t.cpf] || (t.val !== 'DNF' && uniquePilots[t.cpf].val === 'DNF') || (t.val !== 'DNF' && t.val < uniquePilots[t.cpf].val)) 
                    uniquePilots[t.cpf] = t; 
            }); 
            const sortedUnique = Object.values(uniquePilots).sort(sortLogic); 
            sortedUnique.forEach((t, index) => { 
                let pts = 0; 
                if(t.val !== 'DNF' && evt.qPoints && index < evt.qPoints.length && evt.qPoints[index] !== "") 
                    pts = parseInt(evt.qPoints[index], 10); 
                addPointsToMap(pointsMap, t, pts, true, evt.t); 
            }); 
        });
    }); 
    
    let newRanking = Object.values(pointsMap); 
    newRanking.sort((a,b) => b.totalPts - a.totalPts); 
    db.ranking = newRanking;
}

function addPointsToMap(map, t, pts, isQualify, evtName) { if(pts === 0) return; const key = t.cpf + '_' + t.cat;
if(!map[key]) map[key] = { name: t.name, city: t.city, cat: t.cat, cpf: t.cpf, totalPts: 0, qPts: 0, oPts: 0, evts: [] };
map[key].totalPts += pts; if(isQualify) map[key].qPts += pts; else map[key].oPts += pts; if(evtName && !map[key].evts.includes(evtName)) map[key].evts.push(evtName);
}

window.compartilharResultados = function(tipo) {
    const listDiv = document.getElementById('list-' + tipo);
    if (!listDiv || listDiv.innerHTML.trim() === '') return toast("Nenhum dado para compartilhar", "error");
    let printWin = window.open('', '_blank');
    let title = tipo === 'tempos' ? 'Resultados Oficiais' : 'Ranking Geral';
    let html = `<html><head><title>${title}</title><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"><style>:root { --pe-blue: #0038a8; --pe-red: #d50000; --pe-green: #009b3a; --pe-yellow: #ffe500; } * { box-sizing: border-box !important; } body { font-family: Arial, sans-serif; padding: 20px; color: #333; background: #fff; margin:0; } .print-container { max-width: 800px; margin: 0 auto; background: #fff; padding: 10px; width: 100%; overflow: hidden; } .print-header { padding: 15px; border-radius: 8px; text-align: center; margin-bottom: 20px; color: white; background: var(--pe-blue); -webkit-print-color-adjust: exact; print-color-adjust: exact; } .rank-row { border: 1px solid #ddd; margin-bottom: 5px; padding: 8px; border-radius: 6px; width: 100%; } .badge-city { background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; color: #475569; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .badge-cat, .badge-cat-extra { background: #e0e7ff; color: #3730a3; padding: 3px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .cat-print-page { margin-bottom: 10px; border: 2px solid #0038a8; border-radius: 8px; overflow: hidden; width: 100%; } .cat-title-box { background: #0038a8 !important; color: white !important; padding: 10px; font-weight: bold; text-align: center; text-transform: uppercase; font-size: 16px; -webkit-print-color-adjust: exact; print-color-adjust: exact; } @media print { @page { margin: 1cm; size: A4 portrait; } body { padding: 0; } .print-container { max-width: 100%; width: 100%; padding:0; overflow: hidden; } .cat-print-page { page-break-after: auto !important; page-break-inside: auto !important; break-inside: auto !important; margin-bottom: 15px !important; } .rank-row { page-break-inside: avoid !important; break-inside: avoid !important; width: 100%; } .no-print { display: none !important; } * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }</style></head><body><div style="text-align:center; margin-bottom:20px;" class="no-print"><button onclick="window.print()" style="padding:12px 24px; background:#009b3a; color:white; border:none; border-radius:6px; font-weight:bold; cursor:pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">🖨️ IMPRIMIR / SALVAR PDF</button><button onclick="window.close()" style="padding:12px 24px; background:#d50000; color:white; border:none; border-radius:6px; font-weight:bold; cursor:pointer; margin-left:10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">❌ FECHAR ABA</button></div><div class="print-container">${listDiv.innerHTML}</div></body></html>`;
    printWin.document.write(html); printWin.document.close(); setTimeout(() => { printWin.focus(); }, 250);
};

// ==========================================================
// 14. LIVE TIMING, SERVICE WORKER E PWA
// ==========================================================
window.syncLiveTimes = function(liveData) {
    try {
        let evtId = document.getElementById('adm-res-evt').value;
        if(!evtId) return; let hasChanges = false;
        liveData.forEach(liveAthlete => {
            let cpf = liveAthlete.originalCpf; let cat = liveAthlete.category; let times = liveAthlete.times;
            const updateOrAddTime = (runTypeKey, runTypeDb) => {
                let msVal = times[runTypeKey]; let clockVal = liveAthlete.startClocks ? liveAthlete.startClocks[runTypeKey] : null;
                if (
    msVal !== null &&
    msVal !== undefined &&
    Number.isFinite(Number(msVal))
) {
                    let strVal = msToTime(msVal); let existingIndex = db.tempos.findIndex(t => t && String(t.evtId) === String(evtId) && t.cpf === cpf && window.normalizeCatName(t.cat) === window.normalizeCatName(cat) && t.runType === runTypeDb);
                    if (existingIndex > -1) { if(db.tempos[existingIndex].val !== strVal) { db.tempos[existingIndex].val = strVal; db.tempos[existingIndex].startClock = clockVal; hasChanges = true; } } else { db.tempos.push({ evtId: evtId, cpf: cpf, name: liveAthlete.name, city: liveAthlete.city, cat: cat, val: strVal, startClock: clockVal, status: 'OK', runType: runTypeDb }); hasChanges = true; }
                }
            };
            updateOrAddTime('qualify', 'qualify'); updateOrAddTime('oficial', '1st'); updateOrAddTime('segunda', '2nd');
        });
        if(hasChanges) { saveDB('tempos'); toast("DADOS DO LIVE SINCRONIZADOS!"); renderAdmResults(); }
    } catch(e) { console.error("Falha ao salvar de volta:", e); }
};

function gatherAndPushData(win) {
    let evtId = document.getElementById('adm-res-evt').value;
    const evtObj = db.events.find(e => String(e.id) === String(evtId));
    
    // Função auxiliar para evitar o erro do timeToMs que quebrava a tela
    const parseMs = (timeStr) => {
        if(!timeStr || timeStr === "--:--.---") return null; 
        if(timeStr === "DNF") return Infinity; 
        if (typeof timeStr === 'number') return timeStr;
        let parts = String(timeStr).replace(',', '.').split(':'); 
        if(parts.length < 2) return null; 
        let m = parseInt(parts[0], 10); 
        let secParts = parts[1].split('.'); 
        let s = parseInt(secParts[0], 10); 
        let msString = secParts.length > 1 ? secParts[1] : "000"; 
        let ms = Math.round(parseFloat("0." + msString) * 1000); 
        return (m * 60000) + (s * 1000) + ms;
    };
    
    let liveDataArray = [];
    const qualifyFor = window.DHNDCategories.qualifyResults(evtId, db.tempos, window.normalizeCatName);
    if (typeof db !== 'undefined' && db.users) { 
        db.users.forEach(u => { 
            let nome = (u.nome || u.name || "").toString().trim().toUpperCase(); 
            let city = (u.cidade || u.city || "-").toString().trim().toUpperCase(); 
            let uf = (u.uf || u.estado || "PE").toString().trim().toUpperCase(); 
            let cityUF = `${city}-${uf}`; 
            
            if(nome && u.inscricoes) { 
                u.inscricoes.forEach(insc => { 
                    if(String(insc.id) === String(evtId) && (insc.status === 'CONFIRMADO' || insc.status === 'ISENTO')) { 
                        let cat = window.normalizeCatName ? window.normalizeCatName(insc.extraCat ? insc.extraCat : (u.cat || "GERAL")) : (insc.extraCat || u.cat).toUpperCase(); 
                        
                        if (evtObj && evtObj.type === 'NON_OFFICIAL') {
                            cat = cat.replace(" (EXTRA)", "");
                        }

                        let times = {qualify: null, oficial: null, segunda: null};
                        let startClocks = {qualify: null, oficial: null, segunda: null}; 
                        
                        if (db.tempos) { 
                            db.tempos.forEach(t => { 
                                let timeCat = window.DHNDCategories.categoryLabel(t.cat);
                                if (evtObj && evtObj.type === 'NON_OFFICIAL') timeCat = timeCat.replace(" (EXTRA)", "");

                                let cleanTimeCat = timeCat.replace(" (EXTRA)", "").trim();
                                let cleanLoopCat = cat.replace(" (EXTRA)", "").trim();

                                if (String(t.evtId) === String(evtId) && t.cpf === u.cpf && cleanTimeCat === cleanLoopCat) { 
                                    let key = t.runType === '1st' ? 'oficial' : (t.runType === '2nd' ? 'segunda' : 'qualify'); 
                                    
                                    // CORREÇÃO CRÍTICA AQUI: O sistema agora usa a função interna segura
                                    times[key] = parseMs(t.val); 
                                    
                                    startClocks[key] = t.startClock || null; 
                                } 
                            }); 
                        } 
                        times.qualify = parseMs(qualifyFor(u.cpf, cat));
                        liveDataArray.push({ id: u.cpf + '||' + cat, originalCpf: u.cpf, name: nome, city: cityUF, region: uf, number: getPlacaAtletaEvento(u, evtId, insc) || "S/N", category: cat, status: insc.status, times: times, startClocks: startClocks, isRerun: false });
                    } 
                });
            } 
        });
    }
    
    // Gera os filtros dinamicamente baseados SÓ nos atletas que vão correr
    let activeCategories = [...new Set(liveDataArray.map(a => a.category))].sort(comparePublicCategories);
    if (activeCategories.length === 0) activeCategories = ["GERAL"];
    
    if (win && win.receiveData) { 
        win.receiveData(liveDataArray, activeCategories, db.config?.rerunPass || null, DB_KEY, evtId);
    }
}

window.forcePushData = function(win) { gatherAndPushData(win); };
window.liveTimingWindow = null;

function launchUnifiedLiveTiming() {
    if (!maintenanceAllowsApp()) return;
    const btn = document.querySelector('.btn-live-launch');
    const evtId = document.getElementById('adm-res-evt').value; if(!evtId) return toast("SELECIONE UM EVENTO PRIMEIRO", "error");
    const origHtml = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ABRINDO...'; const width = 1280, height = 720;
    const left = (screen.width / 2) - (width / 2); const top = (screen.height / 2) - (height / 2);
    const win = window.open('', 'DHPE_Unified_Live', `width=${width},height=${height},top=${top},left=${left},resizable=yes,scrollbars=yes,toolbar=no,menubar=no,location=no,directories=no,status=no`);
    if (win) { window.liveTimingWindow = win; const template = document.getElementById('template-live-timing'); win.document.open(); win.document.write(template.innerHTML); win.document.close();
    setTimeout(() => { gatherAndPushData(win); btn.innerHTML = origHtml; }, 600); } else { alert("O navegador bloqueou o pop-up. Permita e tente novamente.");
    btn.innerHTML = origHtml; }
}

let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; setTimeout(() => { const banner = document.getElementById('pwa-install-banner'); if(banner) banner.style.display = 'flex'; }, 2000); });
window.installApp = async () => { if (deferredPrompt) { deferredPrompt.prompt(); const { outcome } = await deferredPrompt.userChoice;
if (outcome === 'accepted') { const banner = document.getElementById('pwa-install-banner'); if(banner) banner.style.display = 'none'; } deferredPrompt = null; } };
window.closeInstallBanner = () => { const banner = document.getElementById('pwa-install-banner'); if(banner) banner.style.display = 'none'; };
if ('serviceWorker' in navigator) { 
    window.addEventListener('load', () => { 
        navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then((reg) => { 
            console.log('[SW] Registrado com Sucesso:', reg.scope);
        }).catch((err) => { 
            console.error('[SW] Erro no registro:', err); 
        }); 
    });
}

// ==========================================================
// 15. BACKUPS
// ==========================================================
window.downloadBackup = function() { if(!isSuperAdmin(loggedUser) && (!loggedUser || loggedUser.role !== 'ORGANIZER')) return toast("Sem permissão", "error");
if(!db) return toast("Sem dados para salvar", "error"); const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(db)); const downloadAnchorNode = document.createElement('a'); downloadAnchorNode.setAttribute("href", dataStr);
downloadAnchorNode.setAttribute("download", "backup_dh_nd_" + new Date().toISOString().slice(0,10) + ".json"); document.body.appendChild(downloadAnchorNode); downloadAnchorNode.click(); downloadAnchorNode.remove(); toast("BACKUP BAIXADO!"); };
window.restoreBackup = function() { if(!isSuperAdmin(loggedUser) && (!loggedUser || loggedUser.role !== 'ORGANIZER')) return toast("Sem permissão", "error"); const input = document.getElementById('backup-input-file');
if(input) input.click(); };
window.processRestoreFile = function(input) { const file = input.files[0]; if(!file) return; const reader = new FileReader();
reader.onload = function(e) { try { const restoredDb = JSON.parse(e.target.result);
if(restoredDb && Array.isArray(restoredDb.users)) { showConfirm("RESTAURAR DADOS?", "Isso substituirá TODOS os dados atuais pelos do backup. Continuar?", '<i class="fas fa-exclamation-triangle" style="color:var(--pe-red)"></i>', async function(res) {
    if (!res || !await saveDB('users', {restore:restoredDb.users})) return;
    // Os cadastros já foram confirmados pelo servidor. Não os inclua em outra gravação.
    db = {...restoredDb, users:db.users};
    saveDB();
    toast("CADASTROS RESTAURADOS. ATUALIZANDO OS DEMAIS DADOS DO BACKUP...", 'info');
    setTimeout(() => window.location.reload(), 1500);
});
} else { toast("ARQUIVO INVÁLIDO", "error"); } } catch(err) { console.error(err); toast("ERRO AO LER ARQUIVO", "error"); } }; reader.readAsText(file); };

// ==========================================================
// FUNÇÕES DE GERENCIAMENTO DE INSCRIÇÕES E STATUS
// ==========================================================
let manualRegistrationSaving = false;

function assignedToRegistrationEvent(actor, id) {
    return !!id && actor?.role === 'ORGANIZER' && Array.isArray(actor.allowedEvts) &&
        actor.allowedEvts.some(assigned => String(assigned) === id);
}

function manualRegistrationAccount(id, actor = loggedUser) {
    if (DB_KEY.includes('archive') || !actor || !loggedUser) return null;
    const account = getAuthenticatedProfileAccount(actor);
    if (!account || getAuthenticatedProfileAccount(loggedUser) !== account) return null;
    if (isSuperAdmin(actor)) return account;
    return actor.uid === account.uid && actor.role === 'ORGANIZER' &&
        (!id || assignedToRegistrationEvent(actor, id)) ? account : null;
}

function manualRegistrationEvent(id, source = db.events) {
    if (!id || id === 'ALL' || !manualRegistrationAccount(id)) return null;
    const matches = Object.values(source || {}).filter(event => event && String(event.id) === id);
    const event = matches.length === 1 && matches[0];
    if (!event || !window.DHNDSeasons.inYear(event, SYSTEM_YEAR, DB_KEY) ||
        event.status !== 'OPEN' || inscricoesEstaoEncerradas(event)) return null;
    const end = getEventoEndDate(event);
    return end && new Date() > end ? null : event;
}

function manualRegistrationCatalog(event) {
    return event.type === 'NON_OFFICIAL' ? nonOfficialRegistrationCategories(event) : officialExtraRegistrationCategories(event);
}

function manualRegistrationChoices(event, athlete, catalog = manualRegistrationCatalog(event)) {
    const entries = (athlete.inscricoes || []).filter(item => String(item.id) === String(event.id));
    if (entries.length >= 3) return [];
    const used = new Set(entries.map(item => registrationCategoryName(item.extraCat || athlete.cat)));
    const choices = catalog.filter(category => !used.has(category.name))
        .map(category => ({value:'categoria:' + category.name, label:category.name, extraCat:window.normalizeCatName(category.name)}));
    if (event.type !== 'NON_OFFICIAL' && typeof athlete.cat === 'string' && athlete.cat.trim() && !entries.some(item => !item.extraCat) &&
        !used.has(registrationCategoryName(athlete.cat)) &&
        window.isCarteirinhaLiberada(athlete)) {
        const duplicate = choices.findIndex(item => registrationCategoryName(item.extraCat) === registrationCategoryName(athlete.cat));
        if (duplicate >= 0) choices.splice(duplicate, 1);
        choices.unshift({value:'principal', label:window.DHNDCategories.categoryLabel(athlete.cat) + ' (principal)', extraCat:null});
    }
    return choices;
}

function findRegistrationAthlete(cpf) {
    cpf = cleanCPF(cpf);
    if (!/^\d{11}$/.test(cpf)) return null;
    const matches = db.users.filter(user => cleanCPF(user.cpf) === cpf);
    return matches.length === 1 ? matches[0] : null;
}

// Revalida o responsável e o atleta a cada tentativa da transação. Somente
// as inscrições do cadastro escolhido entram na gravação, sem rascunhos locais.
function applyManualRegistration(raw, request, confirmedEvent, cpf, uid) {
    const actor = selectAuthenticatedProfile(raw, cpf, uid).user;
    const id = request.eventId;
    const localEvent = manualRegistrationEvent(id);
    if (!confirmedOfflineProfile(raw, cpf, uid) || !manualRegistrationAccount(id, actor) ||
        !localEvent || !confirmedEvent || String(confirmedEvent.id) !== id ||
        localEvent.type !== confirmedEvent.type || inscricoesEstaoEncerradas(confirmedEvent)) return;
    const current = raw?.[request.key];
    if (!current || cleanCPF(current.cpf) !== request.cpf || (current.uid || '') !== request.uid ||
        Object.values(raw).filter(u => u && cleanCPF(u.cpf) === request.cpf).length !== 1) return;
    const state = window.DHNDRoster.capture({[request.key]:current});
    const athlete = state.users[0];
    if (!athlete || !athlete.nome) return;
    const choice = manualRegistrationChoices(confirmedEvent, athlete).find(item => item.value === request.category);
    if (!choice || registrationCategoryName(choice.extraCat || athlete.cat) !== request.categoryName ||
        !manualRegistrationChoices(localEvent, athlete).some(item => item.value === choice.value)) return;
    athlete.inscricoes = [...(athlete.inscricoes || []), {
        id:confirmedEvent.id, status:'PENDENTE', date:request.date, extraCat:choice.extraCat
    }];
    return window.DHNDRoster.apply(raw, window.DHNDRoster.plan(state, state.users));
}

function fitManualRegistration() {
    const modal = document.getElementById('modal-adm-registration');
    const viewport = window.visualViewport;
    if (!viewport || modal.style.display !== 'flex') return;
    modal.style.setProperty('--registration-height', viewport.height + 'px');
    modal.style.setProperty('--registration-top', viewport.offsetTop + 'px');
}

window.fecharInscricaoAdministrativa = function() {
    const modal = document.getElementById('modal-adm-registration');
    fecharModal(modal.id);
    window.visualViewport?.removeEventListener('resize', fitManualRegistration);
    window.visualViewport?.removeEventListener('scroll', fitManualRegistration);
    delete modal.dataset.eventId;
    modal.querySelector('form').reset();
    modal.querySelectorAll('select').forEach(select => select.replaceChildren());
    document.getElementById('btn-adm-manual-registration').focus({preventScroll:true});
};

window.listarCategoriasInscricaoAdm = function() {
    const modal = document.getElementById('modal-adm-registration');
    const event = manualRegistrationEvent(modal.dataset.eventId);
    const athlete = findRegistrationAthlete(document.getElementById('adm-registration-athlete').value);
    const select = document.getElementById('adm-registration-category');
    const choices = manualRegistrationAccount() && event && athlete ? manualRegistrationChoices(event, athlete) : [];
    document.getElementById('adm-registration-label').textContent = choices.length
        ? 'ATLETA · CPF FINAL ' + cleanCPF(athlete.cpf).slice(-4) : 'ATLETA DISPONÍVEL';
    choices.sort((a, b) => comparePublicCategories(a.extraCat || athlete.cat, b.extraCat || athlete.cat));
    select.replaceChildren(...choices.map(choice => new Option(choice.label, choice.value)));
    if (choices.some(choice => choice.value === 'principal')) select.value = 'principal';
    select.disabled = !choices.length;
    document.getElementById('adm-registration-submit').disabled = !choices.length || manualRegistrationSaving;
};

window.listarAtletasInscricaoAdm = function() {
    const modal = document.getElementById('modal-adm-registration');
    const event = manualRegistrationEvent(modal.dataset.eventId);
    const select = document.getElementById('adm-registration-athlete');
    const previous = select.value;
    const search = document.getElementById('adm-registration-search').value.trim();
    const comparable = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const name = comparable(search);
    const digits = /^[\d .-]+$/.test(search) ? cleanCPF(search) : '';
    const candidates = [];
    if (manualRegistrationAccount() && event && rosterReady()) {
        const catalog = manualRegistrationCatalog(event);
        const byCpf = new Map();
        for (const user of db.users) {
            const cpf = cleanCPF(user.cpf);
            if (/^\d{11}$/.test(cpf)) byCpf.set(cpf, byCpf.has(cpf) ? null : user);
        }
        for (const [cpf, athlete] of byCpf) {
            if (!athlete?.nome || (name && !comparable(athlete.nome).includes(name) && !(digits && cpf.includes(digits)))) continue;
            if (manualRegistrationChoices(event, athlete, catalog).length) candidates.push({athlete, cpf});
        }
        candidates.sort((a, b) => a.athlete.nome.localeCompare(b.athlete.nome, 'pt-BR'));
    }
    const placeholder = candidates.length ? 'SELECIONE O ATLETA' : 'NENHUM ATLETA DISPONÍVEL';
    select.replaceChildren(new Option(placeholder, ''), ...candidates.map(({athlete, cpf}) =>
        new Option([athlete.nome, athlete.city, 'CPF final ' + cpf.slice(-4)].filter(Boolean).join(' · '), cpf)));
    if (candidates.some(candidate => candidate.cpf === previous)) select.value = previous;
    window.listarCategoriasInscricaoAdm();
};

window.abrirInscricaoAdministrativa = function() {
    if (manualRegistrationSaving || !manualRegistrationAccount()) return;
    if (!maintenanceOnlineReady() || !rosterReady()) return toast('AGUARDE A CONFIRMAÇÃO DOS CADASTROS PELO FIREBASE.', 'error');
    const eventSelect = document.getElementById('fin-evt-select');
    const event = manualRegistrationEvent(eventSelect.value);
    if (!event) {
        eventSelect.focus();
        return toast('SELECIONE UMA ETAPA COM INSCRIÇÕES ABERTAS.', 'error');
    }
    const modal = document.getElementById('modal-adm-registration');
    modal.dataset.eventId = String(event.id);
    const notice = document.getElementById('toast');
    if (notice?.textContent.includes('SELECIONE UMA ETAPA COM INSCRIÇÕES ABERTAS')) notice.classList.remove('show');
    document.getElementById('adm-registration-event').textContent = event.t;
    document.getElementById('adm-registration-search').value = '';
    document.getElementById('adm-registration-athlete').replaceChildren();
    window.listarAtletasInscricaoAdm();
    openModal(modal.id);
    modal.querySelector('form').scrollTop = 0;
    fitManualRegistration();
    window.visualViewport?.addEventListener('resize', fitManualRegistration);
    window.visualViewport?.addEventListener('scroll', fitManualRegistration);
    document.getElementById('adm-registration-search').focus({preventScroll:true});
};

window.salvarInscricaoAdministrativa = async function() {
    if (manualRegistrationSaving || !manualRegistrationAccount()) return false;
    if (!maintenanceOnlineReady() || !rosterReady()) {
        toast('AGUARDE A CONFIRMAÇÃO DOS CADASTROS PELO FIREBASE.', 'error');
        return false;
    }
    const modal = document.getElementById('modal-adm-registration');
    const event = manualRegistrationEvent(modal.dataset.eventId);
    const athlete = findRegistrationAthlete(document.getElementById('adm-registration-athlete').value);
    const selected = document.getElementById('adm-registration-category').value;
    const choice = event && athlete && manualRegistrationChoices(event, athlete).find(option => option.value === selected);
    if (!choice || modal.style.display !== 'flex' ||
        document.getElementById('fin-evt-select').value !== modal.dataset.eventId || !rosterState.keys.has(athlete)) {
        window.listarAtletasInscricaoAdm();
        toast('A ETAPA, O ATLETA OU A CATEGORIA MUDOU. CONFIRA A SELEÇÃO.', 'error');
        return false;
    }
    const submit = document.getElementById('adm-registration-submit');
    const close = document.getElementById('adm-registration-close');
    submit.disabled = close.disabled = manualRegistrationSaving = true;
    try {
        const saved = await saveDB('users', {registration:{
            eventId:String(event.id), category:choice.value,
            categoryName:registrationCategoryName(choice.extraCat || athlete.cat),
            key:rosterState.keys.get(athlete), cpf:cleanCPF(athlete.cpf), uid:athlete.uid || '',
            date:new Date().toISOString()
        }});
        if (!saved) return false;
        window.logAction('Inscreveu ' + athlete.nome + ' na etapa ' + event.t + ' (' + choice.label + ').');
        fecharInscricaoAdministrativa();
        const filter = document.getElementById('inputBuscaAtleta');
        if (filter) filter.value = '';
        filterFinList('ALL');
        toast('INSCRIÇÃO PENDENTE REGISTRADA.');
        return true;
    } finally {
        manualRegistrationSaving = false;
        close.disabled = false;
        if (modal.style.display === 'flex') window.listarAtletasInscricaoAdm();
    }
};

window.renderInscriptions = function() {
    const evtId = document.getElementById('fin-evt-select').value;
    const listContainer = document.getElementById('fin-list-container');
    if (!listContainer) return;
    const manualButton = document.getElementById('btn-adm-manual-registration');
    if (manualButton) manualButton.hidden = !manualRegistrationAccount();

    if (!evtId || evtId === "") {
        listContainer.innerHTML = '<div style="padding:15px; text-align:center; color:#999;">Selecione um evento acima.</div>';
        document.getElementById('fin-total-val').innerText = 'Total: 0';
        document.getElementById('fin-paid-val').innerText = 'Pagos: 0 | Isentos: 0';
        return;
    }

    let inscritos = [];
    let totalArrecadado = 0;
    let totalPagos = 0;
    let totalIsentos = 0; // CONTADOR DE ISENTOS
    const isGeral = (evtId === 'ALL');
    const seasonEventIds = new Set(getSeasonEvents().map(event => String(event.id)));
    
    db.users.forEach(u => {
        if (u.inscricoes && u.inscricoes.length > 0) {
            u.inscricoes.forEach(i => {
                if (seasonEventIds.has(String(i.id)) && (isGeral || String(i.id) === String(evtId))) {
                    let evtObj = db.events.find(e => String(e.id) === String(i.id));
                    if(evtObj) {
                        let catNome = window.normalizeCatName(i.extraCat || u.cat);
                        let valStr = evtObj.val || "0";
                        
                        if (evtObj.type === 'NON_OFFICIAL') {
                            let cleanCat = catNome.replace(" (EXTRA)", "");
                            valStr = configuredExtraPrice(evtObj, catNome) || valStr;
                            catNome = cleanCat;
                        } else {
                            if (i.extraCat && evtObj.extraVals && evtObj.extraVals[catNome] && evtObj.extraVals[catNome].trim() !== "") {
                                valStr = evtObj.extraVals[catNome];
                            }
                        }
                        
                        let valNum = parseFloat(valStr.replace(',', '.')) || 0;
                        
                        // LÓGICA DE CAIXA: Soma o valor APENAS se estiver PAGO
                        if (i.status === 'CONFIRMADO') {
                            totalArrecadado += valNum;
                            totalPagos++;
                        } else if (i.status === 'ISENTO') {
                            totalIsentos++;
                        }

                        inscritos.push({
                            cpf: u.cpf, nome: u.nome, city: u.city, uf: u.uf || 'PE', cat: catNome,
                            status: i.status, evtName: evtObj.t, evtIdInsc: i.id, valDisplay: valStr, 
                            date: i.date || 0, tel: u.tel, placa: getPlacaAtletaEvento(u, i.id, i)
                        });
                    }
                }
            });
        }
    });

    document.getElementById('fin-total-val').innerText = `Total: ${inscritos.length}`;
    document.getElementById('fin-paid-val').innerHTML = `Pagos: ${totalPagos} | Isentos: ${totalIsentos} <span style="font-size:9px; margin-left:5px; opacity:0.8;">(R$ ${totalArrecadado.toFixed(2).replace('.', ',')})</span>`;
    
    if (currentFilterStatus !== 'ALL') {
        inscritos = inscritos.filter(a => a.status === currentFilterStatus);
    }

    const buscaInput = document.getElementById('inputBuscaAtleta');
    const termo = buscaInput ? buscaInput.value.toLowerCase() : "";
    if (termo) {
        inscritos = inscritos.filter(a => 
            a.nome.toLowerCase().includes(termo) || 
            a.cpf.includes(termo) || 
            a.city.toLowerCase().includes(termo) ||
            String(a.placa || '').includes(termo)
        );
    }

    inscritos.sort((a, b) => a.nome.localeCompare(b.nome));

    if (inscritos.length === 0) {
        listContainer.innerHTML = '<div style="padding:15px; text-align:center; color:#999;">Nenhuma inscrição encontrada para este filtro.</div>';
        return;
    }

    listContainer.innerHTML = inscritos.map(a => {
        const isPago = a.status === 'CONFIRMADO';
        const isIsento = a.status === 'ISENTO';
        const isApproved = isPago || isIsento; // Se estiver PAGO ou ISENTO, ele está APROVADO
        
        let bgStatus = '#fff7ed'; let colorStatus = '#c2410c'; let borderStatus = '#fdba74'; let iconStatus = 'fa-clock'; let lblStatus = 'PENDENTE';
        if (isPago) { bgStatus = '#dcfce7'; colorStatus = '#15803d'; borderStatus = '#86efac'; iconStatus = 'fa-check-circle'; lblStatus = 'PAGO'; }
        else if (isIsento) { bgStatus = '#e0f2fe'; colorStatus = '#0369a1'; borderStatus = '#bae6fd'; iconStatus = 'fa-handshake'; lblStatus = 'ISENTO'; }
        
        let btnAcao = '';
        if (!isApproved) {
            btnAcao = `<button class="btn-mini-adm" style="background:#009b3a; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="aprovarInscricao('${a.cpf}', '${a.evtIdInsc}', '${a.cat}', this)"><i class="fas fa-check"></i> APROVAR</button>
                       <button class="btn-mini-adm" style="background:#0284c7; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="isentarInscricao('${a.cpf}', '${a.evtIdInsc}', '${a.cat}', this)"><i class="fas fa-handshake"></i> ISENTAR</button>`;
        } else {
            btnAcao = `<button class="btn-mini-adm" style="background:#d65a00; flex:1; font-weight:bold; padding:8px 0; margin:0;" onclick="estornarInscricao('${a.cpf}', '${a.evtIdInsc}', '${a.cat}')"><i class="fas fa-undo"></i> ESTORNAR</button>`;
        }
            
        const wppBtn = a.tel ? `<button class="btn-mini-adm" style="background:#25D366; width:45px; margin:0;" onclick="openWhatsApp('${a.tel}', 'Olá ${a.nome}, vimos sua inscrição na etapa...')"><i class="fab fa-whatsapp" style="font-size:14px;"></i></button>` : '';

        return `
        <div class="adm-card" style="display:flex; flex-direction:column; gap:8px; border: 2px solid ${isApproved ? (isIsento ? '#bae6fd' : '#bbf7d0') : '#cbd5e1'}; padding: 12px; border-radius: 8px; margin-bottom: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); background: ${isApproved ? (isIsento ? '#f0f9ff' : '#f0fdf4') : '#ffffff'};">
            <div style="display:flex; justify-content:space-between; align-items:start;">
                <div>
                    <div style="font-weight:900; font-size:14px; color:var(--pe-blue); text-transform:uppercase;">${a.nome} <span class="badge-city" style="vertical-align:middle;">${a.city}-${a.uf}</span></div>
                    <div style="margin-top:6px; display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                        <span style="background:${bgStatus}; color:${colorStatus}; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; border:1px solid ${borderStatus};"><i class="fas ${iconStatus}"></i> ${lblStatus}</span>
                        <span class="badge-cat" style="margin:0; ${a.cat.includes('EXTRA') ? 'background:#fffbeb; color:#b45309; border-color:#fde68a;' : ''}">${a.cat}</span>
                        ${isGeral ? `<span style="background:#e2e8f0; color:#334155; font-size:10px; padding:3px 6px; border-radius:4px; font-weight:bold; border:1px solid #cbd5e1;"><i class="fas fa-flag-checkered"></i> ${a.evtName}</span>` : ''}
                    </div>
                </div>
                <div style="text-align:right;">
                    <b style="font-family:monospace; font-size:14px; background:#f1f5f9; padding:4px 6px; border-radius:6px; border:1px solid #e2e8f0; color:#1e293b;">R$ ${a.valDisplay}</b>
                    <div style="font-size:10px; color:#64748b; margin-top:4px; font-weight:bold;">${new Date(a.date).toLocaleDateString('pt-BR')}</div>
                </div>
            </div>
            <div class="adm-placa-row">
                <label class="adm-placa-label"><i class="fas fa-hashtag"></i> PLACA DO ATLETA</label>
                <input class="adm-placa-input" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="6" value="${String(a.placa || '').replace(/[^0-9]/g, '')}" placeholder="Ex.: 125" aria-label="Número da placa">
                <button class="btn-mini-adm adm-placa-save" onclick="salvarPlacaInscricao('${a.cpf}', '${a.evtIdInsc}', this)"><i class="fas fa-save"></i> SALVAR PLACA</button>
            </div>
            <div style="display:flex; gap:5px; border-top:1px dashed #e2e8f0; padding-top:10px; margin-top:4px;">
                ${wppBtn}
                ${btnAcao}
                <button class="btn-mini-adm" style="background:var(--pe-red); color:white; width:45px; margin:0;" onclick="removerInscricao('${a.cpf}', '${a.evtIdInsc}', '${a.cat}')"><i class="fas fa-trash"></i></button>
            </div>
        </div>`;
    }).join('');
};

window.isentarInscricao = function(cpf, evtId, cat, botaoAcao = null) {
    if (!canManageEvent(evtId)) return toast("SEM PERMISSÃO NESTE EVENTO", "error");
    showConfirm("ISENTAR INSCRIÇÃO?", "Deseja isentar o pagamento e aprovar este atleta?", '<i class="fas fa-handshake" style="color:#0284c7"></i>', async function(res) {
        if(res) {
            const athlete = db.users.find(user => user.cpf === cpf);
            if (athlete?.inscricoes) {
                const iIdx = athlete.inscricoes.findIndex(i => String(i.id) === String(evtId) && window.normalizeCatName(i.extraCat || athlete.cat).replace(" (EXTRA)", "") === cat.replace(" (EXTRA)", ""));
                
                if(iIdx > -1) {
                    if (!salvarPlacaNoAtoDaAprovacao(cpf, evtId, botaoAcao, false)) return;
                    athlete.inscricoes[iIdx].status = 'ISENTO';
                    if (!await saveDB('users')) return;
                    window.logAction(`Isentou a inscrição de ${athlete.nome} (Cat: ${cat}) no evento ID: ${evtId}`);
                    window.enviarNotificacao(`Sua inscrição foi ISENTA na categoria ${cat}. Acelera!`, 'USER', cpf, evtId);
                    
                    try {
                        if (database && athlete.fcmToken) {
                            database.ref('push_queue').push({
                                token: athlete.fcmToken,
                                title: "Inscrição Isenta! 🤝",
                                body: `Sua inscrição na categoria ${cat} foi isenta pela organização.`,
                                status: "pending",
                                timestamp: Date.now()
                            });
                        }
                    } catch (pushError) {}
                    
                    toast("INSCRIÇÃO ISENTA!", "success");
                    renderInscriptions();
                } else {
                    toast("ERRO: Inscrição não encontrada.", "error");
                }
            }
        }
    });
};

window.filterFinList = function(status) {
    currentFilterStatus = status;
    localStorage.setItem('ui_fin-status', status);
    renderInscriptions();
};

window.filtrarAtletasStatus = function() {
    renderInscriptions(); 
};

// FIX APLICADO NO APROVARINSCRIÇÃO: Agora ele faz o .replace(" (EXTRA)", "") nos dois lados da verificação
window.aprovarInscricao = function(cpf, evtId, cat, botaoAcao = null) {
    if (!canManageEvent(evtId)) return toast("SEM PERMISSÃO NESTE EVENTO", "error");
    showConfirm("APROVAR INSCRIÇÃO?", "Confirmar o recebimento do pagamento e liberar o atleta?", '<i class="fas fa-check-circle" style="color:#009b3a"></i>', async function(res) {
        if(res) {
            const athlete = db.users.find(user => user.cpf === cpf);
            if (athlete?.inscricoes) {
                const iIdx = athlete.inscricoes.findIndex(i => String(i.id) === String(evtId) && window.normalizeCatName(i.extraCat || athlete.cat).replace(" (EXTRA)", "") === cat.replace(" (EXTRA)", ""));
                
                if(iIdx > -1) {
                    if (!salvarPlacaNoAtoDaAprovacao(cpf, evtId, botaoAcao, false)) return;
                    athlete.inscricoes[iIdx].status = 'CONFIRMADO';
                    if (!await saveDB('users')) return;
                    const author = loggedUser?.nome || "Organização";
                    window.logAction(`Aprovou a inscrição de ${athlete.nome} (Cat: ${cat}) no evento ID: ${evtId}`);
                    window.enviarNotificacao(`✅ Seu pagamento foi aprovado! Inscrição confirmada na categoria ${cat}.`, 'USER', cpf, evtId);
                    window.enviarNotificacao(`✅ O(a) org. ${author} APROVOU a inscrição de ${athlete.nome} (${cat}).`, 'ADMIN', null, evtId);
                    
                    try {
                        if (database && athlete.fcmToken) {
                            database.ref('push_queue').push({
                                token: athlete.fcmToken,
                                title: "Inscrição Aprovada! 🚵‍♂️",
                                body: `Sua inscrição na categoria ${cat} foi confirmada pela organização.`,
                                status: "pending",
                                timestamp: Date.now()
                            });
                        }
                    } catch (pushError) {
                        console.log("Notificação Push em background ignorada para não travar a aprovação:", pushError);
                    }
                    
                    toast("INSCRIÇÃO APROVADA!", "success");
                    renderInscriptions();
                } else {
                    toast("ERRO: Inscrição não encontrada no banco.", "error");
                }
            }
        }
    });
};

window.estornarInscricao = function(cpf, evtId, cat) {
    if(!isSuperAdmin(loggedUser) && loggedUser.role !== 'ORGANIZER') return toast("SEM PERMISSÃO", "error");
    showConfirm("VOLTAR PARA PENDENTE?", "Deseja remover a confirmação de pagamento deste atleta?", '<i class="fas fa-undo" style="color:#d50000"></i>', async function(res) {
        if(res) {
            const athlete = db.users.find(user => user.cpf === cpf);
            if (athlete?.inscricoes) {
                const iIdx = athlete.inscricoes.findIndex(i => String(i.id) === String(evtId) && window.normalizeCatName(i.extraCat || athlete.cat).replace(" (EXTRA)", "") === cat.replace(" (EXTRA)", ""));
                
                if(iIdx > -1) {
                    athlete.inscricoes[iIdx].status = 'PENDENTE';
                    if (!await saveDB('users')) return;
                    const author = loggedUser?.nome || "Organização";
                    window.logAction(`Estornou a inscrição de ${athlete.nome} (Cat: ${cat}) no evento ID: ${evtId} para PENDENTE`);
                    dispararPushAtleta(cpf, "Inscrição Pendente ⚠️", "Sua inscrição voltou para o status pendente (Estorno).");
                    
                    toast("INSCRIÇÃO ESTORNADA!");
                    renderInscriptions();
                } else {
                    toast("ERRO: Inscrição não encontrada no banco.", "error");
                }
            }
        }
    });
};

window.removerInscricao = function(cpf, evtId, cat) {
    if(!isSuperAdmin(loggedUser) && loggedUser.role !== 'ORGANIZER') return toast("SEM PERMISSÃO", "error");
    showConfirm("APAGAR INSCRIÇÃO?", "Esta ação removerá completamente a inscrição do atleta neste evento.", '<i class="fas fa-trash" style="color:#d50000"></i>', async function(res) {
        if(res) {
            const athlete = db.users.find(user => user.cpf === cpf);
            if (athlete?.inscricoes) {
                const iIdx = athlete.inscricoes.findIndex(i => String(i.id) === String(evtId) && window.normalizeCatName(i.extraCat || athlete.cat).replace(" (EXTRA)", "") === cat.replace(" (EXTRA)", ""));
                
                if(iIdx > -1) {
                    athlete.inscricoes.splice(iIdx, 1);
                    if (!await saveDB('users')) return;
                    const author = loggedUser?.nome || "Organização";
                    window.logAction(`Apagou a inscrição de ${athlete.nome} (Cat: ${cat}) no evento ID: ${evtId}`);
                    dispararPushAtleta(cpf, "Inscrição Excluída ❌", "Sua inscrição na etapa foi removida pela organização.");
                    
                    toast("INSCRIÇÃO APAGADA!");
                    renderInscriptions();
                } else {
                    toast("ERRO: Inscrição não encontrada no banco.", "error");
                }
            }
        }
    });
};

// ==========================================================
// PUBLICAÇÃO DA ORDEM DE LARGADA + PUSH PARA ATLETAS
// ==========================================================
window.atualizarBotaoPublicacaoOrdem = function() {

    const btn =
        document.getElementById(
            'btn-publish-start-list'
        );


    if (!btn) {
        return;
    }


    const selectEvento =
        document.getElementById(
            'adm-res-evt'
        );


    const evtId =
        selectEvento
            ? selectEvento.value
            : '';


    const evt =
        evtId
            ? db.events.find(
                e =>
                    String(e.id) ===
                    String(evtId)
            )
            : null;


    // Nenhum evento selecionado.
    if (!evt) {

        btn.disabled = true;

        btn.style.opacity =
            '0.55';

        btn.style.background =
            '#7c3aed';

        btn.innerHTML =
            '<i class="fas fa-bullhorn"></i> PUBLICAR ORDEM';

        btn.title =
            'Selecione primeiro uma etapa';

        return;
    }


    btn.disabled = false;

    btn.style.opacity =
        '1';


    // ===============================================
    // JÁ PUBLICADA
    // ===============================================
    if (
        evt.startListPublished ===
        true
    ) {

        btn.style.background =
            '#dc3545';

        btn.innerHTML =
            '<i class="fas fa-eye-slash"></i> DESPUBLICAR ORDEM';

        btn.title =
            'Bloquear novamente a visualização da ordem de largada';

    } else {

        // ===========================================
        // AINDA BLOQUEADA
        // ===========================================
        btn.style.background =
            '#7c3aed';

        btn.innerHTML =
            '<i class="fas fa-bullhorn"></i> PUBLICAR ORDEM';

        btn.title =
            'Liberar a ordem e avisar atletas pagos/confirmados ou isentos';
    }
};


// ==========================================================
// PUBLICAR OU DESPUBLICAR
// ==========================================================
window.alternarPublicacaoOrdemLargada = function() {

    const selectEvento =
        document.getElementById(
            'adm-res-evt'
        );


    const evtId =
        selectEvento
            ? selectEvento.value
            : '';


    if (!evtId) {

        return toast(
            'SELECIONE UM EVENTO PRIMEIRO!',
            'error'
        );
    }


    if (
        !canManageEvent(evtId)
    ) {

        return toast(
            'VOCÊ NÃO TEM PERMISSÃO NESTE EVENTO',
            'error'
        );
    }


    const evtIdx =
        db.events.findIndex(
            e =>
                String(e.id) ===
                String(evtId)
        );


    if (evtIdx < 0) {

        return toast(
            'Evento não encontrado.',
            'error'
        );
    }


    const evt =
        db.events[evtIdx];


    // ======================================================
    // SE JÁ ESTIVER PUBLICADA → DESPUBLICAR
    // ======================================================
    if (
        evt.startListPublished ===
        true
    ) {

        showConfirm(

            'DESPUBLICAR ORDEM?',

            `
                A ordem de largada de
                <b>${evt.t}</b>
                ficará bloqueada novamente para os atletas.
                <br><br>
                Deseja continuar?
            `,

            '<i class="fas fa-eye-slash" style="color:#dc3545"></i>',

            function(res) {

                if (!res) {
                    return;
                }


                db.events[evtIdx]
                    .startListPublished =
                    false;


                db.events[evtIdx]
                    .startListPublishedAt =
                    null;


                saveDB(
                    'events'
                );


                if (
                    typeof window.logAction ===
                    'function'
                ) {

                    window.logAction(
                        `Despublicou a ordem de largada do evento ${evt.t} (ID: ${evt.id})`
                    );
                }


                window
                    .atualizarBotaoPublicacaoOrdem();


                toast(
                    'ORDEM DE LARGADA DESPUBLICADA!'
                );
            }
        );


        return;
    }


    // ======================================================
    // LOCALIZA APENAS ATLETAS PAGOS/CONFIRMADOS OU ISENTOS
    // ======================================================
    const atletasElegiveis =
        (db.users || []).filter(
            u =>

                (u.inscricoes || [])
                    .some(
                        i =>

                            String(i.id) ===
                                String(evtId) &&

                            (
                                i.status ===
                                    'CONFIRMADO' ||

                                i.status ===
                                    'ISENTO'
                            )
                    )
        );


    if (
        atletasElegiveis.length ===
        0
    ) {

        return toast(
            'NENHUM ATLETA PAGO/CONFIRMADO OU ISENTO NESTA ETAPA.',
            'error'
        );
    }


    // ======================================================
    // CONFIRMAÇÃO ANTES DE ENVIAR PUSH
    // ======================================================
    showConfirm(

        'PUBLICAR ORDEM DE LARGADA?',

        `
            A ordem de
            <b>${evt.t}</b>
            será liberada para
            <b>${atletasElegiveis.length} atleta(s)</b>
            com inscrição paga/confirmada ou isenta.

            <br><br>

            Os atletas que ativaram as notificações
            receberão um aviso no celular.
        `,

        '<i class="fas fa-bullhorn" style="color:#7c3aed"></i>',

        function(res) {

            if (!res) {
                return;
            }


            // ===============================================
            // PUBLICA
            // ===============================================
            db.events[evtIdx]
                .startListPublished =
                true;


            db.events[evtIdx]
                .startListPublishedAt =
                new Date()
                    .toISOString();


            saveDB(
                'events'
            );


            const titulo =
                '🏁 Ordem de Largada Disponível!';


            const mensagem =
                `A ordem de largada da etapa "${evt.t}" já foi publicada. Abra o DH-ND para conferir sua categoria e posição.`;


            // Evita mandar duas vezes para o mesmo celular.
            const tokensEnviados =
                new Set();


            atletasElegiveis.forEach(
                atleta => {


                    // =======================================
                    // SININHO INTERNO DO APP
                    // =======================================
                    if (
                        typeof window.enviarNotificacao ===
                        'function'
                    ) {

                        window.enviarNotificacao(
                            mensagem,
                            'USER',
                            atleta.cpf,
                            evtId
                        );
                    }


                    // =======================================
                    // PUSH FCM
                    // =======================================
                    if (
                        database &&
                        atleta.fcmToken &&
                        !tokensEnviados.has(
                            atleta.fcmToken
                        )
                    ) {

                        tokensEnviados.add(
                            atleta.fcmToken
                        );


                        database
                            .ref(
                                'push_queue'
                            )
                            .push({

                                token:
                                    atleta.fcmToken,

                                title:
                                    titulo,

                                body:
                                    mensagem,

                                status:
                                    'pending',

                                timestamp:
                                    Date.now()

                            });
                    }

                }
            );


            // ===============================================
            // AUDITORIA
            // ===============================================
            if (
                typeof window.logAction ===
                'function'
            ) {

                window.logAction(
                    `Publicou a ordem de largada do evento ${evt.t} para ${atletasElegiveis.length} atleta(s) (ID: ${evt.id})`
                );
            }


            window
                .atualizarBotaoPublicacaoOrdem();


            toast(
                `ORDEM PUBLICADA! ${tokensEnviados.size} PUSH(ES) ENVIADO(S).`,
                'success'
            );

        }
    );
};

// ==========================================================
// FUNÇÃO PARA IMPRIMIR ORDEM DE LARGADA (PAINEL RESULTADOS)
// ==========================================================
window.imprimirOrdemLargadaGeral = function() {
    const evtId = document.getElementById('adm-res-evt').value;
    if (!evtId || evtId === "") return toast("SELECIONE UM EVENTO PRIMEIRO!", "error");
    
    const evt = db.events.find(e => String(e.id) === String(evtId));
    if (!evt) return toast("Evento não encontrado.", "error");

    let inscritos = [];
    const qualifyFor = window.DHNDCategories.qualifyResults(evtId, db.tempos, window.normalizeCatName);
    db.users.forEach(u => {
        if (u.inscricoes && u.inscricoes.length > 0) {
            u.inscricoes.forEach(i => {
                if (
    String(i.id) === String(evtId) &&
    (
        i.status === 'CONFIRMADO' ||
        i.status === 'ISENTO'
    )
) {
                    let cat = window.normalizeCatName(i.extraCat || u.cat);
                    
                    inscritos.push({
                        nome: u.nome,
                        city: u.city,
                        uf: u.uf || 'PE',
                        cat: cat,
                        num: getPlacaAtletaEvento(u, evtId),
                        qTime: qualifyFor(u.cpf, cat)
                    });
                }
            });
        }
    });
    
    if (inscritos.length === 0) return toast("Nenhum atleta confirmado neste evento.", "error");
    
    let cats = [...new Set(inscritos.map(a => a.cat))];
    
    cats.sort(comparePublicCategories);

    let html = `<html><head><title>Ordem de Largada - ${evt.t}</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 0; padding: 20px; color: #000; }
        h1 { text-align: center; text-transform: uppercase; margin-bottom: 5px; font-size: 22px; }
        h2 { text-align: center; font-size: 14px; margin-top: 0; margin-bottom: 20px; color: #555; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
        th, td { border: 1px solid #000; padding: 8px; text-align: left; font-size: 12px; text-transform: uppercase; }
        th { background-color: #eee; font-weight: bold; }
        .cat-title { background-color: #333; color: #fff; padding: 8px; font-weight: bold; font-size: 14px; margin-bottom: 0; margin-top: 15px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .print-btn { display: block; margin: 0 auto 20px auto; padding: 12px 24px; background: #ff9800; color: #fff; border: none; font-weight: bold; cursor: pointer; border-radius: 6px; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }
        .footer { text-align: center; margin-top: 30px; font-size: 10px; color: #999; }
        @media print { 
            .print-btn { display: none !important; } 
            .cat-title { background-color: #333 !important; color: #fff !important; }
        }
    </style></head><body>
    <button class="print-btn" onclick="window.print()">🖨️ IMPRIMIR ORDEM DE LARGADA</button>
    <h1>${evt.t}</h1>
    <h2>ORDEM DE LARGADA OFICIAL</h2>`;
    
    cats.forEach(cat => {
        let pilotos = inscritos.filter(a => a.cat === cat);
        
        pilotos.sort((a, b) => window.DHNDCategories.compareQualifyStart(a.qTime, b.qTime) || a.nome.localeCompare(b.nome, 'pt-BR'));

        html += `<div class="cat-title">${cat} <span style="float: right; font-size: 11px; margin-top: 2px;">(${pilotos.length} atletas)</span></div>
        <table>
            <thead><tr>
                <th style="width: 40px; text-align: center;">ORD.</th>
                <th style="width: 60px; text-align: center;">PLACA</th>
                <th>NOME DO ATLETA</th>
                <th>CIDADE/UF</th>
                <th style="width: 100px; text-align: center;">QUALIFY</th>
                <th style="width: 120px; text-align: center;">TEMPO OFICIAL</th>
            </tr></thead>
            <tbody>`;
        
        pilotos.forEach((p, idx) => {
            const qDisp = p.qTime;
            html += `<tr>
                <td style="text-align: center; font-weight: bold; font-size: 14px;">${idx + 1}º</td>
                <td style="text-align: center; font-weight: bold; font-size: 14px; color: #d50000;">${p.num}</td>
                <td style="font-weight: bold; font-size: 13px;">${p.nome}</td>
                <td>${p.city}-${p.uf}</td>
                <td style="text-align: center; font-family: monospace; color:#666;">${qDisp}</td>
                <td></td>
            </tr>`;
        });
        html += `</tbody></table>`;
    });

    html += `<div class="footer">Gerado pelo Sistema DH-ND • ${new Date().toLocaleString('pt-BR')}</div></body></html>`;

    let printWin = window.open('', '_blank');
    printWin.document.write(html);
    printWin.document.close();
    setTimeout(() => { printWin.focus(); }, 250);
};

window.solicitarPermissaoPush = async function() {

    console.log("[PUSH] Iniciando sistema de notificações...");

    try {

        // 1. Verifica compatibilidade
        if (!("Notification" in window)) {
            console.warn("[PUSH] Navegador não suporta Notification API.");
            return false;
        }

        if (!("serviceWorker" in navigator)) {
            console.warn("[PUSH] Navegador não suporta Service Worker.");
            return false;
        }

        if (typeof firebase === "undefined" || !firebase.messaging) {
            console.warn("[PUSH] Firebase Messaging não foi carregado.");
            return false;
        }

        // 2. Verifica / solicita permissão
        let permission = Notification.permission;

        if (permission === "default") {
            console.log("[PUSH] Solicitando permissão...");
            permission = await Notification.requestPermission();
        }

        if (permission !== "granted") {
            console.warn("[PUSH] Permissão não concedida:", permission);
            return false;
        }

        console.log("[PUSH] Permissão concedida.");

        // 3. Registra o MESMO service worker usado pelo PWA e pelo FCM
        const registration =
            await navigator.serviceWorker.register("./sw.js",{updateViaCache:'none'});

        await navigator.serviceWorker.ready;

        console.log("[PUSH] Service Worker pronto:", registration.scope);

        // 4. Inicializa Firebase Messaging
        const messaging = firebase.messaging();

        // 5. Obtém token FCM
        const token = await messaging.getToken({
            vapidKey:
                "BOyOBCDy_sTvkuUE18CsXv7juuSuRMsC02NdKKve4KpQBSXqfQKjjyOVhSWYxeQ9KheuBahkbTOu_DfQYXH_PfE",
            serviceWorkerRegistration: registration
        });

        if (!token) {
            console.warn("[PUSH] Firebase não retornou token.");
            return false;
        }

        console.log("[PUSH] Token FCM recebido.");

        // 6. Salva token no cadastro do usuário
        if (loggedUser) {

            const cpfAtual = cleanCPF(loggedUser.cpf);

            const uIdx = db.users.findIndex(
                u => u && cleanCPF(u.cpf) === cpfAtual
            );

            if (uIdx > -1) {

                if (db.users[uIdx].fcmToken !== token) {

                    db.users[uIdx].fcmToken = token;
                    if (await saveDB("users", {quiet:true})) {
                        if (loggedUser && cleanCPF(loggedUser.cpf) === cpfAtual) {
                            loggedUser.fcmToken = token;
                            updateSessionStorage();
                        }
                        console.log("[PUSH] Token salvo no usuário.");
                    }
                }
            }
        }

        // ==================================================
        // 7. NOTIFICAÇÃO COM O APP ABERTO
        // ==================================================

        if (!window.__dhpeForegroundPushConfigured) {

            window.__dhpeForegroundPushConfigured = true;

            messaging.onMessage(async (payload) => {

                console.log(
                    "[PUSH] Mensagem recebida com app aberto:",
                    payload
                );

                const titulo =
                    payload?.notification?.title ||
                    payload?.data?.title ||
                    "DH-ND";

                const corpo =
                    payload?.notification?.body ||
                    payload?.data?.body ||
                    "Você recebeu uma nova notificação.";

                // Sininho/toast interno
                if (typeof toast === "function") {
                    toast(`🔔 ${titulo}`);
                }

                // Atualiza o selo interno
                if (typeof window.atualizarBadgeNotificacoes === "function") {
                    window.atualizarBadgeNotificacoes();
                }

                // POPUP NATIVO mesmo com o site aberto
                try {

                    const reg =
                        await navigator.serviceWorker.ready;

                    await reg.showNotification(titulo, {
                        body: corpo,
                        icon: "./logo.png",
                        badge: "./logo.png",
                        tag: "dhpe-" + Date.now(),
                        renotify: true,
                        vibrate: [200, 100, 200],
                        data: {
                            url: window.location.origin + window.location.pathname
                        }
                    });

                    console.log(
                        "[PUSH] Popup exibido com o app aberto."
                    );

                } catch (popupError) {

                    console.error(
                        "[PUSH] Erro ao mostrar popup:",
                        popupError
                    );
                }
            });
        }

        console.log("[PUSH] Sistema configurado com sucesso.");

        return true;

    } catch (err) {

        console.error(
            "[PUSH] ERRO NA CONFIGURAÇÃO:",
            err
        );

        return false;
    }
};

// ==========================================
// MOTOR DE NOTIFICAÇÕES PREMIUM E LIMPEZA
// ==========================================

// 1. Disparo individual (Atletas)
function dispararPushAtleta(cpfDestino, tituloPremium, mensagemPremium) {
    try {
        const atleta = db.users.find(u => u.cpf === cpfDestino);
        if (atleta && atleta.fcmToken && typeof database !== 'undefined') {
            database.ref('push_queue').push({
                token: atleta.fcmToken,
                title: tituloPremium,
                body: mensagemPremium,
                status: "pending",
                timestamp: Date.now()
            });
        }
    } catch (e) {
        console.log("Erro ao disparar push:", e);
    }
}

// 2. Disparo Geral (Todos)
function dispararPushGeral(tituloPremium, mensagemPremium) {
    try {
        if (typeof database !== 'undefined') {
            db.users.forEach(atleta => {
                if (atleta.fcmToken) {
                    database.ref('push_queue').push({
                        token: atleta.fcmToken,
                        title: tituloPremium,
                        body: mensagemPremium,
                        status: "pending",
                        timestamp: Date.now()
                    });
                }
            });
        }
    } catch (e) {
        console.log("Erro ao disparar push geral:", e);
    }
}

// 3. Limpar Notificações PREMIUM (Mim ou Todos)
window.limparNotificacoesPremium = function(modo) {
    if (!loggedUser) return;
    
    let title = modo === 'TODOS' ? "APAGAR PARA TODOS?" : "APAGAR MINHAS MENSAGENS?";
    let msg = modo === 'TODOS' ? "Isso apagará o histórico de notificações de <b>TODOS OS USUÁRIOS</b> do sistema. Confirma a exclusão global?" : "Deseja limpar a sua lixeira pessoal? Isso não afeta o painel dos outros.";
    let icon = '<i class="fas ' + (modo === 'TODOS' ? 'fa-globe' : 'fa-trash-alt') + '" style="color:var(--pe-red)"></i>';

    showConfirm(title, msg, icon, function(res) {
        if(res) {
            if (modo === 'TODOS') {
                if (!isSuperAdmin(loggedUser)) return toast("APENAS SUPER ADMIN", "error");
                db.notifications = [];
                toast("Lixeira global esvaziada!");
            } else {
                let minhasNotificacoes = window.obterMinhasNotificacoes();
                if (minhasNotificacoes.length === 0) return toast("Sua lista já está vazia.");
                
                minhasNotificacoes.forEach(n => {
                    const idx = db.notifications.findIndex(x => x.id === n.id);
                    if (idx > -1) {
                        if (!db.notifications[idx].deletedBy) db.notifications[idx].deletedBy = [];
                        if (!db.notifications[idx].deletedBy.includes(loggedUser.cpf)) {
                            db.notifications[idx].deletedBy.push(loggedUser.cpf);
                        }
                    }
                });
                toast("Suas notificações foram apagadas!");
            }
            saveDB('notifications');
            window.abrirNotificacoes();
            window.atualizarBadgeNotificacoes();
        }
    });
};

// 4. Limpar Auditoria PREMIUM Inteligente
window.limparAuditoriaOrganizador = function() {
    const filterSelect = document.getElementById('adm-audit-filter');
    const authorTarget = filterSelect ? filterSelect.value : 'ALL';

    if (authorTarget === 'ALL') {
        showConfirm("APAGAR AUDITORIA GERAL?", "ATENÇÃO: Tem certeza que deseja apagar o histórico de <b>TODOS</b> os organizadores?", '<i class="fas fa-exclamation-triangle" style="color:var(--pe-red)"></i>', function(res) {
            if(res) {
                db.auditLog = [];
                saveDB('auditLog');
                renderAuditLog();
                toast("Auditoria geral limpa com sucesso!");
            }
        });
    } else {
        showConfirm("APAGAR REGISTROS?", `Deseja apagar todo o histórico apenas de <b>${authorTarget}</b>?`, '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', function(res) {
            if(res) {
                db.auditLog = db.auditLog.filter(log => log.author !== authorTarget);
                saveDB('auditLog');
                renderAuditLog();
                toast(`Histórico de ${authorTarget} apagado!`);
            }
        });
    }
};
// ==========================================
// 5. DISPARO DE PUSH PARA EQUIPE (ALVO INTELIGENTE)
// ==========================================
window.dispararPushParaEquipe = function(evtId, titulo, mensagem) {
    try {
        if (typeof database !== 'undefined' && db.users) {
            db.users.forEach(u => {
                let temPermissao = false;
                
                // 1. É Super Admin ou Admin Geral? Recebe tudo.
                if (window.isSuperAdmin(u) || u.role === 'ADMIN') {
                    temPermissao = true;
                } 
                // 2. É Organizador? Só recebe se o ID do evento estiver na lista dele.
                else if (u.role === 'ORGANIZER' && u.allowedEvts && u.allowedEvts.includes(String(evtId))) {
                    temPermissao = true;
                }

                // 3. Tem permissão e tem o token salvo no celular? Envia pra fila!
                if (temPermissao && u.fcmToken) {
                    database.ref('push_queue').push({
                        token: u.fcmToken,
                        title: titulo,
                        body: mensagem,
                        status: "pending",
                        timestamp: Date.now()
                    });
                }
            });
        }
    } catch (e) {
        console.log("Erro ao disparar push para a equipe:", e);
    }
};


// ==========================================================
// MÓDULO X1 (DUELOS E APOSTAS)
// ==========================================================

window.abrirModalCriarX1 = function() {
    if(!loggedUser) return toast("FAÇA LOGIN PARA DESAFIAR", "error");
    const select = document.getElementById('x1-evt-select');
    let html = '<option value="">1º SELECIONE A ETAPA...</option>';
    
    // Mostra apenas etapas com status ABERTO ('OPEN')
    db.events.forEach(e => { 
        if(e.status === 'OPEN') html += `<option value="${e.id}">${e.t}</option>`; 
    });
    
    select.innerHTML = html;
    document.getElementById('x1-search-opponent').value = '';
    document.getElementById('x1-opponent-list').style.display = 'none';
    document.getElementById('x1-opponent-cpf').value = '';
    document.getElementById('x1-opponent-display').value = '';
    document.getElementById('x1-bet-value').value = '';
    document.getElementById('x1-adv-seconds').value = '';
    document.getElementById('x1-adv-to').value = 'OPPONENT';
    openModal('modal-criar-x1');
};

window.buscarAdversarioX1 = function() {
    const term = document.getElementById('x1-search-opponent').value.toUpperCase();
    const list = document.getElementById('x1-opponent-list');
    if(term.length < 3) { list.style.display = 'none'; return; }
    
    let found = db.users.filter(u => u.cpf !== loggedUser.cpf && ((u.nome && u.nome.includes(term)) || (u.city && u.city.toUpperCase().includes(term))));
    
    if(found.length > 0) {
        list.style.display = 'block';
        list.innerHTML = found.map(u => `<div class="smart-item" style="padding:10px; border-bottom:1px solid #eee; cursor:pointer;" onclick="selecionarAdversarioX1('${u.cpf}', '${u.nome}')"><b>${u.nome}</b> <span class="badge-city">${u.city}</span><br><span style="font-size:9px; color:#666">${window.DHNDCategories.categoryLabel(u.cat)}</span></div>`).join('');
    } else {
        list.style.display = 'none';
    }
};

window.selecionarAdversarioX1 = function(cpf, nome) {
    document.getElementById('x1-opponent-cpf').value = cpf;
    document.getElementById('x1-opponent-display').value = nome;
    document.getElementById('x1-opponent-list').style.display = 'none';
    document.getElementById('x1-search-opponent').value = '';
};

window.enviarDesafioX1 = function() {
    const evtId = document.getElementById('x1-evt-select').value;
    const oppCpf = document.getElementById('x1-opponent-cpf').value;
    const betVal = parseFloat(document.getElementById('x1-bet-value').value);
    
    // Captura Vantagem (Permitindo tempo quebrado, ex: 0.30)
    const advSec = parseFloat(document.getElementById('x1-adv-seconds').value) || 0;
    const advTo = document.getElementById('x1-adv-to').value;
    const advCpf = advSec > 0 ? (advTo === 'ME' ? loggedUser.cpf : oppCpf) : null;
    
    if(!evtId || !oppCpf || isNaN(betVal) || betVal <= 0) return toast("PREENCHA TODOS OS CAMPOS CORRETAMENTE", "error");
    
    const opp = db.users.find(u => u.cpf === oppCpf);
    const evt = db.events.find(e => String(e.id) === String(evtId));
    
    const duel = {
        id: 'x1_' + Date.now(), evtId: evtId,
        challengerCpf: loggedUser.cpf, challengerName: loggedUser.nome,
        challengedCpf: oppCpf, challengedName: opp.nome,
        betValue: betVal, 
        advantageSec: advSec, advantageCpf: advCpf,
        status: 'PENDENTE_RESPOSTA', 
        feeChallengerPaid: false, feeChallengedPaid: false,
        winnerCpf: null, date: new Date().toISOString()
    };
    
    db.x1_duels.push(duel);
    saveDB('x1_duels');
    
    let textPush = `🔥 DESAFIO X1! ${loggedUser.nome} apostou R$ ${betVal} na etapa ${evt.t}. Vai arregar?`;
    window.enviarNotificacao(textPush, 'USER', oppCpf, evtId);
    if(typeof dispararPushAtleta === 'function') dispararPushAtleta(oppCpf, "🔥 DESAFIO X1 RECEBIDO!", textPush);
    
    fecharModal('modal-criar-x1');
    toast("🔥 DESAFIO LANÇADO COM SUCESSO!", "success");
    renderContent('x1');
};

window.renderX1List = function(filterStatus = 'ALL') {
    const container = document.getElementById('list-x1-duels');
    if(!container) return;
    
    window.calcularVencedoresX1();
    
    let duels = db.x1_duels || [];
    
    if(filterStatus === 'PENDENTES') {
        duels = duels.filter(d => (d.challengerCpf === loggedUser?.cpf || d.challengedCpf === loggedUser?.cpf) && (d.status === 'PENDENTE_RESPOSTA' || d.status === 'AGUARDANDO_TAXAS'));
    } else if(filterStatus === 'ATIVOS') {
        duels = duels.filter(d => d.status === 'ATIVO');
    } else if(filterStatus === 'CONCLUIDOS') {
        duels = duels.filter(d => d.status === 'CONCLUIDO' || d.status === 'ARREGOU');
    }
    
    duels.sort((a,b) => new Date(b.date) - new Date(a.date));
    
    if(duels.length === 0) {
        container.innerHTML = '<div style="padding:20px; text-align:center; color:#94a3b8; font-weight:bold;">Nenhum combate encontrado.</div>';
        return;
    }
    
    container.innerHTML = duels.map(d => {
        const evt = db.events.find(e => String(e.id) === String(d.evtId));
        const evtName = evt ? evt.t : 'Etapa Desconhecida';
        
        let statusBadge = '';
        if(d.status === 'PENDENTE_RESPOSTA' || d.status === 'AGUARDANDO_TAXAS') statusBadge = `<span class="x1-status-badge x1-status-pendente">PENDENTE</span>`;
        if(d.status === 'ATIVO') statusBadge = `<span class="x1-status-badge x1-status-ativo"><i class="fas fa-fire"></i> ATIVO (PAGOS)</span>`;
        if(d.status === 'CONCLUIDO') statusBadge = `<span class="x1-status-badge x1-status-concluido"><i class="fas fa-trophy"></i> CONCLUÍDO</span>`;
        if(d.status === 'ARREGOU') statusBadge = `<span class="x1-status-badge x1-status-arregou"><i class="fas fa-chicken"></i> ARREGOU</span>`;
        
        let t1 = '--:--.---'; let t2 = '--:--.---';
        let color1 = ''; let color2 = '';
        
        if(d.status === 'CONCLUIDO' || d.status === 'ATIVO') {
            const tObj1 = db.tempos.find(t => String(t.evtId) === String(d.evtId) && t.cpf === d.challengerCpf && (t.runType === '1st' || !t.runType));
            if(tObj1) t1 = tObj1.val;
            const tObj2 = db.tempos.find(t => String(t.evtId) === String(d.evtId) && t.cpf === d.challengedCpf && (t.runType === '1st' || !t.runType));
            if(tObj2) t2 = tObj2.val;
        }
        
        // LÓGICA VISUAL DA VANTAGEM NO CRONÔMETRO
        if(d.advantageSec > 0) {
            let m = Math.floor(d.advantageSec / 60).toString().padStart(2, '0');
            let s = Math.floor(d.advantageSec % 60).toString().padStart(2, '0');
            let ms = Math.round((d.advantageSec % 1) * 1000).toString().padStart(3, '0');
            let formattedAdv = `${m}:${s}.${ms}`;

            if(t1 === '--:--.---' && t2 === '--:--.---') {
                if(d.advantageCpf === d.challengerCpf) {
                    t1 = `-${formattedAdv}`; color1 = 'color: #10b981;';
                    t2 = `+${formattedAdv}`; color2 = 'color: #ef4444;';
                } else if(d.advantageCpf === d.challengedCpf) {
                    t2 = `-${formattedAdv}`; color2 = 'color: #10b981;';
                    t1 = `+${formattedAdv}`; color1 = 'color: #ef4444;';
                }
            } else {
                if(d.advantageCpf === d.challengerCpf) t1 += ` <br><span style="color:#10b981; font-size:10px;">(-${d.advantageSec}s vantagem)</span>`;
                if(d.advantageCpf === d.challengedCpf) t2 += ` <br><span style="color:#10b981; font-size:10px;">(-${d.advantageSec}s vantagem)</span>`;
            }
        }

        let winner1 = (d.status === 'CONCLUIDO' && d.winnerCpf === d.challengerCpf) ? `<i class="fas fa-crown x1-winner-crown"></i>` : '';
        let winner2 = (d.status === 'CONCLUIDO' && d.winnerCpf === d.challengedCpf) ? `<i class="fas fa-crown x1-winner-crown"></i>` : '';
        
        // --- BOTÕES DE AÇÃO SEPARADOS POR LADO ---
        let actionP1 = '';
        let actionP2 = '';
        
        if(loggedUser && (d.status === 'PENDENTE_RESPOSTA' || d.status === 'AGUARDANDO_TAXAS')) {
            
            // LADO P1 (DESAFIANTE) - Pode pagar a qualquer momento (botão verde saltando)
            if (d.challengerCpf === loggedUser.cpf) {
                if (!d.feeChallengerPaid) {
                    actionP1 = `<button class="btn-mini-adm btn-jump" style="background:#25D366; width:100%; padding:10px 4px; font-size:11px; box-shadow: 0 4px 10px rgba(0,0,0,0.2);" onclick="abrirModalTaxaX1('${d.id}', 'challenger')"><i class="fab fa-whatsapp"></i> PAGAR PIX</button>`;
                } else {
                    actionP1 = `<div style="margin-top:10px; font-size:11px; color:#15803d; font-weight:bold;"><i class="fas fa-check-circle"></i> PAGO</div>`;
                }
            } else {
                // Visão do P2 olhando para o P1
                if (!d.feeChallengerPaid) {
                    actionP1 = `<div style="margin-top:10px; font-size:10px; color:#f59e0b; font-weight:bold;">AGUARDA PGTO</div>`;
                } else {
                    actionP1 = `<div style="margin-top:10px; font-size:11px; color:#15803d; font-weight:bold;"><i class="fas fa-check-circle"></i> PAGO</div>`;
                }
            }

            // LADO P2 (DESAFIADO) - Responde primeiro. Se já aceitou, pode pagar.
            if (d.challengedCpf === loggedUser.cpf) {
                if (d.status === 'PENDENTE_RESPOSTA') {
                    actionP2 = `<button class="btn-mini-adm btn-jump" style="background:var(--pe-blue); width:100%; padding:10px 4px; font-size:11px; box-shadow: 0 4px 10px rgba(0,0,0,0.2);" onclick="abrirAcaoX1('${d.id}')">🔥 RESPONDER</button>`;
                } else if (d.status === 'AGUARDANDO_TAXAS') {
                    if (!d.feeChallengedPaid) {
                        actionP2 = `<button class="btn-mini-adm btn-jump" style="background:#25D366; width:100%; padding:10px 4px; font-size:11px; box-shadow: 0 4px 10px rgba(0,0,0,0.2);" onclick="abrirModalTaxaX1('${d.id}', 'challenged')"><i class="fab fa-whatsapp"></i> PAGAR PIX</button>`;
                    } else {
                        actionP2 = `<div style="margin-top:10px; font-size:11px; color:#15803d; font-weight:bold;"><i class="fas fa-check-circle"></i> PAGO</div>`;
                    }
                }
            } else {
                // Visão do P1 olhando para o P2
                if (d.status === 'PENDENTE_RESPOSTA') {
                    actionP2 = `<div style="margin-top:10px; font-size:10px; color:#f59e0b; font-weight:bold;">AGUARDA RESPOSTA</div>`;
                } else if (d.status === 'AGUARDANDO_TAXAS') {
                    if (!d.feeChallengedPaid) {
                        actionP2 = `<div style="margin-top:10px; font-size:10px; color:#f59e0b; font-weight:bold;">AGUARDA PGTO</div>`;
                    } else {
                        actionP2 = `<div style="margin-top:10px; font-size:11px; color:#15803d; font-weight:bold;"><i class="fas fa-check-circle"></i> PAGO</div>`;
                    }
                }
            }
        }
        
        let admDeleteBtn = '';
        if(isSuperAdmin(loggedUser)) {
            admDeleteBtn = `<button class="btn-mini-adm" style="background:#d50000; width:100%; padding:8px; margin-top:10px; font-size:10px;" onclick="deletarX1Geral('${d.id}')"><i class="fas fa-trash-alt"></i> APAGAR COMBATE (ADMIN)</button>`;
        }

        // Layout estruturado com Flexbox para forçar alinhamento perfeito na base
        return `
        <div class="x1-card" style="display: flex; flex-direction: column; height: 100%;">
            <div class="x1-header">
                <span class="x1-header-evt"><i class="fas fa-flag-checkered"></i> ${evtName}</span>
                <span class="x1-header-bet">R$ ${d.betValue.toFixed(2)}</span>
            </div>
            <div class="x1-body" style="flex: 1; align-items: stretch;">
                <div class="x1-athlete" style="display: flex; flex-direction: column; justify-content: flex-start; height: 100%;">
                    ${winner1}
                    <span class="x1-athlete-name">${d.challengerName}</span>
                    <span class="x1-athlete-time" style="${color1}">${t1}</span>
                    <div style="margin-top: auto; padding-top: 15px;">${actionP1}</div>
                </div>
                <div class="x1-vs-badge" style="align-self: center;">VS</div>
                <div class="x1-athlete" style="display: flex; flex-direction: column; justify-content: flex-start; height: 100%;">
                    ${winner2}
                    <span class="x1-athlete-name">${d.challengedName}</span>
                    <span class="x1-athlete-time" style="${color2}">${t2}</span>
                    <div style="margin-top: auto; padding-top: 15px;">${actionP2}</div>
                </div>
            </div>
            <div class="x1-footer">
                ${statusBadge}
                ${admDeleteBtn}
            </div>
        </div>`;
    }).join('');
};

window.deletarX1Geral = function(id) {
    if(!isSuperAdmin(loggedUser)) return toast("Acesso negado", "error");
    showConfirm("APAGAR COMBATE?", "Tem certeza que deseja apagar este combate X1 permanentemente do sistema?", '<i class="fas fa-trash-alt" style="color:var(--pe-red)"></i>', function(res) {
        if(res) {
            const idx = db.x1_duels.findIndex(d => d.id === id);
            if(idx > -1) {
                db.x1_duels.splice(idx, 1);
                saveDB('x1_duels');
                toast("COMBATE APAGADO COM SUCESSO!");
                renderContent('x1');
            }
        }
    });
};

let currentTaxRole = '';
window.abrirModalTaxaX1 = function(id, role) {
    document.getElementById('x1-taxa-id').value = id;
    currentTaxRole = role;
    
    const duel = db.x1_duels.find(d => d.id === id);
    if(duel) {
        const totalPagar = duel.betValue + 5.00;
        document.getElementById('x1-total-pagar').innerText = 'R$ ' + totalPagar.toFixed(2).replace('.', ',');
        
        const pixKey = db.config?.pixKeyX1 || '';
        if (!pixKey) return toast('AGUARDE A ORGANIZAÇÃO CONFIGURAR O PIX DO X1.', 'error');
        const pixName = (db.config && db.config.pixNameX1) ? db.config.pixNameX1 : "NOME NÃO CADASTRADO";
        
        document.getElementById('x1-pix-admin-key').innerText = pixKey;
        document.getElementById('x1-pix-admin-name').innerText = pixName;
    }
    
    openModal('modal-taxa-x1');
};

window.confirmarEnvioTaxaX1 = function() {
    if (!db.config?.pixKeyX1) return toast('AGUARDE A ORGANIZAÇÃO CONFIGURAR O PIX DO X1.', 'error');
    const id = document.getElementById('x1-taxa-id').value;
    const idx = db.x1_duels.findIndex(d => d.id === id);
    if(idx > -1) {
        if(currentTaxRole === 'challenger') db.x1_duels[idx].feeChallengerPaid = true;
        if(currentTaxRole === 'challenged') db.x1_duels[idx].feeChallengedPaid = true;
        saveDB('x1_duels');
        
        const duel = db.x1_duels[idx];
        const totalPagar = duel.betValue + 5.00;
        
        toast("Comprovante registrado! Abrindo WhatsApp...");
        fecharModal('modal-taxa-x1');
        renderContent('x1');
        
        if(db.x1_duels[idx].feeChallengerPaid && db.x1_duels[idx].feeChallengedPaid) {
            window.enviarNotificacao(`Ambos pagaram a taxa do X1 (${db.x1_duels[idx].challengerName} vs ${db.x1_duels[idx].challengedName}). Aprove no painel.`, 'ADMIN', null, null);
        }

        // Manda o zap direto
        const adminPhone = supportPhone();
        const msg = `Olá! Segue o comprovante do meu pagamento para o X1.\n\n*Combate:* ${duel.challengerName} VS ${duel.challengedName}\n*Valor Transferido:* R$ ${totalPagar.toFixed(2).replace('.', ',')}\n\n[Envie a foto do comprovante logo abaixo]`;
        openWhatsApp(adminPhone, msg);
    }
};

window.renderAdmX1List = function() {
    const container = document.getElementById('adm-x1-approval-list');
    const filter = document.getElementById('adm-x1-filter') ? document.getElementById('adm-x1-filter').value : 'AGUARDANDO';
    if(!container) return;
    
    let duels = db.x1_duels || [];
    
    if(filter === 'AGUARDANDO') {
        duels = duels.filter(d => d.status === 'AGUARDANDO_TAXAS' && d.feeChallengerPaid && d.feeChallengedPaid);
    }
    
    duels.sort((a,b) => new Date(b.date) - new Date(a.date));
    
    if(duels.length === 0) {
        container.innerHTML = '<p style="text-align:center; color:#999; font-size:11px;">Nenhum X1 encontrado para este filtro.</p>';
        return;
    }
    
    container.innerHTML = duels.map(d => {
        let btnAprovar = '';
        if (d.status === 'AGUARDANDO_TAXAS' && d.feeChallengerPaid && d.feeChallengedPaid) {
            btnAprovar = `<button class="btn-mini-adm" style="background:#009b3a; flex:1; font-size:12px; padding:8px;" onclick="aprovarX1Admin('${d.id}')"><i class="fas fa-check"></i> APROVAR</button>`;
        }
        
        let statusLabel = d.status;
        if(d.status === 'AGUARDANDO_TAXAS') statusLabel = 'AGUARDANDO PGTO/APROVAÇÃO';
        if(d.status === 'PENDENTE_RESPOSTA') statusLabel = 'AGUARDANDO ACEITE';
        
        return `
        <div class="adm-card" style="border:2px solid #cbd5e1; padding:10px; border-radius:8px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
                <b style="color:var(--pe-blue); font-size:14px;">${d.challengerName} VS ${d.challengedName}</b>
                <span style="font-size:9px; background:#e2e8f0; padding:2px 6px; border-radius:4px; font-weight:bold;">${statusLabel}</span>
            </div>
            <div style="font-size:11px; margin-top:5px; color:#666;">Aposta: R$ ${d.betValue.toFixed(2)} | Total transferido: R$ ${(d.betValue + 5).toFixed(2)} por atleta.</div>
            <div style="font-size:10px; margin-top:4px; font-weight:bold;">
                Pgto Desafiante: ${d.feeChallengerPaid ? '<span style="color:green">SIM</span>' : '<span style="color:red">NÃO</span>'} | 
                Pgto Desafiado: ${d.feeChallengedPaid ? '<span style="color:green">SIM</span>' : '<span style="color:red">NÃO</span>'}
            </div>
            <div style="display:flex; gap:5px; margin-top:10px;">
                ${btnAprovar}
                <button class="btn-mini-adm" style="background:#d50000; padding:8px; flex:${btnAprovar ? 'none' : '1'};" onclick="deletarX1Geral('${d.id}')"><i class="fas fa-trash-alt"></i> APAGAR</button>
            </div>
        </div>`;
    }).join('');
};

window.aprovarX1Admin = function(id) {
    const idx = db.x1_duels.findIndex(d => d.id === id);
    if(idx > -1) {
        db.x1_duels[idx].status = 'ATIVO';
        saveDB('x1_duels');
        toast("🔥 COMBATE ATIVO!");
        renderAdmX1List();
        window.enviarNotificacao(`Seu combate X1 foi APROVADO! Acelere!`, 'USER', db.x1_duels[idx].challengerCpf, null);
        window.enviarNotificacao(`Seu combate X1 foi APROVADO! Acelere!`, 'USER', db.x1_duels[idx].challengedCpf, null);
    }
};

window.cancelarX1Admin = function(id) {
    deletarX1Geral(id);
};

window.calcularVencedoresX1 = function() {
    let hasChanges = false;
    if(!db.x1_duels) return;
    
    db.x1_duels.forEach(d => {
        if(d.status === 'ATIVO') {
            const tObj1 = db.tempos.find(t => String(t.evtId) === String(d.evtId) && t.cpf === d.challengerCpf && (t.runType === '1st' || !t.runType));
            const tObj2 = db.tempos.find(t => String(t.evtId) === String(d.evtId) && t.cpf === d.challengedCpf && (t.runType === '1st' || !t.runType));
            
            if(tObj1 && tObj1.val !== '--:--.---' && tObj2 && tObj2.val !== '--:--.---') {
                d.status = 'CONCLUIDO';
                hasChanges = true;
                
                let ms1 = tempoParaMilissegundos(tObj1.val);
                let ms2 = tempoParaMilissegundos(tObj2.val);
                
                // Aplica a Vantagem em milissegundos
                if(d.advantageSec > 0 && d.advantageCpf) {
                    if(d.advantageCpf === d.challengerCpf) ms1 -= Math.round(d.advantageSec * 1000);
                    if(d.advantageCpf === d.challengedCpf) ms2 -= Math.round(d.advantageSec * 1000);
                }
                
                if(ms1 < ms2) d.winnerCpf = d.challengerCpf;
                else if(ms2 < ms1) d.winnerCpf = d.challengedCpf;
                else d.winnerCpf = "EMPATE";
                
                if(d.winnerCpf === d.challengerCpf) {
                    if(typeof dispararPushAtleta === 'function') {
                        dispararPushAtleta(d.challengerCpf, "🏆 VOCÊ GANHOU O X1!", `Você venceu ${d.challengedName} e faturou a aposta!`);
                        dispararPushAtleta(d.challengedCpf, "❌ VOCÊ PERDEU O X1", `${d.challengerName} foi mais rápido.`);
                    }
                } else if(d.winnerCpf === d.challengedCpf) {
                    if(typeof dispararPushAtleta === 'function') {
                        dispararPushAtleta(d.challengedCpf, "🏆 VOCÊ GANHOU O X1!", `Você venceu ${d.challengerName} e faturou a aposta!`);
                        dispararPushAtleta(d.challengerCpf, "❌ VOCÊ PERDEU O X1", `${d.challengedName} foi mais rápido.`);
                    }
                }
            }
        }
    });
    
    if(hasChanges) saveDB('x1_duels');
};

window.abrirAcaoX1 = function(id) {
    const duel = db.x1_duels.find(d => d.id === id);
    if(!duel) return;
    document.getElementById('x1-acao-id').value = id;
    
    let advText = '';
    if(duel.advantageSec > 0) {
        if(duel.advantageCpf === duel.challengedCpf) {
            // Vantagem é para quem foi desafiado (A pessoa lendo)
            advText = `<div style="margin-top:10px; background:#dcfce7; color:#15803d; padding:8px; border-radius:6px; border:1px solid #86efac; font-size:12px;">
                <i class="fas fa-stopwatch"></i> Você terá <b>${duel.advantageSec} seg</b> de vantagem!
            </div>`;
        } else {
            // Vantagem é para o desafiante (A pessoa lendo tem que ser mais rápida)
            advText = `<div style="margin-top:10px; background:#fee2e2; color:#b91c1c; padding:8px; border-radius:6px; border:1px solid #fca5a5; font-size:12px;">
                <i class="fas fa-exclamation-triangle"></i> Ele(a) pediu <b>${duel.advantageSec} seg</b> de vantagem!
            </div>`;
        }
    }
    
    document.getElementById('x1-acao-texto').innerHTML = `${duel.challengerName} apostou <b>R$ ${duel.betValue.toFixed(2)}</b> contra você!${advText}`;
    document.getElementById('x1-contra-proposta-area').style.display = 'none';
    document.getElementById('x1-acao-botoes').style.display = 'flex';
    openModal('modal-acao-x1');
};

window.aceitarX1 = function() {
    const id = document.getElementById('x1-acao-id').value;
    const idx = db.x1_duels.findIndex(d => d.id === id);
    if(idx > -1) {
        db.x1_duels[idx].status = 'AGUARDANDO_TAXAS';
        saveDB('x1_duels');
        toast("🔥 DESAFIO ACEITO! Pague a taxa para validar.");
        fecharModal('modal-acao-x1');
        renderContent('x1');
        window.enviarNotificacao(`Seu desafio X1 contra ${db.x1_duels[idx].challengedName} foi ACEITO! Pague a taxa de R$5.`, 'USER', db.x1_duels[idx].challengerCpf, db.x1_duels[idx].evtId);
    }
};

window.arregarX1 = function() {
    const id = document.getElementById('x1-acao-id').value;
    const idx = db.x1_duels.findIndex(d => d.id === id);
    if(idx > -1) {
        db.x1_duels[idx].status = 'ARREGOU';
        saveDB('x1_duels');
        toast("Você arregou do combate.", "error");
        fecharModal('modal-acao-x1');
        renderContent('x1');
    }
};

window.mostrarContraPropostaX1 = function() {
    document.getElementById('x1-acao-botoes').style.display = 'none';
    document.getElementById('x1-contra-proposta-area').style.display = 'block';
    
    const id = document.getElementById('x1-acao-id').value;
    const duel = db.x1_duels.find(d => d.id === id);
    if(duel) {
        document.getElementById('x1-new-bet').value = duel.betValue;
    }
};

window.enviarContraPropostaX1 = function() {
    const id = document.getElementById('x1-acao-id').value;
    const novoValor = parseFloat(document.getElementById('x1-new-bet').value);
    if(isNaN(novoValor) || novoValor <= 0) return toast("Valor inválido!", "error");
    
    const newAdvSec = parseFloat(document.getElementById('x1-new-adv-seconds').value) || 0;
    const newAdvTo = document.getElementById('x1-new-adv-to').value; // 'ME' (quem responde) ou 'OPPONENT' (o antigo desafiante)
    
    const idx = db.x1_duels.findIndex(d => d.id === id);
    if(idx > -1) {
        const oldChallenger = db.x1_duels[idx].challengerCpf;
        const oldChallengerName = db.x1_duels[idx].challengerName;
        const oldChallenged = db.x1_duels[idx].challengedCpf;
        const oldChallengedName = db.x1_duels[idx].challengedName;
        
        // Inverte quem desafiou e quem é desafiado
        db.x1_duels[idx].challengerCpf = oldChallenged;
        db.x1_duels[idx].challengerName = oldChallengedName;
        db.x1_duels[idx].challengedCpf = oldChallenger;
        db.x1_duels[idx].challengedName = oldChallengerName;
        
        // Calcula quem ganha a vantagem com base nos novos papéis
        let newAdvCpf = null;
        if(newAdvSec > 0) {
            if(newAdvTo === 'ME') newAdvCpf = oldChallenged;
            if(newAdvTo === 'OPPONENT') newAdvCpf = oldChallenger;
        }
        
        db.x1_duels[idx].betValue = novoValor;
        db.x1_duels[idx].advantageSec = newAdvSec;
        db.x1_duels[idx].advantageCpf = newAdvCpf;
        db.x1_duels[idx].status = 'PENDENTE_RESPOSTA';
        
        saveDB('x1_duels');
        toast("CONTRA-PROPOSTA ENVIADA!");
        fecharModal('modal-acao-x1');
        renderContent('x1');
        window.enviarNotificacao(`Contra-proposta no X1! O valor mudou para R$ ${novoValor}. Aceita?`, 'USER', oldChallenger, db.x1_duels[idx].evtId);
    }
};

// Sensitive operations need a real online policy/connection. Do not let UI handlers
// optimistically change payments, access, registration, credentials or destructive actions offline.
for (const action of [
    'salvarPlacaInscricao','confirmarDeletarLog','confirmarDeletarNotificacao','deletarNotificacao',
    'gerarMinhaChaveRecuperacao','mudarSenhaPerfil','uploadSelfie','iniciarInscricao','redirectFromLockToExtra',
    'confirmarInscricaoExtra','abrirModalPagamento','confirmarInscricaoPendente','enviarComprovanteWhatsApp',
    'abrirInscricaoAdministrativa','salvarInscricaoAdministrativa',
    'salvarPixX1','delUser','saveSuperEdit','gerarCodigoCadastroIncompleto','gerarSenhaTemporaria',
    'toggleFiliacaoPE','toggleUserId','reCalcCat','applyCatOverride','toggleCategory','saveGlobalConfig',
    'deleteGalleryImage','delEvent','demoteOrg','promoteToOrganizer','importarExcelTempos','deleteRes',
    'syncLiveTimes','restoreBackup','processRestoreFile','isentarInscricao','aprovarInscricao',
    'estornarInscricao','removerInscricao','alternarPublicacaoOrdemLargada','limparNotificacoesPremium',
    'limparAuditoriaOrganizador','enviarDesafioX1','deletarX1Geral','confirmarEnvioTaxaX1','aprovarX1Admin',
    'cancelarX1Admin','calcularVencedoresX1','aceitarX1','arregarX1','enviarContraPropostaX1'
]) {
    const handler=window[action];
    if(typeof handler!=='function') continue;
    window[action]=function(...args) {
        if(loggedUser && !maintenanceOnlineReady()) {
            toast('ESTA OPERAÇÃO PRECISA DE INTERNET. OS DADOS NÃO FORAM ENVIADOS.', 'error');
            return false;
        }
        return handler.apply(this,args);
    };
}

function loadEventCover(slot,event) {
    if (!event) return;
    const sources=[...new Set([event.img,...Object.values(event.gallery||{})].filter(x=>typeof x==='string' && x))];
    if (!sources.length) return;
    const photo=new Image();
    photo.className='evt-img-standard';
    photo.alt='Capa de '+event.t;
    photo.onerror=()=>{
        if (sources.length) photo.src=sources.shift();
        else { slot.textContent='FOTO INDISPONÍVEL'; photo.replaceWith(slot); }
    };
    slot.replaceWith(photo);
    photo.src=sources.shift();
}
