import { build } from 'vite';
import tailwindcss from '@tailwindcss/postcss';

const probe = await build({
  configFile: false,
  publicDir: false,
  build: {
    write: false,
    lib: { entry: 'src/detectors/page.ts', name: 'ResponsiveDoctorProbe', formats: ['iife'] },
    target: 'chrome125',
    minify: true,
  },
});
const chunk = probe[0].output.find(entry => entry.type === 'chunk');
if (!chunk) throw new Error('The detector bundle is missing.');
const probeId = '\0responsive-doctor-page-probe';
await build({
  configFile: false,
  base: './',
  oxc: { jsx: { runtime: 'automatic' } },
  css: { postcss: { plugins: [tailwindcss()] } },
  plugins: [{
    name: 'bundle-local-detectors',
    resolveId(id) { if (id === 'virtual:page-probe') return probeId; },
    load(id) {
      if (id === probeId) return 'export default ' + JSON.stringify(chunk.code);
    },
  }],
  build: {
    target: 'chrome125',
    modulePreload: false,
    rollupOptions: {
      input: { popup: 'popup.html', dashboard: 'dashboard.html', print: 'print.html', background: 'src/background/worker.ts' },
      output: { entryFileNames: asset => asset.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js' },
    },
  },
});

await build({
  configFile: false,
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  oxc: { jsx: { runtime: 'automatic' } },
  css: { postcss: { plugins: [tailwindcss()] } },
  build: {
    emptyOutDir: false,
    target: 'chrome125',
    lib: { entry: 'src/ui/floating.tsx', name: 'ResponsiveDoctorPanel', formats: ['iife'],
      fileName: () => 'floating.js' },
  },
});

await build({
  configFile: false,
  publicDir: false,
  build: {
    emptyOutDir: false,
    target: 'chrome125',
    lib: { entry: 'src/detectors/live.ts', name: 'ResponsiveDoctorLive', formats: ['iife'],
      fileName: () => 'live.js' },
  },
});
