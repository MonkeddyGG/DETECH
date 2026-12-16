function initDetechApp() {
    /* --- ASISTENTE IA DEX (SEGURO CON LÍMITE DE 15 PREGUNTAS E HISTORIAL) --- */
    const aiToggleBtn = document.getElementById('ai-toggle-btn');
    const aiCloseBtn = document.getElementById('ai-close-btn');
    const aiChatWindow = document.getElementById('ai-chat-window');
    const aiChatForm = document.getElementById('ai-chat-form');
    const aiChatInput = document.getElementById('ai-chat-input');
    const aiSendBtn = document.getElementById('ai-send-btn');
    const aiChatMessages = document.getElementById('ai-chat-messages');
    const aiQuotaPill = document.getElementById('ai-quota-pill');
    const aiChips = document.querySelectorAll('.ai-chip');

    const aiGreetingBubble = document.getElementById('ai-greeting-bubble');
    const aiGreetingClose = document.getElementById('ai-greeting-close');

    const MAX_QUESTIONS_PER_DAY = 15;
    const MAX_INPUT_CHARS = 380;
    const MAX_HISTORY_ITEMS = 12; // Sincronizado con los 12 turnos del backend
    const FETCH_TIMEOUT_MS = 12000;
    const STORAGE_KEY = 'detech_ai_quota_v2';
    const HISTORY_SESSION_KEY = 'detech_ai_session_history_v1';

    let isWaitingResponse = false;
    let greetingDismissed = false;
    let chatHistory = loadSessionHistory();

    function loadSessionHistory() {
        try {
            const raw = sessionStorage.getItem(HISTORY_SESSION_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter(item => item && (item.role === 'user' || item.role === 'model') && typeof item.text === 'string')
                .slice(-MAX_HISTORY_ITEMS);
        } catch (_) {
            return [];
        }
    }

    function saveSessionHistory() {
        try {
            sessionStorage.setItem(HISTORY_SESSION_KEY, JSON.stringify(chatHistory.slice(-MAX_HISTORY_ITEMS)));
        } catch (_) { }
    }

    function getQuotaState() {
        const now = Date.now();
        const dayMs = 24 * 60 * 60 * 1000;
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                const validUsed = Number.isInteger(parsed.used) && parsed.used >= 0 && parsed.used <= MAX_QUESTIONS_PER_DAY;
                const validReset = typeof parsed.resetAt === 'number' && parsed.resetAt <= now && (now - parsed.resetAt < dayMs);

                if (validUsed && validReset) {
                    return { used: parsed.used, resetAt: parsed.resetAt };
                }
            }
        } catch (_) { }

        const fresh = { used: 0, resetAt: now };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
        } catch (_) { }
        return fresh;
    }

    function setChipsDisabled(disabled) {
        aiChips.forEach(chip => {
            chip.disabled = disabled;
            chip.style.pointerEvents = disabled ? 'none' : '';
            chip.style.opacity = disabled ? '0.6' : '';
        });
    }

    function updateQuotaUI() {
        const state = getQuotaState();
        const remaining = Math.max(0, MAX_QUESTIONS_PER_DAY - state.used);

        if (aiQuotaPill) {
            aiQuotaPill.textContent = `${remaining}/${MAX_QUESTIONS_PER_DAY}`;
        }

        if (remaining === 0) {
            if (aiChatInput) {
                aiChatInput.disabled = true;
                aiChatInput.placeholder = 'Límite diario alcanzado. Escríbenos por WhatsApp.';
            }
            if (aiSendBtn) aiSendBtn.disabled = true;
            setChipsDisabled(true);
        }

        return remaining;
    }

    function appendSafeMessage(text, sender) {
        if (!aiChatMessages) return null;
        const msgDiv = document.createElement('div');
        msgDiv.className = `ai-msg ${sender}`;
        msgDiv.textContent = text;
        aiChatMessages.appendChild(msgDiv);
        aiChatMessages.scrollTop = aiChatMessages.scrollHeight;
        return msgDiv;
    }

    function openDexChat() {
        if (!aiChatWindow) return;
        aiChatWindow.classList.remove('hidden');
        if (aiGreetingBubble) {
            aiGreetingBubble.classList.add('hidden');
            greetingDismissed = true;
        }
        if (aiChatInput && !aiChatInput.disabled) {
            aiChatInput.focus();
        }
    }

    async function sendToDetechAI(rawMessage) {
        if (typeof rawMessage !== 'string') return;
        const cleanText = rawMessage.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_INPUT_CHARS);
        if (cleanText.length < 2 || isWaitingResponse) return;

        const remaining = updateQuotaUI();
        if (remaining <= 0) {
            appendSafeMessage(`Has alcanzado el límite de ${MAX_QUESTIONS_PER_DAY} consultas gratuitas por hoy. Contáctanos directo al WhatsApp 55 7421 1364 para atención personalizada.`, 'bot');
            return;
        }

        appendSafeMessage(cleanText, 'user');
        if (aiChatInput) aiChatInput.value = '';

        isWaitingResponse = true;
        if (aiSendBtn) aiSendBtn.disabled = true;
        setChipsDisabled(true);

        const typingNode = appendSafeMessage('DEX está escribiendo...', 'bot typing');
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

        try {
            const response = await fetch('/api/chat', {
                method: 'POST',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message: cleanText,
                    history: chatHistory
                })
            });

            let data = {};
            try {
                data = await response.json();
            } catch (_) { }

            if (typingNode) typingNode.remove();

            if (!response.ok || typeof data.reply !== 'string' || !data.reply.trim()) {
                appendSafeMessage(data.error || 'No se pudo procesar tu consulta en este momento.', 'bot');
            } else {
                const replyText = data.reply.trim();
                chatHistory.push({ role: 'user', text: cleanText });
                chatHistory.push({ role: 'model', text: replyText });
                if (chatHistory.length > MAX_HISTORY_ITEMS) {
                    chatHistory = chatHistory.slice(-MAX_HISTORY_ITEMS);
                }
                saveSessionHistory();

                const state = getQuotaState();
                state.used = Math.min(MAX_QUESTIONS_PER_DAY, state.used + 1);
                try {
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
                } catch (_) { }

                updateQuotaUI();
                appendSafeMessage(replyText, 'bot');
            }
        } catch (err) {
            if (typingNode) typingNode.remove();
            const msg = err.name === 'AbortError'
                ? 'La respuesta tardó demasiado. Intenta de nuevo o escríbenos por WhatsApp al 55 7421 1364.'
                : 'Error de conexión. También puedes escribirnos al 55 7421 1364 o contactosdetech@gmail.com.';
            appendSafeMessage(msg, 'bot');
        } finally {
            clearTimeout(timeoutId);
            isWaitingResponse = false;
            const currentRemaining = updateQuotaUI();
            if (currentRemaining > 0) {
                if (aiSendBtn) aiSendBtn.disabled = false;
                setChipsDisabled(false);
                if (aiChatInput && !aiChatWindow?.classList.contains('hidden')) {
                    aiChatInput.focus();
                }
            }
        }
    }

    if (aiToggleBtn && aiChatWindow) {
        updateQuotaUI();

        setTimeout(() => {
            if (!greetingDismissed && aiChatWindow.classList.contains('hidden') && aiGreetingBubble) {
                aiGreetingBubble.classList.remove('hidden');
            }
        }, 1200);

        aiToggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (aiChatWindow.classList.contains('hidden')) {
                openDexChat();
            } else {
                aiChatWindow.classList.add('hidden');
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !aiChatWindow.classList.contains('hidden')) {
                aiChatWindow.classList.add('hidden');
            }
        });
    }

    if (aiGreetingBubble) {
        aiGreetingBubble.addEventListener('click', (e) => {
            if (e.target === aiGreetingClose) return;
            openDexChat();
        });
    }

    if (aiGreetingClose && aiGreetingBubble) {
        aiGreetingClose.addEventListener('click', (e) => {
            e.stopPropagation();
            aiGreetingBubble.classList.add('hidden');
            greetingDismissed = true;
        });
    }

    if (aiCloseBtn && aiChatWindow) {
        aiCloseBtn.addEventListener('click', (e) => {
            e.preventDefault();
            aiChatWindow.classList.add('hidden');
        });
    }

    if (aiChatForm && aiChatInput) {
        aiChatInput.setAttribute('maxlength', String(MAX_INPUT_CHARS));
        aiChatForm.addEventListener('submit', (e) => {
            e.preventDefault();
            sendToDetechAI(aiChatInput.value);
        });
    }

    aiChips.forEach(chip => {
        chip.addEventListener('click', () => {
            if (isWaitingResponse) return;
            const prompt = chip.getAttribute('data-prompt');
            if (prompt) sendToDetechAI(prompt);
        });
    });

    /* --- MENÚ MÓVIL --- */
    const mobileMenuBtn = document.getElementById('mobile-menu');
    const navMenu = document.getElementById('nav-menu');
    const navLinks = document.querySelectorAll('.nav-link');

    if (mobileMenuBtn && navMenu) {
        mobileMenuBtn.addEventListener('click', () => {
            mobileMenuBtn.classList.toggle('active');
            navMenu.classList.toggle('active');
        });

        navLinks.forEach(link => {
            link.addEventListener('click', () => {
                mobileMenuBtn.classList.remove('active');
                navMenu.classList.remove('active');
            });
        });
    }

    /* --- NAVBAR SCROLL OPTIMIZADO CON REQUESTANIMATIONFRAME --- */
    const navbar = document.getElementById('navbar');
    if (navbar) {
        let isScrolling = false;
        window.addEventListener('scroll', () => {
            if (!isScrolling) {
                window.requestAnimationFrame(() => {
                    navbar.classList.toggle('scrolled', window.scrollY > 40);
                    isScrolling = false;
                });
                isScrolling = true;
            }
        }, { passive: true });
    }

    /* --- MÁQUINA DE ESCRIBIR --- */
    const textToType = "Elevamos tu negocio a otro nivel fortaleciendo su presencia digital.";
    const typingContainer = document.getElementById('typewriter-text');
    let charIndex = 0;

    function typeWriter() {
        if (typingContainer && charIndex < textToType.length) {
            typingContainer.textContent += textToType.charAt(charIndex);
            charIndex++;
            let speed = Math.floor(Math.random() * 30) + 20;
            if (textToType.charAt(charIndex - 1) === ' ') speed += 30;
            setTimeout(typeWriter, speed);
        }
    }
    setTimeout(typeWriter, 500);

    /* --- ANIMACIONES REVEAL AL HACER SCROLL --- */
    const reveals = document.querySelectorAll('.reveal');
    const observer = new IntersectionObserver((entries, obs) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('active');
                obs.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1, rootMargin: "0px 0px -40px 0px" });

    reveals.forEach(el => observer.observe(el));

    /* --- CARRUSEL PROYECTOS (CLONADO DOM SIN RE-PARSEAR HTML) --- */
    const marqueeTrackProyectos = document.getElementById('marquee-track-proyectos');
    if (marqueeTrackProyectos) {
        const fragment = document.createDocumentFragment();
        Array.from(marqueeTrackProyectos.children).forEach(item => {
            const clone = item.cloneNode(true);
            clone.setAttribute('aria-hidden', 'true');
            fragment.appendChild(clone);
        });
        marqueeTrackProyectos.appendChild(fragment);
    }

    /* --- FAQ ACORDEÓN INTERACTIVO --- */
    const faqItems = document.querySelectorAll('.faq-item');

    faqItems.forEach(item => {
        const questionBtn = item.querySelector('.faq-question');
        const answer = item.querySelector('.faq-answer');

        if (questionBtn && answer) {
            questionBtn.addEventListener('click', () => {
                const isOpen = item.classList.contains('active');

                faqItems.forEach(otherItem => {
                    otherItem.classList.remove('active');
                    const otherAns = otherItem.querySelector('.faq-answer');
                    if (otherAns) otherAns.style.maxHeight = null;
                });

                if (!isOpen) {
                    item.classList.add('active');
                    answer.style.maxHeight = answer.scrollHeight + "px";
                }
            });
        }
    });

    /* --- EFECTO TILT 3D PARA EL LOGO DETECH --- */
    const interactiveLogo = document.getElementById('interactive-logo');
    const isTouchDevice = () => ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

    if (interactiveLogo && !isTouchDevice()) {
        let tiltTicking = false;
        interactiveLogo.addEventListener('mousemove', (e) => {
            if (!tiltTicking) {
                window.requestAnimationFrame(() => {
                    const rect = interactiveLogo.getBoundingClientRect();
                    const x = e.clientX - rect.left;
                    const y = e.clientY - rect.top;
                    const centerX = rect.width / 2;
                    const centerY = rect.height / 2;

                    const rotateX = ((y - centerY) / centerY) * -15;
                    const rotateY = ((x - centerX) / centerX) * 15;

                    interactiveLogo.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(1.05, 1.05, 1.05)`;
                    tiltTicking = false;
                });
                tiltTicking = true;
            }
        });

        interactiveLogo.addEventListener('mouseleave', () => {
            interactiveLogo.style.transform = `perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)`;
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDetechApp);
} else {
    initDetechApp();
}