import './print.css';

const root = document.getElementById('print-report')!;
const key = location.hash.slice(1);
if (!/^[0-9a-f-]{36}$/i.test(key)) {
  root.textContent = 'Open an export from the Responsive Doctor dashboard.';
} else {
  const channel = new BroadcastChannel('responsive-doctor-print:' + key);
  const timer = setTimeout(() => { root.textContent = 'The report did not arrive. Open it again from the dashboard.'; channel.close(); }, 25_000);
  channel.onmessage = async ({ data }) => {
    if (data?.type !== 'page' || typeof data.markup !== 'string') return;
    clearTimeout(timer);
    channel.close();
    const report = new DOMParser().parseFromString(data.markup, 'text/html');
    const print = document.createElement('button');
    print.className = 'print-actions';
    print.textContent = 'Print or save as PDF';
    print.addEventListener('click', () => window.print());
    root.replaceWith(print, ...report.body.childNodes);
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
    window.print();
  };
  channel.postMessage({ type: 'ready' });
}
