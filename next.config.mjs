import path from 'path';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/** @type {(phase: string) => import('next').NextConfig} */
export default function nextConfig(phase) {
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    serverExternalPackages: [
    'pdfkit',
    'googleapis',
    'googleapis-common',
    'gaxios',
    'https-proxy-agent',
    'agent-base',
    'nodemailer',
    'node-cron',
    'exceljs',
    'unpdf'
  ],
  webpack(config, { nextRuntime }) {
    if (nextRuntime === 'edge') {
      config.resolve.alias[path.resolve(process.cwd(), 'src/lib/cron.ts')] = false;
      config.resolve.alias['./lib/cron'] = false;
    }
    return config;
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' }
        ]
      }
    ];
    }
  };
}
