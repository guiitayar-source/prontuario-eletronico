'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Shield, X } from 'lucide-react';

const ACKNOWLEDGEMENT_KEY = 'psywrite-spellcheck-privacy-v1';
export const SPELLCHECK_DISMISSED_KEY = 'psywrite-spellcheck-privacy-dismissed-v1';

export function isSpellcheckNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(SPELLCHECK_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSpellcheckNoticeDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      localStorage.setItem(SPELLCHECK_DISMISSED_KEY, 'true');
    } else {
      localStorage.removeItem(SPELLCHECK_DISMISSED_KEY);
      localStorage.removeItem(ACKNOWLEDGEMENT_KEY);
    }
  } catch {
    // localStorage indisponível
  }
}

export function SpellcheckPrivacyNotice() {
  const [open, setOpen] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const contentId = useId();

  useEffect(() => {
    try {
      if (localStorage.getItem(SPELLCHECK_DISMISSED_KEY) === 'true') {
        setDismissed(true);
        return;
      }
      setOpen(localStorage.getItem(ACKNOWLEDGEMENT_KEY) !== 'acknowledged');
    } catch {
      // Sem armazenamento local, mantém a orientação visível.
    }
  }, []);

  function acknowledge() {
    try {
      localStorage.setItem(ACKNOWLEDGEMENT_KEY, 'acknowledged');
    } catch {
      // Ainda é possível dispensar o aviso nesta tela.
    }
    setOpen(false);
    toggleRef.current?.focus();
  }

  function dismissPermanently() {
    setSpellcheckNoticeDismissed(true);
    setDismissed(true);
  }

  if (dismissed) return null;

  return (
    <div className="spellcheck-privacy">
      <div className="spellcheck-privacy-header">
        <button
          ref={toggleRef}
          type="button"
          className="spellcheck-privacy-toggle"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
        >
          <Shield size={15} aria-hidden />
          <span>Privacidade do corretor ortográfico</span>
          <ChevronDown size={15} aria-hidden />
        </button>
        <button
          type="button"
          className="spellcheck-privacy-dismiss"
          aria-label="Ocultar aviso definitivamente"
          title="Ocultar aviso (pode reativar em Ajustes)"
          onClick={dismissPermanently}
        >
          <X size={15} aria-hidden />
        </button>
      </div>
      <div id={contentId} className="spellcheck-privacy-content" hidden={!open}>
        <p>
          Alguns corretores enviam o texto digitado a serviços externos. Para
          preservar o sigilo clínico, use a verificação básica/local do
          navegador.
        </p>
        <p>
          No Chrome, acesse{' '}
          <strong>Configurações → Idiomas → Verificação ortográfica</strong>:
          selecione a opção básica e desative a aprimorada, que envia o texto ao
          Google.
        </p>
        <p>
          O PsyWrite não consegue detectar essa configuração nem bloquear esse
          envio. Este aviso não altera as configurações do navegador.
        </p>
        <button type="button" className="secondary" onClick={acknowledge}>
          Entendi
        </button>
      </div>
    </div>
  );
}
