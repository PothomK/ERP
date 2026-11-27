import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import App from './App';
import './styles.css';

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
function subscribeMotionPreference(onChange: () => void) {
  motionPreference.addEventListener('change', onChange);
  return () => motionPreference.removeEventListener('change', onChange);
}

function Root() {
  const reducedMotion = React.useSyncExternalStore(subscribeMotionPreference, () => motionPreference.matches);
  return (
    <ConfigProvider locale={zhCN} button={{ autoInsertSpace: false }} theme={{ token: { motion: !reducedMotion, colorPrimary: '#12645f', colorInfo: '#12645f', colorText: '#202c35', colorTextSecondary: '#61717c', colorBorder: '#d8e0e5', colorBgLayout: '#f3f5f7', borderRadius: 6, fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif', controlHeight: 36 }, components: { Table: { headerBg: '#f7f9fa', cellPaddingBlock: 15 }, Menu: { itemSelectedBg: '#e2f0eb', itemSelectedColor: '#12645f', itemBorderRadius: 5 } } }}>
      <AntApp><BrowserRouter><App /></BrowserRouter></AntApp>
    </ConfigProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Root /></React.StrictMode>,
);
