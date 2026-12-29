import './ui/styles.css';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router';
import {gatewayApi} from './api/clients.ts';
import {App} from './app/app.tsx';

const root = document.getElementById('root');
if (root === null) throw new Error('the page has no root');
createRoot(root).render(
  <StrictMode>
    {/* Without its last slash, as the router has it. */}
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/u, '')}>
      <App api={gatewayApi()} />
    </BrowserRouter>
  </StrictMode>,
);
