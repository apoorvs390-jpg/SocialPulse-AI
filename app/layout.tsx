import './globals.css';

export const metadata = { title: 'SocialPulse AI' };

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang='hi'>
      <head>
        <link href='https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Sans+Devanagari:wght@400;600&display=swap' rel='stylesheet' />
      </head>
      <body>{children}</body>
    </html>
  );
}
