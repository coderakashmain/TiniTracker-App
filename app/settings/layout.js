import { Suspense } from 'react';
import './settings.css';

export const metadata = {
  title: 'Admin Settings — TiniTraker',
  description: 'Role permissions, custom roles, batch automation, and hospital settings',
};

export default function SettingsLayout({ children }) {
  return <Suspense>{children}</Suspense>;
}
