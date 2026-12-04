'use client';
// Rota pública /r/<id>.<código>: conferência da receita pela farmácia (QR do PDF).
// A tela está em components/prescription-check.tsx; o AuthGate deixa /r/ passar sem login.
import PrescriptionCheck from '@/components/prescription-check';

export default PrescriptionCheck;
