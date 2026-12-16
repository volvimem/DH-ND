(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const android = navigator.userAgentData?.platform === 'Android' || /Android/i.test(navigator.userAgent);
    if (!android && !navigator.maxTouchPoints && !matchMedia('(any-pointer: coarse)').matches) return;

    const mainApp = document.getElementById('main-app-container');
    if (android && mainApp) {
        const displayMode = matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen)');
        const embedded = /; wv\)/i.test(navigator.userAgent) || document.referrer.startsWith('android-app://');
        const updateSystemBars = () => root.toggleAttribute('data-android-system-bars', embedded || displayMode.matches);
        displayMode.addEventListener('change', updateSystemBars);
        window.addEventListener('pageshow', updateSystemBars);
        updateSystemBars();
    }

    const textTypes = new Set(['text', 'search', 'tel', 'url', 'email', 'password', 'number']);
    function acceptsTyping(element) {
        if (!(element instanceof HTMLElement) || element.inputMode === 'none') return false;
        if (element.isContentEditable) return true;
        if (element.readOnly || element.matches(':disabled')) return false;
        return element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && textTypes.has(element.type));
    }

    const keyboard = navigator.virtualKeyboard;
    const visibleHeight = () => Math.min(window.innerHeight, viewport?.height || window.innerHeight);
    let restingHeight = visibleHeight();
    let lastWidth = window.innerWidth;
    let keyboardOpen = false;
    let frame = 0;

    function measureKeyboard() {
        frame = 0;
        const height = visibleHeight();
        const normalScale = !viewport || Math.abs(viewport.scale - 1) < 0.05;
        if (normalScale && lastWidth !== window.innerWidth) {
            lastWidth = window.innerWidth;
            restingHeight = window.innerHeight;
            keyboardOpen = false;
        }

        const editing = acceptsTyping(document.activeElement);
        const keyboardRect = keyboard?.boundingRect;
        // Navegadores podem reduzir a janela de layout, a área visual ou ambas.
        // Uma perda pequena de altura também pode ser a barra do endereço.
        const threshold = keyboardOpen ? 90 : Math.max(110, restingHeight * 0.17);
        keyboardOpen = Boolean(keyboardRect?.height > 0) ||
            (normalScale && (editing || keyboardOpen) && restingHeight - height >= threshold);

        // Voltar no Android pode fechar o teclado sem tirar o foco do campo.
        if (normalScale && !keyboardOpen && (!editing || height > restingHeight)) restingHeight = height;

        root.toggleAttribute('data-mobile-keyboard', keyboardOpen);
        if (keyboardOpen && mainApp) {
            const available = keyboardRect?.top > 0 ? Math.min(height, keyboardRect.top) : height;
            root.style.setProperty('--app-keyboard-height', Math.round(available) + 'px');
        } else {
            root.style.removeProperty('--app-keyboard-height');
        }
    }

    function scheduleMeasurement() {
        if (!frame) frame = requestAnimationFrame(measureKeyboard);
    }

    document.addEventListener('focusin', scheduleMeasurement);
    document.addEventListener('focusout', scheduleMeasurement);
    window.addEventListener('resize', scheduleMeasurement);
    viewport?.addEventListener('resize', scheduleMeasurement);
    keyboard?.addEventListener('geometrychange', scheduleMeasurement);
    window.addEventListener('pageshow', scheduleMeasurement);
    scheduleMeasurement();
})();
