import { Suspense } from 'react';

export default function PatientsLayout({ children }) {
  return <Suspense>{children}</Suspense>;
}
