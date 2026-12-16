(() => {
    'use strict';

    const field = id => document.getElementById(id);
    const help = field('login-recovery-help');
    const helpButton = field('btn-login-recovery-help');
    helpButton.addEventListener('click', () => {
        help.hidden = !help.hidden;
        helpButton.setAttribute('aria-expanded', String(!help.hidden));
    });

    field('btn-issue-athlete-temp-login').onclick = async () => {
        const cpf = cleanCPF(field('super-edit-old-cpf').value);
        const athlete = db.users.find(user => user && cleanCPF(user.cpf) === cpf);
        const account = getAuthenticatedProfileAccount(loggedUser);
        if (account && athlete && (athlete.uid === account.uid || isSuperAdmin(athlete) || athlete.role === 'ORGANIZER')) {
            toast('O CÓDIGO É EXCLUSIVO PARA ATLETAS. PARA CONTA ADMINISTRATIVA, FALE COM O RESPONSÁVEL PELO SISTEMA.', 'error');
            return;
        }
        await window.gerarSenhaTemporaria();
    };

    // O modal é reutilizado para vários atletas. Exiba o sufixo junto ao código retornado.
    const display = field('super-edit-temp-pass-display');
    new MutationObserver(() => {
        const cpf = cleanCPF(field('super-edit-old-cpf').value);
        field('super-edit-temp-help').textContent = display.textContent && cpf
            ? 'Código para o atleta de CPF final ' + cpf.slice(-4) + '. Use esse mesmo CPF no login.'
            : 'O atleta deve usar o mesmo CPF selecionado aqui.';
    }).observe(display, {childList:true});
})();
