import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FINLONEXA CRM',
    short_name: 'Finlo CRM',
    description: 'FINLONEXA CRM workspace',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f6fa',
    theme_color: '#4361ee',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
