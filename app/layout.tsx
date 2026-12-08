import type { Metadata } from 'next';
import { Commissioner, Crimson_Pro, Spline_Sans_Mono } from 'next/font/google';
import './globals.css';
import AuthGate from '@/components/auth';

const crimsonPro = Crimson_Pro({
  subsets: ['latin'],
  weight: ['400', '600'],
  style: ['normal', 'italic'],
  variable: '--font-display',
  display: 'swap',
});

const commissioner = Commissioner({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
});

const splineSansMono = Spline_Sans_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Meu Prontuário',
  description: 'Prontuário eletrônico do consultório.',
};
// Aplica tema, degradê e modo claro/escuro antes da primeira pintura (mesma lógica de lib/theme.ts).
// No modo automático, acompanha a troca de claro/escuro do sistema em qualquer tela.
const themeScript = `try{var d=document.documentElement,s=localStorage,q='(prefers-color-scheme: light)';var t=s.getItem('psywrite_theme');if(t)d.setAttribute('data-theme',t);if(s.getItem('psywrite_gradient')==='false')d.setAttribute('data-gradient','false');var m=s.getItem('psywrite_mode');var l=m==='light'||(m==='system'&&window.matchMedia&&window.matchMedia(q).matches);d.setAttribute('data-mode',l?'light':'dark');if(window.matchMedia)window.matchMedia(q).addEventListener('change',function(e){try{if(s.getItem('psywrite_mode')==='system')d.setAttribute('data-mode',e.matches?'light':'dark');}catch(_){}});}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${crimsonPro.variable} ${commissioner.variable} ${splineSansMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AuthGate>{children}</AuthGate>
      </body>
    </html>
  );
}
