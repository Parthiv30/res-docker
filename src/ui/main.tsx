import { createRoot } from 'react-dom/client';
import { Dashboard } from './dashboard';
import { Popup } from './popup';
import './styles.css';
import './dashboard.css';
import './phase.css';

createRoot(document.getElementById('root')!).render(document.body.dataset.page === 'popup' ? <Popup /> : <Dashboard />);
