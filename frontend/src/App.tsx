import { useEffect, useState } from 'react';
import { Alert, App as AntApp, Avatar, Breadcrumb, Button, Form, Input, Layout, Menu, Result, Space, Spin, Tag } from 'antd';
import { BankOutlined, DatabaseOutlined, InboxOutlined, LogoutOutlined, MenuFoldOutlined, MenuUnfoldOutlined, ShoppingCartOutlined, ShopOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, authExpiredEvent, errorMessage, tokenStore } from './api';
import { defaultPaths, roleLabels, type Role, type User } from './types';
import Catalogue from './Catalogue';
import PurchaseList from './PurchaseList';
import PurchaseEditor from './PurchaseEditor';
import PurchaseDetailView, { ReceiptDetailView } from './PurchaseDetail';
import SalesList from './SalesList';
import SalesEditor from './SalesEditor';
import SalesDetailView, { ShipmentDetailView } from './SalesDetail';
import StockMovements from './StockMovements';
import PayableList from './PayableList';
import PayableDetailView from './PayableDetail';

type Navigation = { path: string; title: string; group: string; roles: Role[]; icon: React.ReactNode; ready?: boolean };
const navigation: Navigation[] = [
  { path: '/products', title: '商品', group: '基础资料', roles: ['ADMIN', 'PURCHASE', 'SALES'], icon: <ShopOutlined aria-hidden="true" />, ready: true },
  { path: '/partners', title: '往来单位', group: '基础资料', roles: ['ADMIN', 'PURCHASE', 'SALES'], icon: <TeamOutlined aria-hidden="true" />, ready: true },
  { path: '/purchase-orders', title: '采购单', group: '采购', roles: ['ADMIN', 'PURCHASE', 'FINANCE'], icon: <ShoppingCartOutlined aria-hidden="true" />, ready: true },
  { path: '/sales-orders', title: '销售单', group: '销售', roles: ['ADMIN', 'SALES'], icon: <ShoppingCartOutlined aria-hidden="true" />, ready: true },
  { path: '/receipts', title: '收货', group: '仓库', roles: ['ADMIN', 'WAREHOUSE'], icon: <InboxOutlined aria-hidden="true" />, ready: true },
  { path: '/shipments', title: '出库', group: '仓库', roles: ['ADMIN', 'WAREHOUSE'], icon: <InboxOutlined aria-hidden="true" />, ready: true },
  { path: '/inventory', title: '库存余额', group: '库存', roles: ['ADMIN', 'SALES', 'WAREHOUSE'], icon: <DatabaseOutlined aria-hidden="true" />, ready: true },
  { path: '/stock-movements', title: '库存流水', group: '库存', roles: ['ADMIN', 'WAREHOUSE'], icon: <DatabaseOutlined aria-hidden="true" />, ready: true },
  { path: '/payables', title: '供应商应付', group: '财务', roles: ['ADMIN', 'FINANCE'], icon: <BankOutlined aria-hidden="true" />, ready: true },
];

function Login({ expired, onLogin }: { expired: boolean; onLogin: (user: User) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  async function login(values: { username: string; password: string }) {
    setBusy(true); setError('');
    try {
      const result = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { ...values, username: values.username.trim() } });
      tokenStore.set(result.token); onLogin(result.user); navigate(defaultPaths[result.user.role], { replace: true });
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  return <main className="login-page">
    <div className="login-intro"><div className="brand-mark"><DatabaseOutlined aria-hidden="true" /></div><h1>进销存 ERP</h1><p>基础资料、采购销售与库存协同</p><div className="login-rule" /><p className="login-caption">每一件商品，有据可查。<br />从准确的基础资料开始。</p></div>
    <section className="login-form" aria-labelledby="login-title"><h2 id="login-title">登录工作台</h2><p className="muted">使用管理员分配的账号登录</p>
      {expired && <Alert type="warning" showIcon message="登录已失效，请重新登录。" className="form-alert" />}
      {error && <Alert type="error" showIcon message={error} className="form-alert" />}
      <Form name="login" layout="vertical" onFinish={login} requiredMark={false}>
        <Form.Item name="username" label="账号" rules={[{ required: true, whitespace: true, message: '请输入账号' }]}><Input autoFocus autoComplete="username" maxLength={64} prefix={<UserOutlined aria-hidden="true" />} placeholder="请输入账号" disabled={busy} /></Form.Item>
        <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}><Input.Password autoComplete="current-password" maxLength={256} placeholder="请输入密码" disabled={busy} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} block>登录</Button>
      </Form>
    </section><footer className="login-footer">单公司 · 单仓库 · 人民币</footer>
  </main>;
}

function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 1100);
  const location = useLocation();
  const navigate = useNavigate();
  const allowed = navigation.filter(item => item.roles.includes(user.role));
  const menuPath = location.pathname.startsWith('/stock-receipts/') ? (user.role === 'PURCHASE' ? '/purchase-orders' : '/receipts')
    : location.pathname.startsWith('/stock-shipments/') ? (user.role === 'SALES' ? '/sales-orders' : '/shipments')
    : user.role === 'WAREHOUSE' && location.pathname.startsWith('/sales-orders/') ? '/shipments' : location.pathname;
  const current = navigation.find(item => item.path === menuPath || menuPath.startsWith(`${item.path}/`));
  const groups = [...new Set(allowed.map(item => item.group))];
  const nextReady = allowed.find(item => item.ready);
  const forbidden = <Result status="403" title="没有访问权限" subTitle={`当前账号为${roleLabels[user.role]}，无权访问此页面。`} extra={<Button type="primary" onClick={() => navigate(defaultPaths[user.role])}>返回工作台</Button>} />;
  const protect = (roles: Role[], element: React.ReactNode) => roles.includes(user.role) ? element : forbidden;
  const pageFor = (path: string) => {
    if (path === '/purchase-orders') return <PurchaseList key={path} user={user} />;
    if (path === '/receipts') return <PurchaseList key={path} user={user} receiving />;
    if (path === '/sales-orders') return <SalesList key={path} user={user} />;
    if (path === '/shipments') return <SalesList key={path} user={user} shipping />;
    if (path === '/stock-movements') return <StockMovements />;
    if (path === '/payables') return <PayableList />;
    return <Catalogue key={path} kind={path === '/products' ? 'products' : path === '/partners' ? 'partners' : 'inventory'} user={user} />;
  };
  const detailTitle = location.pathname.endsWith('/new') ? '新建' : location.pathname.endsWith('/edit') ? '编辑草稿'
    : location.pathname.startsWith('/stock-receipts/') ? '收货单详情' : location.pathname.startsWith('/stock-shipments/') ? '出库单详情'
    : current?.path === '/payables' ? '应付详情' : ['/sales-orders', '/shipments'].includes(current?.path || '') ? '销售单详情' : '采购单详情';
  const crumbs = current ? [{ title: current.group }, { title: <Link to={current.path}>{current.title}</Link> }, ...(location.pathname === current.path ? [] : [{ title: detailTitle }])] : [{ title: '工作台' }];
  return <Layout className="workspace">
    <Layout.Sider className="sidebar" width={224} collapsedWidth={72} collapsed={collapsed} theme="light">
      <Link className="brand" to={defaultPaths[user.role]} aria-label="进销存 ERP 工作台"><span className="brand-mark"><DatabaseOutlined aria-hidden="true" /></span>{!collapsed && <span><strong>进销存 ERP</strong><small>企业管理工作台</small></span>}</Link>
      <nav aria-label="主导航"><Menu mode="inline" selectedKeys={[current?.path || location.pathname]} inlineCollapsed={collapsed} items={collapsed ? allowed.map(item => ({ key: item.path, icon: item.icon, label: item.title })) : groups.map(group => ({ type: 'group', key: group, label: group, children: allowed.filter(item => item.group === group).map(item => ({ key: item.path, icon: item.icon, label: item.title })) }))} onClick={({ key }) => navigate(key)} /></nav>
      {!collapsed && <div className="sidebar-footer"><span className="status-dot" />单仓库工作空间</div>}
    </Layout.Sider>
    <Layout className="main-layout">
      <Layout.Header className="topbar"><div className="topbar-start"><Button type="text" aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} icon={collapsed ? <MenuUnfoldOutlined aria-hidden="true" /> : <MenuFoldOutlined aria-hidden="true" />} onClick={() => setCollapsed(!collapsed)} /><Breadcrumb items={crumbs} /></div><Space className="account" size={10}><Avatar size={30} icon={<UserOutlined aria-hidden="true" />} /><span className="account-name">{user.displayName || user.username}</span><Tag bordered={false}>{roleLabels[user.role]}</Tag><Button type="text" aria-label="退出登录" title="退出登录" icon={<LogoutOutlined aria-hidden="true" />} onClick={onLogout} /></Space></Layout.Header>
      <Layout.Content className="content" id="main-content">
        <Routes>
          <Route path="/" element={<Navigate to={defaultPaths[user.role]} replace />} />
          <Route path="/login" element={<Navigate to={defaultPaths[user.role]} replace />} />
          <Route path="/purchase-orders/new" element={protect(['PURCHASE'], <PurchaseEditor key={location.pathname} />)} />
          <Route path="/purchase-orders/:id/edit" element={protect(['PURCHASE'], <PurchaseEditor key={location.pathname} />)} />
          <Route path="/purchase-orders/:id" element={protect(['ADMIN', 'PURCHASE', 'WAREHOUSE', 'FINANCE'], <PurchaseDetailView user={user} />)} />
          <Route path="/receipts/:id" element={protect(['ADMIN', 'WAREHOUSE'], <PurchaseDetailView user={user} receiving />)} />
          <Route path="/stock-receipts/:id" element={protect(['ADMIN', 'PURCHASE', 'WAREHOUSE'], <ReceiptDetailView user={user} />)} />
          <Route path="/sales-orders/new" element={protect(['SALES'], <SalesEditor key={location.pathname} />)} />
          <Route path="/sales-orders/:id/edit" element={protect(['SALES'], <SalesEditor key={location.pathname} />)} />
          <Route path="/sales-orders/:id" element={protect(['ADMIN', 'SALES', 'WAREHOUSE'], <SalesDetailView user={user} />)} />
          <Route path="/shipments/:id" element={protect(['ADMIN', 'WAREHOUSE'], <SalesDetailView user={user} shipping />)} />
          <Route path="/stock-shipments/:id" element={protect(['ADMIN', 'SALES', 'WAREHOUSE'], <ShipmentDetailView user={user} />)} />
          <Route path="/payables/:id" element={protect(['ADMIN', 'FINANCE'], <PayableDetailView key={`${user.id}:${location.pathname}`} user={user} />)} />
          {navigation.map(item => <Route key={item.path} path={item.path} element={!item.roles.includes(user.role) ? forbidden : item.ready ? pageFor(item.path) : <section className="coming-page"><div className="page-heading"><div><h1>{item.title}</h1><p>{item.group}业务</p></div><Tag>尚未开放</Tag></div><div className="surface"><Result icon={<InboxOutlined aria-hidden="true" style={{ color: '#8c9d9b' }} />} title={`${item.title}功能尚未开放`} subTitle="当前已开放基础资料、采购入库、销售出库和库存查询，此模块将在后续阶段开放。" extra={nextReady ? <Button type="primary" onClick={() => navigate(nextReady.path)}>前往{nextReady.title}</Button> : undefined} /></div></section>} />)}
          <Route path="*" element={<Result status="404" title="页面不存在" extra={<Button onClick={() => navigate(defaultPaths[user.role])}>返回工作台</Button>} />} />
        </Routes>
      </Layout.Content>
    </Layout>
  </Layout>;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(Boolean(tokenStore.get()));
  const [expired, setExpired] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  useEffect(() => {
    const onExpired = () => { setExpired(true); setUser(null); setChecking(false); setCheckError(''); navigate('/login', { replace: true }); };
    window.addEventListener(authExpiredEvent, onExpired);
    return () => window.removeEventListener(authExpiredEvent, onExpired);
  }, [navigate]);
  useEffect(() => {
    if (!tokenStore.get()) { setChecking(false); return; }
    const controller = new AbortController();
    setChecking(true); setCheckError('');
    api<User>('/auth/me', { signal: controller.signal }).then(setUser).catch(error => {
      if (controller.signal.aborted) return;
      if (!(error instanceof ApiError && error.status === 401)) setCheckError(errorMessage(error));
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [attempt]);
  if (checking) return <div className="full-page"><Spin size="large" /><p>正在确认登录状态…</p></div>;
  if (checkError) return <div className="full-page"><Result status="warning" title="暂时无法确认登录状态" subTitle={checkError} extra={<Space><Button type="primary" onClick={() => setAttempt(n => n + 1)}>重试</Button><Button onClick={() => { tokenStore.clear(); setCheckError(''); setUser(null); }}>重新登录</Button></Space>} /></div>;
  if (!user) return <Login expired={expired} onLogin={newUser => { setUser(newUser); setExpired(false); }} />;
  return <Workspace user={user} onLogout={() => { tokenStore.clear(); setUser(null); setExpired(false); navigate('/login', { replace: true }); message.success('已退出登录'); }} />;
}
