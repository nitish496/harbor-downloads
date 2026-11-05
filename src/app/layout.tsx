import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Harbor',
  description: 'Your own torrent and download server — no caps, no subscription.',
  appleWebApp: { capable: true, title: 'Harbor', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#0a0b0d' }, { media: '(prefers-color-scheme: light)', color: '#f6f6f4' }],
};
// Apply the saved theme before first paint (no flash).
const themeScript = `try{var t=localStorage.getItem('harbor-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
