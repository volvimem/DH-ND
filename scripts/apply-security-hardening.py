"""One-time exact-match patch. No network or Firebase writes."""
from pathlib import Path
import re
root = Path(__file__).resolve().parents[1]
changed = []

def replace_once(old, new):
    global source
    if source.count(old) != 1:
        raise RuntimeError('Unexpected source revision at ' + old[:70])
    source = source.replace(old, new, 1)

def load(name):
    global source, filename
    filename = root / name
    source = filename.read_text(encoding='utf-8')

def save():
    filename.write_text(source, encoding='utf-8')
    changed.append(str(filename.relative_to(root)))

load('script.js')
admin_uid = re.search(r"const LEGACY_SUPER_ADMIN_UID = '([A-Za-z0-9_-]+)';", source).group(1)
helper = '''// Browser session data never needs passwords or recovery secrets.
function sessionProfileForStorage(user) {
    if (!user || typeof user !== 'object') return null;
    const safe = {...user};
    for (const key of ['pass', 'password', 'senha', 'temporaryPassword', 'temporaryCode', 'recoveryKey', 'resetCode']) delete safe[key];
    return safe;
}

'''
replace_once('function updateSessionStorage() {', helper + 'function updateSessionStorage() {')
replace_once('store.setItem(SESS_KEY, JSON.stringify(loggedUser));', 'store.setItem(SESS_KEY, JSON.stringify(sessionProfileForStorage(loggedUser)));')
replace_once('preferred.setItem(SESS_KEY, JSON.stringify(user));', 'preferred.setItem(SESS_KEY, JSON.stringify(sessionProfileForStorage(user)));')
start = source.index('window.abrirNotificacoes = function() {')
end = source.index('// ==========================================================\n// 6.', start)
source = source[:start] + '''window.abrirNotificacoes = function() {
    if (!loggedUser) return;
    injectNotificationUI();
    const listDiv = document.getElementById('notif-list-content');
    const filterEvt = document.getElementById('notif-filter-evt');
    if (!listDiv) return;
    const element = (tag, css, text) => {
        const node = document.createElement(tag);
        node.style.cssText = css;
        if (text !== undefined) node.textContent = String(text ?? '');
        return node;
    };
    if (filterEvt && filterEvt.options.length <= 1 && db.events) {
        filterEvt.replaceChildren();
        const all = element('option', '', 'TODOS OS EVENTOS (GERAL)');
        all.value = 'ALL';
        filterEvt.appendChild(all);
        db.events.forEach(event => {
            const option = element('option', '', event.t);
            option.value = String(event.id);
            filterEvt.appendChild(option);
        });
    }
    let notifications = window.obterMinhasNotificacoes();
    const selected = filterEvt ? filterEvt.value : 'ALL';
    if (selected !== 'ALL') notifications = notifications.filter(n => String(n.targetEvtId) === String(selected) || !n.targetEvtId);
    listDiv.replaceChildren();
    if (!notifications.length) listDiv.appendChild(element('div', 'padding:20px; text-align:center; color:#999;', 'Nenhuma notificação encontrada para este filtro.'));
    notifications.forEach(n => {
        const read = Array.isArray(n.readBy) && n.readBy.includes(loggedUser.cpf);
        const row = element('div', `padding:12px 10px; border-bottom:1px solid #eee; background:${read ? 'transparent' : '#f0f9ff'}; font-weight:${read ? 'normal' : 'bold'}; display:flex; gap:10px; align-items:flex-start; position:relative; border-radius:6px; margin-bottom:5px;`);
        const icon = element('i', `color:${read ? '#cbd5e1' : 'var(--pe-blue)'}; margin-top:2px; flex-shrink:0;`);
        icon.className = 'fas fa-bell';
        const content = element('div', 'flex:1; padding-right:35px;');
        content.appendChild(element('div', 'color:#333; line-height:1.3; font-size:12px; white-space:pre-line;', n.msg));
        const event = n.targetEvtId && db.events.find(e => String(e.id) === String(n.targetEvtId));
        if (event) content.appendChild(element('span', 'font-size:9px; background:#e2e8f0; color:#475569; padding:2px 6px; border-radius:4px; display:inline-block; margin-top:4px;', event.t));
        const date = new Date(n.date);
        content.appendChild(element('div', 'font-size:9px; color:#94a3b8; margin-top:6px;', Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR')));
        const remove = element('button', 'position:absolute; right:10px; top:50%; transform:translateY(-50%); background:var(--pe-red); border:none; color:white; cursor:pointer; font-size:12px; padding:8px; border-radius:6px; box-shadow:0 2px 5px rgba(213,0,0,0.2);');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Excluir notificação');
        const trash = element('i', '');
        trash.className = 'fas fa-trash-alt';
        remove.appendChild(trash);
        remove.addEventListener('click', () => window.confirmarDeletarNotificacao(n.id));
        row.append(icon, content, remove);
        listDiv.appendChild(row);
    });
    openModal('modal-notifications');
    const btnAll = document.getElementById('btn-del-notif-all');
    if (btnAll) btnAll.style.display = isSuperAdmin(loggedUser) ? 'block' : 'none';
    let hasChanges = false;
    window.obterMinhasNotificacoes().forEach(n => {
        if (!Array.isArray(n.readBy)) n.readBy = [];
        if (!n.readBy.includes(loggedUser.cpf)) { n.readBy.push(loggedUser.cpf); hasChanges = true; }
    });
    if (hasChanges) { saveDB('notifications'); atualizarBadgeNotificacoes(); }
};

''' + source[end:]
replace_once('onclick="window.deletarNotificacao(\'${notifId}\', \'MIM\'); fecharModal(\'modal-notif-delete-choice\');"', 'data-notification-delete="MIM"')
replace_once('onclick="window.deletarNotificacao(\'${notifId}\', \'TODOS\'); fecharModal(\'modal-notif-delete-choice\');"', 'data-notification-delete="TODOS"')
start = source.index('window.confirmarDeletarNotificacao = function(notifId)')
end = source.index("        document.body.insertAdjacentHTML('beforeend', modalHtml);", start) + len("        document.body.insertAdjacentHTML('beforeend', modalHtml);")
source = source[:end] + '''
        document.getElementById('modal-notif-delete-choice').querySelectorAll('[data-notification-delete]').forEach(button => {
            button.addEventListener('click', () => {
                window.deletarNotificacao(notifId, button.dataset.notificationDelete);
                fecharModal('modal-notif-delete-choice');
            });
        });''' + source[end:]
helper = r'''function safeEventImageUrl(value) {
    if (typeof value !== 'string') return '';
    const input = value.trim();
    if (!input || /[\u0000-\u001f\u007f]/.test(input)) return '';
    if (/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/]+=*$/i.test(input)) return input;
    try {
        const url = new URL(input, window.location.href);
        if (url.username || url.password) return '';
        if (url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === window.location.origin)) return url.href;
        if (url.protocol === 'blob:' && url.origin === window.location.origin) return url.href;
    } catch (_) {}
    return '';
}

'''
replace_once('window.verDetalhesEvento = function(id) {', helper + 'window.verDetalhesEvento = function(id) {')
replace_once('document.getElementById(\'det-evt-img\').src = e.img || "";', "document.getElementById('det-evt-img').src = safeEventImageUrl(e.img);")
start = source.index('window.verDetalhesEvento = function(id) {')
end = source.index('window.verGaleriaEvento = function(id)', start)
chunk = source[start:end]
assert chunk.count('${p}') == 2
chunk = chunk.replace('${p}', '${escapeRegistrationOption(p)}')
old = 'currentGalleryList = e.gallery; galScroll.innerHTML = e.gallery.map((img, idx) => `<img src="${img}" class="gallery-scroll-item" onclick="openGalleryViewer(${idx})">`).join(\'\');'
assert chunk.count(old) == 1
chunk = chunk.replace(old, '''currentGalleryList = e.gallery; galScroll.replaceChildren();
    e.gallery.forEach((value, index) => {
        const image = document.createElement('img');
        image.src = safeEventImageUrl(value);
        image.className = 'gallery-scroll-item';
        image.alt = 'Foto do evento';
        image.addEventListener('click', () => window.openGalleryViewer(index));
        galScroll.appendChild(image);
    });''')
source = source[:start] + chunk + source[end:]
replace_once('if(img) img.src = currentGalleryList[index];', 'if(img) img.src = safeEventImageUrl(currentGalleryList[index]);')
replace_once("document.getElementById('img-poster-view').src = imgSrc;", "document.getElementById('img-poster-view').src = safeEventImageUrl(imgSrc);")
start = source.index('function renderAdmGalleryPreviews(evt) {')
end = source.index('window.deleteGalleryImage', start)
source = source[:start] + '''function renderAdmGalleryPreviews(evt) {
    const area = document.getElementById('adm-gallery-preview-area');
    if (!area) return;
    area.replaceChildren();
    if (!Array.isArray(evt.gallery) || !evt.gallery.length) {
        const empty = document.createElement('span');
        empty.style.cssText = 'font-size:10px; color:#999; grid-column:span 4; text-align:center';
        empty.textContent = 'Sem fotos adicionais.';
        area.appendChild(empty);
        return;
    }
    evt.gallery.forEach((value, index) => {
        const row = document.createElement('div');
        row.className = 'adm-gallery-edit-item';
        const image = document.createElement('img');
        image.src = safeEventImageUrl(value);
        image.alt = 'Foto do evento';
        image.addEventListener('click', () => window.abrirModalPoster(value));
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'adm-gallery-del-btn';
        button.setAttribute('aria-label', 'Excluir foto');
        const icon = document.createElement('i');
        icon.className = 'fas fa-trash';
        button.appendChild(icon);
        button.addEventListener('click', () => window.deleteGalleryImage(evt.id, index));
        row.append(image, button);
        area.appendChild(row);
    });
}
''' + source[end:]
save()

load('dhclub.js')
replace_once("const CLUB_PROFILE_ROOT = 'dhpe_v25_final_stable_fix';", "const CLUB_PROFILE_ROOT = 'dhpe_v25_final_stable_fix';\nconst CLUB_SUPER_ADMIN_UID = '" + admin_uid + "';")
start = source.index('function clubAccountMatchesSession(profile, account) {')
end = source.index('function showClubSessionGate()', start)
source = source[:start] + '''function clubAccountMatchesSession(profile, account) {
  const cpf = cleanCPF(profile?.cpf);
  if (!account?.uid || cpf.length !== 11 ||
      String(account.email || '').toLowerCase() !== cpf + '@dhpe.com.br') return false;
  if (profile.uid) return profile.uid === account.uid;
  // Preserve the authorized Super ADM exception already used by the main app.
  return account.uid === CLUB_SUPER_ADMIN_UID && profile.role === 'ADMIN';
}

function clubFindSessionProfile(profiles, account, session) {
  if (!clubAccountMatchesSession(session, account)) return null;
  const cpf = cleanCPF(session.cpf);
  const matches = profiles.filter(profile => cleanCPF(profile?.cpf) === cpf);
  const bound = matches.filter(profile => profile.uid && clubAccountMatchesSession(profile, account));
  if (bound.length === 1) return bound[0];
  if (matches.length === 1 && !matches[0].uid && clubAccountMatchesSession(matches[0], account)) return matches[0];
  return null;
}

''' + source[end:]
start = source.index('  // 3. TENTA RESTAURAR LOGIN')
start = source.rfind('  // ========================================================', 0, start)
end = source.index('  // 4. SE CONTINUA SEM AUTH', start)
end = source.rfind('  // ========================================================', start, end)
source = source[:start] + '''  // Firebase Auth alone restores authentication. Never sign in automatically
  // using a password saved in an old browser profile.

''' + source[end:]
replace_once('const isAdmin = u => {\n\n  if (!u) {', 'const isAdmin = u => {\n\n  if (!u || !clubAccountMatchesSession(u, auth.currentUser) || auth.currentUser.uid !== CLUB_SUPER_ADMIN_UID) {')
replace_once('const isGeneralAdmin = u => {\n\n  if (!u) {', 'const isGeneralAdmin = u => {\n\n  if (!u || !clubAccountMatchesSession(u, auth.currentUser) || auth.currentUser.uid !== CLUB_SUPER_ADMIN_UID) {')
replace_once('const isOrganizer = u =>\n  !!u &&', 'const isOrganizer = u =>\n  !!u && clubAccountMatchesSession(u, auth.currentUser) &&')
save()

load('account-recovery/temporary-login.js')
replace_once('if (!administrator || administrator.disabled) throw denied();', '''if (!administrator || administrator.disabled) throw denied();
        const authTime = request.auth?.token?.auth_time;
        const validAfter = Date.parse(administrator.tokensValidAfterTime);
        if (!Number.isSafeInteger(authTime) || authTime < 0 || authTime * 1000 > now() + 5000 ||
            (Number.isFinite(validAfter) && authTime * 1000 < validAfter)) throw denied();''')
replace_once('if (updatedAccount?.uid !== account.uid || updatedAccount.disabled) throw invalidCode();', 'if (updatedAccount?.uid !== account.uid || !isAthleteAccount(updatedAccount, adminUid)) throw invalidCode();')
save()
for name, old, new in [('index.html', 'script.js?v=191', 'script.js?v=192'), ('dhclub.html', 'dhclub.js?v=56', 'dhclub.js?v=57')]:
    load(name)
    replace_once(old, new)
    save()
load('sw.js')
replace_once('dhnd-security-20261212-v191', 'dhnd-security-20261215-v192')
assert source.count('script.js?v=191') == 2
source = source.replace('script.js?v=191', 'script.js?v=192')
replace_once('dhclub.js?v=56', 'dhclub.js?v=57')
save()
print('Updated only ' + ', '.join(changed))
