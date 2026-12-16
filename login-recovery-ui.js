(() => {
    'use strict';

    const field = id => document.getElementById(id);
    const help = field('login-code-help');

    field('btn-acessar').onclick = async () => {
        if (loginInProgress) return false;
        const resemblesCode = /^(?:\d{6}|(?:DHND|ATIVAR)-[A-Za-z0-9_-]{22})$/.test(field('login-pass').value.trim());
        help.hidden = true;
        const success = await window.fazerLogin();
        if (success && temporaryPasswordSetup) {
            field('setup-cpf-ending').textContent = 'CPF do atleta, final ' + temporaryPasswordSetup.cpf.slice(-4) + '. ';
        } else if (!success && resemblesCode) {
            help.hidden = false;
        }
        return success;
    };

    async function copyText(output, message) {
        const value = output.textContent;
        if (!value) return;
        try {
            await navigator.clipboard.writeText(value);
            if (output.textContent === value) message.textContent = 'Copiado. Guarde em local seguro.';
        } catch (_) {
            if (output.textContent !== value) return;
            const range = document.createRange();
            range.selectNodeContents(output);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            message.textContent = 'Selecione o texto e use Copiar.';
        }
    }

    const dialog = field('cad-recovery-dialog');
    const output = field('cad-key-display');
    const copy = field('cad-key-copy');
    const done = field('cad-key-done');
    const status = field('cad-copy-status');
    const info = field('cad-key-info');
    copy.onclick = () => copyText(output,status);
    done.onclick = () => dialog.close();
    window.showRegistrationKey = (value,uid) => new Promise(resolve => {
        if (!uid || auth?.currentUser?.uid !== uid) return resolve();
        const visible = !!value && !document.hidden;
        info.textContent = visible
            ? 'Cadastro confirmado. Guarde esta chave de uso único para “Esqueci minha senha”. Ela só será exibida agora. Não a envie ao suporte.'
            : 'Cadastro confirmado. Para obter sua chave, acesse Perfil e escolha Gerar chave de recuperação.';
        output.textContent = visible ? value : '';
        output.style.padding = visible ? '12px' : '0';
        status.textContent = '';
        copy.hidden = !visible;
        copy.style.display = visible ? '' : 'none';
        done.textContent = visible ? 'JÁ GUARDEI A CHAVE' : 'CONTINUAR';
        const timeout = setTimeout(() => dialog.close(), 5 * 60 * 1000);
        const unsubscribe = auth.onAuthStateChanged(user => {
            if (user?.uid !== uid && dialog.open) dialog.close();
        });
        dialog.onclose = () => {
            clearTimeout(timeout);
            unsubscribe?.();
            output.textContent = '';
            status.textContent = '';
            dialog.onclose = null;
            resolve();
        };
        dialog.showModal();
        (visible ? copy : done).focus();
    });

    const codes = ['super-edit-temp-pass-display','adm-incomplete-code'];
    for (const id of codes) {
        const display = field(id), button = field(id+'-copy');
        const help = field(id==='adm-incomplete-code' ? 'adm-incomplete-help' : 'super-edit-temp-help');
        const original = help.textContent;
        let timeout;
        button.onclick = () => copyText(display, {set textContent(message) { toast(message); }});
        const update = () => {
            clearTimeout(timeout);
            const visible = !!display.textContent;
            button.hidden = !visible;
            button.style.display = visible ? 'inline-block' : 'none';
            if (visible) timeout = setTimeout(() => { display.textContent=''; }, 5 * 60 * 1000);
            else help.textContent = original;
        };
        new MutationObserver(update).observe(display,{childList:true});
        update();
    }
    field('super-edit-cpf').addEventListener('input', () => { field(codes[0]).textContent = ''; });
    const hideCodes = () => {
        for (const id of codes) field(id).textContent = '';
        if (dialog.open) dialog.close();
        clearProfileRecoveryKey();
    };
    window.addEventListener('pagehide',hideCodes);
    document.addEventListener('visibilitychange',() => {
        if (document.hidden) hideCodes();
    });
    auth?.onAuthStateChanged(() => { for (const id of codes) field(id).textContent = ''; });
})();
