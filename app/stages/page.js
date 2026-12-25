import { redirect } from 'next/navigation';

// Old address of the visits list. The dashboard shows what is due now.
export default function StagesPage() {
  redirect('/dashboard');
}
